-- In-app account deletion (App Store Guideline 5.1.1(v): any app offering account
-- creation must let the user delete the account from inside the app).
--
-- The hard part is not deleting the row, it's that deleting a user currently takes
-- other people's content with it. Every FK into public.users is ON DELETE CASCADE,
-- including two that are not ownership:
--
--   experiences.created_by -> users   CASCADE
--   trips.user_id          -> users   CASCADE
--
-- `created_by` is documented as "who first logged it — NOT an owner" (CLAUDE.md), and
-- a trip can have joined members. So a plain `delete from auth.users` would delete
-- shared posts out from under everyone who ranked them — destroying THEIR rankings,
-- which are their own content — and delete collaborative trips out from under their
-- members. On dev today that is 2 posts and 1 collaborative trip; it grows with every
-- shared outing, which is the entire product.
--
-- This migration adds the hand-off step that has to run BEFORE the user row goes.
-- It deliberately does not change the FKs: making created_by nullable would push a
-- "deleted user" case into every card, row and embed in the app. Reassigning instead
-- keeps the column non-null, so no client code changes — and since created_by is not
-- ownership, handing a post to someone who was actually there is more accurate than
-- blanking it.
--
-- What survives a deletion, by design:
--   * a shared post anyone else has ranked        -> survives, created_by reassigned
--   * any stop in a trip that outlives the user   -> survives, created_by reassigned
--   * a collaborative trip they owned             -> survives, transferred to a member
--   * everything exclusively theirs               -> deleted by the FK cascade
--
-- Their own rankings always go, and the existing experience_rankings_cleanup trigger
-- (20260813000000) then deletes any standalone post left with no rankings and reverts
-- trip stops to 'planned' — the same path as leaveExperience. Nothing re-implements it.

-- ---------------------------------------------------------------------------
-- transfer_account_content: the pre-delete hand-off
-- ---------------------------------------------------------------------------
-- SECURITY DEFINER because it rewrites rows the caller does not own — that is the
-- point, it hands content to third parties. Not reachable from the app: execute is
-- revoked from public/anon/authenticated and granted only to service_role, so the
-- only caller is the delete-account Edge Function. See
-- 20260814120000_lock_down_definer_functions for why `revoke from anon` alone would
-- be a no-op here (anon inherits EXECUTE through PUBLIC).
--
-- Idempotent: running it twice is a no-op, because after the first pass nothing is
-- left with created_by = p_user that has an heir. That matters because the Edge
-- Function may retry it after a partial failure.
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

  -- 1. Collaborative trips they own move to the longest-standing joined member.
  --    Trips with no joined member are exclusively theirs and are left to cascade.
  --
  --    The new owner's trip_members row is deleted, because the owner is trips.user_id
  --    and never has a member row (CLAUDE.md) — is_trip_member would otherwise count
  --    them twice, and there is no role column to disambiguate with.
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

  -- 2. Reassign authorship of posts that outlive them.
  --
  --    Two separate reasons a post survives, so the heir is chosen in that order:
  --      a) someone else has ranked it -> the earliest other ranker. They were there;
  --         it is their night too.
  --      b) it sits in a trip that is not being deleted -> that trip's owner. Step 1
  --         already ran, so this reads the NEW owner. This covers PLANNED stops, which
  --         have no rankings at all by definition — without it, every stop the
  --         departing user added to a surviving itinerary would vanish with them.
  --
  --    Anything matching neither is exclusively theirs and cascades away.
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

revoke execute on function public.transfer_account_content(uuid) from public, anon, authenticated;
grant  execute on function public.transfer_account_content(uuid) to service_role;
