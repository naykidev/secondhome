# Dormlight (working name)

A once-a-day photo app for college students and their families.

Every day, at one random time, everyone gets the same notification. You have two minutes to snap a
photo with your back camera and then your front camera. You can only see your family's photos for the
day after you've posted your own. Each student has a private circle; parents join with an invite code
and can be in several circles if they have more than one kid in college.

## Features in this MVP

- Email one-time-code sign-in (no passwords)
- Roles: student, parent, other family
- Circles: a student creates one and shares a 6-character invite code; parents join one circle per kid
- Daily moment: one shared random time between 10 AM and 9 PM Central, pushed to every phone
- Dual photo: back camera first, then the front camera fires automatically; tap the inset to swap
- Locked feed until you post; late posts are labeled "late" but still count
- Filter the feed by circle (handy for parents with several kids)
- Six quick reactions and a daily-post streak 🔥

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
2. In the SQL editor, run `supabase/migrations/0001_init.sql`.
3. Copy `.env.example` to `.env` and paste your project URL and anon key.
4. `npm install`, then `npx expo start`.

The camera and push notifications need a real phone. Because the app uses native modules
(camera, notifications), use a development build: `npx eas-cli@latest build --profile development`
or `npx expo run:ios` / `npx expo run:android`.

### Daily moment

Deploy the function and call it every minute with pg_cron:

```bash
npx supabase functions deploy daily-moment
```

```sql
select cron.schedule('daily-moment', '* * * * *', $$
  select net.http_post(
    url := 'https://YOUR-PROJECT.supabase.co/functions/v1/daily-moment',
    headers := jsonb_build_object('Authorization', 'Bearer YOUR-SERVICE-ROLE-KEY')
  );
$$);
```

Push notifications need an EAS project id: run `npx eas-cli@latest init` once.

For quick testing without the function, insert a moment by hand:

```sql
insert into daily_moments (moment_date, fires_at)
values ((now() at time zone 'America/Chicago')::date, now());
```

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

With no Supabase keys in `.env`, the app runs on a built-in sample family (you're a parent with two
kids, Jordan and Maya, plus Mom). The camera screen offers "Use sample photos" so you can try the whole
flow in a browser: `npx expo start --web`.
