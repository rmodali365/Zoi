-- PostgREST filter injection in user search (#92 item 4).
--
-- src/lib/follows.ts built its filter by interpolating the typed query straight
-- into a PostgREST `or=` expression:
--
--   .or(`handle.ilike.%${q}%,name.ilike.%${q}%`)
--
-- A comma in `q` closes the current filter and starts another one, so the client
-- could append arbitrary OR clauses — confirmed as a phone-number oracle: a
-- crafted query like `zz,phone.like.*415555*` returns a row only when some user's
-- phone matches, which leaks the column a row back even now that `users.phone` is
-- unreadable by column grant (20261203000000_lock_down_public_reads). RLS and
-- column privileges don't help here: the injected clause is a *predicate*, and
-- predicates may reference columns the caller cannot select.
--
-- Escaping the interpolated values would mostly work, but the robust fix is for no
-- client string to become filter syntax at all. Search moves into this function,
-- where `q` is a bound parameter:
--
--   * SECURITY DEFINER, and it returns only the four public profile columns, so it
--     can never widen into phone or any column added later.
--   * It still requires a signed-in caller, mirroring the previous behaviour
--     (search was authenticated-only), and anon cannot even execute it.
--   * LIKE metacharacters in `q` are escaped, so typing `%` or `_` searches for
--     that character instead of acting as a wildcard.
create or replace function public.search_users(q text)
returns table (id uuid, name text, handle text, avatar_url text)
language sql
stable
security definer
set search_path = public
as $$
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
  -- Deterministic order, with an exact @handle hit first.
  order by (lower(u.handle) = lower(n.raw)) desc, u.handle asc
  limit 20;
$$;

-- Every function is created with EXECUTE granted to PUBLIC, and anon inherits
-- through PUBLIC — so revoking anon alone would be a no-op (see migration
-- 20260814120000_lock_down_definer_functions).
revoke execute on function public.search_users(text) from public, anon;
grant  execute on function public.search_users(text) to authenticated;
