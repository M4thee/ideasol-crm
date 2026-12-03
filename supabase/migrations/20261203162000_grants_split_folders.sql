begin;
-- Every existing case, including a draft without documents, keeps layout 1.
-- The new application explicitly inserts layout 2; old deployments stay safe.
alter table public.grant_cases
  add column storage_layout smallint not null default 1
  check (storage_layout in (1, 2));

alter table public.grant_deliveries
  add column case_folder_id text,
  add column internal_folder_id text,
  add column internal_uploaded_files jsonb not null default '{}'::jsonb
  check (jsonb_typeof(internal_uploaded_files) = 'object');

create function public.keep_grant_storage_layout()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.storage_layout is distinct from old.storage_layout then
    raise exception 'An existing grant case must retain its folder layout';
  end if;
  return new;
end;
$$;
revoke all on function public.keep_grant_storage_layout() from public;
create trigger keep_grant_storage_layout
before update of storage_layout on public.grant_cases
for each row execute function public.keep_grant_storage_layout();
commit;
