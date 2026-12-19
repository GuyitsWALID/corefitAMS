-- Stage 11.1: Governance Audit Log, Platform User Management, Org Staff Listing,
-- and System Health Command Suite.
-- RPCs:
--   public.platform_user_command(p_action text, p_payload jsonb default '{}'::jsonb)
--   public.audit_log_command(p_action text, p_payload jsonb default '{}'::jsonb)
--   public.system_health_command(p_action text, p_payload jsonb default '{}'::jsonb)
--   public.staff_permission_command(payload jsonb) [extended with list_assignments]

-- 1. Central privileged & governance audit log table
create table if not exists ams_private.audit_logs (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default clock_timestamp(),
  event_type text not null check (btrim(event_type) <> ''),
  category text not null default 'governance' check (btrim(category) <> ''),
  actor_id uuid references auth.users(id),
  organization_id uuid references ams_private.organizations(id),
  target_type text,
  target_id text,
  summary text not null check (btrim(summary) <> ''),
  metadata jsonb not null default '{}'::jsonb
);

create index if not exists audit_logs_created_idx on ams_private.audit_logs (created_at desc);
create index if not exists audit_logs_org_idx on ams_private.audit_logs (organization_id, created_at desc);
create index if not exists audit_logs_event_type_idx on ams_private.audit_logs (event_type, created_at desc);

-- 2. Programmes registry table (complements programme_participants & platform_assignments)
create table if not exists ams_private.programmes (
  id uuid primary key default gen_random_uuid(),
  name text not null check (btrim(name) <> ''),
  description text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

alter table ams_private.audit_logs enable row level security;
alter table ams_private.programmes enable row level security;
revoke all on ams_private.audit_logs, ams_private.programmes
  from public, anon, authenticated, service_role;

-- Internal helper to write an audit event cleanly
create or replace function ams_private.log_audit_event(
  p_event_type text,
  p_category text,
  p_actor_id uuid,
  p_org_id uuid,
  p_target_type text,
  p_target_id text,
  p_summary text,
  p_metadata jsonb default '{}'::jsonb
) returns uuid
language plpgsql set search_path = '' as $$
declare
  v_id uuid;
begin
  insert into ams_private.audit_logs (
    event_type, category, actor_id, organization_id, target_type, target_id, summary, metadata
  ) values (
    p_event_type, coalesce(nullif(btrim(p_category), ''), 'governance'),
    p_actor_id, p_org_id, p_target_type, p_target_id, p_summary, coalesce(p_metadata, '{}'::jsonb)
  ) returning id into v_id;
  return v_id;
end $$;

revoke all on function ams_private.log_audit_event(text, text, uuid, uuid, text, text, text, jsonb)
  from public, anon, authenticated, service_role;

-- 3. Extend public.staff_permission_command with list_assignments for Org Admin & SysAdmin
create or replace function public.staff_permission_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  asgn_id uuid;
  org uuid;
  v_team uuid;
  v_branch uuid;
  v_site uuid;
  next_actions text[];
  asgn ams_private.staff_assignments;
  tpl ams_private.role_templates;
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

  elsif op = 'list_assignments' then
    begin
      org := (payload->>'organization_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if org is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if not (ams_private.is_sysadmin_aal2() or (ams_private.assured(org) and ams_private.is_org_admin(org))) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    return jsonb_build_object('assignments', coalesce((
      select jsonb_agg(jsonb_build_object(
        'assignment_id', sa.id,
        'user_id', sa.user_id,
        'email', u.email,
        'display_name', coalesce(nullif(btrim(to_jsonb(u)->'raw_user_meta_data'->>'full_name'), ''), split_part(coalesce(u.email, ''), '@', 1)),
        'role', sa.role,
        'branch_id', sa.branch_id,
        'branch_name', b.name,
        'site_id', sa.site_id,
        'team_id', sa.team_id,
        'actions', sa.actions,
        'mfa_enrolled', exists (
          select 1 from auth.mfa_factors f
           where f.user_id = sa.user_id and f.status = 'verified' and f.factor_type = 'totp'
        ),
        'status', case
          when sa.revoked_at is not null then 'revoked'
          when sa.ends_at is not null and sa.ends_at <= statement_timestamp() then 'expired'
          when sa.starts_at > statement_timestamp() then 'scheduled'
          else 'active'
        end,
        'starts_at', sa.starts_at,
        'ends_at', sa.ends_at,
        'revoked_at', sa.revoked_at
      ) order by (sa.revoked_at is not null) asc, sa.starts_at desc, u.email asc)
      from ams_private.staff_assignments sa
      join auth.users u on u.id = sa.user_id
      left join ams_private.branches b on b.id = sa.branch_id
      where sa.organization_id = org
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
      perform ams_private.log_audit_event(
        'staff_assignment_revoked', 'access', caller_id, asgn.organization_id,
        'staff_assignment', asgn.id::text,
        'Revoked staff assignment (' || asgn.role || ')',
        jsonb_build_object('user_id', asgn.user_id, 'role', asgn.role)
      );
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

    begin
      insert into ams_private.team_sites (organization_id, team_id, branch_id, site_id)
        values (org, v_team, v_branch, v_site)
        on conflict do nothing;
    exception when foreign_key_violation then
      raise exception 'forbidden' using errcode = 'PT403';
    end;

    return jsonb_build_object(
      'organization_id', org,
      'team_id', v_team,
      'branch_id', v_branch,
      'site_id', v_site,
      'linked', true
    );
  end if;

  raise exception 'validation_failed' using errcode = 'PT422';
end $$;

revoke all on function public.staff_permission_command(jsonb) from public, anon;
grant execute on function public.staff_permission_command(jsonb) to authenticated;

-- 4. Platform User Management RPC (system_administrator AAL2 only)
create function public.platform_user_command(
  p_action text,
  p_payload jsonb default '{}'::jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  v_payload jsonb := coalesce(p_payload, '{}'::jsonb);
  v_user_id uuid;
  v_org_id uuid;
  v_prog_id uuid;
  v_role text;
  v_search text;
  v_mfa text;
  v_active_sysadmins integer;
  v_total integer;
  v_users jsonb;
  v_assign_id uuid;
  ts timestamptz := clock_timestamp();
begin
  if jsonb_typeof(v_payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;
  if not ams_private.is_sysadmin_aal2() then
    raise exception 'forbidden' using errcode = 'PT403';
  end if;

  if p_action = 'list_users' then
    v_search := nullif(lower(btrim(coalesce(v_payload->>'search', ''))), '');
    v_role := nullif(btrim(coalesce(v_payload->>'role', '')), '');
    v_mfa := lower(btrim(coalesce(v_payload->>'mfa_status', 'all')));
    begin
      v_org_id := nullif(btrim(coalesce(v_payload->>'organization_id', '')), '')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;

    with base_users as (
      select u.id as user_id,
             u.email,
             coalesce(nullif(btrim(to_jsonb(u)->'raw_user_meta_data'->>'full_name'), ''), split_part(coalesce(u.email, ''), '@', 1)) as display_name,
             (to_jsonb(u)->>'last_sign_in_at') as last_sign_in_at,
             (to_jsonb(u)->>'created_at') as created_at,
             exists (
               select 1 from auth.mfa_factors f
                where f.user_id = u.id and f.status = 'verified' and f.factor_type = 'totp'
             ) as mfa_enrolled,
             coalesce((
               select jsonb_agg(jsonb_build_object(
                 'assignment_id', pa.id,
                 'role', pa.role,
                 'programme_id', pa.programme_id
               ) order by pa.role)
                 from ams_private.platform_assignments pa
                where pa.user_id = u.id and pa.revoked_at is null
                  and pa.starts_at <= statement_timestamp()
                  and (pa.ends_at is null or pa.ends_at > statement_timestamp())
             ), '[]'::jsonb) as platform_roles,
             coalesce((
               select jsonb_agg(jsonb_build_object(
                 'assignment_id', sa.id,
                 'organization_id', sa.organization_id,
                 'organization_name', o.name,
                 'branch_id', sa.branch_id,
                 'branch_name', b.name,
                 'role', sa.role,
                 'actions', sa.actions
               ) order by o.name, sa.role)
                 from ams_private.staff_assignments sa
                 join ams_private.organizations o on o.id = sa.organization_id
                 left join ams_private.branches b on b.id = sa.branch_id
                where sa.user_id = u.id and sa.revoked_at is null
                  and sa.starts_at <= statement_timestamp()
                  and (sa.ends_at is null or sa.ends_at > statement_timestamp())
             ), '[]'::jsonb) as org_memberships
        from auth.users u
    ),
    filtered as (
      select *
        from base_users bu
       where (v_search is null
              or lower(coalesce(bu.email, '')) like '%' || v_search || '%'
              or lower(coalesce(bu.display_name, '')) like '%' || v_search || '%')
         and (v_mfa in ('', 'all')
              or (v_mfa = 'enrolled' and bu.mfa_enrolled)
              or (v_mfa = 'not_enrolled' and not bu.mfa_enrolled))
         and (v_org_id is null or exists (
              select 1 from jsonb_array_elements(bu.org_memberships) m
               where (m->>'organization_id')::uuid = v_org_id
         ))
         and (v_role is null
              or exists (select 1 from jsonb_array_elements(bu.platform_roles) pr where pr->>'role' = v_role)
              or exists (select 1 from jsonb_array_elements(bu.org_memberships) om where om->>'role' = v_role))
    )
    select count(*)::int,
           coalesce(jsonb_agg(jsonb_build_object(
             'user_id', f.user_id,
             'email', f.email,
             'display_name', f.display_name,
             'platform_roles', f.platform_roles,
             'org_memberships', f.org_memberships,
             'mfa_enrolled', f.mfa_enrolled,
             'last_sign_in_at', f.last_sign_in_at,
             'created_at', f.created_at,
             'status', case
               when jsonb_array_length(f.platform_roles) > 0 or jsonb_array_length(f.org_memberships) > 0 then 'active'
               else 'inactive'
             end
           ) order by f.email asc nulls last), '[]'::jsonb)
      into v_total, v_users
      from filtered f;

    return jsonb_build_object('users', v_users, 'total_count', v_total);

  elsif p_action in ('grant_platform_role', 'assign_programme_lead') then
    begin
      v_user_id := (v_payload->>'user_id')::uuid;
      v_prog_id := nullif(btrim(coalesce(v_payload->>'programme_id', '')), '')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_role := case when p_action = 'assign_programme_lead' then 'programme_lead' else btrim(coalesce(v_payload->>'role', '')) end;
    if v_user_id is null or v_role not in ('programme_lead','system_administrator') then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if not exists (select 1 from auth.users where id = v_user_id) then
      raise exception 'not_found' using errcode = 'PT404';
    end if;
    if v_role = 'programme_lead' and v_prog_id is null then
      select id into v_prog_id from ams_private.programmes where active order by created_at asc limit 1;
      if v_prog_id is null then
        insert into ams_private.programmes (name, description)
          values ('Addis Youth Football Programme', 'Default citywide programme')
          returning id into v_prog_id;
      end if;
    end if;

    -- Avoid duplicate active assignment for same (user_id, role, programme_id)
    select id into v_assign_id
      from ams_private.platform_assignments
     where user_id = v_user_id and role = v_role
       and programme_id is not distinct from (case when v_role = 'programme_lead' then v_prog_id else null end)
       and revoked_at is null
     limit 1;

    if v_assign_id is null then
      insert into ams_private.platform_assignments (user_id, role, programme_id, starts_at)
        values (v_user_id, v_role, case when v_role = 'programme_lead' then v_prog_id else null end, ts)
        returning id into v_assign_id;
    end if;

    perform ams_private.log_audit_event(
      case when p_action = 'assign_programme_lead' then 'programme_lead_assigned' else 'platform_role_granted' end,
      'governance', caller_id, null, 'user', v_user_id::text,
      'Granted ' || v_role || ' role',
      jsonb_build_object('user_id', v_user_id, 'role', v_role, 'programme_id', v_prog_id, 'assignment_id', v_assign_id)
    );

    return jsonb_build_object('assignment_id', v_assign_id, 'user_id', v_user_id, 'role', v_role, 'programme_id', v_prog_id, 'granted', true);

  elsif p_action in ('revoke_platform_role', 'remove_programme_lead') then
    begin
      v_user_id := (v_payload->>'user_id')::uuid;
      v_prog_id := nullif(btrim(coalesce(v_payload->>'programme_id', '')), '')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_role := case when p_action = 'remove_programme_lead' then 'programme_lead' else btrim(coalesce(v_payload->>'role', '')) end;
    if v_user_id is null or v_role not in ('programme_lead','system_administrator') then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    -- Prevent self-lockout if revoking the last active system_administrator
    if v_role = 'system_administrator' then
      select count(distinct user_id)::int into v_active_sysadmins
        from ams_private.platform_assignments
       where role = 'system_administrator'
         and revoked_at is null
         and starts_at <= statement_timestamp()
         and (ends_at is null or ends_at > statement_timestamp())
         and user_id <> v_user_id;
      if v_active_sysadmins < 1 then
        raise exception 'last_system_administrator' using errcode = 'PT409';
      end if;
    end if;

    update ams_private.platform_assignments
       set revoked_at = ts
     where user_id = v_user_id
       and role = v_role
       and (v_prog_id is null or programme_id = v_prog_id)
       and revoked_at is null;

    if not found then
      raise exception 'not_found' using errcode = 'PT404';
    end if;

    perform ams_private.log_audit_event(
      case when p_action = 'remove_programme_lead' then 'programme_lead_removed' else 'platform_role_revoked' end,
      'governance', caller_id, null, 'user', v_user_id::text,
      'Revoked ' || v_role || ' role',
      jsonb_build_object('user_id', v_user_id, 'role', v_role, 'programme_id', v_prog_id)
    );

    return jsonb_build_object('user_id', v_user_id, 'role', v_role, 'programme_id', v_prog_id, 'revoked', true);

  elsif p_action = 'list_programmes_and_leads' then
    return jsonb_build_object('programmes', coalesce((
      with all_progs as (
        select id as programme_id, name, description, active from ams_private.programmes
        union
        select distinct pp.programme_id, 'Programme ' || substr(pp.programme_id::text, 1, 8), null::text, true
          from ams_private.programme_participants pp
         where not exists (select 1 from ams_private.programmes p where p.id = pp.programme_id)
        union
        select distinct pa.programme_id, 'Programme ' || substr(pa.programme_id::text, 1, 8), null::text, true
          from ams_private.platform_assignments pa
         where pa.programme_id is not null
           and not exists (select 1 from ams_private.programmes p where p.id = pa.programme_id)
      )
      select jsonb_agg(jsonb_build_object(
        'programme_id', ap.programme_id,
        'name', ap.name,
        'description', ap.description,
        'active', ap.active,
        'enrolled_org_count', (
          select count(*)::int from ams_private.programme_participants pp
           where pp.programme_id = ap.programme_id and pp.active
        ),
        'leads', coalesce((
          select jsonb_agg(jsonb_build_object(
            'assignment_id', pa.id,
            'user_id', pa.user_id,
            'email', u.email,
            'display_name', coalesce(nullif(btrim(to_jsonb(u)->'raw_user_meta_data'->>'full_name'), ''), split_part(coalesce(u.email, ''), '@', 1))
          ) order by u.email)
            from ams_private.platform_assignments pa
            join auth.users u on u.id = pa.user_id
           where pa.programme_id = ap.programme_id
             and pa.role = 'programme_lead'
             and pa.revoked_at is null
             and pa.starts_at <= statement_timestamp()
             and (pa.ends_at is null or pa.ends_at > statement_timestamp())
        ), '[]'::jsonb)
      ) order by ap.name)
      from all_progs ap
    ), '[]'::jsonb));
  end if;

  raise exception 'validation_failed' using errcode = 'PT422';
end $$;

revoke all on function public.platform_user_command(text, jsonb) from public, anon;
grant execute on function public.platform_user_command(text, jsonb) to authenticated;

-- 5. Audit Log Command RPC (system_administrator platform-wide; org_admin strictly scoped to own org)
create function public.audit_log_command(
  p_action text,
  p_payload jsonb default '{}'::jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  v_payload jsonb := coalesce(p_payload, '{}'::jsonb);
  v_is_sys boolean := false;
  v_org_id uuid;
  v_event_type text;
  v_actor_search text;
  v_date_from timestamptz;
  v_date_to timestamptz;
  v_limit integer;
  v_offset integer;
  v_window_days integer;
  v_total integer;
  v_events jsonb;
  v_24h integer;
  v_7d integer;
  v_by_cat jsonb;
begin
  if jsonb_typeof(v_payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  begin
    v_org_id := nullif(btrim(coalesce(v_payload->>'organization_id', '')), '')::uuid;
  exception when invalid_text_representation then
    raise exception 'validation_failed' using errcode = 'PT422';
  end;

  if ams_private.is_sysadmin_aal2() then
    v_is_sys := true;
  else
    -- Resolve or verify Org Admin membership strictly
    if v_org_id is null then
      select sa.organization_id into v_org_id
        from ams_private.staff_assignments sa
        join ams_private.organizations o on o.id = sa.organization_id
       where sa.user_id = caller_id
         and sa.role = 'organization_administrator'
         and sa.revoked_at is null
         and sa.starts_at <= statement_timestamp()
         and (sa.ends_at is null or sa.ends_at > statement_timestamp())
         and o.active
       order by sa.starts_at asc limit 1;
    end if;
    if v_org_id is null or not ams_private.assured(v_org_id) or not ams_private.is_org_admin(v_org_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
  end if;

  if p_action = 'list_events' then
    v_event_type := nullif(btrim(coalesce(v_payload->>'event_type', '')), '');
    v_actor_search := nullif(lower(btrim(coalesce(v_payload->>'actor_search', ''))), '');
    v_limit := greatest(1, least(coalesce((v_payload->>'limit')::integer, 50), 200));
    v_offset := greatest(0, coalesce((v_payload->>'offset')::integer, 0));
    begin
      v_date_from := nullif(btrim(coalesce(v_payload->>'date_from', '')), '')::timestamptz;
      v_date_to := nullif(btrim(coalesce(v_payload->>'date_to', '')), '')::timestamptz;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;

    with combined as (
      select al.id::text as id,
             al.created_at,
             al.event_type,
             al.category,
             al.actor_id,
             u.email as actor_email,
             al.organization_id,
             o.name as organization_name,
             al.target_type,
             al.target_id,
             al.summary,
             al.metadata
        from ams_private.audit_logs al
        left join auth.users u on u.id = al.actor_id
        left join ams_private.organizations o on o.id = al.organization_id
      union all
      select 'ov-' || aoa.id::text,
             aoa.occurred_at,
             'staff_permission_override',
             'access',
             aoa.actor,
             u.email,
             aoa.organization_id,
             o.name,
             'staff_assignment',
             aoa.assignment_id::text,
             coalesce(aoa.reason, 'Updated staff permissions'),
             jsonb_build_object('previous_actions', aoa.previous_actions, 'new_actions', aoa.new_actions)
        from ams_private.assignment_override_audit aoa
        left join auth.users u on u.id = aoa.actor
        left join ams_private.organizations o on o.id = aoa.organization_id
      union all
      select 'ap-' || apa.id::text,
             apa.occurred_at,
             'athlete_profile_' || apa.operation,
             'athlete_profile',
             apa.actor,
             u.email,
             apa.organization_id,
             o.name,
             'athlete',
             apa.athlete_id::text,
             'Profile update: ' || apa.operation,
             jsonb_build_object('target_id', apa.target_id)
        from ams_private.athlete_profile_audit apa
        left join auth.users u on u.id = apa.actor
        left join ams_private.organizations o on o.id = apa.organization_id
    ),
    scoped as (
      select *
        from combined c
       where (v_is_sys and (v_org_id is null or c.organization_id = v_org_id))
          or (not v_is_sys and c.organization_id = v_org_id)
    ),
    filtered as (
      select *
        from scoped s
       where (v_event_type is null or s.event_type = v_event_type)
         and (v_actor_search is null or lower(coalesce(s.actor_email, '')) like '%' || v_actor_search || '%')
         and (v_date_from is null or s.created_at >= v_date_from)
         and (v_date_to is null or s.created_at <= v_date_to)
    )
    select (select count(*)::int from filtered),
           coalesce((
             select jsonb_agg(jsonb_build_object(
               'id', p.id,
               'created_at', p.created_at,
               'event_type', p.event_type,
               'actor_id', p.actor_id,
               'actor_email', p.actor_email,
               'organization_id', p.organization_id,
               'organization_name', p.organization_name,
               'target_type', p.target_type,
               'target_id', p.target_id,
               'summary', p.summary,
               'metadata', p.metadata
             ) order by p.created_at desc, p.id desc)
             from (
               select * from filtered order by created_at desc, id desc limit v_limit offset v_offset
             ) p
           ), '[]'::jsonb)
      into v_total, v_events;

    return jsonb_build_object('total_count', v_total, 'events', v_events);

  elsif p_action = 'summary_pulse' then
    v_window_days := greatest(1, least(coalesce((v_payload->>'window_days')::integer, 7), 90));

    with combined as (
      select al.created_at, al.category, al.organization_id from ams_private.audit_logs al
      union all
      select aoa.occurred_at, 'access', aoa.organization_id from ams_private.assignment_override_audit aoa
      union all
      select apa.occurred_at, 'athlete_profile', apa.organization_id from ams_private.athlete_profile_audit apa
    ),
    scoped as (
      select * from combined c
       where (v_is_sys and (v_org_id is null or c.organization_id = v_org_id))
          or (not v_is_sys and c.organization_id = v_org_id)
    )
    select count(*) filter (where created_at >= clock_timestamp() - interval '24 hours')::int,
           count(*) filter (where created_at >= clock_timestamp() - make_interval(days => v_window_days))::int
      into v_24h, v_7d
      from scoped;

    with combined as (
      select al.created_at, al.category, al.organization_id from ams_private.audit_logs al
      union all
      select aoa.occurred_at, 'access', aoa.organization_id from ams_private.assignment_override_audit aoa
      union all
      select apa.occurred_at, 'athlete_profile', apa.organization_id from ams_private.athlete_profile_audit apa
    ),
    scoped as (
      select * from combined c
       where ((v_is_sys and (v_org_id is null or c.organization_id = v_org_id))
              or (not v_is_sys and c.organization_id = v_org_id))
         and c.created_at >= clock_timestamp() - make_interval(days => v_window_days)
    )
    select coalesce(jsonb_agg(jsonb_build_object('category', s.category, 'count', s.cnt) order by s.cnt desc, s.category asc), '[]'::jsonb)
      into v_by_cat
      from (select category, count(*)::int as cnt from scoped group by category) s;

    return jsonb_build_object(
      'total_24h', coalesce(v_24h, 0),
      'total_7d', coalesce(v_7d, 0),
      'by_category', v_by_cat
    );
  end if;

  raise exception 'validation_failed' using errcode = 'PT422';
end $$;

revoke all on function public.audit_log_command(text, jsonb) from public, anon;
grant execute on function public.audit_log_command(text, jsonb) to authenticated;

-- 6. System Health Command RPC (system_administrator AAL2 only)
create function public.system_health_command(
  p_action text,
  p_payload jsonb default '{}'::jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_total_tables integer;
  v_rls_tables integer;
  v_rls_pct numeric;
  v_latest_mig text := null;
  v_mig_count integer := 0;
  v_pending_jobs integer := 0;
  v_sent_24h integer := 0;
  v_failed_24h integer := 0;
  v_oldest_min numeric := 0;
  v_total_staff integer := 0;
  v_mfa_staff integer := 0;
  v_mfa_pct numeric := 0;
  v_err_rate numeric := 0;
  v_p95 numeric := 0;
  v_lat_spark jsonb := '[]'::jsonb;
  v_err_spark jsonb := '[]'::jsonb;
  v_recent_priv jsonb := '[]'::jsonb;
  v_status text := 'healthy';
begin
  if not ams_private.is_sysadmin_aal2() then
    raise exception 'forbidden' using errcode = 'PT403';
  end if;

  if p_action <> 'overview' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  -- Database RLS coverage
  select count(*)::int, count(*) filter (where rowsecurity)::int
    into v_total_tables, v_rls_tables
    from pg_tables
   where schemaname = 'ams_private';
  v_rls_pct := case when v_total_tables > 0 then round((v_rls_tables::numeric / v_total_tables) * 100, 1) else 100.0 end;

  -- Live Supabase migration metadata if present
  if to_regclass('supabase_migrations.schema_migrations') is not null then
    execute 'select max(version), count(*)::int from supabase_migrations.schema_migrations'
       into v_latest_mig, v_mig_count;
  end if;

  -- Delivery queue metrics
  select count(*)::int,
         coalesce(round(extract(epoch from (clock_timestamp() - min(due_at))) / 60.0, 1), 0)
    into v_pending_jobs, v_oldest_min
    from ams_private.invitation_jobs
   where failures < 5 and due_at <= clock_timestamp();
  if v_oldest_min < 0 then v_oldest_min := 0; end if;

  select count(*) filter (where outcome = 'ok')::int,
         count(*) filter (where outcome = 'failed')::int
    into v_sent_24h, v_failed_24h
    from ams_private.invitation_events
   where event in ('initial','reminder')
     and occurred_at >= clock_timestamp() - interval '24 hours';

  -- Auth & MFA adoption across active staff + platform users
  with active_users as (
    select distinct user_id from ams_private.staff_assignments
     where revoked_at is null and starts_at <= statement_timestamp()
       and (ends_at is null or ends_at > statement_timestamp())
    union
    select distinct user_id from ams_private.platform_assignments
     where revoked_at is null and starts_at <= statement_timestamp()
       and (ends_at is null or ends_at > statement_timestamp())
  )
  select count(*)::int,
         count(*) filter (where exists (
           select 1 from auth.mfa_factors f
            where f.user_id = au.user_id and f.status = 'verified' and f.factor_type = 'totp'
         ))::int
    into v_total_staff, v_mfa_staff
    from active_users au;
  v_mfa_pct := case when v_total_staff > 0 then round((v_mfa_staff::numeric / v_total_staff) * 100, 1) else 100.0 end;

  -- Operational telemetry (24h error rate, p95 latency, sparklines)
  select coalesce(round(
           (count(*) filter (where outcome = 'failed')::numeric / nullif(count(*), 0)) * 100, 2
         ), 0),
         coalesce(round((percentile_cont(0.95) within group (order by duration_ms))::numeric, 2), 0)
    into v_err_rate, v_p95
    from ams_private.operational_metrics
   where recorded_at >= clock_timestamp() - interval '24 hours';

  select coalesce(jsonb_agg(val order by idx), '[]'::jsonb)
    into v_lat_spark
    from (
      select row_number() over (order by recorded_at asc, id asc) as idx,
             round(duration_ms::numeric, 2) as val
        from (
          select id, recorded_at, duration_ms
            from ams_private.operational_metrics
           order by recorded_at desc, id desc limit 12
        ) t
    ) s;

  select coalesce(jsonb_agg(val order by idx), '[]'::jsonb)
    into v_err_spark
    from (
      select row_number() over (order by recorded_at asc, id asc) as idx,
             case when outcome = 'failed' then 1 else 0 end as val
        from (
          select id, recorded_at, outcome
            from ams_private.operational_metrics
           order by recorded_at desc, id desc limit 12
        ) t
    ) s;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', al.id,
    'created_at', al.created_at,
    'event_type', al.event_type,
    'actor_email', u.email,
    'summary', al.summary
  ) order by al.created_at desc), '[]'::jsonb)
    into v_recent_priv
    from (
      select * from ams_private.audit_logs order by created_at desc limit 10
    ) al
    left join auth.users u on u.id = al.actor_id;

  if v_rls_pct < 100.0 or v_err_rate >= 5.0 then
    v_status := 'degraded';
  elsif v_failed_24h > 0 or v_oldest_min > 30 then
    v_status := 'attention';
  end if;

  return jsonb_build_object(
    'status', v_status,
    'database', jsonb_build_object(
      'rls_enabled_tables', v_rls_tables,
      'total_private_tables', v_total_tables,
      'rls_coverage_pct', v_rls_pct,
      'latest_migration', v_latest_mig,
      'migration_count', v_mig_count
    ),
    'delivery_queue', jsonb_build_object(
      'pending', v_pending_jobs,
      'sent_24h', v_sent_24h,
      'failed_24h', v_failed_24h,
      'oldest_pending_minutes', v_oldest_min
    ),
    'auth_security', jsonb_build_object(
      'total_active_staff', v_total_staff,
      'mfa_enrolled_staff', v_mfa_staff,
      'mfa_adoption_pct', v_mfa_pct
    ),
    'telemetry', jsonb_build_object(
      'error_rate_24h', v_err_rate,
      'p95_latency_ms', v_p95,
      'latency_sparkline', v_lat_spark,
      'error_sparkline', v_err_spark
    ),
    'recent_privileged_events', v_recent_priv
  );
end $$;

revoke all on function public.system_health_command(text, jsonb) from public, anon;
grant execute on function public.system_health_command(text, jsonb) to authenticated;
