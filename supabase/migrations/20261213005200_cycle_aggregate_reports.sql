-- Checkpoint 6: Monitoring & Aggregate Government Reports (16.1–16.2).
-- 1. Derives live programme monitoring, district/organization coverage,
--    exception counts, and compatible paired changes strictly from finalized,
--    eligible performance_results and the cycle's pinned approved shared
--    protocol_version_id(s), with mid-cycle baseline district attribution,
--    citywide deduplication, and zero individual athlete disclosure.
-- 2. Applies primary suppression (n < minimum_contributors: 10, 12, or 15) and
--    complementary suppression consistently across monitoring, previews, and
--    frozen releases.
-- 3. Persists immutable audited releases (v1.0) and superseding replacements
--    (v1.1+) with post-release source correction detection.

create table ams_private.cycle_report_releases (
  id uuid primary key default gen_random_uuid(),
  programme_id uuid not null references ams_private.programmes(id),
  cycle_id uuid not null references ams_private.assessment_cycles(id),
  protocol_version_id uuid not null references ams_private.protocol_versions(id),
  release_number integer not null check (release_number >= 1),
  version_label text not null check (btrim(version_label) <> ''),
  status text not null default 'released' check (status in ('released','superseded')),
  supersedes_release_id uuid references ams_private.cycle_report_releases(id),
  replacement_reason text,
  minimum_contributors integer not null default 10 check (minimum_contributors in (10, 12, 15)),
  approval_note text not null check (btrim(approval_note) <> ''),
  approved_by uuid not null references auth.users(id),
  approved_at timestamptz not null default clock_timestamp(),
  source_digest text not null check (btrim(source_digest) <> ''),
  frozen_payload jsonb not null,
  unique (cycle_id, protocol_version_id, release_number),
  check (supersedes_release_id is null or nullif(btrim(coalesce(replacement_reason, '')), '') is not null)
);

create unique index one_active_cycle_release
  on ams_private.cycle_report_releases (cycle_id, protocol_version_id)
  where status = 'released';

create index cycle_report_releases_cycle_idx
  on ams_private.cycle_report_releases (cycle_id, release_number desc);

alter table ams_private.cycle_report_releases enable row level security;
revoke all on ams_private.cycle_report_releases from public, anon, authenticated, service_role;

create function ams_private.protect_cycle_report_releases() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'released_report_immutable' using errcode = 'PT409';
  end if;
  if old.status = 'released' and new.status = 'superseded'
     and new.programme_id = old.programme_id
     and new.cycle_id = old.cycle_id
     and new.protocol_version_id = old.protocol_version_id
     and new.release_number = old.release_number
     and new.version_label = old.version_label
     and new.supersedes_release_id is not distinct from old.supersedes_release_id
     and new.replacement_reason is not distinct from old.replacement_reason
     and new.minimum_contributors = old.minimum_contributors
     and new.approval_note = old.approval_note
     and new.approved_by = old.approved_by
     and new.approved_at = old.approved_at
     and new.source_digest = old.source_digest
     and new.frozen_payload = old.frozen_payload then
    return new;
  end if;
  raise exception 'released_report_immutable' using errcode = 'PT409';
end $$;

create trigger lock_cycle_report_releases
  before update or delete on ams_private.cycle_report_releases
  for each row execute function ams_private.protect_cycle_report_releases();

-- Core private evaluator: derives strictly aggregate-only, primary + complementary
-- suppressed monitoring & release payload for (cycle_id, protocol_version_id, floor).
create function ams_private.evaluate_cycle_aggregates(
  p_cycle_id uuid,
  p_protocol_version_id uuid,
  p_floor integer default 10
) returns jsonb
language plpgsql set search_path = '' as $$
declare
  cyc ams_private.assessment_cycles;
  pv ams_private.protocol_versions;
  proto ams_private.protocols;
  v_higher boolean := false;
  v_proto_code text;
  v_unit text;
  v_eligible_total integer := 0;
  v_base_total integer := 0;
  v_pair_total integer := 0;
  v_city_base_med numeric;
  v_city_retest_med numeric;
  v_city_imp_med numeric;
  v_city_imp_mean numeric;
  v_missing_req integer := 0;
  v_incompat_cnt integer := 0;
  v_unfin_events integer := 0;
  v_digest text;
  v_city_json jsonb;
  v_districts_json jsonb;
  v_orgs_json jsonb;
  v_summary_json jsonb;
begin
  if p_floor not in (10, 12, 15) then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  select * into cyc from ams_private.assessment_cycles where id = p_cycle_id;
  if not found then
    raise exception 'not_found' using errcode = 'PT404';
  end if;

  if not exists (
    select 1 from ams_private.assessment_cycle_requirements cr
     where cr.cycle_id = cyc.id and cr.protocol_version_id = p_protocol_version_id
  ) then
    raise exception 'protocol_not_in_cycle' using errcode = 'PT422';
  end if;

  select * into pv from ams_private.protocol_versions where id = p_protocol_version_id;
  select * into proto from ams_private.protocols where id = pv.protocol_id;
  v_higher := (pv.improvement_direction = 'higher_is_better');
  v_proto_code := coalesce(proto.source_key, proto.id::text);
  v_unit := coalesce((
    select m->>'unit'
      from jsonb_array_elements(pv.metrics_schema) m
     where m->>'code' = pv.designated_metric
     limit 1
  ), 'unit');

  create temp table if not exists _c6_elig_ath (
    athlete_id uuid primary key,
    organization_id uuid not null,
    current_district text not null
  ) on commit drop;
  truncate _c6_elig_ath;

  create temp table if not exists _c6_base (
    athlete_id uuid primary key,
    result_id uuid not null,
    organization_id uuid not null,
    baseline_district text not null,
    val numeric not null
  ) on commit drop;
  truncate _c6_base;

  create temp table if not exists _c6_retest (
    athlete_id uuid primary key,
    result_id uuid not null,
    organization_id uuid not null,
    val numeric not null
  ) on commit drop;
  truncate _c6_retest;

  create temp table if not exists _c6_pairs (
    athlete_id uuid primary key,
    baseline_result_id uuid not null,
    retest_result_id uuid not null,
    baseline_organization_id uuid not null,
    baseline_district text not null,
    baseline_value numeric not null,
    retest_value numeric not null,
    improvement_value numeric not null
  ) on commit drop;
  truncate _c6_pairs;

  create temp table if not exists _c6_dist_eval (
    district text primary key,
    eligible_count integer not null default 0,
    baseline_count integer not null default 0,
    baseline_median numeric,
    baseline_suppressed boolean not null default false,
    baseline_status text not null default 'published',
    baseline_reason text,
    paired_count integer not null default 0,
    paired_baseline_median numeric,
    paired_retest_median numeric,
    paired_median_imp numeric,
    paired_mean_imp numeric,
    paired_suppressed boolean not null default false,
    paired_status text not null default 'published',
    paired_reason text
  ) on commit drop;
  truncate _c6_dist_eval;

  create temp table if not exists _c6_org_eval (
    organization_id uuid primary key,
    organization_name text not null,
    eligible_count integer not null default 0,
    completed_count integer not null default 0,
    paired_count integer not null default 0,
    retest_gap integer not null default 0,
    suppressed boolean not null default false,
    status text not null default 'published',
    reason text
  ) on commit drop;
  truncate _c6_org_eval;

  -- 1. Eligible cohort athletes (current site participation, deduplicated per athlete)
  insert into _c6_elig_ath (athlete_id, organization_id, current_district)
  select distinct on (e.athlete_id)
         e.athlete_id,
         e.organization_id,
         coalesce(nullif(btrim(br.district), ''), br.name, 'Unassigned')
    from ams_private.enrolments e
    join ams_private.assessment_cycle_organizations co
      on co.cycle_id = cyc.id and co.organization_id = e.organization_id
    join ams_private.programme_participants pp
      on pp.programme_id = cyc.programme_id and pp.organization_id = e.organization_id and pp.active
    join ams_private.organizations o on o.id = e.organization_id and o.active
    join ams_private.athletes a on a.id = e.athlete_id
    left join ams_private.enrolment_branches eb
      on eb.enrolment_id = e.id and eb.is_primary and eb.ends_at is null
    left join ams_private.branches br on br.id = eb.branch_id
   where e.status = 'active'
     and e.athlete_id is not null
     and ams_private.age_band_of(a.date_of_birth, cyc.baseline_starts_on) = any(cyc.age_groups)
     and ams_private.has_active_consent(e.organization_id, e.athlete_id, 'assessment')
   order by e.athlete_id, e.started_at desc, e.id desc;

  -- 2. Eligible Baseline results (exact pinned shared version + method + consent + non-historical)
  --    Mid-cycle transfer attribution: district resolved from primary branch at baseline assessment date!
  insert into _c6_base (athlete_id, result_id, organization_id, baseline_district, val)
  select distinct on (r.athlete_id)
         r.athlete_id,
         r.id,
         r.organization_id,
         coalesce(
           (select coalesce(nullif(btrim(b1.district), ''), b1.name)
              from ams_private.enrolment_branches eb1
              join ams_private.branches b1 on b1.id = eb1.branch_id
             where eb1.enrolment_id = r.enrolment_id
               and eb1.is_primary
               and eb1.starts_at::date <= r.assessment_date
               and (eb1.ends_at is null or eb1.ends_at::date > r.assessment_date)
             order by eb1.starts_at desc limit 1),
           (select coalesce(nullif(btrim(b2.district), ''), b2.name)
              from ams_private.enrolment_branches eb2
              join ams_private.branches b2 on b2.id = eb2.branch_id
             where eb2.enrolment_id = r.enrolment_id
               and eb2.is_primary
             order by eb2.starts_at asc limit 1),
           'Unassigned'
         ),
         r.measured_value
    from ams_private.performance_results r
    join ams_private.assessment_cycle_organizations co
      on co.cycle_id = cyc.id and co.organization_id = r.organization_id
    join ams_private.programme_participants pp
      on pp.programme_id = cyc.programme_id and pp.organization_id = r.organization_id and pp.active
    join ams_private.organizations o on o.id = r.organization_id and o.active
    join ams_private.athletes a on a.id = r.athlete_id
   where r.verified
     and not r.is_reversed
     and r.report_eligible
     and r.source_kind <> 'historical_import'
     and r.protocol_version_id = pv.id
     and r.metric_code = pv.designated_metric
     and r.method = pv.measurement_method
     and (r.cycle_id is null or r.cycle_id = cyc.id)
     and r.assessment_date between cyc.baseline_starts_on and cyc.baseline_ends_on
     and ams_private.age_band_of(a.date_of_birth, cyc.baseline_starts_on) = any(cyc.age_groups)
     and ams_private.has_active_consent(r.organization_id, r.athlete_id, 'assessment')
   order by r.athlete_id, r.assessment_date desc, r.created_at desc, r.id desc;

  -- 3. Eligible Retest results (same pinned shared version + method + consent + non-historical)
  insert into _c6_retest (athlete_id, result_id, organization_id, val)
  select distinct on (r.athlete_id)
         r.athlete_id,
         r.id,
         r.organization_id,
         r.measured_value
    from ams_private.performance_results r
    join ams_private.assessment_cycle_organizations co
      on co.cycle_id = cyc.id and co.organization_id = r.organization_id
    join ams_private.programme_participants pp
      on pp.programme_id = cyc.programme_id and pp.organization_id = r.organization_id and pp.active
    join ams_private.organizations o on o.id = r.organization_id and o.active
    join ams_private.athletes a on a.id = r.athlete_id
   where r.verified
     and not r.is_reversed
     and r.report_eligible
     and r.source_kind <> 'historical_import'
     and r.protocol_version_id = pv.id
     and r.metric_code = pv.designated_metric
     and r.method = pv.measurement_method
     and (r.cycle_id is null or r.cycle_id = cyc.id)
     and r.assessment_date between cyc.retest_starts_on and cyc.retest_ends_on
     and ams_private.age_band_of(a.date_of_birth, cyc.baseline_starts_on) = any(cyc.age_groups)
     and ams_private.has_active_consent(r.organization_id, r.athlete_id, 'assessment')
   order by r.athlete_id, r.assessment_date desc, r.created_at desc, r.id desc;

  -- 4. Compatible citywide pairs (1 pair per athlete, attributed to baseline district!)
  insert into _c6_pairs (
    athlete_id, baseline_result_id, retest_result_id,
    baseline_organization_id, baseline_district,
    baseline_value, retest_value, improvement_value
  )
  select b.athlete_id,
         b.result_id,
         rt.result_id,
         b.organization_id,
         b.baseline_district,
         b.val,
         rt.val,
         round(case when v_higher then rt.val - b.val else b.val - rt.val end, 4)
    from _c6_base b
    join _c6_retest rt on rt.athlete_id = b.athlete_id;

  -- Source digest over exact eligible pairs (for post-release correction detection)
  select encode(sha256(convert_to(coalesce((
    select string_agg(
      p.athlete_id::text || ':' || p.baseline_result_id::text || ':' || p.baseline_value::text
      || ':' || p.retest_result_id::text || ':' || p.retest_value::text || ':' || p.baseline_district,
      '|' order by p.athlete_id
    ) from _c6_pairs p
  ), ''), 'UTF8')), 'hex') into v_digest;

  -- Exception counters (strictly aggregate)
  select count(*)::int into v_eligible_total from _c6_elig_ath;
  select count(*)::int into v_base_total from _c6_base;
  select count(*)::int into v_pair_total from _c6_pairs;

  select count(*)::int into v_missing_req
    from _c6_elig_ath ea
   where not exists (select 1 from _c6_pairs p where p.athlete_id = ea.athlete_id);

  -- Incompatible methods or local-copy / unverified results in cycle windows
  select count(*)::int into v_incompat_cnt
    from ams_private.performance_results r
    join ams_private.assessment_cycle_organizations co
      on co.cycle_id = cyc.id and co.organization_id = r.organization_id
   where not r.is_reversed
     and (r.assessment_date between cyc.baseline_starts_on and cyc.baseline_ends_on
          or r.assessment_date between cyc.retest_starts_on and cyc.retest_ends_on)
     and (
       (r.protocol_version_id = pv.id and (r.method <> pv.measurement_method or r.source_kind = 'historical_import' or not r.report_eligible))
       or (r.protocol_code = v_proto_code and (r.protocol_version_id is distinct from pv.id or r.method <> pv.measurement_method or r.source_kind = 'historical_import' or not r.report_eligible))
     );

  select count(*)::int into v_unfin_events
    from ams_private.assessment_events ae
   where ae.cycle_id = cyc.id
     and ae.status in ('draft', 'open');

  -- 5. District-level evaluation with primary + complementary suppression
  with d_keys as (
    select current_district as district from _c6_elig_ath
    union
    select baseline_district as district from _c6_base
    union
    select baseline_district as district from _c6_pairs
  ),
  d_elig as (
    select current_district as district, count(*)::int as cnt from _c6_elig_ath group by 1
  ),
  d_base as (
    select baseline_district as district,
           count(*)::int as cnt,
           round((percentile_cont(0.5) within group (order by val))::numeric, 4) as med
      from _c6_base group by 1
  ),
  d_pair as (
    select baseline_district as district,
           count(*)::int as cnt,
           round((percentile_cont(0.5) within group (order by baseline_value))::numeric, 4) as b_med,
           round((percentile_cont(0.5) within group (order by retest_value))::numeric, 4) as r_med,
           round((percentile_cont(0.5) within group (order by improvement_value))::numeric, 4) as imp_med,
           round(avg(improvement_value)::numeric, 4) as imp_mean
      from _c6_pairs group by 1
  )
  insert into _c6_dist_eval (
    district, eligible_count,
    baseline_count, baseline_median, baseline_suppressed, baseline_status, baseline_reason,
    paired_count, paired_baseline_median, paired_retest_median, paired_median_imp, paired_mean_imp,
    paired_suppressed, paired_status, paired_reason
  )
  select k.district,
         coalesce(e.cnt, 0),
         coalesce(b.cnt, 0),
         b.med,
         (coalesce(b.cnt, 0) > 0 and coalesce(b.cnt, 0) < p_floor),
         case when coalesce(b.cnt, 0) = 0 then 'empty'
              when coalesce(b.cnt, 0) < p_floor then 'insufficient_sample'
              else 'published' end,
         case when coalesce(b.cnt, 0) > 0 and coalesce(b.cnt, 0) < p_floor then 'below_threshold' else null end,
         coalesce(p.cnt, 0),
         p.b_med, p.r_med, p.imp_med, p.imp_mean,
         (coalesce(p.cnt, 0) > 0 and coalesce(p.cnt, 0) < p_floor),
         case when coalesce(p.cnt, 0) = 0 then 'empty'
              when coalesce(p.cnt, 0) < p_floor then 'insufficient_sample'
              else 'published' end,
         case when coalesce(p.cnt, 0) > 0 and coalesce(p.cnt, 0) < p_floor then 'below_threshold' else null end
    from d_keys k
    left join d_elig e on e.district = k.district
    left join d_base b on b.district = k.district
    left join d_pair p on p.district = k.district;

  -- Complementary suppression on district baseline statistic
  while exists (select 1 from _c6_dist_eval where baseline_suppressed and baseline_count > 0)
    and (
      (select count(*) from _c6_dist_eval where baseline_suppressed and baseline_count > 0) = 1
      or (select coalesce(sum(baseline_count), 0) from _c6_dist_eval where baseline_suppressed) < p_floor
    )
    and exists (select 1 from _c6_dist_eval where not baseline_suppressed and baseline_count > 0)
  loop
    update _c6_dist_eval
       set baseline_suppressed = true,
           baseline_status = 'withheld',
           baseline_reason = 'complementary_suppression'
     where district = (
       select district from _c6_dist_eval
        where not baseline_suppressed and baseline_count > 0
        order by baseline_count asc, district asc limit 1
     );
  end loop;

  -- Complementary suppression on district paired statistic
  while exists (select 1 from _c6_dist_eval where paired_suppressed and paired_count > 0)
    and (
      (select count(*) from _c6_dist_eval where paired_suppressed and paired_count > 0) = 1
      or (select coalesce(sum(paired_count), 0) from _c6_dist_eval where paired_suppressed) < p_floor
    )
    and exists (select 1 from _c6_dist_eval where not paired_suppressed and paired_count > 0)
  loop
    update _c6_dist_eval
       set paired_suppressed = true,
           paired_status = 'withheld',
           paired_reason = 'complementary_suppression'
     where district = (
       select district from _c6_dist_eval
        where not paired_suppressed and paired_count > 0
        order by paired_count asc, district asc limit 1
     );
  end loop;

  -- 6. Organization coverage evaluation with primary + complementary suppression
  insert into _c6_org_eval (
    organization_id, organization_name, eligible_count, completed_count, paired_count, retest_gap,
    suppressed, status, reason
  )
  select o.id,
         o.name,
         coalesce((select count(*)::int from _c6_elig_ath ea where ea.organization_id = o.id), 0) as elig_cnt,
         coalesce((select count(*)::int from _c6_base b where b.organization_id = o.id), 0) as comp_cnt,
         coalesce((select count(*)::int from _c6_pairs p where p.baseline_organization_id = o.id), 0) as pair_cnt,
         greatest(0,
           coalesce((select count(*)::int from _c6_base b where b.organization_id = o.id), 0)
           - coalesce((select count(*)::int from _c6_pairs p where p.baseline_organization_id = o.id), 0)
         ) as gap_cnt,
         (
           (coalesce((select count(*)::int from _c6_elig_ath ea where ea.organization_id = o.id), 0) > 0
            and coalesce((select count(*)::int from _c6_elig_ath ea where ea.organization_id = o.id), 0) < p_floor)
           or (coalesce((select count(*)::int from _c6_base b where b.organization_id = o.id), 0) > 0
               and coalesce((select count(*)::int from _c6_base b where b.organization_id = o.id), 0) < p_floor)
         ),
         case
           when coalesce((select count(*)::int from _c6_elig_ath ea where ea.organization_id = o.id), 0) = 0
                and coalesce((select count(*)::int from _c6_base b where b.organization_id = o.id), 0) = 0 then 'empty'
           when (coalesce((select count(*)::int from _c6_elig_ath ea where ea.organization_id = o.id), 0) > 0
                 and coalesce((select count(*)::int from _c6_elig_ath ea where ea.organization_id = o.id), 0) < p_floor)
             or (coalesce((select count(*)::int from _c6_base b where b.organization_id = o.id), 0) > 0
                 and coalesce((select count(*)::int from _c6_base b where b.organization_id = o.id), 0) < p_floor)
             then 'insufficient_sample'
           else 'published'
         end,
         case
           when (coalesce((select count(*)::int from _c6_elig_ath ea where ea.organization_id = o.id), 0) > 0
                 and coalesce((select count(*)::int from _c6_elig_ath ea where ea.organization_id = o.id), 0) < p_floor)
             or (coalesce((select count(*)::int from _c6_base b where b.organization_id = o.id), 0) > 0
                 and coalesce((select count(*)::int from _c6_base b where b.organization_id = o.id), 0) < p_floor)
             then 'below_threshold'
           else null
         end
    from ams_private.assessment_cycle_organizations co
    join ams_private.organizations o on o.id = co.organization_id and o.active
   where co.cycle_id = cyc.id;

  while exists (select 1 from _c6_org_eval where suppressed and (eligible_count > 0 or completed_count > 0))
    and (
      (select count(*) from _c6_org_eval where suppressed and (eligible_count > 0 or completed_count > 0)) = 1
      or (select coalesce(sum(greatest(eligible_count, completed_count)), 0) from _c6_org_eval where suppressed) < p_floor
    )
    and exists (select 1 from _c6_org_eval where not suppressed and (eligible_count > 0 or completed_count > 0))
  loop
    update _c6_org_eval
       set suppressed = true,
           status = 'withheld',
           reason = 'complementary_suppression'
     where organization_id = (
       select organization_id from _c6_org_eval
        where not suppressed and (eligible_count > 0 or completed_count > 0)
        order by greatest(eligible_count, completed_count) asc, organization_name asc limit 1
     );
  end loop;

  -- 7. Citywide metrics computed directly from individual pairs
  select round((percentile_cont(0.5) within group (order by val))::numeric, 4)
    into v_city_base_med from _c6_base;

  select round((percentile_cont(0.5) within group (order by retest_value))::numeric, 4),
         round((percentile_cont(0.5) within group (order by improvement_value))::numeric, 4),
         round(avg(improvement_value)::numeric, 4)
    into v_city_retest_med, v_city_imp_med, v_city_imp_mean
    from _c6_pairs;

  v_city_json := jsonb_build_object(
    'baseline', case
      when v_base_total = 0 then jsonb_build_object('status', 'empty', 'suppressed', false, 'reason', null, 'count', 0, 'median', null)
      when v_base_total < p_floor then jsonb_build_object('status', 'insufficient_sample', 'suppressed', true, 'reason', 'below_threshold', 'count', null, 'median', null)
      else jsonb_build_object('status', 'published', 'suppressed', false, 'reason', null, 'count', v_base_total, 'median', v_city_base_med)
    end,
    'paired', case
      when v_pair_total = 0 then jsonb_build_object('status', 'empty', 'suppressed', false, 'reason', null, 'count', 0, 'median_baseline', null, 'median_retest', null, 'median_improvement', null, 'mean_improvement', null)
      when v_pair_total < p_floor then jsonb_build_object('status', 'insufficient_sample', 'suppressed', true, 'reason', 'below_threshold', 'count', null, 'median_baseline', null, 'median_retest', null, 'median_improvement', null, 'mean_improvement', null)
      else jsonb_build_object(
        'status', 'published', 'suppressed', false, 'reason', null, 'count', v_pair_total,
        'median_baseline', (select round((percentile_cont(0.5) within group (order by baseline_value))::numeric, 4) from _c6_pairs),
        'median_retest', v_city_retest_med,
        'median_improvement', v_city_imp_med,
        'mean_improvement', v_city_imp_mean
      )
    end
  );

  select coalesce(jsonb_agg(jsonb_build_object(
    'district', d.district,
    'eligible', case
      when d.eligible_count = 0 then 0
      when d.eligible_count < p_floor or d.baseline_suppressed then null
      else d.eligible_count
    end,
    'baseline', jsonb_build_object(
      'status', d.baseline_status,
      'suppressed', d.baseline_suppressed,
      'reason', d.baseline_reason,
      'count', case when d.baseline_suppressed then null else d.baseline_count end,
      'median', case when d.baseline_suppressed then null else d.baseline_median end
    ),
    'paired', jsonb_build_object(
      'status', d.paired_status,
      'suppressed', d.paired_suppressed,
      'reason', d.paired_reason,
      'count', case when d.paired_suppressed then null else d.paired_count end,
      'median_baseline', case when d.paired_suppressed then null else d.paired_baseline_median end,
      'median_retest', case when d.paired_suppressed then null else d.paired_retest_median end,
      'median_improvement', case when d.paired_suppressed then null else d.paired_median_imp end,
      'mean_improvement', case when d.paired_suppressed then null else d.paired_mean_imp end
    )
  ) order by d.district asc), '[]'::jsonb)
    into v_districts_json
    from _c6_dist_eval d;

  select coalesce(jsonb_agg(jsonb_build_object(
    'organization_id', o.organization_id,
    'organization_name', o.organization_name,
    'status', o.status,
    'suppressed', o.suppressed,
    'reason', o.reason,
    'eligible', case when o.suppressed then null else o.eligible_count end,
    'completed', case when o.suppressed then null else o.completed_count end,
    'paired', case when o.suppressed then null else o.paired_count end,
    'retest_gap', case when o.suppressed then null else o.retest_gap end
  ) order by o.organization_name asc), '[]'::jsonb)
    into v_orgs_json
    from _c6_org_eval o;

  v_summary_json := jsonb_build_object(
    'eligible', case when v_eligible_total > 0 and v_eligible_total < p_floor then null else v_eligible_total end,
    'completed', case when v_base_total > 0 and v_base_total < p_floor then null else v_base_total end,
    'paired', case when v_pair_total > 0 and v_pair_total < p_floor then null else v_pair_total end,
    'retest_gap', case when v_base_total > 0 and v_base_total < p_floor then null else greatest(0, v_base_total - v_pair_total) end,
    'suppressed', ((v_eligible_total > 0 and v_eligible_total < p_floor) or (v_base_total > 0 and v_base_total < p_floor))
  );

  return jsonb_build_object(
    'cycle_id', cyc.id,
    'programme_id', cyc.programme_id,
    'title', cyc.title,
    'sport_code', cyc.sport_code,
    'age_groups', to_jsonb(cyc.age_groups),
    'baseline_window', jsonb_build_object('starts_on', cyc.baseline_starts_on, 'ends_on', cyc.baseline_ends_on),
    'retest_window', jsonb_build_object('starts_on', cyc.retest_starts_on, 'ends_on', cyc.retest_ends_on),
    'protocol_version_id', pv.id,
    'protocol_name_en', coalesce(pv.version_name_en, proto.name_en),
    'protocol_name_am', coalesce(pv.version_name_am, proto.name_am),
    'designated_metric', pv.designated_metric,
    'unit', v_unit,
    'measurement_method', pv.measurement_method,
    'improvement_direction', pv.improvement_direction,
    'minimum_contributors', p_floor,
    'status', case when v_eligible_total = 0 and v_base_total = 0 and v_pair_total = 0 then 'empty' else 'ready' end,
    'summary', v_summary_json,
    'exceptions', jsonb_build_object(
      'missing_required_tests', case when v_eligible_total > 0 and v_eligible_total < p_floor then null else v_missing_req end,
      'incompatible_method_results', v_incompat_cnt,
      'unfinalized_events', v_unfin_events
    ),
    'city_metrics', v_city_json,
    'districts', v_districts_json,
    'organizations', v_orgs_json,
    'source_digest', v_digest
  );
end $$;

revoke all on function ams_private.protect_cycle_report_releases(),
  ams_private.evaluate_cycle_aggregates(uuid, uuid, integer)
  from public, anon, authenticated, service_role;

-- Public RPC: public.cycle_report_command(payload jsonb)
-- Strictly aggregate-only AAL2 Programme Lead & System Administrator reporting.
create function public.cycle_report_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  v_is_sys boolean := ams_private.is_sysadmin_aal2();
  v_prog_id uuid;
  v_cycle_id uuid;
  v_ver_id uuid;
  v_rel_id uuid;
  v_floor integer;
  v_note text;
  v_repl_reason text;
  v_eval jsonb;
  v_prev ams_private.cycle_report_releases;
  v_rel ams_private.cycle_report_releases;
  v_next_num integer := 1;
  v_ver_label text;
  v_live_digest text;
  cyc ams_private.assessment_cycles;
  ts timestamptz := clock_timestamp();
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  -- Strictly aggregate-only: reject any individual athlete / identity parameters!
  if (payload ? 'athlete_id') or coalesce((payload->>'include_identities')::boolean, false) then
    raise exception 'forbidden' using errcode = 'PT403';
  end if;

  -- Strictly require active AAL2 Programme Lead or System Administrator
  if v_is_sys then
    begin
      v_prog_id := nullif(btrim(coalesce(payload->>'programme_id', '')), '')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
  else
    v_prog_id := ams_private.selected_programme(payload);
  end if;

  v_floor := coalesce(nullif(btrim(coalesce(payload->>'minimum_contributors', '')), '')::integer, 10);
  if v_floor not in (10, 12, 15) then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op in ('monitor_cycle', 'preview_release', 'approve_release') then
    begin
      v_cycle_id := (payload->>'cycle_id')::uuid;
      v_ver_id := nullif(btrim(coalesce(payload->>'protocol_version_id', '')), '')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if v_cycle_id is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    if op = 'approve_release' then
      select * into cyc from ams_private.assessment_cycles where id = v_cycle_id for update;
    else
      select * into cyc from ams_private.assessment_cycles where id = v_cycle_id;
    end if;
    if not found then
      if v_is_sys then raise exception 'not_found' using errcode = 'PT404'; end if;
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if not v_is_sys and cyc.programme_id <> v_prog_id then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if v_is_sys and v_prog_id is not null and cyc.programme_id <> v_prog_id then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    if v_ver_id is null then
      select cr.protocol_version_id into v_ver_id
        from ams_private.assessment_cycle_requirements cr
       where cr.cycle_id = cyc.id
       order by cr.is_required desc, cr.protocol_version_id asc
       limit 1;
    end if;
    if v_ver_id is null then
      raise exception 'protocol_not_in_cycle' using errcode = 'PT422';
    end if;

    v_eval := ams_private.evaluate_cycle_aggregates(cyc.id, v_ver_id, v_floor);

    select * into v_prev
      from ams_private.cycle_report_releases r
     where r.cycle_id = cyc.id
       and r.protocol_version_id = v_ver_id
       and r.status = 'released'
     limit 1;

    if op in ('monitor_cycle', 'preview_release') then
      return v_eval || jsonb_build_object(
        'latest_release', case when v_prev.id is null then null else jsonb_build_object(
          'release_id', v_prev.id,
          'release_number', v_prev.release_number,
          'version_label', v_prev.version_label,
          'status', v_prev.status,
          'minimum_contributors', v_prev.minimum_contributors,
          'approved_at', v_prev.approved_at,
          'approval_note', v_prev.approval_note
        ) end,
        'next_version_label', 'v1.' || coalesce(v_prev.release_number, 0)::text,
        'has_post_release_corrections', (v_prev.id is not null and v_prev.source_digest <> (v_eval->>'source_digest'))
      );
    end if;

    -- op = 'approve_release'
    if cyc.status <> 'active' then
      raise exception 'cycle_not_active' using errcode = 'PT422';
    end if;
    v_note := nullif(btrim(coalesce(payload->>'approval_note', '')), '');
    v_repl_reason := nullif(btrim(coalesce(payload->>'replacement_reason', '')), '');
    if v_note is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    if v_prev.id is not null then
      if v_repl_reason is null then
        raise exception 'replacement_reason_required' using errcode = 'PT422';
      end if;
      v_next_num := v_prev.release_number + 1;
      update ams_private.cycle_report_releases
         set status = 'superseded'
       where id = v_prev.id;
    end if;

    v_ver_label := 'v1.' || (v_next_num - 1)::text;

    insert into ams_private.cycle_report_releases (
      programme_id, cycle_id, protocol_version_id,
      release_number, version_label, status,
      supersedes_release_id, replacement_reason,
      minimum_contributors, approval_note,
      approved_by, approved_at, source_digest, frozen_payload
    ) values (
      cyc.programme_id, cyc.id, v_ver_id,
      v_next_num, v_ver_label, 'released',
      v_prev.id, v_repl_reason,
      v_floor, v_note,
      caller_id, ts, v_eval->>'source_digest', v_eval - 'source_digest'
    ) returning * into v_rel;

    perform ams_private.log_audit_event(
      'cycle_report_released', 'reporting', caller_id, null,
      'cycle_report_release', v_rel.id::text,
      'Released aggregate cycle report ' || v_rel.version_label || ' for ' || cyc.title,
      jsonb_build_object(
        'programme_id', cyc.programme_id,
        'cycle_id', cyc.id,
        'protocol_version_id', v_ver_id,
        'version_label', v_rel.version_label,
        'minimum_contributors', v_floor,
        'supersedes_release_id', v_prev.id
      )
    );

    return jsonb_build_object(
      'release_id', v_rel.id,
      'programme_id', v_rel.programme_id,
      'cycle_id', v_rel.cycle_id,
      'protocol_version_id', v_rel.protocol_version_id,
      'release_number', v_rel.release_number,
      'version_label', v_rel.version_label,
      'status', v_rel.status,
      'supersedes_release_id', v_rel.supersedes_release_id,
      'replacement_reason', v_rel.replacement_reason,
      'minimum_contributors', v_rel.minimum_contributors,
      'approval_note', v_rel.approval_note,
      'approved_at', v_rel.approved_at,
      'source_digest', v_rel.source_digest,
      'has_post_release_corrections', false,
      'release_payload', v_rel.frozen_payload
    );

  elsif op = 'list_releases' then
    begin
      v_cycle_id := (payload->>'cycle_id')::uuid;
      v_ver_id := nullif(btrim(coalesce(payload->>'protocol_version_id', '')), '')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if v_cycle_id is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    select * into cyc from ams_private.assessment_cycles where id = v_cycle_id;
    if not found then
      if v_is_sys then raise exception 'not_found' using errcode = 'PT404'; end if;
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if not v_is_sys and cyc.programme_id <> v_prog_id then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    return jsonb_build_object(
      'cycle_id', cyc.id,
      'releases', coalesce((
        select jsonb_agg(jsonb_build_object(
          'release_id', r.id,
          'protocol_version_id', r.protocol_version_id,
          'release_number', r.release_number,
          'version_label', r.version_label,
          'status', r.status,
          'supersedes_release_id', r.supersedes_release_id,
          'replacement_reason', r.replacement_reason,
          'minimum_contributors', r.minimum_contributors,
          'approval_note', r.approval_note,
          'approved_at', r.approved_at,
          'has_post_release_corrections', (
            r.status = 'released'
            and r.source_digest <> (ams_private.evaluate_cycle_aggregates(r.cycle_id, r.protocol_version_id, r.minimum_contributors)->>'source_digest')
          ),
          'release_payload', r.frozen_payload
        ) order by r.release_number desc)
          from ams_private.cycle_report_releases r
         where r.cycle_id = cyc.id
           and (v_ver_id is null or r.protocol_version_id = v_ver_id)
      ), '[]'::jsonb)
    );

  elsif op = 'get_release' then
    begin
      v_rel_id := (payload->>'release_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if v_rel_id is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    select * into v_rel from ams_private.cycle_report_releases where id = v_rel_id;
    if not found then
      if v_is_sys then raise exception 'not_found' using errcode = 'PT404'; end if;
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if not v_is_sys and v_rel.programme_id <> v_prog_id then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    v_live_digest := ams_private.evaluate_cycle_aggregates(
      v_rel.cycle_id, v_rel.protocol_version_id, v_rel.minimum_contributors
    )->>'source_digest';

    return jsonb_build_object(
      'release_id', v_rel.id,
      'programme_id', v_rel.programme_id,
      'cycle_id', v_rel.cycle_id,
      'protocol_version_id', v_rel.protocol_version_id,
      'release_number', v_rel.release_number,
      'version_label', v_rel.version_label,
      'status', v_rel.status,
      'supersedes_release_id', v_rel.supersedes_release_id,
      'replacement_reason', v_rel.replacement_reason,
      'minimum_contributors', v_rel.minimum_contributors,
      'approval_note', v_rel.approval_note,
      'approved_at', v_rel.approved_at,
      'source_digest', v_rel.source_digest,
      'has_post_release_corrections', (v_rel.source_digest <> v_live_digest),
      'release_payload', v_rel.frozen_payload
    );
  end if;

  raise exception 'validation_failed' using errcode = 'PT422';
end $$;

revoke all on function public.cycle_report_command(jsonb) from public, anon, service_role;
grant execute on function public.cycle_report_command(jsonb) to authenticated;
