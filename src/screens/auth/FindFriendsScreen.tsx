import React, { useState } from 'react';
import {
  View, StyleSheet, ScrollView, TouchableOpacity, SafeAreaView, ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { AuthStackParamList } from '@/types';
import { AppText } from '@/components/ui/AppText';
import { StepDots } from '@/components/ui/StepDots';
import { UserRow } from '@/components/UserRow';
import { SuggestedUsers } from '@/components/SuggestedUsers';
import { findContactsOnZoi } from '@/lib/contacts';
import { followUser, unfollowUser, UserResult } from '@/lib/follows';
import { describeError, httpStatusOf } from '@/lib/errors';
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
// Everything here is already built: findContactsOnZoi() hashes numbers on device
// (lib/contacts.ts), SuggestedUsers is the same strip the Feed shows, and the
// matches render as the same UserRow as Find People. Nothing about this screen is
// a new visual language — it's the social surfaces, one step earlier.
//
// It must never block reaching the app: the primary button is always enabled and
// says so when nothing has been followed.
export function FindFriendsScreen({ navigation }: Props) {
  const { show } = useBanner();
  // null = not scanned yet (show the CTA). An empty array = scanned, no matches.
  const [contacts, setContacts] = useState<UserResult[] | null>(null);
  const [scanning, setScanning] = useState(false);
  const [denied, setDenied] = useState(false);
  // Everyone followed on this screen, from either surface — the suggested strip
  // keeps its own state, so it reports follows back through onFollowed.
  const [following, setFollowing] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState<Set<string>>(new Set());

  async function scanContacts() {
    setScanning(true);
    setDenied(false);
    try {
      const matches = await findContactsOnZoi();
      // null = the permission was declined. Say so in place, rather than showing
      // an empty list that reads as "none of your friends are here".
      if (matches === null) setDenied(true);
      else setContacts(matches);
    } catch (err) {
      // 429 is the matcher's own per-user hash budget (#92 item 8), not an
      // outage, and it clears over hours — so don't say "try again in a moment".
      console.warn(`[FindFriends] contact match failed: ${describeError(err)}`);
      show(
        httpStatusOf(err) === 429
          ? { title: 'Checked too many contacts', message: 'You have hit the limit on contact lookups for now.', icon: 'alert-circle' }
          : { title: 'Could not check contacts', message: 'Try again in a moment.', icon: 'alert-circle' },
      );
    } finally {
      setScanning(false);
    }
  }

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

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={styles.intro}>
          <AppText variant="display">Find your friends</AppText>
          <AppText variant="body" color={COLORS.textSecondary} style={styles.subtitle}>
            Zoi is better with friends — their rankings and trips are what fill your feed.
          </AppText>
        </View>

        <View style={styles.block}>
          {contacts === null ? (
            <>
              <TouchableOpacity
                style={styles.contactsCta}
                onPress={scanContacts}
                disabled={scanning}
                activeOpacity={0.85}
                accessibilityRole="button"
              >
                {scanning ? (
                  <ActivityIndicator color={COLORS.brand} />
                ) : (
                  <>
                    <Ionicons name="people-outline" size={20} color={COLORS.brand} />
                    <AppText variant="body" weight="semibold" color={COLORS.brand}>See who’s in your contacts</AppText>
                  </>
                )}
              </TouchableOpacity>
              <AppText variant="footnote" style={styles.privacyNote}>
                {denied
                  ? 'Contacts access is off. You can turn it on in Settings, or just carry on below.'
                  : 'Your contacts stay on your phone — only scrambled numbers are checked.'}
              </AppText>
            </>
          ) : (
            <>
              <AppText variant="caption" weight="semibold" color={COLORS.textSecondary} style={styles.sectionTitle}>
                {contacts.length > 0 ? 'From your contacts' : 'No one from your contacts is on Zoi yet'}
              </AppText>
              {contacts.map((u) => (
                <UserRow
                  key={u.id}
                  name={u.name}
                  handle={u.handle}
                  avatarUrl={u.avatar_url}
                  following={following.has(u.id)}
                  onToggleFollow={() => toggleFollow(u.id)}
                  followDisabled={pending.has(u.id)}
                />
              ))}
            </>
          )}
        </View>

        {/* Supplies its own horizontal padding and section heading, so it sits
            outside the padded column — same as on the Feed. */}
        <SuggestedUsers onFollowed={(id) => setFollowing((prev) => new Set(prev).add(id))} />
      </ScrollView>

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
  scroll: { paddingTop: SPACING.lg, paddingBottom: SPACING.lg },
  intro: { paddingHorizontal: SPACING.xl, marginBottom: SPACING.lg },
  subtitle: { lineHeight: 24, marginTop: SPACING.xs },
  block: { paddingHorizontal: SPACING.xl, marginBottom: SPACING.lg },
  contactsCta: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: SPACING.sm,
    borderWidth: 1.5, borderColor: COLORS.brand, borderRadius: RADIUS.md,
    paddingVertical: SPACING.md,
  },
  privacyNote: { textAlign: 'center', marginTop: SPACING.sm, lineHeight: 17 },
  sectionTitle: {
    textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: SPACING.xs,
  },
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
