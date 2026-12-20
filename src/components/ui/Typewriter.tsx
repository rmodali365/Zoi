import React from 'react';
import {
  AccessibilityInfo, Animated, Easing, StyleProp, StyleSheet, TextStyle, View,
} from 'react-native';
import { AppText, TextVariant } from '@/components/ui/AppText';
import { haptics } from '@/lib/haptics';

// The letter-by-letter reveal (#109), shared by the two screens that pitch the
// product: `Intro` before phone entry, and `Purpose` just after a new user's OTP.
// Timing, the haptic throttle and the accessibility handling live here rather
// than being copied into both, where one would quietly drift from the other.

// Fast enough not to be a wait, slow enough to read. Overridable because the two
// blurbs aren't the same length and the budget is total seconds, not per-character
// feel.
const DEFAULT_REVEAL_MS = 26;

// Haptics are throttled INDEPENDENTLY of the reveal. One impact per character at
// DEFAULT_REVEAL_MS coalesces on the Taptic Engine into a single audible buzz; a
// minimum gap of roughly two characters reads as texture instead. Punctuation and
// spaces are skipped, so the rhythm follows the words.
const TICK_MIN_GAP_MS = 58;

function isTickable(ch: string): boolean {
  return /[A-Za-z0-9]/.test(ch);
}

export type Typewriter = {
  // The prefix to render. Empty while the accessibility checks are still pending,
  // so the full string can't flash in and then restart as a reveal.
  shown: string;
  done: boolean;
  // Complete the reveal now. Wire it to a full-bleed Pressable.
  skip: () => void;
  // Fades to 1 once the reveal finishes, on the splash's own easing and duration
  // so the screens read as one sequence. Already at 1 when there was no animation.
  ctaOpacity: Animated.Value;
};

export function useTypewriter(text: string, revealMs: number = DEFAULT_REVEAL_MS): Typewriter {
  // How many characters are visible.
  const [revealed, setRevealed] = React.useState(0);
  // null = still deciding (the accessibility reads are async). true = show the
  // whole thing at once, with no ticks.
  const [instant, setInstant] = React.useState<boolean | null>(null);
  const lastTick = React.useRef(0);
  const ctaOpacity = React.useRef(new Animated.Value(0)).current;

  const done = instant === true || revealed >= text.length;

  React.useEffect(() => {
    let cancelled = false;

    // Each probe catches its own failure rather than sharing one rejection
    // handler, where a single unavailable API would decide the question alone.
    // Falling back to false means an unreadable preference animates, which is the
    // right way round: the reveal is the only reason these screens exist.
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

  // A self-rescheduling setTimeout rather than an interval, so it cleans up
  // predictably and a skip just cancels the pending tick.
  React.useEffect(() => {
    if (instant !== false || revealed >= text.length) return;
    const t = setTimeout(() => {
      const ch = text[revealed];
      const now = Date.now();
      if (isTickable(ch) && now - lastTick.current >= TICK_MIN_GAP_MS) {
        lastTick.current = now;
        haptics.typeTick();
      }
      setRevealed((n) => n + 1);
    }, revealMs);
    return () => clearTimeout(t);
  }, [instant, revealed, text, revealMs]);

  React.useEffect(() => {
    if (!done) return;
    if (instant) {
      ctaOpacity.setValue(1);
    } else {
      Animated.timing(ctaOpacity, {
        toValue: 1,
        duration: 450,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }).start();
    }
  }, [done, instant, ctaOpacity]);

  function skip() {
    haptics.lightTap();
    setRevealed(text.length);
  }

  return {
    shown: instant === null ? '' : done ? text : text.slice(0, revealed),
    done,
    skip,
    ctaOpacity,
  };
}

type TextProps = {
  // The complete string — measured, and read aloud.
  text: string;
  // The revealed prefix, from useTypewriter.
  shown: string;
  variant?: TextVariant;
  color?: string;
  // LAYOUT ONLY (lineHeight, letterSpacing…). Applied to both layers, so the one
  // being measured wraps exactly like the one being shown.
  style?: StyleProp<TextStyle>;
};

// The two-layer trick the reveal needs: the full string sits underneath at zero
// opacity to reserve the paragraph's final height, so the visible copy on top of
// it can't reflow line by line as it types.
export function TypewriterText({ text, shown, variant = 'headline', color, style }: TextProps) {
  return (
    <View>
      <AppText
        variant={variant}
        weight="regular"
        style={[style, styles.ghost]}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {text}
      </AppText>
      <AppText
        variant={variant}
        weight="regular"
        color={color}
        style={[style, styles.visible]}
        // Always the complete string, so VoiceOver never reads a half-typed
        // sentence.
        accessibilityLabel={text}
      >
        {shown}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  ghost: { opacity: 0 },
  visible: { position: 'absolute', left: 0, right: 0, top: 0 },
});
