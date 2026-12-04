import React, { useEffect, useState } from 'react';
import {
  View, StyleSheet, TextInput, TouchableOpacity,
  SafeAreaView, KeyboardAvoidingView, Platform, ActivityIndicator, Alert,
} from 'react-native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { AuthStackParamList } from '@/types';
import { AppText } from '@/components/ui/AppText';
import { sendOtp } from '@/lib/auth';
import { COLORS, SPACING, RADIUS } from '@/constants/theme';

type Props = {
  navigation: NativeStackNavigationProp<AuthStackParamList, 'PhoneAuth'>;
};

// Resend cooldown (#92 item 9). Every "Send code" tap is an SMS: free today only
// because prod still uses Supabase test OTPs, and a real per-message cost the
// moment Twilio is wired. The button used to be disabled only while the request
// was in flight, so holding it down sent a message per tap — and this screen
// stays mounted behind VerifyOtp, so going back and tapping again hits the same
// path.
//
// This is a UX guard, not a security control: it lives in the client and a script
// never loads it. The server-side half is Supabase Auth's own SMS rate limits
// plus CAPTCHA (hCaptcha/Turnstile), which are dashboard settings and must be on
// before Twilio goes live.
const RESEND_COOLDOWN_MS = 45_000;

function formatPhone(raw: string): string {
  return raw.startsWith('+') ? raw : `+1${raw.replace(/\D/g, '')}`;
}

export function PhoneAuthScreen({ navigation }: Props) {
  const [phone, setPhone] = useState('');
  const [loading, setLoading] = useState(false);
  // Which number the last code went to, and when it stops being a resend. Scoped
  // to the number so fixing a typo isn't punished with a 45-second wait.
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  // Self-rescheduling tick that stops once the cooldown lapses, so there's no
  // interval running for the whole life of the screen.
  useEffect(() => {
    if (cooldownUntil <= now) return;
    const t = setTimeout(() => setNow(Date.now()), 500);
    return () => clearTimeout(t);
  }, [cooldownUntil, now]);

  const formatted = formatPhone(phone);
  const secondsLeft = Math.max(0, Math.ceil((cooldownUntil - now) / 1000));
  const cooling = secondsLeft > 0 && sentTo === formatted;

  async function handleSendOtp() {
    setLoading(true);
    try {
      await sendOtp(formatted);
    } catch (e) {
      Alert.alert('Error', e instanceof Error ? e.message : 'Could not send the code.');
      return;
    } finally {
      setLoading(false);
    }
    // Only a sent code starts the clock — a failure shouldn't lock the button.
    setSentTo(formatted);
    setCooldownUntil(Date.now() + RESEND_COOLDOWN_MS);
    setNow(Date.now());
    navigation.navigate('VerifyOtp', { phone: formatted });
  }

  const disabled = !phone || loading || cooling;

  return (
    <SafeAreaView style={styles.container}>
      <KeyboardAvoidingView
        style={styles.inner}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <TouchableOpacity style={styles.back} onPress={() => navigation.goBack()}>
          <AppText variant="body" color={COLORS.textSecondary}>← Back</AppText>
        </TouchableOpacity>

        <View style={styles.content}>
          <AppText variant="display">What's your number?</AppText>
          <AppText variant="body" color={COLORS.textSecondary}>We'll text you a code to log in.</AppText>

          <TextInput
            style={styles.input}
            value={phone}
            onChangeText={setPhone}
            placeholder="+1 (555) 000-0000"
            placeholderTextColor={COLORS.textMuted}
            keyboardType="phone-pad"
            autoFocus
          />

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
  back: { paddingTop: SPACING.md },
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
