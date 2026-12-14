import React from 'react';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { AppTabParamList } from '@/types';
import { FeedNavigator } from '@/navigation/FeedNavigator';
import { ExperiencesNavigator } from '@/navigation/ExperiencesNavigator';
import { LogNavigator } from '@/navigation/LogNavigator';
import { ProfileNavigator } from '@/navigation/ProfileNavigator';
import { TabIcon } from '@/components/ui/TabIcon';
import { COLORS } from '@/constants/theme';

const Tab = createBottomTabNavigator<AppTabParamList>();

export function AppNavigator() {
  return (
    <Tab.Navigator
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarStyle: {
          backgroundColor: COLORS.background,
          borderTopColor: COLORS.border,
          elevation: 0,
          shadowOpacity: 0,
        },
        tabBarActiveTintColor: COLORS.text,
        tabBarInactiveTintColor: COLORS.textMuted,
        tabBarLabelStyle: { fontSize: 11, fontFamily: 'System' },
        // The custom set (src/components/ui/TabIcon.tsx) replaces Ionicons here. It
        // takes `focused` as well as `color` because the design's icons mark selection
        // with a small brand-coloured spark that fades in, not just a colour change.
        tabBarIcon: ({ focused, color, size }) => (
          <TabIcon route={route.name} focused={focused} color={color} size={size} />
        ),
      })}
    >
      <Tab.Screen name="Feed" component={FeedNavigator} options={{ tabBarLabel: 'Feed' }} />
      <Tab.Screen name="List" component={ExperiencesNavigator} options={{ tabBarLabel: 'Experiences' }} />
      <Tab.Screen name="Log" component={LogNavigator} options={{ tabBarLabel: 'Log' }} />
      <Tab.Screen name="Profile" component={ProfileNavigator} options={{ tabBarLabel: 'Profile' }} />
    </Tab.Navigator>
  );
}
