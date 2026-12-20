import React, { useState } from 'react';
import { View, StyleSheet, TouchableOpacity, SafeAreaView, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { AppText } from '@/components/ui/AppText';
import { StepDots } from '@/components/ui/StepDots';
import { getMyUserId } from '@/lib/auth';
import { shareInvite } from '@/lib/share';
import { haptics } from '@/lib/haptics';
import { describeError, readFailureMessage } from '@/lib/errors';
import { useAuthContext } from '@/contexts/AuthContext';
import { useBanner } from '@/contexts/BannerContext';
import { COLORS, SPACING, RADIUS } from '@/constants/theme';
import { ONBOARDING_STEPS } from './steps';

// The last step of signup, and the counterpart to FindFriends: that one is for
// people already on Zoi, this one is for everybody else. A ranked list with no
// friends in it is the cold-start problem, and the only lever a brand-new user
// has over it is the people they already know.
//
// The share itself is `shareInvite()` — the same zoisocial.com Universal Link
// machinery the account drawer uses, pointed at the new user's own profile,
// because no generic app-invite link exists yet. Real contact-based invites are
// tracked as #76.
//
// Skippable, like every other step here: nothing about inviting people should
// stand between someone and the app they just signed up for.
export function InviteFriendsScreen() {
  const { setProfileComplete } = useAuthContext();
  const { show } = useBanner();
  const [sharing, setSharing] = useState(false);
  // Once they've opened the sheet at least once, "Maybe later" is the wrong
  // label for the way out — they already did the thing.
  const [shared, setShared] = useState(false);

  // The end of signup. Flipping this swaps the whole stack to App; the banner is
  // shown first and survives the swap, because BannerProvider is mounted above
  // the navigator precisely so it can.
  function finish() {
    haptics.lightTap();
    show({
      title: 'Welcome to Zoi',
      message: 'Log your first experience to start your list.',
      icon: 'sparkles',
    });
    setProfileComplete(true);
  }

  async function invite() {
    haptics.lightTap();
    setSharing(true);
    try {
      const userId = await getMyUserId();
      if (!userId) {
        show({ title: 'Could not open the share sheet', message: 'Your session expired.', icon: 'alert-circle' });
        return;
      }
      await shareInvite(userId);
      setShared(true);
    } catch (err) {
      console.warn(`[InviteFriends] share failed: ${describeError(err)}`);
      show({ title: 'Could not open the share sheet', message: readFailureMessage(err), icon: 'alert-circle' });
    } finally {
      setSharing(false);
    }
  }

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <StepDots step={ONBOARDING_STEPS.invite} total={ONBOARDING_STEPS.total} />
      </View>

      <View style={styles.content}>
        <View style={styles.badge}>
          <Ionicons name="paper-plane" size={30} color={COLORS.brand} />
        </View>

        <AppText variant="display" style={styles.title}>Zoi is better with friends</AppText>
        <AppText variant="body" color={COLORS.textSecondary} style={styles.subtitle}>
          Send yours a link. They&rsquo;ll see what you&rsquo;re ranking, and can start a list of
          their own — then their trips show up as itineraries you can borrow.
        </AppText>
      </View>

      <View style={styles.actions}>
        <TouchableOpacity
          style={styles.button}
          onPress={invite}
          disabled={sharing}
          activeOpacity={0.8}
          accessibilityRole="button"
        >
          {sharing ? (
            <ActivityIndicator color={COLORS.background} />
          ) : (
            <AppText variant="body" weight="semibold" color={COLORS.background}>
              {shared ? 'Invite more friends' : 'Invite friends'}
            </AppText>
          )}
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.secondary}
          onPress={finish}
          disabled={sharing}
          activeOpacity={0.7}
          accessibilityRole="button"
        >
          <AppText variant="body" weight="medium" color={COLORS.textSecondary}>
            {shared ? 'Done' : 'Maybe later'}
          </AppText>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  header: { alignItems: 'center', paddingTop: SPACING.md },
  content: { flex: 1, justifyContent: 'center', paddingHorizontal: SPACING.xl },
  badge: {
    width: 64, height: 64, borderRadius: RADIUS.full,
    backgroundColor: COLORS.brandLight,
    alignItems: 'center', justifyContent: 'center',
    marginBottom: SPACING.lg,
  },
  title: { marginBottom: SPACING.sm },
  subtitle: { lineHeight: 24 },
  actions: { paddingHorizontal: SPACING.xl, paddingBottom: SPACING.lg, gap: SPACING.xs },
  button: {
    backgroundColor: COLORS.brand,
    borderRadius: RADIUS.md,
    paddingVertical: 16,
    alignItems: 'center',
  },
  secondary: { alignItems: 'center', paddingVertical: SPACING.md },
});
