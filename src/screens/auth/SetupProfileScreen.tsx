import React, { useEffect, useState } from 'react';
import {
  View, StyleSheet, TextInput, TouchableOpacity,
  SafeAreaView, KeyboardAvoidingView, Platform, ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RouteProp } from '@react-navigation/native';
import { AuthStackParamList } from '@/types';
import { AppText } from '@/components/ui/AppText';
import { StepDots } from '@/components/ui/StepDots';
import { getMyUserId } from '@/lib/auth';
import { cleanHandle, createProfile, handleTaken } from '@/lib/users';
import { haptics } from '@/lib/haptics';
import { describeError, readFailureMessage } from '@/lib/errors';
import { useBanner } from '@/contexts/BannerContext';
import { COLORS, SPACING, RADIUS } from '@/constants/theme';
import { ONBOARDING_STEPS } from './steps';

type Props = {
  navigation: NativeStackNavigationProp<AuthStackParamList, 'SetupProfile'>;
  route: RouteProp<AuthStackParamList, 'SetupProfile'>;
};

// Long enough that it isn't a request per keystroke, short enough that the answer
// lands before they reach for Continue. Same shape as FindPeople's search.
const HANDLE_DEBOUNCE_MS = 350;

// 'unknown' means the live check couldn't run (offline, or still too short) —
// never a blocker, because the submit-time check and the unique index are the
// actual authorities.
type HandleState = 'unknown' | 'checking' | 'available' | 'taken';

export function SetupProfileScreen({ navigation, route }: Props) {
  const { phone } = route.params;
  const { show } = useBanner();
  const [name, setName] = useState('');
  const [handle, setHandle] = useState('');
  const [loading, setLoading] = useState(false);
  const [handleState, setHandleState] = useState<HandleState>('unknown');
  const [error, setError] = useState<string | null>(null);

  const handleClean = cleanHandle(handle);

  // Live availability, so "that handle is taken" arrives while they're still
  // looking at the field instead of as a modal after they commit.
  useEffect(() => {
    if (handleClean.length < 2) {
      setHandleState('unknown');
      return;
    }
    setHandleState('checking');
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const taken = await handleTaken(handleClean);
        // The timeout is cleared on every keystroke, but a request already in
        // flight isn't — without this guard a slow answer for an old handle can
        // land after a newer one.
        if (cancelled) return;
        setHandleState(taken ? 'taken' : 'available');
        if (!taken) haptics.select();
      } catch (err) {
        console.warn(`[SetupProfile] handle check failed: ${describeError(err)}`);
        if (!cancelled) setHandleState('unknown');
      }
    }, HANDLE_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [handleClean]);

  const canContinue =
    name.trim().length > 0 && handleClean.length >= 2 && handleState !== 'taken' && !loading;

  async function handleContinue() {
    setError(null);
    setLoading(true);
    try {
      const userId = await getMyUserId();
      if (!userId) {
        haptics.error();
        setError('Your session expired. Go back and sign in again.');
        return;
      }

      if (await handleTaken(handleClean)) {
        haptics.error();
        setHandleState('taken');
        return;
      }

      await createProfile({ id: userId, name: name.trim(), handle: handleClean, phone });
      // The account now exists — the one "you're in" moment in the flow. The
      // welcome banner comes at the end, once the app is actually on screen.
      haptics.success();
      // Deliberately does NOT flip setProfileComplete yet: that swaps the whole
      // stack to App, and the two steps after this one (friends, notifications)
      // live in the Auth stack. NotificationPermission is what finishes signup.
      navigation.navigate('FindFriends');
    } catch (err) {
      haptics.error();
      console.warn(`[SetupProfile] create profile failed: ${describeError(err)}`);
      // 23505 is the handle's unique index — the live check and the pre-check
      // both race it, so the collision has to be readable here too.
      if ((err as { code?: string } | null)?.code === '23505') {
        setHandleState('taken');
      } else {
        show({ title: 'Could not create your profile', message: readFailureMessage(err), icon: 'alert-circle' });
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <SafeAreaView style={styles.container}>
      <KeyboardAvoidingView
        style={styles.inner}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.header}>
          <StepDots step={ONBOARDING_STEPS.profile} total={ONBOARDING_STEPS.total} />
        </View>

        <View style={styles.content}>
          <AppText variant="display">Set up your profile</AppText>
          <AppText variant="body" color={COLORS.textSecondary} style={styles.subtitle}>
            This is how friends will find and recognize you.
          </AppText>

          <View style={styles.fields}>
            <View style={styles.field}>
              <AppText variant="caption" weight="medium" color={COLORS.textSecondary} style={styles.label}>Your name</AppText>
              <TextInput
                style={styles.input}
                value={name}
                onChangeText={(text) => { setName(text); setError(null); }}
                placeholder="First Last"
                placeholderTextColor={COLORS.textMuted}
                autoCapitalize="words"
                autoCorrect={false}
                returnKeyType="next"
                maxLength={50}
              />
            </View>

            <View style={styles.field}>
              <AppText variant="caption" weight="medium" color={COLORS.textSecondary} style={styles.label}>Handle</AppText>
              <View style={styles.handleRow}>
                <AppText variant="headline" weight="regular" color={COLORS.textSecondary} style={styles.atSign}>@</AppText>
                <TextInput
                  style={[styles.input, styles.handleInput, handleState === 'taken' && styles.inputError]}
                  value={handle}
                  onChangeText={(text) => { setHandle(text); setError(null); }}
                  placeholder="yourhandle"
                  placeholderTextColor={COLORS.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  returnKeyType="done"
                  maxLength={20}
                />
                {handleState === 'checking' && <ActivityIndicator color={COLORS.textMuted} />}
                {handleState === 'available' && (
                  <Ionicons name="checkmark-circle" size={20} color={COLORS.brand} />
                )}
                {handleState === 'taken' && (
                  <Ionicons name="close-circle" size={20} color={COLORS.error} />
                )}
              </View>
              {handleState === 'taken' ? (
                <AppText variant="caption" color={COLORS.error} style={styles.handleHint}>
                  @{handleClean} is taken. Try another.
                </AppText>
              ) : handleState === 'available' ? (
                <AppText variant="caption" color={COLORS.brand} style={styles.handleHint}>
                  @{handleClean} is available.
                </AppText>
              ) : handle.length > 0 && handle !== handleClean ? (
                <AppText variant="caption" style={styles.handleHint}>Will be saved as @{handleClean}</AppText>
              ) : null}
            </View>
          </View>

          {!!error && (
            <AppText variant="caption" color={COLORS.error}>{error}</AppText>
          )}

          <TouchableOpacity
            style={[styles.button, !canContinue && styles.buttonDisabled]}
            onPress={handleContinue}
            disabled={!canContinue}
            activeOpacity={0.8}
            accessibilityRole="button"
          >
            {loading ? (
              <ActivityIndicator color={COLORS.background} />
            ) : (
              <AppText variant="body" weight="semibold" color={COLORS.background}>Continue</AppText>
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
  header: { alignItems: 'center', paddingTop: SPACING.md },
  content: { flex: 1, justifyContent: 'center', gap: SPACING.lg },
  subtitle: { lineHeight: 24, marginTop: -SPACING.sm },
  fields: { gap: SPACING.md },
  field: { gap: SPACING.xs },
  label: { textTransform: 'uppercase', letterSpacing: 0.5 },
  input: {
    borderWidth: 1.5,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.md,
    paddingVertical: 14,
    fontSize: 17,
    color: COLORS.text,
    backgroundColor: COLORS.surface,
  },
  inputError: { borderColor: COLORS.error },
  handleRow: { flexDirection: 'row', alignItems: 'center', gap: SPACING.xs },
  atSign: { paddingBottom: 1 },
  handleInput: { flex: 1 },
  handleHint: { marginTop: 2 },
  button: {
    backgroundColor: COLORS.brand,
    borderRadius: RADIUS.md,
    paddingVertical: 16,
    alignItems: 'center',
    marginTop: SPACING.sm,
  },
  buttonDisabled: { opacity: 0.4 },
});
