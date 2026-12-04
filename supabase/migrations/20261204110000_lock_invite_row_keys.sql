-- An invite row could be re-pointed at any trip or experience (#92 item 7).
--
-- Both invite tables had the same UPDATE policy shape:
--
--   using (auth.uid() = user_id) with check (auth.uid() = user_id)
--
-- which is the right *row* test and no column test at all — RLS cannot restrict
-- which columns an UPDATE touches. The identifying columns (trip_id /
-- experience_id, both halves of the primary key) stayed mutable, so anyone
-- holding a single invite row could PATCH it onto a trip or experience they were
-- never invited to and come out the other side marked 'joined' — which is exactly
-- what grants write access to that itinerary (`is_trip_member`) and to that post
-- (`can_rank_experience` / `can_edit_experience`). One stray invite was therefore
-- a key to every trip and every experience whose id the attacker could guess or
-- read (ids are world-readable; trips and experiences are public to any signed-in
-- user).
--
-- Two changes close it:
--   1. A BEFORE UPDATE trigger pins the identity columns — trip_id /
--      experience_id, user_id and invited_by. An invite row can change its
--      `status` and nothing else.
--   2. The policy WITH CHECK also pins `status` to an answer ('joined' or
--      'declined'), so a row can't be walked back to 'invited' — the one
--      transition that is the inviter's to make, not the invitee's.
--
-- Note on the INSERT side: inviting is unaffected. New invites go through the
-- insert policies, which already require status = 'invited' and invited_by =
-- auth.uid(). The `upsert(..., onConflict)` in inviteToTrip / inviteToExperience
-- *claims* to revive a previously declined row, but that path already fails on the
-- UPDATE policy's USING clause (the inviter is not the row's user_id) and has
-- since those policies were written — this migration doesn't change that, and the
-- re-invite gap is left as-is rather than fixed here.

-- ---------------------------------------------------------------------------
-- trip_members
-- ---------------------------------------------------------------------------

create or replace function public.trip_members_pin_identity()
returns trigger
language plpgsql
set search_path = public as $$
begin
  if new.trip_id   is distinct from old.trip_id
  or new.user_id   is distinct from old.user_id
  or new.invited_by is distinct from old.invited_by then
    -- 42501 = insufficient_privilege, which PostgREST surfaces as a 403.
    raise exception 'trip_members: trip_id, user_id and invited_by are immutable'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke execute on function public.trip_members_pin_identity() from public, anon;

drop trigger if exists trip_members_pin_identity on public.trip_members;
create trigger trip_members_pin_identity
  before update on public.trip_members
  for each row execute function public.trip_members_pin_identity();

drop policy if exists "Invitees answer their own invite" on public.trip_members;
create policy "Invitees answer their own invite"
  on public.trip_members for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id and status in ('joined', 'declined'));

-- ---------------------------------------------------------------------------
-- experience_participants
-- ---------------------------------------------------------------------------

create or replace function public.experience_participants_pin_identity()
returns trigger
language plpgsql
set search_path = public as $$
begin
  if new.experience_id is distinct from old.experience_id
  or new.user_id       is distinct from old.user_id
  or new.invited_by    is distinct from old.invited_by then
    raise exception 'experience_participants: experience_id, user_id and invited_by are immutable'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke execute on function public.experience_participants_pin_identity() from public, anon;

drop trigger if exists experience_participants_pin_identity on public.experience_participants;
create trigger experience_participants_pin_identity
  before update on public.experience_participants
  for each row execute function public.experience_participants_pin_identity();

-- The ranking trigger's own `on conflict (experience_id, user_id) do update set
-- status = 'joined'` (handle_new_ranking, 20260813000000_shared_experiences) keeps
-- working: it changes only status, and it runs SECURITY DEFINER as the table owner,
-- so the policy doesn't apply to it either way.
drop policy if exists "Invitees answer their own invite" on public.experience_participants;
create policy "Invitees answer their own invite"
  on public.experience_participants for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id and status in ('joined', 'declined'));
