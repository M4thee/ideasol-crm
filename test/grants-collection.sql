-- Synthetic records only, no messages or storage calls; always rolled back.
begin;
do $$
declare cl uuid; actor uuid; c uuid; u uuid; s uuid; bank_source text; osd_source text; n integer;
begin
 select p.id into strict actor from public.profiles p join public.user_permissions a on a.user_id=p.id where p.is_active is not false and a.grants limit 1;
 insert into public.clients default values returning id into cl;
 insert into public.grant_cases(client_id,created_by,updated_by,program,data,version,generated_version,supporting_revision,client_document_requests)
 values(cl,actor,actor,'pme2','{"firstName":"SYNTHETIC","lastName":"COLLECTION"}',1,null,0,array['bank','osd']) returning id into c;
 bank_source=encode(sha256(convert_to('grant-client-document:'||c::text||':1:0:bank','UTF8')),'hex');
 osd_source=encode(sha256(convert_to('grant-client-document:'||c::text||':1:0:osd','UTF8')),'hex');
 insert into public.grant_portals(case_id,token_hash,password_hash,version,documents,client_document_requests,supporting_revision,mode,additional_source_hashes)
 values(c,encode(sha256(convert_to(c::text,'UTF8')),'hex'),'synthetic-only',1,'[]',array['bank','osd'],0,'collection',jsonb_build_object('bank',bank_source,'osd',osd_source));
 u=gen_random_uuid();
 insert into public.grant_portal_uploads(id,case_id,document_id,source_sha256,path,file_name,size,mime_type,verification_status)
 values(u,c,'bank',bank_source,c::text||'/bank/'||u::text||'.pdf','synthetic.pdf',50,'application/pdf','not_required');
 if public.receive_grant_portal_upload(u,gen_random_uuid(),repeat('b',64)) then raise exception 'Cross-case receipt'; end if;
 update public.grant_portals set active=false where case_id=c;
 if public.receive_grant_portal_upload(u,c,repeat('b',64)) then raise exception 'Revoked collection accepted'; end if;
 update public.grant_portals set active=true,expires_at=now()-interval '1 second' where case_id=c;
 if public.receive_grant_portal_upload(u,c,repeat('b',64)) then raise exception 'Expired collection accepted'; end if;
 update public.grant_portals set expires_at=now()+interval '1 day' where case_id=c;
 update public.grant_portal_uploads set source_sha256=repeat('a',64) where id=u;
 if public.receive_grant_portal_upload(u,c,repeat('b',64)) then raise exception 'Foreign source accepted'; end if;
 update public.grant_portal_uploads set source_sha256=bank_source where id=u;
 update public.grant_cases set version=2,supporting_revision=1 where id=c;
 if not public.receive_grant_portal_upload(u,c,repeat('b',64)) then raise exception 'Collection without generated docs failed'; end if;
 if not public.receive_grant_portal_upload(u,c,repeat('b',64)) then raise exception 'Collection receipt not idempotent'; end if;
 if public.receive_grant_portal_upload(u,c,repeat('c',64)) then raise exception 'Receipt overwritten'; end if;
 select count(*) into n from public.claim_grant_signature_check(u);
 if n<>0 then raise exception 'Collection file queued for signature validation'; end if;
 s=gen_random_uuid();
 insert into public.grant_portal_uploads(id,case_id,document_id,source_sha256,path,file_name,size,mime_type,verification_status,upload_source,uploaded_by,uploaded_by_name,source_version)
 values(s,c,'osd',osd_source,c::text||'/osd/'||s::text||'.pdf','synthetic.pdf',50,'application/pdf','not_required','staff',actor,'Synthetic Tester',2);
 if public.receive_grant_staff_upload(s,c,gen_random_uuid(),repeat('c',64)) then raise exception 'Wrong staff actor accepted'; end if;
 if not public.receive_grant_staff_upload(s,c,actor,repeat('c',64)) then raise exception 'Staff collection upload rejected'; end if;
 s=gen_random_uuid();
 insert into public.grant_portal_uploads(id,case_id,document_id,source_sha256,path,file_name,size,mime_type)
 values(s,c,'dnsh',repeat('a',64),c::text||'/dnsh/'||s::text||'.pdf','synthetic.pdf',50,'application/pdf');
 if public.receive_grant_portal_upload(s,c,repeat('b',64)) then raise exception 'Signing file accepted in collection mode'; end if;
 update public.grant_portals set collection_email_state='pending' where case_id=c;
 perform public.confirm_grant_collection_email(c,actor,'synthetic-receipt','TEST — no message sent');
 perform public.confirm_grant_collection_email(c,actor,'synthetic-receipt','TEST — no message sent');
 select count(*) into n from public.client_activities where grant_case_id=c and grant_delivery_channel='collection_email';
 if n<>1 then raise exception 'Email history is not idempotent'; end if;
 if not exists(select 1 from public.grant_cases where id=c and status='draft') then raise exception 'Collection locked the process'; end if;
 update public.grant_cases set generated_version=2,documents='[{"id":"dnsh","sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"},{},{}]' where id=c;
 update public.grant_portals set mode='signatures',version=2,supporting_revision=1,documents='[{"id":"dnsh","sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"},{},{}]' where case_id=c;
 if not public.receive_grant_portal_upload(u,c,repeat('b',64)) then raise exception 'Previous collection receipt lost after upgrade'; end if;
 if not public.receive_grant_portal_upload(s,c,repeat('b',64)) then raise exception 'Signing upload rejected after upgrade'; end if;
 if has_function_privilege('anon','public.confirm_grant_collection_email(uuid,uuid,text,text)','execute') or has_function_privilege('authenticated','public.confirm_grant_collection_email(uuid,uuid,text,text)','execute') then raise exception 'Public delivery receipt allowed'; end if;
end $$;
rollback;
