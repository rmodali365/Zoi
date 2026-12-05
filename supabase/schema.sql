-- Zoi schema — GENERATED SNAPSHOT of the full current database.
-- This file is NOT applied to the DB. The source of truth is supabase/migrations/.
-- To change the schema, add a new migration file (see supabase/README.md), then
-- update this snapshot to match. Do not hand-edit this to make schema changes.
--
-- Updating it is not optional bookkeeping: people read this file, and anyone
-- rebuilding a database from it gets whatever it says. It once sat two migrations
-- behind (#92 item 11) while still carrying the `revoke … from anon` pattern that
-- 20260814120000 exists to correct — so a rebuild reopened a fixed hole. The first
-- section of `python3 scripts/verify-schema.py <dev|prod>` now fails if this file
-- is missing an object the migrations create, still names one they dropped, or
-- revokes EXECUTE on a function without naming `public`.

-- Users (extends Supabase auth.users)
create table public.users (
  id uuid references auth.users(id) on delete cascade primary key,
  name text not null default '',
  handle text unique not null default '',
  avatar_url text,
  phone text,
  -- HMAC(pepper, sha256(normalized phone)), maintained by users_phone_hash below
  -- (#92 item 8). The index on it is what makes contact matching a lookup instead
  -- of a scan of every registered phone.
  phone_hash text,
  created_at timestamptz not null default now(),
  -- Length backstop on client-supplied text (#92 item 14, migration
  -- 20261204120000_text_length_bounds). Set above the client's own maxLength
  -- (name 50, handle 20) — this stops abuse, it isn't the product limit.
  constraint users_text_bounds check (
    char_length(name) <= 100
    and char_length(handle) <= 30
    and char_length(coalesce(avatar_url, '')) <= 2048
    and char_length(coalesce(phone, '')) <= 32
  )
);

create index users_phone_hash on public.users (phone_hash);

alter table public.users enable row level security;

-- Readable by signed-in users only, with the role named explicitly. The baseline's
-- `using (true)` applied to anon too, which made the whole directory (name, handle,
-- avatar) a public endpoint for anyone holding the bundled anon key — see migration
-- 20261205100000_scope_user_directory_to_authenticated.
--
-- This is not the version that runs: the block + report section at the end of this file
-- drops and recreates it with the `not is_blocked(id)` clause. Stated in both places
-- because the drop is what keeps this snapshot replayable from an empty database.
create policy "Authenticated users can read profiles"
  on public.users for select to authenticated
  using (auth.uid() is not null);

create policy "Users can update their own profile"
  on public.users for update using (auth.uid() = id);

create policy "Users can insert their own profile"
  on public.users for insert with check (auth.uid() = id);

-- phone is not client-readable. RLS is row-level and cannot hide a column, and a
-- column-level `revoke select (phone)` is a no-op while a table-level grant exists —
-- so the table grant is dropped and the public columns re-granted (see migration
-- 20261203000000_lock_down_public_reads). service_role keeps the table grant, which
-- is how `match-contacts` used to hash phones — it no longer reads them at all, see
-- match_contact_hashes below. phone_hash is closed the same way: by never being
-- granted. Inserts/updates are unaffected (sign-up writes phone).
revoke select on public.users from anon, authenticated;
grant  select (id, name, handle, avatar_url, created_at)
  on public.users to authenticated;
-- anon gets no column back at all (20261205100000): with the grant gone it is refused
-- with a 42501 rather than an empty list, which is also what makes the anon probe in
-- scripts/verify-schema.py unambiguous.

-- User search. It lives here, with `q` as a bound parameter, because the client
-- used to interpolate the typed text into a PostgREST `or=` filter — where a comma
-- closed the filter and let the caller append their own OR clauses, which worked as
-- an oracle for the phone column above (#92 item 4, migration
-- 20261204100000_search_users_function). SECURITY DEFINER with a fixed four-column
-- result, so it cannot widen into phone or anything added later.
create or replace function public.search_users(q text)
returns table (id uuid, name text, handle text, avatar_url text)
language sql stable security definer set search_path = public as $$
  with needle as (
    -- Backslash first, or the escapes we add next get double-escaped.
    select btrim(q) as raw,
           '%' || replace(replace(replace(btrim(q), '\', '\\'), '%', '\%'), '_', '\_') || '%' as pat
  )
  select u.id, u.name, u.handle, u.avatar_url
  from public.users u, needle n
  where auth.uid() is not null
    and n.raw <> ''
    and u.id <> auth.uid()
    and (u.handle ilike n.pat escape '\' or u.name ilike n.pat escape '\')
  order by (lower(u.handle) = lower(n.raw)) desc, u.handle asc
  limit 20;
$$;

revoke execute on function public.search_users(text) from public, anon;
grant  execute on function public.search_users(text) to authenticated;


-- Follows (one-way, Twitter-style)
create table public.follows (
  follower_id uuid references public.users(id) on delete cascade,
  following_id uuid references public.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_id, following_id)
);

alter table public.follows enable row level security;

create policy "Authenticated users can read follows"
  on public.follows for select to authenticated
  using (auth.uid() is not null);

create policy "Users can manage their own follows"
  on public.follows for all using (auth.uid() = follower_id);

-- The policy above already excludes anon; dropping the grant means anon is refused
-- instead of handed an empty list (20261205100000).
revoke select on public.follows from anon;


-- Auto-update updated_at (shared by trips + experiences)
create or replace function update_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;


-- Trips: containers that group experiences (not ranked themselves)
create table public.trips (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.users(id) on delete cascade not null,
  title text not null,
  destination text,
  -- Picked-place anchor for the destination (Location shape); keeps `destination`
  -- as the display string (see migration 20260812000000_stop_kinds_and_city_keys).
  destination_location jsonb,
  start_date date,
  end_date date,
  cover_photo text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- See users_text_bounds above (#92 item 14).
  constraint trips_text_bounds check (
    char_length(title) <= 200
    and char_length(coalesce(destination, '')) <= 200
    and char_length(coalesce(cover_photo, '')) <= 2048
    and char_length(coalesce(destination_location::text, '')) <= 4000
  )
);

alter table public.trips enable row level security;

-- Public taste profiles: any authenticated user can read trips (see migration
-- 20260608220000_public_profiles).
create policy "Authenticated users can read all trips"
  on public.trips for select
  using (auth.uid() is not null);

create policy "Users can manage their own trips"
  on public.trips for all using (auth.uid() = user_id);

-- Collaborative trips: joined members can edit trip details too (insert/delete
-- stay owner-only). See migration 20260812000000_collaborative_trips.
create policy "Members can update shared trips"
  on public.trips for update
  using (public.is_trip_member(id, auth.uid()))
  with check (public.is_trip_member(id, auth.uid()));

create trigger trips_updated_at
  before update on public.trips
  for each row execute function update_updated_at();


-- Experiences: the SHARED half of an outing — what happened, held once no matter
-- how many people were there (see migration 20260813000000_shared_experiences).
-- Everything personal lives in experience_rankings below.
create table public.experiences (
  id uuid primary key default gen_random_uuid(),
  -- Who first logged it. NOT an owner: everyone on the experience can edit it,
  -- and the post outlives any one person leaving.
  created_by uuid references public.users(id) on delete cascade not null,
  -- Lifecycle: 'planned' = a trip stop nobody has ranked yet; 'ranked' = at
  -- least one participant has. Maintained by the ranking triggers below.
  status text not null default 'ranked' check (status in ('planned', 'ranked')),
  -- What a stop *is*, orthogonal to status. 'stay'/'transport' is logistics and
  -- never ranked; 'eat'/'other' may be ranked (see migration
  -- 20260815000000_stop_kinds_and_city_keys).
  kind text not null default 'experience'
    check (kind in ('experience','stay','eat','transport','other')),
  -- Kind-specific extras (check-in/out, reservation time, confirmation…).
  details jsonb not null default '{}'::jsonb,
  -- Canonical city section key this stop is grouped under within its trip.
  city_key text,
  -- Optional membership in a trip container
  trip_id uuid references public.trips(id) on delete set null,
  -- Short display headline ("SoMa bar crawl"); backfilled from location name
  title text,
  -- One or more locations for this outing (array of the Location shape)
  locations jsonb not null default '[]'::jsonb,
  -- Denormalized representative location (= locations[0]); nullable (see migration
  -- 20260609000000_multi_location). Kept for older builds / map pin.
  location jsonb,
  tags text[] not null default '{}',
  -- Per-trip itinerary order (fractional index).
  trip_position text,
  -- Optional reminder text on a planned stop.
  note text,
  -- When the experience happened (ranked) or is planned for (planned stop).
  -- Backfilled from created_at (see migration 20260702000000_experience_date).
  experience_date date not null default current_date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- A stay or transport stop is never ranked content — it must stay 'planned'.
  constraint experiences_kind_rankable
    check (kind not in ('stay','transport') or status = 'planned'),
  -- See users_text_bounds above (#92 item 14). The array bounds use a count plus
  -- the joined text, which caps the elements without a subquery (CHECK can't have
  -- one); the jsonb columns get a size cap only, never a shape check.
  constraint experiences_text_bounds check (
    char_length(coalesce(title, '')) <= 200
    and char_length(coalesce(note, '')) <= 2000
    and char_length(coalesce(city_key, '')) <= 300
    and char_length(coalesce(trip_position, '')) <= 200
    and coalesce(array_length(tags, 1), 0) <= 10
    and char_length(array_to_string(tags, ',')) <= 400
    and char_length(locations::text) <= 20000
    and char_length(coalesce(location::text, '')) <= 4000
    and char_length(details::text) <= 4000
  )
);

alter table public.experiences enable row level security;

-- Public taste profiles: any authenticated user can read experiences (see migration
-- 20260608220000_public_profiles).
create policy "Authenticated users can read all experiences"
  on public.experiences for select
  using (auth.uid() is not null);

create policy "Users create experiences"
  on public.experiences for insert
  with check (
    created_by = auth.uid()
    and (trip_id is null or public.is_trip_member(trip_id, auth.uid()))
  );

-- Shared content is editable by everyone on the experience — that's what makes
-- it one post rather than a copy each.
create policy "People on an experience edit it"
  on public.experiences for update
  using (public.can_edit_experience(id, auth.uid()))
  with check (public.can_edit_experience(id, auth.uid()));

-- Deleting the post outright is the creator's call. Everyone else "leaves",
-- which deletes only their ranking (see on_ranking_removed below).
create policy "Creators delete their experience"
  on public.experiences for delete
  using (created_by = auth.uid());

-- Planning is shared scratch work: anyone in the trip can clear a planned stop.
create policy "Members delete planned stops in shared trips"
  on public.experiences for delete
  using (
    status = 'planned'
    and trip_id is not null
    and public.is_trip_member(trip_id, auth.uid())
  );

create index experiences_created_by
  on public.experiences (created_by);

-- Index for fetching a trip's experiences
create index experiences_trip
  on public.experiences (trip_id);

-- Index for fetching a trip's itinerary in order
create index experiences_trip_position
  on public.experiences (trip_id, trip_position);

-- Indexes for kind + city-section grouping within a trip (#72)
create index experiences_trip_kind_idx
  on public.experiences (trip_id, kind);
create index experiences_trip_city_idx
  on public.experiences (trip_id, city_key);

create trigger experiences_updated_at
  before update on public.experiences
  for each row execute function update_updated_at();


-- Experience rankings: the PERSONAL half. One row per person per experience —
-- their sentiment, their position in their own list, their take, their photos.
-- Ranking can't be shared (it's #3 in your list and #12 in theirs), which is the
-- whole reason the outing and the ranking are separate tables.
create table public.experience_rankings (
  experience_id uuid not null references public.experiences(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  sentiment text not null check (sentiment in ('loved', 'liked', 'fine')),
  -- Fractional index over this user's single overall list.
  rank_key text not null,
  quick_take text not null default '',
  -- Your photos of the shared night; the post pools everyone's for display.
  photos text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (experience_id, user_id),
  -- See users_text_bounds above (#92 item 14); client maxLength on a quick take is 280.
  constraint experience_rankings_text_bounds check (
    char_length(quick_take) <= 1000
    and char_length(rank_key) <= 200
    and coalesce(array_length(photos, 1), 0) <= 20
    and char_length(array_to_string(photos, ',')) <= 20000
  )
);

-- The ranked-list lookup (replaces experiences_user_rank).
create index experience_rankings_user_rank
  on public.experience_rankings (user_id, rank_key);

alter table public.experience_rankings enable row level security;

create policy "Authenticated users read rankings"
  on public.experience_rankings for select
  using (auth.uid() is not null);

create policy "Users rank for themselves"
  on public.experience_rankings for insert
  with check (
    user_id = auth.uid()
    and public.can_rank_experience(experience_id, auth.uid())
  );

create policy "Users update their own ranking"
  on public.experience_rankings for update
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- Leaving an experience = deleting your own ranking. Never anyone else's.
create policy "Users delete their own ranking"
  on public.experience_rankings for delete
  using (user_id = auth.uid());

create trigger experience_rankings_updated_at
  before update on public.experience_rankings
  for each row execute function update_updated_at();


-- Experience participants: who's on it. Ranking auto-joins you (trigger below).
create table public.experience_participants (
  experience_id uuid not null references public.experiences(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  status text not null default 'invited' check (status in ('invited', 'joined', 'declined')),
  invited_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (experience_id, user_id)
);

create index experience_participants_user
  on public.experience_participants (user_id, status);

alter table public.experience_participants enable row level security;

-- A pending invite is private to the two people involved — being named in
-- someone's night before you agree to it isn't public. Once joined, it is.
create policy "Read joined participants and your own invites"
  on public.experience_participants for select
  using (
    auth.uid() is not null
    and (status = 'joined' or auth.uid() = user_id or auth.uid() = invited_by)
  );

create policy "People on an experience invite others"
  on public.experience_participants for insert
  with check (
    public.can_edit_experience(experience_id, auth.uid())
    and invited_by = auth.uid()
    and user_id <> auth.uid()
    and status = 'invited'
  );

-- Only the invitee answers their own invite, and the answer is all they may
-- change. RLS cannot restrict WHICH COLUMNS an update touches, so the identity
-- columns are pinned by the trigger below — without it, one invite row could be
-- PATCHed onto any other experience and come out 'joined' (#92 item 7, migration
-- 20261204110000_lock_invite_row_keys).
create policy "Invitees answer their own invite"
  on public.experience_participants for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id and status in ('joined', 'declined'));

create or replace function public.experience_participants_pin_identity()
returns trigger
language plpgsql
set search_path = public as $$
begin
  if new.experience_id is distinct from old.experience_id
  or new.user_id       is distinct from old.user_id
  or new.invited_by    is distinct from old.invited_by then
    -- 42501 = insufficient_privilege, which PostgREST surfaces as a 403.
    raise exception 'experience_participants: experience_id, user_id and invited_by are immutable'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke execute on function public.experience_participants_pin_identity() from public, anon;

create trigger experience_participants_pin_identity
  before update on public.experience_participants
  for each row execute function public.experience_participants_pin_identity();

create policy "Leave, or be removed by the creator"
  on public.experience_participants for delete
  using (
    auth.uid() = user_id
    or exists (
      select 1 from experiences e
      where e.id = experience_id and e.created_by = auth.uid()
    )
  );


-- Who may RANK an experience: whoever was there. SECURITY DEFINER for the same
-- reason as is_trip_member — these are called from policies on the very tables
-- they read, which recurses under RLS.
create or replace function public.can_rank_experience(exp_id uuid, uid uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select uid is not null and exists (
    select 1 from experiences e
    where e.id = exp_id and (
      e.created_by = uid
      or exists (
        select 1 from experience_participants p
        where p.experience_id = e.id and p.user_id = uid and p.status in ('invited', 'joined')
      )
      or (e.trip_id is not null and public.is_trip_member(e.trip_id, uid))
    )
  );
$$;

-- Who may edit the SHARED content: the people who were there, plus trip members
-- while it's still only a plan (a planned stop is the group's scratch work).
-- Once someone has ranked it, only its participants can change it.
create or replace function public.can_edit_experience(exp_id uuid, uid uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select uid is not null and exists (
    select 1 from experiences e
    where e.id = exp_id and (
      e.created_by = uid
      or exists (
        select 1 from experience_participants p
        where p.experience_id = e.id and p.user_id = uid and p.status = 'joined'
      )
      or (e.status = 'planned' and e.trip_id is not null
          and public.is_trip_member(e.trip_id, uid))
    )
  );
$$;

-- Called from RLS policies, so `authenticated` must keep EXECUTE; only the blanket
-- PUBLIC grant goes. `revoke ... from anon` alone is a no-op — anon inherits EXECUTE
-- through PUBLIC (20260814120000_lock_down_definer_functions).
revoke execute on function public.can_rank_experience(uuid, uuid) from public, anon;
grant  execute on function public.can_rank_experience(uuid, uuid) to authenticated;

revoke execute on function public.can_edit_experience(uuid, uuid) from public, anon;
grant  execute on function public.can_edit_experience(uuid, uuid) to authenticated;

-- Ranking something makes you one of its people, and marks the post done.
create or replace function public.on_ranking_added()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into experience_participants (experience_id, user_id, status)
  values (new.experience_id, new.user_id, 'joined')
  on conflict (experience_id, user_id) do update set status = 'joined';

  update experiences set status = 'ranked'
  where id = new.experience_id and status <> 'ranked';

  return new;
end;
$$;

create trigger experience_rankings_join
  after insert on public.experience_rankings
  for each row execute function public.on_ranking_added();

-- Leaving: when the last ranking goes, a trip stop reverts to a plan and a
-- standalone experience disappears — nobody is left who did it.
create or replace function public.on_ranking_removed()
returns trigger language plpgsql security definer set search_path = public as $$
declare remaining int; exp record;
begin
  -- Deleting the experience cascades into its rankings and re-enters here; the
  -- parent row is already gone by then, so bail rather than recursing.
  select * into exp from experiences where id = old.experience_id;
  if not found then return old; end if;

  delete from experience_participants
  where experience_id = old.experience_id and user_id = old.user_id;

  select count(*) into remaining
  from experience_rankings where experience_id = old.experience_id;

  if remaining = 0 then
    if exp.trip_id is not null then
      update experiences set status = 'planned' where id = exp.id;
    else
      delete from experiences where id = exp.id;
    end if;
  end if;

  return old;
end;
$$;

create trigger experience_rankings_cleanup
  after delete on public.experience_rankings
  for each row execute function public.on_ranking_removed();


-- Trip members: everyone in a shared trip EXCEPT the owner (the owner is
-- trips.user_id, so there is no role column to escalate).
create table public.trip_members (
  trip_id uuid references public.trips(id) on delete cascade,
  user_id uuid references public.users(id) on delete cascade,
  status text not null default 'invited' check (status in ('invited', 'joined', 'declined')),
  invited_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (trip_id, user_id)
);

create index trip_members_user on public.trip_members (user_id, status);

alter table public.trip_members enable row level security;

-- Owner-or-joined-member test. SECURITY DEFINER on purpose: policies on trips /
-- experiences call this while trip_members' own policies are being evaluated,
-- which recurses infinitely under RLS.
create or replace function public.is_trip_member(t uuid, u uuid)
returns boolean
language sql
stable
security definer
set search_path = public as $$
  select u is not null and (
    exists (select 1 from trips where id = t and user_id = u)
    or exists (
      select 1 from trip_members
      where trip_id = t and user_id = u and status = 'joined'
    )
  );
$$;

-- Same as the two above: strip PUBLIC, keep the explicit `authenticated` grant the
-- policies need (20260814120000_lock_down_definer_functions).
revoke execute on function public.is_trip_member(uuid, uuid) from public, anon;
grant  execute on function public.is_trip_member(uuid, uuid) to authenticated;

create policy "Authenticated users can read trip members"
  on public.trip_members for select
  using (auth.uid() is not null);

create policy "Members can invite others"
  on public.trip_members for insert
  with check (
    public.is_trip_member(trip_id, auth.uid())
    and invited_by = auth.uid()
    and user_id <> auth.uid()
    and status = 'invited'
  );

-- Same shape, same reason as the participants policy above (#92 item 7).
create policy "Invitees answer their own invite"
  on public.trip_members for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id and status in ('joined', 'declined'));

create or replace function public.trip_members_pin_identity()
returns trigger
language plpgsql
set search_path = public as $$
begin
  if new.trip_id   is distinct from old.trip_id
  or new.user_id   is distinct from old.user_id
  or new.invited_by is distinct from old.invited_by then
    raise exception 'trip_members: trip_id, user_id and invited_by are immutable'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke execute on function public.trip_members_pin_identity() from public, anon;

create trigger trip_members_pin_identity
  before update on public.trip_members
  for each row execute function public.trip_members_pin_identity();

create policy "Members leave and owners remove"
  on public.trip_members for delete
  using (
    auth.uid() = user_id
    or exists (select 1 from trips t where t.id = trip_id and t.user_id = auth.uid())
  );


-- Saves (want-to-do list)
create table public.saves (
  user_id uuid references public.users(id) on delete cascade,
  experience_id uuid references public.experiences(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, experience_id)
);

alter table public.saves enable row level security;

create policy "Users can read their own saves"
  on public.saves for select using (auth.uid() = user_id);

create policy "Users can manage their own saves"
  on public.saves for all using (auth.uid() = user_id);


-- Notifications: in-app activity (follow / save events), written by triggers
-- (see migration 20260802000000_notifications_and_save_counts)
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  -- recipient
  user_id uuid not null references public.users(id) on delete cascade,
  -- who did the thing
  actor_id uuid not null references public.users(id) on delete cascade,
  type text not null check (type in ('follow', 'save', 'trip_invite', 'trip_join', 'experience_tag')),
  -- the saved experience (null for follows)
  experience_id uuid references public.experiences(id) on delete cascade,
  -- the trip (trip_invite / trip_join only)
  trip_id uuid references public.trips(id) on delete cascade,
  read boolean not null default false,
  created_at timestamptz not null default now()
);

-- One live notification per (recipient, actor, event) — the triggers' `on
-- conflict do nothing` relies on these, so churn can't spam.
create unique index notifications_follow_once
  on public.notifications (user_id, actor_id) where type = 'follow';
create unique index notifications_save_once
  on public.notifications (user_id, actor_id, experience_id) where type = 'save';
create unique index notifications_trip_invite_once
  on public.notifications (user_id, actor_id, trip_id) where type = 'trip_invite';
create unique index notifications_trip_join_once
  on public.notifications (user_id, actor_id, trip_id) where type = 'trip_join';
create unique index notifications_experience_tag_once
  on public.notifications (user_id, actor_id, experience_id) where type = 'experience_tag';
create index notifications_recipient
  on public.notifications (user_id, created_at desc);

alter table public.notifications enable row level security;

create policy "Users can read their own notifications"
  on public.notifications for select using (auth.uid() = user_id);

create policy "Users can update their own notifications"
  on public.notifications for update using (auth.uid() = user_id);

create policy "Users can delete their own notifications"
  on public.notifications for delete using (auth.uid() = user_id);

-- No insert policy: rows are only written by the security-definer triggers.
create or replace function public.notify_on_follow()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into notifications (user_id, actor_id, type)
  values (new.following_id, new.follower_id, 'follow')
  on conflict do nothing;
  return new;
end;
$$;

create trigger follows_notify
  after insert on public.follows
  for each row execute function public.notify_on_follow();

create or replace function public.notify_on_save()
returns trigger language plpgsql security definer set search_path = public as $$
declare owner uuid;
begin
  select user_id into owner from experiences where id = new.experience_id;
  if owner is not null and owner <> new.user_id then
    insert into notifications (user_id, actor_id, type, experience_id)
    values (owner, new.user_id, 'save', new.experience_id)
    on conflict do nothing;
  end if;
  return new;
end;
$$;

create trigger saves_notify
  after insert on public.saves
  for each row execute function public.notify_on_save();

-- Invited -> tell the invitee. Joined -> tell the trip owner.
create or replace function public.notify_on_trip_membership()
returns trigger language plpgsql security definer set search_path = public as $$
declare owner_id uuid;
begin
  if tg_op = 'INSERT' and new.status = 'invited' then
    if new.invited_by is not null and new.invited_by <> new.user_id then
      insert into notifications (user_id, actor_id, type, trip_id)
      values (new.user_id, new.invited_by, 'trip_invite', new.trip_id)
      on conflict do nothing;
    end if;
  elsif tg_op = 'UPDATE' and new.status = 'joined' and old.status <> 'joined' then
    select user_id into owner_id from trips where id = new.trip_id;
    if owner_id is not null and owner_id <> new.user_id then
      insert into notifications (user_id, actor_id, type, trip_id)
      values (owner_id, new.user_id, 'trip_join', new.trip_id)
      on conflict do nothing;
    end if;
  end if;
  return new;
end;
$$;

create trigger trip_members_notify
  after insert or update on public.trip_members
  for each row execute function public.notify_on_trip_membership();


-- "Someone added you to an experience" — the notification behind an invite.
-- (The old experience_tags table this replaced is gone; participants ARE the tag.)
create or replace function public.notify_on_experience_invite()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'invited' and new.invited_by is not null and new.invited_by <> new.user_id then
    insert into notifications (user_id, actor_id, type, experience_id)
    values (new.user_id, new.invited_by, 'experience_tag', new.experience_id)
    on conflict do nothing;
  end if;
  return new;
end;
$$;

create trigger experience_participants_notify
  after insert on public.experience_participants
  for each row execute function public.notify_on_experience_invite();

-- Aggregate save counts for authors. saves are owner-private, so this definer
-- function exposes ONLY counts — never who saved.
create or replace function public.save_counts(exp_ids uuid[])
returns table (experience_id uuid, saves bigint)
language sql stable security definer set search_path = public as $$
  select s.experience_id, count(*)::bigint
  from saves s
  where s.experience_id = any(exp_ids)
  group by s.experience_id;
$$;

-- Aggregates only, but still a definer function over an owner-private table, so
-- PUBLIC goes and only `authenticated` keeps it (20260814120000).
revoke execute on function public.save_counts(uuid[]) from public, anon;
grant  execute on function public.save_counts(uuid[]) to authenticated;


-- ---------------------------------------------------------------------------
-- Push notifications (#74) — see 20260814000000_push_notifications.sql
--
-- Push mirrors the in-app activity feed instead of duplicating it: ONE trigger on
-- `notifications` insert fans each row out to the recipient's devices, so every
-- type (and any type added later) gets a push for free. Delivery is async and
-- fire-and-forget via pg_net — a failed push must never roll back the write that
-- caused it.
-- ---------------------------------------------------------------------------

create extension if not exists pg_net with schema extensions;

-- Expo push tokens, one row per device. Keyed by the token itself so a device
-- reassigned to another account moves rather than duplicating.
create table public.device_tokens (
  token text primary key,
  user_id uuid not null references public.users(id) on delete cascade,
  platform text check (platform in ('ios', 'android')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index device_tokens_user on public.device_tokens (user_id);

alter table public.device_tokens enable row level security;

-- Tokens are addressable secrets — never world-readable, unlike the rest of the
-- app's data. Only the owner touches their own; the `push` function uses the
-- service role.
create policy "Users manage their own device tokens"
  on public.device_tokens for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create trigger device_tokens_updated_at
  before update on public.device_tokens
  for each row execute function update_updated_at();

-- Endpoint + shared secret live in Vault, not here: they differ per environment
-- (dev vs zoi-prod) and one is a credential. Until both exist this returns nulls
-- and the trigger below no-ops, so a fresh database (or a restored backup) simply
-- has push disabled rather than erroring on every notification. Set them with
--   select vault.create_secret('https://<ref>.supabase.co/functions/v1/push', 'push_endpoint');
--   select vault.create_secret('<random string>', 'push_secret');
create or replace function public.push_config()
returns table (endpoint text, secret text)
language sql stable security definer set search_path = vault, public as $$
  select
    (select decrypted_secret from vault.decrypted_secrets where name = 'push_endpoint'),
    (select decrypted_secret from vault.decrypted_secrets where name = 'push_secret');
$$;

-- This one returns a CREDENTIAL, and every function is created with an EXECUTE
-- grant to PUBLIC that `revoke ... from anon` does not remove — which is how
-- `POST /rest/v1/rpc/push_config` was readable with the bundled anon key until
-- 20260814120000_lock_down_definer_functions. Nothing but the definer-owned
-- trigger needs it, so PUBLIC, anon and authenticated all lose it.
revoke execute on function public.push_config() from public, anon, authenticated;

create or replace function public.push_on_notification()
returns trigger language plpgsql security definer set search_path = public as $$
declare cfg record;
begin
  select * into cfg from public.push_config();
  if cfg.endpoint is null or cfg.secret is null then
    return new; -- push not configured in this environment
  end if;

  -- Flood cap (#92 item 9). push_allowed is in the API metering section below,
  -- since it is the same fixed-window counter the other limiters use. The row is
  -- already written at this point: the cap drops the buzz, never the record, so
  -- Activity stays complete.
  if not public.push_allowed(new.actor_id, new.user_id) then
    return new;
  end if;

  -- pg_net queues the request and returns immediately. The function is handed only
  -- a row id and re-reads everything with the service role, so neither the copy nor
  -- the recipient can be forged by whoever triggered the write.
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

create trigger notifications_push
  after insert on public.notifications
  for each row execute function public.push_on_notification();


-- ---------------------------------------------------------------------------
-- API metering (#92 items 3, 8, 9) — see
-- 20261204000000_places_rate_limit_and_cache.sql,
-- 20261205000000_contacts_phone_hash_and_rate_limit.sql and
-- 20261205001000_notification_flood_cap.sql
--
-- `verify_jwt = true` on an Edge Function only proves the bearer token is SIGNED,
-- and the anon key is itself a signed JWT that ships in the app bundle. Functions
-- that cost money (the Google Places proxy) or answer questions about other people
-- (contact matching) therefore derive a real user AND meter them. These tables are
-- that meter. Neither is client-facing: RLS on with NO policies, and the default
-- anon/authenticated grants revoked, so the only path in is the service role
-- (which bypasses RLS) and the definer functions below.
-- ---------------------------------------------------------------------------

-- Per-user fixed-window counters, shared by every limiter (places, contacts,
-- push). Keyed on auth.users, not public.users: an authenticated user has no
-- profile row until SetupProfile writes one, and a public.users FK would make the
-- limiter fail closed mid-signup.
create table public.api_usage (
  user_id      uuid        not null references auth.users(id) on delete cascade,
  bucket       text        not null,
  window_start timestamptz not null,
  call_count   integer     not null default 0,
  primary key (user_id, bucket, window_start)
);

alter table public.api_usage enable row level security;
revoke all on public.api_usage from anon, authenticated;

-- Atomic check-and-increment of one bucket (the `on conflict do update ...
-- returning` is what stops two concurrent calls both reading an under-limit
-- count). p_weight is the unit of the cap: 1 counts requests, N counts the items
-- in a request. Returns {allowed} or {allowed:false, retry_after, bucket}.
create or replace function public.rate_limit_hit(
  p_user           uuid,
  p_bucket         text,
  p_window_seconds integer,
  p_max_calls      integer,
  p_weight         integer default 1
)
returns jsonb
language plpgsql security definer set search_path = public as $$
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

-- EXECUTE is granted to PUBLIC on creation and anon inherits through PUBLIC, so
-- `revoke from anon` alone is a no-op. Anything in `public` is also an RPC
-- endpoint — and this one takes its caps as arguments, so a reachable version
-- would let a caller pick their own limit.
revoke execute on function public.rate_limit_hit(uuid, text, integer, integer, integer)
  from public, anon, authenticated;

-- Places proxy caps: generous for a debounced autocomplete UI, much tighter for
-- `details`, which is the ~$17/1k billed one.
create or replace function public.places_rate_limit(p_user uuid, p_action text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  lim    record;
  result jsonb;
begin
  for lim in
    select *
      from (values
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

  return jsonb_build_object('allowed', true);
end;
$$;

revoke execute on function public.places_rate_limit(uuid, text) from public, anon, authenticated;
grant  execute on function public.places_rate_limit(uuid, text) to service_role;

-- Contact matching, metered in HASHES so splitting a scan across many requests
-- buys nothing. 30k/day is generous for an address book and negligible against a
-- ~10^10 phone keyspace.
create or replace function public.contacts_rate_limit(p_user uuid, p_hashes integer)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  lim    record;
  result jsonb;
begin
  for lim in
    select *
      from (values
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

-- The notification flood cap, called from push_on_notification above. Two buckets,
-- because they stop different attacks: one account buzzing one person (the partial
-- unique indexes on notifications absorb churn, but N trips inviting the same
-- victim is N distinct rows and N pushes), and a flood spread across many throwaway
-- accounts, which a per-pair cap alone would let straight through.
create or replace function public.push_allowed(p_actor uuid, p_recipient uuid)
returns boolean
language plpgsql security definer set search_path = public as $$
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

-- Shared place-details cache. The RAW Google response is stored (not our derived
-- Location) so transform fixes apply to already-cached rows; field_mask is part of
-- the key so widening the mask misses the cache instead of serving nulls for the TTL.
create table public.places_cache (
  place_id   text        not null,
  field_mask text        not null,
  response   jsonb       not null,
  fetched_at timestamptz not null default now(),
  primary key (place_id, field_mask)
);

create index places_cache_fetched_at on public.places_cache (fetched_at);

alter table public.places_cache enable row level security;
revoke all on public.places_cache from anon, authenticated;


-- ---------------------------------------------------------------------------
-- Contact matching (#92 item 8) — see
-- 20261205000000_contacts_phone_hash_and_rate_limit.sql
--
-- The client sends plain SHA-256 hashes of normalized phone numbers (it has to:
-- the pepper is server-side-only). A phone number is a ~10^10 keyspace, so that
-- digest is not a secret — the rate limit above is what bounds submitted
-- guesses. The pepper protects the OTHER direction: users.phone_hash cannot be
-- reversed with a precomputed table, and nobody can compute the stored value for
-- a number they're curious about without it.
-- ---------------------------------------------------------------------------

-- Pepper lives in Vault, per environment (a credential, and dev and prod must
-- differ):  select vault.create_secret('<random>', 'contacts_hash_pepper');
-- Returns that credential, so EXECUTE is revoked from everyone but the owner.
create or replace function public.contacts_pepper()
returns text
language sql stable security definer set search_path = vault, public as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'contacts_hash_pepper';
$$;

revoke execute on function public.contacts_pepper() from public, anon, authenticated, service_role;

-- The one definition of the stored form. Both the trigger and the lookup go
-- through it so they cannot drift.
create or replace function public.phone_hash_peppered(p_sha256_hex text, p_pepper text)
returns text
language sql immutable set search_path = public, extensions as $$
  select case
    when p_pepper is null or p_pepper = '' then null
    when p_sha256_hex !~ '^[0-9a-fA-F]{64}$' then null
    else encode(extensions.hmac(lower(p_sha256_hex), p_pepper, 'sha256'), 'hex')
  end;
$$;

-- Phone number -> stored hash. Normalization mirrors normalizePhone in
-- src/lib/contacts.ts (digits only; 10 digits get the US country code).
create or replace function public.phone_hash_for_phone(p_phone text)
returns text
language plpgsql stable security definer set search_path = public, extensions as $$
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

-- Both turn a guessed phone number into the value stored on the matching row, so
-- neither is reachable from a client key.
revoke execute on function public.phone_hash_peppered(text, text) from public, anon, authenticated;
revoke execute on function public.phone_hash_for_phone(text)      from public, anon, authenticated;

-- Clients keep a table-level INSERT/UPDATE grant on users (sign-up writes phone),
-- and a column-level revoke can't take one column back while that stands. So the
-- hash is recomputed from `phone` on EVERY write: a client-supplied phone_hash is
-- always overwritten, which is what stops someone making themselves the match for
-- an arbitrary hash.
create or replace function public.users_set_phone_hash()
returns trigger
language plpgsql security definer set search_path = public as $$
declare v_hash text;
begin
  v_hash := public.phone_hash_for_phone(new.phone);

  if v_hash is not null then
    new.phone_hash := v_hash;
  elsif tg_op = 'UPDATE' and new.phone is not distinct from old.phone then
    new.phone_hash := old.phone_hash;  -- pepper unconfigured: don't wipe a good backfill
  else
    new.phone_hash := null;
  end if;

  return new;
end;
$$;

create trigger users_phone_hash
  before insert or update on public.users
  for each row execute function public.users_set_phone_hash();

-- Idempotent; run after creating the Vault secret, or after rotating the pepper
-- (which invalidates every stored hash).
create or replace function public.backfill_phone_hashes()
returns integer
language plpgsql security definer set search_path = public as $$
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

-- The lookup behind the match-contacts Edge Function. Peppering happens here, so
-- the pepper never leaves the database and the function never reads a phone
-- number. Returns only the four public profile columns the Find People list
-- renders, and never the caller themselves.
create or replace function public.match_contact_hashes(p_user uuid, p_hashes text[])
returns table (id uuid, name text, handle text, avatar_url text)
language plpgsql stable security definer set search_path = public, extensions as $$
declare
  v_pepper   text;
  v_peppered text[];
begin
  v_pepper := public.contacts_pepper();
  if v_pepper is null or v_pepper = '' then
    raise exception 'contacts_hash_pepper is not configured';
  end if;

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


-- ---------------------------------------------------------------------------
-- Maintenance (#92 item 9) — see 20261205001000_notification_flood_cap.sql
--
-- Scheduled nightly with pg_cron ('nightly-maintenance', 04:23 UTC) where the
-- extension can be enabled; otherwise this is a manual ops task — the functions
-- are the deliverable, the schedule is a convenience. The other half of that
-- migration is the push flood cap: push_allowed, above.
-- ---------------------------------------------------------------------------

create or replace function public.prune_old_notifications(p_days integer default 90)
returns integer
language plpgsql security definer set search_path = public as $$
declare v_rows integer;
begin
  delete from public.notifications
   where created_at < now() - make_interval(days => greatest(1, p_days));
  get diagnostics v_rows = row_count;
  return v_rows;
end;
$$;

revoke execute on function public.prune_old_notifications(integer) from public, anon, authenticated;

create or replace function public.nightly_maintenance()
returns jsonb
language plpgsql security definer set search_path = public as $$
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
-- ---------------------------------------------------------------------------
-- Account deletion hand-off (20261204010000_account_deletion)
-- ---------------------------------------------------------------------------
-- Runs BEFORE an account is deleted, because every FK into public.users is
-- ON DELETE CASCADE — including two that are not ownership: experiences.created_by
-- ("who first logged it, NOT an owner") and trips.user_id (a trip can have joined
-- members). Without this, deleting a user would delete shared posts out from under
-- everyone who ranked them, destroying THEIR rankings.
--
-- Reassigns rather than nulling, so created_by stays non-null and no client code has
-- to render a "deleted user". service_role only — the sole caller is the
-- delete-account Edge Function.
create or replace function public.transfer_account_content(p_user uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_trips_transferred int := 0;
  v_posts_reassigned  int := 0;
  t                   record;
  v_heir              uuid;
begin
  if p_user is null then
    raise exception 'transfer_account_content: p_user is required';
  end if;

  -- Collaborative trips move to the longest-standing joined member; that member's
  -- trip_members row is dropped, since the owner never has one.
  for t in
    select id from trips where user_id = p_user
  loop
    select m.user_id into v_heir
      from trip_members m
     where m.trip_id = t.id and m.status = 'joined' and m.user_id <> p_user
     order by m.created_at, m.user_id
     limit 1;

    if v_heir is not null then
      update trips set user_id = v_heir where id = t.id;
      delete from trip_members where trip_id = t.id and user_id = v_heir;
      v_trips_transferred := v_trips_transferred + 1;
    end if;
  end loop;

  -- Authorship of posts that outlive them: the earliest other ranker, else the owner
  -- of a surviving trip (which covers planned stops, that have no rankings at all).
  update experiences e
     set created_by = heir.user_id
    from (
      select
        e2.id,
        coalesce(
          (select r.user_id
             from experience_rankings r
            where r.experience_id = e2.id and r.user_id <> p_user
            order by r.created_at, r.user_id
            limit 1),
          (select t2.user_id
             from trips t2
            where t2.id = e2.trip_id and t2.user_id <> p_user)
        ) as user_id
      from experiences e2
      where e2.created_by = p_user
    ) as heir
   where e.id = heir.id
     and heir.user_id is not null;

  get diagnostics v_posts_reassigned = row_count;

  return jsonb_build_object(
    'trips_transferred', v_trips_transferred,
    'posts_reassigned',  v_posts_reassigned
  );
end;
$$;

revoke execute on function public.nightly_maintenance() from public, anon, authenticated;
revoke execute on function public.transfer_account_content(uuid) from public, anon, authenticated;
grant  execute on function public.transfer_account_content(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Block + report (20261205200000_blocks_and_reports)
-- ---------------------------------------------------------------------------
-- App Store Guideline 1.2 (Safety — UGC). Blocking is MUTUAL and enforced in RLS,
-- not in the client: every read policy below excludes rows on either side of a
-- block, so a blocked user is invisible even to a direct REST call with the bundled
-- anon key. Reports are private to their reporter — the reported person must never
-- learn they were reported.
--
-- NOTE the drop-then-create on users / experiences / experience_rankings / trips /
-- follows / notifications: those policies are defined earlier in this file, and this
-- section replaces them with the block-aware versions. The drops are what let this
-- snapshot still replay from an empty database.

create table public.blocks (
  blocker_id uuid        not null references public.users(id) on delete cascade,
  blocked_id uuid        not null references public.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  constraint blocks_not_self check (blocker_id <> blocked_id)
);

-- Look up "who has blocked me" as fast as "who have I blocked" — every read policy
-- below checks both directions.
create index blocks_blocked_id_idx on public.blocks (blocked_id);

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
create table public.reports (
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

create index reports_status_idx on public.reports (status, created_at desc);
create index reports_target_user_idx on public.reports (target_user_id);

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

-- Defence in depth (20261205210000): RLS already scopes these to their owner, but the
-- default anon SELECT grant is revoked as well, so a future permissive policy cannot
-- turn "who blocked whom" / "who reported whom" into a public endpoint — the exact
-- failure mode #92 item 1 found on users.
revoke select on public.blocks  from anon;
revoke select on public.reports from anon;
