-- Service-only, encrypted credentials and single-use OAuth attempts for Dotacje.
create table public.grant_microsoft_connections (
  id text primary key check (id = 'onedrive'),
  encrypted_refresh_token text not null,
  account_label text not null,
  connected_by uuid not null references auth.users(id),
  updated_at timestamptz not null default now()
);
create table public.grant_microsoft_oauth_states (
  state_hash text primary key,
  actor_id uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null
);
alter table public.grant_microsoft_connections enable row level security;
alter table public.grant_microsoft_oauth_states enable row level security;
revoke all on public.grant_microsoft_connections, public.grant_microsoft_oauth_states from public, anon, authenticated;
grant select, insert, update, delete on public.grant_microsoft_connections, public.grant_microsoft_oauth_states to service_role;
