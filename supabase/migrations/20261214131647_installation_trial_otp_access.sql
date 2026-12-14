-- Retain the legacy column for rolling deployments. NULL also closes the old unauthenticated route.
alter table public.installation_scheduling_trials
  alter column expires_at drop default,
  alter column expires_at drop not null,
  add column access_state jsonb not null default '{}'::jsonb check (jsonb_typeof(access_state)='object'),
  add column access_revision integer not null default 0 check (access_revision >= 0);
update public.installation_scheduling_trials set expires_at = null where expires_at is not null;
