import React, { useState } from 'react';
import {
  View, StyleSheet, TextInput, TouchableOpacity,
  SafeAreaView, KeyboardAvoidingView, Platform, ActivityIndicator,
} from 'react-native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { AuthStackParamList } from '@/types';
import { AppText } from '@/components/ui/AppText';
import { StepDots } from '@/components/ui/StepDots';
import { sendOtp } from '@/lib/auth';
import { haptics } from '@/lib/haptics';
import { describeError, readFailureMessage } from '@/lib/errors';
import { COLORS, SPACING, RADIUS } from '@/constants/theme';
import { ONBOARDING_STEPS } from './steps';
import { useResendCooldown } from './useResendCooldown';

type Props = {
  navigation: NativeStackNavigationProp<AuthStackParamList, 'PhoneAuth'>;
};

// Phone entry, reached from Intro. The same screen for EVERYONE, new and
// returning: which of the two this is cannot be known until the OTP comes back,
// and asking the server beforehand would be a "is this number registered?"
// oracle of exactly the kind #92 item 4 closed.

function formatPhone(raw: string): string {
  return raw.startsWith('+') ? raw : `+1${raw.replace(/\D/g, '')}`;
}

// Supabase Auth rejects a bad number with a usable message ("Invalid phone
// number"), so show it; anything else is a transport failure and gets the shared
// copy. Either way describeError goes to the log, per the repo's convention.
function sendFailureMessage(err: unknown): string {
  const message = (err as { message?: string } | null)?.message;
  return message || readFailureMessage(err);
}

export function PhoneAuthScreen({ navigation }: Props) {
  const [phone, setPhone] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Which number the last code went to. The cooldown is scoped to it so fixing a
  // typo isn't punished with a 45-second wait.
  const [sentTo, setSentTo] = useState<string | null>(null);
  const cooldown = useResendCooldown();

  const formatted = formatPhone(phone);
  const cooling = cooldown.cooling && sentTo === formatted;

  async function handleSendOtp() {
    haptics.lightTap();
    setError(null);
    setLoading(true);
    try {
      await sendOtp(formatted);
    } catch (err) {
      haptics.error();
      console.warn(`[PhoneAuth] send code failed: ${describeError(err)}`);
      setError(sendFailureMessage(err));
      return;
    } finally {
      setLoading(false);
    }
    // Only a sent code starts the clock — a failure shouldn't lock the button.
    const until = cooldown.start();
    setSentTo(formatted);
    // Hand the cooldown forward so VerifyOtp's resend continues this countdown
    // rather than offering a free second SMS the moment it mounts.
    navigation.navigate('VerifyOtp', { phone: formatted, cooldownUntil: until });
  }

  const disabled = !phone || loading || cooling;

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
          <StepDots step={ONBOARDING_STEPS.phone} total={ONBOARDING_STEPS.total} />
          <View style={styles.back} />
        </View>

        <View style={styles.content}>
          <AppText variant="display">What's your number?</AppText>
          <AppText variant="body" color={COLORS.textSecondary}>We'll text you a code to log in.</AppText>

          <TextInput
            style={[styles.input, !!error && styles.inputError]}
            value={phone}
            onChangeText={(text) => { setPhone(text); setError(null); }}
            placeholder="+1 (555) 000-0000"
            placeholderTextColor={COLORS.textMuted}
            keyboardType="phone-pad"
            autoFocus
          />

          {!!error && (
            <AppText variant="caption" color={COLORS.error} style={styles.error}>{error}</AppText>
          )}

          <TouchableOpacity
            style={[styles.button, disabled && styles.buttonDisabled]}
            onPress={handleSendOtp}
            disabled={disabled}
            activeOpacity={0.8}
            accessibilityRole="button"
          >
            {loading ? (
              <ActivityIndicator color={COLORS.background} />
            ) : (
              <AppText variant="body" weight="semibold" color={COLORS.background}>
                {cooling ? `Resend in ${cooldown.secondsLeft}s` : 'Send code'}
              </AppText>
            )}
          </TouchableOpacity>

          {cooling && (
            <AppText variant="caption" color={COLORS.textSecondary} style={styles.hint}>
              We just texted {formatted}. Enter that code, or wait to send a new one.
            </AppText>
          )}

          {/* Lives here rather than on Intro, where it started: verifying the
              code is what creates the auth user, so the agreement belongs
              beside the button that sends it. */}
          <AppText variant="footnote" style={styles.legal}>
            By continuing you agree to our Terms of Service and Privacy Policy.
          </AppText>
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
    fontSize: 18,
    color: COLORS.text,
    backgroundColor: COLORS.surface,
    marginTop: SPACING.sm,
  },
  inputError: { borderColor: COLORS.error },
  error: { marginTop: -SPACING.sm },
  button: {
    backgroundColor: COLORS.brand,
    borderRadius: RADIUS.md,
    paddingVertical: 16,
    alignItems: 'center',
    marginTop: SPACING.sm,
  },
  buttonDisabled: { opacity: 0.4 },
  hint: { textAlign: 'center' },
  legal: { textAlign: 'center', lineHeight: 18, marginTop: SPACING.sm },
});
