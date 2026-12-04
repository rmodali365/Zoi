-- Cap notification flooding, and stop notifications accumulating forever
-- (#92 item 9, the push/notification half).
--
-- The partial unique indexes on `notifications` already absorb CHURN: follow /
-- unfollow or save / unsave in a loop produces one row, because the second insert
-- hits `notifications_follow_once` / `notifications_save_once` and does nothing.
--
-- What they don't absorb is DISTINCT OBJECTS. `notifications_trip_invite_once` is
-- unique on (user_id, actor_id, trip_id), so an attacker who creates N trips and
-- invites the same victim to each produces N rows — and, through the
-- `notifications_push` trigger, N push sends. Same shape for experiences via
-- `notifications_experience_tag_once`. N is unbounded and each row costs the
-- victim a buzz on their lock screen.
--
-- Two controls, deliberately at different layers:
--
--   1. A per-actor-per-recipient-per-hour cap on PUSH. The in-app row is still
--      written, so nothing is silently lost — the victim sees the invites in
--      Activity whenever they look, they just don't get buzzed 400 times. Pushes
--      are the part that can't be caught up on later, so they're the part worth
--      rate limiting.
--   2. Retention: notifications older than 90 days are pruned. The Activity
--      screen is a recent-events feed, nobody scrolls a quarter back, and an
--      append-only table that every user writes into is the one that eventually
--      becomes the problem.

-- ---------------------------------------------------------------------------
-- 1. Push flood cap
-- ---------------------------------------------------------------------------
-- Reuses the fixed-window counter from 20261205000000 (api_usage +
-- rate_limit_hit), so there's one implementation of "how many of these per
-- window" in the schema.
--
-- Two buckets, because they stop different attacks:
--   * per (actor -> recipient): one account can buzz one person 10 times an hour.
--     A real person inviting you to three trips in an evening is nowhere near it.
--   * per recipient, all actors: bounds a flood spread across many throwaway
--     accounts, which the per-pair cap alone would let straight through. 60/hour
--     is far above any genuine burst of activity directed at one person.
--
-- Counters are keyed on the recipient / actor id, which is also their auth.users
-- id (public.users.id references auth.users.id), as api_usage.user_id requires.
create or replace function public.push_allowed(p_actor uuid, p_recipient uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare r jsonb;
begin
  if p_actor is null or p_recipient is null then return true; end if;

  r := public.rate_limit_hit(p_recipient, 'push:from:' || p_actor::text, 3600, 10);
  if (r->>'allowed')::boolean is false then return false; end if;

  r := public.rate_limit_hit(p_recipient, 'push:inbound:1h', 3600, 60);
  if (r->>'allowed')::boolean is false then return false; end if;

  return true;
end;
$$;

revoke execute on function public.push_allowed(uuid, uuid) from public, anon, authenticated;

-- Same body as 20260814000000 plus the cap. Still fire-and-forget, and still
-- returns `new` on every path: a suppressed push must never roll back (or even
-- disturb) the notification row that triggered it.
create or replace function public.push_on_notification()
returns trigger
language plpgsql
security definer
set search_path = public as $$
declare cfg record;
begin
  select * into cfg from public.push_config();
  if cfg.endpoint is null or cfg.secret is null then
    return new; -- push not configured in this environment
  end if;

  -- Flood cap (#92 item 9). The row is already written; only the buzz is dropped.
  if not public.push_allowed(new.actor_id, new.user_id) then
    return new;
  end if;

  -- Fire-and-forget. pg_net queues the request and returns immediately, so a
  -- slow or failing push never blocks (or rolls back) the write that caused it.
  -- The function re-reads the row server-side; this body is just the pointer.
  perform net.http_post(
    url := cfg.endpoint,
    body := jsonb_build_object('notification_id', new.id),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-push-secret', cfg.secret
    ),
    timeout_milliseconds := 5000
  );

  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Retention
-- ---------------------------------------------------------------------------
-- Deletes read AND unread rows: a 90-day-old unread notification is not going to
-- be acted on, and leaving them would make the unread badge unboundedly stale.
create or replace function public.prune_old_notifications(p_days integer default 90)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare v_rows integer;
begin
  delete from public.notifications
   where created_at < now() - make_interval(days => greatest(1, p_days));
  get diagnostics v_rows = row_count;
  return v_rows;
end;
$$;

revoke execute on function public.prune_old_notifications(integer) from public, anon, authenticated;

-- Everything that needs sweeping, in one callable unit, so there is a single
-- scheduled job (or a single thing to run by hand) rather than three:
--
--   * notifications      — 90-day retention, above.
--   * api_usage          — rate-limit windows are self-pruning for an ACTIVE
--                          (user, bucket) pair, but a pair that never comes back
--                          leaves its last window behind forever. The per-actor
--                          push buckets make that a real shape: one row per
--                          attacker per victim.
--   * places_cache       — rows past the Edge Function's 30-day TTL can never be
--                          served (places/index.ts filters on fetched_at), so
--                          they're dead weight. Pruned at 45 days to leave room
--                          for the TTL to be widened without the sweep eating
--                          rows that would still be valid.
create or replace function public.nightly_maintenance()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_notifications integer;
  v_usage         integer;
  v_cache         integer;
begin
  v_notifications := public.prune_old_notifications(90);

  delete from public.api_usage where window_start < now() - interval '2 days';
  get diagnostics v_usage = row_count;

  delete from public.places_cache where fetched_at < now() - interval '45 days';
  get diagnostics v_cache = row_count;

  return jsonb_build_object(
    'notifications_deleted', v_notifications,
    'api_usage_deleted',     v_usage,
    'places_cache_deleted',  v_cache
  );
end;
$$;

revoke execute on function public.nightly_maintenance() from public, anon, authenticated;

-- Schedule it if pg_cron can be enabled on this project. It's available on
-- Supabase but not installed by default, and enabling an extension needs
-- privileges a migration shouldn't assume it has — so the whole thing is guarded
-- and degrades to "run it by hand", which is also what a local `supabase start`
-- gets. The functions above are the deliverable; the schedule is a convenience.
--
-- Check what happened after applying:
--   select jobname, schedule, command from cron.job;
do $$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    begin
      create extension pg_cron;
    exception when others then
      raise warning 'pg_cron could not be enabled (%) — run select public.nightly_maintenance(); on a schedule yourself', sqlerrm;
    end;
  end if;
end $$;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'nightly-maintenance') then
      perform cron.unschedule('nightly-maintenance');
    end if;
    perform cron.schedule('nightly-maintenance', '23 4 * * *', 'select public.nightly_maintenance()');
  end if;
end $$;
