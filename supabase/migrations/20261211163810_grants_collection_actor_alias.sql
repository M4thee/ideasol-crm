create or replace function public.receive_grant_staff_upload(p_id uuid,p_case_id uuid,p_actor uuid,p_sha256 text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare c public.grant_cases; p public.grant_portals; u public.grant_portal_uploads; expected_source text;
begin
 if p_sha256 is null or p_sha256 !~ '^[a-f0-9]{64}$' then return false; end if;
 if not exists(select 1 from public.profiles profile_actor join public.user_permissions a on a.user_id=profile_actor.id
  where profile_actor.id=p_actor and profile_actor.is_active is not false and a.grants) then return false; end if;
 select * into c from public.grant_cases where id=p_case_id for update;
 if not found or (c.lock_id is not null and c.lock_until>now()) then return false; end if;
 select * into u from public.grant_portal_uploads where id=p_id and case_id=p_case_id for update;
 if not found or u.upload_source<>'staff' or u.uploaded_by is distinct from p_actor or u.source_version is distinct from c.version then return false; end if;
 if u.path<>p_case_id::text||'/'||u.document_id||'/'||p_id::text||'.pdf' then return false; end if;
 if u.document_id in ('invoices','payments','osd','photos','bank') then
  select * into p from public.grant_portals where case_id=p_case_id for share;
  if p.case_id is not null and u.document_id=any(p.client_document_requests)
   and (p.mode='collection' or p.version=c.version) then
   expected_source=coalesce(p.additional_source_hashes->>u.document_id,
    encode(sha256(convert_to('grant-client-document:'||p_case_id::text||':'||p.version::text||':'||p.supporting_revision::text||':'||u.document_id,'UTF8')),'hex'));
   if p.mode='collection' and (not p.active or p.expires_at<=now()) then return false; end if;
   if p.mode<>'collection' and c.generated_version is distinct from c.version then return false; end if;
  else
   if c.generated_version is distinct from c.version or not (u.document_id=any(c.client_document_requests)) then return false; end if;
   expected_source=encode(sha256(convert_to('grant-client-document:'||p_case_id::text||':'||c.version::text||':'||c.supporting_revision::text||':'||u.document_id,'UTF8')),'hex');
  end if;
  if u.verification_status<>'not_required' then return false; end if;
  if u.source_sha256<>expected_source then return false; end if;
 else
  if c.generated_version is distinct from c.version then return false; end if;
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

