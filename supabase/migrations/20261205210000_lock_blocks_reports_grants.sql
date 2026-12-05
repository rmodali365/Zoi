-- Defence in depth for the two tables 20261205200000 added.
--
-- `blocks` and `reports` were created with RLS and owner-scoped policies, which is
-- why anon reads already return `[]` rather than rows — no data was exposed. But they
-- kept Supabase's default SELECT grant to `anon`, so the policy is the *only* thing
-- standing between the bundled anon key and "who blocked whom" / "who reported whom".
--
-- That is precisely the arrangement #92 item 1 punished: `users` had RLS too, and a
-- single `using (true)` policy turned the whole table into a public endpoint. The
-- hardening pass answered that by revoking the grant as well (`follows` and `users`
-- now 401 to anon instead of returning an empty list), and these two tables — which
-- are more sensitive than the follow graph, since they record who a person is hiding
-- from and who they reported — should match that standard rather than sit one policy
-- edit away from disclosure.
--
-- `authenticated` keeps SELECT: the policies scope it to the caller's own rows, and
-- BlockedAccountsScreen / the report flow need it.
revoke select on public.blocks  from anon;
revoke select on public.reports from anon;

-- Nothing else is granted to anon on either table (no insert/update/delete), so this
-- is the whole of the client-reachable surface.
