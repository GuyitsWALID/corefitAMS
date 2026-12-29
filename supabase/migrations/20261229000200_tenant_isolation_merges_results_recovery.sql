-- PR-2: Close cross-tenant identity merge leaks & global enrolment hijacking,
-- cross-tenant performance_results exfiltration in recovery_command and
-- development_plan_command, cross-branch/ended-enrolment and request_id leaks
-- in transfer_command, and inverted restricted recovery access in list_episodes
-- and report_export_command.

-- 1. Shared tenant/grant-aware result authorization helper.
create or replace function ams_private.can_read_result(
  p_org_id uuid,
  p_result_id uuid,
  p_athlete_id uuid
) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
      from ams_private.performance_results r
     where r.id = p_result_id
       and r.athlete_id = p_athlete_id
       and r.verified
       and not r.is_reversed
       and (
         (r.organization_id = p_org_id and exists (
           select 1
             from ams_private.enrolments e
            where e.id = r.enrolment_id
              and e.organization_id = p_org_id
              and e.status = 'active'
              and ams_private.can_view_enrolment(e.id)
         ))
         or (r.organization_id <> p_org_id and exists (
           select 1
             from ams_private.history_grants g
             join ams_private.enrolments e on e.id = g.receiving_enrolment_id
            where g.athlete_id = p_athlete_id
              and g.receiving_organization_id = p_org_id
              and g.status = 'active'
              and e.status = 'active'
              and ams_private.can_view_enrolment(e.id)
              and ams_private.has_active_consent(p_org_id, p_athlete_id, 'cross_org_sharing')
              and r.assessment_date <= (g.cutoff_at at time zone 'UTC')::date
         ))
       )
  )
$$;

-- 2. Explicit view_restricted_recovery check (no is_org_admin bypass; honors branch scope).
create or replace function ams_private.can_view_restricted_recovery(
  p_org_id uuid,
  p_enrolment_id uuid default null
) returns boolean
language sql stable security definer set search_path = '' as $$
  select case
    when p_enrolment_id is not null then
      ams_private.can_view_enrolment(p_enrolment_id)
      and (
        ams_private.can_act(p_org_id, 'view_restricted_recovery')
        or exists (
          select 1
            from ams_private.enrolment_branches eb
           where eb.enrolment_id = p_enrolment_id
             and eb.ends_at is null
             and ams_private.can_act(p_org_id, 'view_restricted_recovery', eb.branch_id)
        )
      )
    else
      exists (
        select 1
          from ams_private.staff_assignments a
          join ams_private.organizations o on o.id = a.organization_id
         where a.user_id = auth.uid()
           and a.organization_id = p_org_id
           and o.active
           and cardinality(a.actions) > 0
           and 'view_restricted_recovery' = any(a.actions)
           and a.revoked_at is null
           and a.starts_at <= statement_timestamp()
           and (a.ends_at is null or a.ends_at > statement_timestamp())
      )
  end
$$;

revoke all on function
  ams_private.can_read_result(uuid, uuid, uuid),
  ams_private.can_view_restricted_recovery(uuid, uuid)
  from public, anon, authenticated, service_role;

-- 3. Scope transfer request_id uniqueness per (to_organization_id, requested_by, request_id).
alter table ams_private.transfer_requests
  drop constraint if exists transfer_requests_request_id_key;
alter table ams_private.transfer_requests
  add constraint transfer_requests_caller_request_unique
  unique (to_organization_id, requested_by, request_id);

-- 4. identity_resolution_command: tenant-isolate merges and reversals while preserving SysAdmin AAL2 cross-org merges.
alter function public.identity_resolution_command(jsonb) rename to identity_resolution_command_v0053;
alter function public.identity_resolution_command_v0053(jsonb) set schema ams_private;
revoke all on function ams_private.identity_resolution_command_v0053(jsonb)
  from public, anon, authenticated, service_role;

create function public.identity_resolution_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  org uuid;
  v_source uuid;
  v_target uuid;
  v_merge_id uuid;
  v_reason text;
  v_is_sys boolean := ams_private.is_sysadmin_aal2();
  v_other_orgs integer := 0;
  v_has_foreign boolean := false;
  m_row ams_private.athlete_merges;
  ts timestamptz := clock_timestamp();
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'request_merge' then
    begin
      org := (payload->>'organization_id')::uuid;
      v_source := (payload->>'source_athlete_id')::uuid;
      v_target := (payload->>'target_athlete_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_reason := nullif(btrim(coalesce(payload->>'reason', '')), '');
    if org is null or v_source is null or v_target is null or v_source = v_target or v_reason is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    if v_is_sys then
      if not exists (select 1 from ams_private.organizations where id = org)
         or not exists (select 1 from ams_private.athletes where id = v_source)
         or not exists (select 1 from ams_private.athletes where id = v_target) then
        raise exception 'not_found' using errcode = 'PT404';
      end if;
    else
      if not ams_private.assured(org) or not ams_private.is_org_admin(org) then
        raise exception 'forbidden' using errcode = 'PT403';
      end if;
      -- Local Org Admins may merge only active same-org athletes with zero enrolments in other organizations.
      if not exists (select 1 from ams_private.enrolments e where e.organization_id = org and e.athlete_id = v_source and e.status = 'active')
         or not exists (select 1 from ams_private.enrolments e where e.organization_id = org and e.athlete_id = v_target and e.status = 'active')
         or exists (select 1 from ams_private.enrolments e where e.athlete_id in (v_source, v_target) and e.organization_id <> org) then
        raise exception 'forbidden' using errcode = 'PT403';
      end if;
    end if;

    insert into ams_private.athlete_merges (organization_id, source_athlete_id, target_athlete_id, reason, requested_by)
      values (org, v_source, v_target, v_reason, caller_id)
      returning id into v_merge_id;
    return jsonb_build_object('merge_id', v_merge_id, 'status', 'pending_approval');

  elsif op = 'approve_merge' then
    begin
      v_merge_id := (payload->>'merge_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if v_merge_id is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    select * into m_row from ams_private.athlete_merges where id = v_merge_id for update;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;

    if not v_is_sys then
      if not ams_private.assured(m_row.organization_id) or not ams_private.is_org_admin(m_row.organization_id) then
        raise exception 'forbidden' using errcode = 'PT403';
      end if;
      if not exists (select 1 from ams_private.enrolments e where e.organization_id = m_row.organization_id and e.athlete_id = m_row.source_athlete_id and e.status = 'active')
         or not exists (select 1 from ams_private.enrolments e where e.organization_id = m_row.organization_id and e.athlete_id = m_row.target_athlete_id and e.status = 'active') then
        raise exception 'forbidden' using errcode = 'PT403';
      end if;
      select count(*) into v_other_orgs
        from ams_private.enrolments e
       where e.athlete_id in (m_row.source_athlete_id, m_row.target_athlete_id)
         and e.organization_id <> m_row.organization_id;
      if v_other_orgs > 0 then
        raise exception 'forbidden' using errcode = 'PT403';
      end if;
    end if;

    if not ams_private.independent_approver(m_row.requested_by, caller_id) then
      raise exception 'self_approval_forbidden' using errcode = 'PT403';
    end if;
    if m_row.status = 'approved' then
      return jsonb_build_object('merge_id', m_row.id, 'status', 'approved');
    end if;
    if m_row.status <> 'pending_approval' then
      raise exception 'conflict' using errcode = 'PT409';
    end if;

    insert into ams_private.athlete_merge_links (merge_id, record_kind, record_id, original_athlete_id)
      select m_row.id, 'enrolment', e.id, e.athlete_id
        from ams_private.enrolments e
       where e.athlete_id = m_row.source_athlete_id
         and (v_is_sys or e.organization_id = m_row.organization_id)
      on conflict do nothing;
    insert into ams_private.athlete_merge_links (merge_id, record_kind, record_id, original_athlete_id)
      select m_row.id, 'attempt', p.id, p.athlete_id
        from ams_private.provisional_attempts p
       where p.athlete_id = m_row.source_athlete_id
         and (v_is_sys or p.organization_id = m_row.organization_id)
      on conflict do nothing;

    update ams_private.enrolments
       set athlete_id = m_row.target_athlete_id, athlete_ref = m_row.target_athlete_id
     where athlete_id = m_row.source_athlete_id
       and (v_is_sys or organization_id = m_row.organization_id);
    update ams_private.provisional_attempts
       set athlete_id = m_row.target_athlete_id
     where athlete_id = m_row.source_athlete_id
       and (v_is_sys or organization_id = m_row.organization_id);

    if not exists (
      select 1 from ams_private.enrolments e where e.athlete_id = m_row.source_athlete_id
    ) then
      update ams_private.athletes set merged_into = m_row.target_athlete_id
       where id = m_row.source_athlete_id;
    end if;

    update ams_private.athlete_merges
       set status = 'approved', approved_by = caller_id, approved_at = ts
     where id = m_row.id;

    return jsonb_build_object('merge_id', m_row.id, 'status', 'approved');

  elsif op in ('request_merge_reversal', 'approve_merge_reversal') then
    begin
      v_merge_id := (payload->>'merge_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if v_merge_id is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if op = 'request_merge_reversal' then
      v_reason := nullif(btrim(coalesce(payload->>'reason', '')), '');
      if v_reason is null then
        raise exception 'validation_failed' using errcode = 'PT422';
      end if;
    end if;

    select * into m_row from ams_private.athlete_merges where id = v_merge_id for update;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;

    v_has_foreign := exists (
      select 1
        from ams_private.athlete_merge_links l
        join ams_private.enrolments e on l.record_kind = 'enrolment' and e.id = l.record_id
       where l.merge_id = m_row.id and e.organization_id <> m_row.organization_id
    ) or exists (
      select 1
        from ams_private.athlete_merge_links l
        join ams_private.provisional_attempts p on l.record_kind = 'attempt' and p.id = l.record_id
       where l.merge_id = m_row.id and p.organization_id <> m_row.organization_id
    ) or exists (
      select 1
        from ams_private.enrolments e
       where e.athlete_id in (m_row.source_athlete_id, m_row.target_athlete_id)
         and e.organization_id <> m_row.organization_id
    );

    if v_has_foreign then
      if not v_is_sys then
        raise exception 'forbidden' using errcode = 'PT403';
      end if;
    elsif not v_is_sys and (not ams_private.assured(m_row.organization_id) or not ams_private.is_org_admin(m_row.organization_id)) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    if op = 'request_merge_reversal' then
      if m_row.status <> 'approved' then
        raise exception 'conflict' using errcode = 'PT409';
      end if;
      update ams_private.athlete_merges
         set status = 'reversal_pending', reversal_reason = v_reason,
             reversal_requested_by = caller_id, reversal_requested_at = ts
       where id = m_row.id;
      return jsonb_build_object('merge_id', m_row.id, 'status', 'reversal_pending');
    else
      if not ams_private.independent_approver(m_row.reversal_requested_by, caller_id) then
        raise exception 'self_approval_forbidden' using errcode = 'PT403';
      end if;
      if m_row.status = 'reversed' then
        return jsonb_build_object('merge_id', m_row.id, 'status', 'reversed');
      end if;
      if m_row.status <> 'reversal_pending' then
        raise exception 'conflict' using errcode = 'PT409';
      end if;

      update ams_private.athletes set merged_into = null where id = m_row.source_athlete_id;
      update ams_private.enrolments e
         set athlete_id = l.original_athlete_id, athlete_ref = l.original_athlete_id
        from ams_private.athlete_merge_links l
       where l.merge_id = m_row.id and l.record_kind = 'enrolment' and e.id = l.record_id;
      update ams_private.provisional_attempts p
         set athlete_id = l.original_athlete_id
        from ams_private.athlete_merge_links l
       where l.merge_id = m_row.id and l.record_kind = 'attempt' and p.id = l.record_id;
      update ams_private.athlete_merges
         set status = 'reversed', reversal_approved_by = caller_id, reversal_approved_at = ts
       where id = m_row.id;

      return jsonb_build_object('merge_id', m_row.id, 'status', 'reversed');
    end if;
  end if;

  return ams_private.identity_resolution_command_v0053(payload);
end $$;

-- 5. recovery_command: per-branch restricted recovery access (single eval per episode) + result tenant check on compute_recovery_gap.
alter function public.recovery_command(jsonb) rename to recovery_command_v0055;
alter function public.recovery_command_v0055(jsonb) set schema ams_private;
revoke all on function ams_private.recovery_command_v0055(jsonb)
  from public, anon, authenticated, service_role;

create function public.recovery_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  op text := payload->>'operation';
  org uuid;
  v_ath_id uuid;
  v_enr_id uuid;
  v_res_id uuid;
  v_ref_id uuid;
  v_can_any_restricted boolean := false;
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'list_episodes' then
    begin
      org := (payload->>'organization_id')::uuid;
      v_ath_id := nullif(btrim(coalesce(payload->>'athlete_id', '')), '')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if org is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if not ams_private.assured(org) or not ams_private.scope_permitted(org) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    v_can_any_restricted := ams_private.can_view_restricted_recovery(org, null);

    return jsonb_build_object(
      'restricted_access', v_can_any_restricted,
      'episodes', coalesce((
        with caller_asgns as (
          select sa.branch_id, sa.team_id, ('view_restricted_recovery' = any(sa.actions)) as has_rec
            from ams_private.staff_assignments sa
            join ams_private.organizations o on o.id = sa.organization_id
           where sa.user_id = auth.uid()
             and sa.organization_id = org
             and o.active
             and cardinality(sa.actions) > 0
             and sa.revoked_at is null
             and sa.starts_at <= statement_timestamp()
             and (sa.ends_at is null or sa.ends_at > statement_timestamp())
        ),
        scoped_episodes as (
          select ep.*,
                 a.given_name || ' ' || a.father_name as athlete_name,
                 (
                   v_can_any_restricted
                   and (
                     exists (select 1 from caller_asgns ca where ca.has_rec and ca.branch_id is null)
                     or exists (
                       select 1
                         from ams_private.enrolment_branches eb
                         join caller_asgns ca on ca.has_rec and ca.branch_id = eb.branch_id
                        where eb.enrolment_id = ep.enrolment_id
                          and eb.ends_at is null
                     )
                   )
                 ) as can_rec
            from ams_private.injury_episodes ep
            join ams_private.enrolments e on e.id = ep.enrolment_id and e.status = 'active'
            join ams_private.athletes a on a.id = ep.athlete_id
           where ep.organization_id = org
             and (v_ath_id is null or ep.athlete_id = v_ath_id)
             and exists (
               select 1
                 from caller_asgns ca
                where (ca.branch_id is null or exists (
                        select 1 from ams_private.enrolment_branches eb
                         where eb.enrolment_id = ep.enrolment_id and eb.branch_id = ca.branch_id and eb.ends_at is null
                      ))
                  and (ca.team_id is null or exists (
                        select 1 from ams_private.enrolment_teams et
                         where et.enrolment_id = ep.enrolment_id and et.team_id = ca.team_id
                      ))
             )
        )
        select jsonb_agg(jsonb_build_object(
          'episode_id', ep.id,
          'organization_id', ep.organization_id,
          'enrolment_id', ep.enrolment_id,
          'athlete_id', ep.athlete_id,
          'athlete_name', ep.athlete_name,
          'episode_label', case when ep.can_rec then ep.episode_label else 'Active recovery episode' end,
          'body_area', case when ep.can_rec then ep.body_area else null end,
          'restricted_details', case when ep.can_rec then ep.restricted_details else null end,
          'onset_date', ep.onset_date,
          'status', ep.status,
          'review_date', ep.review_date,
          'cleared_at', ep.cleared_at,
          'active_restrictions', coalesce((
            select jsonb_agg(jsonb_build_object(
              'restriction_id', pr.id,
              'scope_kind', pr.scope_kind,
              'target_code', pr.target_code,
              'conditional_protocols', pr.conditional_protocols,
              'review_date', pr.review_date,
              'active', pr.active
            ) order by pr.recorded_at desc)
              from ams_private.participation_restrictions pr
             where pr.episode_id = ep.id and pr.active
          ), '[]'::jsonb),
          'clearances', coalesce((
            select jsonb_agg(jsonb_build_object(
              'clearance_id', rc.id,
              'clearance_source', rc.clearance_source,
              'effective_date', rc.effective_date,
              'recorded_at', rc.recorded_at
            ) order by rc.recorded_at desc)
              from ams_private.recovery_clearances rc
             where rc.episode_id = ep.id
          ), '[]'::jsonb)
        ) order by (ep.status = 'active') desc, ep.onset_date desc, ep.id desc)
          from scoped_episodes ep
      ), '[]'::jsonb)
    );

  elsif op = 'compute_recovery_gap' then
    begin
      v_enr_id := (payload->>'enrolment_id')::uuid;
      v_res_id := (payload->>'result_id')::uuid;
      v_ref_id := nullif(btrim(coalesce(payload->>'reference_result_id', '')), '')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select organization_id, athlete_id into org, v_ath_id
      from ams_private.enrolments where id = v_enr_id and status = 'active';
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if not ams_private.assured(org) or not ams_private.can_view_enrolment(v_enr_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if not ams_private.can_read_result(org, v_res_id, v_ath_id) then
      raise exception 'not_found' using errcode = 'PT404';
    end if;
    if v_ref_id is not null and not ams_private.can_read_result(org, v_ref_id, v_ath_id) then
      raise exception 'not_found' using errcode = 'PT404';
    end if;
  end if;

  return ams_private.recovery_command_v0055(payload);
end $$;

-- 6. development_plan_command: verify result tenant/grant access on create_objective and review_objective.
alter function public.development_plan_command(jsonb) rename to development_plan_command_v0055;
alter function public.development_plan_command_v0055(jsonb) set schema ams_private;
revoke all on function ams_private.development_plan_command_v0055(jsonb)
  from public, anon, authenticated, service_role;

create function public.development_plan_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  op text := payload->>'operation';
  org uuid;
  v_ath_id uuid;
  v_enr_id uuid;
  v_base_id uuid;
  v_obj_id uuid;
  v_retest_id uuid;
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'create_objective' then
    begin
      v_enr_id := (payload->>'enrolment_id')::uuid;
      v_base_id := nullif(btrim(coalesce(payload->>'baseline_result_id', '')), '')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select organization_id, athlete_id into org, v_ath_id
      from ams_private.enrolments where id = v_enr_id and status = 'active';
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if not ams_private.assured(org) or not ams_private.can_view_enrolment(v_enr_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if v_base_id is not null and not ams_private.can_read_result(org, v_base_id, v_ath_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

  elsif op = 'review_objective' then
    begin
      v_obj_id := (payload->>'objective_id')::uuid;
      v_retest_id := (payload->>'retest_result_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select organization_id, enrolment_id, athlete_id into org, v_enr_id, v_ath_id
      from ams_private.development_objectives where id = v_obj_id;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if not ams_private.assured(org) or not ams_private.can_view_enrolment(v_enr_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if not ams_private.can_read_result(org, v_retest_id, v_ath_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
  end if;

  return ams_private.development_plan_command_v0055(payload);
end $$;

-- 7. report_export_command: remove is_org_admin recovery bypass and check persisted export branch explicitly.
alter function public.report_export_command(jsonb) rename to report_export_command_v0057;
alter function public.report_export_command_v0057(jsonb) set schema ams_private;
revoke all on function ams_private.report_export_command_v0057(jsonb)
  from public, anon, authenticated, service_role;

create function public.report_export_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  op text := payload->>'operation';
  org uuid;
  v_can_restricted boolean := false;
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'list_templates' then
    begin
      org := (payload->>'organization_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if org is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if not ams_private.assured(org) or not ams_private.scope_permitted(org) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    v_can_restricted := ams_private.can_view_restricted_recovery(org, null);

    return jsonb_build_object(
      'recovery_access', v_can_restricted,
      'templates', coalesce((
        select jsonb_agg(jsonb_build_object(
          'template_id', t.id,
          'organization_id', t.organization_id,
          'name', t.name,
          'sections', t.sections,
          'formats', t.formats,
          'created_at', t.created_at
        ) order by t.created_at desc, t.id desc)
          from ams_private.report_templates t
         where t.organization_id = org
      ), '[]'::jsonb)
    );

  elsif op = 'list_exports' then
    begin
      org := (payload->>'organization_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if org is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if not ams_private.assured(org) or not ams_private.scope_permitted(org) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    return jsonb_build_object('exports', coalesce((
      select jsonb_agg(jsonb_build_object(
        'export_id', ex.id,
        'enrolment_id', ex.enrolment_id,
        'branch_id', ex.branch_id,
        'template_id', ex.template_id,
        'format', ex.format,
        'included_sections', ex.included_sections,
        'omitted_sections', ex.omitted_sections,
        'contains_recovery', ex.contains_recovery,
        'generated_at', ex.generated_at,
        'expires_at', ex.expires_at
      ) order by ex.generated_at desc, ex.id desc)
        from ams_private.report_exports ex
       where ex.organization_id = org
         and ams_private.can_view_enrolment(ex.enrolment_id)
         and (not ex.contains_recovery or ams_private.can_act(org, 'view_restricted_recovery', ex.branch_id))
    ), '[]'::jsonb));
  end if;

  return ams_private.report_export_command_v0057(payload);
end $$;

-- 8. transfer_command: conflict-safe caller/org request_id idempotency with full body comparison,
-- set-based active-enrolment + cross-org grant history filtering, and non-empty actions on each branch_manager assignment.
alter function public.transfer_command(jsonb) rename to transfer_command_v0053;
alter function public.transfer_command_v0053(jsonb) set schema ams_private;
revoke all on function ams_private.transfer_command_v0053(jsonb)
  from public, anon, authenticated, service_role;

create function public.transfer_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  req_id uuid;
  v_athlete uuid;
  v_from_org uuid;
  v_from_enr uuid;
  v_to_org uuid;
  v_to_branch uuid;
  v_kind text;
  v_flags jsonb;
  v_hours integer;
  v_tr_id uuid;
  v_grant_cutoff date;
  v_is_sys boolean := ams_private.is_sysadmin_aal2();
  v_is_admin boolean := false;
  v_bm_branches uuid[];
  tr ams_private.transfer_requests;
  ts timestamptz := clock_timestamp();
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'request_transfer' then
    begin
      req_id := (payload->>'request_id')::uuid;
      v_athlete := (payload->>'athlete_id')::uuid;
      v_to_org := (payload->>'to_organization_id')::uuid;
      v_to_branch := nullif(btrim(coalesce(payload->>'to_branch_id', '')), '')::uuid;
      v_from_enr := nullif(btrim(coalesce(payload->>'from_enrolment_id', '')), '')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_kind := coalesce(nullif(btrim(coalesce(payload->>'kind', '')), ''), 'transfer');
    v_flags := coalesce(payload->'supplementary_flags', '{}'::jsonb);
    if req_id is null or v_athlete is null or v_to_org is null
       or v_kind not in ('transfer','additional_enrolment')
       or jsonb_typeof(v_flags) <> 'object' then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if not ams_private.assured(v_to_org) or not ams_private.is_org_admin(v_to_org) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    if v_to_branch is null then
      select o.default_branch_id into v_to_branch from ams_private.organizations o where o.id = v_to_org;
    end if;

    -- Idempotency scoped strictly to (to_organization_id, requested_by, request_id) with full body check.
    select * into tr from ams_private.transfer_requests
     where to_organization_id = v_to_org
       and requested_by = caller_id
       and request_id = req_id;
    if found then
      if tr.athlete_id is distinct from v_athlete
         or tr.kind is distinct from v_kind
         or tr.from_enrolment_id is distinct from v_from_enr
         or tr.to_branch_id is distinct from v_to_branch
         or tr.supplementary_flags is distinct from v_flags then
        raise exception 'conflict' using errcode = 'PT409';
      end if;
      return jsonb_build_object(
        'transfer_id', tr.id, 'status', tr.status, 'deadline_at', tr.deadline_at,
        'receiving_enrolment_id', tr.receiving_enrolment_id, 'history_grant_id', tr.history_grant_id
      );
    end if;

    if not ams_private.has_active_consent(v_to_org, v_athlete, 'cross_org_sharing') then
      raise exception 'sharing_consent_required' using errcode = 'PT422';
    end if;

    if v_kind = 'transfer' then
      if v_from_enr is null then
        raise exception 'validation_failed' using errcode = 'PT422';
      end if;
      select e.organization_id into v_from_org
        from ams_private.enrolments e
        where e.id = v_from_enr and e.athlete_id = v_athlete and e.status = 'active';
      if not found then
        raise exception 'not_found' using errcode = 'PT404';
      end if;
    end if;

    select transfer_response_hours into v_hours from ams_private.platform_settings where id = 1;

    insert into ams_private.transfer_requests (
      request_id, athlete_id, from_organization_id, from_enrolment_id,
      to_organization_id, to_branch_id, kind, status, notified_at, deadline_at,
      supplementary_flags, requested_by
    ) values (
      req_id, v_athlete, v_from_org, v_from_enr,
      v_to_org, v_to_branch, v_kind, 'pending', ts, ts + make_interval(hours => v_hours),
      v_flags, caller_id
    )
    on conflict (to_organization_id, requested_by, request_id) do nothing
    returning id into v_tr_id;

    if v_tr_id is null then
      select * into tr from ams_private.transfer_requests
       where to_organization_id = v_to_org
         and requested_by = caller_id
         and request_id = req_id;
      if not found
         or tr.athlete_id is distinct from v_athlete
         or tr.kind is distinct from v_kind
         or tr.from_enrolment_id is distinct from v_from_enr
         or tr.to_branch_id is distinct from v_to_branch
         or tr.supplementary_flags is distinct from v_flags then
        raise exception 'conflict' using errcode = 'PT409';
      end if;
      return jsonb_build_object(
        'transfer_id', tr.id, 'status', tr.status, 'deadline_at', tr.deadline_at,
        'receiving_enrolment_id', tr.receiving_enrolment_id, 'history_grant_id', tr.history_grant_id
      );
    end if;

    insert into ams_private.transfer_events (transfer_id, event, actor, occurred_at)
      values (v_tr_id, 'requested', caller_id, ts);

    return jsonb_build_object(
      'transfer_id', v_tr_id, 'status', 'pending',
      'deadline_at', ts + make_interval(hours => v_hours)
    );

  elsif op = 'get_authorized_history' then
    begin
      v_to_org := (payload->>'organization_id')::uuid;
      v_athlete := (payload->>'athlete_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if v_to_org is null or v_athlete is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if not ams_private.assured(v_to_org) or not ams_private.scope_permitted(v_to_org) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    -- Evaluate cross-organization history grant cutoff once per call.
    select max((g.cutoff_at at time zone 'UTC')::date)
      into v_grant_cutoff
      from ams_private.history_grants g
      join ams_private.enrolments e on e.id = g.receiving_enrolment_id
     where g.athlete_id = v_athlete
       and g.receiving_organization_id = v_to_org
       and g.status = 'active'
       and e.status = 'active'
       and ams_private.can_view_enrolment(e.id)
       and ams_private.has_active_consent(v_to_org, v_athlete, 'cross_org_sharing');

    return jsonb_build_object('results', coalesce((
      with viewable_enrolments as (
        select e.id
          from ams_private.enrolments e
         where e.organization_id = v_to_org
           and e.athlete_id = v_athlete
           and e.status = 'active'
           and ams_private.can_view_enrolment(e.id)
      )
      select jsonb_agg(jsonb_build_object(
        'result_id', r.id,
        'source_organization_id', r.organization_id,
        'assessment_date', r.assessment_date,
        'protocol_code', r.protocol_code,
        'protocol_version', r.protocol_version,
        'metric_code', r.metric_code,
        'measured_value', r.measured_value,
        'unit', r.unit,
        'method', r.method,
        'source_kind', r.source_kind,
        'verified_at', r.verified_at
      ) order by r.assessment_date, r.id)
      from ams_private.performance_results r
      where r.athlete_id = v_athlete
        and r.verified
        and not r.is_reversed
        and (
          (r.organization_id = v_to_org and r.enrolment_id in (select id from viewable_enrolments))
          or (r.organization_id <> v_to_org and v_grant_cutoff is not null and r.assessment_date <= v_grant_cutoff)
        )
    ), '[]'::jsonb));

  elsif op = 'list_transfers' then
    begin
      v_to_org := nullif(btrim(coalesce(payload->>'organization_id', '')), '')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;

    if not v_is_sys then
      if v_to_org is null then
        raise exception 'validation_failed' using errcode = 'PT422';
      end if;
      if not ams_private.assured(v_to_org) then
        raise exception 'forbidden' using errcode = 'PT403';
      end if;
      if ams_private.is_org_admin(v_to_org) then
        v_is_admin := true;
      else
        select coalesce(array_agg(distinct sa.branch_id), '{}')
          into v_bm_branches
          from ams_private.staff_assignments sa
          join ams_private.organizations o on o.id = sa.organization_id
         where sa.user_id = caller_id
           and sa.organization_id = v_to_org
           and o.active
           and sa.role = 'branch_manager'
           and sa.branch_id is not null
           and cardinality(sa.actions) > 0
           and sa.revoked_at is null
           and sa.starts_at <= statement_timestamp()
           and (sa.ends_at is null or sa.ends_at > statement_timestamp());
        if coalesce(array_length(v_bm_branches, 1), 0) = 0 then
          raise exception 'forbidden' using errcode = 'PT403';
        end if;
      end if;
    end if;

    select transfer_response_hours into v_hours from ams_private.platform_settings where id = 1;

    return jsonb_build_object(
      'transfer_response_hours', coalesce(v_hours, 72),
      'transfers', coalesce((
        select jsonb_agg(jsonb_build_object(
          'transfer_id', t.id,
          'request_id', t.request_id,
          'athlete_id', t.athlete_id,
          'ams_number', a.ams_number,
          'athlete_name', a.given_name || ' ' || a.father_name,
          'from_organization_id', t.from_organization_id,
          'from_organization_name', fo.name,
          'to_organization_id', t.to_organization_id,
          'to_organization_name', to_o.name,
          'to_branch_id', t.to_branch_id,
          'to_branch_name', tb.name,
          'kind', t.kind,
          'status', t.status,
          'direction', case
            when v_to_org is null then 'platform'
            when t.to_organization_id = v_to_org then 'incoming'
            else 'outgoing'
          end,
          'notified_at', t.notified_at,
          'deadline_at', t.deadline_at,
          'escalated_at', t.escalated_at,
          'dispute_reason', t.dispute_reason,
          'decided_at', t.decided_at
        ) order by t.notified_at desc, t.id desc)
          from ams_private.transfer_requests t
          join ams_private.athletes a on a.id = t.athlete_id
          left join ams_private.organizations fo on fo.id = t.from_organization_id
          join ams_private.organizations to_o on to_o.id = t.to_organization_id
          join ams_private.branches tb on tb.id = t.to_branch_id
         where (v_to_org is null and v_is_sys)
            or (v_to_org is not null and (t.from_organization_id = v_to_org or t.to_organization_id = v_to_org)
                and (v_is_sys or v_is_admin
                     or t.to_branch_id = any(v_bm_branches)
                     or exists (
                       select 1 from ams_private.enrolment_branches eb
                        where eb.enrolment_id = t.from_enrolment_id and eb.branch_id = any(v_bm_branches)
                     )))
      ), '[]'::jsonb)
    );
  end if;

  return ams_private.transfer_command_v0053(payload);
end $$;

revoke all on function
  public.identity_resolution_command(jsonb),
  public.recovery_command(jsonb),
  public.development_plan_command(jsonb),
  public.report_export_command(jsonb),
  public.transfer_command(jsonb)
  from public, anon, service_role;

grant execute on function
  public.identity_resolution_command(jsonb),
  public.recovery_command(jsonb),
  public.development_plan_command(jsonb),
  public.report_export_command(jsonb),
  public.transfer_command(jsonb)
  to authenticated;
