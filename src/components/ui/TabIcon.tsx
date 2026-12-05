import React from 'react';
import { View, StyleSheet } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { AppTabParamList } from '@/types';
import { ZoiMark } from '@/components/ui/ZoiMark';
import { COLORS } from '@/constants/theme';

// The design's icon language, from its CSS: nothing is filled, strokes are
// `currentColor` at 1.8 against a 28-unit viewBox, with round caps and joins. Each
// icon also carries one `spark-fill` path — a small four-point star — which is
// transparent until the tab is active. That fade is the whole personality of the set,
// so it drives off `focused` rather than being decorative.
const STROKE = 1.8;

type IconProps = { color: string; focused: boolean; size: number };

function strokeProps(color: string) {
  return {
    fill: 'none' as const,
    stroke: color,
    strokeWidth: STROKE,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };
}

// The spark only exists when the tab is selected. Rendering it transparent instead
// would still cost a path on every tab on every frame.
function Spark({ d, focused }: { d: string; focused: boolean }) {
  if (!focused) return null;
  return <Path d={d} fill={COLORS.brand} />;
}

function HomeIcon({ color, focused, size }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 28 28">
      <Path d="M4.8 13.2 14 5.5l9.2 7.7v9.3H4.8v-9.3Z" {...strokeProps(color)} />
      <Path d="M10.5 22.5v-7.2h7v7.2" {...strokeProps(color)} />
      <Spark d="m20.8 3 .7 2.3 2.2.7-2.2.7-.7 2.3-.7-2.3-2.2-.7 2.2-.7.7-2.3Z" focused={focused} />
    </Svg>
  );
}

function ExploreIcon({ color, focused, size }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 28 28">
      <Circle cx={14} cy={14} r={10.2} {...strokeProps(color)} />
      <Path d="m17.8 10.2-2.1 5.5-5.5 2.1 2.1-5.5 5.5-2.1Z" {...strokeProps(color)} />
      <Spark d="m22.2 3 .6 1.8 1.8.6-1.8.6-.6 1.8-.6-1.8-1.8-.6 1.8-.6.6-1.8Z" focused={focused} />
    </Svg>
  );
}

function ProfileIcon({ color, focused, size }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 28 28">
      <Circle cx={14} cy={9.3} r={4.2} {...strokeProps(color)} />
      <Path d="M5.7 23c.7-4.5 3.5-7 8.3-7s7.6 2.5 8.3 7H5.7Z" {...strokeProps(color)} />
      <Spark d="m22 4 .6 1.9 1.9.6-1.9.6L22 9l-.6-1.9-1.9-.6 1.9-.6L22 4Z" focused={focused} />
    </Svg>
  );
}

// Log is the mark itself on a filled disc — the design's `.zoi-action`, which is
// labelled "Log a new experience". It reads as the one thing you *do* rather than a
// place you go, which is exactly what this tab is.
function LogIcon({ focused, size }: IconProps) {
  return (
    <View style={[styles.action, focused && styles.actionFocused]}>
      <ZoiMark size={size * 0.78} color={COLORS.background} centerColor={COLORS.accent} />
    </View>
  );
}

const ICONS: Record<keyof AppTabParamList, (props: IconProps) => React.ReactElement> = {
  Feed: HomeIcon,
  List: ExploreIcon,
  Log: LogIcon,
  Profile: ProfileIcon,
};

export function TabIcon({
  route,
  ...props
}: IconProps & { route: keyof AppTabParamList }) {
  const Icon = ICONS[route];
  return <Icon {...props} />;
}

const styles = StyleSheet.create({
  action: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.accent,
  },
  // Brand blue when you're in the log flow, so the disc still reports selection the
  // way the other three do.
  actionFocused: {
    backgroundColor: COLORS.brand,
  },
});
