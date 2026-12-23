-- Sprint 2 (19.2): Suppression-enforced structured export payloads ready for
-- binary PDF & Excel generation.
--   * public.report_export_command('export_report'): scoped athlete report with
--     recovery omission and suppressed peer-cohort comparisons.
--   * public.cycle_report_command('export_release'): frozen v1.0 / v1.1 release
--     export with primary ('Insufficient sample') and complementary ('Withheld')
--     suppression labels.
-- Every export writes an append-only `report_exported` audit event.

-- 1. Audit log is append-only.
create function ams_private.protect_audit_logs() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'audit_log_immutable' using errcode = 'PT409';
end $$;

create trigger lock_audit_logs
  before update or delete on ams_private.audit_logs
  for each row execute function ams_private.protect_audit_logs();

create trigger lock_audit_logs_truncate
  before truncate on ams_private.audit_logs
  for each statement execute function ams_private.protect_audit_logs();

-- 2. Cell serialization helpers
create function ams_private.jsonb_is_null(p_value jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select p_value is null or jsonb_typeof(p_value) = 'null'
$$;

-- Suppressed cells never carry the underlying value, count, or zero.
create function ams_private.export_cell(p_value jsonb, p_status text) returns jsonb
language sql immutable set search_path = '' as $$
  select case
    when p_status = 'insufficient_sample' then to_jsonb('Insufficient sample'::text)
    when p_status = 'withheld' then to_jsonb('Withheld'::text)
    else coalesce(p_value, 'null'::jsonb)
  end
$$;

create function ams_private.export_mime_type(p_format text) returns text
language sql immutable set search_path = '' as $$
  select case p_format
    when 'pdf' then 'application/pdf'
    when 'xlsx' then 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  end
$$;

-- 3. Cycle release export builder (input: get_release response)
create function ams_private.build_cycle_export(p_rel jsonb, p_format text, p_generated_at timestamptz)
returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  rp jsonb := coalesce(p_rel->'release_payload', '{}'::jsonb);
  v_floor integer := coalesce((p_rel->>'minimum_contributors')::integer, (rp->>'minimum_contributors')::integer, 10);
  v_s jsonb := coalesce(rp->'summary', '{}'::jsonb);
  v_c jsonb := coalesce(rp->'city_metrics', '{}'::jsonb);
  v_x jsonb := coalesce(rp->'exceptions', '{}'::jsonb);
  v_unit text := rp->>'unit';
  v_corrected boolean := coalesce((p_rel->>'has_post_release_corrections')::boolean, false);
  v_dist_headers jsonb := '["District","Eligible athletes","Baseline athletes","Baseline median","Paired athletes","Paired baseline median","Retest median","Median improvement","Mean improvement"]'::jsonb;
  v_org_headers jsonb := '["Organization","Status","Eligible athletes","Completed baseline","Paired athletes","Retest gap"]'::jsonb;
  v_dist_rows jsonb;
  v_org_rows jsonb;
  v_summary jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_array(
           d->>'district',
           case
             when ams_private.jsonb_is_null(d->'eligible') then
               to_jsonb(case when d->'baseline'->>'status' = 'withheld' then 'Withheld' else 'Insufficient sample' end)
             else d->'eligible'
           end,
           ams_private.export_cell(d->'baseline'->'count', d->'baseline'->>'status'),
           ams_private.export_cell(d->'baseline'->'median', d->'baseline'->>'status'),
           ams_private.export_cell(d->'paired'->'count', d->'paired'->>'status'),
           ams_private.export_cell(d->'paired'->'median_baseline', d->'paired'->>'status'),
           ams_private.export_cell(d->'paired'->'median_retest', d->'paired'->>'status'),
           ams_private.export_cell(d->'paired'->'median_improvement', d->'paired'->>'status'),
           ams_private.export_cell(d->'paired'->'mean_improvement', d->'paired'->>'status')
         ) order by t.ord), '[]'::jsonb)
    into v_dist_rows
    from jsonb_array_elements(coalesce(rp->'districts', '[]'::jsonb)) with ordinality as t(d, ord);

  select coalesce(jsonb_agg(jsonb_build_array(
           o->>'organization_name',
           case o->>'status'
             when 'published' then 'Published'
             when 'empty' then 'No data'
             when 'insufficient_sample' then 'Insufficient sample'
             when 'withheld' then 'Withheld'
             else o->>'status'
           end,
           ams_private.export_cell(o->'eligible', o->>'status'),
           ams_private.export_cell(o->'completed', o->>'status'),
           ams_private.export_cell(o->'paired', o->>'status'),
           ams_private.export_cell(o->'retest_gap', o->>'status')
         ) order by t.ord), '[]'::jsonb)
    into v_org_rows
    from jsonb_array_elements(coalesce(rp->'organizations', '[]'::jsonb)) with ordinality as t(o, ord);

  v_summary := jsonb_build_array(
    jsonb_build_object('key', 'eligible', 'label', 'Eligible athletes', 'unit', null,
      'value', ams_private.export_cell(v_s->'eligible', case when ams_private.jsonb_is_null(v_s->'eligible') then 'insufficient_sample' end)),
    jsonb_build_object('key', 'completed', 'label', 'Completed baseline', 'unit', null,
      'value', ams_private.export_cell(v_s->'completed', case when ams_private.jsonb_is_null(v_s->'completed') then 'insufficient_sample' end)),
    jsonb_build_object('key', 'paired', 'label', 'Paired athletes', 'unit', null,
      'value', ams_private.export_cell(v_s->'paired', case when ams_private.jsonb_is_null(v_s->'paired') then 'insufficient_sample' end)),
    jsonb_build_object('key', 'retest_gap', 'label', 'Retest gap', 'unit', null,
      'value', ams_private.export_cell(v_s->'retest_gap', case when ams_private.jsonb_is_null(v_s->'retest_gap') then 'insufficient_sample' end)),
    jsonb_build_object('key', 'city_baseline_median', 'label', 'Citywide baseline median', 'unit', v_unit,
      'value', ams_private.export_cell(v_c->'baseline'->'median', v_c->'baseline'->>'status')),
    jsonb_build_object('key', 'city_median_retest', 'label', 'Citywide paired retest median', 'unit', v_unit,
      'value', ams_private.export_cell(v_c->'paired'->'median_retest', v_c->'paired'->>'status')),
    jsonb_build_object('key', 'city_median_improvement', 'label', 'Citywide median improvement', 'unit', v_unit,
      'value', ams_private.export_cell(v_c->'paired'->'median_improvement', v_c->'paired'->>'status')),
    jsonb_build_object('key', 'city_mean_improvement', 'label', 'Citywide mean improvement', 'unit', v_unit,
      'value', ams_private.export_cell(v_c->'paired'->'mean_improvement', v_c->'paired'->>'status')),
    jsonb_build_object('key', 'missing_required_tests', 'label', 'Missing required tests', 'unit', null,
      'value', ams_private.export_cell(v_x->'missing_required_tests', case when ams_private.jsonb_is_null(v_x->'missing_required_tests') then 'insufficient_sample' end)),
    jsonb_build_object('key', 'incompatible_method_results', 'label', 'Excluded incompatible-method results', 'unit', null,
      'value', coalesce(v_x->'incompatible_method_results', 'null'::jsonb)),
    jsonb_build_object('key', 'unfinalized_events', 'label', 'Unfinalized cycle events', 'unit', null,
      'value', coalesce(v_x->'unfinalized_events', 'null'::jsonb))
  );

  return jsonb_build_object(
    'report_kind', 'cycle_release',
    'format', p_format,
    'mime_type', ams_private.export_mime_type(p_format),
    'file_name', 'cycle-report-' || left(coalesce(p_rel->>'cycle_id', 'cycle'), 8) || '-'
                 || coalesce(p_rel->>'version_label', 'v1.0') || '.' || p_format,
    'title', 'Programme Cycle Report: ' || coalesce(rp->>'title', 'Assessment cycle'),
    'subtitle', concat_ws(' · ',
      coalesce(rp->>'protocol_name_en', 'Pinned shared protocol'),
      nullif(concat_ws(' ', rp->>'designated_metric', '(' || v_unit || ')'), ''),
      'Baseline ' || (rp->'baseline_window'->>'starts_on') || ' to ' || (rp->'baseline_window'->>'ends_on'),
      'Retest ' || (rp->'retest_window'->>'starts_on') || ' to ' || (rp->'retest_window'->>'ends_on')
    ),
    'generated_at', p_generated_at,
    'release_id', p_rel->'release_id',
    'release_version', p_rel->'version_label',
    'release_number', p_rel->'release_number',
    'release_status', p_rel->'status',
    'supersedes_release_id', p_rel->'supersedes_release_id',
    'replacement_reason', p_rel->'replacement_reason',
    'approved_at', p_rel->'approved_at',
    'approval_note', p_rel->'approval_note',
    'has_post_release_corrections', v_corrected,
    'correction_notice', case when v_corrected then
      'Source scores changed after this release was approved. Issue a superseding replacement release to publish corrected figures.'
    end,
    'programme_id', p_rel->'programme_id',
    'cycle_id', p_rel->'cycle_id',
    'protocol_version_id', p_rel->'protocol_version_id',
    'methodology_note', format(
      'Aggregates use only finalized, report-eligible results recorded under the cycle''s pinned approved shared protocol version (%s method). '
      || 'Local protocol copies, incompatible measurement methods, unfinalized events and unverified historical imports are excluded. '
      || 'Paired change is attributed to the athlete''s baseline district and counted once citywide. '
      || 'Cells with fewer than %s contributors show "Insufficient sample"; cells that could reveal a suppressed cell by subtraction show "Withheld".',
      coalesce(rp->>'measurement_method', 'pinned'), v_floor
    ),
    'minimum_contributors', v_floor,
    'suppression_labels', jsonb_build_object('primary', 'Insufficient sample', 'complementary', 'Withheld'),
    'headers', v_dist_headers,
    'rows', v_dist_rows,
    'tables', jsonb_build_array(
      jsonb_build_object('key', 'districts', 'title', 'District coverage and paired change',
                         'headers', v_dist_headers, 'rows', v_dist_rows),
      jsonb_build_object('key', 'organizations', 'title', 'Organization coverage',
                         'headers', v_org_headers, 'rows', v_org_rows)
    ),
    'summary_metrics', v_summary,
    'omitted_sections', '["individual_athlete_records"]'::jsonb
  );
end $$;

-- 4. public.cycle_report_command: add export_release
alter function public.cycle_report_command(jsonb) set schema ams_private;
revoke all on function ams_private.cycle_report_command(jsonb) from public, anon, authenticated, service_role;

create function public.cycle_report_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  v_fmt text;
  v_rel_id uuid;
  v_list jsonb;
  v_rel jsonb;
  v_export jsonb;
  ts timestamptz := clock_timestamp();
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'export_release' then
    v_fmt := lower(btrim(coalesce(payload->>'format', '')));
    if v_fmt not in ('pdf', 'xlsx') then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    begin
      v_rel_id := nullif(btrim(coalesce(payload->>'release_id', '')), '')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;

    if v_rel_id is null then
      if nullif(btrim(coalesce(payload->>'cycle_id', '')), '') is null then
        raise exception 'validation_failed' using errcode = 'PT422';
      end if;
      -- Scope, programme and aggregate-only checks are enforced by list_releases.
      v_list := ams_private.cycle_report_command((payload - 'format') || '{"operation":"list_releases"}'::jsonb);
      select (r->>'release_id')::uuid into v_rel_id
        from jsonb_array_elements(coalesce(v_list->'releases', '[]'::jsonb)) r
       where r->>'status' = 'released'
       order by (r->>'release_number')::integer desc
       limit 1;
      if v_rel_id is null then
        raise exception 'release_not_found' using errcode = 'PT404';
      end if;
    end if;

    -- Scope, programme and aggregate-only checks are enforced by get_release.
    v_rel := ams_private.cycle_report_command(
      (payload - 'format' - 'cycle_id' - 'protocol_version_id')
      || jsonb_build_object('operation', 'get_release', 'release_id', v_rel_id)
    );
    v_export := ams_private.build_cycle_export(v_rel, v_fmt, ts);

    perform ams_private.log_audit_event(
      'report_exported', 'reporting', caller_id, null,
      'cycle_report_release', v_rel_id::text,
      'Exported aggregate cycle report ' || coalesce(v_rel->>'version_label', '') || ' as ' || upper(v_fmt),
      jsonb_build_object(
        'format', v_fmt,
        'template', 'cycle_release',
        'cycle_id', v_rel->'cycle_id',
        'programme_id', v_rel->'programme_id',
        'release_id', v_rel_id,
        'release_version', v_rel->'version_label',
        'minimum_contributors', v_rel->'minimum_contributors',
        'actor_id', caller_id
      )
    );
    return v_export;
  end if;

  return ams_private.cycle_report_command(payload);
end $$;

-- 5. public.report_export_command: add export_report (preserving 005500 reads & guards)
create or replace function public.report_export_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  org uuid;
  v_can_restricted boolean := false;
  v_fmt text;
  v_floor integer;
  v_gen jsonb;
  v_sec jsonb;
  v_ath uuid;
  v_tables jsonb := '[]'::jsonb;
  v_rows jsonb;
  v_summary jsonb := '[]'::jsonb;
  v_tpl_name text;
  v_org_name text;
  v_branch_name text;
  v_athlete_name text;
  v_struct jsonb;
  exp ams_private.report_exports;
  ts timestamptz := clock_timestamp();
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

  elsif op = 'export_report' then
    v_fmt := lower(btrim(coalesce(payload->>'format', 'pdf')));
    if v_fmt not in ('pdf', 'xlsx') then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    begin
      v_floor := coalesce(nullif(btrim(coalesce(payload->>'minimum_contributors', '')), '')::integer, 10);
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if v_floor not in (10, 12, 15) then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    -- Scope, template format, and recovery-permission omission enforced by generate_export.
    v_gen := ams_private.report_export_command(
      (payload - 'minimum_contributors') || jsonb_build_object('operation', 'generate_export', 'format', v_fmt)
    );
    select * into exp from ams_private.report_exports where id = (v_gen->>'export_id')::uuid;
    select e.athlete_id into v_ath from ams_private.enrolments e where e.id = exp.enrolment_id;
    select o.name into v_org_name from ams_private.organizations o where o.id = exp.organization_id;
    select b.name into v_branch_name from ams_private.branches b where b.id = exp.branch_id;
    select t.name into v_tpl_name from ams_private.report_templates t where t.id = exp.template_id;
    v_sec := coalesce(exp.payload_manifest->'sections', '{}'::jsonb);

    if 'profile' = any(exp.included_sections) then
      v_athlete_name := concat_ws(' ', v_sec->'profile'->>'given_name', v_sec->'profile'->>'father_name');
      v_summary := v_summary || jsonb_build_array(
        jsonb_build_object('key', 'ams_number', 'label', 'AMS number', 'value', v_sec->'profile'->'ams_number', 'unit', null),
        jsonb_build_object('key', 'athlete_name', 'label', 'Athlete', 'value', to_jsonb(v_athlete_name), 'unit', null),
        jsonb_build_object('key', 'date_of_birth', 'label', 'Date of birth', 'value', v_sec->'profile'->'date_of_birth', 'unit', null)
      );
    end if;

    if 'assessments' = any(exp.included_sections) then
      select coalesce(jsonb_agg(jsonb_build_array(
               a->>'assessment_date', a->>'protocol_code', a->>'metric_code',
               a->>'method', a->'measured_value', a->>'unit'
             ) order by t.ord), '[]'::jsonb)
        into v_rows
        from jsonb_array_elements(coalesce(v_sec->'assessments', '[]'::jsonb)) with ordinality as t(a, ord);
      v_tables := v_tables || jsonb_build_array(jsonb_build_object(
        'key', 'assessments', 'title', 'Assessment results',
        'headers', '["Date","Protocol","Metric","Method","Value","Unit"]'::jsonb,
        'rows', v_rows
      ));
      v_summary := v_summary || jsonb_build_array(
        jsonb_build_object('key', 'assessments_recorded', 'label', 'Verified results', 'unit', null,
          'value', jsonb_array_length(coalesce(v_sec->'assessments', '[]'::jsonb))),
        jsonb_build_object('key', 'latest_assessment_date', 'label', 'Latest assessment', 'unit', null,
          'value', (select to_jsonb(max(a->>'assessment_date'))
                      from jsonb_array_elements(coalesce(v_sec->'assessments', '[]'::jsonb)) a))
      );
    end if;

    if 'benchmarks' = any(exp.included_sections) then
      -- Peer cohort: same organization, protocol, metric and method (latest verified value per athlete).
      -- n < floor -> 'Insufficient sample'; n = floor (peers excluding the subject < floor) -> 'Withheld'.
      with latest as (
        select distinct on (r.athlete_id, r.protocol_code, r.metric_code, r.method)
               r.athlete_id, r.protocol_code, r.metric_code, r.method, r.unit, r.measured_value
          from ams_private.performance_results r
         where r.organization_id = exp.organization_id and r.verified and not r.is_reversed
         order by r.athlete_id, r.protocol_code, r.metric_code, r.method, r.assessment_date desc, r.id desc
      ), mine as (
        select * from latest where athlete_id = v_ath
      ), cohort as (
        select l.protocol_code, l.metric_code, l.method, count(*)::integer as n,
               round((percentile_cont(0.5) within group (order by l.measured_value))::numeric, 4) as med
          from latest l
          join mine m on m.protocol_code = l.protocol_code and m.metric_code = l.metric_code and m.method = l.method
         group by l.protocol_code, l.metric_code, l.method
      )
      select coalesce(jsonb_agg(jsonb_build_array(
               m.protocol_code, m.metric_code, m.method, m.unit, m.measured_value,
               case when c.n < v_floor then to_jsonb('Insufficient sample'::text)
                    when c.n - 1 < v_floor then to_jsonb('Withheld'::text)
                    else to_jsonb(c.n) end,
               case when c.n < v_floor then to_jsonb('Insufficient sample'::text)
                    when c.n - 1 < v_floor then to_jsonb('Withheld'::text)
                    else to_jsonb(c.med) end
             ) order by m.protocol_code, m.metric_code, m.method), '[]'::jsonb)
        into v_rows
        from mine m
        join cohort c on c.protocol_code = m.protocol_code and c.metric_code = m.metric_code and c.method = m.method;
      v_tables := v_tables || jsonb_build_array(jsonb_build_object(
        'key', 'benchmarks', 'title', 'Peer comparison',
        'headers', '["Protocol","Metric","Method","Unit","Athlete latest","Peer cohort size","Peer median"]'::jsonb,
        'rows', v_rows
      ));
    end if;

    if 'development_plan' = any(exp.included_sections) then
      v_tables := v_tables || jsonb_build_array(jsonb_build_object(
        'key', 'development_plan', 'title', 'Development plan',
        'headers', '["Field","Value"]'::jsonb,
        'rows', jsonb_build_array(
          jsonb_build_array('Strengths', v_sec->'development_plan'->>'strengths'),
          jsonb_build_array('Improvement areas', v_sec->'development_plan'->>'improvement_areas'),
          jsonb_build_array('Recommendations', v_sec->'development_plan'->>'recommendations')
        )
      ));
    end if;

    -- Present only when generate_export confirmed recovery access; otherwise listed in omitted_sections.
    if 'recovery_summary' = any(exp.included_sections) then
      select coalesce(jsonb_agg(jsonb_build_array(
               e->>'episode_label', e->>'body_area', e->>'onset_date', e->>'status', e->>'restricted_details'
             ) order by t.ord), '[]'::jsonb)
        into v_rows
        from jsonb_array_elements(coalesce(v_sec->'recovery_summary', '[]'::jsonb)) with ordinality as t(e, ord);
      v_tables := v_tables || jsonb_build_array(jsonb_build_object(
        'key', 'recovery_summary', 'title', 'Recovery summary',
        'headers', '["Episode","Body area","Onset date","Status","Restricted details"]'::jsonb,
        'rows', v_rows
      ));
    end if;

    v_struct := jsonb_build_object(
      'report_kind', 'athlete_report',
      'export_id', exp.id,
      'format', exp.format,
      'mime_type', ams_private.export_mime_type(exp.format),
      'file_name', 'athlete-report-' || coalesce(v_sec->'profile'->>'ams_number', left(exp.enrolment_id::text, 8))
                   || '.' || exp.format,
      'title', coalesce(v_tpl_name, 'Athlete Performance Report'),
      'subtitle', concat_ws(' · ', nullif(v_athlete_name, ''), v_org_name, v_branch_name),
      'generated_at', exp.generated_at,
      'expires_at', exp.expires_at,
      'release_version', null,
      'template_id', exp.template_id,
      'template_name', v_tpl_name,
      'methodology_note', format(
        'Includes only verified, non-reversed results within your current access scope. '
        || 'Peer comparisons use athletes in the same organization measured with the same protocol, metric and method; '
        || 'cohorts with fewer than %s contributors show "Insufficient sample" and cohorts where excluding this athlete would fall below %s show "Withheld". '
        || 'Restricted recovery information is omitted unless you hold recovery access.',
        v_floor, v_floor
      ),
      'minimum_contributors', v_floor,
      'suppression_labels', jsonb_build_object('primary', 'Insufficient sample', 'complementary', 'Withheld'),
      'headers', coalesce(v_tables->0->'headers', '[]'::jsonb),
      'rows', coalesce(v_tables->0->'rows', '[]'::jsonb),
      'tables', v_tables,
      'summary_metrics', v_summary,
      'included_sections', to_jsonb(exp.included_sections),
      'omitted_sections', to_jsonb(exp.omitted_sections),
      'contains_recovery', exp.contains_recovery
    );

    update ams_private.report_exports
       set payload_manifest = payload_manifest || jsonb_build_object('structured', v_struct)
     where id = exp.id;

    perform ams_private.log_audit_event(
      'report_exported', 'reporting', caller_id, exp.organization_id,
      'report_export', exp.id::text,
      'Exported athlete report as ' || upper(exp.format),
      jsonb_build_object(
        'format', exp.format,
        'template', coalesce(v_tpl_name, 'custom'),
        'template_id', exp.template_id,
        'enrolment_id', exp.enrolment_id,
        'included_sections', to_jsonb(exp.included_sections),
        'omitted_sections', to_jsonb(exp.omitted_sections),
        'contains_recovery', exp.contains_recovery,
        'minimum_contributors', v_floor,
        'actor_id', caller_id
      )
    );
    return v_struct;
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

revoke all on function
  ams_private.protect_audit_logs(),
  ams_private.jsonb_is_null(jsonb),
  ams_private.export_cell(jsonb, text),
  ams_private.export_mime_type(text),
  ams_private.build_cycle_export(jsonb, text, timestamptz)
  from public, anon, authenticated, service_role;
revoke all on function public.cycle_report_command(jsonb), public.report_export_command(jsonb)
  from public, anon, service_role;
grant execute on function public.cycle_report_command(jsonb), public.report_export_command(jsonb)
  to authenticated;
