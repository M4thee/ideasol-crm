-- Integration test. All fixtures and temporary permission changes are rolled back.
begin;
do $$
declare actor uuid; visible_client uuid; hidden_client uuid; c uuid;
begin
 select p.id, cl.id into actor, visible_client from public.profiles p
 join public.clients cl on cl.assigned_user_id = p.id
 where p.role = 'seller' and not exists(select 1 from public.user_profiles legacy where legacy.id=p.id and legacy.role in ('admin','owner','cc','manager')) and p.is_active is not false and cl.business_area = 'ideasol'
 and not exists(select 1 from public.grant_cases g where g.client_id = cl.id)
 limit 1;
 if actor is null then raise exception 'No suitable test actor/client'; end if;
 select id into hidden_client from public.clients where assigned_user_id is distinct from actor
 and business_area = 'ideasol' and not exists(select 1 from public.grant_cases g where g.client_id = clients.id) limit 1;
 if hidden_client is null then raise exception 'No second test client'; end if;
 perform set_config('test.grants_actor',actor::text,true);
 insert into public.user_permissions(user_id, grants, grants_view, ideasol)
 values(actor,false,true,true) on conflict(user_id) do update set grants=false, grants_view=true, ideasol=true;
 insert into public.grant_cases(client_id,program,data,status,created_by,updated_by)
 values(visible_client,'pme2','{"firstName":"Test","lastName":"Access","identityNumber":"SECRET","storageCost":"99999"}','sent',actor,actor)
 returning id into c;
 perform set_config('test.grants_case',c::text,true);
 insert into public.grant_cases(client_id,program,data,created_by,updated_by)
 values(hidden_client,'pme2','{"firstName":"Hidden","lastName":"Client"}',actor,actor);
end $$;
select set_config('request.jwt.claims', json_build_object('sub',current_setting('test.grants_actor'),'role','authenticated')::text, true);
set local role authenticated;
do $$ declare n integer;
begin
 select count(*) into n from public.grant_case_progress;
 if n <> 1 then raise exception 'Viewer should see exactly their test client, saw %',n; end if;
 select count(*) into n from public.grant_cases;
 if n <> 0 then raise exception 'Viewer accessed sensitive case data'; end if;
 if (select registration_status from public.grant_case_progress) <> 'in_progress' then raise exception 'Sending client documents falsely marked application submitted'; end if;
 begin
  update public.grant_case_progress set technical_number='forbidden';
  raise exception 'Viewer could update progress';
 exception when insufficient_privilege then null; end;
 begin
  perform * from public.grant_deliveries;
  raise exception 'Viewer could read delivery credentials';
 exception when insufficient_privilege then null; end;
 update public.user_permissions set grants=true,updated_by=auth.uid() where user_id=auth.uid();
 if exists(select 1 from public.user_permissions where user_id=auth.uid() and grants) then raise exception 'Viewer escalated grants permission'; end if;
end $$;
reset role;
update public.user_permissions set grants=true,grants_view=false where user_id=current_setting('test.grants_actor')::uuid;
set local role authenticated;
do $$ begin
 if (select count(*) from public.grant_cases) <> 1 then raise exception 'Editor cannot read own case or can read another client'; end if;
 if (select count(*) from public.grant_case_progress) <> 1 then raise exception 'Editor should also see progress without separate view flag'; end if;
 begin
  update public.grant_cases set data='{}';
  raise exception 'Browser should not directly edit grant cases';
 exception when insufficient_privilege then null; end;
end $$;
reset role;
update public.grant_case_progress set registration_status='submitted', submitted_at='2026-11-18T12:00:00Z', technical_number='TECH/123',program_number='PME2/123',revision=revision+1
 where case_id=current_setting('test.grants_case')::uuid;
update public.grant_cases set data=data || '{"lastName":"Updated"}' where id=current_setting('test.grants_case')::uuid;
do $$ begin
 if not exists(select 1 from public.grant_case_progress where case_id=current_setting('test.grants_case')::uuid and client_name='Test Updated' and registration_status='submitted' and technical_number='TECH/123' and registered_at is null) then raise exception 'Manual progress lost after document data update'; end if;
end $$;
update public.user_permissions set grants=false,grants_view=false where user_id=current_setting('test.grants_actor')::uuid;
set local role authenticated;
do $$ begin
 if exists(select 1 from public.grant_case_progress) or exists(select 1 from public.grant_cases) then raise exception 'Revoked user can still read grants'; end if;
end $$;
reset role;
rollback;
select 'PASS: view/edit permissions, client isolation, no sensitive access, no escalation, manual filing and document status separation; fixtures rolled back' as result;
