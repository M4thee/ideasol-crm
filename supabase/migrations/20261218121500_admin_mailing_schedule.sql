-- Existing batches remain immediate. No recipient is recreated or requeued.
alter table public.admin_mailings add column scheduled_at timestamptz;
alter table public.admin_mailing_recipients
  drop constraint admin_mailing_recipients_status_check,
  add constraint admin_mailing_recipients_status_check
    check (status in ('queued','sending','accepted','failed','unknown','cancelled','sender_denied'));

drop function public.enqueue_admin_mailing(uuid,uuid,text,jsonb,text,text[]);
create function public.enqueue_admin_mailing(
  p_id uuid, p_actor uuid, p_sender text, p_message jsonb, p_fingerprint text,
  p_recipients text[], p_scheduled_at timestamptz default null
) returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  if coalesce(cardinality(p_recipients), 0) not between 1 and 2000
     or p_sender is null or p_sender not in ('kontakt@ideasol.pl','wycena@ideasol.pl','dotacje@ideasol.pl')
     or not exists(select 1 from public.profiles where id=p_actor and role='admin' and is_active)
  then return false; end if;
  if p_scheduled_at is not null and (not isfinite(p_scheduled_at) or p_scheduled_at <= clock_timestamp()) then
    raise exception 'Past mailing time' using errcode = '22007';
  end if;
  insert into public.admin_mailings(id,created_by,sender,message,fingerprint,scheduled_at)
    values(p_id,p_actor,p_sender,p_message,p_fingerprint,p_scheduled_at)
    on conflict(id) do nothing;
  if not found then
    return exists(select 1 from public.admin_mailings where id=p_id and created_by=p_actor
      and fingerprint=p_fingerprint and sender=p_sender and scheduled_at is not distinct from p_scheduled_at);
  end if;
  insert into public.admin_mailing_recipients(mailing_id,email)
    select distinct p_id,lower(btrim(addr)) from unnest(p_recipients) as addr;
  return true;
end;
$$;

-- Older workers pass their fixed sender. New workers consume all allowed senders
-- and take the From address from the same atomic claim as the recipient.
drop function public.claim_admin_mailing(text);
create function public.claim_admin_mailing(p_sender text default null)
returns table(mailing_id uuid,email text,message jsonb,sender text)
language plpgsql security invoker set search_path = '' as $$
begin
  if not pg_try_advisory_xact_lock(62541076014) then return; end if;
  update public.admin_mailing_recipients r set status='unknown',finished_at=now()
    where r.status='sending' and r.started_at < now() - interval '5 minutes';
  if exists(select 1 from public.admin_mailing_recipients r
    where r.started_at > clock_timestamp() - interval '2.5 seconds') then return; end if;
  return query
    with candidate as (
      select r.mailing_id,r.email,m.message,m.sender from public.admin_mailing_recipients r
        join public.admin_mailings m on m.id=r.mailing_id
        join public.profiles p on p.id=m.created_by
        where r.status='queued' and p.is_active and p.role='admin'
          and m.sender in ('kontakt@ideasol.pl','wycena@ideasol.pl','dotacje@ideasol.pl')
          and (p_sender is null or m.sender=p_sender)
          and (m.scheduled_at is null or m.scheduled_at <= now())
        order by coalesce(m.scheduled_at,m.created_at),m.id,r.email limit 1 for update of r skip locked
    )
    update public.admin_mailing_recipients r set status='sending',started_at=clock_timestamp()
      from candidate c where c.mailing_id=r.mailing_id and c.email=r.email
      returning r.mailing_id,r.email,c.message,c.sender;
end;
$$;

create function public.cancel_scheduled_mailing(p_id uuid,p_actor uuid)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(62541076014);
  if not exists(
    select 1 from public.admin_mailings m join public.profiles p on p.id=m.created_by
    where m.id=p_id and p.id=p_actor and p.is_active and p.role='admin'
      and m.scheduled_at > clock_timestamp()
  ) then return false; end if;
  update public.admin_mailing_recipients set status='cancelled',finished_at=clock_timestamp()
    where mailing_id=p_id and status='queued';
  return found;
end;
$$;
revoke all on function public.enqueue_admin_mailing(uuid,uuid,text,jsonb,text,text[],timestamptz),
  public.claim_admin_mailing(text), public.cancel_scheduled_mailing(uuid,uuid) from public,anon,authenticated;
grant execute on function public.enqueue_admin_mailing(uuid,uuid,text,jsonb,text,text[],timestamptz),
  public.claim_admin_mailing(text), public.cancel_scheduled_mailing(uuid,uuid) to service_role;
