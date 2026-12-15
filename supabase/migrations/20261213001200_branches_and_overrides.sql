-- Stage 3.3: Role templates, bounded permission overrides with audit trail,
-- cross-branch team-site links, one primary branch per active enrolment, and
-- internal branch movement without transfer (P14, P23, P45).

-- 1. Fixed organization role templates and bounded configurable actions (P23)
create table ams_private.role_templates (
  role text primary key check (role in ('organization_administrator','branch_manager','head_coach','performance_coach')),
  default_actions text[] not null check (array_position(default_actions, null) is null),
  allowed_actions text[] not null check (array_position(allowed_actions, null) is null),
  check (default_actions <@ allowed_actions)
);

insert into ams_private.role_templates (role, default_actions, allowed_actions) values
  ('organization_administrator', array['entry','finalize','register_athletes','manage_invitations'],
                                 array['entry','finalize','register_athletes','manage_invitations','approve_corrections']),
  ('branch_manager',             array['entry'],
                                 array['entry','finalize','register_athletes']),
  ('head_coach',                 array['entry','finalize'],
                                 array['entry','finalize','register_athletes','approve_corrections']),
  ('performance_coach',          array['entry'],
                                 array['entry','finalize','register_athletes'])
on conflict (role) do nothing;

create table ams_private.assignment_override_audit (
  id bigint generated always as identity primary key,
  organization_id uuid not null references ams_private.organizations(id),
  assignment_id uuid not null references ams_private.staff_assignments(id),
  actor uuid not null references auth.users(id),
  previous_actions text[] not null,
  new_actions text[] not null,
  reason text,
  occurred_at timestamptz not null default now()
);

-- 2. Team-site links: one team can test at multiple sites across branches within one org (P11)
create table ams_private.team_sites (
  organization_id uuid not null,
  team_id uuid not null,
  branch_id uuid not null,
  site_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (organization_id, team_id, site_id),
  foreign key (organization_id, team_id) references ams_private.teams (organization_id, id),
  foreign key (organization_id, branch_id, site_id) references ams_private.sites (organization_id, branch_id, id)
);

-- 3. Enrolments and dated branch assignments (P14, P45)
create table ams_private.enrolments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ams_private.organizations(id),
  athlete_ref uuid not null,
  status text not null default 'active' check (status in ('active','ended')),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  unique (organization_id, id),
  check (ended_at is null or ended_at >= started_at)
);

create table ams_private.enrolment_branches (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  enrolment_id uuid not null,
  branch_id uuid not null,
  is_primary boolean not null default false,
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  foreign key (organization_id, enrolment_id) references ams_private.enrolments (organization_id, id),
  foreign key (organization_id, branch_id) references ams_private.branches (organization_id, id),
  check (ends_at is null or ends_at > starts_at)
);

-- Reject two concurrent primary branches per active enrolment.
create unique index one_active_primary_branch
  on ams_private.enrolment_branches (enrolment_id)
  where is_primary and ends_at is null;

-- Prevent duplicate active assignments to the same branch on one enrolment.
create unique index one_active_enrolment_branch
  on ams_private.enrolment_branches (enrolment_id, branch_id)
  where ends_at is null;

-- Deferred constraint trigger: reject zero active primary branches on an active enrolment.
create function ams_private.check_enrolment_primary_branch() returns trigger
language plpgsql set search_path = '' as $$
declare
  eid uuid := coalesce(new.enrolment_id, old.enrolment_id);
  active_enrolment boolean;
  primary_count integer;
begin
  select (status = 'active') into active_enrolment
    from ams_private.enrolments where id = eid;
  if coalesce(active_enrolment, false) then
    select count(*) into primary_count
      from ams_private.enrolment_branches
      where enrolment_id = eid and is_primary and ends_at is null;
    if primary_count <> 1 then
      raise exception 'primary_branch_required' using errcode = 'PT422';
    end if;
  end if;
  return null;
end $$;

create constraint trigger enforce_active_enrolment_primary
  after insert or update or delete on ams_private.enrolment_branches
  deferrable initially deferred
  for each row execute function ams_private.check_enrolment_primary_branch();

create function ams_private.check_enrolment_on_status() returns trigger
language plpgsql set search_path = '' as $$
declare
  primary_count integer;
begin
  if new.status = 'active' then
    select count(*) into primary_count
      from ams_private.enrolment_branches
      where enrolment_id = new.id and is_primary and ends_at is null;
    if primary_count <> 1 then
      raise exception 'primary_branch_required' using errcode = 'PT422';
    end if;
  end if;
  return null;
end $$;

create constraint trigger enforce_enrolment_has_primary
  after insert or update on ams_private.enrolments
  deferrable initially deferred
  for each row execute function ams_private.check_enrolment_on_status();

alter table ams_private.role_templates enable row level security;
alter table ams_private.assignment_override_audit enable row level security;
alter table ams_private.team_sites enable row level security;
alter table ams_private.enrolments enable row level security;
alter table ams_private.enrolment_branches enable row level security;
revoke all on ams_private.role_templates, ams_private.assignment_override_audit,
  ams_private.team_sites, ams_private.enrolments, ams_private.enrolment_branches
  from public, anon, authenticated, service_role;

-- Independent approval guard: a requester can never approve their own request (P23).
create function ams_private.independent_approver(requester uuid, approver uuid) returns boolean
language sql immutable set search_path = '' as $$
  select requester is not null and approver is not null and requester <> approver
$$;

-- Checked RPC for bounded permission overrides and team-site management (P23).
create function public.staff_permission_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  org uuid;
  asgn_id uuid;
  asgn ams_private.staff_assignments;
  tpl ams_private.role_templates;
  next_actions text[];
  v_team uuid;
  v_branch uuid;
  v_site uuid;
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'list_templates' then
    perform ams_private.assured();
    return jsonb_build_object('templates', coalesce((
      select jsonb_agg(jsonb_build_object(
        'role', t.role,
        'default_actions', t.default_actions,
        'allowed_actions', t.allowed_actions
      ) order by t.role)
      from ams_private.role_templates t
    ), '[]'::jsonb));
  end if;

  if op in ('set_actions', 'reset_to_default', 'revoke_assignment') then
    begin
      asgn_id := (payload->>'assignment_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if asgn_id is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    select * into asgn from ams_private.staff_assignments where id = asgn_id for update;
    if not found then
      raise exception 'not_found' using errcode = 'PT404';
    end if;
    if not ams_private.assured(asgn.organization_id) then
      raise exception 'mfa_required' using errcode = 'PT403';
    end if;
    if not ams_private.is_org_admin(asgn.organization_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    if op = 'revoke_assignment' then
      update ams_private.staff_assignments
        set revoked_at = statement_timestamp()
        where id = asgn.id and revoked_at is null;
      return jsonb_build_object('assignment_id', asgn.id, 'revoked', true);
    end if;

    select * into tpl from ams_private.role_templates where role = asgn.role;

    if op = 'reset_to_default' then
      next_actions := tpl.default_actions;
    else
      if payload->'actions' is null or jsonb_typeof(payload->'actions') <> 'array' then
        raise exception 'validation_failed' using errcode = 'PT422';
      end if;
      select coalesce(array_agg(distinct a order by a), '{}') into next_actions
        from jsonb_array_elements_text(payload->'actions') as a;
      -- Reject any action outside the role's bounded template (blocks platform escalation & unauthorized grants).
      if not (next_actions <@ tpl.allowed_actions) then
        raise exception 'action_not_allowed' using errcode = 'PT403';
      end if;
    end if;

    update ams_private.staff_assignments
      set actions = next_actions
      where id = asgn.id;

    insert into ams_private.assignment_override_audit (
      organization_id, assignment_id, actor, previous_actions, new_actions, reason
    ) values (
      asgn.organization_id, asgn.id, caller_id, asgn.actions, next_actions,
      nullif(btrim(coalesce(payload->>'reason', '')), '')
    );

    return jsonb_build_object(
      'assignment_id', asgn.id,
      'role', asgn.role,
      'actions', next_actions
    );

  elsif op = 'link_team_site' then
    begin
      org := (payload->>'organization_id')::uuid;
      v_team := (payload->>'team_id')::uuid;
      v_branch := (payload->>'branch_id')::uuid;
      v_site := (payload->>'site_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if org is null or v_team is null or v_branch is null or v_site is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if not ams_private.assured(org) then
      raise exception 'mfa_required' using errcode = 'PT403';
    end if;
    if not ams_private.is_org_admin(org) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if not exists (select 1 from ams_private.teams t where t.id = v_team and t.organization_id = org)
       or not exists (select 1 from ams_private.sites s where s.id = v_site and s.branch_id = v_branch and s.organization_id = org) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    insert into ams_private.team_sites (organization_id, team_id, branch_id, site_id)
      values (org, v_team, v_branch, v_site)
      on conflict do nothing;
    return jsonb_build_object('organization_id', org, 'team_id', v_team, 'branch_id', v_branch, 'site_id', v_site);
  end if;

  raise exception 'validation_failed' using errcode = 'PT422';
end $$;

-- Checked RPC for enrolment primary branch and internal branch movement (P14, P45).
create function public.enrolment_branch_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  op text := payload->>'operation';
  org uuid;
  v_athlete uuid;
  v_enrolment uuid;
  v_branch uuid;
  enr ams_private.enrolments;
  ts timestamptz := clock_timestamp();
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'enrol' then
    begin
      org := (payload->>'organization_id')::uuid;
      v_athlete := (payload->>'athlete_ref')::uuid;
      v_branch := nullif(btrim(coalesce(payload->>'branch_id', '')), '')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if org is null or v_athlete is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if not ams_private.assured(org) then
      raise exception 'mfa_required' using errcode = 'PT403';
    end if;
    -- Default to the organization's default branch automatically when omitted (P45).
    if v_branch is null then
      select o.default_branch_id into v_branch from ams_private.organizations o where o.id = org;
    end if;
    if v_branch is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if not ams_private.can_act(org, 'register_athletes', v_branch) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    insert into ams_private.enrolments (organization_id, athlete_ref, status, started_at)
      values (org, v_athlete, 'active', ts) returning id into v_enrolment;
    insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary, starts_at)
      values (org, v_enrolment, v_branch, true, ts);

    return jsonb_build_object(
      'enrolment_id', v_enrolment,
      'organization_id', org,
      'primary_branch_id', v_branch
    );

  elsif op in ('switch_primary_branch', 'add_additional_branch') then
    begin
      v_enrolment := (payload->>'enrolment_id')::uuid;
      v_branch := (payload->>'branch_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if v_enrolment is null or v_branch is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    select * into enr from ams_private.enrolments where id = v_enrolment for update;
    if not found or enr.status <> 'active' then
      raise exception 'not_found' using errcode = 'PT404';
    end if;
    if not ams_private.assured(enr.organization_id) then
      raise exception 'mfa_required' using errcode = 'PT403';
    end if;
    if not ams_private.is_org_admin(enr.organization_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if not exists (select 1 from ams_private.branches b where b.id = v_branch and b.organization_id = enr.organization_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    if op = 'switch_primary_branch' then
      -- Atomic primary switch without gap or overlap; preserves full branch history (P14, P45).
      update ams_private.enrolment_branches
        set ends_at = ts
        where enrolment_id = enr.id and is_primary and ends_at is null;
      -- If already an active additional branch, close that row before opening as primary.
      update ams_private.enrolment_branches
        set ends_at = ts
        where enrolment_id = enr.id and branch_id = v_branch and not is_primary and ends_at is null;
      insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary, starts_at)
        values (enr.organization_id, enr.id, v_branch, true, ts);
      return jsonb_build_object(
        'enrolment_id', enr.id,
        'primary_branch_id', v_branch,
        'switched_at', ts
      );
    else
      if exists (select 1 from ams_private.enrolment_branches eb
                   where eb.enrolment_id = enr.id and eb.branch_id = v_branch and eb.ends_at is null) then
        return jsonb_build_object('enrolment_id', enr.id, 'branch_id', v_branch, 'is_primary', false);
      end if;
      insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary, starts_at)
        values (enr.organization_id, enr.id, v_branch, false, ts);
      return jsonb_build_object('enrolment_id', enr.id, 'branch_id', v_branch, 'is_primary', false);
    end if;
  end if;

  raise exception 'validation_failed' using errcode = 'PT422';
end $$;

revoke all on function public.staff_permission_command(jsonb) from public, anon;
grant execute on function public.staff_permission_command(jsonb) to authenticated;

revoke all on function public.enrolment_branch_command(jsonb) from public, anon;
grant execute on function public.enrolment_branch_command(jsonb) to authenticated;
