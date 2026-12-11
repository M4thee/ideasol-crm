-- Synthetic fixtures only; the transaction always rolls back.
begin;
do $$
declare cl uuid; actor uuid; c uuid; challenge uuid := gen_random_uuid(); second_challenge uuid := gen_random_uuid(); n integer;
begin
 select id into actor from public.profiles limit 1;
 insert into public.clients default values returning id into cl;
 insert into public.grant_cases(client_id,created_by,updated_by,program,data)
 values(cl,actor,actor,'pme2','{"firstName":"TEST","lastName":"OTP","phone":"500000001"}') returning id into c;
 insert into public.grant_portals(case_id,token_hash,password_hash,version,documents,active,expires_at)
 values(c,repeat('a',64),'test-only',1,'[{},{},{}]',true,now()+interval '1 hour');
 if public.claim_grant_portal_otp(c,null,1,challenge,repeat('b',64),repeat('c',64)) then raise exception 'NULL token accepted'; end if;
 if public.claim_grant_portal_otp(c,repeat('a',64),1,challenge,null,null) then raise exception 'NULL hashes accepted'; end if;
 if not public.claim_grant_portal_otp(c,repeat('a',64),1,challenge,repeat('b',64),repeat('c',64)) then raise exception 'Claim failed'; end if;
 if public.claim_grant_portal_otp(c,repeat('a',64),1,second_challenge,repeat('b',64),repeat('c',64)) then raise exception 'Duplicate SMS accepted'; end if;
 if public.consume_grant_portal_otp(c,repeat('a',64),1,repeat('b',64),challenge,repeat('c',64)) then raise exception 'Unsent code accepted'; end if;
 if not public.confirm_grant_portal_otp(c,challenge,'synthetic-receipt') then raise exception 'Receipt failed'; end if;
 perform public.confirm_grant_portal_otp(c,challenge,'synthetic-receipt');
 select count(*) into n from public.client_activities where grant_otp_id=challenge and description like '%******%';
 if n<>1 then raise exception 'History duplicated or unmasked'; end if;
 if public.consume_grant_portal_otp(c,repeat('a',64),1,repeat('b',64),challenge,null) then raise exception 'NULL code accepted'; end if;
 if public.consume_grant_portal_otp(c,repeat('a',64),null,repeat('b',64),challenge,repeat('c',64)) then raise exception 'NULL version accepted'; end if;
 if public.consume_grant_portal_otp(c,repeat('a',64),1,null,challenge,repeat('c',64)) then raise exception 'NULL phone accepted'; end if;
 if public.consume_grant_portal_otp(c,repeat('a',64),1,repeat('b',64),null,repeat('c',64)) then raise exception 'NULL challenge accepted'; end if;
 if not public.consume_grant_portal_otp(c,repeat('a',64),1,repeat('b',64),challenge,repeat('c',64)) then raise exception 'Valid code rejected'; end if;
 if public.consume_grant_portal_otp(c,repeat('a',64),1,repeat('b',64),challenge,repeat('c',64)) then raise exception 'Code reused'; end if;
 update public.grant_portal_otps set requested_at=now()-interval '61 seconds' where case_id=c;
 perform public.claim_grant_portal_otp(c,repeat('a',64),1,second_challenge,repeat('b',64),repeat('d',64));
 perform public.confirm_grant_portal_otp(c,second_challenge,'synthetic-receipt2');
 for n in 1..5 loop
   if public.consume_grant_portal_otp(c,repeat('a',64),1,repeat('b',64),second_challenge,repeat('e',64)) then raise exception 'Bad code accepted'; end if;
 end loop;
 if public.consume_grant_portal_otp(c,repeat('a',64),1,repeat('b',64),second_challenge,repeat('d',64)) then raise exception 'Attempt limit bypass'; end if;
 if has_table_privilege('authenticated','public.grant_portal_otps','SELECT') or has_table_privilege('anon','public.grant_portal_otps','SELECT') then raise exception 'OTP table exposed'; end if;
 if has_function_privilege('anon','public.consume_grant_portal_otp(uuid,text,integer,text,uuid,text)','EXECUTE') or has_function_privilege('authenticated','public.claim_grant_portal_otp(uuid,text,integer,uuid,text,text)','EXECUTE') then raise exception 'OTP RPC exposed'; end if;
end $$;
rollback;
select 'PASS: single use, NULL rejection, resend lock, attempt limit, masked history and server-only access; fixtures rolled back' as result;
