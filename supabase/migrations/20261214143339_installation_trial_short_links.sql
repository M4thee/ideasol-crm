-- Index existing and future invitations without rewriting their tokens.
create function public.installation_invitation_keys(items jsonb)
returns text[] language sql immutable strict parallel safe
set search_path = ''
as $$
  select array(select left(item->>'token', 24) from jsonb_array_elements(items) item)
$$;
revoke all on function public.installation_invitation_keys(jsonb) from public, anon, authenticated;
grant execute on function public.installation_invitation_keys(jsonb) to service_role;

create index installation_scheduling_invitation_keys_idx
  on public.installation_scheduling_trials using gin (public.installation_invitation_keys(invitations));

-- A short link identifies an invitation only. The same OTP checks apply to both formats.
create function public.installation_trial_by_key(p_key text)
returns setof public.installation_scheduling_trials
language sql stable security invoker
set search_path = ''
as $$
  select t.* from public.installation_scheduling_trials t
  where p_key ~ '^[0-9a-f]{24}$'
    and public.installation_invitation_keys(t.invitations) @> array[p_key]
  limit 2
$$;
revoke all on function public.installation_trial_by_key(text) from public, anon, authenticated;
grant execute on function public.installation_trial_by_key(text) to service_role;
