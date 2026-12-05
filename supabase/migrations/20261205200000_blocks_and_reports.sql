-- Block + report, for App Store Guideline 1.2 (Safety — User-Generated Content):
-- an app hosting UGC must let users report offensive content, block abusive users,
-- filter objectionable material, and publish a contact. Zoi has public profiles,
-- user photos and free-text takes, so it is squarely in scope and had none of this.
--
-- Two decisions drive the shape:
--
-- 1. **Blocking is mutual invisibility, enforced in RLS — not client filtering.**
--    A one-way hide leaves the blocked person able to watch the person who blocked
--    them, which is useless when the complaint is harassment. And filtering in the
--    client would be decorative: profiles, experiences and trips are readable by any
--    authenticated user, so anyone could still read the rows straight off the REST
--    API with the key from the app bundle. The policies below are the enforcement.
--
-- 2. **A report is private to its reporter.** The reported person must never be able
--    to see that they were reported, or by whom — that turns reporting into a risk.

-- ---------------------------------------------------------------------------
-- 1. blocks
-- ---------------------------------------------------------------------------
create table if not exists public.blocks (
  blocker_id uuid        not null references public.users(id) on delete cascade,
  blocked_id uuid        not null references public.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  constraint blocks_not_self check (blocker_id <> blocked_id)
);

-- Look up "who has blocked me" as fast as "who have I blocked" — every read policy
-- below checks both directions.
create index if not exists blocks_blocked_id_idx on public.blocks (blocked_id);

alter table public.blocks enable row level security;

-- Only your own blocks, and only yours to create or lift. Deliberately no read
-- access to rows where you are the *blocked* party: being able to list who blocked
-- you is itself a harassment vector. The invisibility is applied for you by the
-- policies below, which run as definer and so don't need you to see the row.
drop policy if exists "Users manage their own blocks" on public.blocks;
create policy "Users manage their own blocks"
  on public.blocks for all to authenticated
  using (auth.uid() = blocker_id)
  with check (auth.uid() = blocker_id);

-- ---------------------------------------------------------------------------
-- 2. is_blocked() — the predicate every read policy shares
-- ---------------------------------------------------------------------------
-- SECURITY DEFINER for the same reason as is_trip_member: a policy on `users` that
-- selected from `blocks` directly would recurse through blocks' own policy. STABLE
-- so the planner can cache it per statement rather than per row.
--
-- Returns true when EITHER side has blocked the other, which is what makes the
-- invisibility mutual from one predicate.
create or replace function public.is_blocked(p_other uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1 from public.blocks b
     where (b.blocker_id = auth.uid() and b.blocked_id = p_other)
        or (b.blocker_id = p_other     and b.blocked_id = auth.uid())
  );
$$;

-- Policies are evaluated as the invoking role, so `authenticated` needs EXECUTE.
-- anon must not: it would turn the function into an RPC oracle for "has X blocked
-- Y", callable with the bundled anon key. (`revoke from anon` alone is a no-op —
-- anon inherits through PUBLIC. See 20260814120000_lock_down_definer_functions.)
revoke execute on function public.is_blocked(uuid) from public, anon;
grant  execute on function public.is_blocked(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Apply invisibility to every read path
-- ---------------------------------------------------------------------------
-- The split mirrors the data model. The SHARED half (`experiences`) is filtered by
-- its creator, and the PERSONAL half (`experience_rankings`) by each ranking's
-- author — so a shared outing logged by a friend stays visible, while the blocked
-- person's ranking, photos and quick take drop out of it. Hiding the whole post
-- because one of several participants is blocked would delete your friend's content
-- from your own feed.
drop policy if exists "Authenticated users can read profiles" on public.users;
create policy "Authenticated users can read profiles"
  on public.users for select to authenticated
  using (auth.uid() is not null and not public.is_blocked(id));

drop policy if exists "Authenticated users can read all experiences" on public.experiences;
create policy "Authenticated users can read all experiences"
  on public.experiences for select
  using (auth.uid() is not null and not public.is_blocked(created_by));

drop policy if exists "Authenticated users read rankings" on public.experience_rankings;
create policy "Authenticated users read rankings"
  on public.experience_rankings for select
  using (auth.uid() is not null and not public.is_blocked(user_id));

drop policy if exists "Authenticated users can read all trips" on public.trips;
create policy "Authenticated users can read all trips"
  on public.trips for select
  using (auth.uid() is not null and not public.is_blocked(user_id));

-- Hide the edge if either end is blocked, so neither appears in the other's
-- follower/following lists or counts.
drop policy if exists "Authenticated users can read follows" on public.follows;
create policy "Authenticated users can read follows"
  on public.follows for select to authenticated
  using (
    auth.uid() is not null
    and not public.is_blocked(follower_id)
    and not public.is_blocked(following_id)
  );

-- Notifications are the direct channel to a person, so a block has to close it:
-- otherwise blocking someone still leaves their follows and saves arriving in your
-- activity feed (and, via the push trigger, on your lock screen).
drop policy if exists "Users can read their own notifications" on public.notifications;
create policy "Users can read their own notifications"
  on public.notifications for select
  using (auth.uid() = user_id and not public.is_blocked(actor_id));

-- ---------------------------------------------------------------------------
-- 4. Blocking drops the follow relationship, both ways
-- ---------------------------------------------------------------------------
-- In a trigger rather than in lib/blocks.ts, because a follow surviving a block is
-- a correctness bug and the client is the wrong place to guarantee it. Definer so
-- it can delete the row the OTHER person owns (their follow of you).
create or replace function public.on_block_created()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from follows
   where (follower_id = new.blocker_id and following_id = new.blocked_id)
      or (follower_id = new.blocked_id and following_id = new.blocker_id);

  -- Pending invitations between the two are dropped as well: an invite is a direct
  -- approach, and leaving one outstanding is the same channel a block is closing.
  delete from trip_members
   where status = 'invited'
     and ((user_id = new.blocked_id and invited_by = new.blocker_id)
       or (user_id = new.blocker_id and invited_by = new.blocked_id));

  delete from experience_participants
   where status = 'invited'
     and ((user_id = new.blocked_id and invited_by = new.blocker_id)
       or (user_id = new.blocker_id and invited_by = new.blocked_id));

  return new;
end;
$$;

drop trigger if exists blocks_sever_ties on public.blocks;
create trigger blocks_sever_ties
  after insert on public.blocks
  for each row execute function public.on_block_created();

-- ---------------------------------------------------------------------------
-- 5. reports
-- ---------------------------------------------------------------------------
-- One row per report, with the target split across typed columns so each keeps a
-- real FK (and so a deleted target nulls out rather than leaving a dangling id).
-- The report itself survives the content being deleted, which is the point: the
-- pattern of reports against an account is the useful signal.
create table if not exists public.reports (
  id                   uuid primary key default gen_random_uuid(),
  reporter_id          uuid        not null references public.users(id) on delete cascade,
  target_type          text        not null check (target_type in ('user', 'experience', 'trip')),
  target_user_id       uuid        references public.users(id)       on delete set null,
  target_experience_id uuid        references public.experiences(id) on delete set null,
  target_trip_id       uuid        references public.trips(id)       on delete set null,
  reason               text        not null check (reason in (
                         'spam', 'harassment', 'hate', 'nudity', 'violence',
                         'impersonation', 'illegal', 'other')),
  detail               text        check (detail is null or char_length(detail) <= 1000),
  status               text        not null default 'open'
                         check (status in ('open', 'reviewed', 'actioned', 'dismissed')),
  created_at           timestamptz not null default now(),
  -- The typed target column has to match target_type, or a report points at nothing.
  constraint reports_target_matches_type check (
    (target_type = 'user'       and target_user_id       is not null)
 or (target_type = 'experience' and target_experience_id is not null)
 or (target_type = 'trip'       and target_trip_id       is not null)
  )
);

create index if not exists reports_status_idx on public.reports (status, created_at desc);
create index if not exists reports_target_user_idx on public.reports (target_user_id);

alter table public.reports enable row level security;

-- File your own reports, and read only your own. No UPDATE or DELETE policy at all:
-- a reporter editing or retracting a report after the fact would undermine the
-- moderation record, and triage happens with the service role.
drop policy if exists "Users file their own reports" on public.reports;
create policy "Users file their own reports"
  on public.reports for insert to authenticated
  with check (auth.uid() = reporter_id);

drop policy if exists "Users read their own reports" on public.reports;
create policy "Users read their own reports"
  on public.reports for select to authenticated
  using (auth.uid() = reporter_id);

-- ---------------------------------------------------------------------------
-- 6. blocked_profiles() — so "Blocked accounts" can show names
-- ---------------------------------------------------------------------------
-- A consequence of doing invisibility properly: the profiles policy hides exactly
-- the people you blocked, so the client cannot read their names to list them, and a
-- PostgREST embed from `blocks` to `users` returns nulls. Without this the unblock
-- screen would be a list of bare uuids — or a block would be effectively permanent.
--
-- Definer, and scoped to auth.uid()'s OWN blocks, so it reveals nothing a caller
-- didn't create themselves. Returns only the public profile columns (never phone,
-- which is closed by column grant anyway — 20261203000000).
create or replace function public.blocked_profiles()
returns table (id uuid, name text, handle text, avatar_url text, created_at timestamptz)
language sql
security definer
stable
set search_path = public
as $$
  select u.id, u.name, u.handle, u.avatar_url, u.created_at
    from public.blocks b
    join public.users u on u.id = b.blocked_id
   where b.blocker_id = auth.uid()
   order by b.created_at desc;
$$;

revoke execute on function public.blocked_profiles() from public, anon;
grant  execute on function public.blocked_profiles() to authenticated;
