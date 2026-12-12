create table private.invitation_mail (
  attempt uuid primary key default gen_random_uuid(),
  invitation uuid not null references private.planner_invitations(id) on delete cascade,
  sender uuid not null,
  started_at timestamptz not null default now(),
  sent_at timestamptz,
  status text not null default 'sending' check (status in ('sending','sent','failed','unknown'))
);
alter table private.invitation_mail enable row level security;
revoke all on private.invitation_mail from public, anon, authenticated;
create index invitation_mail_recent on private.invitation_mail(invitation, started_at desc);
create index invitation_mail_sender on private.invitation_mail(sender, started_at);

-- Only the Edge Function supplies the authenticated actor, after verifying the bearer token.
create function public.claim_invitation_mail(actor uuid, invitation_id uuid, resend boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  invite private.planner_invitations;
  previous private.invitation_mail;
  sender_name text;
  attempt_id uuid;
begin
  select * into invite from private.planner_invitations
    where id=invitation_id and revoked_at is null and accepted_by is null and expires_at>now()
    for update;
  if not found or not exists(select from auth.users where id=actor and email_confirmed_at is not null)
    then return null; end if;
  if invite.target_wedding is null then
    if not exists(select from private.beta_operators where user_id=actor) then return null; end if;
  else
    select display_name into sender_name from public.wedding_members
      where wedding_id=invite.target_wedding and user_id=actor and is_owner;
    if not found then return null; end if;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(actor::text, 17));
  select * into previous from private.invitation_mail where invitation=invitation_id
    order by started_at desc limit 1;
  if not resend and previous.status in ('sent','unknown','sending') then
    return jsonb_build_object('status','existing');
  end if;
  if previous.started_at > now()-interval '1 minute' or
     (select count(*) from private.invitation_mail where sender=actor and started_at>now()-interval '1 hour') >= 10
    then return jsonb_build_object('status','limited'); end if;

  insert into private.invitation_mail(invitation,sender) values(invitation_id,actor)
    returning attempt into attempt_id;
  return jsonb_build_object('attempt',attempt_id,'email',invite.email,'expires',invite.expires_at,
    'sender',sender_name,'grants',invite.feature_grants,
    'wedding',(select name from public.weddings where id=invite.target_wedding));
end $$;

create function public.finish_invitation_mail(attempt_id uuid, outcome text)
returns void language sql security definer set search_path='' as $$
  update private.invitation_mail set status=outcome, sent_at=case when outcome='sent' then now() end
    where attempt=attempt_id and status='sending' and outcome in ('sent','failed','unknown');
$$;

revoke all on function public.claim_invitation_mail(uuid,uuid,boolean),
  public.finish_invitation_mail(uuid,text) from public, anon, authenticated;
grant execute on function public.claim_invitation_mail(uuid,uuid,boolean),
  public.finish_invitation_mail(uuid,text) to service_role;

-- Enrich only rows already visible to the caller through planner_access.
alter function private.planner_access(uuid) rename to planner_access_before_mail;
create function private.planner_access(link_id uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  with access as materialized (select private.planner_access_before_mail(link_id) as data)
  select jsonb_set(data,'{outgoing}',coalesce((
    select jsonb_agg(item || jsonb_build_object(
      'mail_status',case when latest.status='sending' and latest.started_at<now()-interval '1 minute'
        then 'unknown' else latest.status end,
      'sent_at',(select max(sent_at) from private.invitation_mail where invitation=(item->>'id')::uuid)
    ) order by position)
    from jsonb_array_elements(data->'outgoing') with ordinality as outgoing(item,position)
    left join lateral (select status,started_at from private.invitation_mail
      where invitation=(item->>'id')::uuid order by started_at desc limit 1) latest on true
  ),'[]'::jsonb)) from access;
$$;
revoke all on function private.planner_access(uuid) from public, anon;
grant execute on function private.planner_access(uuid) to authenticated;
create or replace function public.planner_access(link_id uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  select private.planner_access(link_id);
$$;
