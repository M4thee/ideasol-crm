begin;
alter table public.client_activities
  add column grant_case_id uuid references public.grant_cases(id),
  add column grant_delivery_channel text check (grant_delivery_channel in ('email','sms')),
  add constraint grant_activity_pair check ((grant_case_id is null) = (grant_delivery_channel is null)),
  add constraint grant_activity_once unique(grant_case_id,grant_delivery_channel);
create policy grant_activity_server_insert on public.client_activities as restrictive for insert to authenticated
  with check (grant_case_id is null);
create policy grant_activity_server_update on public.client_activities as restrictive for update to authenticated
  using (grant_case_id is null) with check (grant_case_id is null);
-- Confirmation and contact history are committed together; no secondary write can be lost.
create function public.confirm_grant_delivery(p_case_id uuid, p_version integer, p_channel text, p_provider_id text, p_actor_id uuid, p_sent_at timestamptz, p_description text)
returns void language plpgsql security invoker set search_path = '' as $$
declare d public.grant_deliveries%rowtype; c public.grant_cases%rowtype; sent_at timestamptz;
begin
  if p_channel not in ('email','sms') or coalesce(length(p_provider_id),0)=0 or p_sent_at is null then raise exception 'Invalid delivery receipt'; end if;
  select * into strict d from public.grant_deliveries where case_id=p_case_id for update;
  select * into strict c from public.grant_cases where id=p_case_id;
  if d.version <> p_version or c.version <> p_version then raise exception 'Stale delivery'; end if;
  if p_channel='email' then
    if d.email_state not in ('pending','sent') then raise exception 'Delivery was not claimed'; end if;
    sent_at := coalesce(d.email_sent_at,p_sent_at);
    update public.grant_deliveries set email_state='sent',email_provider_id=coalesce(email_provider_id,p_provider_id),email_sent_at=sent_at,last_error=null,updated_at=now() where case_id=p_case_id;
  else
    if d.sms_state not in ('pending','sent') then raise exception 'Delivery was not claimed'; end if;
    sent_at := coalesce(d.sms_sent_at,p_sent_at);
    update public.grant_deliveries set sms_state='sent',sms_provider_id=coalesce(sms_provider_id,p_provider_id),sms_sent_at=sent_at,last_error=null,updated_at=now() where case_id=p_case_id;
  end if;
  insert into public.client_activities(client_id,created_by,created_at,activity_type,contact_type,status,title,description,grant_case_id,grant_delivery_channel)
  values (c.client_id,p_actor_id,sent_at,p_channel,case when p_channel='email' then 'E-mail — Dotacje PME2' else 'sms' end,'sent',
    case when p_channel='email' then 'Dokumenty dotacyjne PME2 — e-mail' else 'Hasło do dokumentów dotacyjnych — SMS' end,
    case when p_channel='sms' then 'Dotacje PME2 — SMS' || E'\nHaslo do otwarcia dokumentow dotacyjnych wyslanych na adres e-mail: ********' else p_description end,
    p_case_id,p_channel)
  on conflict (grant_case_id,grant_delivery_channel) do nothing;
end;
$$;
revoke all on function public.confirm_grant_delivery(uuid,integer,text,text,uuid,timestamptz,text) from public,anon,authenticated;
grant execute on function public.confirm_grant_delivery(uuid,integer,text,text,uuid,timestamptz,text) to service_role;
commit;
