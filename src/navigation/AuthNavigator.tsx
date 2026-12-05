import React from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { AuthStackParamList } from '@/types';
import { IntroScreen } from '@/screens/auth/IntroScreen';
import { PhoneAuthScreen } from '@/screens/auth/PhoneAuthScreen';
import { VerifyOtpScreen } from '@/screens/auth/VerifyOtpScreen';
import { SetupProfileScreen } from '@/screens/auth/SetupProfileScreen';
import { FindFriendsScreen } from '@/screens/auth/FindFriendsScreen';
import { NotificationPermissionScreen } from '@/screens/auth/NotificationPermissionScreen';

const Stack = createNativeStackNavigator<AuthStackParamList>();

export function AuthNavigator() {
  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="Intro" component={IntroScreen} />
      <Stack.Screen name="PhoneAuth" component={PhoneAuthScreen} />
      <Stack.Screen name="VerifyOtp" component={VerifyOtpScreen} />
      <Stack.Screen name="SetupProfile" component={SetupProfileScreen} />
      {/* Both run after the profile row exists but before setProfileComplete —
          see SetupProfileScreen. NotificationPermission is what ends signup. */}
      <Stack.Screen name="FindFriends" component={FindFriendsScreen} />
      <Stack.Screen name="NotificationPermission" component={NotificationPermissionScreen} />
    </Stack.Navigator>
  );
}
