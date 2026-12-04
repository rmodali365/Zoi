import React from 'react';
import {
  Animated, KeyboardAvoidingView, Platform, Pressable, View,
  StyleSheet, StyleProp, ViewStyle,
} from 'react-native';
import { COLORS } from '@/constants/theme';

type Props = {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  // Which edge the panel is pinned to: 'bottom' for sheets (the default), 'right'
  // for a full-height side drawer (the profile account menu, #90).
  anchor?: 'bottom' | 'right';
  // Tap-the-scrim-to-dismiss. Omitted => the scrim is inert (the bottom sheets
  // that predate this all close via their own header button).
  onPressScrim?: () => void;
  // Fade the tint in step with the panel's own animation. Static when omitted.
  tintOpacity?: Animated.AnimatedInterpolation<number>;
};

// Scrim + edge anchor for a panel rendered inside a <Modal transparent>.
//
// Bottom anchor is a KeyboardAvoidingView rather than a plain View because those
// sheets sit against the bottom edge — exactly where the keyboard opens — so without
// this the whole sheet (inputs included) is hidden the moment a field is focused.
// Padding behavior lifts it by the keyboard's height; on Android the window already
// resizes. A right-anchored drawer is full-height and takes no input, so it skips
// that: padding behaviour would squash it rather than lift it.
export function SheetBackdrop({ children, style, anchor = 'bottom', onPressScrim, tintOpacity }: Props) {
  // The tint is its own layer rather than the container's backgroundColor, so that a
  // sliding panel can fade it in step and a dismiss target can sit above it.
  const scrim = (
    <>
      <Animated.View
        style={[styles.tint, tintOpacity ? { opacity: tintOpacity } : null]}
        pointerEvents="none"
      />
      {!!onPressScrim && (
        <Pressable
          style={styles.scrimTouch}
          onPress={onPressScrim}
          accessibilityRole="button"
          accessibilityLabel="Close"
        />
      )}
    </>
  );

  if (anchor === 'right') {
    return (
      <View style={[styles.backdrop, styles.rightAnchor, style]}>
        {scrim}
        {children}
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={[styles.backdrop, styles.bottomAnchor, style]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      {scrim}
      {children}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1 },
  bottomAnchor: { justifyContent: 'flex-end' },
  // Row + flex-end pins the panel to the right edge; the default 'stretch' cross-axis
  // alignment then gives it the full window height.
  rightAnchor: { flexDirection: 'row', justifyContent: 'flex-end' },
  tint: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: COLORS.overlay },
  scrimTouch: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
});
