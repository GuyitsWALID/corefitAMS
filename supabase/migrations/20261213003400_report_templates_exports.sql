-- Stage 8.2: Configurable report templates, authorized PDF/Excel export manifests
-- with zero unauthorized recovery/chart/hidden-cell leakage, and live scope +
-- recovery-permission recheck on download (P38, P39).

create table ams_private.report_templates (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ams_private.organizations(id),
  name text not null check (btrim(name) <> ''),
  sections text[] not null check (
    array_length(sections, 1) >= 1
    and sections <@ array['profile','assessments','development_plan','recovery_summary','benchmarks']
  ),
  formats text[] not null default array['pdf','xlsx'] check (
    array_length(formats, 1) >= 1
    and formats <@ array['pdf','xlsx']
  ),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default clock_timestamp()
);

create table ams_private.report_exports (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ams_private.organizations(id),
  enrolment_id uuid not null references ams_private.enrolments(id),
  branch_id uuid not null references ams_private.branches(id),
  template_id uuid references ams_private.report_templates(id),
  format text not null check (format in ('pdf','xlsx')),
  included_sections text[] not null,
  omitted_sections text[] not null default '{}',
  contains_recovery boolean not null default false,
  payload_manifest jsonb not null,
  generated_by uuid not null references auth.users(id),
  generated_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null default clock_timestamp() + interval '24 hours'
);

create table ams_private.report_export_downloads (
  id bigint generated always as identity primary key,
  export_id uuid not null references ams_private.report_exports(id),
  actor uuid not null references auth.users(id),
  outcome text not null check (outcome in ('allowed','denied')),
  reason text,
  occurred_at timestamptz not null default clock_timestamp()
);

alter table ams_private.report_templates enable row level security;
alter table ams_private.report_exports enable row level security;
alter table ams_private.report_export_downloads enable row level security;
revoke all on ams_private.report_templates, ams_private.report_exports, ams_private.report_export_downloads
  from public, anon, authenticated, service_role;

create function public.report_export_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  v_org_id uuid;
  v_enr_id uuid;
  v_ath_id uuid;
  v_branch_id uuid;
  v_tpl_id uuid;
  v_exp_id uuid;
  v_fmt text;
  v_req_sections text[];
  v_inc_sections text[] := '{}';
  v_omit_sections text[] := '{}';
  v_has_rec boolean := false;
  v_contains_rec boolean := false;
  v_sec text;
  v_manifest jsonb;
  v_sections_json jsonb := '{}'::jsonb;
  v_chart_sources jsonb := '[]'::jsonb;
  tpl ams_private.report_templates;
  exp ams_private.report_exports;
  ts timestamptz := clock_timestamp();
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'save_template' then
    begin
      v_org_id := (payload->>'organization_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if v_org_id is null or not ams_private.assured(v_org_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if not (ams_private.is_org_admin(v_org_id) or ams_private.can_act(v_org_id, 'finalize')) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    select coalesce(array_agg(distinct btrim(x)), '{}') into v_req_sections
      from jsonb_array_elements_text(coalesce(payload->'sections', '[]'::jsonb)) as x
      where btrim(x) <> '';

    insert into ams_private.report_templates (
      organization_id, name, sections, formats, created_by
    ) values (
      v_org_id,
      btrim(coalesce(payload->>'name', '')),
      v_req_sections,
      coalesce((
        select array_agg(distinct btrim(f))
          from jsonb_array_elements_text(payload->'formats') as f
         where btrim(f) <> ''
      ), array['pdf','xlsx']),
      caller_id
    ) returning id into v_tpl_id;

    return jsonb_build_object('template_id', v_tpl_id, 'sections', v_req_sections);

  elsif op = 'generate_export' then
    begin
      v_enr_id := (payload->>'enrolment_id')::uuid;
      v_tpl_id := nullif(btrim(coalesce(payload->>'template_id', '')), '')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_fmt := lower(btrim(coalesce(payload->>'format', 'pdf')));
    if v_fmt not in ('pdf','xlsx') then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    select organization_id, athlete_id into v_org_id, v_ath_id
      from ams_private.enrolments where id = v_enr_id;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if not ams_private.assured(v_org_id) or not ams_private.can_view_enrolment(v_enr_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    select eb.branch_id into v_branch_id
      from ams_private.enrolment_branches eb
     where eb.enrolment_id = v_enr_id and eb.is_primary and eb.ends_at is null
     limit 1;
    if v_branch_id is null then
      raise exception 'not_found' using errcode = 'PT404';
    end if;

    if v_tpl_id is not null then
      select * into tpl from ams_private.report_templates
       where id = v_tpl_id and organization_id = v_org_id;
      if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
      if not (v_fmt = any(tpl.formats)) then
        raise exception 'format_not_permitted_by_template' using errcode = 'PT422';
      end if;
      v_req_sections := tpl.sections;
    else
      select coalesce(array_agg(distinct btrim(x)), '{}') into v_req_sections
        from jsonb_array_elements_text(coalesce(payload->'sections', '["profile","assessments"]'::jsonb)) as x
        where btrim(x) <> '';
    end if;

    if array_length(v_req_sections, 1) is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    v_has_rec := ams_private.can_act(v_org_id, 'view_restricted_recovery', v_branch_id);

    foreach v_sec in array v_req_sections loop
      if v_sec not in ('profile','assessments','development_plan','recovery_summary','benchmarks') then
        raise exception 'validation_failed' using errcode = 'PT422';
      end if;
      if v_sec = 'recovery_summary' and not v_has_rec then
        -- Omit unauthorized recovery data completely from sections, chart sources, and hidden cells (P38, P39).
        v_omit_sections := array_append(v_omit_sections, v_sec);
      else
        v_inc_sections := array_append(v_inc_sections, v_sec);
        if v_sec = 'recovery_summary' then
          v_contains_rec := true;
        end if;
      end if;
    end loop;

    if 'profile' = any(v_inc_sections) then
      v_sections_json := v_sections_json || jsonb_build_object('profile', (
        select jsonb_build_object(
          'ams_number', a.ams_number,
          'given_name', a.given_name,
          'father_name', a.father_name,
          'date_of_birth', a.date_of_birth
        )
        from ams_private.athletes a where a.id = v_ath_id
      ));
    end if;

    if 'assessments' = any(v_inc_sections) then
      v_sections_json := v_sections_json || jsonb_build_object('assessments', coalesce((
        select jsonb_agg(jsonb_build_object(
          'assessment_date', r.assessment_date,
          'protocol_code', r.protocol_code,
          'metric_code', r.metric_code,
          'method', r.method,
          'measured_value', r.measured_value,
          'unit', r.unit
        ) order by r.assessment_date, r.id)
        from ams_private.performance_results r
        where r.organization_id = v_org_id and r.athlete_id = v_ath_id
          and r.verified and not r.is_reversed
      ), '[]'::jsonb));

      v_chart_sources := v_chart_sources || jsonb_build_array(jsonb_build_object(
        'series_name', 'assessments',
        'points', coalesce((
          select jsonb_agg(jsonb_build_object(
            'date', r.assessment_date,
            'protocol', r.protocol_code,
            'value', r.measured_value
          ) order by r.assessment_date, r.id)
          from ams_private.performance_results r
          where r.organization_id = v_org_id and r.athlete_id = v_ath_id
            and r.verified and not r.is_reversed
        ), '[]'::jsonb)
      ));
    end if;

    if 'development_plan' = any(v_inc_sections) then
      v_sections_json := v_sections_json || jsonb_build_object('development_plan', coalesce((
        select jsonb_build_object(
          'strengths', dp.strengths,
          'improvement_areas', dp.improvement_areas,
          'recommendations', dp.recommendations
        )
        from ams_private.development_plans dp where dp.enrolment_id = v_enr_id
      ), '{}'::jsonb));
    end if;

    if 'recovery_summary' = any(v_inc_sections) then
      v_sections_json := v_sections_json || jsonb_build_object('recovery_summary', coalesce((
        select jsonb_agg(jsonb_build_object(
          'episode_label', e.episode_label,
          'body_area', e.body_area,
          'restricted_details', e.restricted_details,
          'onset_date', e.onset_date,
          'status', e.status
        ) order by e.onset_date desc)
        from ams_private.injury_episodes e
        where e.organization_id = v_org_id and e.enrolment_id = v_enr_id
      ), '[]'::jsonb));
    end if;

    v_manifest := jsonb_build_object(
      'format', v_fmt,
      'mime_type', case when v_fmt = 'pdf' then 'application/pdf'
                        else 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' end,
      'included_sections', v_inc_sections,
      'omitted_sections', v_omit_sections,
      'sections', v_sections_json,
      'chart_sources', v_chart_sources,
      'hidden_cells', '[]'::jsonb
    );

    insert into ams_private.report_exports (
      organization_id, enrolment_id, branch_id, template_id, format,
      included_sections, omitted_sections, contains_recovery,
      payload_manifest, generated_by, generated_at
    ) values (
      v_org_id, v_enr_id, v_branch_id, v_tpl_id, v_fmt,
      v_inc_sections, v_omit_sections, v_contains_rec,
      v_manifest, caller_id, ts
    ) returning id into v_exp_id;

    return jsonb_build_object(
      'export_id', v_exp_id,
      'format', v_fmt,
      'included_sections', v_inc_sections,
      'omitted_sections', v_omit_sections,
      'contains_recovery', v_contains_rec,
      'payload_manifest', v_manifest
    );

  elsif op = 'download_export' then
    begin
      v_exp_id := (payload->>'export_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select * into exp from ams_private.report_exports where id = v_exp_id;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;

    -- Live scope & permission recheck on every download (P39)
    if not ams_private.assured(exp.organization_id) or not ams_private.can_view_enrolment(exp.enrolment_id) then
      raise exception 'download_scope_revoked' using errcode = 'PT403';
    end if;

    if exp.contains_recovery then
      select eb.branch_id into v_branch_id
        from ams_private.enrolment_branches eb
       where eb.enrolment_id = exp.enrolment_id and eb.is_primary and eb.ends_at is null
       limit 1;
      if not ams_private.can_act(exp.organization_id, 'view_restricted_recovery', coalesce(v_branch_id, exp.branch_id)) then
        raise exception 'recovery_access_revoked' using errcode = 'PT403';
      end if;
    end if;

    if ts > exp.expires_at then
      raise exception 'export_expired' using errcode = 'PT410';
    end if;

    insert into ams_private.report_export_downloads (export_id, actor, outcome, occurred_at)
      values (exp.id, caller_id, 'allowed', ts);

    return jsonb_build_object(
      'export_id', exp.id,
      'format', exp.format,
      'included_sections', exp.included_sections,
      'payload_manifest', exp.payload_manifest
    );
  else
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;
end $$;

revoke all on function public.report_export_command(jsonb) from public, anon;
grant execute on function public.report_export_command(jsonb) to authenticated;
