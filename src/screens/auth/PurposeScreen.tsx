import React from 'react';
import {
  View, StyleSheet, TouchableOpacity, SafeAreaView, Pressable, Animated,
} from 'react-native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RouteProp } from '@react-navigation/native';
import { AuthStackParamList } from '@/types';
import { AppText } from '@/components/ui/AppText';
import { StepDots } from '@/components/ui/StepDots';
import { useTypewriter, TypewriterText } from '@/components/ui/Typewriter';
import { haptics } from '@/lib/haptics';
import { COLORS, SPACING, RADIUS } from '@/constants/theme';
import { ONBOARDING_STEPS } from './steps';

type Props = {
  navigation: NativeStackNavigationProp<AuthStackParamList, 'Purpose'>;
  route: RouteProp<AuthStackParamList, 'Purpose'>;
};

// The second, longer beat of the pitch — and the first screen of registration,
// reached only when a verified OTP comes back with no profile row.
//
// NOT a duplicate of `Intro`, which everyone signed out sees before phone entry.
// Intro is a hook: ~137 characters, read by people still deciding whether to
// bother. This one is read by someone who has already committed a phone number
// and a code, so it can afford to be the fuller version — and it's the right
// moment for the half Intro doesn't say, that the list is something you SHARE,
// not just keep. Everything after this screen asks them for something; this is
// the last point where the app is still explaining itself.
const BLURB =
  'Share the things you actually do — not photos of them, a ranking of them. '
  + 'Each new one goes head to head with the rest until it lands where it belongs, '
  + 'and your trips become itineraries friends can follow.';

// Slightly quicker than the shared default: this blurb is ~50% longer than
// Intro's, and the budget is total seconds on screen (~4.5s here), not the
// per-character feel. Tap-to-skip covers anyone who doesn't want even that.
const REVEAL_MS = 22;

export function PurposeScreen({ navigation, route }: Props) {
  const { phone } = route.params;
  const { shown, done, skip, ctaOpacity } = useTypewriter(BLURB, REVEAL_MS);

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <StepDots step={ONBOARDING_STEPS.purpose} total={ONBOARDING_STEPS.total} />
      </View>

      <View style={styles.content}>
        <View style={styles.hero}>
          {/* No wordmark here — they saw it on Intro two screens ago, and
              repeating it would make this read as the same screen again. */}
          <AppText variant="display">You&rsquo;re in.</AppText>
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
            onPress={() => { haptics.lightTap(); navigation.navigate('SetupProfile', { phone }); }}
            activeOpacity={0.8}
            accessibilityRole="button"
          >
            <AppText variant="body" weight="semibold" color={COLORS.background}>Set up my profile</AppText>
          </TouchableOpacity>
        </Animated.View>
      </View>

      {/* Tap anywhere to finish the reveal. Unmounts the instant it's done, so it
          can never swallow a tap on the button underneath. */}
      {!done && (
        <Pressable
          style={styles.skipLayer}
          onPress={skip}
          accessibilityRole="button"
          accessibilityLabel="Show the whole message"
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
  tagline: { lineHeight: 28, marginTop: SPACING.sm },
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
