import React from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { AppText } from '@/components/ui/AppText';
import { COLORS, SPACING, RADIUS } from '@/constants/theme';

type Props = {
  title: string;
  message: string;
  onRetry?: () => void;
};

// Shown in place of content a screen couldn't load. The whole point is that it
// looks nothing like the empty state: when a failed read falls through to
// placeholder content ("Your Name", "@handle"), a backend problem reads as a UI
// bug — which is exactly how the profile-blank incident went.
export function ErrorState({ title, message, onRetry }: Props) {
  return (
    <View style={styles.wrap}>
      <Ionicons name="cloud-offline-outline" size={30} color={COLORS.textMuted} />
      <AppText variant="headline" style={styles.centerText}>{title}</AppText>
      <AppText variant="body" color={COLORS.textSecondary} style={[styles.centerText, styles.message]}>
        {message}
      </AppText>
      {!!onRetry && (
        <TouchableOpacity
          style={styles.retry}
          onPress={onRetry}
          activeOpacity={0.8}
          accessibilityRole="button"
          accessibilityLabel="Try again"
        >
          <AppText variant="subhead" weight="semibold" color={COLORS.background}>Try again</AppText>
        </TouchableOpacity>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.xl,
    gap: SPACING.sm,
  },
  centerText: { textAlign: 'center' },
  message: { lineHeight: 22 },
  retry: {
    marginTop: SPACING.sm,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.sm + 2,
    borderRadius: RADIUS.full,
    backgroundColor: COLORS.brand,
  },
});
