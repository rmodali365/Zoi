import * as SecureStore from 'expo-secure-store';
import { describeError } from '@/lib/errors';

// Whether the intro's typewriter reveal has already played on this install.
//
// Stored in SecureStore rather than AsyncStorage, which is what this started as
// (#114 review: the reveal replayed on every launch). AsyncStorage is a
// dependency the app never otherwise uses, so the native module is only present
// in a build made after it was added — and when it's missing, getItem/setItem
// reject. The original code swallowed both with `.catch(() => null)`, so the flag
// silently never persisted and the pitch played every single time, with nothing
// in the log to say why.
//
// SecureStore is the one persistence mechanism this app already proves works: the
// Supabase session lives in it (lib/supabase.ts), so if it were broken nobody
// could stay signed in. It's a keychain write of a single character, which iOS
// clears when the app is deleted — so this still resets on reinstall, as intended.
const SEEN_KEY = 'zoi.intro.seen.v1';

// True when the reveal must NOT play.
//
// Fail-safe is "seen": a storage error returns true, so a broken read can never
// turn a once-per-install moment into an animation on every launch. A genuinely
// fresh install isn't an error — it reads back null — so the first run is
// unaffected.
export async function hasSeenIntro(): Promise<boolean> {
  try {
    return (await SecureStore.getItemAsync(SEEN_KEY)) === '1';
  } catch (err) {
    console.warn(`[intro] seen-flag read failed: ${describeError(err)}`);
    return true;
  }
}

// Claim the one play. Called when the reveal STARTS, not when it finishes:
// writing it on completion meant force-quitting or backgrounding part-way
// through left the flag unset and replayed the whole thing next launch.
export async function markIntroSeen(): Promise<void> {
  try {
    await SecureStore.setItemAsync(SEEN_KEY, '1', {
      keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK,
    });
  } catch (err) {
    // Not worth surfacing to the user — the worst case is the pitch playing
    // again — but it must not be silent, which is the bug this file fixes.
    console.warn(`[intro] seen-flag write failed: ${describeError(err)}`);
  }
}
