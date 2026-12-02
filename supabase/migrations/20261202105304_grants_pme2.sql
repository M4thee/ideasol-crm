begin;
alter table public.user_permissions add column if not exists grants boolean not null default false;
comment on column public.user_permissions.grants is 'Dostęp do zakładki Dotacje i obsługi dokumentów dotacyjnych';
-- Administrators can configure access; existing roles are otherwise unchanged.
insert into public.user_permissions (user_id, grants)
select id, true from public.profiles where role = 'admin'
on conflict (user_id) do update set grants = true;

create table public.grant_cases (
 id uuid primary key default gen_random_uuid(),
 client_id uuid not null references public.clients(id),
 source_sale_id uuid references public.sales(id),
 source_meta jsonb not null default '{}'::jsonb,
 program text not null check (program = 'pme2'),
 data jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object'),
 version integer not null default 1 check (version > 0),
 generated_version integer,
 status text not null default 'draft' check (status in ('draft','ready','sending','sent','attention')),
 documents jsonb not null default '[]'::jsonb,
 created_by uuid not null references public.profiles(id),
 updated_by uuid not null references public.profiles(id),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 lock_id uuid,
 lock_until timestamptz,
 unique(client_id, program)
);
create index grant_cases_source_sale_idx on public.grant_cases(source_sale_id);
create index grant_cases_updated_at_idx on public.grant_cases(updated_at desc);
create index grant_cases_created_by_idx on public.grant_cases(created_by);
create index grant_cases_updated_by_idx on public.grant_cases(updated_by);
alter table public.grant_cases enable row level security;
revoke all on public.grant_cases from anon, authenticated;
grant select on public.grant_cases to authenticated;
grant all on public.grant_cases to service_role;
create policy grants_read on public.grant_cases for select to authenticated using (
 exists(select 1 from public.user_permissions p where p.user_id = (select auth.uid()) and p.grants)
 and exists(select 1 from public.profiles p where p.id = (select auth.uid()) and p.is_active is not false)
 and exists(select 1 from public.clients c where c.id = client_id)
 and (source_sale_id is null or exists(select 1 from public.sales s where s.id = source_sale_id))
);

-- No direct browser access: includes encrypted sharing credentials and delivery checkpoints.
create table public.grant_deliveries (
 case_id uuid primary key references public.grant_cases(id),
 version integer not null,
 drive_id text,
 folder_id text,
 folder_name text,
 link_id text,
 encrypted_secret text,
 uploaded boolean not null default false,
 email_state text not null default 'new' check (email_state in ('new','pending','sent','uncertain')),
 sms_state text not null default 'new' check (sms_state in ('new','pending','sent','uncertain')),
 email_provider_id text,
 sms_provider_id text,
 email_sent_at timestamptz,
 sms_sent_at timestamptz,
 last_error text,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
alter table public.grant_deliveries enable row level security;
revoke all on public.grant_deliveries from anon, authenticated;
grant all on public.grant_deliveries to service_role;

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('grant-documents','grant-documents',false,10485760,array['application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/pdf'])
on conflict (id) do nothing;
-- Service-only bucket. Downloads go through an API with current permission and client access checks.
commit;
