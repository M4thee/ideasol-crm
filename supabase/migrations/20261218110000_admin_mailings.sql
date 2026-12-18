-- Mailing content and delivery records are only accessible via the server.
create table public.admin_mailings (
  id uuid primary key,
  created_at timestamptz not null default now(),
  created_by uuid not null references public.profiles(id),
  sender text not null,
  message jsonb not null,
  fingerprint text not null
);

create table public.admin_mailing_recipients (
  mailing_id uuid not null references public.admin_mailings(id) on delete cascade,
  email text not null check (email = lower(btrim(email)) and length(email) between 5 and 254),
  status text not null default 'queued' check (status in ('queued','sending','accepted','failed','unknown')),
  started_at timestamptz,
  finished_at timestamptz,
  primary key (mailing_id, email)
);
create index admin_mailing_pending on public.admin_mailing_recipients (mailing_id, email) where status = 'queued';
create index admin_mailing_latest on public.admin_mailing_recipients (started_at desc) where started_at is not null;
alter table public.admin_mailings enable row level security;
alter table public.admin_mailing_recipients enable row level security;
revoke all on public.admin_mailings, public.admin_mailing_recipients from public, anon, authenticated;
grant select,insert on public.admin_mailings to service_role;
grant select,insert,update on public.admin_mailing_recipients to service_role;

-- Enqueue an immutable snapshot atomically. Replaying a request never adds recipients.
create function public.enqueue_admin_mailing(
  p_id uuid, p_actor uuid, p_sender text, p_message jsonb, p_fingerprint text, p_recipients text[]
) returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  if coalesce(cardinality(p_recipients), 0) not between 1 and 2000
     or not exists(select 1 from public.profiles where id=p_actor and role='admin' and is_active)
  then return false; end if;
  insert into public.admin_mailings(id,created_by,sender,message,fingerprint)
    values(p_id,p_actor,p_sender,p_message,p_fingerprint)
    on conflict(id) do nothing;
  if not found then
    return exists(select 1 from public.admin_mailings where id=p_id and created_by=p_actor and fingerprint=p_fingerprint);
  end if;
  insert into public.admin_mailing_recipients(mailing_id,email)
    select distinct p_id,lower(btrim(addr)) from unnest(p_recipients) as addr;
  return true;
end;
$$;

-- Claim once before SMTP. If the worker dies after SMTP accepted a message,
-- there is no safe automatic retry. Leave an explicit unknown status instead.
create function public.claim_admin_mailing(p_sender text)
returns table(mailing_id uuid,email text,message jsonb)
language plpgsql security invoker set search_path = '' as $$
begin
  if not pg_try_advisory_xact_lock(62541076014) then return; end if;
  update public.admin_mailing_recipients r set status='unknown',finished_at=now()
    where r.status='sending' and r.started_at < now() - interval '5 minutes';
  if exists(select 1 from public.admin_mailing_recipients r
    where r.started_at > clock_timestamp() - interval '2.5 seconds') then return; end if;
  return query
    with candidate as (
      select r.mailing_id,r.email,m.message from public.admin_mailing_recipients r
        join public.admin_mailings m on m.id=r.mailing_id
        join public.profiles p on p.id=m.created_by
        where r.status='queued' and m.sender=p_sender and p.is_active and p.role='admin'
        order by m.created_at,m.id,r.email limit 1 for update of r skip locked
    )
    update public.admin_mailing_recipients r set status='sending',started_at=clock_timestamp()
      from candidate c where c.mailing_id=r.mailing_id and c.email=r.email
      returning r.mailing_id,r.email,c.message;
end;
$$;
revoke all on function public.enqueue_admin_mailing(uuid,uuid,text,jsonb,text,text[]), public.claim_admin_mailing(text) from public,anon,authenticated;
grant execute on function public.enqueue_admin_mailing(uuid,uuid,text,jsonb,text,text[]), public.claim_admin_mailing(text) to service_role;
