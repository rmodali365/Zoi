import React from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { AuthStackParamList } from '@/types';
import { PhoneAuthScreen } from '@/screens/auth/PhoneAuthScreen';
import { VerifyOtpScreen } from '@/screens/auth/VerifyOtpScreen';
import { IntroScreen } from '@/screens/auth/IntroScreen';
import { SetupProfileScreen } from '@/screens/auth/SetupProfileScreen';
import { FindFriendsScreen } from '@/screens/auth/FindFriendsScreen';
import { NotificationPermissionScreen } from '@/screens/auth/NotificationPermissionScreen';

const Stack = createNativeStackNavigator<AuthStackParamList>();

export function AuthNavigator() {
  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      {/* Everyone starts here, new or returning — there is no way to tell which
          until the OTP is verified, and finding out before then would mean
          asking the server whether a phone number is registered (#92 item 4). */}
      <Stack.Screen name="PhoneAuth" component={PhoneAuthScreen} />
      <Stack.Screen name="VerifyOtp" component={VerifyOtpScreen} />

      {/* The registration sequence. Reached only from VerifyOtp, and only when
          the verified user has no profile row. A returning user never sees any
          of it: RootNavigator swaps the stack out from under them instead.
          SetupProfile onwards run authenticated; NotificationPermission ends
          signup — see SetupProfileScreen. */}
      <Stack.Screen name="Intro" component={IntroScreen} />
      <Stack.Screen name="SetupProfile" component={SetupProfileScreen} />
      <Stack.Screen name="FindFriends" component={FindFriendsScreen} />
      <Stack.Screen name="NotificationPermission" component={NotificationPermissionScreen} />
    </Stack.Navigator>
  );
}
