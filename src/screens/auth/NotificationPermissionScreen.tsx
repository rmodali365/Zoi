import React, { useState } from 'react';
import { View, StyleSheet, TouchableOpacity, SafeAreaView, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { AppText } from '@/components/ui/AppText';
import { StepDots } from '@/components/ui/StepDots';
import { registerForPush } from '@/lib/push';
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
const REASONS: { icon: keyof typeof Ionicons.glyphMap; text: string }[] = [
  { icon: 'trophy-outline', text: 'A friend ranks something new' },
  { icon: 'map-outline', text: 'Someone invites you on a trip' },
  { icon: 'person-add-outline', text: 'Somebody follows you' },
];

export function NotificationPermissionScreen() {
  const { setProfileComplete } = useAuthContext();
  const { show } = useBanner();
  const [loading, setLoading] = useState(false);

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
    try {
      await registerForPush();
    } catch (err) {
      // A declined permission is a valid answer and registerForPush resolves
      // null for it; a throw here is a failed token upsert, which must not strand
      // anyone on the last screen of signup.
      console.warn(`[NotificationPermission] push registration failed: ${describeError(err)}`);
    } finally {
      setLoading(false);
    }
    finish();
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
          <Ionicons name="notifications" size={32} color={COLORS.brand} />
        </View>

        <AppText variant="display" style={styles.title}>Stay in the loop</AppText>
        <AppText variant="body" color={COLORS.textSecondary} style={styles.subtitle}>
          Know when a friend ranks something or invites you on a trip.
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
          onPress={allow}
          disabled={loading}
          activeOpacity={0.8}
          accessibilityRole="button"
        >
          {loading ? (
            <ActivityIndicator color={COLORS.background} />
          ) : (
            <AppText variant="body" weight="semibold" color={COLORS.background}>Turn on notifications</AppText>
          )}
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.secondary}
          onPress={notNow}
          disabled={loading}
          activeOpacity={0.7}
          accessibilityRole="button"
        >
          <AppText variant="body" weight="medium" color={COLORS.textSecondary}>Not now</AppText>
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
