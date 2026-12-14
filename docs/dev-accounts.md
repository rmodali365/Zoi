# Dev test accounts (phone + OTP)

How to sign in to the app locally without a real phone or a real SMS.

> ## ⚠️ DEV ONLY
>
> **Every number and code on this page belongs to the dev Supabase project
> (`Zoi` / `ckfpzzddogzdbjtxmahq`) and nothing else.**
>
> Never configure these on the production project (`zoi-prod` /
> `bpwkbfffbplxyzxpkwva`), and never use them to sign in against it. A fixed OTP is
> a permanent, published password for whatever account owns that number — on prod
> that is an open door into real user data, and this file is in a **public repo**.
>
> Prod has no business having test numbers at all once Twilio is wired (see
> [deployment.md](deployment.md#also-needed-before-real-users-70)).

## How this works

The app signs in with phone OTP (`signInWithOtp` → `verifyOtp`, see `src/lib/auth.ts`).
Supabase Auth lets you map specific numbers to a **fixed code**, and those numbers
**bypass SMS sending entirely** — no Twilio, no delivery, no cost. Any number *not* in
that map still goes down the normal SMS path.

That map is the `sms_test_otp` setting on the dev project's Auth config. It is **not** in
this repo: it is project configuration, so it lives in the Supabase dashboard (and the
Management API), which is why this file exists.

Only the code is faked. Everything after sign-in is the real flow: a new number lands on
`SetupProfile` and creates a real `public.users` row, exactly like a real signup.

## The accounts

All in the `+1 415 555 01xx` block, which is reserved for fictional use, so none of these
can ever collide with a real number.

**The code is the last digit of the number, repeated six times.** 0101 → `111111`,
0102 → `222222`, and so on.

| Phone | OTP code | Handle | Name | Useful for |
|---|---|---|---|---|
| `+14155550101` | `111111` | `@rmodali` | Rushil Modal | **The fullest account.** 7 ranked experiences, 1 trip, 2 wishlist saves, 3 followers, follows 2. Use this to see populated list/trip/profile surfaces. |
| `+14155550102` | `222222` | `@smodali` | Sindhu Modali | **Profile, but nothing logged.** 0 ranked experiences, follows 2, 2 followers. The empty-ranked-list state on an account that isn't brand new. |
| `+14155550103` | `333333` | `@tcasey` | Test Casey | **Pristine.** Zero of everything — no experiences, no follows, no followers, no saves. Empty feed, empty list, empty wishlist. Keep it that way; it's the empty-state account. |
| `+14155550104` | `444444` | `@tdana` | Test Dana | **Full list, empty feed.** 4 ranked experiences spanning all three sentiments (loved/liked/fine), 2 followers, follows nobody. Good for ranked-list and re-rank work, and for "has followers". |
| `+14155550105` | `555555` | `@teli` | Test Eli | **Full feed, empty list.** Follows 3 accounts (19 ranked posts visible) but has ranked nothing itself. Good for feed work and for the "you haven't logged anything yet" prompts. |

`@tdana`, `@teli` and `@tcasey` were created for this file by going through the real
signup flow; `@rmodali` and `@smodali` already existed.

The dev project's `sms_test_otp` also carries two entries for **real personal phone
numbers** (one of them is `@bjames`, which has 10 ranked experiences). They are
deliberately **not listed here** and should not be added — this file is public, and a real
number does not belong in it. Read them off the dashboard if you need them.

### Verified working

Every row above was signed in end-to-end against dev on **2026-12-13** — `POST
/auth/v1/otp` then `POST /auth/v1/verify` with the anon key from `eas.json`, the same
calls the app makes — and each returned a session. A deliberately wrong code was also
tried and **rejected**, confirming these are fixed codes and not "any code works".

The whole list stops working on **2027-12-31** (`sms_test_otp_valid_until`). When sign-in
starts failing for every test number at once, that date is why.

## Signing in

1. `npx expo start`, open the app, tap through to **Phone**.
2. Type the number. The screen prefixes `+1` for you, so `4155550103` is enough.
3. Tap **Send code** — nothing is sent, the code is already fixed.
4. Enter the code from the table.

Two things that look like bugs and aren't:

- **The "Send code" button goes quiet for 45 seconds** after a tap
  (`RESEND_COOLDOWN_MS` in `PhoneAuthScreen.tsx`). It's a client-side guard and it
  applies to test numbers too. Wait it out, or restart the app.
- **A number not in the map appears to do nothing.** There's no SMS provider configured
  on dev, so the request just fails. Use a number from the table.

## Adding a test number

The config lives in the Supabase dashboard under **Authentication → Sign In / Providers →
Phone → Test OTP** on the **dev** project. Add a `number=code` row there and it works
immediately.

To do it from the CLI instead — note `15551234567`, **no `+`**, on the left:

```sh
TOKEN="$(python3 -c "import json;print(json.load(open('.claude/settings.local.json'))['mcpServers']['supabase']['args'][3])")"
DEV=ckfpzzddogzdbjtxmahq

# Read the current list first — a PATCH REPLACES it, it does not append.
curl -s "https://api.supabase.com/v1/projects/$DEV/config/auth" \
  -H "Authorization: Bearer $TOKEN" | python3 -c "import json,sys;print(json.load(sys.stdin)['sms_test_otp'])"

# Then write the old value back plus your new pair.
curl -s -X PATCH "https://api.supabase.com/v1/projects/$DEV/config/auth" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  --data '{"sms_test_otp":"<existing>,14155550106=666666","sms_test_otp_valid_until":"2027-12-31T00:00:00+00:00"}'
```

Three ways this bites:

- **A PATCH replaces the whole list.** Send the existing pairs back or you will delete
  everyone else's test numbers.
- **`sms_test_otp` and `sms_test_otp_valid_until` must be sent together.** Omit the second
  and the API 400s with *"Both SMS_TEST_OTP and SMS_TEST_OTP_VALID_UNTIL need to be
  provided."*
- **Stay in `+1 415 555 01xx`.** It's the fictional range; anything else risks a number
  that belongs to a real person.

Then sign in once to create the account, and **add a row to the table above** — an
undocumented test number is one someone else will delete while tidying.

## Scope

This file is phone-and-OTP login only. API keys, function secrets, the service-role key,
the contacts pepper and the push secret are **not** here and must not be added — see
[deployment.md](deployment.md#per-environment-secrets-not-carried-by-migrations) for where
those actually live. The OTP codes above are safe to publish precisely because they are
fake, dev-only, and worthless against prod.
