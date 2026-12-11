begin;
create table public.grant_portal_otps (
 case_id uuid primary key references public.grant_portals(case_id) on delete cascade,
 challenge_id uuid not null unique,
 token_hash text not null,
 version integer not null,
 phone_hash text not null,
 code_hash text,
 state text not null check (state in ('sending','sent','uncertain')),
 requested_at timestamptz not null default now(),
 expires_at timestamptz not null default now()+interval '10 minutes',
 attempts integer not null default 0,
 consumed_at timestamptz,
 sent_at timestamptz,
 provider_id text
);
alter table public.grant_portal_otps enable row level security;
revoke all on public.grant_portal_otps from public,anon,authenticated;
grant all on public.grant_portal_otps to service_role;
alter table public.client_activities add column grant_otp_id uuid unique;
create policy grant_otp_activity_server_insert on public.client_activities as restrictive for insert to authenticated with check (grant_otp_id is null);
create policy grant_otp_activity_server_update on public.client_activities as restrictive for update to authenticated using (grant_otp_id is null) with check (grant_otp_id is null);

create function public.claim_grant_portal_otp(p_case_id uuid,p_token_hash text,p_version integer,p_challenge_id uuid,p_phone_hash text,p_code_hash text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare p public.grant_portals; n integer;
begin
 select * into p from public.grant_portals where case_id=p_case_id for update;
 if not found or not p.active or p.expires_at<=now() or p.token_hash is distinct from p_token_hash or p.version is distinct from p_version then return false; end if;
 if p_challenge_id is null or p_code_hash is null or p_phone_hash is null or p_code_hash !~ '^[a-f0-9]{64}$' or p_phone_hash !~ '^[a-f0-9]{64}$' then return false; end if;
 insert into public.grant_portal_otps(case_id,challenge_id,token_hash,version,phone_hash,code_hash,state)
 values(p_case_id,p_challenge_id,p_token_hash,p_version,p_phone_hash,p_code_hash,'sending')
 on conflict(case_id) do update set challenge_id=excluded.challenge_id,token_hash=excluded.token_hash,version=excluded.version,phone_hash=excluded.phone_hash,code_hash=excluded.code_hash,state='sending',requested_at=now(),expires_at=now()+interval '10 minutes',attempts=0,consumed_at=null,sent_at=null,provider_id=null
 where grant_portal_otps.requested_at<=now()-interval '60 seconds';
 get diagnostics n=row_count; return n=1;
end $$;

create function public.confirm_grant_portal_otp(p_case_id uuid,p_challenge_id uuid,p_provider_id text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare o public.grant_portal_otps; c public.grant_cases;
begin
 if coalesce(length(p_provider_id),0)=0 then return false; end if;
 select * into o from public.grant_portal_otps where case_id=p_case_id and challenge_id=p_challenge_id for update;
 if not found or o.state not in ('sending','sent') then return false; end if;
 select * into strict c from public.grant_cases where id=p_case_id;
 update public.grant_portal_otps set state='sent',sent_at=coalesce(sent_at,now()),provider_id=coalesce(provider_id,p_provider_id) where case_id=p_case_id;
 insert into public.client_activities(client_id,created_by,created_at,activity_type,contact_type,status,title,description,grant_otp_id)
 values(c.client_id,null,coalesce(o.sent_at,now()),'sms','sms','sent','Jednorazowy kod do dokumentów — SMS',
 'Kod wysłano na żądanie klienta.' || E'\nIdeaSol: jednorazowy kod do dokumentow: ******. Wazny 10 minut. Nie udostepniaj kodu innym osobom.',p_challenge_id)
 on conflict(grant_otp_id) do nothing;
 return true;
end $$;

create function public.consume_grant_portal_otp(p_case_id uuid,p_token_hash text,p_version integer,p_phone_hash text,p_challenge_id uuid,p_code_hash text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare p public.grant_portals; o public.grant_portal_otps;
begin
 select * into p from public.grant_portals where case_id=p_case_id for share;
 if not found or not p.active or p.expires_at<=now() or p.token_hash is distinct from p_token_hash or p.version is distinct from p_version then return false; end if;
 select * into o from public.grant_portal_otps where case_id=p_case_id for update;
 if not found or o.challenge_id is distinct from p_challenge_id or o.token_hash is distinct from p_token_hash or o.version is distinct from p_version or o.phone_hash is distinct from p_phone_hash or o.state<>'sent' or o.expires_at<=now() or o.attempts>=5 or o.consumed_at is not null or o.code_hash is null then return false; end if;
 if o.code_hash is distinct from p_code_hash then
   update public.grant_portal_otps set attempts=attempts+1,code_hash=case when attempts>=4 then null else code_hash end where case_id=p_case_id;
   return false;
 end if;
 update public.grant_portal_otps set consumed_at=now(),code_hash=null where case_id=p_case_id;
 return true;
end $$;
revoke all on function public.claim_grant_portal_otp(uuid,text,integer,uuid,text,text) from public,anon,authenticated;
revoke all on function public.confirm_grant_portal_otp(uuid,uuid,text) from public,anon,authenticated;
revoke all on function public.consume_grant_portal_otp(uuid,text,integer,text,uuid,text) from public,anon,authenticated;
grant execute on function public.claim_grant_portal_otp(uuid,text,integer,uuid,text,text) to service_role;
grant execute on function public.confirm_grant_portal_otp(uuid,uuid,text) to service_role;
grant execute on function public.consume_grant_portal_otp(uuid,text,integer,text,uuid,text) to service_role;
commit;
