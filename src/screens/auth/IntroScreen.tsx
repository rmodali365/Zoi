import React, { useEffect, useRef, useState } from 'react';
import {
  View, StyleSheet, TouchableOpacity, SafeAreaView, Pressable,
  Animated, Easing, AccessibilityInfo,
} from 'react-native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { AuthStackParamList } from '@/types';
import { AppText } from '@/components/ui/AppText';
import { ZoiMark } from '@/components/ui/ZoiMark';
import { hasSession } from '@/lib/auth';
import { hasSeenIntro, markIntroSeen } from '@/lib/introSeen';
import { haptics } from '@/lib/haptics';
import { COLORS, SPACING, RADIUS } from '@/constants/theme';

type Props = {
  navigation: NativeStackNavigationProp<AuthStackParamList, 'Intro'>;
};

// The pitch, typed out (#109). This absorbed the old WelcomeScreen rather than
// sitting in front of it: two near-empty screens back to back cost a tap and say
// less than one does. The mark, wordmark and tagline are static; only the blurb
// types.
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

// The reveal plays at most ONCE, and only for a brand-new registration. Two
// independent gates, because the Auth stack mounts for more reasons than a fresh
// signup (#114 review — it was replaying on every launch):
//
//   1. the persisted seen flag (lib/introSeen.ts), claimed the moment the reveal
//      starts, so quitting part-way through doesn't buy a second play; and
//   2. whether a session already exists — someone who verified an OTP and quit
//      before finishing SetupProfile comes back into this same stack, and they
//      are not a new user being pitched to.
//
// Neither alone is enough: the flag is per-install state that a reinstall clears,
// and the session check says nothing about someone who opens the app repeatedly
// without ever signing up.

function isTickable(ch: string): boolean {
  return /[A-Za-z0-9]/.test(ch);
}

export function IntroScreen({ navigation }: Props) {
  // How many characters are visible.
  const [revealed, setRevealed] = useState(0);
  // null = still deciding (the storage, session and accessibility reads are all
  // async). true = show the whole blurb at once, with no ticks.
  const [instant, setInstant] = useState<boolean | null>(null);
  const lastTick = useRef(0);
  const ctaFade = useRef(new Animated.Value(0)).current;

  const done = instant === true || revealed >= BLURB.length;

  useEffect(() => {
    let cancelled = false;

    // Every probe catches its own failure. They used to share one Promise.all
    // rejection handler, so a single unavailable API threw away the other
    // answers — including the seen flag, the one thing that stops the replay.
    // Each fallback is the conservative one: don't play.
    Promise.all([
      hasSeenIntro(),
      hasSession().catch(() => true),
      AccessibilityInfo.isReduceMotionEnabled().catch(() => false),
      AccessibilityInfo.isScreenReaderEnabled().catch(() => false),
    ]).then(([seen, signedIn, reduceMotion, screenReader]) => {
      if (cancelled) return;
      const play = !seen && !signedIn && !reduceMotion && !screenReader;
      setInstant(!play);
      // Claim the play up front. Writing the flag on completion is what let a
      // relaunch mid-reveal start the whole thing over.
      if (play) markIntroSeen();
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
            onPress={() => { haptics.lightTap(); navigation.navigate('PhoneAuth'); }}
            activeOpacity={0.8}
            accessibilityRole="button"
          >
            <AppText variant="body" weight="semibold" color={COLORS.background}>Get started</AppText>
          </TouchableOpacity>
          <AppText variant="footnote" style={styles.legal}>
            By continuing you agree to our Terms of Service and Privacy Policy.
          </AppText>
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
  legal: { textAlign: 'center', lineHeight: 18 },
  skipLayer: {
    position: 'absolute',
    top: 0, left: 0, right: 0, bottom: 0,
    alignItems: 'center',
    justifyContent: 'flex-end',
    paddingBottom: SPACING.xxl,
  },
  skipHint: { textAlign: 'center' },
});
