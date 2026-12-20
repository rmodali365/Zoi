# Zoi

Social experience-ranking iOS app. Tagline: **"Rank what you do. Share your taste."**
Think Beli, but for non-food experiences — hikes, dinners, bars, museums, day trips,
getaways. Two purposes, equally core:

1. **The ranking IS the content.** No star ratings — logging an experience places it in
   your single overall ranked list via head-to-head comparisons.
2. **Trips are shareable inspiration.** Your trips double as itineraries; when a friend
   is going to the same place, they browse your trip and copy stops into their own plan
   (or save individual experiences to their Wishlist). Plan → do → rank is one loop.

Solo project, built to move fast.

**Local files live in `~/Desktop/Atlas`.** "Atlas" is a placeholder working name — the
GitHub repo is `rmodali365/Zoi` and the `Atlas` remote URL redirects to it. The folder will
be renamed once the real app name is settled, so don't hardcode that absolute path
anywhere; use paths relative to the repo root. If you're looking for the checkout and
searching for "zoi", you won't find it.

## Stack

- **Frontend:** React Native + Expo (SDK 58, RN 0.88), TypeScript (strict), iOS-first.
  The SDK tracks whatever Expo Go ships, since Expo Go only carries the current SDK and
  can't be downgraded — so dev on a physical phone forces the upgrade. Bump with
  `npx expo install expo@^<n>` then `npx expo install --fix`, and check `npx expo-doctor`.
- **Backend:** Supabase — auth (phone OTP), Postgres (RLS), storage, Edge Functions
- **Navigation:** React Navigation (native-stack + bottom-tabs); deep links via
  expo-linking (`zoi://user/<id>` → UserProfile in the Feed stack, see `navigation/index.tsx`)
- **Server state:** React Query (`@tanstack/react-query`) with centralized keys (`qk`)
- **Maps:** react-native-maps — map view toggle on Experiences tab + trip itinerary map
- **Location:** Google Places API (New), proxied through a Supabase Edge Function so the
  key stays server-side. Client calls `src/lib/places.ts`; never the Google API directly.
- **Images:** expo-image-picker → uploaded to Supabase Storage via `src/lib/storage.ts`,
  which **re-encodes before upload** (expo-image-manipulator) — that is what strips EXIF
  (#108) and what bakes the orientation tag into the pixels. Buckets: `experience-photos`
  (at log-save) and `avatars` (profile pic). Both public, per-user folder RLS (`<uid>/...`).
  Rendering goes through `PhotoStrip` / `PhotoViewer`, never a fixed-height `<Image>` — see
  *Photos* below.
- **Contacts:** expo-contacts + expo-crypto — phone numbers are SHA-256 hashed on device
  and matched by the `match-contacts` Edge Function (raw numbers never leave the phone).
  The server side is metered and peppered — see *Edge Functions* — because a phone number
  is a ~10^10 keyspace, so a bare SHA-256 of one is not a secret.

## Running

**Node 20+ is required** (SDK 58 / RN 0.88). `/usr/local/bin/node` on this machine is
v16, so a bare `npm install` fails with nothing but `tsc: command not found` afterwards —
select a modern one first: `nvm use 22`.

```sh
npx expo start          # dev server
npx expo start --clear  # when Metro serves stale modules (common after deletes/renames)
npm run ios             # iOS simulator
```

Many "syntax errors" seen in the editor are a stale TS server (restart: Cmd+Shift+P →
"TypeScript: Restart TS Server") or a stale Metro cache (`--clear`). Both gates must be
clean before considering work done:

```sh
npm run typecheck    # tsc --noEmit
npm run lint         # eslint — enforces design tokens (react-native/no-color-literals)
```

## File structure

```
App.tsx                     # root: QueryClientProvider + StatusBar + RootNavigator
index.js                    # registerRootComponent(App)
src/
  lib/                      # data layer — screens NEVER touch supabase directly
    supabase.ts             # Supabase client (SecureStore session persistence)
    auth.ts                 # getMyUserId, sendOtp, verifyOtp, signOut, deleteAccount
    me.ts                   # current user's experiences/trips/profile (shared qk cache)
    users.ts                # profile CRUD, handle validation, avatar update
    experiences.ts          # the SHARED half: getExperience, createExperience,
                            #   saveRankedExperience (post + your ranking + invites),
                            #   updateExperienceContent, rerankExperience, deleteExperience
    experienceDisplay.ts    # display helpers: title/locality/sentiment label, multi-location tolerant
    trips.ts                # trip CRUD + itinerary: city grouping (by city_key), trip_position
                            #   ordering, addStopFromPlace (any planned stop, incl. Wishlist), setStopCity
    cities.ts               # city resolution: cityKey (slug|region|country), haversineKm,
                            #   sectionCentroid, resolveTripCity (snap a stop to a trip's sections)
    stops.ts                # stop `kind` helpers: label/icon/isRankable, kindFromPlaceTypes, stopSubtitle
    follows.ts              # search users, follow/unfollow, counts, lists, getSuggestedUsers
    feed.ts                 # getFeed() — followed users' ranked experiences + author rank position
    rankings.ts             # the PERSONAL half: getRankedList/getRankingPool, upsert/move,
                            #   leaveExperience, withMine + pooledPhotos view helpers
    experienceParticipants.ts # who's on an experience: invite/accept/decline/remove
    tripMembers.ts          # collaborative trips: roster, invite/accept/decline, leave/remove,
                            #   joined-trip ids (feeds getMyTrips + the feed)
    safety.ts               # block/unblock + blocked list (via blocked_profiles RPC), file reports
    saves.ts                # Wishlist (want-to-do): save/unsave, getSavedIds, saved list w/ authors,
                            #   getSaveCounts (aggregate-only, via save_counts definer fn)
    notifications.ts        # in-app activity: follow/save events (written by DB triggers)
    push.ts                 # push notifications: permission + Expo token registration,
                            #   badge count, tap -> deep link (no-ops off a real device)
    contacts.ts             # contacts -> Zoi users: hash phones on device, match server-side
    share.ts                # shareProfile() — share sheet w/ an https zoisocial.com link
    places.ts               # client wrapper for the `places` Edge Function
    storage.ts              # uploadExperiencePhotos() + uploadAvatar() — local URIs -> public URLs
    imageSize.ts            # measures remote photos' aspect ratios (Image.getSize + a cache)
    photoEdit.ts            # rotatePhoto() — manual 90° turn on a local photo, pre-upload
    ranking.ts              # fractional-index helpers (used by BOTH rank_key and trip_position)
    dates.ts                # date-only ('YYYY-MM-DD') helpers: today/format/daysBetween (local time)
    queryClient.ts          # shared React Query client
    queryKeys.ts            # qk — centralized query keys (reads + invalidations can't drift)
  components/
    ui/                     # primitives: AppText, Avatar, Card, Chip, SegmentedControl, DateField, FollowButton
    ExperienceCard.tsx      # feed card: author, photo, place, rank, tags, quick take, save button
    TripFeedCard.tsx        # feed card for a followed user's trip (cover + itinerary summary)
    ExperienceRow.tsx       # compact ranked-list row
    TripCard.tsx            # trip cover card (Trips subtab / profile strip)
    UserRow.tsx             # user row w/ follow button (FindPeople, FollowList)
    SuggestedUsers.tsx      # horizontal user cards w/ Follow ("Suggested for you")
    LocationSearch.tsx      # debounced Places autocomplete + select
    TripPickerSheet.tsx     # "Add to which trip?" sheet -> addStopFromPlace (Wishlist "+")
    ReportSheet.tsx         # pick a reason (+ optional detail) -> reports row; UserProfile + detail
    PhotoStrip.tsx          # a post's photos, paged + sized to their own aspect (never cropped)
    PhotoTray.tsx           # compose-time photo strip: tap = preview, ✕ = remove, ↻ = rotate
    PhotoViewer.tsx         # full-screen photo viewer: swipe between photos, pinch-zoom, pan
    README.md               # design-system usage guide
  constants/
    theme.ts                # COLORS / SPACING / RADIUS / FONT design tokens
    experiences.ts          # SENTIMENTS, thirdBounds, score-from-rank (unused), TAGS + labels
  contexts/
    AuthContext.tsx         # setProfileComplete — lets a screen flip RootNavigator to App
  types/index.ts            # all shared types + navigation param lists
  navigation/
    index.tsx               # RootNavigator: session+profile -> App, else Auth; deep-link config
    AuthNavigator.tsx       # Intro -> PhoneAuth -> VerifyOtp, then (new users only)
                            #   Purpose -> SetupProfile -> FindFriends ->
                            #   NotificationPermission -> InviteFriends
    AppNavigator.tsx        # bottom tabs (Ionicons): Feed / Experiences / Log / Profile
    FeedNavigator.tsx       # FeedHome, FindPeople (modal), Search, UserProfile, FollowList, TripDetail
    ExperiencesNavigator.tsx# ExperiencesHome (MyListScreen) + TripDetail
    LogNavigator.tsx        # LogHome, AddExperience, RankExperience, StartTrip
    ProfileNavigator.tsx    # ProfileHome, TripDetail, UserProfile, FollowList, EditProfile (modal)
  screens/
    auth/                   # Intro (short pitch) + PhoneAuth + VerifyOtp for everyone,
                            #   then Purpose (longer pitch), SetupProfile, FindFriends,
                            #   NotificationPermission, InviteFriends for new users;
                            #   steps.ts = StepDots numbers (Intro is unnumbered)
    feed/FeedScreen.tsx     # followed users' experiences; pull-to-refresh, save, Find friends,
                            #   activity bell (unread dot)
    feed/FindPeopleScreen.tsx  # search users by name/@handle, follow/unfollow, contacts matching + invite
    feed/ActivityScreen.tsx # in-app notifications (follows + saves); opening clears the badge
    list/MyListScreen.tsx   # Experiences tab: Ranked (list/map toggle) / Trips / Wishlist subtabs
    log/                    # LogScreen (home), AddExperience, RankExperience, StartTrip
    experience/ExperienceDetailScreen.tsx  # read-only full view (carousel, rank, map); all stacks
    profile/ProfileScreen.tsx     # own profile: avatar, counts, share, trips strip, ranked list
    profile/UserProfileScreen.tsx # someone else's profile (follow, browse trips/experiences)
    profile/FollowListScreen.tsx  # followers / following list
    profile/BlockedAccountsScreen.tsx # unblock list (the only surface blocked users appear on)
    profile/EditProfileScreen.tsx # edit name/@handle/avatar (modal)
    profile/TripDetailScreen.tsx  # trip itinerary: city sections, map, owner add-stop (kind
                            #   picker + per-kind fields) / reorder / move-to-section
    search/SearchScreen.tsx # place search over followed users' rankings + trips (Feed stack)
supabase/
  migrations/               # SOURCE OF TRUTH for the DB (see DB section)
  schema.sql                # generated snapshot, read-only
  README.md                 # DB workflow
  config.toml               # project ref + function config (verify_jwt)
  functions/
    places/index.ts         # Deno Edge Function: Google Places proxy (key server-side;
                            #   auth.getUser() + per-user rate limit + details cache)
    match-contacts/index.ts # phone-hash contact matching (auth.getUser() + per-user hash
                            #   budget; the lookup itself is match_contact_hashes() in the DB)
    delete-account/index.ts # deletes the CALLER's own account (App Store 5.1.1(v)); takes no
                            #   user id — identity comes from auth.getUser(). Hands off shared
                            #   content first, then storage files, then auth.admin.deleteUser
    push/index.ts           # (verify_jwt=false, shared-secret) sends one notifications row
                            #   to the recipient's devices via the Expo Push API
cloudflare/
  worker.js                 # zoisocial.com: Universal Links AASA + share landing pages
                            #   (replaced the old `link` Edge Function, #75)
  wrangler.toml             # Worker routes/config — deployed with `wrangler deploy`
```

## Core concepts

### Auth flow
Phone OTP via Supabase. `VerifyOtpScreen` keys off the **auth user** (1:1 with phone):
existing profile row → straight into app; no profile row → the rest of onboarding.

**The stack splits at OTP verification, and `Intro` sits in front of the split:**

```
          everyone                            new users only
   ┌──────────────────────────────┐  ┌──────────────────────────────────────────┐
   Intro → PhoneAuth [1] → VerifyOtp [2] · Purpose [3] → SetupProfile [4] →
                                       │   FindFriends [5] → Notifications [6] →
                                       │   InviteFriends [7] → Feed
                                       └→ (profile exists) RootNavigator swaps to App
```

`Intro` is **unconditional**: everyone who reaches the Auth stack has no session, and
everyone who does gets the pitch before being asked for anything. It is not part of the
new-vs-returning branch, and it has no "seen" flag — someone who signs out and back in
sees it again, by design. It carries no step dot either: it's the pitch, not a form, and
"step 0 of 5" before anything has been asked makes the flow look longer than it is.
Numbers for the other five live in `src/screens/auth/steps.ts`.

**Do not add a pre-OTP "is this number registered?" check** to pick the branch earlier.
That is exactly the phone-number oracle #92 item 4 closed (see *Conventions* on
`search_users`), and `users.phone` is locked down by column grants specifically to prevent
it. `hasProfile` from `verifyOtp()` is the signal, and it is only knowable after the code
is verified.

Two more things that are easy to get wrong (#109):

- **`setProfileComplete(true)` is NOT called by `SetupProfile`.** It swaps the whole root
  stack to `App`, and the steps after profile creation live in the *Auth* stack — they run
  authenticated, with the `users` row already written (follows need it), but before the app
  mounts. **`InviteFriendsScreen` is what ends signup**, and it is the only caller of
  `setProfileComplete` in the whole flow. A returning user never sees any of it: their
  profile already exists, so `RootNavigator`'s `onAuthStateChange` switches stacks at OTP.
- **Every registration step is skippable and none of them can fail fatally.** The photo on
  `SetupProfile` is optional (it only blocks Continue while an upload is in flight, so a
  picture just chosen isn't silently dropped), `FindFriends` says "Skip for now" until
  something is followed, "Not now" on notifications calls nothing at all, and
  `InviteFriends` offers "Maybe later". Nothing between a verified code and the Feed is a
  gate.
- **The push permission is asked in exactly one place.** iOS allows the dialog **once**
  per install (`canAskAgain` goes false on a decline; the only recovery is Settings), so
  `navigation/index.tsx` calls `registerPushIfGranted()` — which never prompts and only
  keeps an already-granted token current — and `registerForPush()`, the one that asks, is
  reached solely by an explicit tap on the pre-permission screen. Don't move the ask back
  onto launch.

**Two pitch screens, not one.** `Intro` is the short hook (~137 chars) that everyone
signed out sees; `Purpose` is the longer version (~206 chars at a slightly quicker
22ms/char) shown only to a brand-new registration, right after the OTP, and it's where the
"share your experiences" half of the positioning gets said. Both drive the same reveal:
`useTypewriter` + `<TypewriterText>` in `components/ui/Typewriter.tsx` own the timing, the
tick throttle, the accessibility handling, tap-to-skip and the CTA fade, so the two can't
drift apart.

`FindFriendsScreen` lists **everyone** — `getSuggestedUsers()` skips its
friends-of-friends pass when you follow nobody, which leaves the newest accounts, and that
is the right answer for a cold start. Contacts matching (`findContactsOnZoi`) is wired into
FindPeople inside the app but deliberately **not** surfaced during onboarding: it opens the
iOS contacts dialog one screen before the notifications dialog, and two system prompts in
three screens loses both. Contact-driven invites are #76. `InviteFriendsScreen` is the
counterpart for people *not* on Zoi yet — `shareInvite()` in `lib/share.ts`, the same
zoisocial.com Universal Link as `shareProfile` with invite-flavoured copy, because no
generic app-invite link exists yet.

`IntroScreen` absorbed the old `WelcomeScreen` (deleted, along with `Welcome` in
`AuthStackParamList`) and types the product's pitch out character by character with
`haptics.typeTick()`. The reveal rate (~26ms/char) and the tick rate (min ~58ms gap,
alphanumerics only) are deliberately separate: one impact per character coalesces into an
audible buzz on the Taptic Engine. Reduced motion or an active screen reader render the
blurb at once with no ticks.

**It has no persistence, and that is deliberate** (#114 review, twice over). It first
shipped with an AsyncStorage "seen" flag so the reveal played only once; that silently
never persisted — AsyncStorage is a dependency nothing else uses, so the native module is
absent from older builds and both the read and the write swallowed the rejection. The flag
was then rebuilt on SecureStore, and then dropped entirely along with a trial of gating the
screen on `hasProfile` behind the OTP. The settled answer is the simplest one: the gate is
session state alone. Showing the pitch costs one tap to pass, and it is the only
explanation of what ranking is that the app has anywhere, so there is nothing to protect a
signed-out user from.

Onboarding reports failures the way the rest of the app does — inline field errors plus
`Banner` via `useBanner`, with `describeError`/`readFailureMessage` from `lib/errors.ts`.
There are **no `Alert.alert` calls left in `src/screens/auth/`**; keep it that way.

### Data model
An outing is split in two, and that split is the most important thing in the schema
(migration `20260813000000_shared_experiences`):

- **Experience** = the **shared** half: what happened, held **once** no matter how many
  people were there. `created_by` (who first logged it — NOT an owner), `status =
  'planned' | 'ranked'`, `title`, `tags`, `experience_date`, optional `trip_id` +
  `trip_position`, and `note` on planned stops. Locations are **multi**: `locations`
  jsonb array is canonical, `location` (= locations[0]) is a denormalized single kept
  for the map pin / legacy rows. Also carries a **`kind`**: `experience | stay | eat |
  transport | other` — what the stop *is*, orthogonal to `status` (#72). `status` is the
  lifecycle; `kind` lets a trip hold logistics (a `stay`/`transport` is never ranked
  content — enforced by the `experiences_kind_rankable` DB check; `eat`/`other` may be
  ranked but aren't required to). `kind`-specific extras live in a `details` jsonb
  (check-in/out, reservation time, confirmation…; typed as `StopDetails`). `city_key` is
  the resolved section a stop groups under (see Trip).
- **Ranking** (`experience_rankings`, PK `(experience_id, user_id)`) = the **personal**
  half: `sentiment`, `rank_key`, `quick_take`, `photos`. One row per person.
- **Participant** (`experience_participants`) = who's on it. Ranking auto-joins you.
- **Trip** = an itinerary container grouping experiences via `experiences.trip_id`. NOT
  ranked itself. Has title/destination/`destination_location` (a picked-place anchor)/
  dates/cover_photo. TripDetail renders **city-grouped** sections ordered by
  `trip_position` (`groupByCity` in `lib/trips.ts`), with an optional day-grouped view
  (`groupByDay` over `experience_date`) when the trip has a start date. City grouping keys
  off the stored `city_key`, not raw locality strings: when a stop is added,
  `resolveTripCity` (`lib/cities.ts`) snaps it onto an existing section by exact key or
  ~25 km proximity to the section's centroid (or the trip destination), so a Brooklyn hotel
  lands under the existing "New York" heading instead of forking a near-duplicate. A stop's
  section is user-correctable ("Move to section" → `setStopCity`). Placement uses Google
  Place data only, never the stop's title. Trips can be **collaborative** — see below.

**Why split:** ranking cannot be shared. The same night is #3 in your list and #12 in
theirs, Loved by you and Fine by them. Everything that can be common lives on the
experience; everything that's a personal judgement lives on the ranking. A shared night
is therefore ONE post in one place — not a copy each — which is what makes it behave
consistently in the feed, your list, search and the wishlist.

`RankedExperience` (in `types/`) is the shape every list surface renders: the post, all
its `rankings`, and `mine` pulled out when the viewer has one. Build it with `withMine()`
from `lib/rankings.ts`; `pooledPhotos()` merges everyone's photos, viewer's first.

**"My ranked list" is now literally my rankings** — `experience_rankings where user_id =
me order by rank_key`, with the post embedded (`getRankedList`). Planned stops have no
ranking, so they can't leak into ranked surfaces; the old `status = 'ranked'` filter is
structural now.

**Ranking something = inserting your own ranking row.** There is no "graduation" flipping
a row any more, and no claiming/copying: ranking a planned trip stop, ranking an
experience someone added you to, and logging something new are all `saveRankedExperience`
— the only difference is whether the post already exists. Ranking is opt-in per person:
skipping a stop is normal, so nothing lands in your list that you didn't do.

**Leaving vs deleting.** Leaving (`leaveExperience`) deletes only YOUR ranking; the post
survives for everyone else. DB triggers then clean up: the last ranking leaving a
standalone post deletes it, and leaving a trip stop reverts it to `planned`. Only
`created_by` can delete the post outright, which removes it for everyone — the detail
screen says so and offers "just leave" instead.

### Account deletion (App Store 5.1.1(v))

Any app offering account creation must let the user delete it **from inside the app** —
"email us" is a rejection. The entry point is the account drawer (`AccountDrawer`,
profile → menu → Delete account), behind a two-step confirm.

The work is in the `delete-account` Edge Function, because deleting an auth user and
clearing a user's Storage folder both need the service role. It takes **no user id**:
the account deleted is whoever `auth.getUser()` says the caller is, so there's no
parameter to tamper with (same shape as `match-contacts`).

**The subtle part is that deleting a user takes other people's content with it.** Every
FK into `public.users` is `ON DELETE CASCADE`, including two that are *not* ownership:
`experiences.created_by` (who first logged it — not an owner) and `trips.user_id` (a
trip can have joined members). A plain delete would therefore destroy shared posts for
everyone who ranked them — taking *their* rankings, their own content — and delete
collaborative trips out from under their members.

So `transfer_account_content()` (migration `20261204010000`, service-role only) runs
**first** and hands off anything that outlives the user:
- a collaborative trip they own → the longest-standing joined member, whose
  `trip_members` row is then deleted (the owner never has one);
- authorship of a post someone else ranked → that earliest other ranker;
- authorship of a stop in a surviving trip → that trip's (possibly new) owner. This is
  what saves **planned** stops, which have no rankings at all by definition.

It reassigns rather than nulling `created_by`, so the column stays non-null and no card,
row or embed needs a "deleted user" case. Everything exclusively theirs then cascades
away normally, and the existing `experience_rankings_cleanup` trigger prunes or
re-plans whatever their departing rankings leave behind — the same path as
`leaveExperience`, not a reimplementation of it.

### Block and report (App Store 1.2)

Guideline 1.2 requires a UGC app to offer reporting, blocking, a way to filter
objectionable content, and a published contact. Zoi has public profiles, photos and
free-text takes, so it's in scope.

**Blocking is mutual and enforced in RLS** (migration `20261205200000`), not in the
client. Client-side filtering would be decorative here: profiles, experiences and trips
are readable by any authenticated user, so anyone could read the rows straight off
PostgREST with the key from the app bundle. One definer predicate, `is_blocked(other)`,
returns true when *either* side has blocked the other, and every read policy ANDs it in
— `users`, `experiences`, `trips`, `follows`, `notifications`.

The split follows the data model: `experiences` is filtered by `created_by` (the shared
half) and `experience_rankings` by each ranking's `user_id` (the personal half). So a
shared outing a friend logged stays visible while the blocked person's ranking, photos
and quick take drop out of it — hiding the whole post because one of several
participants is blocked would delete your friend's content from your own feed.

Two consequences worth knowing:
- **`blocks` has no read path for the blocked party.** Listing who blocked you is itself
  a harassment vector, so the policy only exposes rows where you're the blocker.
- **The blocked list needs an RPC.** The profiles policy hides exactly the people you
  blocked, so a normal select (or a PostgREST embed) returns nothing to render —
  `blocked_profiles()` is a definer function scoped to `auth.uid()`'s own blocks, and
  `BlockedAccountsScreen` is the one surface they appear on. Without it a block would be
  permanent.

A `blocks_sever_ties` trigger drops the follow in both directions plus any pending
trip/experience invitations, so there's no window where a block is recorded while the
follow still stands — and it's a trigger rather than client code because a follow
surviving a block is a correctness bug.

**Reports** (`reports`) are private to their reporter: insert-your-own and
select-your-own, with no UPDATE or DELETE policy at all. The reported person can never
see that they were reported or by whom, and a retractable report would make the
moderation record worthless. The target is split across typed FK columns so each keeps
referential integrity and a deleted target nulls out rather than dangling — the report
survives the content, because the pattern of reports against an account is the signal.

### Collaborative trips (#67)
A trip can have members: `trip_members (trip_id, user_id, status, invited_by)`. The
**owner is `trips.user_id` and never has a member row**, which is why there's no role
column — there's nothing to escalate to. Only `status = 'joined'` grants write access.

A stop is one shared post, so the itinerary is a plain ordered list — no grouping layer.
Capabilities (RLS, verified by behavioural tests — see the migrations):
- Any joined member: add stops, reorder any stop, edit trip details, invite others.
- Any joined member: **delete any planned stop**, including a trip mate's — planning is
  shared scratch work. Removing a stop that people HAVE ranked detaches it from the
  itinerary for everyone, but stays in each of their lists (their rankings are untouched).
- `getMyTrips` unions owned + joined trips; the feed surfaces a shared trip to the
  followers of every member, credited to all of them (`FeedTrip.builders`).

### Collaborative experiences (#67)
On any log, **"Who were you with?"** invites friends onto the post. An invitation never
writes into their list — accepting only marks them joined; they still go through the
capture step and rank it themselves, with **their own photos and quick take**. A pending
invite is private to the two people involved (RLS): being named in someone's night before
you agree to it isn't public.

Two security-definer helpers gate this (same recursion reason as `is_trip_member`):
- `can_rank_experience` — creator, participant (invited or joined), or trip member.
- `can_edit_experience` — the SHARED content: creator or joined participant, plus trip
  members **only while the stop is still `planned`**. Once someone has ranked it, only
  the people who were there can change it.

**The feed reads posts, not copies** (`getFeed`): the experiences anyone you follow has
ranked, with all their rankings attached. One card per outing, carrying everyone's photos
in one strip and each person's own ranking side by side — "Rushil: 😍 Loved · #3 of 41 /
Alex: 🙂 Liked · #12 of 30". That contrast is the point: same night, different lists. The
card resurfaces at the newest ranking, so it reappears when a friend adds theirs.

### Ranking & rating (the differentiator)
There is ONE overall ranked list per user. When logging: pick a **sentiment** — Loved /
Liked / Fine — which only seeds the **starting third** of the list (loved=top, liked=middle,
fine=lower; `thirdBounds`). Then a **binary comparison** ("which did you enjoy more?")
refines the exact position within that third, using fractional indexing (`src/lib/ranking.ts`).
`experience_rankings.rank_key` orders the whole list (scoped per `user_id`). The
comparison pool is `getRankingPool(userId)` — your own rankings, in your order. **We
surface rankings (positions) only — no numerical score for now.** A `scoreFromOverallRank`
helper exists for when scores are reintroduced, but nothing displays it. Sentiment is kept
as metadata (emoji in lists).

### Social layer (the inspiration loop)
Profiles are **public to any authenticated user** (RLS: experiences/trips/profiles readable
by all signed-in users; follows still gate the *feed*, not visibility). This exists so
trips work as inspiration: a friend going to the same place browses your profile/trip and
- **saves an experience** to their Wishlist (`saves` table → Wishlist subtab), then **adds
  that saved place to one of their trips** as a fresh planned stop (`addStopFromPlace` via
  `TripPickerSheet` — place + kind only, your ranking/take stays yours; snapped to the right
  city section of the target trip). One-tap stop-copying and whole-trip forking were removed
  (#72): re-adding a place by hand produces a cleaner row (correct city + kind + your dates), or
- **shares a profile** via the native share sheet (`lib/share.ts`) — an https
  `zoisocial.com/user/<id>` link served by the Cloudflare Worker in `cloudflare/`, which
  opens the app as a Universal Link when installed (`zoi://user/<id>` in dev) and shows a
  get-the-app fallback to everyone else. The old `link` Edge Function that did this was
  superseded by the Worker (#75) and deleted (#92 item 13).
The Feed mixes followed users' ranked experiences and non-empty trips (newest first);
experiences carry the author's rank position ("#3 of 41") — computed client-side in
`getFeed()`. Tapping any experience anywhere opens the read-only **ExperienceDetail**
screen (photo carousel, rank strip, tags, map pin, trip link) — registered in the Feed,
Experiences and Profile stacks.

### Log flow (Log tab → LogNavigator)
`LogHome` (two options) → either:
- **Log an experience:** `AddExperience` (title, place(s), date, photos, quick take, tags,
  optional trip) → `RankExperience` (sentiment + binary compare) → inserts the experience.
- **Start a trip:** `StartTrip` creates a trip container (title/destination/dates/cover),
  optionally jump to add an experience.
`AddExperienceScreen` is a **three-mode form** (`ExperienceForm`): `create` (above),
`graduate` (Rank on an existing post — a planned trip stop, or one you were added to —
opens prefilled: the SHARED fields from the post, the personal ones from *your* ranking,
which is empty until you rank it. That blank take/photo area is deliberate: it's where
your view of the night goes), and `edit` (registered as `EditExperience` modal in the
Feed/Experiences/Profile stacks — shared content + your own photos/take via
`updateExperience`; sentiment/rank_key are never editable here). Re-rank machinery exists —
`RankExperience` with `rerank: true` excludes the row from its own comparison pool and
updates ONLY sentiment + rank_key via `rerankExperience` — but it deliberately has NO
user-facing entry point: on-demand re-ranking was cut as a product decision, and the
planned periodic check-in flow ("does it still hold up?") will be its only driver. From
ExperienceDetail you can **leave** (drops your ranking only) or, if you created it,
**delete** for everyone; saves cascade and positions self-heal from rank_key order.
Finishing any rank flow **resets the Log stack to LogHome** and jumps to where the result
is visible (the trip's itinerary if the log belongs to a trip — re-ranks always go to the
ranked list — else the Experiences ranked list) — plain `popToTop()` breaks when the flow
was deep-navigated into (AddExperience can be the stack root).

## Conventions

- **Path alias:** `@/` → `src/` (configured in both `babel.config.js` and `tsconfig.json`).
- **Styling / design system:** tokens in `@/constants/theme` (COLORS/SPACING/RADIUS/FONT/
  FONT_SIZE) are the source of truth — `no-color-literals` is lint-enforced. Use `<AppText
  variant=…>` instead of raw `fontSize`, and the primitives in `src/components/ui/`
  (Avatar/Chip/Card/SegmentedControl) + domain components (ExperienceCard/ExperienceRow/
  TripCard/UserRow). Brand = ocean blue `COLORS.brand` for standout elements only. See
  `src/components/README.md`. Beli-inspired warm cream aesthetic; no external UI lib.
- **Reuse the component layer (REQUIRED for new/edited screens):** every text node is an
  `<AppText variant=…>` — never a raw `<Text>` with `fontSize`/`fontWeight`/`color` in a
  StyleSheet (StyleSheets should only carry layout: margins, padding, letterSpacing,
  textAlign, lineHeight, flex). Pick the `variant` by size, then override exact `weight`/
  `color` via props. Before hand-rolling a row/card/pill/avatar/segmented control/follow
  button, reach for the matching primitive or domain component above — don't duplicate one
  inline. This keeps typography centralized and the UI consistent; PR #44 converted all
  existing screens to this standard, so match it.
- **Data layer (REQUIRED for new/edited screens):** screens never touch `supabase`
  directly — all reads/writes go through a function in `src/lib/` (`auth`, `me`, `users`,
  `trips`, `experiences`, `follows`, `saves`, `feed`, `storage`). Screens stay thin: they
  call lib functions and own only UI state + navigation. For cacheable server reads use
  React Query (`useQuery`) keyed by the centralized keys in `src/lib/queryKeys.ts` (`qk`);
  mutate with `useMutation`/lib calls and `invalidateQueries(qk.…)` so caches can't drift.
  Auth/OTP and one-shot writes can be plain `await lib.fn()` (not every call needs a query).
  Need the current user id? `getMyUserId()` from `@/lib/auth` — don't call
  `supabase.auth.getUser()` in a screen. PR #45 moved every screen onto this pattern; match it.
- **Screens:** functional components, `StyleSheet.create` at bottom, typed nav props.
- **RLS:** writes are owner-only everywhere. Reads: profiles/experiences/trips/follows are
  readable by any **authenticated** user (public taste profiles — migration
  `20260608220000_public_profiles`); `saves` are private to their owner.
  **RLS cannot hide a column**, and it only binds the roles a policy names — `using (true)`
  includes `anon`, which is a credential that ships in the app bundle. `users.phone` is
  therefore closed with **column grants** instead (migration
  `20261203000000_lock_down_public_reads`), and note that a bare
  `revoke select (phone) …` is a documented no-op while a table-level grant exists: the
  table grant has to go first, then re-grant the readable columns. Consequence for queries:
  **never `select('*')` on `users`** — `*` expands to `phone` (and now `phone_hash`) and
  42501s. Use
  `USER_COLUMNS` from `lib/users.ts`. Closing `phone` was only half of it, though: the
  policy stayed `using (true)`, so the rest of the directory (name, handle, avatar) was
  still enumerable with the anon key. Migration `20261205100000` scoped that policy
  `to authenticated` and dropped anon's column grants, so **`anon` now reads nothing** —
  every table refuses it or filters to zero rows, which `scripts/verify-schema.py`
  asserts on every run.
- **Never interpolate user input into a PostgREST filter.** `.or()` / `.filter()` take
  *filter syntax*, so a comma in the value closes the current clause and everything after
  it becomes new clauses. User search did this and was a working oracle for `users.phone`
  — a predicate may reference columns the caller can't select, so neither RLS nor the
  column grant stops it (#92 item 4). Text search goes through the `search_users(q)`
  definer function, where `q` is a bound parameter and the result shape is fixed; add new
  searches the same way rather than escaping. The remaining `.or()` calls (`lib/me.ts`,
  `lib/feed.ts`) interpolate only uuid lists that came back from the DB.
- **The client is not a length limit.** Anyone with the bundled anon key can PATCH the
  tables directly, so every user-writable text column carries a `*_text_bounds` check
  (migration `20261204120000`), set above the client's `maxLength` — the check exists to
  stop megabyte writes, not to encode the product limit twice. Keep both in step when a
  field's limit changes.
- **RLS can't restrict which columns an UPDATE touches.** `using (auth.uid() = user_id)`
  on an invite row still let the row be re-pointed at another `trip_id` / `experience_id`
  and come out 'joined' (#92 item 7). Identity columns on `trip_members` /
  `experience_participants` are pinned by BEFORE UPDATE triggers; a policy whose row test
  names only one column needs a trigger beside it.

## Database workflow (IMPORTANT)

`supabase/migrations/` is the **source of truth**. Never hand-edit `schema.sql` to make a
change — it's a generated snapshot. To change the schema:

1. Add `supabase/migrations/<YYYYMMDDHHMMSS>_desc.sql` (forward-only SQL; prefer
   idempotent guards like `if not exists` / `drop policy if exists`).

   **The timestamp must sort after every migration already in the folder — including on
   `main`.** `db push` applies in filename order and the ledger keys on the version prefix
   alone, so a *duplicate* timestamp is the dangerous case: the version already reads as
   applied, and the migration is **silently skipped**. No error, no columns, and CI (if it
   ever exists) reports success. This bit a long-lived branch once — after any rebase onto
   `main`, re-check that your timestamp is still the highest.

2. Apply with **`supabase db push`** — *not* the Management API. A hand-applied migration
   writes the schema but leaves the ledger stale, and the next `db push` then tries to
   apply it again. (The Management API is still the right tool for ad-hoc *reads* and
   one-off queries — see `scripts/_supabase.py`'s `run_sql`.)

   The CLI needs a token. Export it rather than logging in interactively, or every
   invocation triggers macOS keychain and DB-password dialogs:
   ```sh
   export SUPABASE_ACCESS_TOKEN="$(python3 -c "import json;print(json.load(open('.claude/settings.local.json'))['mcpServers']['supabase']['args'][3])")"
   supabase link --project-ref <ref>
   cat supabase/.temp/project-ref      # MUST match the project you intend
   supabase migration list --linked    # expect: your migration pending, everything else applied
   supabase db push
   ```

3. **Both databases must get it, and both ledgers must record it.** There are two projects
   (see *Project config & secrets*) and they drift independently. dev is where you work;
   prod holds real user data and is what the `production` EAS profile talks to. A change
   that's only on dev means the next production build is broken on arrival.

   Before pushing to prod: **back up first** —
   `python3 scripts/backup-supabase.py prod` (`supabase db dump` needs Docker, which isn't
   installed, and there are no managed backups on the free plan — this script *is* the
   recovery path). Then push, then verify.

   If a ledger is ever missing entries that the schema clearly already has (e.g. a project
   whose migrations were applied by hand before the ledger existed), backfill rather than
   push — a push would replay the baseline over a live schema:
   ```sh
   for ts in $(ls supabase/migrations/ | sed 's/_.*//'); do
     supabase migration repair --status applied "$ts"
   done
   ```
   Repair one timestamp per call: **zsh doesn't word-split unquoted expansions**, so
   passing `$TS` with many versions sends them as a single argument and fails with
   `LegacyMigrationInvalidVersionError`. And confirm the schema really matches the
   migrations you're marking applied — otherwise the ledger encodes a state `main` can't
   rebuild.

4. **Verify** — `python3 scripts/verify-schema.py <dev|prod>`. A migration is only done
   when this passes, not when `db push` prints success; structural damage is silent. It
   checks the snapshot against the migrations (see step 5), orphans, the app's real
   PostgREST query shapes, RLS on every public table, the absence of `using (true)`
   policies with no role named, that SECURITY DEFINER functions stay closed to anon, and
   — with the anon key that ships in the app bundle — that `users`, `follows`, the
   service-role-only tables and both storage buckets give up nothing without a session
   (#92 item 16: those probes are what the four confirmed data holes needed).

5. Update `schema.sql` snapshot to match; commit migration + snapshot together.

6. **Ask whether the change is breaking before promoting it.** Dropping or renaming a
   column breaks every installed build the moment it lands (`20260813_shared_experiences`
   was exactly that). Additive changes — new nullable/defaulted columns, new constraints
   that existing rows satisfy — are safe. For breaking ones, use expand/contract or
   coordinate the cutover with an immediate `eas build --profile production`.

The full procedure, with the prod-specific rules and secrets table, is the `promote-db`
skill in `.claude/skills/`; background and history are in `docs/deployment.md`.

### SECURITY DEFINER functions are PUBLIC by default

Every function is created with an EXECUTE grant to `PUBLIC`, and **`revoke ... from anon`
does not remove it** — anon inherits through PUBLIC, so revoking a role that only ever had
access via PUBLIC changes nothing. Anything in the `public` schema is also an RPC endpoint
(`POST /rest/v1/rpc/<name>`), reachable with the anon key that ships in the app bundle.

This shipped a real hole: `push_config()` returns the push shared secret and was readable
by anon. Fixed in `20260814120000_lock_down_definer_functions`. The pattern to use:

```sql
revoke execute on function public.fn(args) from public, anon;
grant  execute on function public.fn(args) to authenticated;  -- only if RLS needs it
```

Keep the `authenticated` grant for anything called inside an RLS policy — policies are
evaluated as the invoking role — and drop it entirely for anything returning a credential.
Check with `select proacl from pg_proc where proname = '…'`; a leading `=X/` entry means
PUBLIC still has it.

### PostgREST embed gotcha
Nearly every path from a table to `users` is now ambiguous, so **always name the FK**. A
bare `users(...)` errors with PGRST201:
- `experiences` → `creator:users!experiences_created_by_fkey(...)` (created_by FK, plus
  many-to-manys through rankings, participants and saves).
- `trips` → `user:users!trips_user_id_fkey(...)` (owner FK + members m2m).
- `trip_members` / `experience_participants` → both reach users via `user_id` **and**
  `invited_by`.
- `experience_rankings` → `user:users!experience_rankings_user_id_fkey(...)`.

`EXPERIENCE_WITH_RANKINGS` in `lib/rankings.ts` is the canonical select for a shared post
(creator + trip + every ranking with its author) — reuse it rather than rewriting embeds.

## Edge Functions

Deno functions live in `supabase/functions/<name>/`. Deploy with the CLI (no Docker
needed — it bundles via API). Auth the CLI with the access token from
`.claude/settings.local.json`:

```sh
# set a secret (server-side env var for the function)
SUPABASE_ACCESS_TOKEN=<token> supabase secrets set NAME=value --project-ref ckfpzzddogzdbjtxmahq
# deploy
SUPABASE_ACCESS_TOKEN=<token> supabase functions deploy <name> --project-ref ckfpzzddogzdbjtxmahq
```

`places` proxies Google Places (New). The Google key is the `GOOGLE_PLACES_API_KEY`
function secret, NOT a client env var. Functions are excluded from the app's `tsconfig`
(they're Deno, not RN).

**`verify_jwt = true` is not an authorization check.** It only proves the bearer token is
*signed* — and the anon key is itself a validly signed JWT that ships in the app bundle and
is committed in `eas.json` (public repo). `places` was therefore an open, unmetered,
GCP-billed Places endpoint (#92 item 3; Place Details Pro is ~$17/1k, so ~$6,100/hour for a
scripted loop). Any function that costs money or touches real data must derive a user
itself, the way `match-contacts` and `places` now do:

```ts
const caller = createClient(SUPABASE_URL, ANON_KEY, {
  global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
});
const { data: { user } } = await caller.auth.getUser();
if (!user) return json({ error: 'unauthorized' }, 401);
```

`places` adds two server-side controls on top (migration
`20261204000000_places_rate_limit_and_cache`), both on tables with **no client path at all**
— RLS on with zero policies *and* the default anon/authenticated grants revoked, so only the
service role gets in:
- `places_rate_limit(user, action)` — atomic per-user fixed-window counters in `api_usage`
  (renamed from `places_usage` in `20261205000000` once contacts and push started sharing
  it; the one implementation is `rate_limit_hit(user, bucket, window, max, weight)`),
  generous for debounced autocomplete, much tighter on `details`. A denial
  is a 429 + `Retry-After`; LocationSearch shows a "slow down" banner for it rather than an
  outage one. Fail-closed: a limiter error is a 503, never a free Google request.
- `places_cache` — `details` responses keyed by `(place_id, field_mask)`, 30-day TTL. A
  place resolves identically for everyone, so this is shared state, not per-user data. The
  **raw** Google response is stored (not our derived `Location`) so transform fixes apply to
  cached rows; the field mask is in the key so widening it misses rather than serving nulls.

Restricting the Google key itself (API restrictions, daily quota, billing budget alert) is a
GCP console change, not reachable from this repo — it's the complementary half of #92 item 3.

### Contact matching is an oracle, so it is metered (#92 item 8)

`match-contacts` answers "is this phone number registered?". Authenticating the caller
doesn't change that — a phone number is a ~10^10 keyspace, so the SHA-256 the client sends
is brute-forceable and "it's hashed" buys nothing against someone submitting candidate
hashes. Three controls (migration `20261205000000_contacts_phone_hash_and_rate_limit`):

- **A per-request cap** of 1000 hashes. `MAX_HASHES` in the function and `MATCH_BATCH` in
  `lib/contacts.ts` must stay equal — the client chunks a large address book to match, and
  lowering one side alone turns a big contact book into a 400.
- **`contacts_rate_limit(user, hashes)`** — metered in **hashes, not requests** (the
  `p_weight` argument to `rate_limit_hit`), so splitting a scan across many calls buys
  nothing: 10k/hour, 30k/day. Generous for a real address book, negligible against the
  keyspace. A denial is a 429; FindPeople says "checked too many contacts", not "try again
  in a moment", because the window is hours.
- **`users.phone_hash`** = `HMAC(pepper, sha256(normalized phone))`, maintained by the
  `users_phone_hash` trigger, probed through an index by `match_contact_hashes()`. The
  function never reads a phone number, and the peppering happens in the DB so the pepper
  (Vault: `contacts_hash_pepper`, per environment) exists in exactly one place. Note what
  the pepper does and doesn't do: the client still sends unpeppered SHA-256, because the
  pepper can't ship in the app — it protects the stored column from a rainbow table, and
  the rate limit is what bounds guessing.

Two gotchas live here. The trigger recomputes the hash on **every** write to `users`, not
just `update of phone`: clients keep a table-level INSERT/UPDATE grant (sign-up writes
`phone`) and a column revoke can't take one column back while that grant stands, so
overwriting is what keeps `phone_hash` from being client-settable. And normalization is
duplicated in three places — `lib/contacts.ts`, the function's comment, and
`phone_hash_for_phone()` — which must agree or nothing ever matches.

### Push notifications (#74)

Push mirrors the in-app activity feed rather than duplicating it: **one** trigger
(`notifications_push`) on `notifications` insert calls the `push` function via pg_net, so
every type is covered — including ones added later. Delivery is fire-and-forget; a failed
push must never roll back the write that caused it.

`push` is called by the database, not the app, so `verify_jwt = false` and it authenticates
on the `x-push-secret` header. It's handed only a row id and re-reads everything with the
service role, so the copy and the recipient can't be forged. Tokens live in `device_tokens`
(owner-only RLS — unlike the rest of the app's data these are never world-readable), and
Expo's `DeviceNotRegistered` receipts prune dead ones.

**Per-environment setup, not in migrations** (endpoint differs, secret is a credential):

```sh
supabase secrets set PUSH_SECRET=<random> --project-ref <ref>     # for the function
```
```sql
select vault.create_secret('https://<ref>.supabase.co/functions/v1/push', 'push_endpoint');
select vault.create_secret('<same random>', 'push_secret');        -- for the trigger
```

`push_config()` returns nulls until both Vault secrets exist, and the trigger no-ops on
null — so a fresh database or restored backup simply has push disabled rather than
erroring on every notification.

**Flooding is capped in the trigger, not in the app** (#92 item 9, migration
`20261205001000_notification_flood_cap`). The partial unique indexes on `notifications`
only absorb churn (follow/unfollow); N trips each inviting the same victim is N rows and N
pushes. `push_allowed(actor, recipient)` caps the **push** at 10 per actor→recipient per
hour and 60 inbound per recipient per hour (the second one is what a crowd of throwaway
accounts runs into). The notification **row is still written** — the cap drops the buzz,
never the record, so Activity stays complete. Retention is the other half:
`nightly_maintenance()` prunes notifications past 90 days, scheduled with pg_cron where the
extension can be enabled.

**Verified end-to-end on a physical device (2026-08-13)** — a real trip invite produced a
lock-screen notification. Note what testing it requires: a dev/preview build (remote push
doesn't work in Expo Go, and the Simulator can't even issue a token) plus APNs credentials
in EAS. The `preview` EAS profile points at the **dev** project, which is where the push
secrets live; `production` points at `zoi-prod`, which has none of this yet, so push there
silently does nothing until the migration and secrets are promoted.

Debugging without a device still works: `select content from net._http_response order by id
desc` shows what the Edge Function returned. `{"skipped":"no devices"}` means the chain is
fine and nothing is registered; `{"sent":N,"pruned":M}` means Expo accepted N and M tokens
were dead and dropped.

## Photos

Two things here cost real data and are easy to redo, so they are written down.

**EXIF Orientation is not metadata.** A phone writes its sensor buffer as-is and records
how the phone was held, so a portrait iPhone photo is *landscape pixels* plus
`Orientation=6`. Anything that removes EXIF without first applying that rotation to the
pixels leaves the photo a quarter turn out, permanently and unrecoverably — the tag was
the only record of which way was up. `scripts/strip-exif.py` did exactly that on its first
run and turned 14 of 21 prod photos sideways; it now bakes the rotation in (losslessly,
with `jpegtran`) before dropping the segment, and `scripts/fix-photo-orientation.py`
repairs objects the earlier version damaged, reading the needed rotation out of the
pre-strip originals. The **client** path was never affected: re-encoding through
expo-image-manipulator applies the orientation on decode.

**Orientation is still a manual control, not only an automatic one.** EXIF only helps a
photo that carries it — a screenshot, a scan or anything re-saved by another app often
has none — so `PhotoTray` offers a rotate button per thumbnail while composing
(`lib/photoEdit.ts`). It writes a new local file rather than editing in place, which is
also what keeps `lib/imageSize.ts`'s per-URI aspect cache honest.

**Nothing stores a photo's dimensions.** `experience_rankings.photos` is a bare array of
URLs, so a renderer that wants a photo's real shape has to measure it (`lib/imageSize.ts`,
`Image.getSize` behind a process-wide cache). This is why photo surfaces used to be
fixed-height boxes with `<Image>`'s default `cover` — which crops. Use `PhotoStrip` for
anything where the photo is the content; keep `cover` only for thumbnails and cover art,
where filling the box is the point.

## Project config & secrets

- **Supabase projects** (two — they drift independently, see *Database workflow*):

  | | Name | Ref | Used by |
  |---|---|---|---|
  | dev | `Zoi` | `ckfpzzddogzdbjtxmahq` | `.env`, EAS `development` + `preview` |
  | prod | `zoi-prod` | `bpwkbfffbplxyzxpkwva` | EAS `production` — **real user data** |

  Both ledgers are current as of 2026-09-25 (dev's was backfilled that day). The anon key
  for each is in `eas.json`; `eas.json`'s `production` profile already points at prod, so a
  production build talks to prod whether or not prod's schema is ready.
- **Management token + MCP config:** `.claude/settings.local.json` (gitignored — never
  paste the token into committed files like this one). Export it as
  `SUPABASE_ACCESS_TOKEN` for CLI work so the keychain stops prompting.
- **Env vars** (`.env`, gitignored — see `.env.example`):
  `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`, `EXPO_PUBLIC_GOOGLE_PLACES_API_KEY`.
- **Auth testing:** SMS uses Supabase test OTPs (no Twilio yet). Dev maps a set of
  `+1 415 555 01xx` numbers to fixed codes, each with a signed-up account —
  **`docs/dev-accounts.md`** lists them and explains how to add more. The mapping is the
  `sms_test_otp` Auth setting (dashboard / Management API), not anything in this repo.

## Status / what's next

Built: auth + profiles (edit, avatar, share via deep link), the full log + rank loop
(with required experience dates), trips as city- or day-grouped itineraries (planned
stops with **kinds** — stays/food/transport/experiences — reorder, graduate-to-ranked,
reliable city grouping via `city_key`, move-to-section, save-place-to-trip), Feed with
experience + trip cards, ExperienceDetail screen, Wishlist + follows/suggested users, map
views, photo upload to Storage, design system + data layer refactors (PRs #44–46).

Known debt / next up:
- `getFeed()` fetches all followed users' experiences + trips client-side (no
  pagination) — move server-side when usage grows.
- Contacts invite flow (expo-contacts installed, not wired).
- Check-in re-ranking ("does it still hold up?" prompts) — planned.
- Real SMS (Twilio) before external users.
