-- Only the checked RPC is callable by the adapter. Receipts contain neither
-- request bodies nor responses. Replays resolve current metadata under fresh grants.
create table ams_private.invitation_receipts (
  caller uuid not null references auth.users,
  operation text not null,
  request_id uuid not null,
  fingerprint bytea not null,
  result_id uuid references ams_private.invitations,
  primary key(caller,operation,request_id)
);
create table ams_private.delivery_material (
  invitation_id uuid primary key references ams_private.invitations,
  secret uuid not null
);
alter table ams_private.invitation_receipts enable row level security;
alter table ams_private.delivery_material enable row level security;
revoke all on ams_private.invitation_receipts,ams_private.delivery_material
  from public,anon,authenticated,service_role;
alter table ams_private.invitations add column initial_admin boolean not null default false;

create function ams_private.invite_metadata(i ams_private.invitations) returns jsonb
language sql stable set search_path='' set timezone='UTC'
as $$
  select jsonb_build_object('organization_id',i.organization_id,'branch_id',i.branch_id,
    'site_id',i.site_id,'team_id',i.team_id,'invitation_id',i.id,'role',i.role,
    'actions',i.actions,'email',i.email,'state',case when i.state='pending'
      and i.issued_at+interval '168 hours'<=statement_timestamp() then 'expired' else i.state end,
    'expires_at',to_char(i.issued_at+interval '168 hours','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'delivery_status',case when i.state in ('revoked','superseded')
      or (i.state='pending' and i.issued_at+interval '168 hours'<=statement_timestamp()) then 'cancelled'
      else coalesce((select case when e.outcome='ok' then 'sent' else 'failed' end
        from ams_private.invitation_events e where e.invitation_id=i.id and e.event in ('initial','reminder')
        order by e.id desc limit 1),'queued') end)
$$;

create function ams_private.issuer_covers(i ams_private.invitations) returns boolean
language sql stable set search_path=''
as $$
  select exists (select from ams_private.staff_assignments a
    where a.user_id=auth.uid() and a.organization_id=i.organization_id
      and a.role='organization_administrator' and a.revoked_at is null
      and a.starts_at<=statement_timestamp() and (a.ends_at is null or a.ends_at>statement_timestamp())
      and 'manage_invitations'=any(a.actions) and i.actions <@ a.actions
      and (a.branch_id is null or a.branch_id=i.branch_id)
      and (a.site_id is null or a.site_id=i.site_id)
      and (a.team_id is null or a.team_id=i.team_id))
$$;

create function public.staff_invitation_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path=''
as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  request_key uuid;
  body_hash bytea := sha256(convert_to(payload::text,'UTF8'));
  prior ams_private.invitation_receipts;
  invite ams_private.invitations;
  org uuid;
  link uuid;
  target uuid;
  platform_admin boolean;
  platform_ok boolean;
  allowed_keys text[] := array['operation','request_id'];
begin
  if not ams_private.assured() then raise sqlstate 'PT403' using message='mfa_required'; end if;
  if op='issue' then
    allowed_keys := allowed_keys || array['organization_id','branch_id','site_id','team_id','role','email','actions'];
  elsif op='list' then allowed_keys := array_append(allowed_keys,'organization_id');
  elsif op in ('revoke','resend') then allowed_keys := array_append(allowed_keys,'invitation_id');
  elsif op='accept' then allowed_keys := array_append(allowed_keys,'secret');
  else raise sqlstate 'PT422' using message='validation_failed';
  end if;
  if not (payload ?& allowed_keys) or payload-allowed_keys <> '{}'::jsonb
     or exists(select from jsonb_each(payload) f where f.key<>'actions'
       and jsonb_typeof(f.value)<>'string' and not (f.key in ('branch_id','site_id','team_id') and f.value='null')) then
    raise sqlstate 'PT422' using message='validation_failed';
  end if;
  request_key := (payload->>'request_id')::uuid;
  perform pg_advisory_xact_lock(hashtextextended(caller_id::text||op||request_key::text,0));
  select * into prior from ams_private.invitation_receipts
    where caller=caller_id and operation=op and request_id=request_key;
  if prior.fingerprint<>body_hash then raise sqlstate 'PT409' using message='conflict'; end if;

  if op='accept' then
    link := (payload->>'secret')::uuid;
    select * into invite from ams_private.invitations where secret_hash=sha256(uuid_send(link)) for update;
    if not found or prior.caller is not null or invite.state<>'pending'
       or invite.issued_at+interval '168 hours'<=clock_timestamp()
       or (invite.recipient is not null and invite.recipient<>caller_id)
       or not exists(select from ams_private.organizations where id=invite.organization_id and active)
       or not exists(select from auth.users u where u.id=caller_id and u.email_confirmed_at is not null
         and lower(btrim(u.email))=lower(btrim(invite.email))) then
      raise sqlstate 'PT404' using message='invitation_unavailable';
    end if;
    if not ams_private.assured(invite.organization_id) then raise sqlstate 'PT403' using message='mfa_required'; end if;
    if not ams_private.accept_invitation(link) then raise sqlstate 'PT404' using message='invitation_unavailable'; end if;
    insert into ams_private.invitation_receipts values(caller_id,op,request_key,body_hash,invite.id);
    delete from ams_private.delivery_material where invitation_id=invite.id;
    return '{"accepted":true}';
  end if;

  if op in ('revoke','resend') then
    select * into invite from ams_private.invitations
      where id=(payload->>'invitation_id')::uuid and inviter=caller_id for update;
    if not found then raise sqlstate 'PT404' using message='invitation_unavailable'; end if;
    org := invite.organization_id;
  else
    org := (payload->>'organization_id')::uuid;
  end if;
  select exists(select from ams_private.platform_assignments p where p.user_id=caller_id
    and p.role='system_administrator' and p.revoked_at is null and p.starts_at<=statement_timestamp()
    and (p.ends_at is null or p.ends_at>statement_timestamp())) into platform_admin;
  platform_ok := platform_admin and ams_private.assured(null,true);
  if not ams_private.assured(org) or (platform_admin and not platform_ok) then
    raise sqlstate 'PT403' using message='mfa_required';
  end if;
  if not exists(select from ams_private.organizations where id=org and active) then
    raise sqlstate 'PT403' using message='forbidden';
  end if;
  if op='list' then
    if not platform_ok and not exists(select from ams_private.staff_assignments a
      where a.user_id=caller_id and a.organization_id=org and a.role='organization_administrator'
        and a.revoked_at is null and a.starts_at<=statement_timestamp()
        and (a.ends_at is null or a.ends_at>statement_timestamp()) and 'manage_invitations'=any(a.actions)) then
      raise sqlstate 'PT403' using message='forbidden';
    end if;
    insert into ams_private.invitation_receipts values(caller_id,op,request_key,body_hash,null)
      on conflict do nothing;
    return jsonb_build_object('invitations',coalesce((select jsonb_agg(ams_private.invite_metadata(i)
      order by i.issued_at desc,i.id) from ams_private.invitations i where i.organization_id=org
      and i.inviter=caller_id and (case when i.initial_admin then platform_ok else ams_private.issuer_covers(i) end)),'[]'));
  end if;

  if op='issue' then
    invite.organization_id := org;
    invite.branch_id := (payload->>'branch_id')::uuid;
    invite.site_id := (payload->>'site_id')::uuid;
    invite.team_id := (payload->>'team_id')::uuid;
    invite.email := lower(btrim(payload->>'email'));
    invite.role := payload->>'role';
    if invite.email !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'
      or length(invite.email)>254 or jsonb_typeof(payload->'actions')<>'array' then
      raise sqlstate 'PT422' using message='validation_failed';
    end if;
    invite.actions := array(select jsonb_array_elements_text(payload->'actions'));
    if invite.role not in ('organization_administrator','branch_manager','head_coach','performance_coach')
      or not invite.actions <@ array['entry','finalize','manage_invitations']
      or ('manage_invitations'=any(invite.actions) and invite.role<>'organization_administrator') then
      raise sqlstate 'PT403' using message='forbidden';
    end if;
    invite.initial_admin := platform_ok and invite.role='organization_administrator'
      and invite.branch_id is null and invite.site_id is null and invite.team_id is null;
  end if;
  if not (case when invite.initial_admin then platform_ok else ams_private.issuer_covers(invite) end) then
    raise sqlstate 'PT403' using message='forbidden';
  end if;
  if prior.result_id is not null then
    target := prior.result_id;
  else
    link := gen_random_uuid();
    if invite.initial_admin and op<>'revoke' then
      perform from ams_private.organizations where id=org for update;
      if exists(select from ams_private.staff_assignments where organization_id=org
        and role='organization_administrator' and revoked_at is null and (ends_at is null or ends_at>now()))
        or exists(select from ams_private.invitations where organization_id=org
          and initial_admin and state='pending' and id is distinct from invite.id
          and issued_at+interval '168 hours'>clock_timestamp()) then
        raise sqlstate 'PT409' using message='conflict';
      end if;
    end if;
    if op='issue' then
      select id into invite.recipient from auth.users where lower(email)=invite.email limit 1;
      insert into ams_private.invitations(secret_hash,inviter,email,recipient,organization_id,role,
        branch_id,site_id,team_id,actions,initial_admin)
      values(sha256(uuid_send(link)),caller_id,invite.email,invite.recipient,org,invite.role,
        invite.branch_id,invite.site_id,invite.team_id,invite.actions,invite.initial_admin)
      returning id into target;
    else
      target := ams_private.manage_invitation(invite.id,caller_id,op,sha256(uuid_send(link)));
      if target is null then raise sqlstate 'PT404' using message='invitation_unavailable'; end if;
      delete from ams_private.delivery_material where invitation_id=invite.id;
      if op='resend' then
        update ams_private.invitations set initial_admin=invite.initial_admin where id=target;
      end if;
    end if;
    if op<>'revoke' then insert into ams_private.delivery_material values(target,link); end if;
    insert into ams_private.invitation_receipts values(caller_id,op,request_key,body_hash,target);
  end if;
  return (select ams_private.invite_metadata(i) from ams_private.invitations i where id=target);
exception when invalid_text_representation or check_violation or foreign_key_violation then
  raise sqlstate 'PT422' using message='validation_failed';
end $$;
revoke all on function ams_private.issuer_covers,ams_private.invite_metadata,
  ams_private.delivery_history,public.staff_invitation_command from public,anon,authenticated,service_role;
grant execute on function public.staff_invitation_command to authenticated;
