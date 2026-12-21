-- One company for this CRM. Changes use compare-and-swap on revision.
create table public.accounting_wfirma_connection (
    singleton boolean primary key default true check (singleton),
    revision uuid not null default gen_random_uuid(),
    method text check (method in ('keys','oauth')),
    company_id text check (company_id ~ '^[1-9][0-9]{0,17}$'),
    company_name text,
    sealed text,
    verified_at timestamptz,
    expires_at timestamptz,
    checked_at timestamptz,
    last_error text check (last_error in ('denied','company','unavailable','expired')),
    changed_by uuid,
    constraint wfirma_complete check (
        (method is null and company_id is null and company_name is null and sealed is null
         and verified_at is null and expires_at is null and checked_at is null and last_error is null)
        or
        (method is not null and company_id is not null and company_name is not null and sealed is not null
         and verified_at is not null and checked_at is not null)
    )
);
alter table public.accounting_wfirma_connection enable row level security;
revoke all on public.accounting_wfirma_connection from public, anon, authenticated, service_role;
grant select, update on public.accounting_wfirma_connection to service_role;
create policy wfirma_server_only on public.accounting_wfirma_connection
    as restrictive for all to anon, authenticated using (false) with check (false);
insert into public.accounting_wfirma_connection (singleton) values (true);
