-- Close the last anon-readable table: the user directory itself (#92 items 1 + 16).
--
-- 20261203000000_lock_down_public_reads took `phone` out of anon's reach with column
-- grants, but left the policy as `using (true)` with no role clause — so the rest of the
-- directory was still enumerable with the anon key that ships in the app bundle:
--
--   GET /rest/v1/users?select=id,name,handle  ->  every row, no login
--
-- (`select=*` 42501s on phone, which is why the urgent fix looked complete.) The audit's
-- own fix for item 1 lists scoping the policy as the first option; that PR did the column
-- half under time pressure. This is the other half — and it's what lets
-- scripts/verify-schema.py assert "anon reads nothing" as an invariant (item 16 (b) and
-- (c)) rather than carve out an exception to it.
--
-- Safe for installed builds: every read of `users` in src/ happens with a session (the
-- auth flow only touches the table after verifyOtp), inserts/updates are untouched, and
-- match-contacts reads phones with the service role.
drop policy if exists "Users can read all profiles" on public.users;
drop policy if exists "Authenticated users can read profiles" on public.users;
create policy "Authenticated users can read profiles"
  on public.users for select to authenticated
  using (auth.uid() is not null);

-- Braces as well as belt. The policy alone would leave anon with a 200 and an empty
-- list, which is indistinguishable from "no rows yet"; dropping the grant makes anon a
-- hard 42501, so the regression check can't pass vacuously.
revoke select (id, name, handle, avatar_url, created_at) on public.users from anon;

-- Same shape on follows: 20261203000000 scoped the policy `to authenticated` but left
-- anon's table grant in place, so the whole follow graph answered 200 [] to anon instead
-- of refusing. Nothing in the app reads follows without a session.
revoke select on public.follows from anon;

-- ---------------------------------------------------------------------------
-- Snapshot drift cleanup (#92 item 11)
--
-- notify_on_experience_tag() is dead: 20260813000000_shared_experiences dropped the
-- experience_tags table it reads (and the trigger that fired it), replacing it with
-- notify_on_experience_invite(), but never dropped the function. It survives on both
-- projects as a definer function that can only ever raise "relation does not exist",
-- and it was the one live object schema.sql did not describe once the snapshot was
-- brought back in line with the migrations. Drop it so the two agree.
drop function if exists public.notify_on_experience_tag();
