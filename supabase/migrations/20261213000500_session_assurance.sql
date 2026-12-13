alter table ams_private.organizations add column require_mfa boolean not null default false;
create table ams_private.platform_assignments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users,
  role text not null check (role in ('programme_lead','system_administrator')),
  programme_id uuid,
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  revoked_at timestamptz,
  check (ends_at is null or ends_at > starts_at),
  check (role='system_administrator' or programme_id is not null)
);
create index platform_by_user on ams_private.platform_assignments(user_id) where revoked_at is null;
alter table ams_private.platform_assignments enable row level security;
revoke all on ams_private.platform_assignments from public, anon, authenticated;

-- Verify server-issued claims against live session and enrollment records.
-- Null organization checks account-level policy only.
create function ams_private.assured(org uuid default null, platform boolean default false)
returns boolean language plpgsql stable security definer set search_path=''
as $$
declare
  claims jsonb := auth.jwt();
  enrolled boolean;
  required boolean;
begin
  if auth.uid() is null or not coalesce((claims->>'exp')::bigint > extract(epoch from statement_timestamp()),false)
    or not exists (select from auth.sessions s where s.user_id=auth.uid()
      and s.id=(claims->>'session_id')::uuid
      and (s.not_after is null or s.not_after>statement_timestamp())) then
    raise sqlstate 'PT401' using message='unauthenticated';
  end if;
  select exists(select from auth.mfa_factors f where f.user_id=auth.uid()
    and f.status='verified' and f.factor_type='totp') into enrolled;
  select platform or enrolled or exists(select from ams_private.organizations o
    where o.id=org and o.require_mfa) into required;
  return not required or (enrolled and coalesce(claims->>'aal'='aal2'
    and claims->'amr' @> '[{"method":"totp"}]'::jsonb,false));
end $$;

create function public.get_platform_context() returns jsonb
language plpgsql stable security definer set search_path=''
as $$
declare roles jsonb;
begin
  perform ams_private.assured();
  select jsonb_agg(jsonb_build_object('role',p.role,'programme_id',p.programme_id) order by p.id)
    into roles from ams_private.platform_assignments p
    where p.user_id=auth.uid() and p.revoked_at is null and p.starts_at<=statement_timestamp()
      and (p.ends_at is null or p.ends_at>statement_timestamp());
  if roles is not null and not ams_private.assured(null,true) then
    raise sqlstate 'PT403' using message='mfa_required';
  end if;
  return jsonb_build_object('roles',coalesce(roles,'[]'::jsonb));
end $$;

create policy scoped_assurance on ams_private.staff_assignments as restrictive
  for select to authenticated using (ams_private.assured(organization_id));

-- Preserve invoker RLS. Check even when there are no assignment rows.
alter function public.get_workspace_context() set schema ams_private;
create function public.get_workspace_context() returns jsonb
language plpgsql stable security invoker set search_path=''
as $$
begin
  if not ams_private.assured() then
    raise sqlstate 'PT403' using message='mfa_required';
  end if;
  return ams_private.get_workspace_context();
end $$;

alter function ams_private.can_act rename to matches_scope;
revoke execute on function ams_private.matches_scope from authenticated;
create function ams_private.can_act(org uuid, operation text, branch uuid default null,
  site uuid default null, team uuid default null)
returns boolean language sql stable security definer set search_path=''
as $$
  select ams_private.assured(org) and ams_private.matches_scope(org,operation,branch,site,team)
$$;
revoke all on function public.get_workspace_context, public.get_platform_context,
  ams_private.assured, ams_private.can_act from public, anon, service_role;
grant execute on function public.get_workspace_context, public.get_platform_context,
  ams_private.assured, ams_private.can_act to authenticated;

-- No direct recipient command outside the checked invitation boundary.
revoke execute on function ams_private.accept_invitation from authenticated;
