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
import { describeError, httpStatusOf, readFailureMessage } from '@/lib/errors';
import { useBanner } from '@/contexts/BannerContext';
import { COLORS, SPACING, RADIUS } from '@/constants/theme';
import { RESEND_COOLDOWN_MS, useResendCooldown } from './resendCooldown';

type Props = {
  navigation: NativeStackNavigationProp<AuthStackParamList, 'VerifyOtp'>;
  route: RouteProp<AuthStackParamList, 'VerifyOtp'>;
};

const OTP_LENGTH = 6;

export function VerifyOtpScreen({ navigation, route }: Props) {
  const { phone, codeSentAt } = route.params;
  const { show } = useBanner();
  const [otp, setOtp] = useState('');
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Set when a code is accepted but the profile lookup behind it failed, so the
  // screen says something rather than sitting there looking broken (see below).
  const [settling, setSettling] = useState(false);
  // The last code we submitted. Auto-submit is keyed on it so a rejected code
  // isn't retried on its own every time the screen re-renders.
  const submittedFor = useRef<string | null>(null);

  // The cooldown continues the one the send that got us here started, rather than
  // beginning fresh — otherwise reaching this screen would hand out a free extra
  // SMS the moment it mounted.
  const { secondsLeft, start: startCooldown } = useResendCooldown(codeSentAt + RESEND_COOLDOWN_MS);

  async function handleVerify(code: string) {
    submittedFor.current = code;
    setError(null);
    setLoading(true);
    let hasProfile: boolean | null;
    try {
      ({ hasProfile } = await verifyOtp(phone, code));
    } catch (err) {
      haptics.error();
      console.warn(`[VerifyOtp] verify failed: ${describeError(err)}`);
      // Same split as PhoneAuth: a 4xx is the code being wrong, which belongs
      // under the field; anything else is the request failing, which is the
      // Banner's job.
      const status = httpStatusOf(err);
      if (status && status >= 400 && status < 500 && status !== 429) {
        setError('That code is not right. Check it, or send a new one.');
      } else {
        // The code was never judged — the request didn't get through — so let the
        // same six digits auto-submit again rather than making them find Verify.
        submittedFor.current = null;
        show({ title: "Couldn't check that code", message: readFailureMessage(err), icon: 'alert-circle' });
      }
      return;
    } finally {
      setLoading(false);
    }

    if (hasProfile === false) {
      // New user — collect their name and handle. No success buzz here: the
      // "you're in" moment for them is profile creation, and firing both would
      // spend it twice.
      navigation.navigate('SetupProfile', { phone });
      return;
    }

    if (hasProfile === true) {
      // Returning user. RootNavigator's onAuthStateChange swaps the whole stack
      // out from under them, so this is the only chance to acknowledge it — until
      // now the most rewarding moment in onboarding had no feedback at all.
      haptics.success();
      return;
    }

    // `null` means the profile lookup failed, not that there's no profile: stay
    // put and let that same listener decide, rather than risking SetupProfile for
    // someone who already has an account. It can also leave them sitting on an
    // accepted code with nothing happening, so say so.
    setSettling(true);
  }

  function handleChange(next: string) {
    const digits = next.replace(/\D/g, '').slice(0, OTP_LENGTH);
    // Six digits is a countable sequence worth ticking — but only on the way up,
    // so backspacing is silent (the same guard SegmentedControl uses on re-tap).
    if (digits.length > otp.length) haptics.select();
    setOtp(digits);
    if (error) setError(null);
    if (settling) setSettling(false);
    // Auto-submit the instant the last digit lands, typed or filled in from the
    // SMS by iOS. Finding "Verify" after that was pure friction.
    if (digits.length === OTP_LENGTH && digits !== submittedFor.current && !loading) {
      void handleVerify(digits);
    }
  }

  async function handleResend() {
    haptics.lightTap();
    setError(null);
    setResending(true);
    try {
      await sendOtp(phone);
    } catch (err) {
      haptics.error();
      console.warn(`[VerifyOtp] resend failed: ${describeError(err)}`);
      const status = httpStatusOf(err);
      show({
        title: "Couldn't send a new code",
        message: status === 429
          ? 'Wait a minute before asking for another code.'
          : readFailureMessage(err),
        icon: 'alert-circle',
      });
      return;
    } finally {
      setResending(false);
    }
    startCooldown();
    setOtp('');
    submittedFor.current = null;
    show({ title: 'Code sent', message: `We texted a new code to ${phone}.` });
  }

  const cooling = secondsLeft > 0;
  const submitDisabled = otp.length < OTP_LENGTH || loading;

  return (
    <SafeAreaView style={styles.container}>
      <KeyboardAvoidingView
        style={styles.inner}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.header}>
          <TouchableOpacity style={styles.back} onPress={() => navigation.goBack()}>
            <AppText variant="body" color={COLORS.textSecondary}>← Back</AppText>
          </TouchableOpacity>
          <StepDots step={2} of={3} />
          <View style={styles.headerSpacer} />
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
            // The one-line fix that removes the most friction in the flow: iOS
            // offers the code it just saw in the SMS above the keyboard, and
            // Android autofills it outright.
            textContentType="oneTimeCode"
            autoComplete="sms-otp"
            maxLength={OTP_LENGTH}
            autoFocus
          />

          {!!error && (
            <AppText variant="caption" color={COLORS.error} style={styles.message}>{error}</AppText>
          )}
          {settling && !error && (
            <AppText variant="caption" color={COLORS.textSecondary} style={styles.message}>
              Code accepted — getting your account ready.
            </AppText>
          )}

          <TouchableOpacity
            style={[styles.button, submitDisabled && styles.buttonDisabled]}
            onPress={() => handleVerify(otp)}
            disabled={submitDisabled}
            activeOpacity={0.8}
          >
            {loading ? (
              <ActivityIndicator color={COLORS.background} />
            ) : (
              <AppText variant="body" weight="semibold" color={COLORS.background}>Verify</AppText>
            )}
          </TouchableOpacity>

          {/* Recovering from an undelivered SMS used to mean tapping "← Back". */}
          <TouchableOpacity
            onPress={handleResend}
            disabled={cooling || resending || loading}
            activeOpacity={0.7}
            style={styles.resend}
          >
            {resending ? (
              <ActivityIndicator color={COLORS.textSecondary} />
            ) : (
              <AppText
                variant="caption"
                weight={cooling ? 'regular' : 'semibold'}
                color={cooling ? COLORS.textMuted : COLORS.brand}
              >
                {cooling ? `Didn't get it? Resend in ${secondsLeft}s` : 'Send a new code'}
              </AppText>
            )}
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
    flexDirection: 'row',
    alignItems: 'center',
    paddingTop: SPACING.md,
  },
  back: { flex: 1 },
  headerSpacer: { flex: 1 },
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
  message: { marginTop: -SPACING.sm, textAlign: 'center' },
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
