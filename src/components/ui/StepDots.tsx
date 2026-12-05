import React from 'react';
import { View, StyleSheet } from 'react-native';
import { COLORS, SPACING, RADIUS } from '@/constants/theme';

type Props = {
  // 1-based position in the flow.
  step: number;
  // How many steps the flow has. Passed in rather than baked in: the Auth stack
  // carries no step metadata (AuthStackParamList has no params for it), and the
  // flow's length has already changed once — see ONBOARDING_STEPS in
  // src/screens/auth/steps.ts, which is the single place the count lives.
  total: number;
};

// Progress indicator for a multi-step flow. Steps already behind the user and the
// current one are brand-filled; the current one widens into a pill so position is
// readable without counting. Visual only — one accessibilityLabel on the row says
// the same thing, so a screen reader gets "Step 2 of 5" instead of five blank views.
export function StepDots({ step, total }: Props) {
  return (
    <View
      style={styles.row}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={`Step ${step} of ${total}`}
    >
      {Array.from({ length: total }, (_, i) => (
        <View
          key={i}
          style={[
            styles.dot,
            i < step && styles.dotDone,
            i === step - 1 && styles.dotCurrent,
          ]}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: SPACING.xs + 2 },
  dot: {
    width: 6,
    height: 6,
    borderRadius: RADIUS.full,
    backgroundColor: COLORS.border,
  },
  dotDone: { backgroundColor: COLORS.brand },
  dotCurrent: { width: 18 },
});
