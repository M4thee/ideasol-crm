begin;
-- Staff can record returns for a generated package, including older OneDrive processes.
-- Storage and table access remain service-only; staff routes recheck grants + client access.
alter table public.grant_portal_uploads
 drop constraint grant_portal_uploads_case_id_fkey,
 add constraint grant_portal_uploads_case_id_fkey foreign key(case_id) references public.grant_cases(id),
 add column upload_source text not null default 'client' check (upload_source in ('client','staff')),
 add column uploaded_by uuid,
 add column uploaded_by_name text check (length(uploaded_by_name)<=160),
 add column source_version integer,
 add constraint grant_upload_actor_check check (
  (upload_source='client' and uploaded_by is null and uploaded_by_name is null and source_version is null)
  or (upload_source='staff' and uploaded_by is not null and uploaded_by_name is not null and source_version is not null and source_version>0)
 );

create function public.receive_grant_staff_upload(p_id uuid,p_case_id uuid,p_actor uuid,p_sha256 text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare c public.grant_cases; u public.grant_portal_uploads; expected_source text;
begin
 if p_sha256 is null or p_sha256 !~ '^[a-f0-9]{64}$' then return false; end if;
 if not exists(select 1 from public.profiles p join public.user_permissions a on a.user_id=p.id
  where p.id=p_actor and p.is_active is not false and a.grants) then return false; end if;
 select * into c from public.grant_cases where id=p_case_id for update;
 if not found or c.generated_version is distinct from c.version or (c.lock_id is not null and c.lock_until>now()) then return false; end if;
 select * into u from public.grant_portal_uploads where id=p_id and case_id=p_case_id for update;
 if not found or u.upload_source<>'staff' or u.uploaded_by is distinct from p_actor or u.source_version is distinct from c.version then return false; end if;
 if u.path<>p_case_id::text||'/'||u.document_id||'/'||p_id::text||'.pdf' then return false; end if;
 if u.document_id in ('invoices','payments','osd','photos','bank') then
  if u.verification_status<>'not_required' or not (u.document_id=any(c.client_document_requests)) then return false; end if;
  expected_source=encode(sha256(convert_to('grant-client-document:'||p_case_id::text||':'||c.version::text||':'||c.supporting_revision::text||':'||u.document_id,'UTF8')),'hex');
  if u.source_sha256<>expected_source then return false; end if;
 else
  if u.source_sha256=p_sha256 then return false; end if;
  if not exists(select 1 from jsonb_array_elements(c.documents) d where d->>'id'=u.document_id and d->>'sha256'=u.source_sha256) then return false; end if;
 end if;
 if u.received_at is not null then return u.sha256=p_sha256; end if;
 if u.expires_at<=now() then return false; end if;
 update public.grant_portal_uploads set sha256=p_sha256,received_at=now() where id=p_id and case_id=p_case_id;
 return true;
end;
$$;
revoke all on function public.receive_grant_staff_upload(uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.receive_grant_staff_upload(uuid,uuid,uuid,text) to service_role;

create or replace function public.receive_grant_portal_upload(p_id uuid,p_case_id uuid,p_sha256 text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare c public.grant_cases; p public.grant_portals; u public.grant_portal_uploads; expected_source text;
begin
 if p_sha256 is null or p_sha256 !~ '^[a-f0-9]{64}$' then return false; end if;
 select * into c from public.grant_cases where id=p_case_id for update;
 if not found or (c.lock_id is not null and c.lock_until>now()) then return false; end if;
 select * into p from public.grant_portals where case_id=p_case_id for share;
 if not found or not p.active or p.expires_at<=now() or c.version<>p.version or c.generated_version is distinct from p.version then return false; end if;
 select * into u from public.grant_portal_uploads where id=p_id and case_id=p_case_id for update;
 if not found or u.upload_source<>'client' then return false; end if;
 if u.path<>p_case_id::text||'/'||u.document_id||'/'||p_id::text||'.pdf' then return false; end if;
 if u.document_id in ('invoices','payments','osd','photos','bank') then
  if u.verification_status<>'not_required' or p.supporting_revision<>c.supporting_revision
   or not (u.document_id=any(p.client_document_requests)) or not (u.document_id=any(c.client_document_requests)) then return false; end if;
  expected_source=encode(sha256(convert_to('grant-client-document:'||p_case_id::text||':'||p.version::text||':'||p.supporting_revision::text||':'||u.document_id,'UTF8')),'hex');
  if u.source_sha256<>expected_source then return false; end if;
 else
  if u.source_sha256=p_sha256 then return false; end if;
  if not exists(select 1 from jsonb_array_elements(p.documents) d where d->>'id'=u.document_id and d->>'sha256'=u.source_sha256) then return false; end if;
  if not exists(select 1 from jsonb_array_elements(c.documents) d where d->>'id'=u.document_id and d->>'sha256'=u.source_sha256) then return false; end if;
 end if;
 if u.received_at is not null then return u.sha256=p_sha256; end if;
 if u.expires_at<=now() then return false; end if;
 update public.grant_portal_uploads set sha256=p_sha256,received_at=now() where id=p_id and case_id=p_case_id;
 return true;
end;
$$;
revoke all on function public.receive_grant_portal_upload(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.receive_grant_portal_upload(uuid,uuid,text) to service_role;
commit;
