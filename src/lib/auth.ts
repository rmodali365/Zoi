import { supabase } from '@/lib/supabase';
import { unregisterPush } from '@/lib/push';

// Auth + current-user helpers. Screens go through these instead of touching
// `supabase.auth` / the `users` table directly, so the data layer stays in lib/.

// Current auth user id, or null if the session is gone.
export async function getMyUserId(): Promise<string | null> {
  const { data: { user } } = await supabase.auth.getUser();
  return user?.id ?? null;
}

// Is there a stored session at all? Unlike getMyUserId(), which calls getUser()
// and makes a network round trip, this is a LOCAL read of the persisted session
// (SecureStore) — cheap enough to gate a first render on.
//
// IntroScreen uses it to tell a brand-new registration from someone relaunching
// mid-signup: the Auth stack mounts for both (no profile row either way), but
// only the first has never had a session.
export async function hasSession(): Promise<boolean> {
  const { data: { session } } = await supabase.auth.getSession();
  return !!session;
}

// Send a phone OTP. Throws on failure so the caller can surface the message.
export async function sendOtp(phone: string): Promise<void> {
  const { error } = await supabase.auth.signInWithOtp({ phone });
  if (error) throw error;
}

// Verify the SMS code. Throws on an invalid code. On success, reports whether the
// authenticated user already has a profile row (returning user) or not (new user) —
// or `null` when that could not be determined, which is NOT the same as "new user".
//
// The distinction matters because the caller routes on it: treating a failed lookup as
// "no profile" sends a returning user to SetupProfile, where their own handle comes
// back as already taken. The code was good and the session is live either way, so this
// never fails the sign-in; RootNavigator's auth-state listener resolves the profile
// independently.
export async function verifyOtp(
  phone: string,
  token: string,
): Promise<{ hasProfile: boolean | null }> {
  const { data, error } = await supabase.auth.verifyOtp({ phone, token, type: 'sms' });
  if (error) throw error;
  const userId = data.user?.id;
  if (!userId) return { hasProfile: false };

  const { data: profile, error: profileError } = await supabase
    .from('users')
    .select('id')
    .eq('id', userId)
    .maybeSingle();
  if (profileError) return { hasProfile: null };
  return { hasProfile: !!profile };
}

// Permanently delete the signed-in account (App Store Guideline 5.1.1(v)).
//
// The work happens in the `delete-account` Edge Function, which needs the service
// role: removing an auth user and a user's Storage files are both privileged, and
// content other people share with them has to be handed over first (collaborative
// trips, authorship of posts others ranked — see
// 20261204010000_account_deletion.sql). Nothing is passed in: the function deletes
// whoever the JWT says the caller is, so there is no id to tamper with.
//
// Ends with signOut() so the app drops to the Auth stack and the local session and
// cached data go with it. The server row is already gone by then, which is why the
// push token is unregistered first — same ordering reason as signOut() below.
export async function deleteAccount(): Promise<void> {
  await unregisterPush();

  const { data, error } = await supabase.functions.invoke('delete-account', {
    body: {},
  });
  // Don't sign out on failure: the account still exists, and leaving the user signed
  // in is what lets them retry or get in touch.
  if (error) throw error;
  if (!data?.deleted) throw new Error(data?.error ?? 'Account deletion failed');

  await supabase.auth.signOut();
}

export async function signOut(): Promise<void> {
  // Drop this device's push token FIRST — deleting it is owner-only under RLS,
  // so after signOut() there's no auth.uid() left to authorise it and the row
  // would linger, pushing this account's notifications to whoever signs in next.
  await unregisterPush();
  await supabase.auth.signOut();
}
