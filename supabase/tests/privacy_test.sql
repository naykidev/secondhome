-- Privacy and authorization tests. Each check runs as a real signed-in user
-- (role "authenticated" + JWT "sub" claim), exactly as requests from the app arrive.
-- Any failed check stops the run with an error naming it.

create schema tests;
grant usage on schema tests to authenticated;

create table tests.ids (name text primary key, id uuid not null);
create table tests.vals (name text primary key, val text);
grant select, insert, update on tests.ids, tests.vals to authenticated;
create table tests.results (n serial, label text);
grant select, insert on tests.results to authenticated;
grant usage on sequence tests.results_n_seq to authenticated;

create function tests.id(n text) returns uuid language sql stable as $$ select id from tests.ids where name = n $$;
create function tests.val(n text) returns text language sql stable as $$ select val from tests.vals where name = n $$;

-- Switch the session to a signed-in user, or back to the database owner with null.
create function tests.act_as(who text) returns void language plpgsql as $$
begin
  if who is null then
    perform set_config('request.jwt.claim.sub', '', false);
    execute 'reset role';
  else
    perform set_config('request.jwt.claim.sub', tests.id(who)::text, false);
    execute 'set role authenticated';
  end if;
end $$;

create function tests.ok(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAILED: %', label; end if;
  insert into tests.results (label) values (label);
end $$;

create function tests.eq(actual bigint, expected bigint, label text) returns void language plpgsql as $$
begin
  if actual is distinct from expected then raise exception 'FAILED: % (expected %, got %)', label, expected, actual; end if;
  insert into tests.results (label) values (label);
end $$;

-- The statement must raise an error (refused by RLS, a permission check, or a function).
create function tests.fails(stmt text, label text) returns void language plpgsql as $$
begin
  begin
    execute stmt;
  exception when others then
    insert into tests.results (label) values (label);
    return;
  end;
  raise exception 'FAILED: % (statement succeeded: %)', label, stmt;
end $$;

grant execute on all functions in schema tests to authenticated;

-- ---------------------------------------------------------------------------
-- People: Jordan and Maya are students (two families). Mom is in both circles,
-- Dad only in Jordan's. Pat asks to join but is never approved. Riley is removed.
-- Sam is a stranger.
-- ---------------------------------------------------------------------------
insert into tests.ids select n, gen_random_uuid() from unnest(array['jordan','maya','mom','dad','pat','riley','sam']) n;
insert into auth.users select id from tests.ids;

do $$
declare who text;
begin
  foreach who in array array['jordan','maya','mom','dad','pat','riley','sam'] loop
    perform tests.act_as(who);
    insert into public.profiles (id, display_name, role) values (auth.uid(), initcap(who), 'parent');
  end loop;
  perform tests.act_as(null);
end $$;

-- Moments: yesterday and today, today's fired one minute ago.
insert into public.daily_moments (moment_date, fires_at) values
  (public.local_today() - 1, now() - interval '1 day'),
  (public.local_today(), now() - interval '1 minute');
insert into storage.buckets (id, name, public) values ('moments', 'moments', false) on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Circles and invitations
-- ---------------------------------------------------------------------------
select tests.act_as('jordan');
insert into tests.ids select 'circle_a', id from public.create_circle('Jordan''s circle');
insert into tests.vals select 'code_a', code from public.create_invitation(tests.id('circle_a'));
insert into tests.vals select 'token_a', token from public.create_invitation(tests.id('circle_a'));
select tests.ok(tests.val('code_a') ~ '^[A-HJ-NP-Z2-9]{8}$', 'invite code is 8 characters without look-alikes');
select tests.ok(length(tests.val('token_a')) = 32, 'invite link token is 128-bit');

select tests.act_as('maya');
insert into tests.ids select 'circle_b', id from public.create_circle('Maya''s circle');
insert into tests.vals select 'code_b', code from public.create_invitation(tests.id('circle_b'));

-- Joining creates a pending request that sees nothing.
select tests.act_as('mom');
select tests.eq((select count(*) from public.redeem_invitation(tests.val('code_a')) where status = 'pending'), 1, 'redeeming a code creates a pending request');
select tests.eq((select count(*) from public.circle_members where circle_id = tests.id('circle_a') and user_id <> auth.uid()), 0, 'pending member cannot see other members');
select tests.fails($$select public.create_invitation(tests.id('circle_a'))$$, 'pending member cannot create invitations');
select tests.eq((select count(*) from public.redeem_invitation(lower(tests.val('code_b')))), 1, 'codes work in lower case');

select tests.act_as('dad');
select tests.eq((select count(*) from public.redeem_invitation(tests.val('token_a'))), 1, 'link token works');
select tests.act_as('pat');
select tests.eq((select count(*) from public.redeem_invitation(tests.val('code_a'))), 1, 'pat requests to join');
select tests.act_as('riley');
select tests.eq((select count(*) from public.redeem_invitation(tests.val('code_a'))), 1, 'riley requests to join');

-- Only admins approve; requesters cannot approve themselves.
select tests.act_as('sam');
select tests.fails($$select public.respond_to_request(tests.id('circle_a'), tests.id('sam'), true)$$, 'stranger cannot approve requests');
select tests.act_as('pat');
select tests.fails($$select public.respond_to_request(tests.id('circle_a'), tests.id('pat'), true)$$, 'requester cannot approve themselves');
update public.circle_members set status = 'active' where user_id = tests.id('pat');
select tests.eq((select count(*) from public.circle_members where user_id = tests.id('pat') and status = 'active'), 0, 'direct update of membership changes nothing');

select tests.act_as('jordan');
select tests.eq((select count(*) from public.circle_members where circle_id = tests.id('circle_a') and status = 'pending'), 4, 'owner sees the four join requests');
select public.respond_to_request(tests.id('circle_a'), tests.id('mom'), true);
select public.respond_to_request(tests.id('circle_a'), tests.id('dad'), true);
select public.respond_to_request(tests.id('circle_a'), tests.id('riley'), true);
select tests.act_as('maya');
select public.respond_to_request(tests.id('circle_b'), tests.id('mom'), true);

select tests.act_as('mom');
select tests.eq((select count(*) from public.circles), 2, 'mom sees both of her kids'' circles');
select tests.fails($$select public.remove_member(tests.id('circle_a'), tests.id('dad'))$$, 'a plain member cannot remove others');
select tests.act_as('jordan');
select tests.fails($$select public.remove_member(tests.id('circle_a'), tests.id('jordan'))$$, 'the owner cannot be removed');
select public.remove_member(tests.id('circle_a'), tests.id('riley'));
select tests.act_as('riley');
select tests.fails($$select public.redeem_invitation(tests.val('code_a'))$$, 'a removed member cannot rejoin with an old code');

-- Strangers see no circles, members or invitations.
select tests.act_as('sam');
select tests.eq((select count(*) from public.circles), 0, 'stranger sees no circles');
select tests.eq((select count(*) from public.circle_members), 0, 'stranger sees no memberships');
select tests.eq((select count(*) from public.invitations), 0, 'stranger sees no invitations');
select tests.eq((select count(*) from public.profiles where id <> auth.uid()), 0, 'stranger sees no profiles');
select tests.act_as('mom');
select tests.eq((select count(*) from public.invitations), 0, 'members who are not admins see no invitations');

-- Expired and revoked invitations fail; guessing is rate limited.
select tests.act_as(null);
update public.invitations set expires_at = now() - interval '1 second' where code = tests.val('code_b');
select tests.act_as('sam');
select tests.eq((select count(*) from public.redeem_invitation(tests.val('code_b')) where status = 'invalid'), 1, 'expired invitation is refused');
do $$ begin
  for i in 1..9 loop
    perform public.redeem_invitation('ZZZZZZZZ');
  end loop;
end $$;
select tests.eq((select count(*) from public.invitation_attempts), 0, 'people cannot read the attempt log');
select tests.fails($$select public.redeem_invitation(tests.val('code_a'))$$, 'the 11th attempt in an hour is refused, even with a valid code');

-- ---------------------------------------------------------------------------
-- Devices: push tokens are private
-- ---------------------------------------------------------------------------
select tests.act_as('jordan');
select public.register_device('ExponentPushToken[jordan-phone]', 'ios');
select public.register_device('ExponentPushToken[jordan-ipad]', 'ios');
select tests.eq((select count(*) from public.devices), 2, 'a person can have several devices');
select tests.act_as('mom');
select tests.eq((select count(*) from public.devices), 0, 'circle members cannot read each other''s push tokens');
select tests.ok(not exists (select 1 from information_schema.columns where table_name = 'profiles' and column_name = 'expo_push_token'), 'profiles no longer hold push tokens');

-- ---------------------------------------------------------------------------
-- Posting rules
-- ---------------------------------------------------------------------------
select tests.act_as('jordan');
select tests.fails($$insert into public.posts (user_id, moment_date) values (auth.uid(), public.local_today())$$, 'posts cannot be inserted directly');
select tests.fails($$insert into public.posts (user_id, moment_date) values (auth.uid(), public.local_today() - 1)$$, 'posts cannot be backdated');
select tests.fails($$select public.publish_post(gen_random_uuid(), 1, 1)$$, 'the app cannot publish a post itself');

select tests.act_as(null);
update public.daily_moments set fires_at = now() + interval '1 hour' where moment_date = public.local_today();
select tests.act_as('jordan');
select tests.fails($$select public.start_post(null)$$, 'cannot post before the moment fires');
select tests.act_as(null);
update public.daily_moments set fires_at = now() - interval '1 minute' where moment_date = public.local_today();

-- A helper that does what the app plus the finish-post function do.
create function tests.post_today(who text) returns uuid language plpgsql as $$
declare s record;
begin
  perform tests.act_as(who);
  select * into s from public.start_post('hi');
  insert into storage.objects (bucket_id, name) values ('moments', s.back_path), ('moments', s.front_path);
  perform tests.act_as(null);
  perform public.publish_post(s.post_id, 1000, 1000);
  return s.post_id;
end $$;

select tests.act_as('jordan');
select tests.fails($$insert into storage.objects (bucket_id, name) values ('moments', auth.uid() || '/random/back.jpg')$$, 'cannot upload outside a draft post');
select tests.fails($$insert into storage.objects (bucket_id, name) values ('moments', tests.id('maya') || '/x/back.jpg')$$, 'cannot upload into someone else''s folder');
select tests.act_as(null);

insert into tests.ids values ('post_jordan', tests.post_today('jordan'));
insert into tests.ids values ('post_maya', tests.post_today('maya'));

select tests.act_as('jordan');
select tests.fails($$select public.start_post(null)$$, 'cannot post twice in one day');
select tests.fails($$insert into storage.objects (bucket_id, name) values ('moments', auth.uid() || '/' || tests.id('post_jordan') || '/back2.jpg')$$, 'cannot add files to a published post');
select tests.eq((select count(*) from storage.objects where name like auth.uid() || '/%' and name like '%back.jpg'), 1, 'jordan sees his own photo files');

-- ---------------------------------------------------------------------------
-- The lock: nothing from family until you post today
-- ---------------------------------------------------------------------------
select tests.act_as('mom');
select tests.eq((select count(*) from public.posts where moment_date = public.local_today()), 0, 'before posting, mom sees no posts');
select tests.eq((select count(*) from public.photos), 0, 'before posting, mom sees no photo records');
select tests.eq((select count(*) from storage.objects), 0, 'before posting, mom can read no photo files');
select tests.fails($$insert into public.reactions (post_id, user_id, emoji) values (tests.id('post_jordan'), auth.uid(), '❤️')$$, 'before posting, mom cannot react');
select tests.act_as(null);
insert into tests.ids values ('post_mom', tests.post_today('mom'));
select tests.act_as('mom');
select tests.eq((select count(*) from public.posts where moment_date = public.local_today()), 3, 'after posting, mom sees both kids and herself');
select tests.eq((select count(*) from storage.objects), 6, 'after posting, mom can read all six photo files');
insert into public.reactions (post_id, user_id, emoji) values (tests.id('post_jordan'), auth.uid(), '❤️');
select tests.eq((select count(*) from public.posts where moment_date = public.local_today() - 1), 0, 'posting today does not unlock yesterday');

select tests.act_as('maya');
select tests.eq((select count(*) from public.posts), 2, 'maya sees herself and mom, not her brother''s circle');
select tests.eq((select count(*) from public.reactions), 0, 'maya cannot see reactions on posts she cannot see');

-- Dad, pending Pat, removed Riley and stranger Sam all post, then look.
select tests.act_as(null);
select tests.post_today('dad');
select tests.post_today('pat');
select tests.post_today('riley');
select tests.post_today('sam');

select tests.act_as('dad');
select tests.eq((select count(*) from public.posts), 3, 'dad sees jordan, mom and himself, not maya');
select tests.ok(not exists (select 1 from public.posts where user_id = tests.id('maya')), 'dad never sees maya''s post');
select tests.act_as('pat');
select tests.eq((select count(*) from public.posts), 1, 'a pending member sees only their own post');
select tests.eq((select count(*) from storage.objects), 2, 'a pending member reads only their own files');
select tests.act_as('riley');
select tests.eq((select count(*) from public.posts), 1, 'a removed member sees only their own post');
select tests.act_as('sam');
select tests.eq((select count(*) from public.posts), 1, 'a stranger sees only their own post');
select tests.eq((select count(*) from public.photos), 2, 'a stranger sees only their own photo records');
select tests.eq((select count(*) from storage.objects), 2, 'a stranger reads only their own files');
select tests.eq((select count(*) from storage.objects where name like tests.id('jordan') || '/%'), 0, 'guessing another family''s file path returns nothing');
select tests.fails($$insert into public.reactions (post_id, user_id, emoji) values (tests.id('post_jordan'), auth.uid(), '😂')$$, 'a stranger cannot react to another family''s post by id');
select tests.eq((select count(*) from public.reactions), 0, 'a stranger sees no reactions');
select tests.eq((select count(*) from public.profiles), 1, 'a stranger sees only their own profile');

-- Removing someone cuts off access immediately.
select tests.act_as('jordan');
select public.remove_member(tests.id('circle_a'), tests.id('dad'));
select tests.act_as('dad');
select tests.eq((select count(*) from public.posts), 1, 'after removal, dad sees only his own post');
select tests.eq((select count(*) from storage.objects), 2, 'after removal, dad reads only his own files');

-- The owner cannot leave without handing the circle over.
select tests.act_as('jordan');
delete from public.circle_members where user_id = auth.uid();
select tests.eq((select count(*) from public.circle_members where user_id = auth.uid() and status = 'active'), 1, 'the owner cannot leave their own circle');

-- Files cannot be overwritten or deleted from the app.
update storage.objects set name = name || '.bak' where name like auth.uid() || '/%';
delete from storage.objects where name like auth.uid() || '/%';
select tests.eq((select count(*) from storage.objects where name like auth.uid() || '/%' and name not like '%.bak'), 2, 'photo files cannot be changed or deleted from the app');

-- Streaks count published posts only.
select tests.act_as(null);
select tests.eq(public.user_streak(tests.id('jordan')), 1, 'streak counts today''s published post');

select format('PASSED: %s checks', count(*)) from tests.results;
