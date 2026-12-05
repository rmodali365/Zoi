import React from 'react';
import Svg, { Circle, Path } from 'react-native-svg';
import { COLORS } from '@/constants/theme';

type Props = {
  size?: number;
  // Defaults to the brand blue. The mark is drawn in a single colour so it can sit on
  // a dark circle (the Log tab) by passing the background colour instead.
  color?: string;
  // What shows through the gap at the centre. Should match whatever is behind the mark,
  // since the point of the hole is to read as negative space rather than as a dot.
  centerColor?: string;
};

/**
 * The Zoi mark: a compass burst crossed by two orbits, with a hole at the centre.
 *
 * Ported from the design's `ZoiMark` (Figma Make export) with the hardcoded `#F8F5EF`
 * centre swapped for a prop, because in this app the mark sits on three different
 * grounds — the cream background, a white card, and the dark Log button — and a fixed
 * cream dot only disappears on one of them.
 */
export function ZoiMark({
  size = 48,
  color = COLORS.brand,
  centerColor = COLORS.background,
}: Props) {
  // Stroke weight is specified against the 64-unit viewBox, so it scales with `size`
  // rather than going spindly at 112 and muddy at 17.
  return (
    <Svg width={size} height={size} viewBox="0 0 64 64" fill="none">
      <Path
        d="M32.1 5.5 35 25.2 49.7 12.4 39.2 28.9 58.4 31.6 39.1 35.3 51.3 50.2 35 39.7 31.7 58.7 28.8 39.3 13.8 51 24.8 35.2 5.7 32 25 28.9 12.3 13.9 28.8 24.9 32.1 5.5Z"
        fill={color}
      />
      <Path
        d="M14.5 38.8C9.8 33.6 14.8 24.6 26.8 20.6 40.2 16.2 51.6 19.2 51.9 26.2 52.2 33.5 40.2 43.8 26.5 46.9 18 48.8 13.1 45.9 14.5 38.8Z"
        stroke={color}
        strokeWidth={3.6}
        strokeLinecap="round"
      />
      <Path
        d="M23.1 12.9C29.4 9.5 38.1 16.3 42.7 28.1 47.2 39.7 44.9 50.9 38.8 52 31.9 53.3 23.4 43.1 20.4 30.2 18.2 20.8 18.6 15.3 23.1 12.9Z"
        stroke={color}
        strokeWidth={3.6}
        strokeLinecap="round"
      />
      <Circle cx={32} cy={32} r={4.8} fill={centerColor} />
      <Circle cx={32} cy={32} r={2.2} fill={color} />
    </Svg>
  );
}
