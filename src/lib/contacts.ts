import * as Contacts from 'expo-contacts';
import * as Crypto from 'expo-crypto';
import { supabase } from '@/lib/supabase';
import { UserResult } from '@/lib/follows';

// Contacts → Zoi users (#60). Phone numbers are normalized and SHA-256 hashed on
// device; only the hashes go to the match-contacts Edge Function, which re-hashes
// them with a server-side pepper and probes users.phone_hash.
//
// The on-device hash is NOT what protects the numbers — a phone number is a ~10^10
// keyspace, so the digest is reversible by brute force. It keeps the raw contact
// list off our servers, which is the privacy promise; the enumeration side is held
// by the server's per-user hash budget (#92 item 8).

// Requests are capped server-side, so a large address book is split into batches.
// MUST match MAX_HASHES in supabase/functions/match-contacts/index.ts.
const MATCH_BATCH = 1000;

// Digits only; 10-digit numbers get the US country code. MUST mirror
// normalizePhone in supabase/functions/match-contacts/index.ts — the two must
// stay in lockstep or hashes never match.
function normalizePhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 10) return null;
  return digits.length === 10 ? `1${digits}` : digits;
}

// Registered users found in the device's contacts. Returns null when the user
// declined the contacts permission (so the UI can explain, not just show empty).
export async function findContactsOnZoi(): Promise<UserResult[] | null> {
  const { status } = await Contacts.requestPermissionsAsync();
  if (status !== 'granted') return null;

  const { data } = await Contacts.getContactsAsync({ fields: [Contacts.Fields.PhoneNumbers] });
  const normalized = new Set<string>();
  for (const contact of data) {
    for (const p of contact.phoneNumbers ?? []) {
      const n = p.number ? normalizePhone(p.number) : null;
      if (n) normalized.add(n);
    }
  }
  if (normalized.size === 0) return [];

  const hashes = await Promise.all(
    [...normalized].map((n) => Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, n)),
  );

  // Sequential rather than parallel: the batches share one per-user rate-limit
  // budget, so firing them at once only makes it likelier that a big address book
  // trips the per-minute cap. A thrown error (including a 429) propagates — the
  // caller reports it rather than showing a half-finished list as the whole answer.
  const matches: UserResult[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < hashes.length; i += MATCH_BATCH) {
    const { data: res, error } = await supabase.functions.invoke('match-contacts', {
      body: { hashes: hashes.slice(i, i + MATCH_BATCH) },
    });
    if (error) throw error;
    for (const m of (res?.matches ?? []) as UserResult[]) {
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      matches.push(m);
    }
  }
  return matches;
}
