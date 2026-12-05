-- Size cap + MIME allowlist on both storage buckets (#92 item 10).
--
-- `experience-photos` and `avatars` were created (20260608201000 /
-- 20260608210000) with per-user folder RLS but no `file_size_limit` and no
-- `allowed_mime_types`, i.e. NULL for both, which Storage reads as "no limit" and
-- "any type". The folder policies decide WHERE an authenticated user may write,
-- never WHAT or HOW MUCH: one account could park gigabytes of arbitrary files
-- (video, archives, executables) in its own folder, on buckets that are
-- `public = true` and served from our domain and our bandwidth.
--
-- These are bucket properties, so Storage enforces them on every request
-- regardless of the client. The app's own limits (src/lib/storage.ts) exist only
-- to produce a decent error message before spending the upload; they are not the
-- control.
--
-- 10 MB is comfortably above anything the app produces — every picker call uses
-- expo-image-picker at quality 0.8, which transcodes to JPEG — while being far
-- below "use us as a file host".
--
-- The MIME list is what the app can actually render: `image/heic` is there
-- because an unconverted iOS original can still arrive with that extension, and
-- `image/heif` alongside it because the same file reports either spelling
-- depending on how it was captured. Deliberately NOT included: `image/gif`
-- (animated, unbounded frame count, rendered nowhere in the app) and
-- `image/svg+xml` (an SVG is a script-bearing document served from our public
-- bucket, i.e. stored XSS on our own origin).
update storage.buckets
   set file_size_limit = 10485760,  -- 10 MiB
       allowed_mime_types = array[
         'image/jpeg',
         'image/png',
         'image/webp',
         'image/heic',
         'image/heif'
       ]
 where id in ('experience-photos', 'avatars');
