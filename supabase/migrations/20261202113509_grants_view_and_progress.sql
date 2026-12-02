begin;
alter table public.user_permissions add column grants_view boolean not null default false;
comment on column public.user_permissions.grants is 'Dotacje — edycja, pełne dane i dokumenty (obejmuje podgląd)';
comment on column public.user_permissions.grants_view is 'Dotacje — wyłącznie status wniosku, daty i numery';

-- Keep sensitive case data under the existing editor-only RLS policy.
-- The viewer table deliberately contains no amounts, form data, documents or delivery links.
create table public.grant_case_progress (
 case_id uuid primary key references public.grant_cases(id) on delete cascade,
 client_id uuid not null references public.clients(id),
 source_sale_id uuid references public.sales(id),
 program text not null check (program = 'pme2'),
 client_name text not null,
 registration_status text not null default 'in_progress' check (registration_status in ('in_progress','registered','submitted')),
 registered_at timestamptz,
 submitted_at timestamptz,
 technical_number text not null default '' check (length(technical_number) <= 120),
 program_number text not null default '' check (length(program_number) <= 120),
 revision integer not null default 1 check (revision > 0),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 check (registration_status <> 'registered' or registered_at is not null),
 check (registration_status <> 'submitted' or submitted_at is not null),
 check (submitted_at is null or registered_at is null or submitted_at >= registered_at),
 check (registration_status <> 'in_progress' or (registered_at is null and submitted_at is null)),
 check (registration_status <> 'registered' or submitted_at is null)
);
create index grant_case_progress_client_idx on public.grant_case_progress(client_id);
create index grant_case_progress_sale_idx on public.grant_case_progress(source_sale_id);
alter table public.grant_case_progress enable row level security;
revoke all on public.grant_case_progress from public, anon, authenticated;
grant select on public.grant_case_progress to authenticated;
grant all on public.grant_case_progress to service_role;
create policy grants_progress_read on public.grant_case_progress for select to authenticated using (
 exists(select 1 from public.user_permissions p where p.user_id = (select auth.uid()) and (p.grants or p.grants_view))
 and exists(select 1 from public.profiles p where p.id = (select auth.uid()) and p.is_active is not false)
 and exists(select 1 from public.clients c where c.id = client_id)
 and (source_sale_id is null or exists(select 1 from public.sales s where s.id = source_sale_id))
);

-- Case writes are server-only. Invoker trigger synchronizes identity/access scope atomically.
create schema if not exists private;
create function private.sync_grant_case_progress() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
 insert into public.grant_case_progress(case_id, client_id, source_sale_id, program, client_name, created_at)
 values (new.id, new.client_id, new.source_sale_id, new.program,
   btrim(coalesce(new.data->>'firstName','') || ' ' || coalesce(new.data->>'lastName','')), new.created_at)
 on conflict (case_id) do update set
   client_id = excluded.client_id, source_sale_id = excluded.source_sale_id,
   client_name = excluded.client_name, program = excluded.program;
 return new;
end;
$$;
revoke all on function private.sync_grant_case_progress() from public, anon, authenticated;
grant execute on function private.sync_grant_case_progress() to service_role;
create trigger sync_grant_case_progress after insert or update of data, client_id, source_sale_id, program
 on public.grant_cases for each row execute function private.sync_grant_case_progress();
insert into public.grant_case_progress(case_id, client_id, source_sale_id, program, client_name, created_at)
 select id, client_id, source_sale_id, program,
 btrim(coalesce(data->>'firstName','') || ' ' || coalesce(data->>'lastName','')), created_at
 from public.grant_cases;
commit;
