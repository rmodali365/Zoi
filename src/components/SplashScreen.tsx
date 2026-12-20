import React, { useEffect, useRef } from 'react';
import { View, Animated, StyleSheet, Easing, TouchableOpacity } from 'react-native';
import { AppText } from '@/components/ui/AppText';
import { ZoiMark } from '@/components/ui/ZoiMark';
import { COLORS, SPACING, RADIUS } from '@/constants/theme';

type Props = {
  // When the startup check fails or times out, the splash stops being a loading
  // state and grows a message + "Try again" (see navigation/index.tsx). Without
  // it an unreachable backend looks identical to a frozen app.
  onRetry?: () => void;
};

// Shown while RootNavigator resolves the stored session (see navigation/index.tsx).
// The mark over the wordmark on the app's cream background — it hands off to either
// the Auth or App stack, so while it's loading it deliberately has no spinner or copy.
export function SplashScreen({ onRetry }: Props) {
  const fade = useRef(new Animated.Value(0)).current;
  const rise = useRef(new Animated.Value(12)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.timing(fade, {
        toValue: 1,
        duration: 450,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.timing(rise, {
        toValue: 0,
        duration: 450,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
    ]).start();
  }, [fade, rise]);

  return (
    <View style={styles.container}>
      <Animated.View style={[styles.brand, { opacity: fade, transform: [{ translateY: rise }] }]}>
        <ZoiMark size={96} />
        <AppText variant="wordmark" color={COLORS.brand}>Zoi</AppText>
      </Animated.View>

      {onRetry ? (
        <View style={styles.failure}>
          <AppText variant="body" color={COLORS.textSecondary} style={styles.message}>
            Couldn&apos;t start up. Check your connection and try again.
          </AppText>
          <TouchableOpacity style={styles.retryButton} onPress={onRetry} activeOpacity={0.8}>
            <AppText variant="body" weight="semibold" color={COLORS.background}>Try again</AppText>
          </TouchableOpacity>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  brand: {
    alignItems: 'center',
    gap: SPACING.md,
  },
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.background,
  },
  failure: {
    marginTop: SPACING.xl,
    paddingHorizontal: SPACING.xl,
    alignItems: 'center',
    gap: SPACING.md,
  },
  message: {
    textAlign: 'center',
    lineHeight: 22,
  },
  retryButton: {
    backgroundColor: COLORS.brand,
    borderRadius: RADIUS.md,
    paddingVertical: 14,
    paddingHorizontal: SPACING.xl,
    alignItems: 'center',
  },
});
