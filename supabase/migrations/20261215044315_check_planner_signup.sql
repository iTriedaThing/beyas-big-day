-- Signup preflight for signed-out recipients. The private schema stays outside the Data API.
begin;

create function private.check_planner_signup(invitation uuid, email text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select from private.planner_invitations i
    where i.id = invitation and i.email = lower(btrim(check_planner_signup.email))
      and i.revoked_at is null and i.accepted_by is null and i.expires_at > now()
  );
$$;

-- Bind the helper at creation so anon needs only function execution, without private schema usage.
create function public.check_planner_signup(invitation text, email text) returns boolean
language sql stable security invoker set search_path = ''
return case
  when invitation ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    and length(btrim(email)) between 3 and 254
  then private.check_planner_signup(invitation::uuid, email)
  else false
end;

revoke all on function private.check_planner_signup(uuid,text), public.check_planner_signup(text,text)
  from public, anon, authenticated, service_role, supabase_auth_admin;
grant execute on function private.check_planner_signup(uuid,text), public.check_planner_signup(text,text) to anon;

commit;
