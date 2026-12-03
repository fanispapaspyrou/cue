-- Phase 5a: hosted read-only tables behind @aueb.gr RLS, before-user-created auth hook,
-- explicit Data API grants, and self-service account deletion RPC.

-- Helper: true only for a valid @aueb.gr email address (case-insensitive).
create or replace function public.is_aueb_email(email text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select email is not null and lower(btrim(email)) ~ '^[^@\s]+@aueb\.gr$';
$$;

revoke all on function public.is_aueb_email(text) from public, anon;
grant execute on function public.is_aueb_email(text) to authenticated, service_role, supabase_auth_admin;

-- True only for the signed-in user when their account still exists, its email is confirmed and
-- it is an @aueb.gr address. Reads auth.users, not the JWT's email claim: a token outlives a
-- deleted account by up to an hour, and an unconfirmed sign-up proves nothing.
create or replace function public.is_aueb_member()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from auth.users u
    where u.id = auth.uid()
      and u.email_confirmed_at is not null
      and u.deleted_at is null
      and public.is_aueb_email(u.email)
  );
$$;

revoke all on function public.is_aueb_member() from public, anon;
grant execute on function public.is_aueb_member() to authenticated;

-- Tables matching the `/api/*` response shapes from `cue serve`.

create table public.courses (
  id integer primary key,
  shortname text not null default '',
  fullname text not null default '',
  generated text not null default '',
  academic_year text,
  errors jsonb not null default '[]'::jsonb,
  open_questions jsonb not null default '[]'::jsonb,
  models jsonb,
  prompt_version integer,
  quotes jsonb
);

create table public.projects (
  id text primary key,
  course_id integer not null references public.courses(id) on delete cascade,
  position integer not null default 0,
  title text not null,
  kind text not null,
  summary text not null default '',
  instructions jsonb not null default '[]'::jsonb,
  deliverables jsonb not null default '[]'::jsonb,
  deadlines jsonb not null default '[]'::jsonb,
  rules jsonb not null default '[]'::jsonb,
  grading jsonb not null default '[]'::jsonb,
  conflicts jsonb not null default '[]'::jsonb
);

create index projects_course_position_idx on public.projects (course_id, position);

create table public.changes (
  id text not null,
  course_id integer not null references public.courses(id) on delete cascade,
  course_shortname text not null default '',
  project_id text,
  detected timestamptz not null,
  category text not null,
  kind text not null,
  title text not null default '',
  summary text not null default '',
  source jsonb not null default '{}'::jsonb,
  before jsonb,
  after jsonb,
  primary key (course_id, id)
);

create index changes_detected_idx on public.changes (detected desc);
create index changes_course_detected_idx on public.changes (course_id, detected desc);

create table public.status (
  id integer primary key default 1 check (id = 1),
  last_check timestamptz,
  last_full_fetch timestamptz,
  last_attempt timestamptz,
  last_result text,
  last_error text,
  pending_extract jsonb not null default '[]'::jsonb
);

create table public.events (
  id text primary key,
  title text not null,
  summary text not null default '',
  starts text not null,
  ends text,
  place text not null default '',
  price text not null default '',
  url text not null default '',
  announced bigint not null default 0
);

create table public.hackathons (
  id text primary key,
  title text not null,
  summary text not null default '',
  apply_by text,
  starts text not null,
  ends text,
  place text not null default '',
  team text not null default '',
  prize text not null default '',
  url text not null default '',
  announced bigint not null default 0
);

-- Explicit schema & table grants (Data API does not auto-grant new tables).
-- Nothing to anon; SELECT only to authenticated; full CRUD to service_role.

grant usage on schema public to authenticated, service_role, supabase_auth_admin;

revoke all on table
  public.courses,
  public.projects,
  public.changes,
  public.status,
  public.events,
  public.hackathons
from public, anon, authenticated;

grant select on table
  public.courses,
  public.projects,
  public.changes,
  public.status,
  public.events,
  public.hackathons
to authenticated;

grant select, insert, update, delete on table
  public.courses,
  public.projects,
  public.changes,
  public.status,
  public.events,
  public.hackathons
to service_role;

-- Row-level security: SELECT only for authenticated @aueb.gr users; no client writes.

alter table public.courses enable row level security;
alter table public.projects enable row level security;
alter table public.changes enable row level security;
alter table public.status enable row level security;
alter table public.events enable row level security;
alter table public.hackathons enable row level security;

create policy "aueb_select_courses"
  on public.courses
  for select
  to authenticated
  using ((select public.is_aueb_member()));

create policy "aueb_select_projects"
  on public.projects
  for select
  to authenticated
  using ((select public.is_aueb_member()));

create policy "aueb_select_changes"
  on public.changes
  for select
  to authenticated
  using ((select public.is_aueb_member()));

create policy "aueb_select_status"
  on public.status
  for select
  to authenticated
  using ((select public.is_aueb_member()));

create policy "aueb_select_events"
  on public.events
  for select
  to authenticated
  using ((select public.is_aueb_member()));

create policy "aueb_select_hackathons"
  on public.hackathons
  for select
  to authenticated
  using ((select public.is_aueb_member()));

-- Before User Created Auth Hook: reject any sign-up whose email does not end in @aueb.gr.
create or replace function public.hook_before_user_created(event jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  user_email text := event -> 'user' ->> 'email';
begin
  if public.is_aueb_email(user_email) then
    return '{}'::jsonb;
  end if;
  return jsonb_build_object(
    'error',
    jsonb_build_object(
      'http_code', 403,
      'message', 'Only @aueb.gr email addresses are allowed.'
    )
  );
end;
$$;

revoke all on function public.hook_before_user_created(jsonb) from public, anon, authenticated;
grant execute on function public.hook_before_user_created(jsonb) to supabase_auth_admin;

-- Self-service account deletion RPC called by DELETE /api/me with the user's own JWT.
-- Allows Vercel to delete the signed-in user without holding SUPABASE_SECRET_KEY.
create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  delete from auth.users where id = uid;
end;
$$;

revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
