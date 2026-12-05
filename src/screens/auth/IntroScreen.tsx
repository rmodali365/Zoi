import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View, StyleSheet, TouchableOpacity, SafeAreaView, Pressable,
  Animated, Easing, AccessibilityInfo,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { AuthStackParamList } from '@/types';
import { AppText } from '@/components/ui/AppText';
import { haptics } from '@/lib/haptics';
import { COLORS, SPACING, RADIUS } from '@/constants/theme';

type Props = {
  navigation: NativeStackNavigationProp<AuthStackParamList, 'Intro'>;
};

// The pitch. Nowhere else in the app explains why there are no stars, which is the
// one thing that makes Zoi different from every other place-logging app — so it
// gets said once, here, before anything is asked of the user. Kept to ~140
// characters: at the reveal rate below that's a shade over 3s, which is about as
// long as anyone will sit through text appearing.
const BLURB =
  'No stars, no scores — everything you do goes head-to-head against the rest of '
  + 'your list. Your trips become itineraries friends can steal.';

// Per character. The reveal and the haptics run on deliberately different clocks:
const REVEAL_MS = 26;
// one impact per character at REVEAL_MS coalesces into a single buzz on the Taptic
// Engine, so ticks are throttled to a minimum gap (~1 per 2-3 characters) and skip
// anything that isn't a letter or digit. The result reads as texture, not noise.
const TICK_MIN_GAP_MS = 58;

// Match the splash's fade so the two screens read as one sequence.
const FADE_MS = 450;

// Only play the reveal once per install. It survives sign-out (so signing back in
// isn't a 3-second wait) and resets on reinstall, which tap-to-skip covers.
const SEEN_KEY = 'zoi.intro.seen.v1';

// First screen in the Auth stack, and the whole pre-signup pitch: wordmark,
// tagline, the blurb typing itself out, then "Get started". This absorbed the old
// WelcomeScreen rather than sitting in front of it — two near-empty screens back
// to back cost a tap and said less than one (issue #109).
//
// Because the Auth stack only mounts without a session, a returning signed-in user
// never gets here.
export function IntroScreen({ navigation }: Props) {
  // How much of BLURB is revealed, and whether the reveal has finished (either way
  // it got there — played out, skipped, or never animated at all).
  const [count, setCount] = useState(0);
  const [done, setDone] = useState(false);
  // null while we're still deciding whether to animate: the accessibility settings
  // and the "seen" flag are both async, and starting the reveal before they land
  // would type a character or two at someone who asked for no motion.
  const [instant, setInstant] = useState<boolean | null>(null);

  const fade = useRef(new Animated.Value(0)).current;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTick = useRef(0);

  const finish = useCallback(() => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    setCount(BLURB.length);
    setDone(true);
  }, []);

  useEffect(() => {
    let cancelled = false;

    // Reduce Motion and VoiceOver both want the finished paragraph, not a
    // performance of it. AccessibilityInfo has no prior use in this repo; this is
    // the first screen with motion worth opting out of.
    Promise.all([
      AccessibilityInfo.isReduceMotionEnabled(),
      AccessibilityInfo.isScreenReaderEnabled(),
      AsyncStorage.getItem(SEEN_KEY).catch(() => null),
    ])
      .then(([reduceMotion, screenReader, seen]) => {
        if (!cancelled) setInstant(reduceMotion || screenReader || seen !== null);
      })
      // Failing to read a preference is not a reason to animate at someone: the
      // static paragraph is the safe answer either way.
      .catch(() => { if (!cancelled) setInstant(true); });

    // Reduce Motion is reachable from Control Center, so it can flip mid-reveal.
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', (enabled) => {
      if (enabled) setInstant(true);
    });

    return () => {
      cancelled = true;
      sub.remove();
    };
  }, []);

  // The reveal: a self-rescheduling setTimeout over an index into the string
  // rather than a setInterval, so it cleans up predictably and a skip cancels
  // exactly one pending tick (the same shape as the resend cooldown's clock).
  useEffect(() => {
    if (instant === null) return;
    if (instant) { finish(); return; }
    if (count >= BLURB.length) { setDone(true); return; }

    timer.current = setTimeout(() => {
      const at = Date.now();
      if (/[A-Za-z0-9]/.test(BLURB[count]) && at - lastTick.current >= TICK_MIN_GAP_MS) {
        lastTick.current = at;
        haptics.typeTick();
      }
      setCount(count + 1);
    }, REVEAL_MS);

    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [instant, count, finish]);

  // "Get started" only exists once the pitch has been made, and fades in with the
  // splash's easing.
  useEffect(() => {
    if (!done) return;
    AsyncStorage.setItem(SEEN_KEY, '1').catch(() => {});
    Animated.timing(fade, {
      toValue: 1,
      duration: FADE_MS,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    }).start();
  }, [done, fade]);

  function skip() {
    haptics.lightTap();
    finish();
  }

  function getStarted() {
    haptics.lightTap();
    navigation.navigate('PhoneAuth');
  }

  return (
    <SafeAreaView style={styles.container}>
      <Pressable
        style={styles.content}
        onPress={done ? undefined : skip}
        // Only an element while there's something to skip; under VoiceOver `done`
        // is already true on the first render, so this is a plain wrapper there.
        accessibilityRole={done ? undefined : 'button'}
        accessibilityLabel={done ? undefined : 'Show the rest of the intro'}
      >
        <View style={styles.hero}>
          <AppText variant="wordmark" style={styles.wordmark}>Zoi</AppText>
          <AppText variant="title" weight="regular" color={COLORS.textSecondary} style={styles.tagline}>
            Rank what you do.{'\n'}Share your taste.
          </AppText>

          <View style={styles.blurbWrap}>
            {/* The finished paragraph, rendered invisibly, reserves its final
                height so the tagline above and the button below don't shuffle as
                lines appear. The visible copy sits on top of it. */}
            <AppText
              variant="body"
              style={styles.blurbMeasure}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            >
              {BLURB}
            </AppText>
            <AppText
              variant="body"
              color={COLORS.text}
              style={styles.blurb}
              // Always the complete string, so VoiceOver never reads out a
              // half-typed sentence.
              accessibilityLabel={BLURB}
            >
              {BLURB.slice(0, count)}
            </AppText>
          </View>
        </View>

        <Animated.View style={[styles.actions, { opacity: fade }]} pointerEvents={done ? 'auto' : 'none'}>
          <TouchableOpacity
            style={styles.primaryButton}
            onPress={getStarted}
            disabled={!done}
            activeOpacity={0.8}
            accessibilityRole="button"
          >
            <AppText variant="body" weight="semibold" color={COLORS.background}>Get started</AppText>
          </TouchableOpacity>
          <AppText variant="footnote" style={styles.legal}>
            By continuing you agree to our Terms of Service and Privacy Policy.
          </AppText>
        </Animated.View>
      </Pressable>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  content: {
    flex: 1,
    paddingHorizontal: SPACING.xl,
    justifyContent: 'space-between',
    paddingBottom: SPACING.xl,
  },
  hero: {
    flex: 1,
    justifyContent: 'center',
  },
  wordmark: {
    marginBottom: SPACING.md,
  },
  tagline: {
    lineHeight: 28,
  },
  blurbWrap: {
    marginTop: SPACING.lg,
  },
  blurbMeasure: {
    opacity: 0,
    lineHeight: 23,
  },
  blurb: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    lineHeight: 23,
  },
  actions: {
    gap: SPACING.md,
  },
  primaryButton: {
    backgroundColor: COLORS.brand,
    borderRadius: RADIUS.md,
    paddingVertical: 16,
    alignItems: 'center',
  },
  legal: {
    textAlign: 'center',
    lineHeight: 18,
  },
});
