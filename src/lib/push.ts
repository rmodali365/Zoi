import { Linking, Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import Constants from 'expo-constants';
import { supabase } from '@/lib/supabase';

// NB: deliberately does NOT import from lib/auth — auth's signOut() has to call
// unregisterPush() before dropping the session, and importing back the other way
// would make a cycle. The one thing needed from auth (the current user id) is
// read straight off the client instead.

// Push notifications (#74). The server half is the `notifications_push` DB
// trigger -> `push` Edge Function; this side only manages the device token and
// what happens when a notification is tapped.
//
// REQUIRES A DEV OR PRODUCTION BUILD. Remote push doesn't work in Expo Go, and
// tokens can't be issued on the Simulator — every function here no-ops on a
// non-device so the app still runs there.

// Show a banner even when the app is foregrounded. Without this the OS hands the
// notification straight to the handler and the user sees nothing while in-app.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

// The tap payload the `push` Edge Function attaches (see deepLinkData there).
export type PushTarget = {
  screen?: 'TripDetail' | 'ExperienceDetail' | 'UserProfile';
  tripId?: string;
  experienceId?: string;
  userId?: string;
  notificationId?: string;
};

function projectId(): string | undefined {
  return (
    Constants.expoConfig?.extra?.eas?.projectId
    ?? (Constants as { easConfig?: { projectId?: string } }).easConfig?.projectId
  );
}

// What came back from asking for the push permission.
//   granted — we can register a token
//   denied  — they said no, just now
//   blocked — iOS already holds an answer for this install and will NOT show the
//             dialog again (canAskAgain is false). Only Settings can change it,
//             so the caller has to say so rather than carrying on as if the tap
//             had worked.
export type PushPermission = 'granted' | 'denied' | 'blocked';

// Ask for the push permission. THIS is the call that shows the iOS system
// dialog, and it is deliberately NOT gated on Device.isDevice: the prompt is an
// OS-level alert that appears on the Simulator and in Expo Go too, even though
// neither of those can issue a push token. Gating the ask behind the same check
// as the token is why "Allow" on the pre-permission screen could return without
// ever prompting (#114 review).
export async function requestPushPermission(): Promise<PushPermission> {
  const existing = await Notifications.getPermissionsAsync();
  // Already granted — there is nothing to ask, and iOS shows no dialog for it.
  if (existing.granted) return 'granted';
  if (!existing.canAskAgain) return 'blocked';
  const asked = await Notifications.requestPermissionsAsync();
  return asked.granted ? 'granted' : 'denied';
}

// Upsert this device's token against the signed-in user. Requires an
// already-granted permission and never prompts, so it's safe to call on launch.
//
// Returns the token, or null with a reason — a non-device, an unconfigured EAS
// project and a missing session are all valid "nothing to register" answers.
async function registerToken(): Promise<string | null> {
  if (!Device.isDevice) return null; // Simulator can't receive remote pushes

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const userId = user.id;

  const id = projectId();
  if (!id) return null; // no EAS project configured — nothing to register against

  const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId: id });
  if (!token) return null;

  const { error } = await supabase.from('device_tokens').upsert(
    {
      token,
      user_id: userId,
      platform: Platform.OS === 'ios' ? 'ios' : 'android',
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'token' },
  );
  if (error) throw error;
  return token;
}

// Ask for the permission, then register the token if they agreed. The ask shows
// the iOS system dialog, which can only be shown ONCE per install — so this is
// called from exactly one place: an explicit "Turn on notifications" tap on
// NotificationPermissionScreen, the pre-permission step at the end of
// onboarding (#109). Don't call it on launch.
//
// Returns the permission outcome rather than the token, because that outcome is
// what the screen has to react to: 'blocked' means no dialog appeared and none
// will, which has to be said out loud instead of silently advancing.
export async function registerForPush(): Promise<PushPermission> {
  const permission = await requestPushPermission();
  if (permission === 'granted') await registerToken();
  return permission;
}

// Register only if the permission is ALREADY granted; never prompts. This is the
// one that runs on every launch, because the token still has to be kept current:
// it's stable per install but rotates on reinstall, and signing in on a second
// device needs its own row. Someone who has never been asked, or who declined,
// gets nothing and sees no dialog.
export async function registerPushIfGranted(): Promise<string | null> {
  const { granted } = await Notifications.getPermissionsAsync();
  if (!granted) return null;
  return registerToken();
}

// Open this app's page in iOS Settings. The only recovery from 'blocked' — once
// the dialog has been answered with "Don't Allow", iOS never shows it again.
export async function openNotificationSettings(): Promise<void> {
  await Linking.openSettings();
}

// Drop this device's token on sign-out, so the next person to use the phone
// doesn't receive the previous account's notifications.
export async function unregisterPush(): Promise<void> {
  if (!Device.isDevice) return;
  const id = projectId();
  if (!id) return;
  try {
    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId: id });
    if (!token) return;
    await supabase.from('device_tokens').delete().eq('token', token);
  } catch {
    // Token lookup can fail offline or without permission — signing out must
    // never be blocked by it.
  }
}

// Keep the app icon badge in step with the unread count the Activity bell shows.
export async function setBadgeCount(count: number): Promise<void> {
  try {
    await Notifications.setBadgeCountAsync(count);
  } catch {
    // Unsupported on some platforms/emulators; not worth surfacing.
  }
}

// Subscribe to notification taps. Returns an unsubscribe function.
// Fires for both a tap while running and a cold start from a notification.
export function onPushTapped(handler: (target: PushTarget) => void): () => void {
  const sub = Notifications.addNotificationResponseReceivedListener((response) => {
    handler((response.notification.request.content.data ?? {}) as PushTarget);
  });

  // Cold start: the tap that launched the app isn't delivered to the listener.
  Notifications.getLastNotificationResponseAsync().then((response) => {
    if (response) handler((response.notification.request.content.data ?? {}) as PushTarget);
  });

  return () => sub.remove();
}
