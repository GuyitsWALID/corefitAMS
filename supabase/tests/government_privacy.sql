-- Stage 8.3 tests: per-statistic 10-athlete floor (9 vs 10 contributors, 9 pairs),
-- complementary suppression for reconstructable totals, and overlapping-filter
-- differencing protection across releases (P72).
savepoint stage8_3;

select pg_temp.check_access(not has_function_privilege('anon', 'public.government_privacy_command(jsonb)', 'execute'));
select pg_temp.check_access(has_function_privilege('authenticated', 'public.government_privacy_command(jsonb)', 'execute'));

insert into auth.users (id, email, email_confirmed_at) values
  (gen_random_uuid(), 's83-lead@example.invalid', now()),
  (gen_random_uuid(), 's83-adm@example.invalid', now());

select id as s83_lead from auth.users where email = 's83-lead@example.invalid' \gset
select id as s83_adm from auth.users where email = 's83-adm@example.invalid' \gset

insert into auth.sessions (id, user_id) values (:'s83_lead', :'s83_lead'), (:'s83_adm', :'s83_adm');
insert into auth.mfa_factors (user_id, status, factor_type) values (:'s83_lead', 'verified', 'totp');

select gen_random_uuid() as s83_prog \gset
insert into ams_private.platform_assignments (user_id, role, programme_id)
  values (:'s83_lead', 'programme_lead', :'s83_prog');

insert into ams_private.organizations (name, org_type) values ('Privacy City Org', 'academy') returning id as s83_org \gset
insert into ams_private.branches (organization_id, name, district) values (:'s83_org', 'Bole Br', 'Bole') returning id as b_bole \gset
insert into ams_private.branches (organization_id, name, district) values (:'s83_org', 'Yeka Br', 'Yeka') returning id as b_yeka \gset
insert into ams_private.branches (organization_id, name, district) values (:'s83_org', 'Kirkos Br', 'Kirkos') returning id as b_kirkos \gset
update ams_private.organizations set default_branch_id = :'b_bole' where id = :'s83_org';

insert into ams_private.programme_participants (programme_id, organization_id, active)
  values (:'s83_prog', :'s83_org', true);

insert into ams_private.programme_windows (programme_id, title, starts_on, ends_on, status, created_by)
  values (:'s83_prog', 'P72 Base', date '2026-01-01', date '2026-01-31', 'published', :'s83_lead') returning id as w83_b \gset
insert into ams_private.programme_windows (programme_id, title, starts_on, ends_on, status, created_by)
  values (:'s83_prog', 'P72 Foll', date '2026-03-01', date '2026-03-31', 'published', :'s83_lead') returning id as w83_f \gset

select set_config('test.s83_org', :'s83_org', true);
select set_config('test.s83_adm', :'s83_adm', true);
select set_config('test.b_bole', :'b_bole', true);
select set_config('test.b_yeka', :'b_yeka', true);
select set_config('test.b_kirkos', :'b_kirkos', true);

-- Seed:
-- Bole: 10 baseline contributors, ONLY 9 paired (10th misses follow-up)
-- Yeka: 12 baseline, 12 paired
-- Kirkos: 12 baseline, 12 paired (10 age 16 + 2 age 17 at testing for overlapping filter test)
do $$
declare
  v_org uuid := current_setting('test.s83_org')::uuid;
  v_adm uuid := current_setting('test.s83_adm')::uuid;
  v_br uuid;
  v_ath uuid;
  v_enr uuid;
  v_dob date;
  i integer;
begin
  -- Bole: 10 baseline, 9 paired
  v_br := current_setting('test.b_bole')::uuid;
  for i in 1..10 loop
    insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
      values ('AMS-P72B-' || i, 'B' || i, 'F', 'G', date '2009-06-01', 'verified', 'photos/b' || i || '.jpg') returning id into v_ath;
    insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status)
      values (v_org, v_ath, v_ath, 'active') returning id into v_enr;
    insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary, starts_at)
      values (v_org, v_enr, v_br, true, timestamptz '2026-01-01 00:00:00+00');
    insert into ams_private.consent_records (organization_id, athlete_id, purpose, status, method, authorized_by_name, wording_version, recorded_by)
      values (v_org, v_ath, 'assessment', 'granted', 'in_person_guardian', 'P', 'v1', v_adm);
    insert into ams_private.performance_results
      (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified, verified_at, report_eligible)
      values (v_org, v_ath, v_enr, date '2026-01-15', 'sprint_20m', 'time', 3.50, 's', 'timing_gate', true, now(), true);
    if i <= 9 then
      insert into ams_private.performance_results
        (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified, verified_at, report_eligible)
        values (v_org, v_ath, v_enr, date '2026-03-15', 'sprint_20m', 'time', 3.30, 's', 'timing_gate', true, now(), true);
    end if;
  end loop;

  -- Yeka: 11 baseline, 11 paired (smallest unsuppressed district -> target of complementary suppression!)
  v_br := current_setting('test.b_yeka')::uuid;
  for i in 1..11 loop
    insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
      values ('AMS-P72Y-' || i, 'Y' || i, 'F', 'G', date '2009-06-01', 'verified', 'photos/y' || i || '.jpg') returning id into v_ath;
    insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status)
      values (v_org, v_ath, v_ath, 'active') returning id into v_enr;
    insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary, starts_at)
      values (v_org, v_enr, v_br, true, timestamptz '2026-01-01 00:00:00+00');
    insert into ams_private.consent_records (organization_id, athlete_id, purpose, status, method, authorized_by_name, wording_version, recorded_by)
      values (v_org, v_ath, 'assessment', 'granted', 'in_person_guardian', 'P', 'v1', v_adm);
    insert into ams_private.performance_results
      (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified, verified_at, report_eligible)
      values (v_org, v_ath, v_enr, date '2026-01-15', 'sprint_20m', 'time', 3.60, 's', 'timing_gate', true, now(), true),
             (v_org, v_ath, v_enr, date '2026-03-15', 'sprint_20m', 'time', 3.35, 's', 'timing_gate', true, now(), true);
  end loop;

  -- Kirkos: 12 baseline, 12 paired (10 age 16 + 2 age 17 as of 2026-01-15)
  v_br := current_setting('test.b_kirkos')::uuid;
  for i in 1..12 loop
    v_dob := case when i <= 10 then date '2009-06-01' else date '2008-06-01' end;
    insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
      values ('AMS-P72K-' || i, 'K' || i, 'F', 'G', v_dob, 'verified', 'photos/k' || i || '.jpg') returning id into v_ath;
    insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status)
      values (v_org, v_ath, v_ath, 'active') returning id into v_enr;
    insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary, starts_at)
      values (v_org, v_enr, v_br, true, timestamptz '2026-01-01 00:00:00+00');
    insert into ams_private.consent_records (organization_id, athlete_id, purpose, status, method, authorized_by_name, wording_version, recorded_by)
      values (v_org, v_ath, 'assessment', 'granted', 'in_person_guardian', 'P', 'v1', v_adm);
    insert into ams_private.performance_results
      (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified, verified_at, report_eligible)
      values (v_org, v_ath, v_enr, date '2026-01-15', 'sprint_20m', 'time', 3.70, 's', 'timing_gate', true, now(), true),
             (v_org, v_ath, v_enr, date '2026-03-15', 'sprint_20m', 'time', 3.40, 's', 'timing_gate', true, now(), true);
  end loop;
end $$;

set local role authenticated;
select set_config('request.jwt.claim.sub', :'s83_lead', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);

select public.programme_snapshot_command(jsonb_build_object(
  'operation', 'create_cycle',
  'programme_id', :'s83_prog',
  'cycle_label', 'P72 Cycle',
  'baseline_window_id', :'w83_b',
  'followup_window_id', :'w83_f',
  'protocol_code', 'sprint_20m', 'metric_code', 'time', 'method', 'timing_gate'
))->>'cycle_id' as c83_id \gset

select public.programme_snapshot_command(jsonb_build_object(
  'operation', 'freeze_snapshot',
  'cycle_id', :'c83_id'
))->>'snapshot_id' as snap83_id \gset

select set_config('test.snap83_id', :'snap83_id', true);

do $$
declare
  ev jsonb;
  d_bole jsonb;
  d_yeka jsonb;
  d_kirkos jsonb;
  q1 jsonb;
  q2 jsonb;
  q3 jsonb;
  v_snap uuid := current_setting('test.snap83_id')::uuid;
begin
  ev := public.government_privacy_command(jsonb_build_object(
    'operation', 'evaluate_snapshot_release',
    'snapshot_id', v_snap
  ));

  -- City baseline (33) and paired (32) both published
  assert (ev->'city'->'baseline'->>'suppressed')::boolean = false;
  assert (ev->'city'->'baseline'->>'count')::int = 33;
  assert (ev->'city'->'paired'->>'suppressed')::boolean = false;
  assert (ev->'city'->'paired'->>'count')::int = 32;

  select elem into d_bole from jsonb_array_elements(ev->'districts') elem where elem->>'district' = 'Bole';
  select elem into d_yeka from jsonb_array_elements(ev->'districts') elem where elem->>'district' = 'Yeka';
  select elem into d_kirkos from jsonb_array_elements(ev->'districts') elem where elem->>'district' = 'Kirkos';

  -- Per-statistic check: Bole baseline (10) published, Bole paired (9) primary-suppressed!
  assert (d_bole->'baseline'->>'suppressed')::boolean = false;
  assert (d_bole->'baseline'->>'count')::int = 10;
  assert (d_bole->'paired'->>'suppressed')::boolean = true;
  assert d_bole->'paired'->>'reason' = 'below_threshold';
  assert d_bole->'paired'->'count' = 'null'::jsonb;

  -- Complementary suppression: Yeka paired (11, smallest remaining) is secondary-suppressed so Bole (9) cannot be reconstructed!
  assert (d_yeka->'paired'->>'suppressed')::boolean = true;
  assert d_yeka->'paired'->>'reason' = 'complementary_suppression';
  assert d_yeka->'paired'->'count' = 'null'::jsonb;

  -- Kirkos paired (12) stays published
  assert (d_kirkos->'paired'->>'suppressed')::boolean = false;
  assert (d_kirkos->'paired'->>'count')::int = 12;

  -- Overlapping filter differencing check (P72):
  -- Slice 1: Kirkos age 15..17 -> 12 athletes -> allowed
  q1 := public.government_privacy_command(jsonb_build_object(
    'operation', 'query_filtered_slice',
    'snapshot_id', v_snap,
    'district', 'Kirkos',
    'min_age_years', 15, 'max_age_years', 17
  ));
  assert (q1->>'suppressed')::boolean = false;
  assert (q1->>'count')::int = 12;

  -- Slice 2: Kirkos age 15..16 -> 10 athletes (diff of 2 athletes vs Slice 1) -> SUPPRESSED!
  q2 := public.government_privacy_command(jsonb_build_object(
    'operation', 'query_filtered_slice',
    'snapshot_id', v_snap,
    'district', 'Kirkos',
    'min_age_years', 15, 'max_age_years', 16
  ));
  assert (q2->>'suppressed')::boolean = true;
  assert q2->>'reason' = 'overlapping_filter_differencing';
  assert q2->'stats' = 'null'::jsonb;

  -- Slice 3: Identical filter to Slice 1 (diff = 0) -> allowed
  q3 := public.government_privacy_command(jsonb_build_object(
    'operation', 'query_filtered_slice',
    'snapshot_id', v_snap,
    'district', 'Kirkos',
    'min_age_years', 15, 'max_age_years', 17
  ));
  assert (q3->>'suppressed')::boolean = false;
  assert (q3->>'count')::int = 12;
end $$;

reset role;
rollback to savepoint stage8_3;
release savepoint stage8_3;
