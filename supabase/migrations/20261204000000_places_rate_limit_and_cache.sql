-- Lock down the Google Places proxy (#92 item 3).
--
-- `verify_jwt = true` on the `places` function only proves the bearer token is
-- SIGNED — and the anon key is itself a validly signed JWT that ships in the app
-- bundle and is committed in eas.json (public repo). So the proxy was effectively
-- an open, unmetered Google Places endpoint on the internet, billed to our GCP
-- project. Place Details Pro is ~$17/1k requests, i.e. roughly $6,100/hour for a
-- scripted loop.
--
-- The function now derives a real user with auth.getUser() (see
-- supabase/functions/places/index.ts). This migration adds the two server-side
-- controls that turn "authenticated" into "metered":
--
--   1. places_usage + places_rate_limit() — per-user fixed-window caps, with a
--      tighter cap on the expensive `details` action.
--   2. places_cache — `details` responses keyed by place_id, so a popular place
--      is fetched from Google once per TTL rather than once per lookup.
--
-- Neither table is client-facing: the Edge Function reaches them with the service
-- role. RLS is enabled with no policies and the anon/authenticated grants are
-- revoked, so there is no path to them from the app's keys at all.
--
-- Complementary hardening that is NOT in this repo (console-only, done by hand):
-- API restrictions, a daily quota and a billing budget alert on the Google key.

-- ---------------------------------------------------------------------------
-- 1. Per-user rate limiting
-- ---------------------------------------------------------------------------

-- One row per (user, bucket, window). Fixed windows rather than a sliding log:
-- a counter is a single upsert, and the precision we need here is "stop a script",
-- not "be fair to the millisecond". Stale windows are pruned as new ones open, so
-- the table stays at ~one row per active user per bucket.
-- Keyed on auth.users, not public.users: the identity here is whatever
-- auth.getUser() returned, and an authenticated user has no public.users row until
-- SetupProfile writes one. A public.users FK made the counter fail closed (503) for
-- anyone mid-signup — verified against dev before this was changed.
create table if not exists public.places_usage (
  user_id      uuid        not null references auth.users(id) on delete cascade,
  bucket       text        not null,
  window_start timestamptz not null,
  call_count   integer     not null default 0,
  primary key (user_id, bucket, window_start)
);

alter table public.places_usage enable row level security;

-- No policies on purpose. RLS with zero policies denies everything; service_role
-- bypasses RLS, and the counter function is SECURITY DEFINER. Revoke the default
-- Supabase grants too, so the table is unreachable with the anon key even if a
-- policy is ever added by accident.
revoke all on public.places_usage from anon, authenticated;

-- Check-and-increment in one statement, so concurrent calls can't both read an
-- under-limit count and proceed (the `on conflict do update ... returning` is
-- atomic). Returns {allowed} or {allowed:false, retry_after, bucket}.
--
-- Caps are deliberately generous for a typing autocomplete UI (LocationSearch
-- debounces at 300ms and a single search is a handful of calls), and much tighter
-- for `details`, which is the billed-per-request one and only fires when a user
-- taps a suggestion. The hourly buckets bound a slow grind that stays under the
-- per-minute cap. Worst case per user is ~$2.55/hour of Place Details instead of
-- unbounded.
create or replace function public.places_rate_limit(p_user uuid, p_action text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  lim      record;
  v_window timestamptz;
  v_count  integer;
begin
  for lim in
    select *
      from (values
        -- action,          bucket,             window_seconds, max_calls
        ('autocomplete', 'autocomplete:1m',   60,    90),
        ('autocomplete', 'autocomplete:1h', 3600,  1200),
        ('details',      'details:1m',        60,    20),
        ('details',      'details:1h',      3600,   150)
      ) as caps(action, bucket, window_seconds, max_calls)
     where caps.action = p_action
  loop
    v_window := to_timestamp(
      floor(extract(epoch from now()) / lim.window_seconds) * lim.window_seconds
    );

    insert into public.places_usage as u (user_id, bucket, window_start, call_count)
    values (p_user, lim.bucket, v_window, 1)
    on conflict (user_id, bucket, window_start)
      do update set call_count = u.call_count + 1
    returning u.call_count into v_count;

    -- First call in a new window: drop this user's older windows for the bucket.
    if v_count = 1 then
      delete from public.places_usage
       where user_id = p_user and bucket = lim.bucket and window_start < v_window;
    end if;

    if v_count > lim.max_calls then
      return jsonb_build_object(
        'allowed', false,
        'bucket', lim.bucket,
        'retry_after', greatest(1, ceil(extract(
          epoch from (v_window + make_interval(secs => lim.window_seconds)) - now()
        ))::int)
      );
    end if;
  end loop;

  -- No caps configured for this action (the function rejects unknown actions).
  return jsonb_build_object('allowed', true);
end;
$$;

-- Every function is created with EXECUTE granted to PUBLIC, and anon inherits
-- through PUBLIC — `revoke from anon` alone would be a no-op (see
-- 20260814120000_lock_down_definer_functions). Anything in `public` is also an RPC
-- endpoint, so an un-revoked limiter would let a caller burn their own quota (or
-- someone else's) straight from the anon key. Only the service role needs it.
revoke execute on function public.places_rate_limit(uuid, text) from public, anon, authenticated;
grant  execute on function public.places_rate_limit(uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- 2. Place-details cache
-- ---------------------------------------------------------------------------

-- A place_id resolves identically for every user, so detail lookups are shared
-- state, not per-user data. The raw Google response is stored (not our derived
-- Location) so transform fixes — e.g. the widened city-resolution chain in #72 —
-- apply to already-cached rows.
--
-- field_mask is part of the lookup key: a cached response only contains the fields
-- the mask asked for, so widening the mask must miss the cache rather than serve
-- rows with the new fields silently null for the rest of the TTL.
create table if not exists public.places_cache (
  place_id   text        not null,
  field_mask text        not null,
  response   jsonb       not null,
  fetched_at timestamptz not null default now(),
  primary key (place_id, field_mask)
);

create index if not exists places_cache_fetched_at on public.places_cache (fetched_at);

alter table public.places_cache enable row level security;

-- Same reasoning as places_usage: service-role only, no client path.
revoke all on public.places_cache from anon, authenticated;
