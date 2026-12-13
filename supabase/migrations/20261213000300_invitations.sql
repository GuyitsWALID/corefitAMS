-- Issuance and delivery are trusted server operations. Never grant table
-- access to the web roles. The link carries a separate random UUID secret.
create table ams_private.invitations (
  id uuid primary key default gen_random_uuid(),
  secret_hash bytea not null unique check (octet_length(secret_hash)=32),
  inviter uuid not null references auth.users,
  email text not null check (btrim(email) <> ''),
  recipient uuid references auth.users,
  organization_id uuid not null references ams_private.organizations,
  role text not null check (role in ('organization_administrator','branch_manager','head_coach','performance_coach')),
  branch_id uuid,
  site_id uuid,
  team_id uuid,
  actions text[] not null check (array_position(actions,null) is null),
  issued_at timestamptz not null default clock_timestamp(),
  state text not null default 'pending' check (state in ('pending','accepted','revoked','superseded')),
  replaces uuid unique references ams_private.invitations,
  assignment_id uuid unique references ams_private.staff_assignments,
  check ((state='accepted') = (assignment_id is not null)),
  check (site_id is null or branch_id is not null),
  check (role <> 'branch_manager' or branch_id is not null),
  foreign key (organization_id,branch_id) references ams_private.branches(organization_id,id),
  foreign key (organization_id,branch_id,site_id) references ams_private.sites(organization_id,branch_id,id),
  foreign key (organization_id,team_id) references ams_private.teams(organization_id,id)
);

create table ams_private.invitation_events (
  id bigint generated always as identity primary key,
  invitation_id uuid not null references ams_private.invitations,
  actor uuid references auth.users, -- null for delivery worker
  occurred_at timestamptz not null default clock_timestamp(),
  event text not null check (event in ('issue','resend','revoke','accept','initial','reminder')),
  outcome text not null check (outcome in ('ok','denied','failed'))
);
create index invitation_history on ams_private.invitation_events(invitation_id,id);
create unique index one_successful_delivery on ams_private.invitation_events(invitation_id,event)
  where outcome='ok' and event in ('initial','reminder');
alter table ams_private.invitations enable row level security;
alter table ams_private.invitation_events enable row level security;
revoke all on ams_private.invitations, ams_private.invitation_events from public, anon, authenticated;

create function ams_private.log_issue() returns trigger language plpgsql set search_path=''
as $$
begin
  insert into ams_private.invitation_events(invitation_id,actor,event,outcome)
    values (new.id,new.inviter,'issue','ok');
  return new;
end $$;
create trigger invitation_issued after insert on ams_private.invitations
  for each row execute function ams_private.log_issue();

-- Owner-only. A replacement receives a new ID, new digest and fresh clock.
create function ams_private.manage_invitation(target uuid, actor_id uuid, command text,
  replacement_hash bytea default null) returns uuid language plpgsql set search_path=''
as $$
declare
  invite ams_private.invitations;
  result uuid;
begin
  if actor_id is null or command is null or command not in ('revoke','resend') then
    raise exception 'Invalid management request';
  end if;
  select * into strict invite from ams_private.invitations where id=target for update;
  if invite.state='pending' and invite.inviter=actor_id then
    update ams_private.invitations
      set state=case when command='revoke' then 'revoked' else 'superseded' end where id=target;
    if command='resend' then
      insert into ams_private.invitations(secret_hash,inviter,email,recipient,organization_id,
        role,branch_id,site_id,team_id,actions,replaces)
      values (replacement_hash,actor_id,invite.email,invite.recipient,invite.organization_id,
        invite.role,invite.branch_id,invite.site_id,invite.team_id,invite.actions,target)
      returning id into result;
    else
      result := target;
    end if;
  end if;
  insert into ams_private.invitation_events(invitation_id,actor,event,outcome)
    values (target,actor_id,command,case when result is null then 'denied' else 'ok' end);
  return result;
end $$;

-- The worker locks one eligible invitation until it records the delivery
-- outcome and commits. Retry external sends with (id, kind) as idempotency key.
create function ams_private.next_delivery(kind text) returns uuid language sql volatile set search_path=''
as $$
  select i.id from ams_private.invitations i
  where i.state='pending' and i.issued_at + interval '168 hours' > clock_timestamp()
    and (kind='initial' or (kind='reminder' and i.issued_at + interval '72 hours' <= clock_timestamp()))
    and not exists (select from ams_private.invitation_events e
      where e.invitation_id=i.id and e.event=kind and e.outcome='ok')
  order by (select max(e.occurred_at) from ams_private.invitation_events e
            where e.invitation_id=i.id and e.event=kind) nulls first,
           i.issued_at,i.id limit 1 for update skip locked
$$;

-- Return only delivery outcomes for invitations the caller issued.
create function ams_private.delivery_history() returns table (
  invitation_id uuid, kind text, outcome text, occurred_at timestamptz
) language sql stable security definer set search_path=''
as $$
  select i.id,e.event,e.outcome,e.occurred_at from ams_private.invitations i
  join ams_private.invitation_events e on e.invitation_id=i.id
  where i.inviter=(select auth.uid()) and e.event in ('initial','reminder')
    and ams_private.can_act(i.organization_id,'manage_invitations',i.branch_id,i.site_id,i.team_id)
  order by e.id desc
$$;

create function ams_private.accept_invitation(secret uuid) returns boolean
language plpgsql security definer set search_path=''
as $$
declare
  invite ams_private.invitations;
  caller uuid := auth.uid();
  granted_id uuid;
begin
  select * into invite from ams_private.invitations
    where secret_hash=sha256(uuid_send(secret)) for update;
  if not found then return false; end if;
  if invite.state='pending' and invite.issued_at + interval '168 hours' > clock_timestamp()
    and (invite.recipient is null or invite.recipient=caller)
    and exists (select from auth.users u where u.id=caller and u.email_confirmed_at is not null
      and lower(btrim(u.email))=lower(btrim(invite.email)))
    and exists (select from ams_private.organizations o where o.id=invite.organization_id and o.active)
  then
    insert into ams_private.staff_assignments(user_id,organization_id,role,branch_id,site_id,team_id,actions)
      values (caller,invite.organization_id,invite.role,invite.branch_id,invite.site_id,invite.team_id,invite.actions)
      returning id into granted_id;
    update ams_private.invitations set state='accepted',assignment_id=granted_id where id=invite.id;
  end if;
  insert into ams_private.invitation_events(invitation_id,actor,event,outcome)
    values (invite.id,caller,'accept',case when granted_id is null then 'denied' else 'ok' end);
  return granted_id is not null;
end $$;

revoke all on function ams_private.log_issue, ams_private.manage_invitation,
  ams_private.next_delivery, ams_private.delivery_history, ams_private.accept_invitation
  from public, anon, authenticated, service_role;
grant execute on function ams_private.delivery_history, ams_private.accept_invitation to authenticated;
