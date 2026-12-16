-- Stage 8.3: Government reporting privacy — 10-athlete floor per statistic,
-- complementary suppression for reconstructable totals, and overlapping-filter
-- differencing protection across releases (P72).

create table ams_private.gov_report_query_log (
  id bigint generated always as identity primary key,
  programme_id uuid not null,
  snapshot_id uuid not null references ams_private.programme_report_snapshots(id),
  filter_signature text not null,
  athlete_ids uuid[] not null,
  athlete_count integer not null check (athlete_count >= 10),
  issued_by uuid not null references auth.users(id),
  issued_at timestamptz not null default clock_timestamp()
);

create index gov_query_log_prog_idx on ams_private.gov_report_query_log (programme_id, issued_at desc);

alter table ams_private.gov_report_query_log enable row level security;
revoke all on ams_private.gov_report_query_log from public, anon, authenticated, service_role;

create function public.government_privacy_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  v_snap_id uuid;
  v_district text;
  v_min_age integer;
  v_max_age integer;
  v_floor integer := 10;
  snap ams_private.programme_report_snapshots;
  cyc ams_private.programme_cycles;
  bw ams_private.programme_windows;
  v_city_base_cnt integer;
  v_city_pair_cnt integer;
  v_city_base_med numeric;
  v_city_imp_med numeric;
  v_city_json jsonb;
  v_districts_json jsonb := '[]'::jsonb;
  v_comp_count integer := 0;
  v_supp_count integer := 0;
  v_slice_ids uuid[];
  v_slice_cnt integer;
  v_slice_med numeric;
  v_slice_mean numeric;
  v_sig text;
  v_overlap_hit boolean := false;
  rec record;
  ts timestamptz := clock_timestamp();
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if not (ams_private.is_programme_lead_aal2() or ams_private.is_sysadmin_aal2()) then
    raise exception 'forbidden' using errcode = 'PT403';
  end if;

  if op = 'evaluate_snapshot_release' then
    begin
      v_snap_id := (payload->>'snapshot_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select * into snap from ams_private.programme_report_snapshots where id = v_snap_id;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    select * into cyc from ams_private.programme_cycles where id = snap.cycle_id;
    select * into bw from ams_private.programme_windows where id = cyc.baseline_window_id;

    -- Build per-district baseline contributor counts (independent of paired counts) and paired counts.
    create temp table if not exists _gov_dist_eval (
      district text primary key,
      baseline_count integer not null,
      baseline_median numeric,
      baseline_suppressed boolean not null default false,
      baseline_reason text,
      paired_count integer not null,
      paired_median_imp numeric,
      paired_suppressed boolean not null default false,
      paired_reason text
    ) on commit drop;
    truncate _gov_dist_eval;

    with base_elig as (
      select distinct on (r.athlete_id)
             r.athlete_id,
             r.measured_value,
             coalesce(nullif(btrim(br.district), ''), br.name) as district
        from ams_private.performance_results r
        join ams_private.programme_participants pp
          on pp.programme_id = cyc.programme_id and pp.organization_id = r.organization_id and pp.active
        join ams_private.enrolment_branches eb
          on eb.enrolment_id = r.enrolment_id and eb.is_primary
         and eb.starts_at::date <= r.assessment_date
         and (eb.ends_at is null or eb.ends_at::date > r.assessment_date)
        join ams_private.branches br on br.id = eb.branch_id
       where r.protocol_code = cyc.protocol_code
         and r.metric_code = cyc.metric_code
         and r.method = cyc.method
         and r.verified and not r.is_reversed and r.report_eligible
         and r.assessment_date between bw.starts_on and bw.ends_on
         and ams_private.has_active_consent(r.organization_id, r.athlete_id, 'assessment')
       order by r.athlete_id, r.assessment_date desc, r.created_at desc, r.id desc
    ),
    base_by_dist as (
      select district,
             count(*)::int as cnt,
             round((percentile_cont(0.5) within group (order by measured_value))::numeric, 4) as med
        from base_elig
       group by district
    ),
    pair_by_dist as (
      select baseline_district as district,
             count(*)::int as cnt,
             round((percentile_cont(0.5) within group (order by improvement_value))::numeric, 4) as med_imp
        from ams_private.programme_report_pairs
       where snapshot_id = snap.id
       group by baseline_district
    )
    insert into _gov_dist_eval (
      district, baseline_count, baseline_median, baseline_suppressed, baseline_reason,
      paired_count, paired_median_imp, paired_suppressed, paired_reason
    )
    select coalesce(b.district, p.district),
           coalesce(b.cnt, 0),
           b.med,
           coalesce(b.cnt, 0) < v_floor,
           case when coalesce(b.cnt, 0) < v_floor then 'below_threshold' else null end,
           coalesce(p.cnt, 0),
           p.med_imp,
           coalesce(p.cnt, 0) < v_floor,
           case when coalesce(p.cnt, 0) < v_floor then 'below_threshold' else null end
      from base_by_dist b
      full outer join pair_by_dist p on p.district = b.district;

    -- Complementary suppression for paired statistic: if any district is primary-suppressed (with count > 0)
    -- and either only 1 district is suppressed OR total suppressed pairs < 10, suppress the smallest
    -- remaining unsuppressed district to prevent total-minus-published reconstruction (P72).
    while exists (
      select 1 from _gov_dist_eval where paired_suppressed and paired_count > 0
    ) and (
      (select count(*) from _gov_dist_eval where paired_suppressed) = 1
      or (select coalesce(sum(paired_count), 0) from _gov_dist_eval where paired_suppressed) < v_floor
    ) and exists (
      select 1 from _gov_dist_eval where not paired_suppressed
    ) loop
      update _gov_dist_eval
         set paired_suppressed = true,
             paired_reason = 'complementary_suppression'
       where district = (
         select district from _gov_dist_eval
          where not paired_suppressed
          order by paired_count asc, district asc
          limit 1
       );
      v_comp_count := v_comp_count + 1;
    end loop;

    -- Same complementary suppression for baseline statistic
    while exists (
      select 1 from _gov_dist_eval where baseline_suppressed and baseline_count > 0
    ) and (
      (select count(*) from _gov_dist_eval where baseline_suppressed) = 1
      or (select coalesce(sum(baseline_count), 0) from _gov_dist_eval where baseline_suppressed) < v_floor
    ) and exists (
      select 1 from _gov_dist_eval where not baseline_suppressed
    ) loop
      update _gov_dist_eval
         set baseline_suppressed = true,
             baseline_reason = 'complementary_suppression'
       where district = (
         select district from _gov_dist_eval
          where not baseline_suppressed
          order by baseline_count asc, district asc
          limit 1
       );
      v_comp_count := v_comp_count + 1;
    end loop;

    select coalesce(sum(baseline_count), 0), coalesce(sum(paired_count), 0)
      into v_city_base_cnt, v_city_pair_cnt
      from _gov_dist_eval;

    select (snap.city_metrics->>'median_baseline')::numeric,
           (snap.city_metrics->>'median_improvement')::numeric
      into v_city_base_med, v_city_imp_med;

    v_city_json := jsonb_build_object(
      'baseline', case
        when v_city_base_cnt < v_floor then jsonb_build_object('suppressed', true, 'reason', 'below_threshold', 'count', null, 'median', null)
        else jsonb_build_object('suppressed', false, 'count', v_city_base_cnt, 'median', v_city_base_med)
      end,
      'paired', case
        when v_city_pair_cnt < v_floor then jsonb_build_object('suppressed', true, 'reason', 'below_threshold', 'count', null, 'median_improvement', null)
        else jsonb_build_object('suppressed', false, 'count', v_city_pair_cnt, 'median_improvement', v_city_imp_med)
      end
    );

    select coalesce(jsonb_agg(jsonb_build_object(
      'district', district,
      'baseline', case
        when baseline_suppressed then jsonb_build_object('suppressed', true, 'reason', baseline_reason, 'count', null, 'median', null)
        else jsonb_build_object('suppressed', false, 'count', baseline_count, 'median', baseline_median)
      end,
      'paired', case
        when paired_suppressed then jsonb_build_object('suppressed', true, 'reason', paired_reason, 'count', null, 'median_improvement', null)
        else jsonb_build_object('suppressed', false, 'count', paired_count, 'median_improvement', paired_median_imp)
      end
    ) order by district), '[]'::jsonb) into v_districts_json
      from _gov_dist_eval;

    select count(*) into v_supp_count from _gov_dist_eval where paired_suppressed;

    return jsonb_build_object(
      'snapshot_id', snap.id,
      'minimum_threshold', v_floor,
      'city', v_city_json,
      'districts', v_districts_json,
      'suppressed_paired_districts', v_supp_count,
      'complementary_suppressions', v_comp_count
    );

  elsif op = 'query_filtered_slice' then
    -- Overlapping filter differencing check across releases (P72)
    begin
      v_snap_id := (payload->>'snapshot_id')::uuid;
      v_min_age := nullif(btrim(coalesce(payload->>'min_age_years', '')), '')::integer;
      v_max_age := nullif(btrim(coalesce(payload->>'max_age_years', '')), '')::integer;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_district := nullif(btrim(coalesce(payload->>'district', '')), '');

    select * into snap from ams_private.programme_report_snapshots where id = v_snap_id;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;

    with matched as (
      select p.athlete_id, p.improvement_value
        from ams_private.programme_report_pairs p
        join ams_private.athletes a on a.id = p.athlete_id
        join ams_private.performance_results br on br.id = p.baseline_result_id
       where p.snapshot_id = snap.id
         and (v_district is null or p.baseline_district = v_district)
         and (v_min_age is null or extract(year from age(br.assessment_date, a.date_of_birth))::int >= v_min_age)
         and (v_max_age is null or extract(year from age(br.assessment_date, a.date_of_birth))::int <= v_max_age)
    )
    select coalesce(array_agg(athlete_id order by athlete_id), '{}'),
           count(*)::int,
           round((percentile_cont(0.5) within group (order by improvement_value))::numeric, 4),
           round(avg(improvement_value)::numeric, 4)
      into v_slice_ids, v_slice_cnt, v_slice_med, v_slice_mean
      from matched;

    if v_slice_cnt < v_floor then
      return jsonb_build_object(
        'suppressed', true,
        'reason', 'below_threshold',
        'count', null,
        'stats', null
      );
    end if;

    v_sig := coalesce(v_district, '*') || ':' || coalesce(v_min_age::text, '*') || '-' || coalesce(v_max_age::text, '*');

    -- Check against prior released/logged slices in this programme: if symmetric set difference
    -- between current slice and a prior slice is non-zero and < 10, suppress to block differencing!
    for rec in
      select athlete_ids from ams_private.gov_report_query_log
       where programme_id = snap.programme_id
    loop
      if (
        select count(*) from (
          (select unnest(v_slice_ids) except select unnest(rec.athlete_ids))
          union
          (select unnest(rec.athlete_ids) except select unnest(v_slice_ids))
        ) diff_set
      ) between 1 and (v_floor - 1) then
        v_overlap_hit := true;
        exit;
      end if;
    end loop;

    if v_overlap_hit then
      return jsonb_build_object(
        'suppressed', true,
        'reason', 'overlapping_filter_differencing',
        'count', null,
        'stats', null
      );
    end if;

    insert into ams_private.gov_report_query_log (
      programme_id, snapshot_id, filter_signature, athlete_ids, athlete_count, issued_by, issued_at
    ) values (
      snap.programme_id, snap.id, v_sig, v_slice_ids, v_slice_cnt, caller_id, ts
    );

    return jsonb_build_object(
      'suppressed', false,
      'count', v_slice_cnt,
      'stats', jsonb_build_object(
        'median_improvement', v_slice_med,
        'mean_improvement', v_slice_mean
      )
    );
  else
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;
end $$;

revoke all on function public.government_privacy_command(jsonb) from public, anon;
grant execute on function public.government_privacy_command(jsonb) to authenticated;
