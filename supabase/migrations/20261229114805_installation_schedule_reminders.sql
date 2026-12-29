-- The sale is the live calendar. Keep the saved order for reuse if the date is withdrawn.
alter table public.sales
  add column if not exists installation_sms_reminder_cancelled_at timestamptz;

create or replace function public.save_installation_schedule(
  p_sale_id uuid, p_version timestamptz, p_action text, p_at timestamptz default null,
  p_installer_id uuid default null, p_snapshot jsonb default null,
  p_sources jsonb default null, p_actor uuid default null
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  s public.sales%rowtype;
  o public.installation_orders%rowtype;
  local_at timestamp := p_at at time zone 'Europe/Warsaw';
  stamp timestamptz := clock_timestamp();
begin
  -- Always take locks in this order. A reminder may already have been handed off.
  select * into strict s from public.sales where id = p_sale_id for update;
  select * into o from public.installation_orders where sale_id = p_sale_id for update;
  if o.updated_at is distinct from p_version or (o.id is null and p_action <> 'pdf') then
    return jsonb_build_object('conflict', 'changed');
  end if;
  if exists (
    select 1 from public.sms_messages m
    where m.sale_id = p_sale_id and m.status = 'pending'
      and m.deduplication_key is not null
      and exists (select 1 from public.sms_automations a
                  where a.message_type = m.message_type and a.trigger_type = 'before_installation')
  ) then
    return jsonb_build_object('conflict', 'sending');
  end if;

  if p_action in ('pdf', 'reschedule') then
    if p_at is null then raise exception 'Missing installation time'; end if;
    if p_action = 'pdf' then
      insert into public.installation_orders (
        sale_id, installer_id, installation_date, installation_time, installation_at,
        installer_snapshot, supply_sources, generated_by, generated_at, updated_at
      ) values (
        p_sale_id, p_installer_id, local_at::date, local_at::time, p_at,
        p_snapshot, p_sources, p_actor, stamp, stamp
      ) on conflict (sale_id) do update set
        installer_id = excluded.installer_id, installation_date = excluded.installation_date,
        installation_time = excluded.installation_time, installation_at = excluded.installation_at,
        installer_snapshot = excluded.installer_snapshot, supply_sources = excluded.supply_sources,
        generated_by = excluded.generated_by, generated_at = stamp, updated_at = stamp;
    else
      update public.installation_orders set installation_date = local_at::date,
        installation_time = local_at::time, installation_at = p_at, updated_at = stamp
      where sale_id = p_sale_id;
    end if;
    -- Reprinting a PDF must never re-enable a cancelled reminder for the same slot.
    update public.sales set
      installation_date = local_at::date, installation_time = local_at::time,
      installation_at = p_at,
      installation_installer_id = case when p_action = 'pdf' then p_installer_id else o.installer_id end,
      installation_sms_reminder_cancelled_at = case when installation_at = p_at then installation_sms_reminder_cancelled_at end,
      installation_sms_reminder_sent_at = case when installation_at = p_at then installation_sms_reminder_sent_at end,
      installation_sms_reminder_attempted_at = case when installation_at = p_at then installation_sms_reminder_attempted_at end,
      installation_sms_reminder_error = case when installation_at = p_at then installation_sms_reminder_error end
    where id = p_sale_id;
  elsif p_action in ('cancel_reminder', 'resume_reminder', 'clear_date') then
    if s.installation_at is null or (p_action <> 'clear_date' and s.installation_sms_reminder_sent_at is not null) then
      return jsonb_build_object('conflict', 'changed');
    end if;
    if p_action = 'clear_date' then
      update public.sales set installation_date = null, installation_time = null,
        installation_at = null, installation_installer_id = null,
        installation_sms_reminder_cancelled_at = stamp,
        installation_sms_reminder_sent_at = null, installation_sms_reminder_attempted_at = null,
        installation_sms_reminder_error = null where id = p_sale_id;
    else
      update public.sales set installation_sms_reminder_cancelled_at =
        case when p_action = 'cancel_reminder' then stamp end where id = p_sale_id;
    end if;
    update public.installation_orders set updated_at = stamp where sale_id = p_sale_id;
  else
    raise exception 'Unknown installation action';
  end if;
  return jsonb_build_object('version', stamp);
end;
$$;

-- Recheck the live timestamp under the same lock, immediately before sending.
-- The pending row blocks concurrent edits until the SMS provider returns.
create or replace function public.claim_installation_reminder(
  p_sale_id uuid, p_at timestamptz, p_installer_id uuid, p_automation_id uuid,
  p_type text, p_key text, p_phone text, p_sender text, p_message text
) returns uuid
language plpgsql security invoker set search_path = ''
as $$
declare
  v_client_id uuid;
  v_id uuid;
begin
  select client_id into v_client_id from public.sales
    where id = p_sale_id and installation_at = p_at and installation_installer_id = p_installer_id
      and installation_sms_reminder_cancelled_at is null
    for update;
  if not found or not exists (
    select 1 from public.sms_automations where id = p_automation_id
      and trigger_type = 'before_installation' and message_type = p_type and is_active
  ) then return null; end if;
  insert into public.sms_messages (
    client_id, sale_id, recipient_phone, sender, message, status, provider, message_type, deduplication_key
  ) values (v_client_id, p_sale_id, p_phone, p_sender, p_message, 'pending', 'smsapi', p_type, p_key)
  on conflict do nothing returning id into v_id;
  if v_id is not null then
    update public.sales set installation_sms_reminder_attempted_at = now(),
      installation_sms_reminder_error = null where id = p_sale_id;
  end if;
  return v_id;
end;
$$;

revoke all on function public.save_installation_schedule(uuid,timestamptz,text,timestamptz,uuid,jsonb,jsonb,uuid) from public, anon, authenticated;
revoke all on function public.claim_installation_reminder(uuid,timestamptz,uuid,uuid,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.save_installation_schedule(uuid,timestamptz,text,timestamptz,uuid,jsonb,jsonb,uuid) to service_role;
grant execute on function public.claim_installation_reminder(uuid,timestamptz,uuid,uuid,text,text,text,text,text) to service_role;
