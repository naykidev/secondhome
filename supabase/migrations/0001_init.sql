-- Second Home schema
-- One circle per student. A parent can belong to many circles (one per kid).
-- A post is made once per user per day and is visible in every circle the author is in,
-- but only to members who have posted their own photo for that day.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Profiles
-- ---------------------------------------------------------------------------
create type public.member_role as enum ('student', 'parent', 'family');

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 40),
  role public.member_role not null default 'student',
  timezone text not null default 'America/Chicago',
  expo_push_token text,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Circles: one per student, parents/family join by invite code
-- ---------------------------------------------------------------------------
create table public.circles (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 40),
  student_id uuid not null references public.profiles (id) on delete cascade,
  invite_code text not null unique default upper(substr(encode(gen_random_bytes(6), 'hex'), 1, 6)),
  created_at timestamptz not null default now()
);

create table public.circle_members (
  circle_id uuid not null references public.circles (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (circle_id, user_id)
);
create index on public.circle_members (user_id);

-- ---------------------------------------------------------------------------
-- Daily moment: one shared random time per day (chosen by the daily-moment function)
-- ---------------------------------------------------------------------------
create table public.daily_moments (
  moment_date date primary key,
  fires_at timestamptz not null,
  notified_at timestamptz
);

-- ---------------------------------------------------------------------------
-- Posts and reactions
-- ---------------------------------------------------------------------------
create table public.posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  moment_date date not null references public.daily_moments (moment_date),
  back_path text not null,
  front_path text not null,
  caption text check (char_length(caption) <= 120),
  is_late boolean not null default false,
  created_at timestamptz not null default now(),
  unique (user_id, moment_date)
);
create index on public.posts (moment_date);

create table public.reactions (
  post_id uuid not null references public.posts (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  emoji text not null check (emoji in ('❤️', '😂', '😮', '🥹', '👏', '🏠')),
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

-- Moments follow one calendar day in Central time.
create or replace function public.local_today()
returns date language sql stable as $$ select (now() at time zone 'America/Chicago')::date $$;

-- ---------------------------------------------------------------------------
-- Helpers (security definer so RLS policies can call them without recursion)
-- ---------------------------------------------------------------------------
create or replace function public.shares_circle(a uuid, b uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select a = b or exists (
    select 1 from circle_members m1
    join circle_members m2 on m1.circle_id = m2.circle_id
    where m1.user_id = a and m2.user_id = b
  );
$$;

create or replace function public.is_member(c uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from circle_members where circle_id = c and user_id = auth.uid());
$$;

create or replace function public.has_posted(d date)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from posts where user_id = auth.uid() and moment_date = d);
$$;

-- Late = posted more than 2 minutes after the moment fired.
create or replace function public.set_post_late()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.is_late := now() > (select fires_at + interval '2 minutes' from daily_moments where moment_date = new.moment_date);
  return new;
end;
$$;
create trigger posts_set_late before insert on public.posts
for each row execute function public.set_post_late();

-- A student creates their circle and is added as its first member.
create or replace function public.create_circle(circle_name text)
returns public.circles language plpgsql security definer set search_path = public as $$
declare c circles;
begin
  insert into circles (name, student_id) values (circle_name, auth.uid()) returning * into c;
  insert into circle_members (circle_id, user_id) values (c.id, auth.uid());
  return c;
end;
$$;

-- A parent joins a circle with the student's invite code. Can be called for several kids.
create or replace function public.join_circle(code text)
returns public.circles language plpgsql security definer set search_path = public as $$
declare c circles;
begin
  select * into c from circles where invite_code = upper(trim(code));
  if c.id is null then raise exception 'Invite code not found'; end if;
  insert into circle_members (circle_id, user_id) values (c.id, auth.uid()) on conflict do nothing;
  return c;
end;
$$;

-- Streak: consecutive days (ending today or yesterday) the user posted.
create or replace function public.user_streak(uid uuid)
returns integer language sql stable security definer set search_path = public as $$
  -- For consecutive dates in descending order, date + row_number is constant.
  with d as (
    select moment_date, moment_date + (row_number() over (order by moment_date desc))::int as anchor
    from posts where user_id = uid
  )
  select case
    when max(moment_date) >= public.local_today() - 1
      then (count(*) filter (where anchor = (select anchor from d order by moment_date desc limit 1)))::int
    else 0
  end
  from d;
$$;

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.circles enable row level security;
alter table public.circle_members enable row level security;
alter table public.daily_moments enable row level security;
alter table public.posts enable row level security;
alter table public.reactions enable row level security;

create policy "see people you share a circle with" on public.profiles
  for select using (public.shares_circle(auth.uid(), id));
create policy "insert own profile" on public.profiles
  for insert with check (id = auth.uid());
create policy "update own profile" on public.profiles
  for update using (id = auth.uid());

create policy "see own circles" on public.circles
  for select using (public.is_member(id));
create policy "student can rename circle" on public.circles
  for update using (student_id = auth.uid());

create policy "see members of own circles" on public.circle_members
  for select using (public.is_member(circle_id));
create policy "leave a circle" on public.circle_members
  for delete using (user_id = auth.uid());

create policy "anyone signed in sees moments" on public.daily_moments
  for select using (auth.role() = 'authenticated');

-- The core rule: you see family photos for a day only after posting your own.
create policy "see own posts" on public.posts
  for select using (user_id = auth.uid());
create policy "see circle posts after posting" on public.posts
  for select using (public.shares_circle(auth.uid(), user_id) and public.has_posted(moment_date));
create policy "post once per day" on public.posts
  for insert with check (user_id = auth.uid() and moment_date <= public.local_today());
create policy "delete own post" on public.posts
  for delete using (user_id = auth.uid());

create policy "see reactions on visible posts" on public.reactions
  for select using (exists (select 1 from public.posts p where p.id = post_id));
create policy "react to visible posts" on public.reactions
  for insert with check (user_id = auth.uid() and exists (select 1 from public.posts p where p.id = post_id));
create policy "change own reaction" on public.reactions
  for update using (user_id = auth.uid());
create policy "remove own reaction" on public.reactions
  for delete using (user_id = auth.uid());

-- ---------------------------------------------------------------------------
-- Storage: private bucket, files stored at {user_id}/{date}-{back|front}.jpg
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public) values ('moments', 'moments', false)
on conflict (id) do nothing;

create policy "upload own photos" on storage.objects
  for insert with check (bucket_id = 'moments' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "read photos of visible posts" on storage.objects
  for select using (
    bucket_id = 'moments' and exists (
      select 1 from public.posts p where p.back_path = name or p.front_path = name
    )
  );
