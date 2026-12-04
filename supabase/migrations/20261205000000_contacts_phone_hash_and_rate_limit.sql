-- Close the contact-matching enumeration oracle (#92 item 8).
--
-- `match-contacts` authenticates its caller correctly, but it was still a usable
-- "is this phone number on Zoi?" oracle, for three reasons:
--
--   1. The `hashes` array was unbounded and unmetered. One authenticated account
--      could post millions of hashes per request, as often as it liked.
--   2. The hash was an UNSALTED SHA-256 of a normalized phone number. A phone
--      number is a ~10^10 keyspace, so the hash is not a secret: the whole space
--      is precomputable on a laptop. "Hashed" bought nothing against an attacker
--      who can submit candidate hashes.
--   3. A match returned id / name / handle / avatar_url, so a hit is a full
--      identity, not just a yes/no.
--
-- This migration adds the two server-side halves of the fix (the Edge Function
-- carries the request-size cap — see supabase/functions/match-contacts/index.ts):
--
--   A. Per-user rate limits, metered in HASHES rather than requests, so the cap
--      can't be sidestepped by splitting one scan across many calls.
--   B. A stored, PEPPERED phone hash on `users`, maintained by a trigger, so
--      matching is an indexed lookup instead of a full scan of every registered
--      phone — and so the stored value is useless to anyone who obtains it
--      without also having the pepper.
--
-- WHAT THE PEPPER DOES AND DOESN'T DO. The client still sends plain SHA-256
-- hashes: it has to, because the pepper is server-side-only and handing it to the
-- app would publish it. So peppering does NOT stop an attacker from submitting
-- candidate hashes — rate limiting is what bounds that. What it does stop is the
-- reverse direction: `users.phone_hash` is HMAC(pepper, sha256(phone)), so the
-- column cannot be run through a precomputed rainbow table if it ever leaks, and
-- nobody can compute the stored value for a number they're curious about without
-- the pepper. Column grants keep it unreadable from the client either way
-- (20261203000000_lock_down_public_reads dropped the table-level SELECT grant and
-- re-granted only the public columns, which this new column is not one of).

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- 0. Generalize the places rate limiter
-- ---------------------------------------------------------------------------
-- `places_usage` (20261204000000) is a per-user fixed-window counter table that
-- has nothing places-specific in it — the bucket is just a text key. Contacts
-- matching needs exactly the same machinery, and so does the notification flood
-- cap in the next migration, so the table is renamed to `api_usage` and the
-- check-and-increment is factored out into one helper. The rename is internal:
-- `places/index.ts` calls the `places_rate_limit` RPC, never the table.
--
-- Rename rather than drop-and-create, so live rate-limit windows survive the
-- deploy instead of everyone's counter resetting to zero.
alter table if exists public.places_usage rename to api_usage;

-- Retires the old name. A no-op after the rename above, and that is the point: it
-- states that nothing should answer to `places_usage` afterwards — which is also
-- what the snapshot checker in scripts/verify-schema.py reads, since it tracks
-- create/drop and cannot see through an ALTER ... RENAME.
drop table if exists public.places_usage;

-- Fresh database (CI replays every migration from empty): the rename above is a
-- no-op only if the places migration ran, which it always does. This guard is for
-- the case where someone reorders history.
create table if not exists public.api_usage (
  user_id      uuid        not null references auth.users(id) on delete cascade,
  bucket       text        not null,
  window_start timestamptz not null,
  call_count   integer     not null default 0,
  primary key (user_id, bucket, window_start)
);

alter table public.api_usage enable row level security;

-- No policies on purpose: RLS with zero policies denies everything, and the
-- default Supabase grants are revoked so the table is unreachable with the anon
-- key even if a policy is ever added by accident. service_role bypasses RLS and
-- the limiter functions are SECURITY DEFINER.
revoke all on public.api_usage from anon, authenticated;

-- One window of one bucket, checked and incremented in a single statement so two
-- concurrent callers can't both read an under-limit count and proceed (the
-- `on conflict do update ... returning` is atomic).
--
-- p_weight is the unit of the cap: 1 to count requests, N to count the items in a
-- request. Contact matching uses the latter, because the cost and the abuse
-- potential both scale with the number of hashes, not the number of posts.
--
-- Returns {allowed:true} or {allowed:false, bucket, retry_after}.
create or replace function public.rate_limit_hit(
  p_user           uuid,
  p_bucket         text,
  p_window_seconds integer,
  p_max_calls      integer,
  p_weight         integer default 1
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_window timestamptz;
  v_count  integer;
begin
  v_window := to_timestamp(
    floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds
  );

  insert into public.api_usage as u (user_id, bucket, window_start, call_count)
  values (p_user, p_bucket, v_window, greatest(1, p_weight))
  on conflict (user_id, bucket, window_start)
    do update set call_count = u.call_count + greatest(1, p_weight)
  returning u.call_count into v_count;

  -- First hit in a new window: drop this user's older windows for the bucket, so
  -- the table stays at ~one row per active user per bucket.
  if v_count <= greatest(1, p_weight) then
    delete from public.api_usage
     where user_id = p_user and bucket = p_bucket and window_start < v_window;
  end if;

  if v_count > p_max_calls then
    return jsonb_build_object(
      'allowed', false,
      'bucket', p_bucket,
      'retry_after', greatest(1, ceil(extract(
        epoch from (v_window + make_interval(secs => p_window_seconds)) - now()
      ))::int)
    );
  end if;

  return jsonb_build_object('allowed', true);
end;
$$;

-- Internal helper. Everything in `public` is also an RPC endpoint, and this one
-- takes its caps as arguments — exposed, a caller could grant themselves an
-- arbitrary limit, or burn someone else's counter.
revoke execute on function public.rate_limit_hit(uuid, text, integer, integer, integer)
  from public, anon, authenticated;

-- Rewritten on the shared helper; caps and behaviour are unchanged from
-- 20261204000000, including the fail-closed contract with places/index.ts.
create or replace function public.places_rate_limit(p_user uuid, p_action text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  lim    record;
  result jsonb;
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
    result := public.rate_limit_hit(p_user, lim.bucket, lim.window_seconds, lim.max_calls);
    if (result->>'allowed')::boolean is false then
      return result;
    end if;
  end loop;

  -- No caps configured for this action (the function rejects unknown actions).
  return jsonb_build_object('allowed', true);
end;
$$;

revoke execute on function public.places_rate_limit(uuid, text) from public, anon, authenticated;
grant  execute on function public.places_rate_limit(uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- 1. Contacts rate limit
-- ---------------------------------------------------------------------------
-- Metered in hashes, with a request-rate cap on top:
--
--   * A real contact book is a few hundred to a few thousand numbers, scanned
--     when the user taps "Find friends" — a handful of times ever.
--   * 30k hashes/day is therefore generous for a person, and nothing at all as
--     an enumeration budget: the phone keyspace is ~10^10, so exhausting it at
--     this rate takes on the order of a million account-years.
--   * The 1m call cap stops a tight loop of small requests from turning the
--     limiter itself into the load.
create or replace function public.contacts_rate_limit(p_user uuid, p_hashes integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  lim    record;
  result jsonb;
begin
  for lim in
    select *
      from (values
        -- bucket,                 window_seconds, max,    weight
        ('contacts:calls:1m',          60,            20,    1),
        ('contacts:hashes:1h',       3600,         10000,    greatest(1, coalesce(p_hashes, 1))),
        ('contacts:hashes:24h',     86400,         30000,    greatest(1, coalesce(p_hashes, 1)))
      ) as caps(bucket, window_seconds, max_calls, weight)
  loop
    result := public.rate_limit_hit(p_user, lim.bucket, lim.window_seconds, lim.max_calls, lim.weight);
    if (result->>'allowed')::boolean is false then
      return result;
    end if;
  end loop;

  return jsonb_build_object('allowed', true);
end;
$$;

revoke execute on function public.contacts_rate_limit(uuid, integer) from public, anon, authenticated;
grant  execute on function public.contacts_rate_limit(uuid, integer) to service_role;

-- ---------------------------------------------------------------------------
-- 2. Peppered phone hash on users
-- ---------------------------------------------------------------------------

-- The pepper lives in Vault, not in this migration: it's a credential, and (like
-- the push secret) it must differ between dev and prod so a leak in one doesn't
-- reach the other. Set it once per project:
--
--   select vault.create_secret('<32+ random bytes>', 'contacts_hash_pepper');
--
-- Unlike push, this one does NOT fail silently: match_contact_hashes raises if
-- the pepper is missing, so contact matching reports an error instead of quietly
-- telling every user that none of their friends are on Zoi.
create or replace function public.contacts_pepper()
returns text
language sql
stable
security definer
set search_path = vault, public
as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'contacts_hash_pepper';
$$;

-- Returns a credential, so nobody but the owner gets to call it — not even
-- service_role. `revoke from anon` alone would be a no-op: anon inherits EXECUTE
-- through PUBLIC (see 20260814120000_lock_down_definer_functions).
revoke execute on function public.contacts_pepper() from public, anon, authenticated, service_role;

-- HMAC the client's SHA-256 hex digest with the pepper. This is the one place the
-- stored form is defined; both the trigger and the lookup go through it, so they
-- cannot drift.
create or replace function public.phone_hash_peppered(p_sha256_hex text, p_pepper text)
returns text
language sql
immutable
set search_path = public, extensions
as $$
  select case
    when p_pepper is null or p_pepper = '' then null
    when p_sha256_hex !~ '^[0-9a-fA-F]{64}$' then null
    else encode(extensions.hmac(lower(p_sha256_hex), p_pepper, 'sha256'), 'hex')
  end;
$$;

-- Phone number -> stored hash. Normalization MUST mirror normalizePhone in
-- src/lib/contacts.ts (digits only; a 10-digit number gets the US country code)
-- or no hash ever matches.
--
-- An oracle in its own right — it turns a phone number the caller guessed into
-- the exact value stored on the matching row — so execute is revoked below.
create or replace function public.phone_hash_for_phone(p_phone text)
returns text
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_digits text;
  v_pepper text;
begin
  v_pepper := public.contacts_pepper();
  if v_pepper is null or v_pepper = '' then return null; end if;

  v_digits := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  if length(v_digits) = 10 then v_digits := '1' || v_digits; end if;
  if length(v_digits) < 10 then return null; end if;

  return public.phone_hash_peppered(
    encode(extensions.digest(v_digits, 'sha256'), 'hex'),
    v_pepper
  );
end;
$$;

revoke execute on function public.phone_hash_peppered(text, text) from public, anon, authenticated;
revoke execute on function public.phone_hash_for_phone(text)      from public, anon, authenticated;

alter table public.users add column if not exists phone_hash text;

-- The whole point of the column: contact matching becomes an index probe instead
-- of hashing every registered phone on every request.
create index if not exists users_phone_hash on public.users (phone_hash);

-- Maintained by a trigger rather than written by the client. Clients still hold a
-- table-level INSERT/UPDATE grant on users (sign-up writes `phone`), and column
-- privileges can't take that back for one column while the table grant stands —
-- the same gotcha as `phone` in 20261203000000. So the trigger recomputes the
-- hash from `phone` on EVERY write, which makes a client-supplied phone_hash
-- unwritable in practice: it is always overwritten with the derived value. (If it
-- were client-writable, an attacker could make themselves the "match" for an
-- arbitrary hash.)
create or replace function public.users_set_phone_hash()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare v_hash text;
begin
  v_hash := public.phone_hash_for_phone(new.phone);

  if v_hash is not null then
    new.phone_hash := v_hash;
  elsif tg_op = 'UPDATE' and new.phone is not distinct from old.phone then
    -- Pepper not configured (or no phone on the row): keep whatever is there
    -- rather than wiping a good backfill on an unrelated profile edit.
    new.phone_hash := old.phone_hash;
  else
    new.phone_hash := null;
  end if;

  return new;
end;
$$;

drop trigger if exists users_phone_hash on public.users;
create trigger users_phone_hash
  before insert or update on public.users
  for each row execute function public.users_set_phone_hash();

-- Idempotent backfill. Run it after creating the Vault secret (and after rotating
-- the pepper, which invalidates every stored hash):
--
--   select public.backfill_phone_hashes();
create or replace function public.backfill_phone_hashes()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare v_rows integer;
begin
  if public.contacts_pepper() is null then
    raise exception 'contacts_hash_pepper is not set in Vault; nothing to backfill with';
  end if;

  update public.users
     set phone_hash = public.phone_hash_for_phone(phone)
   where phone is not null
     and phone_hash is distinct from public.phone_hash_for_phone(phone);

  get diagnostics v_rows = row_count;
  return v_rows;
end;
$$;

revoke execute on function public.backfill_phone_hashes() from public, anon, authenticated;

-- Backfill now if the pepper already exists; otherwise say so loudly and leave the
-- call above to be run once the secret is created. A migration can't carry the
-- secret, so it can't do better than this.
do $$
declare v_rows integer;
begin
  if public.contacts_pepper() is null then
    raise warning 'contacts_hash_pepper is not set in Vault — contact matching is DISABLED until you run: select vault.create_secret(''<random>'', ''contacts_hash_pepper''); select public.backfill_phone_hashes();';
  else
    v_rows := public.backfill_phone_hashes();
    raise notice 'backfilled phone_hash for % users', v_rows;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 3. The lookup
-- ---------------------------------------------------------------------------
-- Peppering happens here, not in the Edge Function, so the pepper never leaves
-- the database and there is exactly one copy of it. The function also owns the
-- "never match yourself" rule, which is why the caller's id is a parameter.
--
-- Returns only the four public profile columns the Find People list renders —
-- never `phone`, and never a count of how many submitted hashes missed, which
-- would leak the size of the registered-user set.
create or replace function public.match_contact_hashes(p_user uuid, p_hashes text[])
returns table (id uuid, name text, handle text, avatar_url text)
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_pepper   text;
  v_peppered text[];
begin
  v_pepper := public.contacts_pepper();
  if v_pepper is null or v_pepper = '' then
    raise exception 'contacts_hash_pepper is not configured';
  end if;

  -- Non-hex input is dropped rather than rejected: a malformed entry is a client
  -- bug, not an attack, and failing the whole batch would break the scan.
  select array_agg(public.phone_hash_peppered(h, v_pepper))
    into v_peppered
    from unnest(p_hashes) as h
   where h ~ '^[0-9a-fA-F]{64}$';

  if v_peppered is null then return; end if;

  return query
    select u.id, u.name, u.handle, u.avatar_url
      from public.users u
     where u.phone_hash = any(v_peppered)
       and u.id <> p_user;
end;
$$;

revoke execute on function public.match_contact_hashes(uuid, text[]) from public, anon, authenticated;
grant  execute on function public.match_contact_hashes(uuid, text[]) to service_role;
