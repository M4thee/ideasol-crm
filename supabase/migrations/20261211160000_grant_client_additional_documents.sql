begin;
alter table public.grant_cases add column client_document_requests text[] not null default '{}'
 check (client_document_requests <@ array['invoices','payments','osd','photos','bank']::text[] and cardinality(client_document_requests)<=5 and array_position(client_document_requests,null) is null);
alter table public.grant_portals add column client_document_requests text[] not null default '{}'
 check (client_document_requests <@ array['invoices','payments','osd','photos','bank']::text[] and cardinality(client_document_requests)<=5 and array_position(client_document_requests,null) is null),
 add column supporting_revision integer not null default 0 check (supporting_revision>=0);
alter table public.grant_portal_uploads drop constraint grant_portal_uploads_document_id_check,
 drop constraint grant_portal_uploads_verification_status_check,
 add constraint grant_portal_uploads_document_id_check check (document_id in ('dnsh','protokol','pelnomocnictwo','invoices','payments','osd','photos','bank')),
 add constraint grant_portal_uploads_verification_status_check check (verification_status in ('pending','checking','verified','unsigned','invalid','review','not_required')),
 add constraint grant_portal_uploads_verification_kind_check check (
  (document_id in ('invoices','payments','osd','photos','bank')) = (verification_status='not_required'));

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
 if not found then return false; end if;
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
