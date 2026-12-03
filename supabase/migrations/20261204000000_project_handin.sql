-- Prompt version 2: why a project is listed (hand-in proof) and whether it is required.
-- Table grants and RLS policies from phase5a cover the new columns.
alter table public.projects
  add column handin jsonb not null default '[]'::jsonb,
  add column obligation text not null default 'unclear'
    check (obligation in ('required', 'optional', 'unclear')),
  add column obligation_basis jsonb not null default '[]'::jsonb;
