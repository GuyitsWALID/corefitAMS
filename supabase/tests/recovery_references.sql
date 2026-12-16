-- Stage 7.3 tests: compatible pre-injury recovery reference selection (0, 1, 2, 4 results),
-- incompatible & post-injury exclusion, override reason, preserved revisions, and immediate
-- baseline confirmation revocation (P33, P34).
savepoint stage7_3;

select pg_temp.check_access(not has_function_privilege('anon', 'public.recovery_reference_command(jsonb)', 'execute'));
select pg_temp.check_access(has_function_privilege('authenticated', 'public.recovery_reference_command(jsonb)', 'execute'));
select pg_temp.check_access(not has_function_privilege('authenticated', 'ams_private.protect_recovery_reference_history()', 'execute'));

insert into auth.users (id, email, email_confirmed_at) values
  (gen_random_uuid(), 'ref-admin@example.invalid', now()),
  (gen_random_uuid(), 'ref-coach@example.invalid', now());

select id as ref_admin from auth.users where email = 'ref-admin@example.invalid' \gset
select id as ref_coach from auth.users where email = 'ref-coach@example.invalid' \gset

insert into auth.sessions (id, user_id) values
  (:'ref_admin', :'ref_admin'),
  (:'ref_coach', :'ref_coach');

insert into ams_private.organizations (name, org_type) values ('Reference Academy', 'academy') returning id as ref_org \gset
insert into ams_private.branches (organization_id, name) values (:'ref_org', 'Bole Ref') returning id as ref_br \gset
update ams_private.organizations set default_branch_id = :'ref_br' where id = :'ref_org';

insert into ams_private.staff_assignments (user_id, organization_id, role, actions)
  values (:'ref_admin', :'ref_org', 'organization_administrator', array['entry','finalize','register_athletes','manage_invitations']);
insert into ams_private.staff_assignments (user_id, organization_id, branch_id, role, actions)
  values (:'ref_coach', :'ref_org', :'ref_br', 'head_coach', array['entry','finalize']) returning id as coach_asgn \gset

insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
  values ('AMS-REF7301', 'Yonas', 'Girma', 'Alemu', date '2009-05-15', 'verified', 'photos/ref73.jpg') returning id as ref_ath \gset
insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status)
  values (:'ref_org', :'ref_ath', :'ref_ath', 'active') returning id as ref_enr \gset
insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary)
  values (:'ref_org', :'ref_enr', :'ref_br', true);

-- Create injury episode with onset_date = 2026-08-01
insert into ams_private.injury_episodes (organization_id, enrolment_id, athlete_id, episode_label, body_area, onset_date, created_by)
  values (:'ref_org', :'ref_enr', :'ref_ath', 'Quad strain', 'quadriceps', date '2026-08-01', :'ref_admin') returning id as ref_ep \gset

select set_config('test.ref_ep', :'ref_ep', true);
select set_config('test.claims', '{"aal":"aal1"}', true);

-- 0 valid pre-injury results -> recovery_only (even with incompatible, post-injury, and reversed rows!)
insert into ams_private.performance_results
  (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified, verified_at)
  values
    (:'ref_org', :'ref_ath', :'ref_enr', date '2026-07-01', 'sprint_20m', 'time', 3.05, 's', 'hand_timed', true, now()),
    (:'ref_org', :'ref_ath', :'ref_enr', date '2026-08-05', 'sprint_20m', 'time', 3.60, 's', 'timing_gate', true, now());
insert into ams_private.performance_results
  (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified, verified_at, is_reversed)
  values
    (:'ref_org', :'ref_ath', :'ref_enr', date '2026-07-02', 'sprint_20m', 'time', 3.00, 's', 'timing_gate', true, now(), true);

set local role authenticated;
select set_config('request.jwt.claim.sub', :'ref_coach', true);
do $$
declare
  s0 jsonb;
begin
  s0 := public.recovery_reference_command(jsonb_build_object(
    'operation', 'suggest_reference',
    'episode_id', current_setting('test.ref_ep')::uuid,
    'protocol_code', 'sprint_20m',
    'metric_code', 'time',
    'method', 'timing_gate'
  ));
  assert (s0->>'eligible_count')::int = 0;
  assert s0->>'recommended_type' = 'recovery_only';
  assert s0->'recommended_value' = 'null'::jsonb;
  assert s0->'median' = 'null'::jsonb;
end $$;
reset role;

-- 1 valid pre-injury result (3.45) -> latest=3.45, best=3.45, median=null
insert into ams_private.performance_results
  (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified, verified_at)
  values (:'ref_org', :'ref_ath', :'ref_enr', date '2026-04-01', 'sprint_20m', 'time', 3.45, 's', 'timing_gate', true, now());

set local role authenticated;
select set_config('request.jwt.claim.sub', :'ref_coach', true);
do $$
declare s1 jsonb;
begin
  s1 := public.recovery_reference_command(jsonb_build_object(
    'operation', 'suggest_reference',
    'episode_id', current_setting('test.ref_ep')::uuid,
    'protocol_code', 'sprint_20m', 'metric_code', 'time', 'method', 'timing_gate'
  ));
  assert (s1->>'eligible_count')::int = 1;
  assert s1->>'recommended_type' = 'latest';
  assert (s1->>'latest')::numeric = 3.45;
  assert (s1->>'best')::numeric = 3.45;
  assert s1->'median' = 'null'::jsonb;
end $$;
reset role;

-- 2 valid pre-injury results (3.45, 3.32) -> latest=3.32, best=3.32, median=null
insert into ams_private.performance_results
  (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified, verified_at)
  values (:'ref_org', :'ref_ath', :'ref_enr', date '2026-05-01', 'sprint_20m', 'time', 3.32, 's', 'timing_gate', true, now());

set local role authenticated;
select set_config('request.jwt.claim.sub', :'ref_coach', true);
do $$
declare s2 jsonb;
begin
  s2 := public.recovery_reference_command(jsonb_build_object(
    'operation', 'suggest_reference',
    'episode_id', current_setting('test.ref_ep')::uuid,
    'protocol_code', 'sprint_20m', 'metric_code', 'time', 'method', 'timing_gate'
  ));
  assert (s2->>'eligible_count')::int = 2;
  assert s2->>'recommended_type' = 'latest';
  assert (s2->>'latest')::numeric = 3.32;
  assert (s2->>'best')::numeric = 3.32;
  assert s2->'median' = 'null'::jsonb;
end $$;
reset role;

-- 4 valid pre-injury results (3.45, 3.32, 3.20, 3.28) -> P33 exact check:
-- latest=3.28, best=3.20, median of 3 most recent {3.32, 3.20, 3.28} = 3.28
insert into ams_private.performance_results
  (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified, verified_at)
  values
    (:'ref_org', :'ref_ath', :'ref_enr', date '2026-06-01', 'sprint_20m', 'time', 3.20, 's', 'timing_gate', true, now()),
    (:'ref_org', :'ref_ath', :'ref_enr', date '2026-07-15', 'sprint_20m', 'time', 3.28, 's', 'timing_gate', true, now());

set local role authenticated;
select set_config('request.jwt.claim.sub', :'ref_coach', true);
do $$
declare s4 jsonb;
begin
  s4 := public.recovery_reference_command(jsonb_build_object(
    'operation', 'suggest_reference',
    'episode_id', current_setting('test.ref_ep')::uuid,
    'protocol_code', 'sprint_20m', 'metric_code', 'time', 'method', 'timing_gate'
  ));
  assert (s4->>'eligible_count')::int = 4;
  assert s4->>'recommended_type' = 'median';
  assert (s4->>'recommended_value')::numeric = 3.28;
  assert (s4->>'latest')::numeric = 3.28;
  assert (s4->>'best')::numeric = 3.20;
  assert (s4->>'median')::numeric = 3.28;

  -- Coach WITHOUT confirm_recovery_baseline denied (P34)
  begin
    perform public.recovery_reference_command(jsonb_build_object(
      'operation', 'confirm_reference',
      'episode_id', current_setting('test.ref_ep')::uuid,
      'protocol_code', 'sprint_20m', 'metric_code', 'time', 'method', 'timing_gate',
      'selected_type', 'median'
    ));
    raise exception 'coach without confirm_recovery_baseline should be denied';
  exception when sqlstate 'PT403' then null; end;
end $$;

-- Admin grants confirm_recovery_baseline to coach
select set_config('request.jwt.claim.sub', :'ref_admin', true);
select public.staff_permission_command(jsonb_build_object(
  'operation', 'set_actions',
  'assignment_id', :'coach_asgn',
  'actions', jsonb_build_array('entry', 'finalize', 'confirm_recovery_baseline'),
  'reason', 'Baseline confirmation authority'
)) as _grant_base \gset

-- Coach confirms recommended median (rev 1), fails override without reason, succeeds with reason (rev 2)
select set_config('request.jwt.claim.sub', :'ref_coach', true);
do $$
declare
  c1 jsonb;
  c2 jsonb;
  v_ep uuid := current_setting('test.ref_ep')::uuid;
begin
  c1 := public.recovery_reference_command(jsonb_build_object(
    'operation', 'confirm_reference',
    'episode_id', v_ep,
    'protocol_code', 'sprint_20m', 'metric_code', 'time', 'method', 'timing_gate',
    'selected_type', 'median'
  ));
  assert (c1->>'revision_number')::int = 1;
  assert (c1->>'confirmed_value')::numeric = 3.28;

  begin
    perform public.recovery_reference_command(jsonb_build_object(
      'operation', 'confirm_reference',
      'episode_id', v_ep,
      'protocol_code', 'sprint_20m', 'metric_code', 'time', 'method', 'timing_gate',
      'selected_type', 'best'
    ));
    raise exception 'override without reason should fail';
  exception when sqlstate 'PT422' then null; end;

  c2 := public.recovery_reference_command(jsonb_build_object(
    'operation', 'confirm_reference',
    'episode_id', v_ep,
    'protocol_code', 'sprint_20m', 'metric_code', 'time', 'method', 'timing_gate',
    'selected_type', 'best',
    'override_reason', 'Pre-season peak represents target match speed'
  ));
  assert (c2->>'revision_number')::int = 2;
  assert (c2->>'confirmed_value')::numeric = 3.20;
end $$;
reset role;

-- Later retest leaves confirmed reference unchanged (P33)
insert into ams_private.performance_results
  (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified, verified_at)
  values (:'ref_org', :'ref_ath', :'ref_enr', date '2026-09-10', 'sprint_20m', 'time', 3.15, 's', 'timing_gate', true, now());

-- Historical reference rows cannot be deleted or mutated
do $$ begin
  begin
    delete from ams_private.recovery_references where episode_id = current_setting('test.ref_ep')::uuid;
    raise exception 'deleting reference history should fail';
  exception when sqlstate 'PT409' then null; end;
end $$;

set local role authenticated;
select set_config('request.jwt.claim.sub', :'ref_coach', true);
do $$
declare hist jsonb;
begin
  hist := public.recovery_reference_command(jsonb_build_object(
    'operation', 'get_reference_history',
    'episode_id', current_setting('test.ref_ep')::uuid,
    'protocol_code', 'sprint_20m', 'metric_code', 'time', 'method', 'timing_gate'
  ));
  assert (hist->'current'->>'revision_number')::int = 2;
  assert (hist->'current'->>'confirmed_value')::numeric = 3.20;
  assert jsonb_array_length(hist->'revisions') = 2;
end $$;

-- Revoking confirm_recovery_baseline takes effect immediately (P34)
select set_config('request.jwt.claim.sub', :'ref_admin', true);
select public.staff_permission_command(jsonb_build_object(
  'operation', 'reset_to_default',
  'assignment_id', :'coach_asgn',
  'reason', 'Revoke baseline confirmation'
)) as _revoke_base \gset

select set_config('request.jwt.claim.sub', :'ref_coach', true);
do $$ begin
  begin
    perform public.recovery_reference_command(jsonb_build_object(
      'operation', 'confirm_reference',
      'episode_id', current_setting('test.ref_ep')::uuid,
      'protocol_code', 'sprint_20m', 'metric_code', 'time', 'method', 'timing_gate',
      'selected_type', 'median'
    ));
    raise exception 'revoked coach should be denied immediately';
  exception when sqlstate 'PT403' then null; end;
end $$;

reset role;
rollback to savepoint stage7_3;
release savepoint stage7_3;
