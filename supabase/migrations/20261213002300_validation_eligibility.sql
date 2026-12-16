-- Stage 5.3: Independent evaluation of validity, comparability series, and
-- standardized reporting eligibility, plus bounded outlier exception review (P73).

create table ams_private.session_validations (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null unique references ams_private.assessment_sessions(id),
  organization_id uuid not null references ams_private.organizations(id),
  protocol_version_id uuid not null references ams_private.protocol_versions(id),
  actual_equipment text not null check (btrim(actual_equipment) <> ''),
  actual_method text not null check (btrim(actual_method) <> ''),
  conditions text,
  material_deviation boolean not null default false,
  deviation_reason text,
  validity_status text not null check (validity_status in ('valid','suspicious_pending','invalid','incomplete')),
  method_compatible boolean not null,
  comparability_series text not null,
  reporting_eligible boolean not null,
  exception_status text check (exception_status in ('approved_outlier','rejected')),
  exception_reason text,
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  evaluated_at timestamptz not null default clock_timestamp(),
  -- Hard invariant (P73): incompatible methods or material deviations can NEVER become report-eligible.
  check (not reporting_eligible or (validity_status = 'valid' and method_compatible and not material_deviation))
);

alter table ams_private.session_validations enable row level security;
revoke all on ams_private.session_validations from public, anon, authenticated, service_role;

create function public.protocol_validation_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  v_sess_id uuid;
  sess ams_private.assessment_sessions;
  ver ams_private.protocol_versions;
  val_row ams_private.session_validations;
  v_equip text;
  v_method text;
  v_cond text;
  v_mat_dev boolean;
  v_dev_reason text;
  v_valid_cnt integer;
  v_suspicious boolean := false;
  v_validity text;
  v_compatible boolean;
  v_series text;
  v_report_elig boolean;
  v_decision text;
  v_reason text;
  ts timestamptz := clock_timestamp();
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  begin
    v_sess_id := (payload->>'session_id')::uuid;
  exception when invalid_text_representation then
    raise exception 'validation_failed' using errcode = 'PT422';
  end;
  select * into sess from ams_private.assessment_sessions where id = v_sess_id;
  if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
  if not ams_private.assured(sess.organization_id) or not ams_private.can_view_enrolment(sess.enrolment_id) then
    raise exception 'forbidden' using errcode = 'PT403';
  end if;
  select * into ver from ams_private.protocol_versions where id = sess.protocol_version_id;

  if op = 'evaluate_session' then
    v_equip := btrim(coalesce(payload->>'actual_equipment', ver.apparatus));
    v_method := btrim(coalesce(payload->>'actual_method', ver.measurement_method));
    v_cond := nullif(btrim(coalesce(payload->>'conditions', '')), '');
    v_mat_dev := coalesce((payload->>'material_deviation')::boolean, false);
    v_dev_reason := nullif(btrim(coalesce(payload->>'deviation_reason', '')), '');
    if v_equip = '' or v_method = '' or (v_mat_dev and v_dev_reason is null) then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    select count(*)::int into v_valid_cnt
      from ams_private.assessment_attempts a
      where a.session_id = v_sess_id and a.validity = 'valid';

    -- Check metric min/max bounds from pinned protocol_version.metrics_schema for suspicious outliers (P73).
    select exists (
      select 1
        from ams_private.assessment_attempts a,
             jsonb_array_elements(ver.metrics_schema) as ms
        where a.session_id = v_sess_id
          and a.validity = 'valid'
          and (a.readings ? (ms->>'code'))
          and (
            ((ms ? 'min') and (a.readings->>(ms->>'code'))::numeric < (ms->>'min')::numeric)
            or ((ms ? 'max') and (a.readings->>(ms->>'code'))::numeric > (ms->>'max')::numeric)
          )
    ) into v_suspicious;

    if v_valid_cnt = 0 then
      v_validity := 'incomplete';
    elsif v_suspicious then
      v_validity := 'suspicious_pending';
    else
      v_validity := 'valid';
    end if;

    v_compatible := (lower(v_method) = lower(ver.measurement_method));
    v_series := ver.protocol_id::text || ':' || lower(v_method) || ':' || lower(v_equip);
    v_report_elig := (ver.reporting_designated and v_validity = 'valid' and v_compatible and not v_mat_dev);

    insert into ams_private.session_validations (
      session_id, organization_id, protocol_version_id,
      actual_equipment, actual_method, conditions,
      material_deviation, deviation_reason,
      validity_status, method_compatible, comparability_series, reporting_eligible, evaluated_at
    ) values (
      v_sess_id, sess.organization_id, ver.id,
      v_equip, v_method, v_cond,
      v_mat_dev, v_dev_reason,
      v_validity, v_compatible, v_series, v_report_elig, ts
    )
    on conflict (session_id) do update
      set actual_equipment = excluded.actual_equipment,
          actual_method = excluded.actual_method,
          conditions = excluded.conditions,
          material_deviation = excluded.material_deviation,
          deviation_reason = excluded.deviation_reason,
          validity_status = excluded.validity_status,
          method_compatible = excluded.method_compatible,
          comparability_series = excluded.comparability_series,
          reporting_eligible = excluded.reporting_eligible,
          evaluated_at = ts
    returning * into val_row;

    return jsonb_build_object(
      'validation_id', val_row.id,
      'validity_status', val_row.validity_status,
      'method_compatible', val_row.method_compatible,
      'comparability_series', val_row.comparability_series,
      'material_deviation', val_row.material_deviation,
      'reporting_eligible', val_row.reporting_eligible
    );

  elsif op = 'review_outlier_exception' then
    if not (ams_private.is_org_admin(sess.organization_id) or ams_private.can_act(sess.organization_id, 'finalize')) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    v_decision := btrim(coalesce(payload->>'decision', ''));
    v_reason := nullif(btrim(coalesce(payload->>'reason', '')), '');
    if v_decision not in ('approved_outlier','rejected') or v_reason is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    select * into val_row from ams_private.session_validations where session_id = v_sess_id for update;
    if not found or val_row.validity_status <> 'suspicious_pending' then
      raise exception 'conflict' using errcode = 'PT409';
    end if;

    v_validity := case when v_decision = 'approved_outlier' then 'valid' else 'invalid' end;
    -- P73: approving a plausible outlier NEVER overrides method incompatibility or material deviation!
    v_report_elig := (ver.reporting_designated and v_validity = 'valid' and val_row.method_compatible and not val_row.material_deviation);

    update ams_private.session_validations
      set validity_status = v_validity,
          reporting_eligible = v_report_elig,
          exception_status = v_decision,
          exception_reason = v_reason,
          reviewed_by = caller_id,
          reviewed_at = ts
      where id = val_row.id
      returning * into val_row;

    return jsonb_build_object(
      'validation_id', val_row.id,
      'validity_status', val_row.validity_status,
      'method_compatible', val_row.method_compatible,
      'comparability_series', val_row.comparability_series,
      'reporting_eligible', val_row.reporting_eligible,
      'exception_status', val_row.exception_status
    );
  end if;

  raise exception 'validation_failed' using errcode = 'PT422';
end $$;

revoke all on function public.protocol_validation_command(jsonb) from public, anon;
grant execute on function public.protocol_validation_command(jsonb) to authenticated;
