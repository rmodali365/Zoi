#!/usr/bin/env python3
"""Post-migration checks. Run against a project after `supabase db push`.

    python3 scripts/verify-schema.py prod

Five classes of check, because each catches failures the others miss:

  1. Snapshot — supabase/schema.sql must describe every object the migrations
     create. Local, no network. The snapshot drifted two migrations behind
     once (#92 item 11), so rebuilding a database from it reintroduced fixed
     holes; this also rejects the `revoke … on function … from anon` pattern,
     which is a documented no-op while the default PUBLIC grant stands.
  2. Structural — did the data survive? Orphans, and ranked posts with no
     ranking (which would silently vanish from every list).
  3. PostgREST shapes — the app's real queries. Embed ambiguity (PGRST201)
     only ever shows up at runtime, and nearly every path from a table to
     `users` is ambiguous, so all of them must name their FK.
  4. Grants and policies, read out of the catalog: RLS on every public table,
     no policy that is `using (true)` for an unnamed role, and `phone` not
     select-able by anon or authenticated.
  5. Anon probes — what the key that ships in the app bundle can actually
     read. SECURITY DEFINER functions (Postgres grants EXECUTE to PUBLIC by
     default and `revoke … from anon` does NOT undo that — this once left the
     push secret world-readable), the service-role-only tables, and the
     tables/buckets that must need a session.

Classes 4 and 5 exist because the audit's four confirmed data holes (#92 items
1, 2, 5, 6: users.phone, a world-readable backup table, the follow graph, and
storage listing) were all invisible to classes 1-3. Each hole is one row in a
table below now.

Exit code is non-zero if anything fails, so it can gate a deploy.
"""

import glob
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _supabase import (  # noqa: E402
    REPO, anon_key, die, label_for, resolve_ref, run_sql, service_key,
)

STRUCTURAL = """
select
  (select count(*) from experiences)                            as experiences,
  (select count(*) from experience_rankings)                    as rankings,
  (select count(*) from experience_participants)                as participants,
  (select count(*) from users)                                  as users,
  (select count(*) from trips)                                  as trips,
  (select count(*) from saves)                                  as saves,
  (select count(*) from experience_rankings r
     left join experiences e on e.id = r.experience_id
     where e.id is null)                                        as orphan_rankings,
  (select count(*) from experiences x where x.status = 'ranked'
     and not exists (select 1 from experience_rankings r
                     where r.experience_id = x.id))             as ranked_without_ranking,
  (select count(*) from saves s
     left join experiences e on e.id = s.experience_id
     where e.id is null)                                        as orphan_saves,
  (select count(*) from information_schema.columns
     where table_name = 'experiences' and column_name = 'created_by') as created_by_present
"""

MUST_BE_ZERO = ['orphan_rankings', 'ranked_without_ranking', 'orphan_saves']

EXPERIENCE_SELECT = (
    '*,creator:users!experiences_created_by_fkey(id,name,handle,avatar_url)'
    ',trip:trips(id,title)'
    ',rankings:experience_rankings(*,user:users!experience_rankings_user_id_fkey(id,name,handle,avatar_url))'
)

QUERIES = [
    ('EXPERIENCE_WITH_RANKINGS', 'experiences', EXPERIENCE_SELECT),
    ('getRankedList', 'experience_rankings', f'*,experience:experiences({EXPERIENCE_SELECT})'),
    ('getRankingPool', 'experience_rankings',
     '*,experience:experiences(id,title,locations,location,experience_date)'),
    ('getFeed trips', 'trips',
     '*,user:users!trips_user_id_fkey(id,name)'
     ',members:trip_members(status,user:users!trip_members_user_id_fkey(id,name))'
     ',experiences(id,status,location,locations)'),
    ('getSaves', 'saves', f'created_at,experience:experiences!saves_experience_id_fkey({EXPERIENCE_SELECT})'),
    ('getParticipants', 'experience_participants',
     '*,user:users!experience_participants_user_id_fkey(id,name,handle,avatar_url)'),
    ('getNotifications', 'notifications',
     '*,actor:users!notifications_actor_id_fkey(id,name),experience:experiences(*),trip:trips(*)'),
    ('getMyTrips', 'trips', '*,user:users!trips_user_id_fkey(id,name,handle,avatar_url)'),
    ('getTripMembers', 'trip_members', '*,user:users!trip_members_user_id_fkey(id,name)'),
]

# (function, POST body) — must all be denied to anon.
LOCKED_RPCS = [
    ('push_config', b'{}'),
    ('save_counts', b'{"exp_ids":[]}'),
    # The places proxy's meter. Reachable as anon would mean a caller could burn
    # quota (their own or someone else's) straight from the bundled anon key.
    ('places_rate_limit', b'{"p_user":"00000000-0000-0000-0000-000000000000","p_action":"details"}'),
    # User search. It is SECURITY DEFINER (it reads users past the column grants),
    # so anon reaching it would hand the bundled key a directory of every profile.
    ('search_users', b'{"q":"a"}'),
    # The shared limiter the three above sit on. It takes its caps as arguments,
    # so a reachable one would let a caller grant themselves any limit they like.
    ('rate_limit_hit',
     b'{"p_user":"00000000-0000-0000-0000-000000000000","p_bucket":"x",'
     b'"p_window_seconds":60,"p_max_calls":1}'),
    ('contacts_rate_limit', b'{"p_user":"00000000-0000-0000-0000-000000000000","p_hashes":1}'),
    # Contact matching (#92 item 8). match_contact_hashes answers "is this number
    # registered?"; the other three turn a guessed phone number into the stored
    # hash, or hand back the pepper itself.
    ('match_contact_hashes', b'{"p_user":"00000000-0000-0000-0000-000000000000","p_hashes":[]}'),
    ('phone_hash_for_phone', b'{"p_phone":"+15555550100"}'),
    ('phone_hash_peppered', b'{"p_sha256_hex":"00","p_pepper":"x"}'),
    ('contacts_pepper', b'{}'),
    # Maintenance (#92 item 9): a reachable prune is a delete-everyone's-
    # notifications button.
    ('prune_old_notifications', b'{"p_days":90}'),
    ('nightly_maintenance', b'{}'),
    ('push_allowed',
     b'{"p_actor":"00000000-0000-0000-0000-000000000000",'
     b'"p_recipient":"00000000-0000-0000-0000-000000000000"}'),
    # Account-deletion hand-off. It reassigns content to third parties by design, so
    # reachable as anon would let anyone rewrite authorship of other people's posts
    # and transfer their trips away.
    ('transfer_account_content', b'{"p_user":"00000000-0000-0000-0000-000000000000"}'),
]

# Tables with NO client path at all: RLS on with no policies AND the default
# anon/authenticated grants revoked, so anon must get a privilege error rather
# than an empty list. (Owner-scoped tables like device_tokens are not here —
# RLS filters those to [] with a 200, which this check can't distinguish.)
LOCKED_TABLES = ['api_usage', 'places_cache']

# Tables the app only ever reads with a session, and the projection to ask for.
# The projection is the whole point: `select=*` on users 42501s on `phone` alone,
# which is exactly why the directory leak (#92 item 1) read as closed after the
# column grants landed — every other column was still anon-readable. Ask for the
# columns that leaked.
SESSION_ONLY_READS = [
    ('users', 'id,name,handle'),
    ('follows', 'follower_id,following_id'),
    ('experiences', 'id,title'),
    ('trips', 'id,title'),
    ('experience_rankings', 'experience_id,rank_key'),
    # Who a person is hiding from, and who they reported. RLS scopes both to their
    # owner, but the anon SELECT grant is revoked too (20261205210000) so a future
    # permissive policy can't turn either into a disclosure the way users.phone was.
    ('blocks', 'blocker_id,blocked_id'),
    ('reports', 'id,reason'),
]

# Buckets whose `select` policy also authorizes the storage LIST api — anon
# walking these returned every user's folder, keyed by user id (#92 item 6).
LOCKED_BUCKETS = ['avatars', 'experience-photos']

# Catalog-level invariants. Each line is one of the four confirmed holes:
#   rls_disabled      — `create table as` leaves RLS off and Supabase grants anon
#                       select on new public tables, which is all item 2 was.
#   blanket_policies  — `using (true)` with no `to` clause includes anon (items 1, 5, 6).
#   *_reads_phone     — RLS cannot hide a column; only column grants can (item 1).
#                       phone_hash is checked the same way: it is HMAC(pepper, ...) of a
#                       ~10^10 keyspace, so it is a phone number to anyone who can read
#                       it AND has the pepper, and it is never needed client-side
#                       (item 8).
GRANTS_AND_POLICIES = """
select
  coalesce((select string_agg(c.relname, ', ' order by c.relname)
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r'
       and not c.relrowsecurity), '')                                     as rls_disabled,
  coalesce((select string_agg(format('%s.%s (%s)', tablename, policyname, cmd), '; '
                              order by tablename, policyname)
     from pg_policies
     where schemaname in ('public', 'storage')
       and (qual = 'true' or with_check = 'true')
       and roles::text[] && array['public']::text[]), '')                 as blanket_policies,
  has_column_privilege('anon', 'public.users', 'phone', 'select')              as anon_reads_phone,
  has_column_privilege('authenticated', 'public.users', 'phone', 'select')     as auth_reads_phone,
  has_column_privilege('anon', 'public.users', 'phone_hash', 'select')         as anon_reads_phone_hash,
  has_column_privilege('authenticated', 'public.users', 'phone_hash', 'select') as auth_reads_phone_hash
"""

# Service-role row counts, so an empty anon read can be told apart from an empty
# table. Without this the probes below pass vacuously on a fresh database.
ROW_COUNTS = 'select ' + ', '.join(
    [f'(select count(*) from {t}) as {t}' for t, _ in SESSION_ONLY_READS]
    + [f"(select count(*) from storage.objects where bucket_id = '{b}') as \"bucket:{b}\""
       for b in LOCKED_BUCKETS]
)

SNAPSHOT = os.path.join(REPO, 'supabase', 'schema.sql')
MIGRATIONS = os.path.join(REPO, 'supabase', 'migrations')

# `create [or replace] table|function|trigger [if not exists] [public.]name`, and the
# matching drops. Indexes and policies are deliberately left out: they are renamed and
# replaced often enough that tracking them by name here would cost more than it caught.
OBJECT_RE = re.compile(
    r'\b(create|drop)\s+(?:or\s+replace\s+)?(table|function|trigger)\s+'
    r'(?:if\s+(?:not\s+)?exists\s+)?(?:public\.)?"?([a-z0-9_]+)"?',
    re.IGNORECASE,
)

# Which table each trigger hangs off, so that dropping a table takes its triggers with
# it here the way it does in Postgres — otherwise every trigger on a since-dropped
# table reads as missing from the snapshot.
TRIGGER_TABLE_RE = re.compile(
    r'create\s+trigger\s+"?([a-z0-9_]+)"?[^;]*?\bon\s+(?:public\.)?"?([a-z0-9_]+)"?',
    re.IGNORECASE | re.DOTALL,
)

# The no-op revoke. Every function is created with EXECUTE granted to PUBLIC, and
# anon/authenticated inherit through it, so a revoke that doesn't name `public`
# changes nothing — the hole 20260814120000_lock_down_definer_functions exists to
# close. Migrations are forward-only history, so only the ones written AFTER that
# lockdown are held to this; the snapshot describes the present, so it always is.
REVOKE_RE = re.compile(r'revoke\s+(?:all|execute)[^;]*?on\s+function[^;]*?from\s+([^;]+);',
                       re.IGNORECASE | re.DOTALL)
LOCKDOWN_VERSION = '20260814120000'

COMMENT_RE = re.compile(r'--[^\n]*')


def uncommented(sql: str) -> str:
    """Blank out `--` comments, preserving length so byte offsets still line up.

    The checks below quote line numbers back at the reader, and a comment mentioning
    a dropped object must not count as describing it.
    """
    return COMMENT_RE.sub(lambda m: ' ' * len(m.group(0)), sql)


def check_snapshot():
    """supabase/schema.sql must describe every object the migrations leave behind.

    Local and offline. Drift here is invisible to every other check in this file —
    the snapshot is read by people and by anyone rebuilding a database, not by
    PostgREST — which is how it ended up two migrations behind (#92 item 11).
    """
    failures = []
    paths = sorted(glob.glob(os.path.join(MIGRATIONS, '*.sql')))
    sources = {path: uncommented(open(path).read()) for path in paths}
    on_table = {}   # trigger name -> the table it is defined on
    for sql in sources.values():
        on_table.update({t: tbl for t, tbl in TRIGGER_TABLE_RE.findall(sql)})

    live = {}   # object name -> kind, as of the last migration that mentions it
    dropped = {}
    for path in paths:
        for verb, kind, name in OBJECT_RE.findall(sources[path]):
            kind = kind.lower()
            if verb.lower() == 'create':
                live[name] = kind
                dropped.pop(name, None)
                continue
            live.pop(name, None)
            dropped[name] = (kind, os.path.basename(path))
            if kind == 'table':
                for trigger in [t for t, tbl in on_table.items() if tbl == name and t in live]:
                    live.pop(trigger)
                    dropped[trigger] = ('trigger', os.path.basename(path))

    snapshot = uncommented(open(SNAPSHOT).read())
    missing = sorted(n for n in live if n not in snapshot)
    stale = sorted(n for n in dropped if n in snapshot)

    for name in missing:
        print(f'  FAIL    {live[name]} {name} is in the migrations, not in schema.sql')
        failures.append(f'snapshot missing {name}')
    for name in stale:
        kind, where = dropped[name]
        print(f'  FAIL    {kind} {name} was dropped ({where}) but is still in schema.sql')
        failures.append(f'snapshot stale {name}')
    if not missing and not stale:
        print(f'  ok      schema.sql covers all {len(live)} objects the migrations create')

    # The no-op revoke pattern, in the snapshot and in any migration newer than the
    # lockdown that corrected it.
    noops = 0
    for path in [SNAPSHOT] + [p for p in paths
                              if os.path.basename(p).split('_')[0] > LOCKDOWN_VERSION]:
        text = open(path).read()
        for m in REVOKE_RE.finditer(uncommented(text)):
            if 'public' in m.group(1).lower():
                continue
            noops += 1
            line = text[:m.start()].count('\n') + 1
            print(f'  FAIL    {os.path.basename(path)}:{line} revokes EXECUTE without naming '
                  f'public — a no-op while the default PUBLIC grant stands')
            failures.append(f'no-op revoke in {os.path.basename(path)}')
    if not noops:
        print('  ok      no revoke-without-public left anywhere it would be a no-op')
    return failures


def main():
    if len(sys.argv) < 2:
        die('usage: verify-schema.py <dev|prod|project-ref>')
    ref = resolve_ref(sys.argv[1])
    failures = []

    print('== snapshot (supabase/schema.sql vs the migrations) ==')
    failures += check_snapshot()

    print(f'\n== structural ({label_for(ref)}) ==')
    rows = run_sql(ref, STRUCTURAL)
    if isinstance(rows, dict):
        die(f'query failed: {rows.get("message")}')
    stats = rows[0]
    for k, v in stats.items():
        flag = ''
        if k in MUST_BE_ZERO and v != 0:
            flag = '   <-- MUST BE 0'
            failures.append(f'{k} = {v}')
        if k == 'created_by_present' and v != 1:
            flag = '   <-- migration did not apply'
            failures.append('created_by missing')
        print(f'  {k:<24} {v}{flag}')

    print('\n== grants and policies ==')
    rows = run_sql(ref, GRANTS_AND_POLICIES)
    if isinstance(rows, dict):
        die(f'query failed: {rows.get("message")}')
    cat = rows[0]
    if cat['rls_disabled']:
        print(f'  FAIL    RLS disabled on: {cat["rls_disabled"]}')
        failures.append('RLS disabled on ' + cat['rls_disabled'])
    else:
        print('  ok      every public table has RLS enabled')
    if cat['blanket_policies']:
        print(f'  FAIL    policy is true for an unnamed role (so anon too): '
              f'{cat["blanket_policies"]}')
        failures.append('blanket policy: ' + cat['blanket_policies'])
    else:
        print('  ok      no policy grants everything to an unnamed role')
    for role, column in [(r, c) for c in ('phone', 'phone_hash')
                         for r in ('anon', 'authenticated')]:
        key_name = f'{"anon" if role == "anon" else "auth"}_reads_{column}'
        if cat[key_name]:
            print(f'  FAIL    {role} can select users.{column}')
            failures.append(f'{role} reads {column}')
        else:
            print(f'  ok      {role} cannot select users.{column}')

    url, key = anon_key(ref)
    svc = service_key(ref)
    if not key:
        print('\n(no eas.json profile targets this ref — skipping HTTP checks)')
    else:
        # Shapes are checked with the service_role key, not anon: `users` is closed to
        # anon now, so an embed that reaches it fails on privileges before PostgREST
        # gets as far as reporting an ambiguous relationship. The role is irrelevant to
        # what this check is for — PGRST201/42703 are schema-level, not row-level — and
        # authorization is covered by the anon probes below.
        print('\n== postgrest query shapes ==')
        if not svc:
            print('  ?       no service_role key available — skipped')
        for name, table, select in (QUERIES if svc else []):
            qs = urllib.parse.urlencode({'select': select, 'limit': '1'})
            req = urllib.request.Request(
                f'{url}/rest/v1/{table}?{qs}',
                headers={'apikey': svc, 'Authorization': f'Bearer {svc}'},
            )
            try:
                urllib.request.urlopen(req, timeout=30).read()
                print(f'  ok      {name}')
            except urllib.error.HTTPError as e:
                body = json.loads(e.read().decode() or '{}')
                print(f'  FAIL    {name} -> {body.get("code")}: {body.get("message")}')
                failures.append(f'query {name}')

        print('\n== security: definer functions closed to anon ==')
        for fn, payload in LOCKED_RPCS:
            req = urllib.request.Request(
                f'{url}/rest/v1/rpc/{fn}', data=payload, method='POST',
                headers={'apikey': key, 'Authorization': f'Bearer {key}',
                         'Content-Type': 'application/json'},
            )
            try:
                body = urllib.request.urlopen(req, timeout=30).read().decode()
                print(f'  FAIL    {fn} REACHABLE AS ANON: {body[:100]}')
                failures.append(f'{fn} exposed')
            except urllib.error.HTTPError as e:
                if e.code in (401, 403):
                    print(f'  ok      {fn} denied ({e.code})')
                else:
                    print(f'  ?       {fn} HTTP {e.code}')

        print('\n== security: service-role-only tables closed to anon ==')
        for table in LOCKED_TABLES:
            req = urllib.request.Request(
                f'{url}/rest/v1/{table}?select=*&limit=1',
                headers={'apikey': key, 'Authorization': f'Bearer {key}'},
            )
            try:
                body = urllib.request.urlopen(req, timeout=30).read().decode()
                print(f'  FAIL    {table} READABLE AS ANON: {body[:100]}')
                failures.append(f'{table} exposed')
            except urllib.error.HTTPError as e:
                if e.code in (401, 403, 404):
                    print(f'  ok      {table} denied ({e.code})')
                else:
                    print(f'  ?       {table} HTTP {e.code}')

        print('\n== security: nothing readable without a session ==')
        counts = run_sql(ref, ROW_COUNTS)
        counts = {} if isinstance(counts, dict) else counts[0]
        for table, select in SESSION_ONLY_READS:
            total = counts.get(table)
            req = urllib.request.Request(
                f'{url}/rest/v1/{table}?select={select}&limit=1',
                headers={'apikey': key, 'Authorization': f'Bearer {key}'},
            )
            try:
                body = json.loads(urllib.request.urlopen(req, timeout=30).read().decode())
            except urllib.error.HTTPError as e:
                code = e.code
                if code in (401, 403):
                    print(f'  ok      {table} denied to anon ({code})')
                else:
                    print(f'  ?       {table} HTTP {code}')
                continue
            if body:
                print(f'  FAIL    {table} READABLE AS ANON ({select}): {str(body)[:100]}')
                failures.append(f'{table} readable by anon')
            elif total:
                print(f'  ok      {table} filtered to 0 rows for anon (of {total})')
            else:
                print(f'  ?       {table} is empty for everyone — proves nothing')

        for bucket in LOCKED_BUCKETS:
            total = counts.get(f'bucket:{bucket}')
            req = urllib.request.Request(
                f'{url}/storage/v1/object/list/{bucket}', method='POST',
                data=json.dumps({'prefix': '', 'limit': 2}).encode(),
                headers={'apikey': key, 'Authorization': f'Bearer {key}',
                         'Content-Type': 'application/json'},
            )
            try:
                body = json.loads(urllib.request.urlopen(req, timeout=30).read().decode())
            except urllib.error.HTTPError as e:
                print(f'  ok      storage list {bucket} denied to anon ({e.code})')
                continue
            if body:
                print(f'  FAIL    storage list {bucket} WALKABLE AS ANON: {str(body)[:100]}')
                failures.append(f'{bucket} listable by anon')
            elif total:
                print(f'  ok      storage list {bucket} empty for anon (of {total} objects)')
            else:
                print(f'  ?       bucket {bucket} is empty — proves nothing')

    print()
    if failures:
        print(f'FAILED ({len(failures)}): ' + '; '.join(failures))
        sys.exit(1)
    print('all checks passed')


if __name__ == '__main__':
    main()
