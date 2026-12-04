// Pulls in Deno + Supabase Edge runtime type definitions (resolved by the Deno LSP).
import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';

// Edge Function: Google Places proxy.
// Keeps the Google API key server-side (set as the GOOGLE_PLACES_API_KEY secret) so it
// never ships in the app bundle. Uses the Places API (New).
//
// Actions:
//   { action: "autocomplete", input, sessionToken? } -> { suggestions: [...] }
//   { action: "details", placeId, sessionToken? }     -> { location: {...} }
//
// SECURITY (#92 item 3). `verify_jwt = true` is NOT an authorization check: it only
// proves the bearer token is signed, and the anon key is itself a validly signed JWT
// that ships in the app bundle (and is committed in eas.json, in a public repo). This
// proxy was therefore an open, unmetered, GCP-billed Places endpoint — Place Details
// Pro is ~$17/1k requests, so a scripted loop is roughly $6,100/hour. Three controls:
//
//   1. A real user is derived from the caller's token with auth.getUser(), the same way
//      match-contacts does it. The anon key has no user behind it, so it gets a 401.
//   2. Per-user rate limits, enforced in Postgres (places_rate_limit), tighter on the
//      expensive `details` action. See 20261204000000_places_rate_limit_and_cache.sql.
//   3. `details` responses are cached by place_id — a place resolves identically for
//      everyone, so a popular place hits Google once per TTL instead of once per lookup.
//
// Complementary hardening lives in the Google Cloud console, not here: API restrictions,
// a daily quota, and a billing budget alert on the key.

const GOOGLE_KEY = Deno.env.get('GOOGLE_PLACES_API_KEY')!;
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;

// types/primaryType let the client auto-detect a stop's kind (Part 1 of #72);
// they stay inside the Pro SKU we're already billed at.
// Part of the cache key — widening it must miss the cache, not serve stale shapes.
const DETAILS_FIELD_MASK =
  'id,displayName,formattedAddress,location,addressComponents,types,primaryType,primaryTypeDisplayName';

// Place details are near-static (a name or address changes maybe once a year), so a long
// TTL is almost all upside: it is the cheapest of the three controls by a wide margin.
const DETAILS_TTL_MS = 30 * 24 * 60 * 60 * 1000;

// CORS is deliberately a wildcard (#92 item 15). The only caller is the native iOS
// app, which has no browser origin at all, and every request is authorized by a
// bearer token that this function resolves to a real user — never by a cookie, so
// there is no cross-site request to forge (and `*` cannot be combined with
// credentialed requests in any browser anyway). An allowlist would not add a
// control either: a browser blocked from *reading* the response still sends the
// request, so what bounds abuse here is the auth check plus the per-user limits,
// not the origin header. Revisit if a real web client is ever added.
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

// Google place ids are opaque url-safe tokens. Validated because placeId is interpolated
// into the details URL path — an unchecked value could reach a different Google endpoint.
function isPlaceId(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0 && v.length <= 512 && /^[A-Za-z0-9_-]+$/.test(v);
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  try {
    // Who's asking. Must be a real user, not merely a validly signed token.
    const caller = createClient(SUPABASE_URL, ANON_KEY, {
      global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    });
    const { data: { user } } = await caller.auth.getUser();
    if (!user) return json({ error: 'unauthorized' }, 401);

    const { action, input, placeId, sessionToken } = await req.json();
    if (action !== 'autocomplete' && action !== 'details') {
      return json({ error: 'unknown action' }, 400);
    }

    const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

    // Metered before anything else, so a flood can't be turned into free DB load either.
    // Fail closed: if the limiter is unavailable we don't spend Google requests.
    const { data: limit, error: limitError } = await admin.rpc('places_rate_limit', {
      p_user: user.id,
      p_action: action,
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

    if (action === 'autocomplete') {
      if (typeof input !== 'string' || input.trim().length < 2) return json({ suggestions: [] });

      const r = await fetch('https://places.googleapis.com/v1/places:autocomplete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': GOOGLE_KEY },
        body: JSON.stringify({ input, sessionToken }),
      });
      const data = await r.json();
      if (!r.ok) return json({ error: data?.error?.message ?? 'autocomplete failed' }, r.status);

      const suggestions = (data.suggestions ?? [])
        .map((s: any) => {
          const p = s.placePrediction;
          if (!p) return null;
          return {
            placeId: p.placeId,
            primary: p.structuredFormat?.mainText?.text ?? p.text?.text ?? '',
            secondary: p.structuredFormat?.secondaryText?.text ?? '',
            description: p.text?.text ?? '',
          };
        })
        .filter((s: any) => s && s.placeId);

      return json({ suggestions });
    }

    // action === 'details'
    if (!isPlaceId(placeId)) return json({ error: 'valid placeId required' }, 400);

    // Cache lookup first — a hit skips the billed Google request entirely.
    const fresh = new Date(Date.now() - DETAILS_TTL_MS).toISOString();
    const { data: cached } = await admin
      .from('places_cache')
      .select('response')
      .eq('place_id', placeId)
      .eq('field_mask', DETAILS_FIELD_MASK)
      .gte('fetched_at', fresh)
      .maybeSingle();

    let d: any = cached?.response ?? null;

    if (!d) {
      const r = await fetch(`https://places.googleapis.com/v1/places/${placeId}`, {
        headers: {
          'X-Goog-Api-Key': GOOGLE_KEY,
          'X-Goog-FieldMask': DETAILS_FIELD_MASK,
        },
      });
      d = await r.json();
      if (!r.ok) return json({ error: d?.error?.message ?? 'details failed' }, r.status);

      // Best-effort: a cache write failure must not fail a lookup we already paid for.
      const { error: cacheError } = await admin
        .from('places_cache')
        .upsert(
          {
            place_id: placeId,
            field_mask: DETAILS_FIELD_MASK,
            response: d,
            fetched_at: new Date().toISOString(),
          },
          { onConflict: 'place_id,field_mask' },
        );
      if (cacheError) console.warn('[places] cache write failed', cacheError.message);
    }

    const comp = (type: string) =>
      d.addressComponents?.find((c: any) => c.types?.includes(type));

    // Widen the city resolution chain: Google omits `locality` for national parks,
    // airports and many non-US addresses, so walk further down the components
    // rather than dropping the stop into "Other" (Part 2 of #72).
    const city =
      comp('locality')?.longText ??
      comp('postal_town')?.longText ??
      comp('administrative_area_level_3')?.longText ??
      comp('sublocality_level_1')?.longText ??
      comp('administrative_area_level_2')?.longText ??
      comp('administrative_area_level_1')?.longText ??
      null;
    const region = comp('administrative_area_level_1')?.shortText ?? null;
    const country = comp('country')?.shortText ?? null;

    // Canonical grouping key (slug|region|country), lowercased with diacritics +
    // punctuation stripped and a trailing "city" dropped — mirrors lib/cities.ts.
    const slug = (s: string) =>
      s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
        .replace(/[^a-z0-9]/g, '').replace(/city$/, '');
    const cityKey = city
      ? [slug(city), region ? slug(region) : '', country ? slug(country) : '']
          .filter(Boolean).join('|')
      : null;

    const location = {
      name: d.displayName?.text ?? '',
      lat: d.location?.latitude ?? 0,
      lng: d.location?.longitude ?? 0,
      place_id: d.id ?? placeId,
      city,
      region,
      country,
      city_key: cityKey,
      types: d.types ?? null,
      primaryType: d.primaryType ?? null,
      formattedAddress: d.formattedAddress ?? null,
    };

    return json({ location });
  } catch (e) {
    return json({ error: String(e) }, 500);
  }
});
