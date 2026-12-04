-- Urgent security fix: four data-exposure holes confirmed live on dev AND prod with
-- nothing but the anon key, which ships in the app bundle and is committed in eas.json
-- (public repo). Issue #92, items 1, 2, 5 and 6.
--
-- No app-visible behaviour changes beyond phone becoming unreadable from the client:
-- nothing in src/ ever read users.phone, and the only client writes it (createProfile)
-- are inserts, which keep their INSERT privilege.

-- ---------------------------------------------------------------------------
-- 1. users.phone was world-readable (#92 item 1)
--
-- "Users can read all profiles" is `using (true)` with no role clause, so it applies
-- to anon; and RLS is row-level, so it cannot hide a column. Column privileges are
-- the only mechanism that restricts a column regardless of RLS.
--
-- IMPORTANT: `revoke select (phone) ... ` on its own does nothing here. Supabase's
-- default privileges grant SELECT on the whole table, and per the Postgres REVOKE
-- docs, "if a role has been granted privileges on a table, then revoking the same
-- privileges from individual columns will have no effect." So the table-level grant
-- has to go, and the columns that should stay readable are re-granted explicitly.
--
-- service_role keeps its table-level grant, so `match-contacts` (which hashes
-- users.phone with the service role) is unaffected.
revoke select on public.users from anon, authenticated;
grant  select (id, name, handle, avatar_url, created_at)
  on public.users to anon, authenticated;

-- Writes are untouched: insert/update privileges still cover phone (sign-up writes it),
-- and the owner-only RLS policies on users still gate them.

-- ---------------------------------------------------------------------------
-- 2. experiences_backup_20260813 was world-readable with RLS off (#92 item 2)
--
-- A `create table as` safety net from the August shared-experiences refactor
-- (20260813000000_shared_experiences.sql). `create table as` does not enable RLS and
-- no policy was ever added, while Supabase's default privileges hand anon SELECT —
-- so it was strictly more exposed than the live `experiences` it copied (quick_take,
-- photos, lat/lng, rank_key, user_id). The refactor shipped in August and
-- docs/deployment.md already lists dropping this as an open item.
drop table if exists public.experiences_backup_20260813;

-- ---------------------------------------------------------------------------
-- 3. The whole follow graph was readable with no login (#92 item 5)
--
-- Same `using (true)` shape as users. Scoped to signed-in users, matching how
-- experiences and trips are already gated (20260608220000_public_profiles), with the
-- role named explicitly rather than implied by the predicate.
drop policy if exists "Anyone can read follows" on public.follows;
drop policy if exists "Authenticated users can read follows" on public.follows;
create policy "Authenticated users can read follows"
  on public.follows for select to authenticated
  using (auth.uid() is not null);

-- ---------------------------------------------------------------------------
-- 4. Both storage buckets let anon enumerate every user's files (#92 item 6)
--
-- The insert/update/delete policies are correctly `to authenticated` + `<uid>/` folder
-- prefix, but select had no role clause — and the select policy authorizes the LIST
-- API as well as fetches, so anon could walk both buckets and pull every user's photos
-- (which still carry EXIF/GPS) keyed by user id.
--
-- Both buckets stay `public = true`, so rendering is unaffected: the public object
-- endpoint (/storage/v1/object/public/...) does not evaluate RLS, and that is the only
-- path the app uses (getPublicUrl, src/lib/storage.ts). This closes listing and the
-- authenticated object path to anon.
drop policy if exists "Public read experience photos" on storage.objects;
drop policy if exists "Authenticated read experience photos" on storage.objects;
create policy "Authenticated read experience photos"
  on storage.objects for select to authenticated
  using (bucket_id = 'experience-photos');

drop policy if exists "Public read avatars" on storage.objects;
drop policy if exists "Authenticated read avatars" on storage.objects;
create policy "Authenticated read avatars"
  on storage.objects for select to authenticated
  using (bucket_id = 'avatars');
