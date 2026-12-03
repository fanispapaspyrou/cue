-- pgTAP test for Phase 5a: RLS, explicit grants, before-user-created hook, and delete_my_account.
-- Run with: supabase test db

begin;

select plan(39);

-- Seed one row in every table (runs as postgres).
insert into public.courses (id, shortname, fullname, generated, errors, open_questions)
values (47, 'InfIntro', 'Εισαγωγή στην Πληροφορική', '2026-12-03T10:00:00+00:00', '[]'::jsonb, '[]'::jsonb);

insert into public.projects (id, course_id, position, title, kind, summary)
values ('a1b2c3d4e5f6', 47, 0, 'Εργασία Εξαμήνου', 'group_project', 'Ομαδική εργασία');

insert into public.changes (id, course_id, course_shortname, project_id, detected, category, kind, title)
values ('chg-1', 47, 'InfIntro', 'a1b2c3d4e5f6', '2026-12-03T10:00:00+00:00', 'project', 'deadline_moved', 'Προθεσμία');

insert into public.status (id, last_check, last_attempt, last_result)
values (1, '2026-12-03T10:00:00+00:00', '2026-12-03T10:00:00+00:00', 'ok');

insert into public.events (id, title, starts)
values ('ev-1', 'Ομιλία', '2026-12-10T18:00');

insert into public.hackathons (id, title, starts)
values ('hack-1', 'Athens Hack', '2026-12-15T09:00');

-- Accounts the policies look up in auth.users (confirmed unless noted).
insert into auth.users (id, email, aud, role, email_confirmed_at, created_at, updated_at) values
  ('00000000-0000-0000-0000-000000000001', 'outsider@gmail.com', 'authenticated', 'authenticated', now(), now(), now()),
  ('00000000-0000-0000-0000-000000000002', 'fake@notaueb.gr', 'authenticated', 'authenticated', now(), now(), now()),
  ('00000000-0000-0000-0000-000000000003', 'user@sub.aueb.gr', 'authenticated', 'authenticated', now(), now(), now()),
  ('00000000-0000-0000-0000-000000000010', 'P3000000@AUEB.gr', 'authenticated', 'authenticated', now(), now(), now()),
  ('00000000-0000-0000-0000-000000000020', 'unconfirmed@aueb.gr', 'authenticated', 'authenticated', null, now(), now());

-- 1. Anon role has no SELECT grant on any table (6 tests).
select is(has_table_privilege('anon', 'public.courses', 'SELECT'), false, 'anon cannot select courses');
select is(has_table_privilege('anon', 'public.projects', 'SELECT'), false, 'anon cannot select projects');
select is(has_table_privilege('anon', 'public.changes', 'SELECT'), false, 'anon cannot select changes');
select is(has_table_privilege('anon', 'public.status', 'SELECT'), false, 'anon cannot select status');
select is(has_table_privilege('anon', 'public.events', 'SELECT'), false, 'anon cannot select events');
select is(has_table_privilege('anon', 'public.hackathons', 'SELECT'), false, 'anon cannot select hackathons');

-- Anon query raises permission denied (1 test).
set local role anon;
select throws_ok(
  'select * from public.courses',
  '42501',
  null,
  'anon select on courses raises permission denied'
);
reset role;

-- 2. Authenticated non-@aueb.gr user reads 0 rows from every table (8 tests).
set local role authenticated;
select set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000001","email":"outsider@gmail.com","role":"authenticated"}',
  true
);

select is((select count(*) from public.courses), 0::bigint, 'non-aueb user reads 0 courses');
select is((select count(*) from public.projects), 0::bigint, 'non-aueb user reads 0 projects');
select is((select count(*) from public.changes), 0::bigint, 'non-aueb user reads 0 changes');
select is((select count(*) from public.status), 0::bigint, 'non-aueb user reads 0 status rows');
select is((select count(*) from public.events), 0::bigint, 'non-aueb user reads 0 events');
select is((select count(*) from public.hackathons), 0::bigint, 'non-aueb user reads 0 hackathons');

-- Lookalike and subdomain addresses are also rejected by RLS.
select set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000002","email":"fake@notaueb.gr","role":"authenticated"}',
  true
);
select is((select count(*) from public.courses), 0::bigint, 'lookalike domain reads 0 courses');

select set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000003","email":"user@sub.aueb.gr","role":"authenticated"}',
  true
);
select is((select count(*) from public.courses), 0::bigint, 'subdomain address reads 0 courses');

-- An @aueb.gr claim is not enough: an unconfirmed account and a deleted one (token still
-- valid, no auth.users row) read nothing (2 tests).
select set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000020","email":"unconfirmed@aueb.gr","role":"authenticated"}',
  true
);
select is((select count(*) from public.courses), 0::bigint, 'unconfirmed aueb account reads 0 courses');
select set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000099","email":"gone@aueb.gr","role":"authenticated"}',
  true
);
select is((select count(*) from public.courses), 0::bigint, 'deleted account with a live token reads 0 courses');

-- 3. Authenticated @aueb.gr user reads all 6 tables (6 tests) and cannot write (3 tests).
select set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000010","email":"P3000000@AUEB.gr","role":"authenticated"}',
  true
);

select is((select count(*) from public.courses), 1::bigint, 'aueb user reads courses');
select is((select count(*) from public.projects), 1::bigint, 'aueb user reads projects');
select is((select count(*) from public.changes), 1::bigint, 'aueb user reads changes');
select is((select count(*) from public.status), 1::bigint, 'aueb user reads status');
select is((select count(*) from public.events), 1::bigint, 'aueb user reads events');
select is((select count(*) from public.hackathons), 1::bigint, 'aueb user reads hackathons');

select throws_ok(
  $$insert into public.courses (id, shortname, fullname) values (99, 'X', 'X')$$,
  '42501',
  null,
  'authenticated user cannot insert courses'
);
select throws_ok(
  $$update public.courses set fullname = 'hacked' where id = 47$$,
  '42501',
  null,
  'authenticated user cannot update courses'
);
select throws_ok(
  $$delete from public.courses where id = 47$$,
  '42501',
  null,
  'authenticated user cannot delete courses'
);
reset role;

-- 4. Before User Created hook (6 tests) + privilege check (2 tests).
select is(
  public.hook_before_user_created('{"user":{"email":"p3000000@aueb.gr"}}'::jsonb),
  '{}'::jsonb,
  'hook accepts lowercase @aueb.gr'
);
select is(
  public.hook_before_user_created('{"user":{"email":"P3000000@AUEB.GR"}}'::jsonb),
  '{}'::jsonb,
  'hook accepts uppercase @aueb.gr'
);
select is(
  (public.hook_before_user_created('{"user":{"email":"someone@gmail.com"}}'::jsonb) -> 'error' ->> 'http_code')::int,
  403,
  'hook rejects gmail.com'
);
select is(
  (public.hook_before_user_created('{"user":{"email":"someone@notaueb.gr"}}'::jsonb) -> 'error' ->> 'http_code')::int,
  403,
  'hook rejects lookalike domain'
);
select is(
  (public.hook_before_user_created('{"user":{"email":"someone@dmst.aueb.gr"}}'::jsonb) -> 'error' ->> 'http_code')::int,
  403,
  'hook rejects subdomain'
);
select is(
  (public.hook_before_user_created('{}'::jsonb) -> 'error' ->> 'http_code')::int,
  403,
  'hook rejects missing email'
);
select is(
  has_function_privilege('authenticated', 'public.hook_before_user_created(jsonb)', 'EXECUTE'),
  false,
  'authenticated cannot call auth hook directly'
);
select is(
  has_function_privilege('supabase_auth_admin', 'public.hook_before_user_created(jsonb)', 'EXECUTE'),
  true,
  'supabase_auth_admin can call auth hook'
);

-- 5. delete_my_account() removes the caller from auth.users (5 tests).
select is(
  has_function_privilege('anon', 'public.delete_my_account()', 'EXECUTE'),
  false,
  'anon cannot execute delete_my_account'
);
select is(
  has_function_privilege('authenticated', 'public.delete_my_account()', 'EXECUTE'),
  true,
  'authenticated can execute delete_my_account'
);

insert into auth.users (id, email, aud, role, created_at, updated_at)
values (
  '11111111-1111-1111-1111-111111111111',
  'delete-me@aueb.gr',
  'authenticated',
  'authenticated',
  now(),
  now()
);
insert into auth.users (id, email, aud, role, created_at, updated_at)
values (
  '22222222-2222-2222-2222-222222222222',
  'keep-me@aueb.gr',
  'authenticated',
  'authenticated',
  now(),
  now()
);

set local role authenticated;
select set_config(
  'request.jwt.claims',
  '{"sub":"11111111-1111-1111-1111-111111111111","email":"delete-me@aueb.gr","role":"authenticated"}',
  true
);
select lives_ok('select public.delete_my_account()', 'authenticated user can delete own account');
reset role;

select is(
  (select count(*) from auth.users where id = '11111111-1111-1111-1111-111111111111'),
  0::bigint,
  'caller was removed from auth.users'
);
select is(
  (select count(*) from auth.users where id = '22222222-2222-2222-2222-222222222222'),
  1::bigint,
  'other user was not removed'
);

select * from finish();

rollback;
