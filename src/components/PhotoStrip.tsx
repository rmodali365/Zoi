import React, { useState } from 'react';
import {
  Image, NativeScrollEvent, NativeSyntheticEvent, ScrollView, StyleSheet,
  TouchableOpacity, View,
} from 'react-native';
import { useAspects } from '@/lib/imageSize';
import { COLORS, SPACING } from '@/constants/theme';

// The box a post's photos are shown in is clamped to this range of aspect ratios
// (width / height). Below 4:5 a portrait photo takes over the whole feed; above
// 16:9 a panorama leaves a letterbox deeper than the photo. Anything outside the
// range is letterboxed rather than cropped — see `boxAspect`.
const TALLEST = 4 / 5;
const WIDEST = 16 / 9;

type Props = {
  uris: string[];
  // Width of the box. The height is derived from the photos themselves.
  width: number;
  // Used until the photos have been measured, and for any that can't be.
  fallbackHeight: number;
  // Tapping a photo. Omitted leaves the strip inert so the press falls through to
  // whatever wraps it — the feed card opens the post, which is what a tap on a
  // card should still do.
  onPressPhoto?: (index: number) => void;
  showDots?: boolean;
};

/**
 * The aspect ratio for a post's photo box: the tallest photo in the set, clamped.
 *
 * Sizing to the tallest rather than to the first means a portrait photo in a
 * mixed set gets the room it needs; the wider ones in the same set letterbox,
 * which costs a neutral bar and crops nothing.
 */
function boxAspect(aspects: (number | null)[], fallback: number): number {
  const known = aspects.filter((a): a is number => a !== null && a > 0);
  if (known.length === 0) return fallback;
  return Math.min(WIDEST, Math.max(TALLEST, Math.min(...known)));
}

/**
 * A post's photos as a paged, swipeable strip that shows each one whole.
 *
 * The thing this exists to prevent: every photo surface used to be a fixed-height
 * box with `<Image>`'s default `cover`, which crops whatever doesn't match. A
 * 4:3 photo lost a third of its frame to a 220pt feed box and a tall portrait
 * lost most of itself. Here the box takes its shape from the photos and the fit
 * is `contain`, so nothing is ever cut off.
 */
export function PhotoStrip({ uris, width, fallbackHeight, onPressPhoto, showDots }: Props) {
  const [index, setIndex] = useState(0);
  const aspects = useAspects(uris);

  if (uris.length === 0) return null;

  const height = Math.round(width / boxAspect(aspects, width / fallbackHeight));

  function onScroll(e: NativeSyntheticEvent<NativeScrollEvent>) {
    setIndex(Math.round(e.nativeEvent.contentOffset.x / width));
  }

  const photo = (uri: string, i: number) => (
    <Image
      key={uri}
      source={{ uri }}
      style={[styles.photo, { width, height }]}
      resizeMode="contain"
      accessibilityLabel={uris.length > 1 ? `Photo ${i + 1} of ${uris.length}` : 'Photo'}
    />
  );

  const page = (uri: string, i: number) => (onPressPhoto ? (
    <TouchableOpacity key={uri} onPress={() => onPressPhoto(i)} activeOpacity={0.95}>
      {photo(uri, i)}
    </TouchableOpacity>
  ) : photo(uri, i));

  return (
    <View>
      {uris.length === 1 ? page(uris[0], 0) : (
        <ScrollView
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          onMomentumScrollEnd={onScroll}
        >
          {uris.map(page)}
        </ScrollView>
      )}
      {showDots && uris.length > 1 && (
        <View style={styles.dots} pointerEvents="none">
          {uris.map((uri, i) => (
            <View key={uri} style={[styles.dot, i === index && styles.dotActive]} />
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  // The background is the letterbox: it shows through wherever a photo's shape
  // doesn't fill the box, and is the placeholder while the photo loads.
  photo: { backgroundColor: COLORS.border },
  dots: {
    flexDirection: 'row', justifyContent: 'center', gap: 6,
    position: 'absolute', bottom: SPACING.sm, left: 0, right: 0,
  },
  dot: {
    width: 6, height: 6, borderRadius: 3,
    backgroundColor: COLORS.surface, opacity: 0.5,
  },
  dotActive: { opacity: 1 },
});
