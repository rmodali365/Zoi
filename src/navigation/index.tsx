import React, { useEffect, useState } from 'react';
import {
  NavigationContainer, LinkingOptions, createNavigationContainerRef,
} from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import * as Linking from 'expo-linking';
import { Session } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import { queryClient } from '@/lib/queryClient';
import { RootStackParamList } from '@/types';
import { AuthContext } from '@/contexts/AuthContext';
import { registerPushIfGranted, onPushTapped, PushTarget } from '@/lib/push';
import { qk } from '@/lib/queryKeys';
import { SplashScreen } from '@/components/SplashScreen';
import { AuthNavigator } from './AuthNavigator';
import { AppNavigator } from './AppNavigator';

const Stack = createNativeStackNavigator<RootStackParamList>();

// Needed to navigate from outside a screen — a push can be tapped while the app
// is backgrounded or not running at all.
export const navigationRef = createNavigationContainerRef<RootStackParamList>();

// Route a tapped push to the screen it refers to. Every target lives in the Feed
// stack, which is where the existing deep links land too.
function openPushTarget(target: PushTarget) {
  if (!navigationRef.isReady() || !target.screen) return;

  const params =
    target.screen === 'TripDetail' && target.tripId ? { tripId: target.tripId }
    : target.screen === 'ExperienceDetail' && target.experienceId ? { experienceId: target.experienceId }
    : target.screen === 'UserProfile' && target.userId ? { userId: target.userId }
    : null;
  if (!params) return;

  // Opening it means it's been seen — clear the bell before the screen loads.
  queryClient.invalidateQueries({ queryKey: qk.notificationsUnread });

  // Three levels of nesting (root -> tab -> stack) defeats the generic typing;
  // same cast the cross-tab jumps in TripDetail/Activity use.
  (navigationRef.navigate as unknown as (name: string, params: object) => void)('App', {
    screen: 'Feed',
    params: { screen: target.screen, params },
  });
}

// Keep the splash up long enough for its fade-in to finish, so a fast (cached)
// session check doesn't flash the wordmark for a frame and vanish.
const SPLASH_MIN_MS = 700;

// Upper bound on the whole startup check. Both of its steps can stall with no
// deadline of their own — the stored session comes from SecureStore (a locked
// keychain can block the read) and the profile lookup is a network round trip
// with no fetch timeout — and the app renders nothing until they settle. Rather
// than make every dependency reliable, cap the wait and make the failure
// visible and retriable (issue #84).
const STARTUP_TIMEOUT_MS = 6000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Startup check timed out')), ms);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (err) => { clearTimeout(timer); reject(err); },
    );
  });
}

// Does this auth user have a profile row yet? No row = they stopped after OTP
// and never finished SetupProfile. Throws if the lookup itself fails, so a
// failure can't masquerade as "no profile".
async function hasProfile(userId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from('users')
    .select('id')
    .eq('id', userId)
    .maybeSingle();
  if (error) throw error;
  return !!data;
}

type Startup = {
  session: Session | null;
  profileComplete: boolean;
  // True when there IS a session but we couldn't confirm its profile. Kept
  // separate from `profileComplete: false` so a failed lookup doesn't quietly
  // route a signed-in user back to the Welcome screen.
  profileFailed: boolean;
};

async function resolveStartup(): Promise<Startup> {
  const { data: { session }, error } = await supabase.auth.getSession();
  if (error) throw error;
  if (!session) return { session: null, profileComplete: false, profileFailed: false };

  // The profile lookup gets its own catch: it's one row, not the session, so it
  // must never reject the startup check on its own.
  try {
    return { session, profileComplete: await hasProfile(session.user.id), profileFailed: false };
  } catch (err) {
    console.warn('[startup] profile lookup failed', err);
    return { session, profileComplete: false, profileFailed: true };
  }
}

// Deep links: zoi://user/<id> (exp://… in dev) and the Universal Link
// https://zoisocial.com/user/<id> both open that user's profile inside the Feed tab.
// Only resolves when authenticated (the App stack is mounted).
const linking: LinkingOptions<RootStackParamList> = {
  prefixes: [Linking.createURL('/'), 'zoi://', 'https://zoisocial.com'],
  config: {
    screens: {
      App: {
        screens: {
          Feed: {
            screens: {
              UserProfile: 'user/:userId',
            },
          },
        },
      },
    },
  },
};

export function RootNavigator() {
  const [session, setSession] = useState<Session | null>(null);
  const [profileComplete, setProfileComplete] = useState(false);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [splashDone, setSplashDone] = useState(false);

  useEffect(() => {
    const splashTimer = setTimeout(() => setSplashDone(true), SPLASH_MIN_MS);
    let cancelled = false;

    // Every outcome has to settle the gate: `loading` is cleared in a finally so
    // a rejection, a timeout or a thrown handler all still get the user to a
    // screen, and a failure shows the retry instead of waiting forever.
    withTimeout(resolveStartup(), STARTUP_TIMEOUT_MS)
      .then((startup) => {
        if (cancelled) return;
        setSession(startup.session);
        setProfileComplete(startup.profileComplete);
        if (startup.profileFailed) setFailed(true);
      })
      .catch((err) => {
        if (cancelled) return;
        console.warn('[startup] session check failed', err);
        setFailed(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session);
      if (!session) {
        setProfileComplete(false);
        // Drop all cached data so the next account never sees the previous one's.
        queryClient.clear();
        return;
      }
      // Not awaited, and failures keep the last known answer: this fires on token
      // refreshes too, and a flaky lookup shouldn't bounce a signed-in user out.
      // A success clears `failed` — if the startup check gave up but the auth
      // listener then delivers, the gate opens without the user tapping retry.
      hasProfile(session.user.id)
        .then((ok) => {
          setProfileComplete(ok);
          setFailed(false);
        })
        .catch((err) => console.warn('[auth] profile lookup failed', err));
    });

    return () => {
      cancelled = true;
      clearTimeout(splashTimer);
      subscription.unsubscribe();
    };
    // `attempt` is the retry trigger — bumping it re-runs the whole check.
  }, [attempt]);

  function retryStartup() {
    setFailed(false);
    setLoading(true);
    setAttempt((n) => n + 1);
  }

  // Keep this device's push token current once the user is fully signed in — a
  // token is useless before there's an account to attach it to.
  //
  // registerPushIfGranted(), NOT registerForPush(): this effect runs the frame
  // the Feed mounts, and asking here meant the iOS system dialog appeared with
  // no reason given, immediately after a form — the lowest-grant-rate moment
  // available, and iOS only lets you ask once (#109). The ask now lives behind
  // an explicit tap on NotificationPermissionScreen; this call only refreshes a
  // token the user has already agreed to, and prompts nobody.
  //
  // Declining the permission is a valid outcome, so failures here stay silent.
  const signedIn = !!session && profileComplete;
  useEffect(() => {
    if (!signedIn) return;
    registerPushIfGranted().catch(() => {});
    return onPushTapped(openPushTarget);
  }, [signedIn]);

  if (failed) return <SplashScreen onRetry={retryStartup} />;
  if (loading || !splashDone) return <SplashScreen />;

  return (
    <AuthContext.Provider value={{ setProfileComplete }}>
      <NavigationContainer ref={navigationRef} linking={linking}>
        <Stack.Navigator screenOptions={{ headerShown: false }}>
          {session && profileComplete ? (
            <Stack.Screen name="App" component={AppNavigator} />
          ) : (
            <Stack.Screen name="Auth" component={AuthNavigator} />
          )}
        </Stack.Navigator>
      </NavigationContainer>
    </AuthContext.Provider>
  );
}
