-- Staff Role Management: enrich list_assignments with site_name, team_name,
-- and org scope lookups (branches, sites, teams), add assign_role and
-- update_assignment operations (Org Admin only), and protect against revoking
-- or downgrading the last active organization_administrator.

create or replace function public.staff_permission_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  asgn_id uuid;
  org uuid;
  v_user uuid;
  v_role text;
  v_team uuid;
  v_branch uuid;
  v_site uuid;
  v_next_role text;
  v_next_branch uuid;
  v_next_site uuid;
  v_next_team uuid;
  v_reason text;
  v_bm_branches uuid[];
  v_is_admin_or_sys boolean := false;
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

    if ams_private.is_sysadmin_aal2() or (ams_private.assured(org) and ams_private.is_org_admin(org)) then
      v_is_admin_or_sys := true;
    else
      if not ams_private.assured(org) then
        raise exception 'forbidden' using errcode = 'PT403';
      end if;
      select coalesce(array_agg(distinct sa.branch_id), '{}')
        into v_bm_branches
        from ams_private.staff_assignments sa
       where sa.user_id = caller_id
         and sa.organization_id = org
         and sa.role = 'branch_manager'
         and sa.branch_id is not null
         and sa.revoked_at is null
         and sa.starts_at <= statement_timestamp()
         and (sa.ends_at is null or sa.ends_at > statement_timestamp());
      if coalesce(array_length(v_bm_branches, 1), 0) = 0 then
        raise exception 'forbidden' using errcode = 'PT403';
      end if;
    end if;

    return jsonb_build_object(
      'assignments', coalesce((
        select jsonb_agg(jsonb_build_object(
          'assignment_id', sa.id,
          'user_id', sa.user_id,
          'email', u.email,
          'display_name', coalesce(nullif(btrim(to_jsonb(u)->'raw_user_meta_data'->>'full_name'), ''), split_part(coalesce(u.email, ''), '@', 1)),
          'role', sa.role,
          'branch_id', sa.branch_id,
          'branch_name', b.name,
          'site_id', sa.site_id,
          'site_name', s.name,
          'team_id', sa.team_id,
          'team_name', tm.name,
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
        left join ams_private.sites s on s.id = sa.site_id
        left join ams_private.teams tm on tm.id = sa.team_id
        where sa.organization_id = org
          and (v_is_admin_or_sys or sa.branch_id = any(v_bm_branches))
      ), '[]'::jsonb),
      'branches', coalesce((
        select jsonb_agg(jsonb_build_object(
          'branch_id', b.id,
          'name', b.name
        ) order by b.name asc)
        from ams_private.branches b
        where b.organization_id = org
          and (v_is_admin_or_sys or b.id = any(v_bm_branches))
      ), '[]'::jsonb),
      'sites', coalesce((
        select jsonb_agg(jsonb_build_object(
          'site_id', s.id,
          'branch_id', s.branch_id,
          'name', s.name
        ) order by s.name asc)
        from ams_private.sites s
        where s.organization_id = org
          and (v_is_admin_or_sys or s.branch_id = any(v_bm_branches))
      ), '[]'::jsonb),
      'teams', coalesce((
        select jsonb_agg(jsonb_build_object(
          'team_id', tm.id,
          'branch_id', (
            select ts.branch_id from ams_private.team_sites ts
             where ts.organization_id = org and ts.team_id = tm.id
             order by ts.branch_id asc limit 1
          ),
          'name', tm.name
        ) order by tm.name asc)
        from ams_private.teams tm
        where tm.organization_id = org
          and (
            v_is_admin_or_sys
            or exists (
              select 1 from ams_private.team_sites ts
               where ts.organization_id = org
                 and ts.team_id = tm.id
                 and ts.branch_id = any(v_bm_branches)
            )
          )
      ), '[]'::jsonb)
    );

  elsif op = 'assign_role' then
    begin
      org := (payload->>'organization_id')::uuid;
      v_user := (payload->>'user_id')::uuid;
      v_branch := nullif(btrim(coalesce(payload->>'branch_id', '')), '')::uuid;
      v_site := nullif(btrim(coalesce(payload->>'site_id', '')), '')::uuid;
      v_team := nullif(btrim(coalesce(payload->>'team_id', '')), '')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_role := btrim(coalesce(payload->>'role', ''));
    v_reason := nullif(btrim(coalesce(payload->>'reason', '')), '');

    if org is null or v_user is null or v_role = '' then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if not ams_private.assured(org) then
      raise exception 'mfa_required' using errcode = 'PT403';
    end if;
    if not ams_private.is_org_admin(org) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    select * into tpl from ams_private.role_templates where role = v_role;
    if not found then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if v_role = 'branch_manager' and v_branch is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if v_site is not null and v_branch is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    -- Caller cannot pull external users who have never belonged to this organization.
    if not exists (select 1 from auth.users u where u.id = v_user)
       or not exists (
         select 1 from ams_private.staff_assignments sa
          where sa.organization_id = org and sa.user_id = v_user
       ) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    if v_branch is not null and not exists (
      select 1 from ams_private.branches b where b.id = v_branch and b.organization_id = org
    ) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if v_site is not null and not exists (
      select 1 from ams_private.sites s
       where s.id = v_site and s.organization_id = org and s.branch_id = v_branch
    ) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if v_team is not null and not exists (
      select 1 from ams_private.teams tm where tm.id = v_team and tm.organization_id = org
    ) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    if payload->'actions' is null or jsonb_typeof(payload->'actions') = 'null' then
      next_actions := tpl.default_actions;
    elsif jsonb_typeof(payload->'actions') = 'array' then
      select coalesce(array_agg(distinct a order by a), '{}') into next_actions
        from jsonb_array_elements_text(payload->'actions') as a;
      if not (next_actions <@ tpl.allowed_actions) then
        raise exception 'action_not_allowed' using errcode = 'PT403';
      end if;
    else
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    insert into ams_private.staff_assignments (
      organization_id, user_id, role, branch_id, site_id, team_id, actions, starts_at
    ) values (
      org, v_user, v_role, v_branch, v_site, v_team, next_actions, statement_timestamp()
    ) returning id into asgn_id;

    perform ams_private.log_audit_event(
      'staff_role_assigned', 'access', caller_id, org,
      'staff_assignment', asgn_id::text,
      'Assigned staff role (' || v_role || ')',
      jsonb_build_object(
        'user_id', v_user,
        'role', v_role,
        'branch_id', v_branch,
        'site_id', v_site,
        'team_id', v_team,
        'actions', next_actions,
        'reason', v_reason
      )
    );

    return jsonb_build_object(
      'assignment_id', asgn_id,
      'user_id', v_user,
      'role', v_role,
      'branch_id', v_branch,
      'site_id', v_site,
      'team_id', v_team,
      'actions', next_actions
    );

  elsif op = 'update_assignment' then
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
    if asgn.revoked_at is not null then
      raise exception 'conflict' using errcode = 'PT409';
    end if;

    v_next_role := coalesce(nullif(btrim(coalesce(payload->>'role', '')), ''), asgn.role);
    select * into tpl from ams_private.role_templates where role = v_next_role;
    if not found then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    begin
      if payload ? 'branch_id' then
        v_next_branch := nullif(btrim(coalesce(payload->>'branch_id', '')), '')::uuid;
      else
        v_next_branch := asgn.branch_id;
      end if;
      if payload ? 'site_id' then
        v_next_site := nullif(btrim(coalesce(payload->>'site_id', '')), '')::uuid;
      else
        v_next_site := asgn.site_id;
      end if;
      if payload ? 'team_id' then
        v_next_team := nullif(btrim(coalesce(payload->>'team_id', '')), '')::uuid;
      else
        v_next_team := asgn.team_id;
      end if;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;

    -- If branch moved or cleared and site_id was not explicitly re-specified, clear mismatched site.
    if (payload ? 'branch_id') and not (payload ? 'site_id')
       and v_next_branch is distinct from asgn.branch_id then
      v_next_site := null;
    end if;

    if v_next_role = 'branch_manager' and v_next_branch is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if v_next_site is not null and v_next_branch is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    if v_next_branch is not null and not exists (
      select 1 from ams_private.branches b where b.id = v_next_branch and b.organization_id = asgn.organization_id
    ) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if v_next_site is not null and not exists (
      select 1 from ams_private.sites s
       where s.id = v_next_site and s.organization_id = asgn.organization_id and s.branch_id = v_next_branch
    ) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if v_next_team is not null and not exists (
      select 1 from ams_private.teams tm where tm.id = v_next_team and tm.organization_id = asgn.organization_id
    ) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    -- Safety guard: prevent downgrading or narrowing the last active org-wide organization_administrator.
    if asgn.role = 'organization_administrator'
       and asgn.branch_id is null and asgn.site_id is null and asgn.team_id is null
       and asgn.starts_at <= statement_timestamp()
       and (asgn.ends_at is null or asgn.ends_at > statement_timestamp())
       and (v_next_role <> 'organization_administrator'
            or v_next_branch is not null or v_next_site is not null or v_next_team is not null)
    then
      if not exists (
        select 1 from ams_private.staff_assignments other
         where other.organization_id = asgn.organization_id
           and other.id <> asgn.id
           and other.role = 'organization_administrator'
           and other.branch_id is null
           and other.site_id is null
           and other.team_id is null
           and other.revoked_at is null
           and other.starts_at <= statement_timestamp()
           and (other.ends_at is null or other.ends_at > statement_timestamp())
      ) then
        raise exception 'last_org_admin' using errcode = 'PT409';
      end if;
    end if;

    if payload ? 'actions' and jsonb_typeof(payload->'actions') <> 'null' then
      if jsonb_typeof(payload->'actions') <> 'array' then
        raise exception 'validation_failed' using errcode = 'PT422';
      end if;
      select coalesce(array_agg(distinct a order by a), '{}') into next_actions
        from jsonb_array_elements_text(payload->'actions') as a;
      if not (next_actions <@ tpl.allowed_actions) then
        raise exception 'action_not_allowed' using errcode = 'PT403';
      end if;
    elsif v_next_role <> asgn.role then
      next_actions := tpl.default_actions;
    elsif asgn.actions <@ tpl.allowed_actions then
      next_actions := asgn.actions;
    else
      next_actions := tpl.default_actions;
    end if;

    v_reason := nullif(btrim(coalesce(payload->>'reason', '')), '');

    update ams_private.staff_assignments
       set role = v_next_role,
           branch_id = v_next_branch,
           site_id = v_next_site,
           team_id = v_next_team,
           actions = next_actions
     where id = asgn.id;

    if next_actions is distinct from asgn.actions then
      insert into ams_private.assignment_override_audit (
        organization_id, assignment_id, actor, previous_actions, new_actions, reason
      ) values (
        asgn.organization_id, asgn.id, caller_id, asgn.actions, next_actions, v_reason
      );
    end if;

    perform ams_private.log_audit_event(
      'staff_assignment_updated', 'access', caller_id, asgn.organization_id,
      'staff_assignment', asgn.id::text,
      'Updated staff assignment (' || asgn.role || ' -> ' || v_next_role || ')',
      jsonb_build_object(
        'user_id', asgn.user_id,
        'previous_role', asgn.role,
        'role', v_next_role,
        'branch_id', v_next_branch,
        'site_id', v_next_site,
        'team_id', v_next_team,
        'actions', next_actions,
        'reason', v_reason
      )
    );

    return jsonb_build_object(
      'assignment_id', asgn.id,
      'user_id', asgn.user_id,
      'role', v_next_role,
      'branch_id', v_next_branch,
      'site_id', v_next_site,
      'team_id', v_next_team,
      'actions', next_actions
    );
  end if;

  -- Strictly read-only for branch_manager: all mutations below require org_admin!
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
      -- Safety guard: prevent revoking the last active org-wide organization_administrator.
      if asgn.role = 'organization_administrator'
         and asgn.branch_id is null and asgn.site_id is null and asgn.team_id is null
         and asgn.revoked_at is null
         and asgn.starts_at <= statement_timestamp()
         and (asgn.ends_at is null or asgn.ends_at > statement_timestamp())
      then
        if not exists (
          select 1 from ams_private.staff_assignments other
           where other.organization_id = asgn.organization_id
             and other.id <> asgn.id
             and other.role = 'organization_administrator'
             and other.branch_id is null
             and other.site_id is null
             and other.team_id is null
             and other.revoked_at is null
             and other.starts_at <= statement_timestamp()
             and (other.ends_at is null or other.ends_at > statement_timestamp())
        ) then
          raise exception 'last_org_admin' using errcode = 'PT409';
        end if;
      end if;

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
