import { Share } from 'react-native';
import * as Linking from 'expo-linking';

// In-app deep link for a user profile, e.g. zoi://user/<id> (exp://… in dev).
// Matches the `user/:userId` route in the NavigationContainer linking config.
export function userProfileUrl(userId: string): string {
  return Linking.createURL(`user/${userId}`);
}

// Shareable https link for a profile — served by the zoisocial.com Cloudflare Worker.
// As a Universal Link it opens the app directly when installed; otherwise the page shows
// a get-the-app fallback. Custom-scheme URLs are dead ends for anyone without the app, so
// never share zoi:// directly (#56, #75).
export function webProfileUrl(userId: string): string {
  return `https://zoisocial.com/user/${userId}`;
}

// Open the native share sheet with a message + a link to this profile.
export async function shareProfile(userId: string, handle: string | null | undefined): Promise<void> {
  const url = webProfileUrl(userId);
  const who = handle ? `@${handle}` : 'this profile';
  try {
    await Share.share({ message: `See what ${who} is into on Zoi ${url}`, url });
  } catch {
    // User dismissed the sheet or sharing failed — nothing to do.
  }
}

// Invite someone who ISN'T on Zoi yet — the last step of onboarding.
//
// Same https link as shareProfile, because there is no generic app-invite link:
// the Cloudflare Worker's landing page is already a get-the-app fallback for
// anyone without the app, so a profile URL works as an invite today. The copy is
// what differs — "see what @x is into" reads as a recommendation, not as an
// invitation to join. Proper contact-based invites are #76; this is a first step
// toward that, not the feature.
export async function shareInvite(userId: string): Promise<void> {
  const url = webProfileUrl(userId);
  try {
    await Share.share({
      message: `I'm ranking everything I do on Zoi — no stars, just an order. Come start your list: ${url}`,
      url,
    });
  } catch {
    // User dismissed the sheet or sharing failed — nothing to do.
  }
}

// Account-level pages on zoisocial.com, linked from the profile account drawer (#90).
// Both are App Store review gates (a reviewer has to be able to find the privacy policy
// and a support contact), so they sit next to the other zoisocial.com URLs rather than
// being inlined in a screen.
export const PRIVACY_URL = 'https://zoisocial.com/privacy';
export const SUPPORT_URL = 'https://zoisocial.com/support';

// Open an external page in the system browser. Returns false if the OS refused the
// URL, so the caller can say so instead of the tap silently doing nothing.
export async function openWebPage(url: string): Promise<boolean> {
  try {
    await Linking.openURL(url);
    return true;
  } catch {
    return false;
  }
}
