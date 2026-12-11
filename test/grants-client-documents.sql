-- Synthetic records only; no messages or storage calls; always rolled back.
begin;
do $$
declare cl uuid; actor uuid; c uuid; u uuid; kind text; source_hash text; affected integer;
begin
 select id into actor from public.profiles limit 1;
 insert into public.clients default values returning id into cl;
 insert into public.grant_cases(client_id,created_by,updated_by,program,data,version,generated_version,supporting_revision,client_document_requests)
 values(cl,actor,actor,'pme2','{"firstName":"TEST","lastName":"ATTACHMENTS"}',1,1,1,array['invoices','payments','osd','photos','bank']) returning id into c;
 insert into public.grant_portals(case_id,token_hash,password_hash,version,documents,client_document_requests,supporting_revision)
 values(c,encode(sha256(convert_to(c::text,'UTF8')),'hex'),'synthetic-only',1,'[{},{},{}]',array['invoices','payments','osd','photos','bank'],1);
 foreach kind in array array['invoices','payments','osd','photos','bank'] loop
  u=gen_random_uuid();
  source_hash=encode(sha256(convert_to('grant-client-document:'||c::text||':1:1:'||kind,'UTF8')),'hex');
  insert into public.grant_portal_uploads(id,case_id,document_id,source_sha256,path,file_name,size,mime_type,verification_status)
  values(u,c,kind,source_hash,c::text||'/'||kind||'/'||u::text||'.pdf','synthetic.pdf',50,'application/pdf','not_required');
  if public.receive_grant_portal_upload(u,gen_random_uuid(),repeat('b',64)) then raise exception 'Cross-case receipt accepted'; end if;
  update public.grant_cases set client_document_requests='{}' where id=c;
  if public.receive_grant_portal_upload(u,c,repeat('b',64)) then raise exception 'Unrequested file accepted'; end if;
  update public.grant_cases set client_document_requests=array['invoices','payments','osd','photos','bank'],supporting_revision=2 where id=c;
  if public.receive_grant_portal_upload(u,c,repeat('b',64)) then raise exception 'Stale package accepted'; end if;
  update public.grant_cases set supporting_revision=1,lock_id=gen_random_uuid(),lock_until=now()+interval '1 minute' where id=c;
  if public.receive_grant_portal_upload(u,c,repeat('b',64)) then raise exception 'Locked package accepted'; end if;
  update public.grant_cases set lock_id=null,lock_until=null where id=c;
  update public.grant_portals set active=false where case_id=c;
  if public.receive_grant_portal_upload(u,c,repeat('b',64)) then raise exception 'Revoked portal accepted'; end if;
  update public.grant_portals set active=true where case_id=c;
  update public.grant_portal_uploads set source_sha256=repeat('a',64) where id=u;
  if public.receive_grant_portal_upload(u,c,repeat('b',64)) then raise exception 'Foreign request hash accepted'; end if;
  update public.grant_portal_uploads set source_sha256=source_hash where id=u;
  if not public.receive_grant_portal_upload(u,c,repeat('b',64)) then raise exception 'Valid receipt rejected'; end if;
  if not public.receive_grant_portal_upload(u,c,repeat('b',64)) then raise exception 'Receipt not idempotent'; end if;
  if public.receive_grant_portal_upload(u,c,repeat('c',64)) then raise exception 'Received hash overwritten'; end if;
  select count(*) into affected from public.claim_grant_signature_check(u);
  if affected<>0 then raise exception 'Supporting file entered signature queue'; end if;
 end loop;
 if has_function_privilege('anon','public.receive_grant_portal_upload(uuid,uuid,text)','execute') or
    has_table_privilege('authenticated','public.grant_portal_uploads','select') then raise exception 'Public access granted'; end if;
 if exists(select 1 from storage.buckets where id in ('grant-attachments','grant-signed-documents') and public) then raise exception 'Public document bucket'; end if;
end $$;
rollback;
