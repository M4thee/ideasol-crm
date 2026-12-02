create table public.grant_attorneys (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 100),
  email text not null check (char_length(email) between 3 and 254),
  pesel text not null unique check (pesel ~ '^[0-9]{11}$'),
  is_active boolean not null default true,
  revision integer not null default 1 check (revision > 0),
  created_by uuid references auth.users(id),
  updated_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.grant_attorneys enable row level security;
revoke all on public.grant_attorneys from anon, authenticated;
grant all on public.grant_attorneys to service_role;
comment on table public.grant_attorneys is 'Service-only attorney directory. Admin manages records; grant editors read active attorneys through authorized routes.';
