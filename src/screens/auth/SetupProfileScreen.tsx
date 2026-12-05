import React, { useEffect, useRef, useState } from 'react';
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
import { useAuthContext } from '@/contexts/AuthContext';
import { COLORS, SPACING, RADIUS } from '@/constants/theme';

type Props = {
  navigation: NativeStackNavigationProp<AuthStackParamList, 'SetupProfile'>;
  route: RouteProp<AuthStackParamList, 'SetupProfile'>;
};

// Long enough that a handle isn't looked up on every keystroke, short enough that
// the answer is there before the user reaches for Continue. Same shape as the
// search debounce in FindPeopleScreen / LocationSearch.
const CHECK_DEBOUNCE_MS = 350;

// Matches the `handle` minimum the DB expects, and the point below which checking
// availability is pointless.
const MIN_HANDLE = 2;

// 'unknown' is a failed lookup, kept distinct from 'available' on purpose: a
// refused or unreachable query must not draw a green tick.
type Availability = 'idle' | 'checking' | 'available' | 'taken' | 'unknown';

export function SetupProfileScreen({ route }: Props) {
  const { phone } = route.params;
  const { show } = useBanner();
  const { setProfileComplete } = useAuthContext();
  const [name, setName] = useState('');
  const [handle, setHandle] = useState('');
  const [loading, setLoading] = useState(false);
  const [availability, setAvailability] = useState<Availability>('idle');
  const [handleError, setHandleError] = useState<string | null>(null);

  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The handle the newest effect run is about, so a slow reply for an older one
  // can't overwrite the answer for what's actually in the field.
  const checkingFor = useRef('');
  // Guards the availability tick: one buzz when a handle *becomes* free, not one
  // per debounced check while they keep typing a free one.
  const wasAvailable = useRef(false);

  const handleClean = cleanHandle(handle);

  // Live availability, replacing the submit-time-only check that reported a
  // collision through a modal after the user had already committed.
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    setHandleError(null);

    if (handleClean.length < MIN_HANDLE) {
      setAvailability('idle');
      wasAvailable.current = false;
      return;
    }

    checkingFor.current = handleClean;
    setAvailability('checking');
    debounceRef.current = setTimeout(async () => {
      try {
        const taken = await handleTaken(handleClean);
        if (checkingFor.current !== handleClean) return;
        setAvailability(taken ? 'taken' : 'available');
        if (taken) {
          wasAvailable.current = false;
        } else {
          if (!wasAvailable.current) haptics.select();
          wasAvailable.current = true;
        }
      } catch (err) {
        if (checkingFor.current !== handleClean) return;
        console.warn(`[SetupProfile] handle check failed: ${describeError(err)}`);
        setAvailability('unknown');
        wasAvailable.current = false;
      }
    }, CHECK_DEBOUNCE_MS);

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [handleClean]);

  // Only a known collision blocks Continue. A check still in flight does not:
  // the unique index catches it on insert anyway, and a slow lookup holding the
  // form hostage would be worse than the error it prevents.
  const canContinue =
    name.trim().length > 0
    && handleClean.length >= MIN_HANDLE
    && availability !== 'taken'
    && !loading;

  async function handleContinue() {
    setLoading(true);
    setHandleError(null);
    try {
      const userId = await getMyUserId();
      if (!userId) {
        haptics.error();
        show({
          title: 'Session expired',
          message: 'Sign in again to finish setting up your profile.',
          icon: 'alert-circle',
        });
        return;
      }

      // No pre-flight handleTaken here any more. The unique index on `handle` is
      // the only authority that can't go stale between the check and the insert,
      // and the live check above has already told the user what to expect — so
      // the collision is read off the insert (23505) instead of paying for an
      // extra round trip that a race could still beat.
      await createProfile({ id: userId, name: name.trim(), handle: handleClean, phone });

      // The "you're in" moment. The stack swap that follows is instant and
      // silent, so this is the pairing the rest of the app uses for something
      // good happening (see RankExperienceScreen).
      haptics.success();
      show({
        title: 'Welcome to Zoi',
        message: 'Log your first experience to start your list.',
        icon: 'sparkles',
      });
      // Signals RootNavigator to switch to App
      setProfileComplete(true);
    } catch (err) {
      haptics.error();
      console.warn(`[SetupProfile] profile creation failed: ${describeError(err)}`);
      if ((err as { code?: string } | null)?.code === '23505') {
        setAvailability('taken');
        setHandleError('That handle was just taken. Pick another.');
      } else {
        show({ title: "Couldn't create your profile", message: readFailureMessage(err), icon: 'alert-circle' });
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
          <StepDots step={3} of={3} />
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
                onChangeText={setName}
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
                  style={[styles.input, styles.handleInput, availability === 'taken' && styles.inputError]}
                  value={handle}
                  onChangeText={setHandle}
                  placeholder="yourhandle"
                  placeholderTextColor={COLORS.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  returnKeyType="done"
                  maxLength={20}
                />
                <View style={styles.statusSlot}>
                  {availability === 'checking' && <ActivityIndicator color={COLORS.textMuted} size="small" />}
                  {availability === 'available' && (
                    <Ionicons name="checkmark-circle" size={22} color={COLORS.brand} />
                  )}
                  {availability === 'taken' && (
                    <Ionicons name="close-circle" size={22} color={COLORS.error} />
                  )}
                </View>
              </View>

              {handleError ? (
                <AppText variant="caption" color={COLORS.error} style={styles.handleHint}>{handleError}</AppText>
              ) : availability === 'taken' ? (
                <AppText variant="caption" color={COLORS.error} style={styles.handleHint}>
                  @{handleClean} is taken. Try another.
                </AppText>
              ) : availability === 'unknown' ? (
                <AppText variant="caption" color={COLORS.textSecondary} style={styles.handleHint}>
                  Couldn&apos;t check that handle right now — you can still continue.
                </AppText>
              ) : handle.length > 0 && handle !== handleClean ? (
                <AppText variant="caption" style={styles.handleHint}>Will be saved as @{handleClean}</AppText>
              ) : null}
            </View>
          </View>

          <TouchableOpacity
            style={[styles.button, !canContinue && styles.buttonDisabled]}
            onPress={handleContinue}
            disabled={!canContinue}
            activeOpacity={0.8}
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
  header: { paddingTop: SPACING.md, alignItems: 'center' },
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
  // Fixed width so the field doesn't resize as the check resolves.
  statusSlot: { width: 22, alignItems: 'center' },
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
