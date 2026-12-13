-- Stage 1. Only organization workspaces are exposed. Platform roles have a separate scope.
create schema ams_private;
revoke all on schema ams_private from public, anon, authenticated;
grant usage on schema ams_private to authenticated;

create table ams_private.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (btrim(name) <> ''),
  active boolean not null default true
);
create table ams_private.branches (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ams_private.organizations,
  name text not null check (btrim(name) <> ''),
  unique (organization_id, id)
);
create table ams_private.sites (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  branch_id uuid not null,
  name text not null check (btrim(name) <> ''),
  foreign key (organization_id, branch_id) references ams_private.branches (organization_id, id),
  unique (organization_id, branch_id, id)
);
create table ams_private.teams (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ams_private.organizations,
  name text not null check (btrim(name) <> ''),
  unique (organization_id, id)
);
create table ams_private.staff_assignments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id),
  organization_id uuid not null references ams_private.organizations,
  role text not null check (role in ('organization_administrator','branch_manager','head_coach','performance_coach')),
  branch_id uuid,
  site_id uuid,
  team_id uuid,
  -- Explicit grants only until the role matrix is provisioned.
  actions text[] not null default '{}' check (array_position(actions, null) is null),
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  revoked_at timestamptz,
  check (ends_at is null or ends_at > starts_at),
  check (site_id is null or branch_id is not null),
  check (role <> 'branch_manager' or branch_id is not null),
  foreign key (organization_id, branch_id) references ams_private.branches (organization_id, id),
  foreign key (organization_id, branch_id, site_id) references ams_private.sites (organization_id, branch_id, id),
  foreign key (organization_id, team_id) references ams_private.teams (organization_id, id)
);
create index active_assignments_by_user on ams_private.staff_assignments (user_id, organization_id)
  where revoked_at is null;

-- API clients have no mutation path. Only grants and organization labels are
-- readable via invoker rights. Locations and teams remain deny-by-default.
alter table ams_private.organizations enable row level security;
alter table ams_private.branches enable row level security;
alter table ams_private.sites enable row level security;
alter table ams_private.teams enable row level security;
alter table ams_private.staff_assignments enable row level security;
revoke all on all tables in schema ams_private from public, anon, authenticated;
grant select on ams_private.organizations, ams_private.staff_assignments to authenticated;
create policy own_live_assignments on ams_private.staff_assignments
  for select to authenticated using (
    user_id = (select auth.uid()) and revoked_at is null
    and starts_at <= statement_timestamp()
    and (ends_at is null or ends_at > statement_timestamp())
  );
create policy assigned_organizations on ams_private.organizations
  for select to authenticated using (
    active and exists (select 1 from ams_private.staff_assignments a where a.organization_id = organizations.id)
  );

create function public.get_workspace_context() returns jsonb
language sql stable security invoker set search_path = ''
as $$
  select jsonb_build_object('assignments', coalesce(jsonb_agg(jsonb_build_object(
    'assignment_id', a.id,
    'organization_id', o.id,
    'organization_name', o.name,
    'role', a.role,
    'branch_id', a.branch_id,
    'site_id', a.site_id,
    'team_id', a.team_id,
    'actions', a.actions
  ) order by o.name, a.id), '[]'::jsonb))
  from ams_private.staff_assignments a
  join ams_private.organizations o on o.id = a.organization_id
  where a.user_id = (select auth.uid());
$$;
revoke execute on function public.get_workspace_context() from public, anon, authenticated, service_role;
grant execute on function public.get_workspace_context() to authenticated;
