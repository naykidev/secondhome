-- Phase 0: security and foundation
--  * push tokens move to a private devices table (several devices per person)
--  * circles get an owner, member roles and statuses; joining needs approval
--  * invite codes become expiring, limited, rate-limited invitations
--  * posting goes through server functions; no backdating, no posting before the ping
--  * photos get their own table; storage only accepts JPEGs into your own draft post

-- ---------------------------------------------------------------------------
-- Devices (push tokens). Only the owner can see their rows.
-- ---------------------------------------------------------------------------
create table public.devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  expo_push_token text not null unique,
  platform text not null check (platform in ('ios', 'android', 'web')),
  last_seen_at timestamptz not null default now(),
  disabled_at timestamptz
);
create index on public.devices (user_id);

insert into public.devices (user_id, expo_push_token, platform)
select id, expo_push_token, 'ios' from public.profiles where expo_push_token is not null
on conflict do nothing;
alter table public.profiles drop column expo_push_token;

alter table public.devices enable row level security;
create policy "see own devices" on public.devices for select using (user_id = auth.uid());
create policy "remove own devices" on public.devices for delete using (user_id = auth.uid());

-- Registers this phone's token for the signed-in user. A token that moves to a
-- new account (shared or resold phone) is reassigned instead of failing.
create or replace function public.register_device(token text, device_platform text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  insert into devices (user_id, expo_push_token, platform)
  values (auth.uid(), token, device_platform)
  on conflict (expo_push_token) do update
    set user_id = excluded.user_id, platform = excluded.platform, last_seen_at = now(), disabled_at = null;
end;
$$;

-- ---------------------------------------------------------------------------
-- Circles: owner, roles, statuses
-- ---------------------------------------------------------------------------
alter table public.circles rename column student_id to owner_id;
alter table public.circles drop column invite_code;
create index on public.circles (owner_id);

alter table public.circle_members
  add column role text not null default 'member' check (role in ('owner', 'admin', 'member')),
  add column status text not null default 'active' check (status in ('pending', 'active', 'removed')),
  add column requested_at timestamptz not null default now();
alter table public.circle_members alter column joined_at drop not null;
alter table public.circle_members alter column joined_at drop default;
update public.circle_members m set role = 'owner' from public.circles c where c.id = m.circle_id and c.owner_id = m.user_id;
create unique index circle_one_owner on public.circle_members (circle_id) where role = 'owner';
create index circle_members_user_status on public.circle_members (user_id, status);

-- Membership helpers now count only approved members.
create or replace function public.shares_circle(a uuid, b uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select a = b or exists (
    select 1 from circle_members m1
    join circle_members m2 on m1.circle_id = m2.circle_id
    where m1.user_id = a and m2.user_id = b and m1.status = 'active' and m2.status = 'active'
  );
$$;

create or replace function public.is_member(c uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from circle_members where circle_id = c and user_id = auth.uid() and status = 'active');
$$;

create or replace function public.is_circle_admin(c uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from circle_members
    where circle_id = c and user_id = auth.uid() and status = 'active' and role in ('owner', 'admin')
  );
$$;

drop policy "see members of own circles" on public.circle_members;
create policy "see active members of own circles" on public.circle_members
  for select using (public.is_member(circle_id) and status = 'active');
create policy "admins see join requests" on public.circle_members
  for select using (public.is_circle_admin(circle_id) and status = 'pending');
create policy "see own membership rows" on public.circle_members
  for select using (user_id = auth.uid());
drop policy "leave a circle" on public.circle_members;
create policy "leave a circle" on public.circle_members
  for delete using (user_id = auth.uid() and role <> 'owner');

drop policy "student can rename circle" on public.circles;
create policy "admins rename circle" on public.circles for update using (public.is_circle_admin(id));

-- Pending requesters can see the name of the circle they asked to join.
create policy "see circles you asked to join" on public.circles
  for select using (exists (
    select 1 from public.circle_members m where m.circle_id = circles.id and m.user_id = auth.uid() and m.status = 'pending'
  ));

drop function public.join_circle(text);
create or replace function public.create_circle(circle_name text)
returns public.circles language plpgsql security definer set search_path = public as $$
declare c circles;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  insert into circles (name, owner_id) values (circle_name, auth.uid()) returning * into c;
  insert into circle_members (circle_id, user_id, role, status, joined_at) values (c.id, auth.uid(), 'owner', 'active', now());
  return c;
end;
$$;

-- ---------------------------------------------------------------------------
-- Invitations: link token (stored hashed) + short code, expiring and limited
-- ---------------------------------------------------------------------------
create table public.invitations (
  id uuid primary key default gen_random_uuid(),
  circle_id uuid not null references public.circles (id) on delete cascade,
  token_hash bytea not null unique,
  code text not null unique check (code ~ '^[A-HJ-NP-Z2-9]{8}$'),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  max_uses integer not null default 10 check (max_uses between 1 and 50),
  uses integer not null default 0 check (uses <= max_uses),
  revoked_at timestamptz
);
create index on public.invitations (circle_id);

create table public.invitation_attempts (
  user_id uuid not null references public.profiles (id) on delete cascade,
  attempted_at timestamptz not null default now(),
  succeeded boolean not null
);
create index on public.invitation_attempts (user_id, attempted_at);

alter table public.invitations enable row level security;
alter table public.invitation_attempts enable row level security;
-- Admins see their circle's invitations (never the raw token, which is not stored).
create policy "admins see invitations" on public.invitations for select using (public.is_circle_admin(circle_id));
create policy "admins revoke invitations" on public.invitations for update using (public.is_circle_admin(circle_id));

-- 8 characters from a 31-letter alphabet without look-alikes (no 0, O, 1, I, L).
create or replace function public.random_invite_code()
returns text language plpgsql volatile set search_path = public, extensions as $$
declare
  alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  bytes bytea := gen_random_bytes(8);
  result text := '';
begin
  for i in 0..7 loop
    result := result || substr(alphabet, 1 + (get_byte(bytes, i) % 31), 1);
  end loop;
  return result;
end;
$$;

-- Returns the raw link token once; only its hash is stored.
create or replace function public.create_invitation(target_circle uuid)
returns table (code text, token text, expires_at timestamptz)
language plpgsql security definer set search_path = public, extensions as $$
#variable_conflict use_column
declare
  raw text := encode(gen_random_bytes(16), 'hex');
  new_code text;
  inv invitations;
begin
  if not is_circle_admin(target_circle) then raise exception 'Only circle admins can invite'; end if;
  loop
    new_code := random_invite_code();
    exit when not exists (select 1 from invitations i where i.code = new_code);
  end loop;
  insert into invitations (circle_id, token_hash, code, created_by)
  values (target_circle, digest(raw, 'sha256'), new_code, auth.uid())
  returning * into inv;
  return query select inv.code, raw, inv.expires_at;
end;
$$;

-- Accepts either the 8-character code or the link token. Creates a pending request.
-- status is 'pending', 'active' (already a member) or 'invalid'.
create or replace function public.redeem_invitation(code_or_token text)
returns table (circle_id uuid, circle_name text, status text)
language plpgsql security definer set search_path = public, extensions as $$
#variable_conflict use_column
declare
  me uuid := auth.uid();
  cleaned text := upper(regexp_replace(coalesce(code_or_token, ''), '[^A-Za-z0-9]', '', 'g'));
  inv invitations;
  existing circle_members;
begin
  if me is null then raise exception 'Not signed in'; end if;
  if (select count(*) from invitation_attempts a where a.user_id = me and a.attempted_at > now() - interval '1 hour') >= 10 then
    raise exception 'Too many attempts. Try again in an hour.';
  end if;

  select * into inv from invitations i
  where (i.code = cleaned or i.token_hash = digest(lower(cleaned), 'sha256'))
    and i.revoked_at is null and i.expires_at > now() and i.uses < i.max_uses
  for update;

  -- Record the attempt and answer 'invalid' without raising, so the attempt is kept
  -- (an error would roll it back and make guessing free).
  insert into invitation_attempts (user_id, succeeded) values (me, inv.id is not null);
  if inv.id is null then
    return query select null::uuid, null::text, 'invalid'::text;
    return;
  end if;

  select * into existing from circle_members m where m.circle_id = inv.circle_id and m.user_id = me;
  if existing.status = 'active' then
    return query select c.id, c.name, 'active'::text from circles c where c.id = inv.circle_id;
    return;
  end if;
  if existing.status = 'removed' then raise exception 'You were removed from this circle. Ask the owner to add you again.'; end if;

  insert into circle_members (circle_id, user_id, role, status)
  values (inv.circle_id, me, 'member', 'pending')
  on conflict (circle_id, user_id) do nothing;
  update invitations set uses = uses + 1 where id = inv.id;

  return query select c.id, c.name, 'pending'::text from circles c where c.id = inv.circle_id;
end;
$$;

create or replace function public.respond_to_request(target_circle uuid, requester uuid, approve boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_circle_admin(target_circle) then raise exception 'Only circle admins can approve'; end if;
  if approve then
    update circle_members set status = 'active', joined_at = now()
    where circle_id = target_circle and user_id = requester and status = 'pending';
  else
    delete from circle_members where circle_id = target_circle and user_id = requester and status = 'pending';
  end if;
  if not found then raise exception 'No pending request from that person'; end if;
end;
$$;

-- Admins remove members (not the owner). A removed member cannot re-join with an old code.
create or replace function public.remove_member(target_circle uuid, member uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_circle_admin(target_circle) then raise exception 'Only circle admins can remove members'; end if;
  update circle_members set status = 'removed'
  where circle_id = target_circle and user_id = member and role <> 'owner' and status = 'active';
  if not found then raise exception 'That person is not a removable member'; end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Posts and photos: drafts, server-side eligibility, photos table
-- ---------------------------------------------------------------------------
alter table public.posts
  add column status text not null default 'published' check (status in ('draft', 'published')),
  add column published_at timestamptz;
update public.posts set published_at = created_at;

create table public.photos (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts (id) on delete cascade,
  kind text not null check (kind in ('back', 'front')),
  storage_path text not null unique,
  bytes integer check (bytes > 0),
  created_at timestamptz not null default now(),
  unique (post_id, kind)
);

insert into public.photos (post_id, kind, storage_path)
select id, 'back', back_path from public.posts
union all
select id, 'front', front_path from public.posts;

-- The old storage policies read the path columns, so they go first.
drop policy "upload own photos" on storage.objects;
drop policy "read photos of visible posts" on storage.objects;
alter table public.posts drop column back_path, drop column front_path;
drop trigger posts_set_late on public.posts;
drop function public.set_post_late();

-- Posts are only created through start_post(); deletion moves to an edge function in Phase 1
-- so that the photo files are removed together with the row.
drop policy "delete own post" on public.posts;
drop policy "post once per day" on public.posts;
drop policy "see circle posts after posting" on public.posts;
drop policy "see own posts" on public.posts;
create policy "see own posts" on public.posts for select using (user_id = auth.uid());
create policy "see circle posts after posting" on public.posts
  for select using (status = 'published' and public.shares_circle(auth.uid(), user_id) and public.has_posted(moment_date));

create or replace function public.has_posted(d date)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from posts where user_id = auth.uid() and moment_date = d and status = 'published');
$$;

alter table public.photos enable row level security;
create policy "see photos of visible posts" on public.photos
  for select using (exists (select 1 from public.posts p where p.id = post_id));

-- Starts today's post. Checks that today's moment has fired and that the user has
-- not posted yet, then returns the two storage paths the app may upload to.
create or replace function public.start_post(post_caption text default null)
returns table (post_id uuid, moment_date date, back_path text, front_path text)
language plpgsql security definer set search_path = public, extensions as $$
#variable_conflict use_column
declare
  me uuid := auth.uid();
  today date := local_today();
  m daily_moments;
  p posts;
begin
  if me is null then raise exception 'Not signed in'; end if;
  select * into m from daily_moments d where d.moment_date = today;
  if m.moment_date is null or m.fires_at > now() then raise exception 'Today''s moment has not started yet'; end if;
  if exists (select 1 from posts x where x.user_id = me and x.moment_date = today and x.status = 'published') then
    raise exception 'You already shared today';
  end if;
  delete from posts x where x.user_id = me and x.moment_date = today and x.status = 'draft';
  insert into posts (user_id, moment_date, caption, status, is_late)
  values (me, today, nullif(trim(post_caption), ''), 'draft', now() > m.fires_at + interval '2 minutes')
  returning * into p;
  return query select p.id, p.moment_date, me || '/' || p.id || '/back.jpg', me || '/' || p.id || '/front.jpg';
end;
$$;

-- Called by the finish-post edge function (service role) after it has checked both files.
create or replace function public.publish_post(target_post uuid, back_bytes integer, front_bytes integer)
returns void language plpgsql security definer set search_path = public as $$
declare p posts;
begin
  select * into p from posts where id = target_post and status = 'draft' for update;
  if p.id is null then raise exception 'No draft post with that id'; end if;
  if p.moment_date <> local_today() then raise exception 'This draft is from a previous day'; end if;
  insert into photos (post_id, kind, storage_path, bytes) values
    (p.id, 'back', p.user_id || '/' || p.id || '/back.jpg', back_bytes),
    (p.id, 'front', p.user_id || '/' || p.id || '/front.jpg', front_bytes);
  update posts set status = 'published', published_at = now() where id = p.id;
end;
$$;
revoke execute on function public.publish_post(uuid, integer, integer) from public, anon, authenticated;

-- Reactions only on published posts you can see.
drop policy "react to visible posts" on public.reactions;
create policy "react to visible posts" on public.reactions
  for insert with check (user_id = auth.uid() and exists (
    select 1 from public.posts p where p.id = post_id and p.status = 'published'
  ));

-- Streak counts published posts only.
create or replace function public.user_streak(uid uuid)
returns integer language sql stable security definer set search_path = public as $$
  with d as (
    select moment_date, moment_date + (row_number() over (order by moment_date desc))::int as anchor
    from posts where user_id = uid and status = 'published'
  )
  select case
    when max(moment_date) >= public.local_today() - 1
      then (count(*) filter (where anchor = (select anchor from d order by moment_date desc limit 1)))::int
    else 0
  end
  from d;
$$;

-- ---------------------------------------------------------------------------
-- Storage: JPEG only, 5 MB, uploads only into your own draft post, no overwrites
-- ---------------------------------------------------------------------------
update storage.buckets set file_size_limit = 5242880, allowed_mime_types = array['image/jpeg'] where id = 'moments';


create policy "upload into own draft post" on storage.objects
  for insert with check (
    bucket_id = 'moments'
    and (storage.foldername(name))[1] = auth.uid()::text
    and storage.filename(name) in ('back.jpg', 'front.jpg')
    and exists (
      select 1 from public.posts p
      where p.id::text = (storage.foldername(name))[2] and p.user_id = auth.uid() and p.status = 'draft'
    )
  );

create policy "read photos of visible posts" on storage.objects
  for select using (
    bucket_id = 'moments' and exists (select 1 from public.photos ph where ph.storage_path = name)
  );
-- No update or delete policies: files cannot be overwritten or removed from the app.
-- Deletion runs through edge functions with the service role.
