begin;
-- Module permissions depend on profiles.role. An ordinary user may update their
-- own contact details but must not turn themselves into an administrator.
create or replace function private.guard_profile_privilege_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
 if new.role is distinct from old.role or new.is_active is distinct from old.is_active then
  if auth.uid() is not null and coalesce(auth.role(), '') <> 'service_role'
     and not exists(select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin' and p.is_active is not false) then
   raise exception 'Only an administrator can change profile role or activation' using errcode = '42501';
  end if;
 end if;
 return new;
end;
$$;
revoke all on function private.guard_profile_privilege_change() from public, anon, authenticated;
create trigger guard_profile_privilege_change before update of role, is_active on public.profiles
for each row execute function private.guard_profile_privilege_change();
commit;
