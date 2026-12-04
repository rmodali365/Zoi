-- No database-level bounds on user-supplied text (#92 item 14).
--
-- Every length limit the app had lived in the client: maxLength on the TextInputs
-- (title 60, quick take 280, name 50, handle 20) and nothing at all on several
-- fields. The client is not a boundary — anyone with the anon key (it ships in the
-- app bundle) can PATCH these tables directly, so a single write could park
-- megabytes of text in a title, a note or a photos array, where it then has to be
-- read back by every feed query that touches the row.
--
-- These checks are the backstop, deliberately set *above* the client limits rather
-- than equal to them: the point is to stop abuse, not to be the second place a
-- product decision about field length is encoded (and some columns were backfilled
-- from Google place names, which are longer than what a user can now type). Every
-- existing row on dev and prod is far inside these bounds — the longest values
-- today are a 30-char title, a 45-char quick take and a 683-char photos array —
-- so they validate without a rewrite and nothing in the app changes shape.
--
-- The jsonb columns get a size cap on their serialized form for the same
-- denial-of-service reason. That is all: no shape validation, since the shapes
-- (Location, StopDetails) still evolve and the client is tolerant of partial rows
-- by design.
--
-- `drop constraint if exists` first — Postgres has no `add constraint if not
-- exists`, and these need to be re-runnable.

-- ---------------------------------------------------------------------------
-- users  (client: name 50, handle 20)
-- ---------------------------------------------------------------------------
alter table public.users drop constraint if exists users_text_bounds;
alter table public.users add constraint users_text_bounds check (
  char_length(name) <= 100
  and char_length(handle) <= 30
  and char_length(coalesce(avatar_url, '')) <= 2048
  and char_length(coalesce(phone, '')) <= 32
);

-- ---------------------------------------------------------------------------
-- trips  (client: no limits at all on title / destination)
-- ---------------------------------------------------------------------------
alter table public.trips drop constraint if exists trips_text_bounds;
alter table public.trips add constraint trips_text_bounds check (
  char_length(title) <= 200
  and char_length(coalesce(destination, '')) <= 200
  and char_length(coalesce(cover_photo, '')) <= 2048
  and char_length(coalesce(destination_location::text, '')) <= 4000
);

-- ---------------------------------------------------------------------------
-- experiences  (client: title 60, tags 3 of a fixed list, note unbounded)
--
-- trip_position is a fractional index: it grows by about a character per insert
-- between the same two neighbours, so 200 is thousands of reorders of headroom.
-- ---------------------------------------------------------------------------
alter table public.experiences drop constraint if exists experiences_text_bounds;
alter table public.experiences add constraint experiences_text_bounds check (
  char_length(coalesce(title, '')) <= 200
  and char_length(coalesce(note, '')) <= 2000
  and char_length(coalesce(city_key, '')) <= 300
  and char_length(coalesce(trip_position, '')) <= 200
  -- Array bounds: a count, plus the joined text, which caps the elements without
  -- a subquery (CHECK can't contain one).
  and coalesce(array_length(tags, 1), 0) <= 10
  and char_length(array_to_string(tags, ',')) <= 400
  and char_length(locations::text) <= 20000
  and char_length(coalesce(location::text, '')) <= 4000
  and char_length(details::text) <= 4000
);

-- ---------------------------------------------------------------------------
-- experience_rankings  (client: quick take 280)
-- ---------------------------------------------------------------------------
alter table public.experience_rankings drop constraint if exists experience_rankings_text_bounds;
alter table public.experience_rankings add constraint experience_rankings_text_bounds check (
  char_length(quick_take) <= 1000
  and char_length(rank_key) <= 200
  and coalesce(array_length(photos, 1), 0) <= 20
  and char_length(array_to_string(photos, ',')) <= 20000
);

-- ---------------------------------------------------------------------------
-- device_tokens  (Expo push tokens are ~41 chars)
-- ---------------------------------------------------------------------------
alter table public.device_tokens drop constraint if exists device_tokens_text_bounds;
alter table public.device_tokens add constraint device_tokens_text_bounds check (
  char_length(token) <= 512
);
