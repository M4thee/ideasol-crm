-- Run with psql -f test/installationSchedule.fixture.sql against a fresh disposable database.
\set ON_ERROR_STOP on
begin;
create role service_role;
create role anon;
create role authenticated;
create table public.sales (id uuid primary key, client_id uuid, installation_date date, installation_time time, installation_at timestamptz, installation_installer_id uuid, installation_sms_reminder_attempted_at timestamptz, installation_sms_reminder_error text, installation_sms_reminder_sent_at timestamptz);
create table public.installation_orders (id uuid primary key default gen_random_uuid(),sale_id uuid unique not null references sales(id),installer_id uuid not null,installation_date date not null,installation_time time, installation_at timestamptz, installer_snapshot jsonb not null,supply_sources jsonb not null,generated_at timestamptz not null, generated_by uuid,updated_at timestamptz not null);
create table public.sms_automations (id uuid primary key, message_type text, trigger_type text, is_active boolean);
create table public.sms_messages (id uuid primary key default gen_random_uuid(), client_id uuid, sale_id uuid references sales(id), recipient_phone text, sender text, message text, status text, provider text, message_type text, deduplication_key text);
create unique index sms_messages_active_deduplication_key_idx on public.sms_messages (deduplication_key) where deduplication_key is not null and status in ('pending','sent');
\ir ../supabase/migrations/20261229114805_installation_schedule_reminders.sql

do $$
declare
  sid uuid := gen_random_uuid();
  installer uuid := gen_random_uuid();
  actor uuid := gen_random_uuid();
  automation uuid := gen_random_uuid();
  t1 timestamptz := '2027-01-04 09:00+01';
  t2 timestamptz := '2027-01-11 09:00+01';
  rev timestamptz;
  msg_id uuid;
  cfg jsonb := '{"panels":"ideasol"}';
begin
  assert not exists(select 1 from public.sales);
  insert into public.sales(id) values(sid);
  insert into public.sms_automations values(automation,'installation_reminder_24h','before_installation',true);
  perform public.save_installation_schedule(sid,null,'pdf',t1,installer,'{}',cfg,actor);
  select updated_at into strict rev from public.installation_orders where sale_id=sid;
  assert (select installation_time = '09:00' and installation_date = '2027-01-04' from public.sales where id=sid);
  perform public.save_installation_schedule(sid,rev,'cancel_reminder');
  assert (select installation_sms_reminder_cancelled_at is not null and installation_at=t1 from public.sales where id=sid);
  assert public.claim_installation_reminder(sid,t1,installer,automation,'installation_reminder_24h','first','dummy','test','test') is null;
  assert public.save_installation_schedule(sid,rev,'pdf',t2,installer,'{}',cfg,actor)->>'conflict'='changed';
  select updated_at into rev from public.installation_orders where sale_id=sid;
  perform public.save_installation_schedule(sid,rev,'pdf',t1,installer,'{}',cfg,actor);
  assert (select installation_sms_reminder_cancelled_at is not null from public.sales where id=sid);
  select updated_at into rev from public.installation_orders where sale_id=sid;
  perform public.save_installation_schedule(sid,rev,'resume_reminder');
  assert (select installation_sms_reminder_cancelled_at is null from public.sales where id=sid);
  select updated_at into rev from public.installation_orders where sale_id=sid;
  perform public.save_installation_schedule(sid,rev,'reschedule',t2);
  assert (select count(*)=1 from public.installation_orders where sale_id=sid and installation_at=t2 and installer_id=installer and supply_sources=cfg);
  assert (select count(*)=0 from public.sales where id=sid and installation_at between t1-interval '30 min' and t1);
  assert (select count(*)=1 from public.sales where id=sid and installation_at between t2-interval '30 min' and t2 and installation_sms_reminder_cancelled_at is null);
  assert public.claim_installation_reminder(sid,t1,installer,automation,'installation_reminder_24h','first','dummy','test','test') is null;
  select updated_at into rev from public.installation_orders where sale_id=sid;
  msg_id := public.claim_installation_reminder(sid,t2,installer,automation,'installation_reminder_24h','second','dummy','test','test');
  assert msg_id is not null;
  assert public.save_installation_schedule(sid,rev,'cancel_reminder')->>'conflict'='sending';
  assert public.save_installation_schedule(sid,rev,'reschedule',t1)->>'conflict'='sending';
  update public.sms_messages set status='sent' where id=msg_id;
  update public.sales set installation_sms_reminder_sent_at=now() where id=sid;
  assert public.claim_installation_reminder(sid,t2,installer,automation,'installation_reminder_24h','second','dummy','test','test') is null;
  assert public.save_installation_schedule(sid,rev,'cancel_reminder')->>'conflict'='changed';
  perform public.save_installation_schedule(sid,rev,'clear_date');
  assert (select installation_date is null and installation_at is null and installation_time is null and installation_sms_reminder_cancelled_at is not null from public.sales where id=sid);
  assert public.claim_installation_reminder(sid,t2,installer,automation,'installation_reminder_24h','cleared','dummy','test','test') is null;
  select updated_at into rev from public.installation_orders where sale_id=sid;
  perform public.save_installation_schedule(sid,rev,'reschedule',t2 + interval '1 hour');
  assert (select installation_sms_reminder_cancelled_at is null and installation_sms_reminder_sent_at is null and installation_time='10:00' and installation_installer_id=installer from public.sales where id=sid);
  assert (select count(*)=1 from public.sms_messages);
  assert (select count(*)=2 from pg_proc where proname in ('save_installation_schedule','claim_installation_reminder') and not has_function_privilege('authenticated',oid,'execute') and not has_function_privilege('anon',oid,'execute') and has_function_privilege('service_role',oid,'execute'));
end $$;
rollback;
