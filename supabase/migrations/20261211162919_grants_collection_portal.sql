begin;
alter table public.grant_portals
 add column mode text not null default 'signatures' check (mode in ('signatures','collection')),
 add column additional_source_hashes jsonb not null default '{}' check(jsonb_typeof(additional_source_hashes)='object'),
 add column collection_email_state text not null default 'new' check(collection_email_state in ('new','pending','sent','uncertain')),
 add column collection_email_sent_at timestamptz,
 add column collection_email_provider_id text,
 drop constraint grant_portals_documents_check,
 add constraint grant_portals_documents_check check(jsonb_typeof(documents)='array' and
  ((mode='signatures' and jsonb_array_length(documents)=3) or
   (mode='collection' and jsonb_array_length(documents)=0 and cardinality(client_document_requests)>0)));
alter table public.client_activities drop constraint client_activities_grant_delivery_channel_check,
 add constraint client_activities_grant_delivery_channel_check check(grant_delivery_channel in ('email','sms','collection_email'));

create or replace function public.receive_grant_staff_upload(p_id uuid,p_case_id uuid,p_actor uuid,p_sha256 text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare c public.grant_cases; p public.grant_portals; u public.grant_portal_uploads; expected_source text;
begin
 if p_sha256 is null or p_sha256 !~ '^[a-f0-9]{64}$' then return false; end if;
 if not exists(select 1 from public.profiles p join public.user_permissions a on a.user_id=p.id
  where p.id=p_actor and p.is_active is not false and a.grants) then return false; end if;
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

create or replace function public.receive_grant_portal_upload(p_id uuid,p_case_id uuid,p_sha256 text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare c public.grant_cases; p public.grant_portals; u public.grant_portal_uploads; expected_source text;
begin
 if p_sha256 is null or p_sha256 !~ '^[a-f0-9]{64}$' then return false; end if;
 select * into c from public.grant_cases where id=p_case_id for update;
 if not found or (c.lock_id is not null and c.lock_until>now()) then return false; end if;
 select * into p from public.grant_portals where case_id=p_case_id for share;
 if not found or not p.active or p.expires_at<=now() or (p.mode<>'collection' and (c.version<>p.version or c.generated_version is distinct from p.version)) then return false; end if;
 select * into u from public.grant_portal_uploads where id=p_id and case_id=p_case_id for update;
 if not found or u.upload_source<>'client' then return false; end if;
 if u.path<>p_case_id::text||'/'||u.document_id||'/'||p_id::text||'.pdf' then return false; end if;
 if u.document_id in ('invoices','payments','osd','photos','bank') then
  if u.verification_status<>'not_required' or not (u.document_id=any(p.client_document_requests))
   or (p.mode<>'collection' and (p.supporting_revision<>c.supporting_revision or not (u.document_id=any(c.client_document_requests)))) then return false; end if;
  expected_source=coalesce(p.additional_source_hashes->>u.document_id,encode(sha256(convert_to('grant-client-document:'||p_case_id::text||':'||p.version::text||':'||p.supporting_revision::text||':'||u.document_id,'UTF8')),'hex'));
  if u.source_sha256<>expected_source then return false; end if;
 else
  if c.generated_version is distinct from c.version then return false; end if;
  if u.source_sha256=p_sha256 then return false; end if;
  if p.mode='collection' then return false; end if;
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

create function public.confirm_grant_collection_email(p_case_id uuid,p_actor uuid,p_provider_id text,p_description text)
returns void language plpgsql security invoker set search_path='' as $$
declare c public.grant_cases; p public.grant_portals; sent_at timestamptz;
begin
 if coalesce(length(p_provider_id),0)=0 or coalesce(length(p_description),0)=0 then raise exception 'Missing receipt'; end if;
 if not exists(select 1 from public.profiles u join public.user_permissions a on a.user_id=u.id
  where u.id=p_actor and u.is_active is not false and a.grants) then raise exception 'Permission denied'; end if;
 select * into strict c from public.grant_cases where id=p_case_id for update;
 select * into strict p from public.grant_portals where case_id=p_case_id for update;
 if p.mode<>'collection' or p.collection_email_state not in ('pending','sent') then raise exception 'Delivery was not claimed'; end if;
 sent_at=coalesce(p.collection_email_sent_at,now());
 update public.grant_portals set collection_email_state='sent',collection_email_sent_at=sent_at,
  collection_email_provider_id=coalesce(collection_email_provider_id,p_provider_id),updated_at=now() where case_id=p_case_id;
 insert into public.client_activities(client_id,created_by,created_at,activity_type,contact_type,status,title,description,grant_case_id,grant_delivery_channel)
 values(c.client_id,p_actor,sent_at,'email','E-mail — Dotacje PME2','sent','Uzupełnienie dokumentów PME2 — e-mail',p_description,p_case_id,'collection_email')
 on conflict(grant_case_id,grant_delivery_channel) do nothing;
end;
$$;
revoke all on function public.confirm_grant_collection_email(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.confirm_grant_collection_email(uuid,uuid,text,text) to service_role;
commit;
