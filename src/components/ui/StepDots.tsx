import React from 'react';
import { View, StyleSheet } from 'react-native';
import { COLORS, SPACING, RADIUS } from '@/constants/theme';

type Props = {
  // 1-based. Dots up to and including `step` read as reached.
  step: number;
  of: number;
};

// Progress across a short linear flow — the auth stack's Phone -> OTP -> Profile.
// Deliberately a literal `step`/`of` per screen rather than something derived from
// navigation state: the stack has no step metadata, and a screen that knows where
// it sits is simpler than a hook that has to guess from route names.
export function StepDots({ step, of }: Props) {
  return (
    <View
      style={styles.row}
      accessibilityRole="progressbar"
      accessibilityLabel={`Step ${step} of ${of}`}
    >
      {Array.from({ length: of }, (_, i) => (
        <View key={i} style={[styles.dot, i < step && styles.dotReached]} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.xs + 2,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: RADIUS.full,
    backgroundColor: COLORS.accentLight,
  },
  dotReached: { backgroundColor: COLORS.brand },
});
