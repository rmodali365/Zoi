import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated, Image, Modal, NativeScrollEvent, NativeSyntheticEvent, ScrollView,
  ScrollViewInstance, StyleSheet, TouchableOpacity, View, useWindowDimensions,
} from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useAspects } from '@/lib/imageSize';
import { AppText } from '@/components/ui/AppText';
import { COLORS, RADIUS, SPACING } from '@/constants/theme';

const MAX_SCALE = 4;
// What a double-tap zooms to — enough to read a menu board or a face, without
// needing a second tap to get anywhere useful.
const DOUBLE_TAP_SCALE = 2.5;
const SPRING = { useNativeDriver: true, bounciness: 0 };

type ZoomProps = {
  uri: string;
  // The page box. Every photo is laid out in one of these, whatever its shape.
  width: number;
  height: number;
  // Natural width/height of the photo, once measured. The pan bounds need the
  // photo's real on-screen size, not the box's — a `contain` fit leaves bars.
  aspect: number | null;
  // Zooming has to disable the pager, or dragging a magnified photo turns into a
  // page swipe. Reported up so the parent can switch `scrollEnabled`.
  onZoomChange: (zoomed: boolean) => void;
  onDismiss: () => void;
};

// One page of the viewer: a photo that pinches, pans while magnified, and
// double-taps in and out.
//
// Written against plain `Animated` + gesture-handler's callbacks (which run on
// the JS thread when react-native-reanimated isn't installed — it isn't, same
// reason AccountDrawer animates this way) rather than a gallery library. The
// maintained ones all list reanimated as a peer dependency, and adding a second
// animation runtime for one screen is a worse trade than this file.
function ZoomablePhoto({ uri, width, height, aspect, onZoomChange, onDismiss }: ZoomProps) {
  const scale = useRef(new Animated.Value(1)).current;
  const translateX = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(0)).current;

  // Animated.Value has no public getter, so the committed transform is tracked
  // alongside it. `base*` is where the last gesture left off; the live value
  // during a gesture is base + delta.
  const baseScale = useRef(1);
  const baseX = useRef(0);
  const baseY = useRef(0);
  // Mirrored in a ref so `setZoom` can tell a real change from a no-op without
  // reading it inside a state updater — an updater runs in the render phase, and
  // notifying the parent from there is a "cannot update a component while
  // rendering a different component" warning.
  const zoomedRef = useRef(false);
  const [zoomed, setZoomed] = useState(false);

  // The photo's rendered size inside the box under `contain`: one axis matches
  // the box, the other is short by the aspect difference. Panning is bounded by
  // the rendered size, so without this you can drag a letterboxed photo off into
  // the empty bars.
  const fitted = useMemo(() => {
    if (!aspect || aspect <= 0) return { width, height };
    return aspect > width / height
      ? { width, height: width / aspect }
      : { width: height * aspect, height };
  }, [aspect, width, height]);

  const setZoom = useCallback((next: boolean) => {
    if (zoomedRef.current === next) return;
    zoomedRef.current = next;
    setZoomed(next);
    onZoomChange(next);
  }, [onZoomChange]);

  // How far the photo may travel at a given magnification: half the overflow on
  // each axis, so an edge can reach the edge of the screen and no further.
  const limits = useCallback((atScale: number) => ({
    x: Math.max(0, (fitted.width * atScale - width) / 2),
    y: Math.max(0, (fitted.height * atScale - height) / 2),
  }), [fitted, width, height]);

  const clamp = (v: number, max: number) => Math.min(max, Math.max(-max, v));

  // Settle after any gesture: snap back to fit when zoomed out past 1, and pull
  // the photo back inside its bounds when a pan or a pinch left it overhanging.
  const settle = useCallback(() => {
    const next = Math.min(MAX_SCALE, Math.max(1, baseScale.current));
    const { x, y } = limits(next);
    const nextX = clamp(baseX.current, x);
    const nextY = clamp(baseY.current, y);

    baseScale.current = next;
    baseX.current = nextX;
    baseY.current = nextY;
    setZoom(next > 1.01);

    Animated.parallel([
      Animated.spring(scale, { ...SPRING, toValue: next }),
      Animated.spring(translateX, { ...SPRING, toValue: nextX }),
      Animated.spring(translateY, { ...SPRING, toValue: nextY }),
    ]).start();
  }, [limits, scale, translateX, translateY, setZoom]);

  const zoomTo = useCallback((target: number) => {
    baseScale.current = target;
    if (target <= 1) {
      baseX.current = 0;
      baseY.current = 0;
    }
    settle();
  }, [settle]);

  const pinch = useMemo(
    () => Gesture.Pinch()
      // Overshoot is allowed during the gesture and sprung back in `settle`, so
      // the pinch tracks the fingers instead of sticking at the limit.
      .onUpdate((e) => scale.setValue(baseScale.current * e.scale))
      .onEnd((e) => {
        baseScale.current *= e.scale;
        settle();
      }),
    [scale, settle],
  );

  const pan = useMemo(
    () => Gesture.Pan()
      // Only while magnified: at fit scale there is nowhere to pan, and claiming
      // the drag would eat the pager's horizontal swipe.
      .enabled(zoomed)
      .onUpdate((e) => {
        translateX.setValue(baseX.current + e.translationX);
        translateY.setValue(baseY.current + e.translationY);
      })
      .onEnd((e) => {
        baseX.current += e.translationX;
        baseY.current += e.translationY;
        settle();
      }),
    [zoomed, translateX, translateY, settle],
  );

  const doubleTap = useMemo(
    () => Gesture.Tap()
      .numberOfTaps(2)
      .onEnd(() => zoomTo(baseScale.current > 1.01 ? 1 : DOUBLE_TAP_SCALE)),
    [zoomTo],
  );

  // Tap to dismiss — but only at fit scale. While zoomed in, a stray tap closing
  // the photo you are inspecting is the wrong answer.
  const singleTap = useMemo(
    () => Gesture.Tap()
      .numberOfTaps(1)
      .onEnd(() => {
        if (baseScale.current > 1.01) zoomTo(1);
        else onDismiss();
      }),
    [zoomTo, onDismiss],
  );

  const gesture = useMemo(
    // Exclusive on the taps so a single tap waits to see whether a second lands.
    // Pinch and pan run together: two fingers on a magnified photo move and
    // scale it at once, which is what the system viewer does.
    () => Gesture.Simultaneous(pinch, pan, Gesture.Exclusive(doubleTap, singleTap)),
    [pinch, pan, doubleTap, singleTap],
  );

  return (
    <GestureDetector gesture={gesture}>
      <View style={[styles.page, { width, height }]}>
        <Animated.View style={{ transform: [{ translateX }, { translateY }, { scale }] }}>
          <Image
            source={{ uri }}
            style={{ width, height }}
            // Never crop in the viewer: this is the surface where the whole
            // photo is the point.
            resizeMode="contain"
          />
        </Animated.View>
      </View>
    </GestureDetector>
  );
}

type Props = {
  visible: boolean;
  uris: string[];
  // Which photo to open on — the one that was tapped.
  initialIndex?: number;
  onClose: () => void;
};

/**
 * Full-screen photo viewer: swipe between a post's photos, pinch to zoom, pan
 * while zoomed, tap or the close button to come back.
 *
 * Lives in a `<Modal>`, which is its own native view hierarchy — so it carries
 * its own `GestureHandlerRootView`, exactly like AccountDrawer. The root one in
 * `index.js` does not reach in here, and without this the gestures below are
 * silently dead.
 */
export function PhotoViewer({ visible, uris, initialIndex = 0, onClose }: Props) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const pager = useRef<ScrollViewInstance>(null);
  const [index, setIndex] = useState(initialIndex);
  const [zoomed, setZoomed] = useState(false);
  const aspects = useAspects(uris);

  // The pages below are mounted only while the viewer is open, so each open starts
  // from a clean zoom state — otherwise a photo left magnified comes back magnified
  // while the pager, which resets, thinks it is at fit scale and re-enables paging.
  // Their initial scroll position therefore can't be set at ScrollView mount
  // (`contentOffset` fires once, and the ScrollView itself persists between opens);
  // it is applied in `onContentSizeChange`, the first point at which there is a
  // content width to scroll within.
  const positioned = useRef(false);

  useEffect(() => {
    if (visible) {
      setIndex(initialIndex);
      setZoomed(false);
    }
    positioned.current = false;
  }, [visible, initialIndex]);

  function onContentSized() {
    if (positioned.current || !visible) return;
    positioned.current = true;
    pager.current?.scrollTo({ x: initialIndex * width, animated: false });
  }

  function onScroll(e: NativeSyntheticEvent<NativeScrollEvent>) {
    setIndex(Math.round(e.nativeEvent.contentOffset.x / width));
  }

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <GestureHandlerRootView style={styles.root}>
        <View style={styles.backdrop}>
          <ScrollView
            ref={pager}
            horizontal
            pagingEnabled
            // A magnified photo owns the drag; re-enabled the moment it is back
            // at fit scale.
            scrollEnabled={!zoomed}
            showsHorizontalScrollIndicator={false}
            onMomentumScrollEnd={onScroll}
            onContentSizeChange={onContentSized}
          >
            {visible && uris.map((uri, i) => (
              <ZoomablePhoto
                key={uri}
                uri={uri}
                width={width}
                height={height}
                aspect={aspects[i]}
                onZoomChange={setZoomed}
                onDismiss={onClose}
              />
            ))}
          </ScrollView>

          <TouchableOpacity
            style={[styles.close, { top: insets.top + SPACING.sm }]}
            onPress={onClose}
            hitSlop={12}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel="Close photo"
          >
            <Ionicons name="close" size={22} color={COLORS.photoControlText} />
          </TouchableOpacity>

          {uris.length > 1 && (
            <View style={[styles.counter, { bottom: insets.bottom + SPACING.lg }]}>
              <AppText variant="caption" weight="medium" color={COLORS.photoControlText}>
                {index + 1} / {uris.length}
              </AppText>
            </View>
          )}
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  backdrop: { flex: 1, backgroundColor: COLORS.photoBackdrop },
  page: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  close: {
    position: 'absolute', right: SPACING.md,
    width: 36, height: 36, borderRadius: RADIUS.full,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: COLORS.photoControl,
  },
  counter: {
    position: 'absolute', alignSelf: 'center',
    paddingHorizontal: SPACING.sm + 2, paddingVertical: 4,
    borderRadius: RADIUS.full, backgroundColor: COLORS.photoControl,
  },
});
