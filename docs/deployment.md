# Deployment: promoting database changes to production

How schema changes get from the dev database to the production one, and what has to
happen alongside them (Edge Functions, secrets, app builds).

Written 2026-08-13. The "current state" numbers below are a snapshot — re-check them
with the queries in [Verifying a promotion](#verifying-a-promotion) rather than trusting
this file.

## Environments

| | Project | Ref | Used by |
|---|---|---|---|
| **Dev** | `Zoi` | `ckfpzzddogzdbjtxmahq` | `.env`, and the `development` + `preview` EAS profiles |
| **Prod** | `zoi-prod` | `bpwkbfffbplxyzxpkwva` | the `production` EAS profile |

Both live in the same org (`bwlexuautjzmwanwfohv`). The anon keys for each are in
`eas.json`; the management token is in `.claude/settings.local.json` (gitignored).

**`eas.json`'s `production` profile already points at `zoi-prod`**, so a production build
talks to prod whether or not prod's schema is ready for it. Check the schema before
building, not after.

**Signing in to dev** needs no real phone or SMS: the dev project maps a handful of
`+1 415 555 01xx` numbers to fixed OTP codes. The numbers, the codes and what each test
account is useful for are in [dev-accounts.md](dev-accounts.md) — dev only, never prod.

## Status: prod migrated 2026-08-13 ✅

> **Update 2026-12-05:** prod is current through
> **`20261205210000_lock_blocks_reports_grants`** — the App Store safety gates
> (#102: `20261204010000_account_deletion` + `20261205200000_blocks_and_reports`) plus a
> follow-up found by probing afterwards. Backup first: `prod-backup-20261204.json`
> (117 rows). `verify-schema.py` passes on **both** projects, and the ledgers match.
>
> **`db push` needed `--include-all`.** `20261204010000` sorts *before* prod's then-latest
> applied migration (`20261205100000`), because it was written on a branch while the #92
> security work was landing — the ordering hazard this file keeps warning about, which
> bites exactly when a branch lives longer than a day. Safe here only because that
> migration creates one function and depends on nothing applied after it; that was checked
> before reaching for the flag, not assumed.
>
> **The Edge Function is the half that matters.** `transfer_account_content()` reassigns
> content so a deletion can't take other people's posts with it, but the auth check and
> the storage cleanup live in `delete-account`, which doesn't ride along with a migration.
> Deployed separately, and verified reachable: anon → 401, an invalid token → 401, and no
> longer 404.
>
> **Probing afterwards found a gap in the new work itself.** `blocks` and `reports`
> returned `200 []` to anon where every other hardened table returns 401: RLS scoped them
> correctly, but they kept the default anon SELECT grant, leaving the policy as the only
> barrier. That is the shape of #92 item 1 — `users` had RLS too. Closed by
> `20261205210000`, on both projects, and both tables are now in the verifier's
> session-only read list so the next table shipped that way fails a check instead of
> waiting to be noticed.
>
> Also fixed in the same sitting: `eas.json` had been left invalid. `ascAppId` and
> `appleTeamId` were put directly on `submit.production`, and since eas-cli validates the
> whole file before running anything, that broke `eas build` as well as `eas submit`.
> Submit profiles are per-platform; the keys belong under `ios`.

> **Update 2026-12-04:** prod is now current through
> **`20261205100000_scope_user_directory_to_authenticated`** — the whole #92 security
> promotion (all seven migrations the "Pending promotion" section used to list) went over
> in one `supabase db push`, in filename order, with no ledger repair needed: prod's ledger
> was clean and its pending set matched the doc exactly. Backup first:
> `prod-backup-20261204.json` (117 rows). `verify-schema.py prod` passes every check,
> including the three that could not pass before (`anon cannot select users.phone_hash`,
> `users`/`follows` denied to anon). Row counts were identical before and after
> (9 users / 16 follows / 28 experiences / 26 rankings / 3 trips / 2 saves).
>
> Also done in the same sitting, because none of it rides along with a migration:
> `contacts_hash_pepper` created in prod's Vault (generated with `gen_random_bytes(32)`
> server-side, so it never passed through a shell; confirmed to produce different hashes
> from dev's for the same input) and `backfill_phone_hashes()` → **3 rows**, which is all
> three users that have a phone. `places` (v9) and `match-contacts` (v6) redeployed, the
> migration before the function as this doc requires. pg_cron enabled and
> `nightly-maintenance` scheduled at `23 4 * * *`.
>
> Two things worth knowing next time. **Prod's first `nightly_maintenance()` run will
> delete all 19 notifications** — every one predates the 90-day window (2026-08-11 to
> 08-13, the cutover's test data). That is the documented intent and they are in the
> backup, but it is a real delete. And **dev's ledger carries two versions with no file on
> `main`** — `20261204010000_account_deletion` and `20261205200000_blocks_and_reports`,
> from unmerged branches. They were deliberately *not* promoted; the only dev/prod schema
> gap is now exactly their objects (`blocks`, `reports`, `blocked_profiles`, `is_blocked`,
> `on_block_created`, `transfer_account_content`) plus the `delete-account` function.
> Nothing on `main` is missing from prod.

> **Update 2026-12-04 (earlier the same day):** the two promotions that preceded the one
> above — prod went from `20260815000000` to `20261204000000` in two pushes.
> `verify-schema.py prod` passed after each, and `push_config()` still returned both
> columns non-null. Kept because the first one is the reason this file now says
> "applied means applied to both projects".
>
> **1. `20261203000000_lock_down_public_reads`** (#92 items 1, 2, 5, 6). Backups first:
> `prod-backup-20261204-pre-lockdown.json` (117 rows) plus a separate dump of
> `experiences_backup_20260813` (27 rows) — that table is what the migration drops and
> `backup-supabase.py` doesn't cover it. Re-probed on prod with the bundled anon key after
> the push: `users?select=phone` → 42501, `follows` → `[]`, the backup table → PGRST205,
> and an anon storage `list` on both buckets → `[]`, while the public object path still
> serves images (200 `image/jpeg`) — the only storage path the app uses. Note the first
> storage probe returned `400 headers must have required property 'authorization'`, which
> is a malformed request and proves nothing; the real check needs a bearer token.
>
> **This one mattered because the fix had been sitting on dev only.** PR #93 wrote the
> migration and applied it to dev; prod's ledger never got it, so prod went on serving
> real phone numbers, the whole follow graph and the pre-refactor backup table to anyone
> holding the anon key committed in `eas.json` — a public repo. **The lesson is the one
> this file keeps relearning: "applied" means applied to both projects, and a fix verified
> on dev is not a fix.** That is now three promotions in a row where drift was the actual
> bug; the CI job in Part 3 is the fix for the pattern, not more diligence.
>
> It was also knowingly breaking for installed builds: revoking `select` on `users.phone`
> means any build predating #93 — which still does `select('*')` on `users` — gets 42501
> on its profile reads. Accepted deliberately (9 pre-launch test accounts, and the leak
> was live), with the next production build as the fix.
>
> **2. `20261204000000_places_rate_limit_and_cache`** (#92 item 3), plus the `places`
> function redeployed — and the function is the half that carries the `auth.getUser()`
> check, so **the migration alone fixes nothing**. Prod already had
> `GOOGLE_PLACES_API_KEY`, and the function's other three env vars are auto-injected, so
> no new secrets. Verified by re-running the exploit from the issue: anon key only, no
> account → **401** on both `autocomplete` and `details` (previously 200 with results),
> and no Google call is billed because the rejection precedes it. Then the other
> direction, which is the half that proves prod isn't simply broken: signed in as the
> reviewer test number (`+14155550123` / `123456`) → `autocomplete` **200** with
> suggestions. `places_usage` then held `autocomplete:1m = 1`, confirming the function
> really is calling `places_rate_limit()` rather than the two merely coexisting.
>
> Worth repeating because the comment in the old function said otherwise: **`verify_jwt`
> is not an authorization check.** It proves the token is signed, and the anon key is a
> validly signed token that ships in the app bundle.

> **Update 2026-09-25:** prod is now current through **`20260815000000_stop_kinds_and_city_keys`**
> (#72 stop kinds + city grouping) and `places` was redeployed again — it had drifted back
> to two versions behind, exactly as this doc predicted would keep happening without a CI
> deploy step. Backup taken first: `prod-backup-20260925.json` (118 rows). `verify-schema.py
> prod` passed; `push_config()` returns both columns non-null. `match-contacts` and `link`
> were left alone — same version as dev, and `link`'s domain config is prod-specific.
>
> That promotion also surfaced the **timestamp-collision hazard** now documented in
> CLAUDE.md: the migration originally carried `20260812000000`, which prod's ledger already
> recorded from `collaborative_trips`. `db push` would have reported success and applied
> **nothing**. It was renamed to `20260815000000` during the rebase.

`zoi-prod` was current through `20260814120000` as of the 2026-08-13 cutover, with the
migration ledger adopted, so future promotions are `supabase db push` and nothing else.
What that cutover produced:

- 27 experiences → 27 shared posts + **24 rankings** (the 3 planned stops correctly get
  none). No groups existed on prod, so nothing collapsed. Zero orphans.
- All four Edge Functions redeployed (`places` was two versions behind).
- Push secrets set — a **different** `PUSH_SECRET` from dev, so a leak in one doesn't
  reach the other.
- `push_config` and `save_counts` confirmed closed to anon.
- Pre-migration snapshot: `prod-backup-20260813.sql.json` (gitignored, local only) plus
  the `experiences_backup_20260813` table in the database.

**Two gotchas worth remembering for next time**, both hit during this run:
- `supabase db dump` shells out to **Docker**, which isn't installed here, and the project
  has no managed backups (free plan, PITR off). Use `scripts/backup-supabase.py` instead —
  a Management API export of every user-data table to JSON.
- `supabase link` needs `supabase login` first; the access token in
  `.claude/settings.local.json` alone gives `LegacyPlatformAuthRequiredError`.

### Tooling

| | |
|---|---|
| `scripts/backup-supabase.py <dev\|prod>` | Pre-migration snapshot (the Docker-free backup) |
| `scripts/verify-schema.py <dev\|prod>` | Post-migration checks: structure, PostgREST shapes, anon lockdown. Non-zero exit on failure |
| `.claude/skills/promote-db/` | The procedure as a skill, so a session with no context can run a promotion safely |

### Historical: how prod fell behind

Before the cutover, `zoi-prod` sat at `20260802000000_notifications_and_save_counts` with
9 users, 26 experiences, 3 trips, 16 follows and 3 saves — five migrations behind, while
`eas.json`'s production profile already pointed at it. A production build made in that
window would have been broken on arrival. Its `places` function was two versions behind
dev for the same reason.

## Why it drifted

`supabase/README.md` describes applying migrations by hand through the Management API
(`POST /v1/projects/<ref>/database/query`). That writes the schema but **records
nothing** — there's no `supabase_migrations.schema_migrations` ledger on either project.
With one database that's survivable; with two it means nothing knows what's been applied
where, and the only way to find out is inspecting `information_schema`.

Everything below depends on fixing that first. Once the ledger exists, **stop applying
migrations through the Management API** — a hand-applied migration leaves the ledger
stale, and the next `db push` will try to apply it again.

## Part 1 — The migration ledger (done on both) ✅

Prod's ledger was backfilled on 2026-08-13; **dev's on 2026-09-25**, once
`feat/trip-stop-kinds` had merged and dev's schema finally matched a migration history
`main` could rebuild. Both now report all 15 migrations applied, 0 pending, so `db push`
is safe against either.

How dev's was done, for reference if a third project ever appears:

```sh
export SUPABASE_ACCESS_TOKEN="$(python3 -c "import json;print(json.load(open('.claude/settings.local.json'))['mcpServers']['supabase']['args'][3])")"
supabase link --project-ref ckfpzzddogzdbjtxmahq
cat supabase/.temp/project-ref          # confirm before repairing
# one timestamp per call — zsh doesn't word-split unquoted expansions, so passing them
# all at once sends a single argument and fails with LegacyMigrationInvalidVersionError
for ts in $(ls supabase/migrations/ | sed 's/_.*//'); do
  supabase migration repair --status applied "$ts"
done
supabase migration list --linked         # expect: all applied, 0 pending
```

Exporting the token is what avoids `supabase login` and the keychain/DB-password dialogs.

**Verify the schema before marking anything applied.** Dev used to carry
`kind`/`details`/`city_key` from the then-unmerged `feat/trip-stop-kinds` branch, which
would have encoded a state `main` couldn't rebuild. The check was to confirm each
migration's effects were actually present — `trip_members` and `device_tokens` exist,
`experience_rankings` exists with `created_by`, the flat `sentiment`/`rank_key`/
`quick_take`/`photos` columns and the old `user_id` are gone, `experience_tags` is gone
(created by `20260812120000`, dropped by `20260813000000`) — and only then repair.

## Part 2 — Promoting (the routine, now that the ledger exists)

1. **Back up.** `supabase db dump` needs **Docker**, which isn't installed, and there are
   no managed backups on the free plan. Use a Management API export instead: `select *`
   per table (`auth.users`, `users`, `follows`, `trips`, `experiences`,
   `experience_rankings`, `experience_participants`, `saves`, `notifications`,
   `trip_members`, `device_tokens`) dumped to JSON. Keep it out of git — `.gitignore`
   matches `prod-backup*` and `*-backup-2*`.
2. **Apply.** `supabase db push`. It applies pending migrations in filename order, which
   is why timestamps must sort correctly — `20260813` reads `experience_tags` and
   `experiences.group_id` before dropping them, so it depends on the two before it.
3. **Verify** (see below) — structural checks *and* the PostgREST query shapes.
4. **Deploy Edge Functions.** They don't ride along with migrations:
   ```sh
   supabase functions deploy push places match-contacts link --project-ref <ref>
   ```
5. **Set any new secrets** (see the table below). Push fails closed, so a missing one is
   silent.
6. **Then** build the app.

## Part 3 — Ongoing CI/CD

`.github/workflows/db.yml` (repo is `rmodali365/Zoi` — the `Atlas` remote URL redirects):

```yaml
name: Database

on:
  pull_request:
    paths: ['supabase/migrations/**']
  push:
    branches: [main]
    paths: ['supabase/migrations/**']

jobs:
  # Every PR: replay ALL migrations from an empty database.
  verify:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: supabase/setup-cli@v1
        with: { version: latest }
      - run: supabase db start      # local Postgres, migrations applied in order
      - run: supabase db lint --level warning

  # Merge to main: apply pending migrations to prod.
  deploy:
    if: github.ref == 'refs/heads/main'
    needs: verify
    runs-on: ubuntu-latest
    env:
      SUPABASE_ACCESS_TOKEN: ${{ secrets.SUPABASE_ACCESS_TOKEN }}
      SUPABASE_DB_PASSWORD: ${{ secrets.PROD_DB_PASSWORD }}
    steps:
      - uses: actions/checkout@v4
      - uses: supabase/setup-cli@v1
      - run: supabase link --project-ref ${{ secrets.PROD_PROJECT_ID }}
      - run: supabase db push
```

Repo secrets needed: `SUPABASE_ACCESS_TOKEN`, `PROD_DB_PASSWORD`, `PROD_PROJECT_ID`.

**The `verify` job is the more valuable half.** There's no Docker on the dev machine, so
`supabase start` / `db reset` can't run locally — meaning the baseline plus twelve
migrations have never actually been replayed against an empty database. They've only ever
been applied incrementally to one long-lived dev DB. CI runners have Docker, so this
proves on every PR that the migration history can still rebuild the schema from zero.

Worth adding to the same workflow later: `supabase functions deploy` on merge, so Edge
Functions stop drifting the way `places` did.

### If schema ever changes in the dashboard

`supabase db diff -f <name>` generates a migration from the difference between the live
schema and the migration history, so Studio edits become tracked files instead of
invisible drift.

## Part 4 — Supabase Branching (the managed alternative)

Supabase can do this as a product feature: connect the GitHub repo, and it watches
`supabase/migrations/`. Opening a PR spins up an ephemeral *preview branch* database,
runs every migration against it, and reports on the PR; merging to the production branch
applies pending migrations to prod. It also gives each PR its own database instead of
sharing one dev DB.

Requires **Pro plan or above** and bills per branch-hour. Same ledger prerequisite as
everything else. For a solo project the GitHub Action above covers most of the value —
branching earns its keep when several changes are in flight at once.

## Part 5 — What CI does not solve

Automation answers *"did prod get the change"*. It doesn't answer *"is the change safe"*.
A migration that drops a column is applied just as cheerfully by CI as by hand — and it
breaks every app build already installed the moment it lands.

**`20260813_shared_experiences` is a textbook breaking change**: it drops
`experiences.sentiment / rank_key / quick_take / photos` and renames `user_id`. Any build
compiled before it will error on nearly every screen. That's acceptable now, pre-launch,
with 9 known users. It would not be acceptable afterwards.

Once there are real users, use **expand/contract**:

1. *Expand* — add the new shape, keep the old one, write to both.
2. Ship the app version that reads the new shape; wait for adoption (or force-update).
3. *Contract* — a later migration drops the old shape.

## Verifying a promotion

Point these at the target project ref. Payload built with Python because raw newlines in
the JSON string fail silently (returns `[]` with nothing applied), and curl rather than
`urllib` because Cloudflare 403s urllib on the Management API.

```sh
python3 -c "import json,sys; open('/tmp/q.json','w').write(json.dumps({'query': sys.argv[1]}))" "<SQL>"
curl -s -X POST "https://api.supabase.com/v1/projects/<REF>/database/query" \
  -H "Authorization: Bearer <TOKEN>" -H "Content-Type: application/json" --data @/tmp/q.json
```

Structural check — every ranked post must have at least one ranking, and no ranking may
be orphaned:

```sql
select
  (select count(*) from experiences) as experiences,
  (select count(*) from experience_rankings) as rankings,
  (select count(*) from experience_participants) as participants,
  (select count(*) from experience_rankings r
     left join experiences e on e.id = r.experience_id where e.id is null) as orphan_rankings,
  (select count(*) from experiences x where x.status = 'ranked'
     and not exists (select 1 from experience_rankings r where r.experience_id = x.id))
     as ranked_without_ranking,
  (select count(*) from saves s
     left join experiences e on e.id = s.experience_id where e.id is null) as orphan_saves;
```

`orphan_rankings`, `ranked_without_ranking` and `orphan_saves` must all be 0.

Then check the app's real queries resolve — PostgREST embed ambiguity (PGRST201) only
shows up at runtime, and after this refactor **every path from a table to `users` is
ambiguous** and must name its FK. The dev-side script that exercises all eleven query
shapes is worth keeping around; point it at the prod URL + anon key.

## Per-environment secrets (not carried by migrations)

Migrations move schema, not credentials. These have to be set once per project, and a
promotion that forgets them fails silently rather than loudly:

| Secret | Where | Notes |
|---|---|---|
| `GOOGLE_PLACES_API_KEY` | function secret | `places` |
| `PUSH_SECRET` | function secret | `push`; must match the Vault value below |
| `push_endpoint` | Vault | `https://<ref>.supabase.co/functions/v1/push` — differs per env |
| `push_secret` | Vault | same random string as `PUSH_SECRET` |
| `contacts_hash_pepper` | Vault | `match-contacts`; see below — must differ per env |

Push is designed to fail closed: `push_config()` returns nulls until both Vault secrets
exist and the trigger no-ops, so an unconfigured environment has push disabled rather
than erroring on every notification. Convenient, but it means **a missing secret looks
exactly like "nobody has notifications on"** — check `push_config()` after promoting.

### The contacts hash pepper

`users.phone_hash` is `HMAC(pepper, sha256(normalized phone))` — the indexed column
contact matching probes (#92 item 8, migration `20261205000000`). The pepper is a
credential, so migrations can't carry it. Per project, **after** pushing that migration:

```sql
select vault.create_secret('<32+ random bytes>', 'contacts_hash_pepper');
select public.backfill_phone_hashes();   -- returns the number of rows hashed
```

The migration backfills by itself if the secret already exists, and raises a warning if
it doesn't — so the order above is the safe one either way. Unlike push, this does **not**
fail silently: `match_contact_hashes` raises when the pepper is missing, which surfaces as
a 500 from the Edge Function. That's deliberate; the alternative is telling every user
that none of their friends are on Zoi.

Rotating it invalidates every stored hash, so rotate and backfill in the same sitting:

```sql
select vault.update_secret(
  (select id from vault.secrets where name = 'contacts_hash_pepper'), '<new>');
select public.backfill_phone_hashes();
```

Deploy order matters when promoting: the **migration first, then the function**. The new
`match-contacts` calls `contacts_rate_limit` and `match_contact_hashes`, so a function
deployed ahead of its migration 500s on every contact scan.

### Nightly maintenance

`20261205001000` adds `public.nightly_maintenance()` (90-day notification retention, plus
sweeping stale rate-limit windows and expired place-details cache rows) and schedules it
with pg_cron at 04:23 UTC. Enabling the extension is guarded — if it fails, the migration
warns and the function is still there to be called by hand or from any scheduler. Check
which happened:

```sql
select jobname, schedule, command from cron.job;
```

Note that the first run **deletes notifications older than 90 days**, which on a database
with history is not a no-op. That is the intent, but take the backup first (you should
anyway).

### Rotating the push secret

`PUSH_SECRET` (function secret) and the `push_secret` Vault entry must match. To rotate:

```sh
supabase secrets set PUSH_SECRET=<new> --project-ref <ref>
```
```sql
select vault.update_secret((select id from vault.secrets where name = 'push_secret'), '<new>');
```

Order doesn't matter much — a mismatch only means pushes 401 until both sides are updated,
which is a pause rather than an outage.

## Known: prod has a minor definer-function exposure

`save_counts()` on `zoi-prod` is executable by PUBLIC, so anyone with the anon key can read
aggregate save counts for experience ids they already know. No secret and no "who saved" —
low severity, but real. It's fixed by `20260814120000_lock_down_definer_functions`, which
sorts after the push migration and so lands in the same promotion. Nothing to do
separately; just don't leave the promotion half-done.

## Pending promotion to prod

**Nothing pending.** Prod is current with every migration on `main` as of 2026-12-04 — see
the status note at the top of this file for what that promotion involved. `supabase
migration list --linked` against prod reports 24 applied, 0 pending.

Two deliberate exclusions, so a future session doesn't "fix" them by pushing:

- `20261204010000_account_deletion` and `20261205200000_blocks_and_reports` are in **dev's
  ledger only** and have **no file on `main`**. They belong to unmerged branches. They
  promote when those branches merge, not before.
- The remaining #92 work is not in this repo at all: the **GCP console** restriction on the
  Google Places key (API restrictions, daily quota, billing budget alert) is the
  complementary half of item 3 and has to be done in the Cloud console, and the React
  Navigation v6 → v7 major is a separate app-side follow-up.

## Also needed before real users (#70)

- **SMS**: prod still uses Supabase test OTPs. Outside users need Twilio — and before
  that switch is flipped, two **dashboard** settings (Authentication → Rate Limits /
  Attack Protection) have to be turned on, because neither is in this repo and both are
  what actually stops a paid-SMS flood:
  - **CAPTCHA** (hCaptcha or Turnstile). Currently `security_captcha_enabled = false` on
    both projects. Without it, `signInWithOtp` is an open endpoint that spends money per
    call; the 45-second resend cooldown in `PhoneAuthScreen` is a UX guard that no script
    will ever load (#92 item 9).
  - **SMS rate limits**: `rate_limit_sms_sent` (30/hour) and `sms_max_frequency` (5s)
    are at their defaults. They cap the bill per hour; CAPTCHA is what stops the attempts.
  Read the current values with
  `GET /v1/projects/<ref>/config/auth` on the Management API.
- **Universal links**: served by the `zoisocial.com` Cloudflare Worker (`cloudflare/`),
  which is domain-level and so environment-independent — nothing per-project to
  promote. The same Worker serves `/privacy` and `/support`, the two URLs App Store
  Connect requires as listing fields. The `link` Edge Function it replaced was deleted
  from both projects (#92 item 13).
- **Storage**: both buckets (`experience-photos`, `avatars`) exist on prod with per-user
  folder RLS — verified, nothing to do.
- ~~Drop `experiences_backup_20260813` from both databases once the refactor has
  shipped.~~ Done in `20261203000000_lock_down_public_reads` — it had RLS off and was
  world-readable to anon (issue #92 item 2). The JSON snapshot
  (`prod-backup-20260813.sql.json`) remains the rollback net for that cutover. Promoted
  to prod 2026-12-04; the 27 dropped rows were snapshotted first to
  `prod-backup-20261204-experiences_backup_20260813.json` (gitignored, local only).
