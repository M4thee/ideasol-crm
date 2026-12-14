-- Test-only, private to the organizer. Never used by installation orders or reminders.
create table public.installation_scheduling_trials (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references public.sales(id) on delete cascade,
  organizer_id uuid not null references public.profiles(id) on delete cascade,
  revision integer not null default 1 check (revision > 0),
  spec jsonb not null check (jsonb_typeof(spec) = 'object'),
  invitations jsonb not null check (jsonb_typeof(invitations) = 'array' and jsonb_array_length(invitations) > 0),
  choice jsonb check (jsonb_typeof(choice) = 'object'),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '7 days'),
  unique (sale_id, organizer_id)
);
create index installation_scheduling_trials_organizer_idx on public.installation_scheduling_trials(organizer_id);
alter table public.installation_scheduling_trials enable row level security;
revoke all on public.installation_scheduling_trials from public, anon, authenticated;
grant select,insert,update,delete on public.installation_scheduling_trials to service_role;
