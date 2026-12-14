import React, { useState } from 'react';
import { View, StyleSheet, TouchableOpacity, SafeAreaView, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { AppText } from '@/components/ui/AppText';
import { StepDots } from '@/components/ui/StepDots';
import { registerForPush, openNotificationSettings, PushPermission } from '@/lib/push';
import { haptics } from '@/lib/haptics';
import { describeError } from '@/lib/errors';
import { useAuthContext } from '@/contexts/AuthContext';
import { useBanner } from '@/contexts/BannerContext';
import { COLORS, SPACING, RADIUS } from '@/constants/theme';
import { ONBOARDING_STEPS } from './steps';

// Pre-permission screen (#109). The system push dialog used to fire from a
// useEffect in navigation/index.tsx the instant the Feed mounted — no reason
// given, same frame as the app appearing, straight after a form. iOS only lets
// you ask ONCE (canAskAgain goes false on a decline and the only recovery is
// Settings), so that was a one-shot being spent at the lowest-grant-rate moment
// available.
//
// This screen is that one shot. The system dialog is only reached by an explicit
// "Allow" tap here, which means the ask is made to someone who has already said
// yes once. "Not now" calls nothing at all — the permission stays unasked, so it
// can still be requested later.
//
// The one case the tap cannot fix is 'blocked': iOS is already holding an answer
// for this install (someone on an older build of the app was asked on launch, by
// the very effect this screen replaced) and will not show the dialog again. That
// used to advance the screen as though it had prompted — indistinguishable, from
// the outside, from the button doing nothing (#114 review). It now says so and
// offers Settings, which is the only route back.
const REASONS: { icon: keyof typeof Ionicons.glyphMap; text: string }[] = [
  { icon: 'trophy-outline', text: 'A friend ranks something new' },
  { icon: 'map-outline', text: 'Someone invites you on a trip' },
  { icon: 'person-add-outline', text: 'Somebody follows you' },
];

export function NotificationPermissionScreen() {
  const { setProfileComplete } = useAuthContext();
  const { show } = useBanner();
  const [loading, setLoading] = useState(false);
  // Set when the ask came back 'blocked', which swaps the actions for a route to
  // Settings. Signup is still finishable from here — nothing on this screen can
  // trap anyone.
  const [blocked, setBlocked] = useState(false);

  // The end of signup. Flipping this swaps the whole stack to App; the banner is
  // shown first and survives the swap, because BannerProvider is mounted above
  // the navigator precisely so it can.
  function finish() {
    show({
      title: 'Welcome to Zoi',
      message: 'Log your first experience to start your list.',
      icon: 'sparkles',
    });
    setProfileComplete(true);
  }

  async function allow() {
    haptics.lightTap();
    setLoading(true);
    // Only a throw leaves this as the outcome, and a throw is a failed token
    // upsert rather than a refusal — so treat it as "asked, moving on".
    let permission: PushPermission = 'denied';
    try {
      permission = await registerForPush();
    } catch (err) {
      // A declined permission is a valid answer, reported as 'denied' rather
      // than thrown. This is the token write failing, which must not strand
      // anyone on the last screen of signup.
      console.warn(`[NotificationPermission] push registration failed: ${describeError(err)}`);
    } finally {
      setLoading(false);
    }

    if (permission === 'blocked') {
      // Worth a line in the log: from the outside this is indistinguishable
      // from the permission already being granted, since neither shows a dialog.
      console.warn('[NotificationPermission] iOS kept an earlier answer — canAskAgain is false, no dialog shown');
      setBlocked(true);
      return;
    }
    finish();
  }

  // They may come back from Settings having switched notifications on. Nothing
  // needs to register the token here: registerPushIfGranted() runs the frame the
  // Feed mounts (navigation/index.tsx) and picks it up.
  async function openSettings() {
    haptics.lightTap();
    try {
      await openNotificationSettings();
    } catch (err) {
      console.warn(`[NotificationPermission] could not open Settings: ${describeError(err)}`);
      show({ title: 'Could not open Settings', message: 'Find Zoi under Settings → Notifications.', icon: 'alert-circle' });
    }
  }

  function notNow() {
    haptics.lightTap();
    finish();
  }

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <StepDots step={ONBOARDING_STEPS.notifications} total={ONBOARDING_STEPS.total} />
      </View>

      <View style={styles.content}>
        <View style={styles.badge}>
          <Ionicons name={blocked ? 'notifications-off' : 'notifications'} size={32} color={COLORS.brand} />
        </View>

        <AppText variant="display" style={styles.title}>Stay in the loop</AppText>
        <AppText variant="body" color={COLORS.textSecondary} style={styles.subtitle}>
          {blocked
            ? 'Notifications are switched off for Zoi, and iOS won’t ask again — you can turn them back on in Settings.'
            : 'Know when a friend ranks something or invites you on a trip.'}
        </AppText>

        <View style={styles.reasons}>
          {REASONS.map((r) => (
            <View key={r.text} style={styles.reason}>
              <Ionicons name={r.icon} size={18} color={COLORS.brand} />
              <AppText variant="body" color={COLORS.text}>{r.text}</AppText>
            </View>
          ))}
        </View>
      </View>

      <View style={styles.actions}>
        <TouchableOpacity
          style={styles.button}
          onPress={blocked ? openSettings : allow}
          disabled={loading}
          activeOpacity={0.8}
          accessibilityRole="button"
        >
          {loading ? (
            <ActivityIndicator color={COLORS.background} />
          ) : (
            <AppText variant="body" weight="semibold" color={COLORS.background}>
              {blocked ? 'Open iOS Settings' : 'Turn on notifications'}
            </AppText>
          )}
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.secondary}
          onPress={notNow}
          disabled={loading}
          activeOpacity={0.7}
          accessibilityRole="button"
        >
          <AppText variant="body" weight="medium" color={COLORS.textSecondary}>
            {blocked ? 'Continue without them' : 'Not now'}
          </AppText>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  header: { alignItems: 'center', paddingTop: SPACING.md },
  content: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: SPACING.xl,
  },
  badge: {
    width: 64, height: 64, borderRadius: RADIUS.full,
    backgroundColor: COLORS.brandLight,
    alignItems: 'center', justifyContent: 'center',
    marginBottom: SPACING.lg,
  },
  title: { marginBottom: SPACING.sm },
  subtitle: { lineHeight: 24 },
  reasons: { marginTop: SPACING.xl, gap: SPACING.md },
  reason: { flexDirection: 'row', alignItems: 'center', gap: SPACING.sm },
  actions: {
    paddingHorizontal: SPACING.xl,
    paddingBottom: SPACING.lg,
    gap: SPACING.xs,
  },
  button: {
    backgroundColor: COLORS.brand,
    borderRadius: RADIUS.md,
    paddingVertical: 16,
    alignItems: 'center',
  },
  secondary: { alignItems: 'center', paddingVertical: SPACING.md },
});
