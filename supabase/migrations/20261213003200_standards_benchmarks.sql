-- Stage 7.4: Versioned reference standards with preserved historical interpretations
-- and cohort-quality peer comparisons enforcing a 10-athlete floor, method
-- compatibility, age-at-testing filtering, and single-org scope (P36, P37).

create table ams_private.reference_standards (
  id uuid primary key default gen_random_uuid(),
  protocol_code text not null check (btrim(protocol_code) <> ''),
  metric_code text not null check (btrim(metric_code) <> ''),
  method text not null check (btrim(method) <> ''),
  population_key text not null check (btrim(population_key) <> ''),
  source_population text not null check (btrim(source_population) <> ''),
  version_number integer not null check (version_number >= 1),
  status text not null default 'published' check (status in ('draft','published','retired')),
  bands jsonb not null check (jsonb_typeof(bands) = 'array' and jsonb_array_length(bands) > 0),
  published_by uuid not null references auth.users(id),
  published_at timestamptz not null default clock_timestamp(),
  unique (protocol_code, metric_code, method, population_key, version_number)
);

create unique index one_published_standard_per_scope
  on ams_private.reference_standards (protocol_code, metric_code, method, population_key)
  where status = 'published';

create function ams_private.protect_published_standards() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'standard_version_immutable' using errcode = 'PT409';
  end if;
  if old.status in ('published','retired') then
    -- Only allow published -> retired transition; all definition fields are immutable (P37).
    if old.status = 'published' and new.status = 'retired'
       and new.protocol_code = old.protocol_code
       and new.metric_code = old.metric_code
       and new.method = old.method
       and new.population_key = old.population_key
       and new.source_population = old.source_population
       and new.version_number = old.version_number
       and new.bands = old.bands
       and new.published_by = old.published_by
       and new.published_at = old.published_at then
      return new;
    end if;
    raise exception 'standard_version_immutable' using errcode = 'PT409';
  end if;
  return new;
end $$;

create trigger lock_published_standards
  before update or delete on ams_private.reference_standards
  for each row execute function ams_private.protect_published_standards();

alter table ams_private.reference_standards enable row level security;
revoke all on ams_private.reference_standards from public, anon, authenticated, service_role;
revoke all on function ams_private.protect_published_standards() from public, anon, authenticated, service_role;

create function public.benchmark_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  v_org_id uuid;
  v_branch_id uuid;
  v_enr_id uuid;
  v_res_id uuid;
  v_ath_id uuid;
  v_proto text;
  v_metric text;
  v_method text;
  v_pop_key text;
  v_src_pop text;
  v_bands jsonb;
  v_ver integer;
  v_prev_ver integer;
  v_std_id uuid;
  v_band_label text;
  v_min_age integer;
  v_max_age integer;
  v_date_from date;
  v_date_to date;
  v_cohort_count integer;
  v_min numeric;
  v_p25 numeric;
  v_med numeric;
  v_p75 numeric;
  v_max numeric;
  v_mean numeric;
  std ams_private.reference_standards;
  pr ams_private.performance_results;
  ts timestamptz := clock_timestamp();
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'publish_standard' then
    if not (ams_private.is_programme_lead_aal2() or ams_private.is_sysadmin_aal2()) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    v_proto := nullif(btrim(coalesce(payload->>'protocol_code', '')), '');
    v_metric := nullif(btrim(coalesce(payload->>'metric_code', '')), '');
    v_method := nullif(btrim(coalesce(payload->>'method', '')), '');
    v_pop_key := nullif(btrim(coalesce(payload->>'population_key', '')), '');
    v_src_pop := nullif(btrim(coalesce(payload->>'source_population', '')), '');
    v_bands := payload->'bands';

    if v_proto is null or v_metric is null or v_method is null
       or v_pop_key is null or v_src_pop is null
       or v_bands is null or jsonb_typeof(v_bands) <> 'array' or jsonb_array_length(v_bands) = 0 then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    select coalesce(max(version_number), 0) into v_prev_ver
      from ams_private.reference_standards
      where protocol_code = v_proto
        and metric_code = v_metric
        and method = v_method
        and population_key = v_pop_key;

    -- Retire prior published version while keeping its bands immutable for historical interpretations (P37).
    update ams_private.reference_standards
      set status = 'retired'
      where protocol_code = v_proto
        and metric_code = v_metric
        and method = v_method
        and population_key = v_pop_key
        and status = 'published';

    insert into ams_private.reference_standards (
      protocol_code, metric_code, method, population_key, source_population,
      version_number, status, bands, published_by, published_at
    ) values (
      v_proto, v_metric, v_method, v_pop_key, v_src_pop,
      v_prev_ver + 1, 'published', v_bands, caller_id, ts
    ) returning id into v_std_id;

    return jsonb_build_object(
      'standard_id', v_std_id,
      'version_number', v_prev_ver + 1,
      'status', 'published',
      'source_population', v_src_pop
    );

  elsif op = 'interpret_result' then
    begin
      v_enr_id := (payload->>'enrolment_id')::uuid;
      v_res_id := (payload->>'result_id')::uuid;
      v_ver := nullif(btrim(coalesce(payload->>'version_number', '')), '')::integer;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_pop_key := nullif(btrim(coalesce(payload->>'population_key', '')), '');
    if v_enr_id is null or v_res_id is null or v_pop_key is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    select organization_id, athlete_id into v_org_id, v_ath_id
      from ams_private.enrolments where id = v_enr_id;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if not ams_private.assured(v_org_id) or not ams_private.can_view_enrolment(v_enr_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    select * into pr from ams_private.performance_results
      where id = v_res_id and organization_id = v_org_id and athlete_id = v_ath_id
        and verified and not is_reversed;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;

    if v_ver is not null then
      select * into std from ams_private.reference_standards
        where protocol_code = pr.protocol_code
          and metric_code = pr.metric_code
          and method = pr.method
          and population_key = v_pop_key
          and version_number = v_ver
          and status in ('published','retired');
    else
      select * into std from ams_private.reference_standards
        where protocol_code = pr.protocol_code
          and metric_code = pr.metric_code
          and method = pr.method
          and population_key = v_pop_key
          and status = 'published';
    end if;

    -- Withhold band for unvalidated population, unsupported test, or incompatible method (P37).
    if not found then
      return jsonb_build_object(
        'interpretation_status', 'withheld',
        'reason', 'unvalidated_population_or_test',
        'measured_value', pr.measured_value,
        'unit', pr.unit,
        'band', null,
        'source_population', null,
        'version_number', null
      );
    end if;

    select elem->>'label' into v_band_label
      from jsonb_array_elements(std.bands) as elem
      where (elem->>'min_value' is null or pr.measured_value >= (elem->>'min_value')::numeric)
        and (elem->>'max_value' is null or pr.measured_value <= (elem->>'max_value')::numeric)
      limit 1;

    return jsonb_build_object(
      'interpretation_status', 'interpreted',
      'measured_value', pr.measured_value,
      'unit', pr.unit,
      'band', v_band_label,
      'standard_id', std.id,
      'version_number', std.version_number,
      'source_population', std.source_population,
      'population_key', std.population_key
    );

  elsif op = 'peer_comparison' then
    begin
      v_org_id := (payload->>'organization_id')::uuid;
      v_branch_id := nullif(btrim(coalesce(payload->>'branch_id', '')), '')::uuid;
      v_min_age := nullif(btrim(coalesce(payload->>'min_age_years', '')), '')::integer;
      v_max_age := nullif(btrim(coalesce(payload->>'max_age_years', '')), '')::integer;
      v_date_from := nullif(btrim(coalesce(payload->>'date_from', '')), '')::date;
      v_date_to := nullif(btrim(coalesce(payload->>'date_to', '')), '')::date;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_proto := nullif(btrim(coalesce(payload->>'protocol_code', '')), '');
    v_metric := nullif(btrim(coalesce(payload->>'metric_code', '')), '');
    v_method := nullif(btrim(coalesce(payload->>'method', '')), '');
    if v_org_id is null or v_proto is null or v_metric is null or v_method is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    if not ams_private.assured(v_org_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if v_branch_id is not null then
      if not ams_private.scope_permitted(v_org_id, v_branch_id, null) then
        raise exception 'forbidden' using errcode = 'PT403';
      end if;
    else
      if not exists (
        select 1 from ams_private.staff_assignments sa
        where sa.user_id = caller_id and sa.organization_id = v_org_id
          and sa.revoked_at is null
          and (sa.starts_at is null or sa.starts_at <= now())
          and (sa.ends_at is null or sa.ends_at > now())
      ) then
        raise exception 'forbidden' using errcode = 'PT403';
      end if;
    end if;

    -- Single-org cohort with compatible method, verified non-reversed results, and age-at-testing filter (P36).
    with latest_per_athlete as (
      select distinct on (r.athlete_id)
             r.athlete_id,
             r.measured_value
        from ams_private.performance_results r
        join ams_private.athletes a on a.id = r.athlete_id
       where r.organization_id = v_org_id
         and r.protocol_code = v_proto
         and r.metric_code = v_metric
         and r.method = v_method
         and r.verified
         and not r.is_reversed
         and (v_date_from is null or r.assessment_date >= v_date_from)
         and (v_date_to is null or r.assessment_date <= v_date_to)
         and (v_min_age is null or extract(year from age(r.assessment_date, a.date_of_birth))::int >= v_min_age)
         and (v_max_age is null or extract(year from age(r.assessment_date, a.date_of_birth))::int <= v_max_age)
         and (v_branch_id is null or exists (
           select 1 from ams_private.enrolment_branches eb
           where eb.enrolment_id = r.enrolment_id
             and eb.branch_id = v_branch_id
             and eb.ends_at is null
         ))
       order by r.athlete_id, r.assessment_date desc, r.created_at desc, r.id desc
    )
    select count(*),
           min(measured_value),
           round((percentile_cont(0.25) within group (order by measured_value))::numeric, 4),
           round((percentile_cont(0.50) within group (order by measured_value))::numeric, 4),
           round((percentile_cont(0.75) within group (order by measured_value))::numeric, 4),
           max(measured_value),
           round(avg(measured_value)::numeric, 4)
      into v_cohort_count, v_min, v_p25, v_med, v_p75, v_max, v_mean
      from latest_per_athlete;

    -- Suppress cohorts below 10 contributing athletes (P36).
    if coalesce(v_cohort_count, 0) < 10 then
      return jsonb_build_object(
        'suppressed', true,
        'reason', 'insufficient_cohort_size',
        'minimum_cohort_size', 10,
        'cohort_size', null,
        'stats', null
      );
    end if;

    return jsonb_build_object(
      'suppressed', false,
      'cohort_size', v_cohort_count,
      'stats', jsonb_build_object(
        'min', v_min,
        'p25', v_p25,
        'median', v_med,
        'p75', v_p75,
        'max', v_max,
        'mean', v_mean
      )
    );
  else
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;
end $$;

revoke all on function public.benchmark_command(jsonb) from public, anon;
grant execute on function public.benchmark_command(jsonb) to authenticated;
