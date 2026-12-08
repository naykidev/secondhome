# Second Home

A once-a-day photo app for college students and their families.

Every day, at one random time, everyone gets the same notification. You have two minutes to snap a
photo with your back camera and then your front camera. You can only see your family's photos for the
day after you've posted your own. Each student has a private circle; parents join with an invite code
and can be in several circles if they have more than one kid in college.

## Features in this MVP

- Email one-time-code sign-in (no passwords)
- Roles: student, parent, other family
- Circles: a student creates one and shares an 8-character invite code (valid 7 days); the student approves each request; parents join one circle per kid
- Daily moment: one shared random time between 10 AM and 9 PM Central, pushed to every phone
- Dual photo: back camera first, then the front camera fires automatically; tap the inset to swap
- Locked feed until you post; late posts are labeled "late" but still count
- Filter the feed by circle (handy for parents with several kids)
- Six quick reactions and a daily-post streak 🔥
- Delete your account and all your photos from the Circles screen

## Stack

| Part | Choice | Why |
| --- | --- | --- |
| App | Expo SDK 58, Expo Router, TypeScript | One codebase for iOS and Android, no Xcode needed to start |
| Auth | Supabase email OTP | Easy for parents, no password resets |
| Data | Supabase Postgres + row level security | The "see after you post" rule is enforced in the database, not the app |
| Photos | Supabase Storage (private bucket) | Photos are only readable through short-lived signed links |
| Daily ping | Supabase Edge Function + pg_cron + Expo Push | Picks the random time and sends one push to everyone |

Supabase was picked over Firebase because the privacy rules (circles, "post first to unlock") are
simple SQL policies, and the free tier covers a pilot with a few hundred families.

## Run it

1. Create a free project at https://supabase.com.
2. Apply the migrations in order (`supabase/migrations/0001_init.sql`, then `0002_security_foundation.sql`),
   for example with `npx supabase db push` or by pasting them into the SQL editor.
3. Copy `.env.example` to `.env` and paste your project URL and anon key.
4. `npm install`, then `npx expo start`.

The camera and push notifications need a real phone. Because the app uses native modules
(camera, notifications), use a development build: `npx eas-cli@latest build --profile development`
or `npx expo run:ios` / `npx expo run:android`.

### Edge functions

| Function | What it does |
| --- | --- |
| `finish-post` | Checks both uploaded photos (owner, draft from today, JPEG under 5 MB, no EXIF/XMP metadata), then publishes the post |
| `delete-account` | Deletes the caller's photo files, hands owned circles to the next member, then deletes the account |
| `daily-moment` | Picks today's random time and sends the push. Only runs with the `x-cron-secret` header |

```bash
npx supabase functions deploy finish-post
npx supabase functions deploy delete-account
npx supabase functions deploy daily-moment --no-verify-jwt
npx supabase secrets set CRON_SECRET=$(openssl rand -hex 32)
```

Call the daily function every minute with pg_cron:

```sql
select cron.schedule('daily-moment', '* * * * *', $$
  select net.http_post(
    url := 'https://YOUR-PROJECT.supabase.co/functions/v1/daily-moment',
    headers := jsonb_build_object('x-cron-secret', 'YOUR-CRON-SECRET')
  );
$$);
```

Push notifications need an EAS project id: run `npx eas-cli@latest init` once.

For quick testing without the function, insert a moment by hand:

```sql
insert into daily_moments (moment_date, fires_at)
values ((now() at time zone 'America/Chicago')::date, now());
```

## Privacy model

- Every rule lives in Postgres row level security or an edge function; the app only displays.
- You see family photos for a day only after your own post for that day is published.
- Joining a circle needs an invite code (8 characters, 7-day expiry, use limit) and the owner's approval.
  Invite attempts are limited to 10 per person per hour.
- Posts are created only through `start_post()` (today only, after the moment fires) and published only by
  `finish-post` after the files pass its checks. Photo files cannot be overwritten or deleted from the app.
- Push tokens live in a `devices` table that only their owner can read.
- The service-role key exists only in edge function secrets.

## Tests

```bash
npm run typecheck
npm run lint
npm run test:functions   # photo checks (JPEG, EXIF/XMP)
npm run test:db          # privacy tests: needs PostgreSQL 15+ and psql (PGHOST, PGUSER, ...)
```

`test:db` builds a fresh database from the migrations and runs `supabase/tests/privacy_test.sql`: two
families, a pending requester, a removed member and a stranger try to read each other's posts, photos,
files, members, invitations and push tokens, including with guessed ids. CI runs all of these on every push.

## Project layout

```
src/app/            screens (Expo Router)
  _layout.tsx       auth gate: sign-in → onboarding → app
  sign-in.tsx       email code sign-in
  onboarding.tsx    name + role
  index.tsx         today's moment, locked/unlocked feed, streak
  capture.tsx       back-then-front camera, caption, post
  circles.tsx       create, join, invite, leave circles
src/components/     PostCard (dual photo + reactions), UI basics
src/lib/            Supabase client, data functions, push setup, theme
supabase/           SQL schema + RLS, daily-moment edge function
```

## Next steps

- Comments on posts and a memories calendar
- Per-family time window (e.g. quiet hours during class or sleep)
- Moderation and report/block before a public launch
- App icon and splash screen for the final name

## Demo mode

Set `EXPO_PUBLIC_DEMO=1` to run on a built-in sample family (you're a parent with two kids, Jordan and
Maya, plus Mom) with no backend. The camera screen offers "Use sample photos" so the whole flow works in a
browser: `EXPO_PUBLIC_DEMO=1 npx expo start --web`. Without the flag and without Supabase keys the app shows a
setup screen instead of silently switching to demo data.
