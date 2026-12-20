import React, { useRef, useState } from 'react';
import {
  View, StyleSheet, TextInput, TouchableOpacity,
  SafeAreaView, KeyboardAvoidingView, Platform, ActivityIndicator,
} from 'react-native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RouteProp } from '@react-navigation/native';
import { AuthStackParamList } from '@/types';
import { AppText } from '@/components/ui/AppText';
import { StepDots } from '@/components/ui/StepDots';
import { sendOtp, verifyOtp } from '@/lib/auth';
import { haptics } from '@/lib/haptics';
import { describeError } from '@/lib/errors';
import { useBanner } from '@/contexts/BannerContext';
import { COLORS, SPACING, RADIUS } from '@/constants/theme';
import { ONBOARDING_STEPS } from './steps';
import { useResendCooldown } from './useResendCooldown';

type Props = {
  navigation: NativeStackNavigationProp<AuthStackParamList, 'VerifyOtp'>;
  route: RouteProp<AuthStackParamList, 'VerifyOtp'>;
};

const OTP_LENGTH = 6;

export function VerifyOtpScreen({ navigation, route }: Props) {
  const { phone, cooldownUntil } = route.params;
  const { show } = useBanner();
  const [otp, setOtp] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resending, setResending] = useState(false);
  // Continues the countdown PhoneAuth started, so arriving here isn't a free
  // second SMS.
  const cooldown = useResendCooldown(cooldownUntil);
  // Auto-submit fires from onChangeText, where the `loading` state hasn't
  // re-rendered yet — a ref is what actually keeps iOS's SMS autofill (which can
  // set all six digits twice) from verifying the same code twice.
  const verifying = useRef(false);

  async function verify(code: string) {
    if (verifying.current) return;
    verifying.current = true;
    setLoading(true);
    let hasProfile: boolean | null;
    try {
      ({ hasProfile } = await verifyOtp(phone, code));
    } catch (err) {
      haptics.error();
      console.warn(`[VerifyOtp] verify failed: ${describeError(err)}`);
      setError('That code didn’t work. Check it and try again.');
      return;
    } finally {
      verifying.current = false;
      setLoading(false);
    }

    if (hasProfile === false) {
      // No profile row: a brand-new registration, and THIS is the point it
      // becomes knowable. Everything before it is identical for both kinds of
      // user, on purpose — a pre-send check of whether a number is registered
      // would be the phone oracle #92 item 4 closed.
      //
      // Purpose first: the longer pitch, which only a registration sees. (Intro,
      // before phone entry, is the short one everyone gets.) No success haptic —
      // the "you're in" buzz belongs to profile creation, and firing both would
      // make signup buzz twice for one event.
      navigation.navigate('Purpose', { phone });
      return;
    }
    // Returning user — RootNavigator's onAuthStateChange will switch to App
    // automatically. `null` means the profile lookup failed, not that there's no
    // profile: stay put and let that same listener decide, rather than risking
    // SetupProfile for someone who already has an account. Either way they're
    // authenticated, so this is where their flow is rewarded.
    haptics.success();
  }

  function handleChange(raw: string) {
    const digits = raw.replace(/\D/g, '').slice(0, OTP_LENGTH);
    // Tick on the way up only — backspacing shouldn't buzz (same guard shape as
    // SegmentedControl). Six digits is a countable sequence; this is the one
    // input in the flow worth ticking, since the keyboard already clicks.
    if (digits.length > otp.length) haptics.select();
    setOtp(digits);
    setError(null);
    // Auto-submit: the last digit landing IS the submit. Covers both typing and
    // the oneTimeCode autofill above the keyboard, which fills all six at once.
    if (digits.length === OTP_LENGTH) verify(digits);
  }

  async function handleResend() {
    haptics.lightTap();
    setResending(true);
    try {
      await sendOtp(phone);
    } catch (err) {
      console.warn(`[VerifyOtp] resend failed: ${describeError(err)}`);
      show({ title: 'Could not send a new code', message: 'Check your connection and try again.', icon: 'alert-circle' });
      return;
    } finally {
      setResending(false);
    }
    cooldown.start();
    setOtp('');
    setError(null);
    show({ title: 'New code sent', message: `We texted ${phone} again.`, icon: 'chatbubble-ellipses' });
  }

  return (
    <SafeAreaView style={styles.container}>
      <KeyboardAvoidingView
        style={styles.inner}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.header}>
          <TouchableOpacity onPress={() => navigation.goBack()} hitSlop={8}>
            <AppText variant="body" color={COLORS.textSecondary} style={styles.back}>← Back</AppText>
          </TouchableOpacity>
          <StepDots step={ONBOARDING_STEPS.otp} total={ONBOARDING_STEPS.total} />
          <View style={styles.back} />
        </View>

        <View style={styles.content}>
          <AppText variant="display">Enter the code</AppText>
          <AppText variant="body" color={COLORS.textSecondary}>Sent to {phone}</AppText>

          <TextInput
            style={[styles.input, !!error && styles.inputError]}
            value={otp}
            onChangeText={handleChange}
            placeholder="000000"
            placeholderTextColor={COLORS.textMuted}
            keyboardType="number-pad"
            // iOS puts the code it just received above the keyboard as a one-tap
            // suggestion; Android autofills it. Without these the user retypes a
            // code their phone already has, which was the flow's worst friction.
            textContentType="oneTimeCode"
            autoComplete="sms-otp"
            maxLength={OTP_LENGTH}
            autoFocus
          />

          {!!error && (
            <AppText variant="caption" color={COLORS.error} style={styles.error}>{error}</AppText>
          )}

          <TouchableOpacity
            style={[styles.button, (otp.length < OTP_LENGTH || loading) && styles.buttonDisabled]}
            onPress={() => verify(otp)}
            disabled={otp.length < OTP_LENGTH || loading}
            activeOpacity={0.8}
            accessibilityRole="button"
          >
            {loading ? (
              <ActivityIndicator color={COLORS.background} />
            ) : (
              <AppText variant="body" weight="semibold" color={COLORS.background}>Verify</AppText>
            )}
          </TouchableOpacity>

          {/* Resend lives here as well as on PhoneAuth: an undelivered SMS used
              to be recoverable only by tapping "← Back". */}
          <TouchableOpacity
            style={styles.resend}
            onPress={handleResend}
            disabled={cooldown.cooling || resending || loading}
            activeOpacity={0.7}
            accessibilityRole="button"
          >
            <AppText
              variant="caption"
              weight={cooldown.cooling ? 'regular' : 'semibold'}
              color={cooldown.cooling ? COLORS.textMuted : COLORS.brand}
            >
              {resending ? 'Sending…'
                : cooldown.cooling ? `Didn’t get it? Resend in ${cooldown.secondsLeft}s`
                : 'Didn’t get it? Send a new code'}
            </AppText>
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  inner: { flex: 1, paddingHorizontal: SPACING.xl },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingTop: SPACING.md,
  },
  back: { width: 56 },
  content: { flex: 1, justifyContent: 'center', gap: SPACING.md },
  input: {
    borderWidth: 1.5,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.md,
    paddingVertical: 14,
    fontSize: 32,
    color: COLORS.text,
    backgroundColor: COLORS.surface,
    letterSpacing: 8,
    textAlign: 'center',
    marginTop: SPACING.sm,
  },
  inputError: { borderColor: COLORS.error },
  error: { marginTop: -SPACING.sm, textAlign: 'center' },
  button: {
    backgroundColor: COLORS.brand,
    borderRadius: RADIUS.md,
    paddingVertical: 16,
    alignItems: 'center',
    marginTop: SPACING.sm,
  },
  buttonDisabled: { opacity: 0.4 },
  resend: { alignItems: 'center', paddingVertical: SPACING.xs },
});
