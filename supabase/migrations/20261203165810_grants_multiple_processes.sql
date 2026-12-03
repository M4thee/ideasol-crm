begin;
alter table public.grant_cases drop constraint grant_cases_client_id_program_key;
create index grant_cases_client_program_created_idx
  on public.grant_cases(client_id, program, created_at desc);
alter table public.grant_cases add column completed_at timestamptz;

-- Completion belongs to this exact set of data and files, not just the case ID.
create function private.invalidate_grant_completion() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if new.data is distinct from old.data
     or new.documents is distinct from old.documents
     or new.version is distinct from old.version
     or new.supporting_documents is distinct from old.supporting_documents
     or new.supporting_revision is distinct from old.supporting_revision then
    new.completed_at := null;
  end if;
  return new;
end;
$$;
revoke all on function private.invalidate_grant_completion() from public, anon, authenticated;
grant execute on function private.invalidate_grant_completion() to service_role;
create trigger invalidate_grant_completion
before update of data, documents, version, supporting_documents, supporting_revision
on public.grant_cases for each row execute function private.invalidate_grant_completion();
commit;
