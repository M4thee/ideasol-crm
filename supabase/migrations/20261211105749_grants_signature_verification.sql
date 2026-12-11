-- Upload bytes are immutable; the verification lease prevents duplicate/concurrent results.
alter table public.grant_portal_uploads
 add column verification_status text not null default 'pending' check (verification_status in ('pending','checking','verified','unsigned','invalid','review')),
 add column verification_reason text,
 add column verification_result jsonb,
 add column verification_checked_at timestamptz,
 add column verification_attempts integer not null default 0,
 add column verification_lease uuid,
 add column verification_lease_until timestamptz,
 add column verification_next_attempt_at timestamptz not null default now();
create index grant_signature_pending_idx on public.grant_portal_uploads(verification_next_attempt_at)
 where received_at is not null and verification_status in ('pending','checking');

create function public.claim_grant_signature_check(p_id uuid default null)
returns setof public.grant_portal_uploads language plpgsql security definer set search_path=public,pg_temp as $$
declare selected_id uuid;
begin
 select id into selected_id from public.grant_portal_uploads
 where received_at is not null and sha256 is not null
 and (p_id is null or id=p_id)
 and ((verification_status='pending' and verification_next_attempt_at<=now())
 or (verification_status='checking' and verification_lease_until<now()))
 order by verification_next_attempt_at,id for update skip locked limit 1;
 if selected_id is null then return; end if;
 return query update public.grant_portal_uploads set verification_status='checking',
 verification_lease=gen_random_uuid(),verification_lease_until=now()+interval '3 minutes',
 verification_attempts=verification_attempts+1 where id=selected_id returning *;
end $$;

create function public.finish_grant_signature_check(p_id uuid,p_lease uuid,p_sha256 text,p_result jsonb,p_retry boolean default false)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare changed integer;
begin
 if p_result->>'status' not in ('verified','unsigned','invalid','review') then raise exception 'Invalid verification status'; end if;
 if p_result->>'status'='verified' and (p_result->>'reason'<>'verified' or p_result->>'uploadedSha256' is distinct from p_sha256) then raise exception 'Invalid verified result'; end if;
 update public.grant_portal_uploads set
 verification_status=case when p_retry and verification_attempts<3 then 'pending' else p_result->>'status' end,
 verification_reason=p_result->>'reason',verification_result=p_result,
 verification_checked_at=now(),verification_lease=null,verification_lease_until=null,
 verification_next_attempt_at=now()+interval '2 minutes'
 where id=p_id and verification_lease=p_lease and sha256=p_sha256
 and verification_status='checking' and (p_result->>'status'<>'verified' or p_result->>'sourceSha256'=source_sha256);
 get diagnostics changed=row_count;return changed=1;
end $$;

create function public.retry_grant_signature_check(p_id uuid,p_case_id uuid)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare changed integer;
begin
 update public.grant_portal_uploads set verification_status='pending',verification_reason=null,
 verification_result=null,verification_checked_at=null,verification_attempts=0,
 verification_next_attempt_at=now(),verification_lease=null,verification_lease_until=null
 where id=p_id and case_id=p_case_id and received_at is not null
 and verification_status in ('review','unsigned','invalid');
 get diagnostics changed=row_count;return changed=1;
end $$;
revoke all on function public.claim_grant_signature_check(uuid) from public,anon,authenticated;
revoke all on function public.finish_grant_signature_check(uuid,uuid,text,jsonb,boolean) from public,anon,authenticated;
revoke all on function public.retry_grant_signature_check(uuid,uuid) from public,anon,authenticated;
grant execute on function public.claim_grant_signature_check(uuid) to service_role;
grant execute on function public.finish_grant_signature_check(uuid,uuid,text,jsonb,boolean) to service_role;
grant execute on function public.retry_grant_signature_check(uuid,uuid) to service_role;
