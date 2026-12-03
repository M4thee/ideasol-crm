-- Synthetic cases are rolled back; existing client data and messages are untouched.
begin;
do $$
declare cl uuid; a uuid; b uuid; actor uuid;
begin
  select id into cl from public.clients limit 1;
  select id into actor from public.profiles limit 1;
  if cl is null then raise exception 'A client is needed for the isolated fixture'; end if;
  insert into public.grant_cases(client_id,program,data,storage_layout,created_by,updated_by)
    values(cl,'pme2','{"firstName":"TEST","lastName":"PROCES A"}',2,actor,actor) returning id into a;
  insert into public.grant_cases(client_id,program,data,storage_layout,created_by,updated_by)
    values(cl,'pme2','{"firstName":"TEST","lastName":"PROCES B"}',2,actor,actor) returning id into b;
  if a = b or (select count(*) from public.grant_case_progress where case_id in (a,b)) <> 2 then
    raise exception 'Processes need separate progress records';
  end if;
  update public.grant_case_progress set technical_number='TEST/A' where case_id=a;
  if (select technical_number from public.grant_case_progress where case_id=b) <> '' then
    raise exception 'Progress leaked between processes';
  end if;
  update public.grant_cases set completed_at=now() where id in (a,b);
  update public.grant_cases set supporting_documents='[{"kind":"invoices"}]',supporting_revision=1 where id=a;
  if (select completed_at from public.grant_cases where id=a) is not null then
    raise exception 'Changed attachments still marked complete';
  end if;
  if (select completed_at from public.grant_cases where id=b) is null then
    raise exception 'Another process was invalidated';
  end if;
  update public.grant_cases set completed_at=now() where id=a;
  update public.grant_cases set supporting_documents='[]',supporting_revision=2 where id=a;
  if (select completed_at from public.grant_cases where id=a) is not null then
    raise exception 'Clearing files must require completing again';
  end if;
  update public.grant_cases set completed_at=now() where id=a;
  update public.grant_cases set data=data || '{"firstName":"CHANGED"}', version=version+1 where id=a;
  if (select completed_at from public.grant_cases where id=a) is not null then
    raise exception 'Changed data still marked complete';
  end if;
  update public.grant_cases set completed_at=now() where id=a;
  update public.grant_cases set documents='[{"id":"replacement"}]' where id=a;
  if (select completed_at from public.grant_cases where id=a) is not null then
    raise exception 'Changed generated documents still marked complete';
  end if;
  update public.grant_cases set completed_at=now() where id=a;
  update public.grant_cases set lock_id=gen_random_uuid(),lock_until=now() + interval '1 minute' where id=a;
  if (select completed_at from public.grant_cases where id=a) is null then
    raise exception 'Unrelated lock update invalidated completion';
  end if;
end $$;
rollback;
select 'PASS: multiple independent processes, completion invalidation, separate registration; all fixtures rolled back' as result;
