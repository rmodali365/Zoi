import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  Alert, Animated, Dimensions, Easing, Modal, StyleSheet, TouchableOpacity, View,
} from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { User } from '@/types';
import { signOut, deleteAccount } from '@/lib/auth';
import { shareProfile, openWebPage, PRIVACY_URL, SUPPORT_URL } from '@/lib/share';
import { AppText } from '@/components/ui/AppText';
import { Avatar } from '@/components/ui/Avatar';
import { SheetBackdrop } from '@/components/ui/SheetBackdrop';
import { COLORS, SPACING, RADIUS } from '@/constants/theme';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

// Wide enough for the longest label, narrow enough that the scrim behind it still
// reads as "the app is still there" — capped so it doesn't fill a small screen.
const PANEL_WIDTH = Math.min(320, Dimensions.get('window').width * 0.82);
const OPEN_MS = 220;
const CLOSE_MS = 180;

type RowProps = {
  icon: IconName;
  label: string;
  onPress: () => void;
  // Sign out only: red label, no chevron (it doesn't go anywhere).
  destructive?: boolean;
};

function DrawerRow({ icon, label, onPress, destructive }: RowProps) {
  const tint = destructive ? COLORS.error : COLORS.text;
  return (
    <TouchableOpacity style={styles.row} onPress={onPress} activeOpacity={0.7} accessibilityRole="button">
      <Ionicons name={icon} size={20} color={destructive ? COLORS.error : COLORS.textSecondary} />
      <AppText variant="body" weight="medium" color={tint} style={styles.rowLabel}>{label}</AppText>
      {!destructive && <Ionicons name="chevron-forward" size={16} color={COLORS.textMuted} />}
    </TouchableOpacity>
  );
}

type Props = {
  visible: boolean;
  // Drives the "which account is this?" header; null while the profile query loads.
  profile: User | null;
  onClose: () => void;
  // Navigation stays the screen's job — the drawer knows nothing about the stack.
  onEditProfile: () => void;
  onBlockedAccounts: () => void;
};

// Everything account-level, in one right-edge drawer (#90): profile actions, the two
// external links the App Store requires us to expose, and sign out pinned at the
// bottom so it isn't a mis-tap away from "Edit profile".
//
// Deliberately NOT @react-navigation/drawer — that needs react-native-reanimated
// (not a dependency) and this is a menu, not a navigation surface. It's the same
// shape as the app's other overlays: a <Modal transparent> over <SheetBackdrop>,
// with an animated translateX panel.
export function AccountDrawer({ visible, profile, onClose, onEditProfile, onBlockedAccounts }: Props) {
  // The panel is full-height under a translucent status bar, so its own content has to
  // clear the notch/dynamic island and the home indicator. Read the insets through the
  // hook rather than wrapping the body in <SafeAreaView>: the native view resolves its
  // insets against its own window, and inside a <Modal> — a separate native hierarchy —
  // that comes back as zero, which is what put the account header under the island.
  // The hook reads the provider's measured insets via React context, which does reach in.
  const insets = useSafeAreaInsets();

  // Distance the panel is pushed off the right edge: PANEL_WIDTH = fully hidden.
  const slide = useRef(new Animated.Value(PANEL_WIDTH)).current;

  useEffect(() => {
    if (!visible) return;
    // The modal mounts closed and slides in, so a reopen always starts off-screen
    // (it stays mounted between opens, and a swipe may have left the value mid-drag).
    slide.setValue(PANEL_WIDTH);
    Animated.timing(slide, {
      toValue: 0,
      duration: OPEN_MS,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [visible, slide]);

  // Slide out first, then hand control back — and only then run what the row asked
  // for, because an Alert or the share sheet must not open over a visible drawer.
  const close = useCallback((after?: () => void) => {
    Animated.timing(slide, {
      toValue: PANEL_WIDTH,
      duration: CLOSE_MS,
      easing: Easing.in(Easing.cubic),
      useNativeDriver: true,
    }).start(() => {
      onClose();
      after?.();
    });
  }, [slide, onClose]);

  // Swipe right to dismiss. activeOffsetX claims only rightward drags, so row taps
  // and a leftward pull both stay with the panel; failOffsetY lets vertical drags go.
  const pan = useMemo(
    () => Gesture.Pan()
      .activeOffsetX(12)
      .failOffsetY([-20, 20])
      // Rubber-band leftward overscroll away: the panel is already at the edge.
      .onUpdate((e) => slide.setValue(Math.max(0, e.translationX)))
      .onEnd((e) => {
        if (e.translationX > PANEL_WIDTH * 0.35 || e.velocityX > 600) {
          close();
        } else {
          Animated.spring(slide, { toValue: 0, useNativeDriver: true, bounciness: 0 }).start();
        }
      }),
    [close, slide],
  );

  const tintOpacity = slide.interpolate({
    inputRange: [0, PANEL_WIDTH],
    outputRange: [1, 0],
    extrapolate: 'clamp',
  });

  function openLink(url: string) {
    close(async () => {
      if (!await openWebPage(url)) {
        Alert.alert('Could not open the page', 'Check your connection, or visit zoisocial.com in your browser.');
      }
    });
  }

  // Two steps on purpose. This is irreversible, it sits one row below Sign out, and
  // the first alert is where the consequences are spelled out — a single "are you
  // sure?" next to a red label is too easy to tap through by accident.
  function handleDeleteAccount() {
    close(() => {
      Alert.alert(
        'Delete account?',
        'This permanently deletes your profile, your rankings, your photos and your '
        + 'wishlist. Experiences and trips you shared with other people stay in their '
        + 'lists. This cannot be undone.',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Delete',
            style: 'destructive',
            onPress: () => {
              Alert.alert(
                'Permanently delete?',
                'Last chance — your account and its data will be gone for good.',
                [
                  { text: 'Cancel', style: 'cancel' },
                  {
                    text: 'Delete my account',
                    style: 'destructive',
                    onPress: async () => {
                      try {
                        // On success this signs out, and RootNavigator's
                        // onAuthStateChange drops the app to the Auth stack.
                        await deleteAccount();
                      } catch {
                        Alert.alert(
                          'Could not delete your account',
                          'Something went wrong and your account is unchanged. Check your '
                          + 'connection and try again, or contact support from this menu.',
                        );
                      }
                    },
                  },
                ],
              );
            },
          },
        ],
      );
    });
  }

  function handleSignOut() {
    close(() => {
      Alert.alert('Sign out', 'Are you sure you want to sign out?', [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Sign out',
          style: 'destructive',
          // RootNavigator's onAuthStateChange switches back to Auth automatically
          onPress: () => { signOut(); },
        },
      ]);
    });
  }

  return (
    <Modal visible={visible} transparent animationType="none" onRequestClose={() => close()} statusBarTranslucent>
      {/* A Modal is its own native view hierarchy, so gestures inside it need their
          own root — the one at the app root doesn't reach in here. */}
      <GestureHandlerRootView style={styles.root}>
        <SheetBackdrop anchor="right" onPressScrim={() => close()} tintOpacity={tintOpacity}>
          <GestureDetector gesture={pan}>
            <Animated.View style={[styles.panel, { transform: [{ translateX: slide }] }]}>
              <View style={[styles.panelBody, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
                {/* Whose account this is — so "Sign out" below is unambiguous. */}
                <View style={styles.account}>
                  <Avatar uri={profile?.avatar_url} size={40} />
                  <View style={styles.accountText}>
                    <AppText variant="headline" numberOfLines={1}>{profile?.name ?? 'Your account'}</AppText>
                    <AppText variant="caption" numberOfLines={1}>@{profile?.handle ?? 'handle'}</AppText>
                  </View>
                  <TouchableOpacity onPress={() => close()} hitSlop={8} accessibilityRole="button" accessibilityLabel="Close menu">
                    <Ionicons name="close" size={22} color={COLORS.textSecondary} />
                  </TouchableOpacity>
                </View>

                <View style={styles.group}>
                  <DrawerRow icon="create-outline" label="Edit profile" onPress={() => close(onEditProfile)} />
                  {!!profile && (
                    <DrawerRow
                      icon="share-outline"
                      label="Share profile"
                      onPress={() => close(() => shareProfile(profile.id, profile.handle))}
                    />
                  )}
                </View>

                <View style={styles.group}>
                  {/* The only way back from a block — the people on that list are
                      invisible everywhere else in the app by design. */}
                  <DrawerRow icon="ban-outline" label="Blocked accounts" onPress={() => close(onBlockedAccounts)} />
                </View>

                <View style={[styles.group, styles.linkGroup]}>
                  <DrawerRow icon="lock-closed-outline" label="Privacy Policy" onPress={() => openLink(PRIVACY_URL)} />
                  <DrawerRow icon="help-circle-outline" label="Support" onPress={() => openLink(SUPPORT_URL)} />
                </View>

                {/* Pushes sign out to the bottom edge, well clear of the edit pencil. */}
                <View style={styles.spacer} />

                <View style={styles.signOutGroup}>
                  <DrawerRow icon="log-out-outline" label="Sign out" onPress={handleSignOut} destructive />
                  {/* Required by App Store Guideline 5.1.1(v): an app that offers
                      account creation has to offer deletion from inside the app. */}
                  <DrawerRow icon="trash-outline" label="Delete account" onPress={handleDeleteAccount} destructive />
                </View>
              </View>
            </Animated.View>
          </GestureDetector>
        </SheetBackdrop>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  panel: {
    width: PANEL_WIDTH,
    backgroundColor: COLORS.background,
    borderTopLeftRadius: RADIUS.lg,
    borderBottomLeftRadius: RADIUS.lg,
  },
  panelBody: { flex: 1, paddingHorizontal: SPACING.md },
  account: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingVertical: SPACING.md,
    marginBottom: SPACING.xs,
  },
  accountText: { flex: 1, gap: 1 },
  group: { paddingVertical: SPACING.xs },
  linkGroup: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.border,
    marginTop: SPACING.xs,
    paddingTop: SPACING.sm,
  },
  spacer: { flex: 1 },
  signOutGroup: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.border,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    paddingVertical: SPACING.sm + 4,
  },
  rowLabel: { flex: 1 },
});
