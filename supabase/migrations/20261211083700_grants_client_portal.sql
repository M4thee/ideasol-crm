begin;
alter table public.grant_deliveries add column sharing_mode text not null default 'onedrive' check (sharing_mode in ('onedrive','portal'));
alter table public.grant_deliveries add column archive_error text;
alter table public.grant_deliveries add column portal_archive jsonb;
create table public.grant_portals (
 case_id uuid primary key references public.grant_cases(id),
 token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
 password_hash text not null,
 version integer not null,
 documents jsonb not null check (jsonb_typeof(documents)='array' and jsonb_array_length(documents)=3),
 active boolean not null default true,
 expires_at timestamptz not null default now() + interval '180 days',
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create table public.grant_portal_uploads (
 id uuid primary key,
 case_id uuid not null references public.grant_portals(case_id),
 document_id text not null check (document_id in ('dnsh','protokol','pelnomocnictwo')),
 source_sha256 text not null,
 path text not null unique,
 file_name text not null,
 size integer not null check (size>0 and size<=20971520),
 mime_type text not null check (mime_type='application/pdf'),
 sha256 text,
 received_at timestamptz,
 expires_at timestamptz not null default now()+interval '2 hours',
 created_at timestamptz not null default now()
);
create index grant_portal_uploads_case_received_idx on public.grant_portal_uploads(case_id, received_at desc);
create table public.grant_portal_limits (
 key_hash text primary key,
 window_start timestamptz not null,
 attempts integer not null
);
alter table public.grant_portals enable row level security;
alter table public.grant_portal_uploads enable row level security;
alter table public.grant_portal_limits enable row level security;
revoke all on public.grant_portals,public.grant_portal_uploads,public.grant_portal_limits from public,anon,authenticated;
grant all on public.grant_portals,public.grant_portal_uploads,public.grant_portal_limits to service_role;
create function public.claim_grant_portal_limit(p_key text,p_limit integer,p_seconds integer)
returns boolean language plpgsql security invoker set search_path='' as $$
declare n integer;
begin
 if p_key !~ '^[0-9a-f]{64}$' or p_limit<1 or p_seconds<1 then return false; end if;
 delete from public.grant_portal_limits where window_start<now()-interval '2 days';
 insert into public.grant_portal_limits(key_hash,window_start,attempts) values(p_key,now(),1)
 on conflict(key_hash) do update set
 attempts=case when grant_portal_limits.window_start<now()-make_interval(secs=>p_seconds) then 1 else least(grant_portal_limits.attempts+1,p_limit+1) end,
 window_start=case when grant_portal_limits.window_start<now()-make_interval(secs=>p_seconds) then now() else grant_portal_limits.window_start end
 returning attempts into n;
 return n<=p_limit;
end;
$$;
revoke all on function public.claim_grant_portal_limit(text,integer,integer) from public,anon,authenticated;
grant execute on function public.claim_grant_portal_limit(text,integer,integer) to service_role;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('grant-signed-documents','grant-signed-documents',false,20971520,array['application/pdf']);
create policy grant_portal_storage_private on storage.objects as restrictive for all to anon,authenticated
using(bucket_id not in ('grant-documents','grant-signed-documents'))
with check(bucket_id not in ('grant-documents','grant-signed-documents'));
create function public.receive_grant_portal_upload(p_id uuid,p_case_id uuid,p_sha256 text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare c public.grant_cases; p public.grant_portals; u public.grant_portal_uploads;
begin
 if p_sha256 is null or p_sha256 !~ '^[a-f0-9]{64}$' then return false; end if;
 select * into c from public.grant_cases where id=p_case_id for update;
 if not found or (c.lock_id is not null and c.lock_until>now()) then return false; end if;
 select * into p from public.grant_portals where case_id=p_case_id for share;
 if not found or not p.active or p.expires_at<=now() or c.version<>p.version or c.generated_version is distinct from p.version then return false; end if;
 select * into u from public.grant_portal_uploads where id=p_id and case_id=p_case_id for update;
 if not found then return false; end if;
 if u.received_at is not null then return u.sha256=p_sha256; end if;
 if u.expires_at<=now() or u.source_sha256=p_sha256 then return false; end if;
 if not exists(select 1 from jsonb_array_elements(p.documents) d where d->>'id'=u.document_id and d->>'sha256'=u.source_sha256) then return false; end if;
 if not exists(select 1 from jsonb_array_elements(c.documents) d where d->>'id'=u.document_id and d->>'sha256'=u.source_sha256) then return false; end if;
 update public.grant_portal_uploads set sha256=p_sha256,received_at=now() where id=p_id and case_id=p_case_id;
 return true;
end;
$$;
revoke all on function public.receive_grant_portal_upload(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.receive_grant_portal_upload(uuid,uuid,text) to service_role;
-- Service-only storage; a short-lived upload ticket authorizes one new immutable object.
commit;
