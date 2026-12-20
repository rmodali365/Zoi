import React from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { AuthStackParamList } from '@/types';
import { IntroScreen } from '@/screens/auth/IntroScreen';
import { PhoneAuthScreen } from '@/screens/auth/PhoneAuthScreen';
import { VerifyOtpScreen } from '@/screens/auth/VerifyOtpScreen';
import { PurposeScreen } from '@/screens/auth/PurposeScreen';
import { SetupProfileScreen } from '@/screens/auth/SetupProfileScreen';
import { FindFriendsScreen } from '@/screens/auth/FindFriendsScreen';
import { NotificationPermissionScreen } from '@/screens/auth/NotificationPermissionScreen';
import { InviteFriendsScreen } from '@/screens/auth/InviteFriendsScreen';

const Stack = createNativeStackNavigator<AuthStackParamList>();

export function AuthNavigator() {
  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      {/* The pitch, then the two screens everyone passes through. Which kind of
          user this is cannot be known until the OTP is verified, and finding
          out before then would mean asking the server whether a phone number is
          registered (#92 item 4). */}
      <Stack.Screen name="Intro" component={IntroScreen} />
      <Stack.Screen name="PhoneAuth" component={PhoneAuthScreen} />
      <Stack.Screen name="VerifyOtp" component={VerifyOtpScreen} />

      {/* Registration only — reached from VerifyOtp when the verified user has
          no profile row. A returning user never sees any of it: RootNavigator
          swaps the stack out from under them instead. All five run
          authenticated; InviteFriends is the one that ends signup — see
          SetupProfileScreen. */}
      <Stack.Screen name="Purpose" component={PurposeScreen} />
      <Stack.Screen name="SetupProfile" component={SetupProfileScreen} />
      <Stack.Screen name="FindFriends" component={FindFriendsScreen} />
      <Stack.Screen name="NotificationPermission" component={NotificationPermissionScreen} />
      <Stack.Screen name="InviteFriends" component={InviteFriendsScreen} />
    </Stack.Navigator>
  );
}
