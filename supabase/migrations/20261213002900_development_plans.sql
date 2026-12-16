-- Stage 7.1: Individual Development Plans (IDPs), multi-objective tracking linked
-- to verified baseline revisions, compatible-series reviews, and personal progress
-- without requiring benchmarks (P05, P30, P35).

create table ams_private.development_plans (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ams_private.organizations(id),
  enrolment_id uuid not null unique references ams_private.enrolments(id),
  athlete_id uuid not null references ams_private.athletes(id),
  strengths text not null default '',
  improvement_areas text not null default '',
  recommendations text not null default '',
  updated_by uuid not null references auth.users(id),
  updated_at timestamptz not null default clock_timestamp()
);

create table ams_private.development_objectives (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ams_private.organizations(id),
  enrolment_id uuid not null references ams_private.enrolments(id),
  athlete_id uuid not null references ams_private.athletes(id),
  plan_id uuid references ams_private.development_plans(id),
  priority text not null default 'medium' check (priority in ('high','medium','low')),
  protocol_code text not null check (btrim(protocol_code) <> ''),
  metric_code text not null check (btrim(metric_code) <> ''),
  method text not null check (btrim(method) <> ''),
  baseline_result_id uuid references ams_private.performance_results(id),
  baseline_value numeric,
  target_value numeric not null,
  unit text not null check (btrim(unit) <> ''),
  responsible_coach_id uuid not null references auth.users(id),
  review_period text not null check (btrim(review_period) <> ''),
  retest_date date not null,
  status text not null default 'active' check (status in ('active','on_track','achieved','revised','closed')),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default clock_timestamp()
);

create table ams_private.objective_reviews (
  id bigint generated always as identity primary key,
  objective_id uuid not null references ams_private.development_objectives(id),
  retest_result_id uuid not null references ams_private.performance_results(id),
  retest_value numeric not null,
  absolute_change numeric,
  percent_change numeric,
  notes text,
  status_after text not null check (status_after in ('active','on_track','achieved','revised','closed')),
  reviewed_by uuid not null references auth.users(id),
  reviewed_at timestamptz not null default clock_timestamp()
);

alter table ams_private.development_plans enable row level security;
alter table ams_private.development_objectives enable row level security;
alter table ams_private.objective_reviews enable row level security;
revoke all on ams_private.development_plans, ams_private.development_objectives, ams_private.objective_reviews
  from public, anon, authenticated, service_role;

create function public.development_plan_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  v_enr_id uuid;
  v_org_id uuid;
  v_ath_id uuid;
  v_plan_id uuid;
  v_obj_id uuid;
  v_base_id uuid;
  v_retest_id uuid;
  v_coach_id uuid;
  v_rev_id bigint;
  v_abs numeric;
  v_pct numeric;
  base_pr ams_private.performance_results;
  ret_pr ams_private.performance_results;
  obj ams_private.development_objectives;
  ts timestamptz := clock_timestamp();
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'upsert_plan' then
    begin
      v_enr_id := (payload->>'enrolment_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select organization_id, athlete_id into v_org_id, v_ath_id
      from ams_private.enrolments where id = v_enr_id and status = 'active';
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if not ams_private.assured(v_org_id) or not ams_private.can_view_enrolment(v_enr_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    insert into ams_private.development_plans (
      organization_id, enrolment_id, athlete_id, strengths, improvement_areas, recommendations, updated_by, updated_at
    ) values (
      v_org_id, v_enr_id, v_ath_id,
      coalesce(payload->>'strengths', ''),
      coalesce(payload->>'improvement_areas', ''),
      coalesce(payload->>'recommendations', ''),
      caller_id, ts
    )
    on conflict (enrolment_id) do update
      set strengths = excluded.strengths,
          improvement_areas = excluded.improvement_areas,
          recommendations = excluded.recommendations,
          updated_by = caller_id,
          updated_at = ts
    returning id into v_plan_id;

    return jsonb_build_object('plan_id', v_plan_id, 'enrolment_id', v_enr_id);

  elsif op = 'create_objective' then
    begin
      v_enr_id := (payload->>'enrolment_id')::uuid;
      v_base_id := nullif(btrim(coalesce(payload->>'baseline_result_id', '')), '')::uuid;
      v_coach_id := coalesce(nullif(btrim(coalesce(payload->>'responsible_coach_id', '')), '')::uuid, caller_id);
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select organization_id, athlete_id into v_org_id, v_ath_id
      from ams_private.enrolments where id = v_enr_id and status = 'active';
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if not ams_private.assured(v_org_id) or not ams_private.can_view_enrolment(v_enr_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    if v_base_id is not null then
      select * into base_pr from ams_private.performance_results
        where id = v_base_id and athlete_id = v_ath_id and verified and not is_reversed;
      if not found then raise exception 'baseline_not_verified' using errcode = 'PT422'; end if;
    end if;

    select id into v_plan_id from ams_private.development_plans where enrolment_id = v_enr_id;

    insert into ams_private.development_objectives (
      organization_id, enrolment_id, athlete_id, plan_id, priority,
      protocol_code, metric_code, method,
      baseline_result_id, baseline_value, target_value, unit,
      responsible_coach_id, review_period, retest_date, status, created_by
    ) values (
      v_org_id, v_enr_id, v_ath_id, v_plan_id,
      coalesce(nullif(btrim(coalesce(payload->>'priority', '')), ''), 'medium'),
      coalesce(base_pr.protocol_code, btrim(coalesce(payload->>'protocol_code', ''))),
      coalesce(base_pr.metric_code, btrim(coalesce(payload->>'metric_code', ''))),
      coalesce(base_pr.method, btrim(coalesce(payload->>'method', 'standard'))),
      v_base_id,
      coalesce(base_pr.measured_value, (payload->>'baseline_value')::numeric),
      (payload->>'target_value')::numeric,
      coalesce(base_pr.unit, btrim(coalesce(payload->>'unit', ''))),
      v_coach_id,
      btrim(coalesce(payload->>'review_period', '8 weeks')),
      (payload->>'retest_date')::date,
      'active', caller_id
    ) returning id into v_obj_id;

    return jsonb_build_object('objective_id', v_obj_id, 'status', 'active', 'baseline_result_id', v_base_id);

  elsif op = 'review_objective' then
    begin
      v_obj_id := (payload->>'objective_id')::uuid;
      v_retest_id := (payload->>'retest_result_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select * into obj from ams_private.development_objectives where id = v_obj_id for update;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if not ams_private.assured(obj.organization_id) or not ams_private.can_view_enrolment(obj.enrolment_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    select * into ret_pr from ams_private.performance_results
      where id = v_retest_id and athlete_id = obj.athlete_id and verified and not is_reversed;
    if not found then raise exception 'retest_not_verified' using errcode = 'PT422'; end if;

    -- P05, P30: Compatible retest MUST match protocol, metric, AND measurement method!
    if ret_pr.protocol_code <> obj.protocol_code
       or ret_pr.metric_code <> obj.metric_code
       or lower(ret_pr.method) <> lower(obj.method) then
      raise exception 'incompatible_method' using errcode = 'PT422';
    end if;

    -- P35: Missing or zero baseline produces NULL percentage change.
    if obj.baseline_value is not null then
      v_abs := round(ret_pr.measured_value - obj.baseline_value, 4);
      if obj.baseline_value <> 0 then
        v_pct := round(((ret_pr.measured_value - obj.baseline_value) / abs(obj.baseline_value)) * 100.0, 2);
      else
        v_pct := null;
      end if;
    else
      v_abs := null;
      v_pct := null;
    end if;

    insert into ams_private.objective_reviews (
      objective_id, retest_result_id, retest_value, absolute_change, percent_change,
      notes, status_after, reviewed_by, reviewed_at
    ) values (
      obj.id, ret_pr.id, ret_pr.measured_value, v_abs, v_pct,
      nullif(btrim(coalesce(payload->>'notes', '')), ''),
      coalesce(nullif(btrim(coalesce(payload->>'status_after', '')), ''), 'on_track'),
      caller_id, ts
    ) returning id into v_rev_id;

    update ams_private.development_objectives
      set status = coalesce(nullif(btrim(coalesce(payload->>'status_after', '')), ''), 'on_track')
      where id = obj.id;

    return jsonb_build_object(
      'review_id', v_rev_id,
      'objective_id', obj.id,
      'absolute_change', v_abs,
      'percent_change', v_pct,
      'status', coalesce(nullif(btrim(coalesce(payload->>'status_after', '')), ''), 'on_track')
    );

  elsif op = 'get_athlete_progress' then
    begin
      v_enr_id := (payload->>'enrolment_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select organization_id, athlete_id into v_org_id, v_ath_id
      from ams_private.enrolments where id = v_enr_id and status = 'active';
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if not ams_private.assured(v_org_id) or not ams_private.can_view_enrolment(v_enr_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    -- Group comparable series strictly by (protocol_code, metric_code, lower(method)) (P05, P35).
    return jsonb_build_object(
      'enrolment_id', v_enr_id,
      'athlete_id', v_ath_id,
      'series', coalesce((
        select jsonb_agg(jsonb_build_object(
          'series_key', s.protocol_code || ':' || s.metric_code || ':' || s.method_key,
          'protocol_code', s.protocol_code,
          'metric_code', s.metric_code,
          'method', s.method_key,
          'unit', s.unit,
          'points', s.points
        ) order by s.protocol_code, s.metric_code, s.method_key)
        from (
          select r.protocol_code, r.metric_code, lower(r.method) as method_key, min(r.unit) as unit,
                 jsonb_agg(jsonb_build_object(
                   'result_id', r.id, 'assessment_date', r.assessment_date, 'value', r.measured_value
                 ) order by r.assessment_date, r.id) as points
            from ams_private.performance_results r
            where r.organization_id = v_org_id and r.athlete_id = v_ath_id
              and r.verified and not r.is_reversed
            group by r.protocol_code, r.metric_code, lower(r.method)
        ) s
      ), '[]'::jsonb),
      'objectives', coalesce((
        select jsonb_agg(jsonb_build_object(
          'objective_id', o.id,
          'protocol_code', o.protocol_code,
          'metric_code', o.metric_code,
          'method', o.method,
          'baseline_value', o.baseline_value,
          'target_value', o.target_value,
          'status', o.status,
          'reviews_count', (select count(*)::int from ams_private.objective_reviews rv where rv.objective_id = o.id)
        ) order by o.created_at)
        from ams_private.development_objectives o
        where o.enrolment_id = v_enr_id
      ), '[]'::jsonb)
    );
  end if;

  raise exception 'validation_failed' using errcode = 'PT422';
end $$;

revoke all on function public.development_plan_command(jsonb) from public, anon;
grant execute on function public.development_plan_command(jsonb) to authenticated;
