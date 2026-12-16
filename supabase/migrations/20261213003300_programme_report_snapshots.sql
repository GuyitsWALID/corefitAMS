-- Stage 8.1: Programme reporting cycles, frozen baseline district attribution,
-- frozen eligibility inputs & selected result revisions, and deduplicated city
-- pair aggregation computed from individual pairs (P06, P20, P21, P22, P84).

alter table ams_private.branches
  add column if not exists district text;

create table ams_private.programme_cycles (
  id uuid primary key default gen_random_uuid(),
  programme_id uuid not null,
  cycle_label text not null check (btrim(cycle_label) <> ''),
  baseline_window_id uuid not null references ams_private.programme_windows(id),
  followup_window_id uuid not null references ams_private.programme_windows(id),
  protocol_code text not null check (btrim(protocol_code) <> ''),
  metric_code text not null check (btrim(metric_code) <> ''),
  method text not null check (btrim(method) <> ''),
  higher_is_better boolean not null default false,
  status text not null default 'open' check (status in ('open','closed')),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default clock_timestamp(),
  check (baseline_window_id <> followup_window_id)
);

create table ams_private.programme_report_snapshots (
  id uuid primary key default gen_random_uuid(),
  programme_id uuid not null,
  cycle_id uuid not null references ams_private.programme_cycles(id),
  version_number integer not null default 1 check (version_number >= 1),
  status text not null default 'draft' check (status in ('draft','released','superseded')),
  supersedes_snapshot_id uuid references ams_private.programme_report_snapshots(id),
  frozen_at timestamptz not null default clock_timestamp(),
  frozen_by uuid not null references auth.users(id),
  input_summary jsonb not null,
  city_metrics jsonb not null,
  district_metrics jsonb not null,
  unique (cycle_id, version_number)
);

create table ams_private.programme_report_pairs (
  snapshot_id uuid not null references ams_private.programme_report_snapshots(id),
  athlete_id uuid not null references ams_private.athletes(id),
  baseline_organization_id uuid not null references ams_private.organizations(id),
  baseline_branch_id uuid not null references ams_private.branches(id),
  baseline_district text not null check (btrim(baseline_district) <> ''),
  baseline_result_id uuid not null references ams_private.performance_results(id),
  followup_result_id uuid not null references ams_private.performance_results(id),
  baseline_value numeric not null,
  followup_value numeric not null,
  delta_value numeric not null,
  improvement_value numeric not null,
  primary key (snapshot_id, athlete_id)
);

alter table ams_private.programme_cycles enable row level security;
alter table ams_private.programme_report_snapshots enable row level security;
alter table ams_private.programme_report_pairs enable row level security;
revoke all on ams_private.programme_cycles, ams_private.programme_report_snapshots, ams_private.programme_report_pairs
  from public, anon, authenticated, service_role;

create function ams_private.protect_frozen_report_pairs() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'report_snapshot_immutable' using errcode = 'PT409';
end $$;

create trigger lock_frozen_report_pairs
  before update or delete on ams_private.programme_report_pairs
  for each row execute function ams_private.protect_frozen_report_pairs();
revoke all on function ams_private.protect_frozen_report_pairs()
  from public, anon, authenticated, service_role;

create function public.programme_snapshot_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  v_prog_id uuid;
  v_cycle_id uuid;
  v_base_win_id uuid;
  v_foll_win_id uuid;
  v_snap_id uuid;
  v_prev_ver integer;
  v_supersedes uuid;
  v_pair_count integer;
  v_city_metrics jsonb;
  v_district_metrics jsonb;
  v_input_summary jsonb;
  cyc ams_private.programme_cycles;
  bw ams_private.programme_windows;
  fw ams_private.programme_windows;
  snap ams_private.programme_report_snapshots;
  ts timestamptz := clock_timestamp();
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if not (ams_private.is_programme_lead_aal2() or ams_private.is_sysadmin_aal2()) then
    raise exception 'forbidden' using errcode = 'PT403';
  end if;

  if op = 'create_cycle' then
    begin
      v_prog_id := (payload->>'programme_id')::uuid;
      v_base_win_id := (payload->>'baseline_window_id')::uuid;
      v_foll_win_id := (payload->>'followup_window_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select * into bw from ams_private.programme_windows where id = v_base_win_id and programme_id = v_prog_id;
    select * into fw from ams_private.programme_windows where id = v_foll_win_id and programme_id = v_prog_id;
    if bw.id is null or fw.id is null then
      raise exception 'not_found' using errcode = 'PT404';
    end if;

    insert into ams_private.programme_cycles (
      programme_id, cycle_label, baseline_window_id, followup_window_id,
      protocol_code, metric_code, method, higher_is_better, created_by
    ) values (
      v_prog_id,
      btrim(coalesce(payload->>'cycle_label', '')),
      v_base_win_id, v_foll_win_id,
      btrim(coalesce(payload->>'protocol_code', '')),
      btrim(coalesce(payload->>'metric_code', '')),
      btrim(coalesce(payload->>'method', '')),
      coalesce((payload->>'higher_is_better')::boolean, false),
      caller_id
    ) returning id into v_cycle_id;

    return jsonb_build_object('cycle_id', v_cycle_id, 'status', 'open');

  elsif op = 'freeze_snapshot' then
    begin
      v_cycle_id := (payload->>'cycle_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select * into cyc from ams_private.programme_cycles where id = v_cycle_id for update;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    select * into bw from ams_private.programme_windows where id = cyc.baseline_window_id;
    select * into fw from ams_private.programme_windows where id = cyc.followup_window_id;

    select coalesce(max(version_number), 0) into v_prev_ver
      from ams_private.programme_report_snapshots where cycle_id = cyc.id;
    select id into v_supersedes
      from ams_private.programme_report_snapshots
      where cycle_id = cyc.id and status = 'released'
      order by version_number desc limit 1;

    insert into ams_private.programme_report_snapshots (
      programme_id, cycle_id, version_number, status, supersedes_snapshot_id,
      frozen_at, frozen_by, input_summary, city_metrics, district_metrics
    ) values (
      cyc.programme_id, cyc.id, v_prev_ver + 1, 'draft', v_supersedes,
      ts, caller_id, '{}'::jsonb, '{}'::jsonb, '[]'::jsonb
    ) returning id into v_snap_id;

    -- Freeze deduplicated individual athlete pairs (1 pair per athlete_id citywide).
    -- Baseline district is frozen from the athlete's primary branch active at baseline assessment_date (P21).
    with eligible_base as (
      select distinct on (r.athlete_id)
             r.athlete_id,
             r.organization_id as base_org_id,
             r.enrolment_id as base_enr_id,
             r.id as base_res_id,
             r.measured_value as base_val,
             r.assessment_date as base_date,
             coalesce(
               (select eb.branch_id
                  from ams_private.enrolment_branches eb
                 where eb.enrolment_id = r.enrolment_id
                   and eb.is_primary
                   and eb.starts_at::date <= r.assessment_date
                   and (eb.ends_at is null or eb.ends_at::date > r.assessment_date)
                 order by eb.starts_at desc limit 1),
               (select eb.branch_id
                  from ams_private.enrolment_branches eb
                 where eb.enrolment_id = r.enrolment_id
                   and eb.is_primary
                 order by eb.starts_at asc limit 1)
             ) as base_branch_id
        from ams_private.performance_results r
        join ams_private.programme_participants pp
          on pp.programme_id = cyc.programme_id and pp.organization_id = r.organization_id and pp.active
       where r.protocol_code = cyc.protocol_code
         and r.metric_code = cyc.metric_code
         and r.method = cyc.method
         and r.verified
         and not r.is_reversed
         and r.report_eligible
         and r.assessment_date between bw.starts_on and bw.ends_on
         and ams_private.has_active_consent(r.organization_id, r.athlete_id, 'assessment')
       order by r.athlete_id, r.assessment_date desc, r.created_at desc, r.id desc
    ),
    eligible_foll as (
      select distinct on (r.athlete_id)
             r.athlete_id,
             r.id as foll_res_id,
             r.measured_value as foll_val
        from ams_private.performance_results r
        join ams_private.programme_participants pp
          on pp.programme_id = cyc.programme_id and pp.organization_id = r.organization_id and pp.active
       where r.protocol_code = cyc.protocol_code
         and r.metric_code = cyc.metric_code
         and r.method = cyc.method
         and r.verified
         and not r.is_reversed
         and r.report_eligible
         and r.assessment_date between fw.starts_on and fw.ends_on
         and ams_private.has_active_consent(r.organization_id, r.athlete_id, 'assessment')
       order by r.athlete_id, r.assessment_date desc, r.created_at desc, r.id desc
    )
    insert into ams_private.programme_report_pairs (
      snapshot_id, athlete_id, baseline_organization_id, baseline_branch_id,
      baseline_district, baseline_result_id, followup_result_id,
      baseline_value, followup_value, delta_value, improvement_value
    )
    select v_snap_id,
           b.athlete_id,
           b.base_org_id,
           b.base_branch_id,
           coalesce(nullif(btrim(br.district), ''), br.name),
           b.base_res_id,
           f.foll_res_id,
           b.base_val,
           f.foll_val,
           round(f.foll_val - b.base_val, 4),
           round(case when cyc.higher_is_better then f.foll_val - b.base_val else b.base_val - f.foll_val end, 4)
      from eligible_base b
      join eligible_foll f on f.athlete_id = b.athlete_id
      join ams_private.branches br on br.id = b.base_branch_id
     where b.base_branch_id is not null;

    get diagnostics v_pair_count = row_count;

    -- Compute citywide metrics directly from deduplicated individual pairs (P22)
    select jsonb_build_object(
      'paired_athletes', count(*),
      'median_baseline', round((percentile_cont(0.5) within group (order by baseline_value))::numeric, 4),
      'median_followup', round((percentile_cont(0.5) within group (order by followup_value))::numeric, 4),
      'median_improvement', round((percentile_cont(0.5) within group (order by improvement_value))::numeric, 4),
      'mean_improvement', round(avg(improvement_value)::numeric, 4)
    ) into v_city_metrics
      from ams_private.programme_report_pairs
      where snapshot_id = v_snap_id;

    -- Compute district metrics grouped by frozen baseline_district (P21)
    select coalesce(jsonb_agg(jsonb_build_object(
      'district', d.baseline_district,
      'paired_athletes', d.cnt,
      'median_baseline', d.med_base,
      'median_followup', d.med_foll,
      'median_improvement', d.med_imp,
      'mean_improvement', d.mean_imp
    ) order by d.baseline_district), '[]'::jsonb) into v_district_metrics
      from (
        select baseline_district,
               count(*) as cnt,
               round((percentile_cont(0.5) within group (order by baseline_value))::numeric, 4) as med_base,
               round((percentile_cont(0.5) within group (order by followup_value))::numeric, 4) as med_foll,
               round((percentile_cont(0.5) within group (order by improvement_value))::numeric, 4) as med_imp,
               round(avg(improvement_value)::numeric, 4) as mean_imp
          from ams_private.programme_report_pairs
         where snapshot_id = v_snap_id
         group by baseline_district
      ) d;

    v_input_summary := jsonb_build_object(
      'cycle_label', cyc.cycle_label,
      'baseline_window_id', cyc.baseline_window_id,
      'followup_window_id', cyc.followup_window_id,
      'protocol_code', cyc.protocol_code,
      'metric_code', cyc.metric_code,
      'method', cyc.method,
      'paired_athletes', v_pair_count,
      'frozen_at', ts
    );

    update ams_private.programme_report_snapshots
      set input_summary = v_input_summary,
          city_metrics = v_city_metrics,
          district_metrics = v_district_metrics
      where id = v_snap_id;

    return jsonb_build_object(
      'snapshot_id', v_snap_id,
      'version_number', v_prev_ver + 1,
      'status', 'draft',
      'paired_athletes', v_pair_count,
      'city_metrics', v_city_metrics,
      'district_metrics', v_district_metrics
    );

  elsif op = 'get_snapshot' then
    begin
      v_snap_id := (payload->>'snapshot_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select * into snap from ams_private.programme_report_snapshots where id = v_snap_id;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;

    return jsonb_build_object(
      'snapshot_id', snap.id,
      'cycle_id', snap.cycle_id,
      'version_number', snap.version_number,
      'status', snap.status,
      'supersedes_snapshot_id', snap.supersedes_snapshot_id,
      'frozen_at', snap.frozen_at,
      'input_summary', snap.input_summary,
      'city_metrics', snap.city_metrics,
      'district_metrics', snap.district_metrics
    );
  else
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;
end $$;

revoke all on function public.programme_snapshot_command(jsonb) from public, anon;
grant execute on function public.programme_snapshot_command(jsonb) to authenticated;
