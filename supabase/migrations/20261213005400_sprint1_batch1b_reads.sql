-- Sprint 1 Batch 1B (18.2): Live read operations for Assessment Events,
-- Versioned Scoring Sessions, and Protocol Validation/Exception Queues.
-- Wraps existing public commands cleanly by moving them to ams_private so all
-- existing write semantics and Checkpoint 5 cycle guards remain intact.

alter function public.assessment_event_command(jsonb) set schema ams_private;
alter function public.assessment_scoring_command(jsonb) set schema ams_private;
alter function public.protocol_validation_command(jsonb) set schema ams_private;

revoke all on function
  ams_private.assessment_event_command(jsonb),
  ams_private.assessment_scoring_command(jsonb),
  ams_private.protocol_validation_command(jsonb)
  from public, anon, authenticated, service_role;

-- 1. public.assessment_event_command: add list_events & get_event
create function public.assessment_event_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  org uuid;
  v_branch uuid;
  v_status text;
  v_event_id uuid;
  ev ams_private.assessment_events;
  v_is_admin boolean := false;
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'list_events' then
    begin
      org := (payload->>'organization_id')::uuid;
      v_branch := nullif(btrim(coalesce(payload->>'branch_id', '')), '')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_status := nullif(btrim(coalesce(payload->>'status', '')), '');
    if org is null or (v_status is not null and v_status not in ('draft','open','finalized')) then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if not ams_private.assured(org) or not ams_private.scope_permitted(org) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    v_is_admin := ams_private.is_org_admin(org);

    return jsonb_build_object('events', coalesce((
      select jsonb_agg(jsonb_build_object(
        'event_id', e.id,
        'organization_id', e.organization_id,
        'branch_id', e.branch_id,
        'branch_name', b.name,
        'site_id', e.site_id,
        'team_id', e.team_id,
        'cycle_id', e.cycle_id,
        'cycle_window_id', e.cycle_window_id,
        'title', e.title,
        'event_date', e.event_date,
        'mode', e.mode,
        'lead_user_id', e.lead_user_id,
        'status', e.status,
        'finalized_at', e.finalized_at,
        'created_at', e.created_at,
        'stations_count', (select count(*)::int from ams_private.event_protocols ep where ep.event_id = e.id),
        'roster_count', (select count(*)::int from ams_private.event_roster er where er.event_id = e.id),
        'present_count', (select count(*)::int from ams_private.event_roster er where er.event_id = e.id and er.attendance = 'present'),
        'completed_entries', (select count(*)::int from ams_private.event_entries ee where ee.event_id = e.id and ee.entry_status = 'completed'),
        'deferred_entries', (select count(*)::int from ams_private.event_entries ee where ee.event_id = e.id and ee.entry_status = 'deferred')
      ) order by e.event_date desc, e.created_at desc, e.id desc)
        from ams_private.assessment_events e
        join ams_private.branches b on b.id = e.branch_id
       where e.organization_id = org
         and (v_branch is null or e.branch_id = v_branch)
         and (v_status is null or e.status = v_status)
         and (
           v_is_admin
           or exists (
             select 1 from ams_private.staff_assignments sa
              where sa.user_id = caller_id
                and sa.organization_id = org
                and sa.revoked_at is null
                and sa.starts_at <= statement_timestamp()
                and (sa.ends_at is null or sa.ends_at > statement_timestamp())
                and (sa.branch_id is null or sa.branch_id = e.branch_id)
                and (sa.team_id is null or e.team_id is null or sa.team_id = e.team_id)
           )
         )
    ), '[]'::jsonb));

  elsif op = 'get_event' then
    begin
      v_event_id := (payload->>'event_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if v_event_id is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    select * into ev from ams_private.assessment_events where id = v_event_id;
    if not found then
      raise exception 'not_found' using errcode = 'PT404';
    end if;
    if not ams_private.assured(ev.organization_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if not (
      ams_private.is_org_admin(ev.organization_id)
      or exists (
        select 1 from ams_private.staff_assignments sa
         where sa.user_id = caller_id
           and sa.organization_id = ev.organization_id
           and sa.revoked_at is null
           and sa.starts_at <= statement_timestamp()
           and (sa.ends_at is null or sa.ends_at > statement_timestamp())
           and (sa.branch_id is null or sa.branch_id = ev.branch_id)
           and (sa.team_id is null or ev.team_id is null or sa.team_id = ev.team_id)
      )
    ) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    return jsonb_build_object(
      'event_id', ev.id,
      'organization_id', ev.organization_id,
      'branch_id', ev.branch_id,
      'branch_name', (select b.name from ams_private.branches b where b.id = ev.branch_id),
      'site_id', ev.site_id,
      'team_id', ev.team_id,
      'cycle_id', ev.cycle_id,
      'cycle_window_id', ev.cycle_window_id,
      'title', ev.title,
      'event_date', ev.event_date,
      'mode', ev.mode,
      'lead_user_id', ev.lead_user_id,
      'status', ev.status,
      'finalized_at', ev.finalized_at,
      'stations', coalesce((
        select jsonb_agg(jsonb_build_object(
          'event_protocol_id', ep.id,
          'protocol_version_id', ep.protocol_version_id,
          'protocol_name_en', coalesce(pv.version_name_en, p.name_en),
          'protocol_name_am', coalesce(pv.version_name_am, p.name_am),
          'station_name', ep.station_name,
          'assigned_coach_id', ep.assigned_coach_id,
          'station_revision', ep.station_revision,
          'station_confirmed', ep.station_confirmed,
          'confirmed_revision', ep.confirmed_revision
        ) order by ep.station_name asc, ep.id asc)
          from ams_private.event_protocols ep
          join ams_private.protocol_versions pv on pv.id = ep.protocol_version_id
          join ams_private.protocols p on p.id = pv.protocol_id
         where ep.event_id = ev.id
      ), '[]'::jsonb),
      'roster', coalesce((
        select jsonb_agg(jsonb_build_object(
          'enrolment_id', er.enrolment_id,
          'athlete_id', er.athlete_id,
          'ams_number', a.ams_number,
          'given_name', a.given_name,
          'father_name', a.father_name,
          'attendance', er.attendance,
          'attendance_revision', er.attendance_revision
        ) order by a.given_name asc, a.father_name asc)
          from ams_private.event_roster er
          join ams_private.athletes a on a.id = er.athlete_id
         where er.event_id = ev.id
      ), '[]'::jsonb),
      'entries', coalesce((
        select jsonb_agg(jsonb_build_object(
          'entry_id', ee.id,
          'event_protocol_id', ee.event_protocol_id,
          'enrolment_id', ee.enrolment_id,
          'athlete_id', ee.athlete_id,
          'entry_status', ee.entry_status,
          'defer_reason', ee.defer_reason,
          'readings', ee.readings,
          'entry_revision', ee.entry_revision
        ) order by ee.updated_at desc, ee.id desc)
          from ams_private.event_entries ee
         where ee.event_id = ev.id
      ), '[]'::jsonb)
    );
  end if;

  return ams_private.assessment_event_command(payload);
end $$;

-- 2. public.assessment_scoring_command: add list_sessions & get_session
create function public.assessment_scoring_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  op text := payload->>'operation';
  org uuid;
  v_ath_id uuid;
  v_sess_id uuid;
  sess ams_private.assessment_sessions;
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'list_sessions' then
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

    return jsonb_build_object('sessions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'session_id', s.id,
        'organization_id', s.organization_id,
        'athlete_id', s.athlete_id,
        'athlete_name', a.given_name || ' ' || a.father_name,
        'enrolment_id', s.enrolment_id,
        'protocol_version_id', s.protocol_version_id,
        'protocol_name_en', coalesce(pv.version_name_en, p.name_en),
        'scoring_rule', pv.scoring_rule,
        'assessment_date', s.assessment_date,
        'status', s.status,
        'qualitative_observation', s.qualitative_observation,
        'attempts_count', (select count(*)::int from ams_private.assessment_attempts atp where atp.session_id = s.id),
        'current_output', (
          select jsonb_build_object(
            'output_id', so.id,
            'revision', so.revision,
            'formula_version', so.formula_version,
            'scoring_rule', so.scoring_rule,
            'outputs', so.outputs,
            'source_attempt_ids', so.source_attempt_ids,
            'computed_at', so.computed_at
          )
            from ams_private.scored_outputs so
           where so.session_id = s.id and so.is_current
           limit 1
        ),
        'created_at', s.created_at
      ) order by s.assessment_date desc, s.created_at desc, s.id desc)
        from ams_private.assessment_sessions s
        join ams_private.athletes a on a.id = s.athlete_id
        join ams_private.protocol_versions pv on pv.id = s.protocol_version_id
        join ams_private.protocols p on p.id = pv.protocol_id
       where s.organization_id = org
         and (v_ath_id is null or s.athlete_id = v_ath_id)
         and ams_private.can_view_enrolment(s.enrolment_id)
    ), '[]'::jsonb));

  elsif op = 'get_session' then
    begin
      v_sess_id := (payload->>'session_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if v_sess_id is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    select * into sess from ams_private.assessment_sessions where id = v_sess_id;
    if not found then
      raise exception 'not_found' using errcode = 'PT404';
    end if;
    if not ams_private.assured(sess.organization_id) or not ams_private.can_view_enrolment(sess.enrolment_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    return jsonb_build_object(
      'session_id', sess.id,
      'organization_id', sess.organization_id,
      'athlete_id', sess.athlete_id,
      'enrolment_id', sess.enrolment_id,
      'protocol_version_id', sess.protocol_version_id,
      'assessment_date', sess.assessment_date,
      'status', sess.status,
      'qualitative_observation', sess.qualitative_observation,
      'attempts', coalesce((
        select jsonb_agg(jsonb_build_object(
          'attempt_id', atp.id,
          'capture_id', atp.capture_id,
          'display_ordinal', atp.display_ordinal,
          'validity', atp.validity,
          'invalid_reason', atp.invalid_reason,
          'readings', atp.readings,
          'recorded_at', atp.recorded_at
        ) order by atp.display_ordinal asc, atp.recorded_at asc)
          from ams_private.assessment_attempts atp
         where atp.session_id = sess.id
      ), '[]'::jsonb),
      'scored_outputs', coalesce((
        select jsonb_agg(jsonb_build_object(
          'output_id', so.id,
          'revision', so.revision,
          'is_current', so.is_current,
          'formula_version', so.formula_version,
          'scoring_rule', so.scoring_rule,
          'outputs', so.outputs,
          'source_attempt_ids', so.source_attempt_ids,
          'computed_at', so.computed_at
        ) order by so.revision desc)
          from ams_private.scored_outputs so
         where so.session_id = sess.id
      ), '[]'::jsonb)
    );
  end if;

  return ams_private.assessment_scoring_command(payload);
end $$;

-- 3. public.protocol_validation_command: add list_validations & list_exceptions
create function public.protocol_validation_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  op text := payload->>'operation';
  org uuid;
  v_only_exc boolean := false;
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op in ('list_validations', 'list_exceptions') then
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
    v_only_exc := (op = 'list_exceptions' or coalesce((payload->>'only_exceptions')::boolean, false));

    return jsonb_build_object('validations', coalesce((
      select jsonb_agg(jsonb_build_object(
        'validation_id', sv.id,
        'session_id', sv.session_id,
        'organization_id', sv.organization_id,
        'athlete_id', s.athlete_id,
        'athlete_name', a.given_name || ' ' || a.father_name,
        'enrolment_id', s.enrolment_id,
        'protocol_version_id', sv.protocol_version_id,
        'protocol_name_en', coalesce(pv.version_name_en, p.name_en),
        'actual_equipment', sv.actual_equipment,
        'actual_method', sv.actual_method,
        'conditions', sv.conditions,
        'material_deviation', sv.material_deviation,
        'deviation_reason', sv.deviation_reason,
        'validity_status', sv.validity_status,
        'method_compatible', sv.method_compatible,
        'comparability_series', sv.comparability_series,
        'reporting_eligible', sv.reporting_eligible,
        'exception_status', sv.exception_status,
        'exception_reason', sv.exception_reason,
        'reviewed_at', sv.reviewed_at,
        'evaluated_at', sv.evaluated_at
      ) order by sv.evaluated_at desc, sv.id desc)
        from ams_private.session_validations sv
        join ams_private.assessment_sessions s on s.id = sv.session_id
        join ams_private.athletes a on a.id = s.athlete_id
        join ams_private.protocol_versions pv on pv.id = sv.protocol_version_id
        join ams_private.protocols p on p.id = pv.protocol_id
       where sv.organization_id = org
         and ams_private.can_view_enrolment(s.enrolment_id)
         and (not v_only_exc or sv.validity_status <> 'valid' or not sv.method_compatible or sv.material_deviation or sv.exception_status is not null)
    ), '[]'::jsonb));
  end if;

  return ams_private.protocol_validation_command(payload);
end $$;

revoke all on function
  public.assessment_event_command(jsonb),
  public.assessment_scoring_command(jsonb),
  public.protocol_validation_command(jsonb)
  from public, anon, service_role;

grant execute on function
  public.assessment_event_command(jsonb),
  public.assessment_scoring_command(jsonb),
  public.protocol_validation_command(jsonb)
  to authenticated;
