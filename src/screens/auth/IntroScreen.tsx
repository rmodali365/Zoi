import React, { useEffect, useRef, useState } from 'react';
import {
  View, StyleSheet, TouchableOpacity, SafeAreaView, Pressable,
  Animated, Easing, AccessibilityInfo,
} from 'react-native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RouteProp } from '@react-navigation/native';
import { AuthStackParamList } from '@/types';
import { AppText } from '@/components/ui/AppText';
import { ZoiMark } from '@/components/ui/ZoiMark';
import { StepDots } from '@/components/ui/StepDots';
import { haptics } from '@/lib/haptics';
import { COLORS, SPACING, RADIUS } from '@/constants/theme';
import { ONBOARDING_STEPS } from './steps';

type Props = {
  navigation: NativeStackNavigationProp<AuthStackParamList, 'Intro'>;
  route: RouteProp<AuthStackParamList, 'Intro'>;
};

// The pitch, typed out (#109). This absorbed the old WelcomeScreen rather than
// sitting in front of it: two near-empty screens back to back cost a tap and say
// less than one does. The mark, wordmark and tagline are static; only the blurb
// types.
//
// WHERE IT SITS: the first screen of registration, immediately after a verified
// OTP comes back with no profile row — NOT in front of phone entry, which is
// where it started and which showed the pitch to every returning user opening
// the app. That placement also needed a persisted "seen" flag to stop it
// replaying; this one needs nothing, because lacking a profile row is already a
// once-per-account condition. The only way to see it twice is to abandon a
// registration part-way and start another, which is still a registration.
//
// Copy is the product's actual differentiator — one ranked list, no stars, trips
// as shareable itineraries — because nothing else in the app ever explains it.
// Keep it SHORT: the reveal is dead time, and at REVEAL_MS/char the length below
// is the budget. Re-tune REVEAL_MS on a device if the copy changes.
const BLURB =
  'No stars, no scores — everything you do goes head-to-head against the rest '
  + 'of your list. Your trips become itineraries friends can steal.';

// ~3.5s for the blurb above. Fast enough not to be a wait, slow enough to read.
const REVEAL_MS = 26;

// Haptics are throttled INDEPENDENTLY of the reveal. One impact per character at
// REVEAL_MS coalesces on the Taptic Engine into a single audible buzz; a minimum
// gap of ~2 characters reads as texture instead. Punctuation and spaces are
// skipped, so the rhythm follows the words.
const TICK_MIN_GAP_MS = 58;

function isTickable(ch: string): boolean {
  return /[A-Za-z0-9]/.test(ch);
}

export function IntroScreen({ navigation, route }: Props) {
  const { phone } = route.params;
  // How many characters are visible.
  const [revealed, setRevealed] = useState(0);
  // null = still deciding (the accessibility reads are async). true = show the
  // whole blurb at once, with no ticks.
  const [instant, setInstant] = useState<boolean | null>(null);
  const lastTick = useRef(0);
  const ctaFade = useRef(new Animated.Value(0)).current;

  const done = instant === true || revealed >= BLURB.length;

  useEffect(() => {
    let cancelled = false;

    // Each probe catches its own failure rather than sharing one rejection
    // handler, where a single unavailable API would decide the question on its
    // own. Falling back to false means an unreadable preference animates, which
    // is the right way round: the reveal is the only reason this screen exists.
    Promise.all([
      AccessibilityInfo.isReduceMotionEnabled().catch(() => false),
      AccessibilityInfo.isScreenReaderEnabled().catch(() => false),
    ]).then(([reduceMotion, screenReader]) => {
      if (!cancelled) setInstant(reduceMotion || screenReader);
    });

    // Reduced motion can be switched on mid-reveal (Control Center shortcut), so
    // honour it live rather than only at mount.
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', (enabled) => {
      if (enabled && !cancelled) setInstant(true);
    });

    return () => {
      cancelled = true;
      sub.remove();
    };
  }, []);

  // The reveal. A self-rescheduling setTimeout rather than an interval, so it
  // cleans up predictably and a skip just cancels the pending tick.
  useEffect(() => {
    if (instant !== false || revealed >= BLURB.length) return;
    const t = setTimeout(() => {
      const ch = BLURB[revealed];
      const now = Date.now();
      if (isTickable(ch) && now - lastTick.current >= TICK_MIN_GAP_MS) {
        lastTick.current = now;
        haptics.typeTick();
      }
      setRevealed((n) => n + 1);
    }, REVEAL_MS);
    return () => clearTimeout(t);
  }, [instant, revealed]);

  // Fade the CTA in with the splash's easing and duration, so the two screens
  // read as one sequence. Reduced motion gets it immediately.
  useEffect(() => {
    if (!done) return;
    if (instant) {
      ctaFade.setValue(1);
    } else {
      Animated.timing(ctaFade, {
        toValue: 1,
        duration: 450,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }).start();
    }
  }, [done, instant, ctaFade]);

  function skip() {
    haptics.lightTap();
    setRevealed(BLURB.length);
  }

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <StepDots step={ONBOARDING_STEPS.intro} total={ONBOARDING_STEPS.total} />
      </View>

      <View style={styles.content}>
        <View style={styles.hero}>
          {/* Same mark + wordmark pairing as the splash, at the size WelcomeScreen
              used before this screen absorbed it (#116) — the splash hands off to
              this one, so they have to be the same lockup. */}
          <ZoiMark size={84} />
          <AppText variant="wordmark" style={styles.wordmark}>Zoi</AppText>
          <AppText variant="title" weight="regular" color={COLORS.textSecondary} style={styles.tagline}>
            Rank what you do.{'\n'}Share your taste.
          </AppText>

          <View style={styles.blurbWrap}>
            {/* The full string at zero opacity reserves the paragraph's final
                height, so the visible copy on top of it can't reflow line by
                line as it types. Hidden from VoiceOver — the visible layer
                carries the label. */}
            <AppText
              variant="headline"
              weight="regular"
              style={styles.blurbGhost}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            >
              {BLURB}
            </AppText>
            <AppText
              variant="headline"
              weight="regular"
              color={COLORS.text}
              style={styles.blurb}
              // Always the complete string, so VoiceOver never reads out a
              // half-typed sentence.
              accessibilityLabel={BLURB}
            >
              {instant === null ? '' : done ? BLURB : BLURB.slice(0, revealed)}
            </AppText>
          </View>
        </View>

        <Animated.View style={[styles.actions, { opacity: ctaFade }]} pointerEvents={done ? 'auto' : 'none'}>
          <TouchableOpacity
            style={styles.primaryButton}
            onPress={() => { haptics.lightTap(); navigation.navigate('SetupProfile', { phone }); }}
            activeOpacity={0.8}
            accessibilityRole="button"
          >
            <AppText variant="body" weight="semibold" color={COLORS.background}>Get started</AppText>
          </TouchableOpacity>
        </Animated.View>
      </View>

      {/* Tap anywhere to finish the reveal. Sits above the content but below the
          CTA's own area only while typing, and unmounts the instant it's done so
          it can never swallow a "Get started" tap. */}
      {!done && (
        <Pressable
          style={styles.skipLayer}
          onPress={skip}
          accessibilityRole="button"
          accessibilityLabel="Show the whole intro"
        >
          <AppText variant="footnote" style={styles.skipHint}>Tap to skip</AppText>
        </Pressable>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  header: { alignItems: 'center', paddingTop: SPACING.md },
  content: {
    flex: 1,
    paddingHorizontal: SPACING.xl,
    justifyContent: 'space-between',
    paddingBottom: SPACING.xl,
  },
  hero: { flex: 1, justifyContent: 'center' },
  wordmark: { marginTop: SPACING.md, marginBottom: SPACING.md },
  tagline: { lineHeight: 28 },
  blurbWrap: { marginTop: SPACING.lg },
  blurbGhost: { opacity: 0, lineHeight: 26 },
  blurb: { position: 'absolute', left: 0, right: 0, top: 0, lineHeight: 26 },
  actions: { gap: SPACING.md },
  primaryButton: {
    backgroundColor: COLORS.brand,
    borderRadius: RADIUS.md,
    paddingVertical: 16,
    alignItems: 'center',
  },
  skipLayer: {
    position: 'absolute',
    top: 0, left: 0, right: 0, bottom: 0,
    alignItems: 'center',
    justifyContent: 'flex-end',
    paddingBottom: SPACING.xxl,
  },
  skipHint: { textAlign: 'center' },
});
