import React, { useEffect, useState } from 'react';
import {
  View, StyleSheet, TouchableOpacity, SafeAreaView, ActivityIndicator, FlatList,
} from 'react-native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { AuthStackParamList } from '@/types';
import { AppText } from '@/components/ui/AppText';
import { StepDots } from '@/components/ui/StepDots';
import { UserRow } from '@/components/UserRow';
import { getSuggestedUsers, followUser, unfollowUser, UserResult } from '@/lib/follows';
import { describeError, readFailureMessage } from '@/lib/errors';
import { queryClient } from '@/lib/queryClient';
import { qk } from '@/lib/queryKeys';
import { useBanner } from '@/contexts/BannerContext';
import { COLORS, SPACING, RADIUS } from '@/constants/theme';
import { ONBOARDING_STEPS } from './steps';

type Props = {
  navigation: NativeStackNavigationProp<AuthStackParamList, 'FindFriends'>;
};

// The step that stops signup from ending on an empty feed (#109). It runs AFTER
// the profile row exists — follows need it — but before setProfileComplete, so
// it's still part of the Auth stack.
//
// The list is simply everyone, which is what `getSuggestedUsers` already returns
// for someone in this exact position: its friends-of-friends pass is skipped
// when you follow nobody, leaving the newest accounts on the app. That is the
// right answer for a cold start and the wrong one later, which is why the Feed's
// own strip keeps the mutual-based ranking — nothing about the function changes
// here, only who's asking.
//
// Contacts matching exists (`findContactsOnZoi`, still wired into FindPeople
// inside the app) and is deliberately NOT surfaced here. It opens the iOS
// contacts dialog, and the next screen opens the notifications one: two system
// permission prompts inside three screens of signup is how you lose both. The
// contact-driven version of this step is #76.
//
// It must never block reaching the app: the primary button is always enabled and
// says so when nothing has been followed.
const SUGGESTION_LIMIT = 30;

export function FindFriendsScreen({ navigation }: Props) {
  const { show } = useBanner();
  const [users, setUsers] = useState<UserResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [following, setFollowing] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState<Set<string>>(new Set());

  useEffect(() => {
    let cancelled = false;
    getSuggestedUsers(SUGGESTION_LIMIT)
      .then((result) => { if (!cancelled) setUsers(result); })
      .catch((err) => {
        // Not fatal: an empty step is still a step they can walk past.
        console.warn(`[FindFriends] suggestions failed: ${describeError(err)}`);
        if (!cancelled) setFailed(true);
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  // followUser/unfollowUser buzz on their own (lib/follows.ts), so there's no
  // haptic here — adding one would double it.
  async function toggleFollow(id: string) {
    const isFollowing = following.has(id);
    setPending((p) => new Set(p).add(id));
    setFollowing((prev) => {
      const next = new Set(prev);
      if (isFollowing) next.delete(id); else next.add(id);
      return next;
    });
    try {
      if (isFollowing) await unfollowUser(id);
      else await followUser(id);
      queryClient.invalidateQueries({ queryKey: qk.feed });
    } catch (err) {
      console.warn(`[FindFriends] follow toggle failed: ${describeError(err)}`);
      show({ title: 'Could not follow that account', message: readFailureMessage(err), icon: 'alert-circle' });
      setFollowing((prev) => {
        const next = new Set(prev);
        if (isFollowing) next.add(id); else next.delete(id);
        return next;
      });
    } finally {
      setPending((p) => {
        const next = new Set(p);
        next.delete(id);
        return next;
      });
    }
  }

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <StepDots step={ONBOARDING_STEPS.friends} total={ONBOARDING_STEPS.total} />
      </View>

      <FlatList
        data={users}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.list}
        showsVerticalScrollIndicator={false}
        ListHeaderComponent={
          <View style={styles.intro}>
            <AppText variant="display">Follow a few people</AppText>
            <AppText variant="body" color={COLORS.textSecondary} style={styles.subtitle}>
              Their rankings and trips are what fill your feed. You can always find more later.
            </AppText>
          </View>
        }
        ListEmptyComponent={
          loading ? (
            <ActivityIndicator style={styles.loading} color={COLORS.textMuted} />
          ) : (
            <AppText variant="body" color={COLORS.textMuted} style={styles.empty}>
              {failed
                ? 'Could not load suggestions right now — you can find people from the Feed once you are in.'
                : 'No one to suggest yet. You will be among the first here.'}
            </AppText>
          )
        }
        renderItem={({ item }) => (
          <UserRow
            name={item.name}
            handle={item.handle}
            avatarUrl={item.avatar_url}
            following={following.has(item.id)}
            onToggleFollow={() => toggleFollow(item.id)}
            followDisabled={pending.has(item.id)}
          />
        )}
      />

      <View style={styles.footer}>
        <TouchableOpacity
          style={styles.button}
          onPress={() => navigation.navigate('NotificationPermission')}
          activeOpacity={0.8}
          accessibilityRole="button"
        >
          <AppText variant="body" weight="semibold" color={COLORS.background}>
            {following.size > 0 ? 'Continue' : 'Skip for now'}
          </AppText>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  header: { alignItems: 'center', paddingTop: SPACING.md },
  list: { paddingHorizontal: SPACING.xl, paddingTop: SPACING.lg, paddingBottom: SPACING.lg },
  intro: { marginBottom: SPACING.lg },
  subtitle: { lineHeight: 24, marginTop: SPACING.xs },
  loading: { marginTop: SPACING.xl },
  empty: { textAlign: 'center', marginTop: SPACING.xl, lineHeight: 22 },
  footer: {
    paddingHorizontal: SPACING.xl,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.border,
    backgroundColor: COLORS.background,
  },
  button: {
    backgroundColor: COLORS.brand,
    borderRadius: RADIUS.md,
    paddingVertical: 16,
    alignItems: 'center',
  },
});
