savepoint development_plans;

insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'c1-71@example.invalid', now()) returning id as c1_71 \gset
insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'c2-71@example.invalid', now()) returning id as c2_71 \gset
insert into auth.sessions(id, user_id) values (:'c1_71', :'c1_71'), (:'c2_71', :'c2_71');

insert into ams_private.organizations(name) values ('Club 71') returning id as org71 \gset
insert into ams_private.branches(organization_id, name) values (:'org71', 'Bole 71') returning id as bole71 \gset
insert into ams_private.branches(organization_id, name) values (:'org71', 'Yeka 71') returning id as yeka71 \gset
update ams_private.organizations set default_branch_id = :'bole71' where id = :'org71';

-- c1 assigned to Bole 71; c2 assigned ONLY to Yeka 71 (unassigned for Bole athlete!)
insert into ams_private.staff_assignments(user_id, organization_id, branch_id, role, actions)
  values (:'c1_71', :'org71', :'bole71', 'head_coach', '{entry,finalize}'),
         (:'c2_71', :'org71', :'yeka71', 'performance_coach', '{entry}');

insert into ams_private.athletes(ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
  values ('AMS-DP71001', 'Miki', 'Bekele', 'Desta', '2010-04-10', 'verified', 'photos/m71.jpg') returning id as ath71 \gset
insert into ams_private.enrolments(organization_id, athlete_ref, athlete_id, status)
  values (:'org71', :'ath71', :'ath71', 'active') returning id as enr71 \gset
insert into ams_private.enrolment_branches(organization_id, enrolment_id, branch_id, is_primary)
  values (:'org71', :'enr71', :'bole71', true);

-- Two stopwatch sprint results (baseline + retest), one incompatible timing_gate result, and one CMJ baseline
insert into ams_private.performance_results(organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified, verified_at)
  values (:'org71', :'ath71', :'enr71', '2026-01-10', 'sprint_30m', 'time_s', 4.60, 's', 'stopwatch', true, now()) returning id as sp_base \gset
insert into ams_private.performance_results(organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified, verified_at)
  values (:'org71', :'ath71', :'enr71', '2026-03-01', 'sprint_30m', 'time_s', 4.40, 's', 'stopwatch', true, now()) returning id as sp_ret \gset
insert into ams_private.performance_results(organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified, verified_at)
  values (:'org71', :'ath71', :'enr71', '2026-03-05', 'sprint_30m', 'time_s', 4.35, 's', 'timing_gate', true, now()) returning id as sp_gate \gset
insert into ams_private.performance_results(organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified, verified_at)
  values (:'org71', :'ath71', :'enr71', '2026-01-10', 'cmj', 'height_cm', 0, 'cm', 'jump_mat', true, now()) returning id as cmj_zero \gset
insert into ams_private.performance_results(organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified, verified_at)
  values (:'org71', :'ath71', :'enr71', '2026-03-01', 'cmj', 'height_cm', 38, 'cm', 'jump_mat', true, now()) returning id as cmj_ret \gset

select set_config('test.enr71', :'enr71', true);
select set_config('test.sp_gate', :'sp_gate', true);

set local role authenticated;
select set_config('request.jwt.claim.sub', :'c1_71', true);
select set_config('test.claims', '{"aal":"aal1"}', true);

-- 1. Create plan + two independent objectives (P30)
select public.development_plan_command(jsonb_build_object(
  'operation','upsert_plan','enrolment_id',:'enr71',
  'strengths','First-step quickness','improvement_areas','Top speed','recommendations','30m flying sprints'
));
select public.development_plan_command(jsonb_build_object(
  'operation','create_objective','enrolment_id',:'enr71','baseline_result_id',:'sp_base',
  'target_value',4.35,'priority','high','review_period','8 weeks','retest_date','2026-03-10'
))->>'objective_id' as obj1 \gset
select public.development_plan_command(jsonb_build_object(
  'operation','create_objective','enrolment_id',:'enr71','baseline_result_id',:'cmj_zero',
  'target_value',42,'priority','medium','review_period','8 weeks','retest_date','2026-03-10'
))->>'objective_id' as obj2 \gset
select set_config('test.obj1', :'obj1', true);

-- 2. Incompatible timing_gate retest rejected against stopwatch objective (P05, P30)
do $$ begin
  perform public.development_plan_command(jsonb_build_object(
    'operation','review_objective','objective_id',current_setting('test.obj1', true),
    'retest_result_id',current_setting('test.sp_gate', true),'status_after','on_track'
  ));
  raise exception 'incompatible method retest accepted';
exception when sqlstate 'PT422' then null; end $$;

-- 3. Compatible stopwatch retest reviews obj1 without altering obj2; zero baseline produces NULL percent_change (P30, P35)
select public.development_plan_command(jsonb_build_object(
  'operation','review_objective','objective_id',:'obj1','retest_result_id',:'sp_ret','status_after','on_track'
)) as rev1 \gset
select pg_temp.check_access((:'rev1'::jsonb->>'absolute_change')::numeric = -0.20);
select pg_temp.check_access((:'rev1'::jsonb->>'percent_change') is not null);

select public.development_plan_command(jsonb_build_object(
  'operation','review_objective','objective_id',:'obj2','retest_result_id',:'cmj_ret','status_after','on_track'
)) as rev2 \gset
select pg_temp.check_access((:'rev2'::jsonb->>'percent_change') is null);

-- 4. Progress groups stopwatch and timing_gate into SEPARATE series (3 series total: sprint:stopwatch, sprint:gate, cmj:jump_mat) (P05)
select public.development_plan_command(jsonb_build_object('operation','get_athlete_progress','enrolment_id',:'enr71')) as prog71 \gset
select pg_temp.check_access(jsonb_array_length(:'prog71'::jsonb->'series') = 3);

-- 5. Unassigned Yeka coach rejected (P30)
select set_config('request.jwt.claim.sub', :'c2_71', true);
do $$ begin
  perform public.development_plan_command(jsonb_build_object(
    'operation','get_athlete_progress','enrolment_id',current_setting('test.enr71', true)
  ));
  raise exception 'unassigned coach accessed IDP';
exception when sqlstate 'PT403' then null; end $$;
reset role;

rollback to development_plans;
