-- Stage 7.4 tests: versioned reference standards, preserved historical bands,
-- unvalidated population withholding, and peer comparison 10-athlete floor +
-- method/org/age-at-testing scoping (P36, P37).
savepoint stage7_4;

select pg_temp.check_access(not has_function_privilege('anon', 'public.benchmark_command(jsonb)', 'execute'));
select pg_temp.check_access(has_function_privilege('authenticated', 'public.benchmark_command(jsonb)', 'execute'));
select pg_temp.check_access(not has_function_privilege('authenticated', 'ams_private.protect_published_standards()', 'execute'));

insert into auth.users (id, email, email_confirmed_at) values
  (gen_random_uuid(), 'bm-lead@example.invalid', now()),
  (gen_random_uuid(), 'bm-coach-a@example.invalid', now()),
  (gen_random_uuid(), 'bm-coach-b@example.invalid', now());

select id as bm_lead from auth.users where email = 'bm-lead@example.invalid' \gset
select id as bm_coach_a from auth.users where email = 'bm-coach-a@example.invalid' \gset
select id as bm_coach_b from auth.users where email = 'bm-coach-b@example.invalid' \gset

insert into auth.sessions (id, user_id) values
  (:'bm_lead', :'bm_lead'),
  (:'bm_coach_a', :'bm_coach_a'),
  (:'bm_coach_b', :'bm_coach_b');

insert into auth.mfa_factors (user_id, status, factor_type) values (:'bm_lead', 'verified', 'totp');
insert into ams_private.platform_assignments (user_id, role, programme_id) values (:'bm_lead', 'programme_lead', gen_random_uuid());

insert into ams_private.organizations (name, org_type) values ('Benchmark Org A', 'academy') returning id as bm_org_a \gset
insert into ams_private.organizations (name, org_type) values ('Benchmark Org B', 'academy') returning id as bm_org_b \gset
insert into ams_private.branches (organization_id, name) values (:'bm_org_a', 'Branch A') returning id as bm_br_a \gset
insert into ams_private.branches (organization_id, name) values (:'bm_org_b', 'Branch B') returning id as bm_br_b \gset
update ams_private.organizations set default_branch_id = :'bm_br_a' where id = :'bm_org_a';
update ams_private.organizations set default_branch_id = :'bm_br_b' where id = :'bm_org_b';

insert into ams_private.staff_assignments (user_id, organization_id, branch_id, role, actions)
  values (:'bm_coach_a', :'bm_org_a', :'bm_br_a', 'head_coach', array['entry','finalize']),
         (:'bm_coach_b', :'bm_org_b', :'bm_br_b', 'head_coach', array['entry','finalize']);

select set_config('test.bm_org_a', :'bm_org_a', true);
select set_config('test.bm_org_b', :'bm_org_b', true);

-- Seed 9 compatible (timing_gate) U18 athletes + 3 incompatible (hand_timed) in Org A, and 5 compatible in Org B
do $$
declare
  v_org_a uuid := current_setting('test.bm_org_a')::uuid;
  v_org_b uuid := current_setting('test.bm_org_b')::uuid;
  v_br_a uuid;
  v_br_b uuid;
  v_ath uuid;
  v_enr uuid;
  v_res uuid;
  i integer;
begin
  select id into v_br_a from ams_private.branches where organization_id = v_org_a limit 1;
  select id into v_br_b from ams_private.branches where organization_id = v_org_b limit 1;

  for i in 1..9 loop
    insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
      values ('AMS-BM74A-' || i, 'AthA' || i, 'F' || i, 'G' || i, date '2009-01-15', 'verified', 'photos/a' || i || '.jpg')
      returning id into v_ath;
    insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status)
      values (v_org_a, v_ath, v_ath, 'active') returning id into v_enr;
    insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary)
      values (v_org_a, v_enr, v_br_a, true);
    insert into ams_private.performance_results
      (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified, verified_at)
      values (v_org_a, v_ath, v_enr, date '2026-06-15', 'sprint_20m', 'time', 3.15 + (i * 0.02), 's', 'timing_gate', true, now())
      returning id into v_res;
    if i = 5 then
      -- Measured value = 3.25s
      perform set_config('test.sample_enr', v_enr::text, true);
      perform set_config('test.sample_res', v_res::text, true);
    end if;
  end loop;

  -- Add 3 incompatible hand_timed athletes in Org A (must NOT count toward timing_gate cohort)
  for i in 10..12 loop
    insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
      values ('AMS-BM74H-' || i, 'HandA' || i, 'F' || i, 'G' || i, date '2009-01-15', 'verified', 'photos/h' || i || '.jpg')
      returning id into v_ath;
    insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status)
      values (v_org_a, v_ath, v_ath, 'active') returning id into v_enr;
    insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary)
      values (v_org_a, v_enr, v_br_a, true);
    insert into ams_private.performance_results
      (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified, verified_at)
      values (v_org_a, v_ath, v_enr, date '2026-06-15', 'sprint_20m', 'time', 3.10, 's', 'hand_timed', true, now())
      returning id into v_res;
    if i = 10 then
      perform set_config('test.hand_enr', v_enr::text, true);
      perform set_config('test.hand_res', v_res::text, true);
    end if;
  end loop;

  -- Add 5 compatible timing_gate athletes in Org B (must NEVER leak into Org A cohort)
  for i in 1..5 loop
    insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
      values ('AMS-BM74B-' || i, 'AthB' || i, 'F' || i, 'G' || i, date '2009-01-15', 'verified', 'photos/b' || i || '.jpg')
      returning id into v_ath;
    insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status)
      values (v_org_b, v_ath, v_ath, 'active') returning id into v_enr;
    insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary)
      values (v_org_b, v_enr, v_br_b, true);
    insert into ams_private.performance_results
      (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified, verified_at)
      values (v_org_b, v_ath, v_enr, date '2026-06-15', 'sprint_20m', 'time', 3.20, 's', 'timing_gate', true, now());
  end loop;
end $$;

-- 1. Programme Lead at AAL1 denied publish_standard; at AAL2 publishes v1 and v2 (P37)
set local role authenticated;
select set_config('request.jwt.claim.sub', :'bm_lead', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$ begin
  begin
    perform public.benchmark_command(jsonb_build_object(
      'operation', 'publish_standard',
      'protocol_code', 'sprint_20m', 'metric_code', 'time', 'method', 'timing_gate',
      'population_key', 'football_u18_male',
      'source_population', 'East Africa U18 Football 2026',
      'bands', jsonb_build_array(jsonb_build_object('label', 'elite', 'min_value', null, 'max_value', 3.20))
    ));
    raise exception 'programme lead at AAL1 should be denied';
  exception when sqlstate 'PT403' then null; end;
end $$;

select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
select public.benchmark_command(jsonb_build_object(
  'operation', 'publish_standard',
  'protocol_code', 'sprint_20m', 'metric_code', 'time', 'method', 'timing_gate',
  'population_key', 'football_u18_male',
  'source_population', 'East Africa U18 Football 2026',
  'bands', jsonb_build_array(
    jsonb_build_object('label', 'elite', 'min_value', null, 'max_value', 3.20),
    jsonb_build_object('label', 'proficient', 'min_value', 3.21, 'max_value', 3.40),
    jsonb_build_object('label', 'developing', 'min_value', 3.41, 'max_value', null)
  )
))->>'standard_id' as std_v1_id \gset
select set_config('test.std_v1_id', :'std_v1_id', true);

-- Coach A interprets 3.25s against v1 -> proficient, and withheld for unvalidated population / incompatible method
select set_config('request.jwt.claim.sub', :'bm_coach_a', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
declare
  r_v1 jsonb;
  r_unval jsonb;
  r_incompat jsonb;
begin
  r_v1 := public.benchmark_command(jsonb_build_object(
    'operation', 'interpret_result',
    'enrolment_id', current_setting('test.sample_enr')::uuid,
    'result_id', current_setting('test.sample_res')::uuid,
    'population_key', 'football_u18_male'
  ));
  assert r_v1->>'interpretation_status' = 'interpreted';
  assert r_v1->>'band' = 'proficient';
  assert (r_v1->>'version_number')::int = 1;
  assert r_v1->>'source_population' = 'East Africa U18 Football 2026';
  assert not (r_v1 ? 'overall_ranking');

  -- Unvalidated population -> withheld
  r_unval := public.benchmark_command(jsonb_build_object(
    'operation', 'interpret_result',
    'enrolment_id', current_setting('test.sample_enr')::uuid,
    'result_id', current_setting('test.sample_res')::uuid,
    'population_key', 'football_u12_female'
  ));
  assert r_unval->>'interpretation_status' = 'withheld';
  assert r_unval->'band' = 'null'::jsonb;
  assert (r_unval->>'measured_value')::numeric = 3.25;

  -- Incompatible method -> withheld
  r_incompat := public.benchmark_command(jsonb_build_object(
    'operation', 'interpret_result',
    'enrolment_id', current_setting('test.hand_enr')::uuid,
    'result_id', current_setting('test.hand_res')::uuid,
    'population_key', 'football_u18_male'
  ));
  assert r_incompat->>'interpretation_status' = 'withheld';
  assert r_incompat->'band' = 'null'::jsonb;
end $$;

-- Programme Lead publishes v2 tightening bands; v1 stays preserved for historical reads (P37)
select set_config('request.jwt.claim.sub', :'bm_lead', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
select public.benchmark_command(jsonb_build_object(
  'operation', 'publish_standard',
  'protocol_code', 'sprint_20m', 'metric_code', 'time', 'method', 'timing_gate',
  'population_key', 'football_u18_male',
  'source_population', 'East Africa U18 Football 2026 Rev 2',
  'bands', jsonb_build_array(
    jsonb_build_object('label', 'elite', 'min_value', null, 'max_value', 3.14),
    jsonb_build_object('label', 'proficient', 'min_value', 3.15, 'max_value', 3.24),
    jsonb_build_object('label', 'developing', 'min_value', 3.25, 'max_value', null)
  )
)) as _std_v2 \gset

select set_config('request.jwt.claim.sub', :'bm_coach_a', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
declare
  r_latest jsonb;
  r_hist jsonb;
  p_small jsonb;
begin
  r_latest := public.benchmark_command(jsonb_build_object(
    'operation', 'interpret_result',
    'enrolment_id', current_setting('test.sample_enr')::uuid,
    'result_id', current_setting('test.sample_res')::uuid,
    'population_key', 'football_u18_male'
  ));
  assert (r_latest->>'version_number')::int = 2;
  assert r_latest->>'band' = 'developing';

  r_hist := public.benchmark_command(jsonb_build_object(
    'operation', 'interpret_result',
    'enrolment_id', current_setting('test.sample_enr')::uuid,
    'result_id', current_setting('test.sample_res')::uuid,
    'population_key', 'football_u18_male',
    'version_number', 1
  ));
  assert (r_hist->>'version_number')::int = 1;
  assert r_hist->>'band' = 'proficient';

  -- 2. Peer comparison with 9 compatible Org A athletes -> SUPPRESSED (3 hand_timed & 5 Org B excluded!) (P36)
  p_small := public.benchmark_command(jsonb_build_object(
    'operation', 'peer_comparison',
    'organization_id', current_setting('test.bm_org_a')::uuid,
    'protocol_code', 'sprint_20m', 'metric_code', 'time', 'method', 'timing_gate',
    'min_age_years', 16, 'max_age_years', 18
  ));
  assert (p_small->>'suppressed')::boolean = true;
  assert p_small->'cohort_size' = 'null'::jsonb;
  assert p_small->'stats' = 'null'::jsonb;
end $$;
reset role;

-- Immutability check on published/retired standard v1
do $$ begin
  begin
    delete from ams_private.reference_standards where id = current_setting('test.std_v1_id')::uuid;
    raise exception 'deleting standard version should fail';
  exception when sqlstate 'PT409' then null; end;
end $$;

-- Add 10th compatible U18 athlete to Org A -> cohort meets floor of 10!
insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
  values ('AMS-BM74A-10', 'AthA10', 'F10', 'G10', date '2009-01-15', 'verified', 'photos/a10.jpg') returning id as ath10 \gset
insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status)
  values (:'bm_org_a', :'ath10', :'ath10', 'active') returning id as enr10 \gset
insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary)
  values (:'bm_org_a', :'enr10', :'bm_br_a', true);
insert into ams_private.performance_results
  (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified, verified_at)
  values (:'bm_org_a', :'ath10', :'enr10', date '2026-06-15', 'sprint_20m', 'time', 3.35, 's', 'timing_gate', true, now());

set local role authenticated;
select set_config('request.jwt.claim.sub', :'bm_coach_a', true);
do $$
declare
  p_ok jsonb;
  p_age_miss jsonb;
begin
  p_ok := public.benchmark_command(jsonb_build_object(
    'operation', 'peer_comparison',
    'organization_id', current_setting('test.bm_org_a')::uuid,
    'protocol_code', 'sprint_20m', 'metric_code', 'time', 'method', 'timing_gate',
    'min_age_years', 16, 'max_age_years', 18
  ));
  assert (p_ok->>'suppressed')::boolean = false;
  assert (p_ok->>'cohort_size')::int = 10;
  assert (p_ok->'stats'->>'min')::numeric = 3.17;
  assert (p_ok->'stats'->>'max')::numeric = 3.35;
  assert not (p_ok::text like '%AthA%');

  -- Age-at-testing filter excluding everyone -> suppressed
  p_age_miss := public.benchmark_command(jsonb_build_object(
    'operation', 'peer_comparison',
    'organization_id', current_setting('test.bm_org_a')::uuid,
    'protocol_code', 'sprint_20m', 'metric_code', 'time', 'method', 'timing_gate',
    'min_age_years', 12, 'max_age_years', 14
  ));
  assert (p_age_miss->>'suppressed')::boolean = true;
end $$;

-- Org B coach cannot query Org A peer cohort (P36)
select set_config('request.jwt.claim.sub', :'bm_coach_b', true);
do $$ begin
  begin
    perform public.benchmark_command(jsonb_build_object(
      'operation', 'peer_comparison',
      'organization_id', current_setting('test.bm_org_a')::uuid,
      'protocol_code', 'sprint_20m', 'metric_code', 'time', 'method', 'timing_gate'
    ));
    raise exception 'outside org coach should be denied';
  exception when sqlstate 'PT403' then null; end;
end $$;

reset role;
rollback to savepoint stage7_4;
release savepoint stage7_4;
