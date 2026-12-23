-- Sprint 1 Batch 1C (18.3): Live read operations for Development Plans,
-- Recovery Episodes & References, Benchmarks/Standards, Report Templates/Exports,
-- Government Privacy Policy, Retention Deletion Queue, Operational Telemetry
-- Readiness, and Phase 2 Athlete/Guardian Access Status.

alter function public.development_plan_command(jsonb) set schema ams_private;
alter function public.recovery_command(jsonb) set schema ams_private;
alter function public.recovery_reference_command(jsonb) set schema ams_private;
alter function public.benchmark_command(jsonb) set schema ams_private;
alter function public.retention_command(jsonb) set schema ams_private;
alter function public.operational_telemetry_command(jsonb) set schema ams_private;
alter function public.athlete_access_command(jsonb) set schema ams_private;

revoke all on function
  ams_private.development_plan_command(jsonb),
  ams_private.recovery_command(jsonb),
  ams_private.recovery_reference_command(jsonb),
  ams_private.benchmark_command(jsonb),
  ams_private.retention_command(jsonb),
  ams_private.operational_telemetry_command(jsonb),
  ams_private.athlete_access_command(jsonb)
  from public, anon, authenticated, service_role;

-- 1. public.development_plan_command: add list_plans & get_plan
create function public.development_plan_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  op text := payload->>'operation';
  org uuid;
  v_ath_id uuid;
  v_enr_id uuid;
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op in ('list_plans', 'get_plan') then
    begin
      org := (payload->>'organization_id')::uuid;
      v_ath_id := nullif(btrim(coalesce(payload->>'athlete_id', '')), '')::uuid;
      v_enr_id := nullif(btrim(coalesce(payload->>'enrolment_id', '')), '')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if org is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if not ams_private.assured(org) or not ams_private.scope_permitted(org) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    return jsonb_build_object('plans', coalesce((
      select jsonb_agg(jsonb_build_object(
        'plan_id', dp.id,
        'organization_id', dp.organization_id,
        'enrolment_id', dp.enrolment_id,
        'athlete_id', dp.athlete_id,
        'athlete_name', a.given_name || ' ' || a.father_name,
        'strengths', dp.strengths,
        'improvement_areas', dp.improvement_areas,
        'recommendations', dp.recommendations,
        'updated_at', dp.updated_at,
        'objectives', coalesce((
          select jsonb_agg(jsonb_build_object(
            'objective_id', o.id,
            'priority', o.priority,
            'protocol_code', o.protocol_code,
            'metric_code', o.metric_code,
            'method', o.method,
            'baseline_result_id', o.baseline_result_id,
            'baseline_value', o.baseline_value,
            'target_value', o.target_value,
            'unit', o.unit,
            'responsible_coach_id', o.responsible_coach_id,
            'review_period', o.review_period,
            'retest_date', o.retest_date,
            'status', o.status,
            'reviews', coalesce((
              select jsonb_agg(jsonb_build_object(
                'review_id', r.id,
                'retest_result_id', r.retest_result_id,
                'retest_value', r.retest_value,
                'absolute_change', r.absolute_change,
                'percent_change', r.percent_change,
                'notes', r.notes,
                'status_after', r.status_after,
                'reviewed_at', r.reviewed_at
              ) order by r.reviewed_at desc, r.id desc)
                from ams_private.objective_reviews r
               where r.objective_id = o.id
            ), '[]'::jsonb)
          ) order by o.created_at desc, o.id desc)
            from ams_private.development_objectives o
           where o.enrolment_id = dp.enrolment_id
        ), '[]'::jsonb)
      ) order by dp.updated_at desc, dp.id desc)
        from ams_private.development_plans dp
        join ams_private.athletes a on a.id = dp.athlete_id
       where dp.organization_id = org
         and (v_ath_id is null or dp.athlete_id = v_ath_id)
         and (v_enr_id is null or dp.enrolment_id = v_enr_id)
         and ams_private.can_view_enrolment(dp.enrolment_id)
    ), '[]'::jsonb));
  end if;

  return ams_private.development_plan_command(payload);
end $$;

-- 2. public.recovery_command: add list_episodes (strictly concealing restricted_details without permission)
create function public.recovery_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  op text := payload->>'operation';
  org uuid;
  v_ath_id uuid;
  v_can_restricted boolean := false;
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
    v_can_restricted := (ams_private.is_org_admin(org) or ams_private.can_act(org, 'view_restricted_recovery'));

    return jsonb_build_object(
      'restricted_access', v_can_restricted,
      'episodes', coalesce((
        select jsonb_agg(jsonb_build_object(
          'episode_id', ep.id,
          'organization_id', ep.organization_id,
          'enrolment_id', ep.enrolment_id,
          'athlete_id', ep.athlete_id,
          'athlete_name', a.given_name || ' ' || a.father_name,
          'episode_label', case when v_can_restricted then ep.episode_label else 'Active recovery episode' end,
          'body_area', case when v_can_restricted then ep.body_area else null end,
          'restricted_details', case when v_can_restricted then ep.restricted_details else null end,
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
          from ams_private.injury_episodes ep
          join ams_private.athletes a on a.id = ep.athlete_id
         where ep.organization_id = org
           and (v_ath_id is null or ep.athlete_id = v_ath_id)
           and ams_private.can_view_enrolment(ep.enrolment_id)
      ), '[]'::jsonb)
    );
  end if;

  return ams_private.recovery_command(payload);
end $$;

-- 3. public.recovery_reference_command: add list_references
create function public.recovery_reference_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  op text := payload->>'operation';
  org uuid;
  v_ath_id uuid;
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'list_references' then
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

    return jsonb_build_object('references', coalesce((
      select jsonb_agg(jsonb_build_object(
        'reference_id', rr.id,
        'episode_id', rr.episode_id,
        'athlete_id', rr.athlete_id,
        'athlete_name', a.given_name || ' ' || a.father_name,
        'protocol_code', rr.protocol_code,
        'metric_code', rr.metric_code,
        'method', rr.method,
        'revision_number', rr.revision_number,
        'is_current', rr.is_current,
        'recommended_type', rr.recommended_type,
        'recommended_value', rr.recommended_value,
        'selected_type', rr.selected_type,
        'confirmed_value', rr.confirmed_value,
        'source_result_ids', rr.source_result_ids,
        'override_reason', rr.override_reason,
        'confirmed_at', rr.confirmed_at
      ) order by rr.confirmed_at desc, rr.revision_number desc)
        from ams_private.recovery_references rr
        join ams_private.injury_episodes ep on ep.id = rr.episode_id
        join ams_private.athletes a on a.id = rr.athlete_id
       where rr.organization_id = org
         and (v_ath_id is null or rr.athlete_id = v_ath_id)
         and ams_private.can_view_enrolment(ep.enrolment_id)
    ), '[]'::jsonb));
  end if;

  return ams_private.recovery_reference_command(payload);
end $$;

-- 4. public.benchmark_command: add list_band_versions
create function public.benchmark_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  op text := payload->>'operation';
  v_proto text;
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'list_band_versions' then
    perform ams_private.assured();
    v_proto := nullif(btrim(coalesce(payload->>'protocol_code', '')), '');
    return jsonb_build_object('standards', coalesce((
      select jsonb_agg(jsonb_build_object(
        'standard_id', rs.id,
        'protocol_code', rs.protocol_code,
        'metric_code', rs.metric_code,
        'method', rs.method,
        'population_key', rs.population_key,
        'source_population', rs.source_population,
        'version_number', rs.version_number,
        'status', rs.status,
        'bands', rs.bands,
        'published_at', rs.published_at
      ) order by rs.protocol_code asc, rs.population_key asc, rs.version_number desc)
        from ams_private.reference_standards rs
       where rs.status in ('published','retired')
         and (v_proto is null or rs.protocol_code = v_proto)
    ), '[]'::jsonb));
  end if;

  return ams_private.benchmark_command(payload);
end $$;

-- 5. public.report_export_command: add list_templates & list_exports (preserving 004600 guard)
create or replace function public.report_export_command(payload jsonb) returns jsonb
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
    v_can_restricted := (ams_private.is_org_admin(org) or ams_private.can_act(org, 'view_restricted_recovery'));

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
    v_can_restricted := (ams_private.is_org_admin(org) or ams_private.can_act(org, 'view_restricted_recovery'));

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
         and (not ex.contains_recovery or v_can_restricted)
    ), '[]'::jsonb));
  end if;

  if op = 'save_template' then
    begin
      org := (payload->>'organization_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if org is null or not ams_private.assured(org)
       or not (ams_private.is_org_admin(org) or ams_private.can_act(org, 'register_athletes')) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
  end if;

  return ams_private.report_export_command(payload);
end $$;

-- 6. public.government_privacy_command: add get_policy (AAL2 Programme Lead / SysAdmin)
create or replace function public.government_privacy_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;
  if payload->>'operation' = 'get_policy' then
    if not (ams_private.is_programme_lead_aal2() or ams_private.is_sysadmin_aal2()) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    return jsonb_build_object(
      'minimum_threshold', 10,
      'allowed_thresholds', jsonb_build_array(10, 12, 15),
      'complementary_suppression', true,
      'differencing_protection', true
    );
  end if;
  if not ams_private.is_sysadmin_aal2() then perform ams_private.check_report_scope(payload); end if;
  return ams_private.government_privacy_command(payload);
end $$;

-- 7. public.retention_command: add list_deletion_requests
create function public.retention_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  op text := payload->>'operation';
  org uuid;
  v_is_sys boolean := ams_private.is_sysadmin_aal2();
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'list_deletion_requests' then
    begin
      org := nullif(btrim(coalesce(payload->>'organization_id', '')), '')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if not v_is_sys then
      if org is null or not ams_private.assured(org) or not ams_private.is_org_admin(org) then
        raise exception 'forbidden' using errcode = 'PT403';
      end if;
    end if;

    return jsonb_build_object('requests', coalesce((
      select jsonb_agg(jsonb_build_object(
        'queue_id', pq.id,
        'category', pq.category,
        'organization_id', pq.organization_id,
        'target_table', pq.target_table,
        'target_id', pq.target_id,
        'hold_active', pq.hold_active,
        'hold_reason', pq.hold_reason,
        'status', pq.status,
        'deleted_at', pq.deleted_at,
        'purge_after', pq.purge_after,
        'restored_at', pq.restored_at,
        'purged_at', pq.purged_at
      ) order by pq.deleted_at desc, pq.id desc)
        from ams_private.purge_queue pq
       where (org is not null and pq.organization_id = org)
          or (org is null and v_is_sys)
    ), '[]'::jsonb));
  end if;

  return ams_private.retention_command(payload);
end $$;

-- 8. public.operational_telemetry_command: add get_release_readiness (SysAdmin AAL2)
create function public.operational_telemetry_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  op text := payload->>'operation';
  v_tables integer := 0;
  v_rls integer := 0;
  v_metrics integer := 0;
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'get_release_readiness' then
    if not ams_private.is_sysadmin_aal2() then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    select count(*)::int, count(*) filter (where c.relrowsecurity)::int
      into v_tables, v_rls
      from pg_catalog.pg_class c
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'ams_private' and c.relkind = 'r';
    select count(*)::int into v_metrics from ams_private.operational_metrics;

    return jsonb_build_object(
      'rls_tables_total', v_tables,
      'rls_tables_enabled', v_rls,
      'rls_coverage_pct', case when v_tables > 0 then round((v_rls::numeric / v_tables) * 100, 1) else 100.0 end,
      'telemetry_events_count', v_metrics,
      'pii_free_enforced', true
    );
  end if;

  return ams_private.operational_telemetry_command(payload);
end $$;

-- 9. public.athlete_access_command: add get_access_status (strict sibling isolation)
create function public.athlete_access_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'get_access_status' then
    perform ams_private.assured();
    return jsonb_build_object(
      'bindings', coalesce((
        select jsonb_agg(jsonb_build_object(
          'binding_id', b.id,
          'organization_id', b.organization_id,
          'athlete_id', b.athlete_id,
          'athlete_name', a.given_name || ' ' || a.father_name,
          'binding_role', b.binding_role,
          'verified_at', b.verified_at
        ) order by b.verified_at desc)
          from ams_private.athlete_access_bindings b
          join ams_private.athletes a on a.id = b.athlete_id
         where b.user_id = caller_id
           and b.revoked_at is null
      ), '[]'::jsonb),
      'requests', coalesce((
        select jsonb_agg(jsonb_build_object(
          'request_id', r.id,
          'organization_id', r.organization_id,
          'athlete_id', r.athlete_id,
          'binding_role', r.binding_role,
          'status', r.status,
          'created_at', r.created_at,
          'decided_at', r.decided_at
        ) order by r.created_at desc)
          from ams_private.athlete_access_requests r
         where r.requester_user_id = caller_id
      ), '[]'::jsonb)
    );
  end if;

  return ams_private.athlete_access_command(payload);
end $$;

revoke all on function
  public.development_plan_command(jsonb),
  public.recovery_command(jsonb),
  public.recovery_reference_command(jsonb),
  public.benchmark_command(jsonb),
  public.report_export_command(jsonb),
  public.government_privacy_command(jsonb),
  public.retention_command(jsonb),
  public.operational_telemetry_command(jsonb),
  public.athlete_access_command(jsonb)
  from public, anon, service_role;

grant execute on function
  public.development_plan_command(jsonb),
  public.recovery_command(jsonb),
  public.recovery_reference_command(jsonb),
  public.benchmark_command(jsonb),
  public.report_export_command(jsonb),
  public.government_privacy_command(jsonb),
  public.retention_command(jsonb),
  public.operational_telemetry_command(jsonb),
  public.athlete_access_command(jsonb)
  to authenticated;
