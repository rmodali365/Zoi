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
import { describeError, httpStatusOf, readFailureMessage } from '@/lib/errors';
import { useBanner } from '@/contexts/BannerContext';
import { COLORS, SPACING, RADIUS } from '@/constants/theme';
import { useResendCooldown } from './resendCooldown';

type Props = {
  navigation: NativeStackNavigationProp<AuthStackParamList, 'PhoneAuth'>;
};

function formatPhone(raw: string): string {
  return raw.startsWith('+') ? raw : `+1${raw.replace(/\D/g, '')}`;
}

export function PhoneAuthScreen({ navigation }: Props) {
  const { show } = useBanner();
  const [phone, setPhone] = useState('');
  const [loading, setLoading] = useState(false);
  // Which number the last code went to. The cooldown is scoped to it so fixing a
  // typo isn't punished with a 45-second wait.
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { secondsLeft, start: startCooldown } = useResendCooldown();

  const formatted = formatPhone(phone);
  const cooling = secondsLeft > 0 && sentTo === formatted;

  async function handleSendOtp() {
    haptics.lightTap();
    setError(null);
    setLoading(true);
    try {
      await sendOtp(formatted);
    } catch (err) {
      haptics.error();
      console.warn(`[PhoneAuth] send code failed: ${describeError(err)}`);
      // Two different failures, two different surfaces (see VerifyOtp for the
      // same split). A 4xx is the server rejecting the number itself, which is
      // something to fix in the field and so belongs under it; anything else is
      // the request not getting through, which is what the app-wide Banner is
      // for. Neither is an Alert any more — a system modal was the least polished
      // error surface in the app and the only one these screens had.
      const status = httpStatusOf(err);
      if (status === 429) {
        show({
          title: 'Too many requests',
          message: 'Wait a minute before asking for another code.',
          icon: 'alert-circle',
        });
      } else if (status && status >= 400 && status < 500) {
        setError("We couldn't text that number. Check it and try again.");
      } else {
        show({ title: "Couldn't send the code", message: readFailureMessage(err), icon: 'alert-circle' });
      }
      return;
    } finally {
      setLoading(false);
    }
    // Only a sent code starts the clock — a failure shouldn't lock the button.
    setSentTo(formatted);
    startCooldown();
    navigation.navigate('VerifyOtp', { phone: formatted, codeSentAt: Date.now() });
  }

  const disabled = !phone || loading || cooling;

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
          <StepDots step={1} of={3} />
          <View style={styles.headerSpacer} />
        </View>

        <View style={styles.content}>
          <AppText variant="display">What&apos;s your number?</AppText>
          <AppText variant="body" color={COLORS.textSecondary}>We&apos;ll text you a code to log in.</AppText>

          <TextInput
            style={[styles.input, !!error && styles.inputError]}
            value={phone}
            onChangeText={(next) => { setPhone(next); if (error) setError(null); }}
            placeholder="+1 (555) 000-0000"
            placeholderTextColor={COLORS.textMuted}
            keyboardType="phone-pad"
            textContentType="telephoneNumber"
            autoComplete="tel"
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
          >
            {loading ? (
              <ActivityIndicator color={COLORS.background} />
            ) : (
              <AppText variant="body" weight="semibold" color={COLORS.background}>
                {cooling ? `Resend in ${secondsLeft}s` : 'Send code'}
              </AppText>
            )}
          </TouchableOpacity>

          {cooling && (
            <AppText variant="caption" color={COLORS.textSecondary} style={styles.hint}>
              We just texted {formatted}. Enter that code, or wait to send a new one.
            </AppText>
          )}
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
});
