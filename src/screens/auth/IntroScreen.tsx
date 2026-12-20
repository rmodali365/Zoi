import React from 'react';
import {
  View, StyleSheet, TouchableOpacity, SafeAreaView, Pressable, Animated,
} from 'react-native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { AuthStackParamList } from '@/types';
import { AppText } from '@/components/ui/AppText';
import { ZoiMark } from '@/components/ui/ZoiMark';
import { useTypewriter, TypewriterText } from '@/components/ui/Typewriter';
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
// WHERE IT SITS: first, before phone entry, for anyone who reaches the Auth
// stack — which means anyone with no session. It is deliberately NOT part of
// the new-vs-returning branch: that is decided after the OTP and governs only
// what follows it. This screen introduces the product, and the product is worth
// introducing to anyone signed out, however they got there.
//
// So there is no "seen" flag and no persistence — the gate is session state and
// nothing else. Someone who signs out and back in gets the pitch again, by
// design: it costs one tap to pass, and it carries the only explanation of what
// ranking is that the app has anywhere.
//
// Copy is the product's actual differentiator — one ranked list, no stars, trips
// as shareable itineraries — because nothing else in the app ever explains it.
// Keep it SHORT: the reveal is dead time, and this is the very first screen —
// ~137 characters is about 3.6s at the shared default rate. `Purpose`, seen
// later by new users only, is where the longer version of this pitch lives.
const BLURB =
  'No stars, no scores — everything you do goes head-to-head against the rest '
  + 'of your list. Your trips become itineraries friends can steal.';

export function IntroScreen({ navigation }: Props) {
  const { shown, done, skip, ctaOpacity } = useTypewriter(BLURB);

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
            <TypewriterText text={BLURB} shown={shown} color={COLORS.text} style={styles.blurb} />
          </View>
        </View>

        <Animated.View style={[styles.actions, { opacity: ctaOpacity }]} pointerEvents={done ? 'auto' : 'none'}>
          <TouchableOpacity
            style={styles.primaryButton}
            onPress={() => { haptics.lightTap(); navigation.navigate('PhoneAuth'); }}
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
  blurb: { lineHeight: 26 },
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
