// Pulls in Deno + Supabase Edge runtime type definitions (resolved by the Deno LSP).
import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';

// Edge Function: match phone contacts to Zoi users (#60).
// The client sends SHA-256 hashes of normalized phone numbers (digits only,
// US-default 11 digits — see src/lib/contacts.ts, which must normalize the same
// way). Raw contact numbers never leave the device.
// verify_jwt = true, and the caller is re-derived from the JWT so the requester
// can never appear in their own matches.
//
// SECURITY (#92 item 8). Authenticating the caller was not enough: this endpoint
// answers "is this phone number on Zoi?", and a phone number is a ~10^10
// keyspace, so an unsalted SHA-256 is not a secret — the entire space is
// precomputable. With an unbounded `hashes` array and no metering, one account
// could walk the keyspace and get id/name/handle/avatar_url for every hit.
// Three controls, two of them here:
//
//   1. A hard per-request cap on `hashes` (below). The client chunks to match.
//   2. A per-user rate limit metered in HASHES, not requests, so splitting a scan
//      across many calls doesn't buy anything. Fail-closed: if the limiter is
//      unavailable we don't answer at all.
//   3. Matching happens inside match_contact_hashes(), which re-hashes the
//      submitted digests with a server-side-only pepper and probes an index on
//      users.phone_hash. Two consequences: this function never reads anybody's
//      phone number, and the stored hashes are useless to anyone who gets them
//      without the pepper. See 20261205000000_contacts_phone_hash_and_rate_limit.
//
// The limits are generous for the real flow (one "Find friends" tap over a
// contact book) and tiny as an enumeration budget — see the cap table in the
// migration.

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;

// Must match MATCH_BATCH in src/lib/contacts.ts: the client splits a large
// contact book into requests of this size, so lowering it here without changing
// the client turns a big address book into a 400.
const MAX_HASHES = 1000;

// CORS is deliberately a wildcard (#92 item 15). The only caller is the native iOS
// app, which has no browser origin at all, and every request is authorized by a
// bearer token that this function resolves to a real user — never by a cookie, so
// there is no cross-site request to forge (and `*` cannot be combined with
// credentialed requests in any browser anyway). An allowlist would not add a
// control either: a browser blocked from *reading* the response still sends the
// request, so what bounds abuse here is the auth check plus the cap and rate limit
// above and below — not the origin header. Revisit if a real web client is added.
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json', ...extra },
  });
}

const isSha256Hex = (v: unknown): v is string =>
  typeof v === 'string' && /^[0-9a-fA-F]{64}$/.test(v);

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  try {
    // Who's asking (from their JWT) — excluded from their own results, and the
    // identity the rate limit is charged to.
    const caller = createClient(SUPABASE_URL, ANON_KEY, {
      global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    });
    const { data: { user } } = await caller.auth.getUser();
    if (!user) return json({ error: 'unauthorized' }, 401);

    const { hashes } = await req.json();
    if (!Array.isArray(hashes)) return json({ error: 'hashes must be an array' }, 400);
    if (hashes.length > MAX_HASHES) {
      return json({ error: `at most ${MAX_HASHES} hashes per request`, maxHashes: MAX_HASHES }, 400);
    }

    // Deduped before metering, so a contact book with the same number saved three
    // times isn't charged three times — and so the count we meter is the number of
    // distinct phone numbers actually being asked about.
    const wanted = [...new Set(hashes.filter(isSha256Hex).map((h) => h.toLowerCase()))];
    if (wanted.length === 0) return json({ matches: [] });

    const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

    // Metered before the lookup. Fail closed: a limiter that can't answer must not
    // become an unmetered oracle.
    const { data: limit, error: limitError } = await admin.rpc('contacts_rate_limit', {
      p_user: user.id,
      p_hashes: wanted.length,
    });
    if (limitError) return json({ error: 'rate limit unavailable' }, 503);
    if (limit && limit.allowed === false) {
      const retryAfter = Number(limit.retry_after) || 60;
      return json(
        { error: 'rate limited', retryAfter },
        429,
        { 'Retry-After': String(retryAfter) },
      );
    }

    const { data: matches, error } = await admin.rpc('match_contact_hashes', {
      p_user: user.id,
      p_hashes: wanted,
    });
    // Includes the "pepper not configured" case, which is a 500 on purpose:
    // reporting an error beats telling every user that none of their friends are
    // on Zoi. See the Vault setup note in the migration.
    if (error) return json({ error: error.message }, 500);

    return json({ matches: matches ?? [] });
  } catch (e) {
    return json({ error: String(e) }, 500);
  }
});
