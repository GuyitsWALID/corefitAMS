-- Stage 7.2 tests: episode-specific restrictions, conditional recovery testing,
-- recovery gap math, clearance authority separation, and restricted detail concealment (P31, P32, P34, P68).
savepoint stage7_2;

-- Privilege & default template checks
select pg_temp.check_access(not has_function_privilege('anon', 'public.recovery_command(jsonb)', 'execute'));
select pg_temp.check_access(has_function_privilege('authenticated', 'public.recovery_command(jsonb)', 'execute'));
select pg_temp.check_access(not has_function_privilege('authenticated', 'ams_private.is_athlete_restricted(uuid,uuid,uuid)', 'execute'));
select pg_temp.check_access(not exists (
  select 1 from ams_private.role_templates where 'record_clearance' = any(default_actions)
));

-- Setup org, branch, staff roles, athlete, protocols, and verified results
insert into auth.users (id, email, email_confirmed_at) values
  (gen_random_uuid(), 'rec-admin@example.invalid', now()),
  (gen_random_uuid(), 'rec-bm@example.invalid', now()),
  (gen_random_uuid(), 'rec-hc@example.invalid', now()),
  (gen_random_uuid(), 'rec-pc@example.invalid', now()),
  (gen_random_uuid(), 'rec-out@example.invalid', now());

select id as rec_admin from auth.users where email = 'rec-admin@example.invalid' \gset
select id as rec_bm from auth.users where email = 'rec-bm@example.invalid' \gset
select id as rec_hc from auth.users where email = 'rec-hc@example.invalid' \gset
select id as rec_pc from auth.users where email = 'rec-pc@example.invalid' \gset
select id as rec_out from auth.users where email = 'rec-out@example.invalid' \gset

insert into auth.sessions (id, user_id) values
  (:'rec_admin', :'rec_admin'),
  (:'rec_bm', :'rec_bm'),
  (:'rec_hc', :'rec_hc'),
  (:'rec_pc', :'rec_pc'),
  (:'rec_out', :'rec_out');

insert into ams_private.organizations (name, org_type) values ('Recovery Academy', 'academy') returning id as rec_org \gset
insert into ams_private.organizations (name, org_type) values ('Outside Rec Org', 'academy') returning id as rec_other_org \gset
insert into ams_private.branches (organization_id, name) values (:'rec_org', 'Main Branch') returning id as rec_br \gset
update ams_private.organizations set default_branch_id = :'rec_br' where id = :'rec_org';

insert into ams_private.staff_assignments (user_id, organization_id, role, actions)
  values (:'rec_admin', :'rec_org', 'organization_administrator', array['entry','finalize','register_athletes','manage_invitations']);
insert into ams_private.staff_assignments (user_id, organization_id, branch_id, role, actions)
  values (:'rec_bm', :'rec_org', :'rec_br', 'branch_manager', array['entry']);
insert into ams_private.staff_assignments (user_id, organization_id, branch_id, role, actions)
  values (:'rec_hc', :'rec_org', :'rec_br', 'head_coach', array['entry','finalize']) returning id as hc_asgn \gset
insert into ams_private.staff_assignments (user_id, organization_id, branch_id, role, actions)
  values (:'rec_pc', :'rec_org', :'rec_br', 'performance_coach', array['entry']) returning id as pc_asgn \gset
insert into ams_private.staff_assignments (user_id, organization_id, role, actions)
  values (:'rec_out', :'rec_other_org', 'organization_administrator', array['entry']);

insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
  values ('AMS-REC7201', 'Dawit', 'Kebede', 'Tadesse', date '2008-03-12', 'verified', 'photos/rec72.jpg') returning id as rec_ath \gset

insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status)
  values (:'rec_org', :'rec_ath', :'rec_ath', 'active') returning id as rec_enr \gset
insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary)
  values (:'rec_org', :'rec_enr', :'rec_br', true);

-- Protocols for testing category/protocol restrictions and conditional recovery protocols
insert into ams_private.protocols (scope, organization_id, source_key, category, name_en, name_am, created_by)
  values ('local', :'rec_org', 'sprint_20m', 'speed', '20m Sprint', '20m Sprint AM', :'rec_admin') returning id as p_sprint \gset
insert into ams_private.protocol_versions (protocol_id, version_number, status, purpose, apparatus, measurement_method, scoring_rule, improvement_direction, designated_metric, instructions_en, instructions_am)
  values (:'p_sprint', 1, 'published', 'Speed', 'Gates', 'timing_gate', 'minimum', 'lower_is_better', 'time', 'Run 20m', 'Run 20m AM') returning id as pv_sprint \gset

insert into ams_private.protocols (scope, organization_id, source_key, category, name_en, name_am, created_by)
  values ('local', :'rec_org', 'submax_jog', 'speed', 'Submax Recovery Jog', 'Submax Jog AM', :'rec_admin') returning id as p_jog \gset
insert into ams_private.protocol_versions (protocol_id, version_number, status, purpose, apparatus, measurement_method, scoring_rule, improvement_direction, designated_metric, instructions_en, instructions_am)
  values (:'p_jog', 1, 'published', 'Recovery jog', 'Cones', 'stopwatch', 'minimum', 'lower_is_better', 'time', 'Jog easy', 'Jog easy AM') returning id as pv_jog \gset

insert into ams_private.protocols (scope, organization_id, source_key, category, name_en, name_am, created_by)
  values ('local', :'rec_org', 'handgrip_test', 'mobility', 'Handgrip Test', 'Handgrip AM', :'rec_admin') returning id as p_grip \gset
insert into ams_private.protocol_versions (protocol_id, version_number, status, purpose, apparatus, measurement_method, scoring_rule, improvement_direction, designated_metric, instructions_en, instructions_am)
  values (:'p_grip', 1, 'published', 'Grip', 'Dynamometer', 'dynamometer', 'maximum', 'higher_is_better', 'force', 'Squeeze', 'Squeeze AM') returning id as pv_grip \gset

insert into ams_private.protocols (scope, organization_id, source_key, category, name_en, name_am, created_by)
  values ('local', :'rec_org', 'broad_jump', 'power', 'Standing Broad Jump', 'Broad Jump AM', :'rec_admin') returning id as p_jump \gset
insert into ams_private.protocol_versions (protocol_id, version_number, status, purpose, apparatus, measurement_method, scoring_rule, improvement_direction, designated_metric, instructions_en, instructions_am)
  values (:'p_jump', 1, 'published', 'Power', 'Tape', 'tape', 'maximum', 'higher_is_better', 'distance', 'Jump far', 'Jump far AM') returning id as pv_jump \gset

-- Verified performance results for gap math (P31)
insert into ams_private.performance_results
  (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified, verified_at)
  values (:'rec_org', :'rec_ath', :'rec_enr', date '2026-09-01', 'sprint_20m', 'time', 3.85, 's', 'timing_gate', true, now())
  returning id as r_sprint_1 \gset
insert into ams_private.performance_results
  (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified, verified_at)
  values (:'rec_org', :'rec_ath', :'rec_enr', date '2026-09-15', 'sprint_20m', 'time', 3.35, 's', 'timing_gate', true, now())
  returning id as r_sprint_2 \gset
insert into ams_private.performance_results
  (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified, verified_at)
  values (:'rec_org', :'rec_ath', :'rec_enr', date '2026-09-25', 'sprint_20m', 'time', 3.10, 's', 'timing_gate', true, now())
  returning id as r_sprint_fast \gset
insert into ams_private.performance_results
  (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified, verified_at)
  values (:'rec_org', :'rec_ath', :'rec_enr', date '2026-09-15', 'broad_jump', 'distance', 198, 'cm', 'tape', true, now())
  returning id as r_jump_1 \gset

select set_config('test.rec_enr', :'rec_enr', true);
select set_config('test.r_sprint_1', :'r_sprint_1', true);
select set_config('test.r_sprint_2', :'r_sprint_2', true);
select set_config('test.r_sprint_fast', :'r_sprint_fast', true);
select set_config('test.r_jump_1', :'r_jump_1', true);
select set_config('test.claims', '{"aal":"aal1"}', true);

-- 1. Org admin creates TWO distinct episodes + episode-specific restrictions
set local role authenticated;
select set_config('request.jwt.claim.sub', :'rec_admin', true);

select public.recovery_command(jsonb_build_object(
  'operation', 'create_episode',
  'enrolment_id', :'rec_enr',
  'episode_label', 'Right hamstring strain',
  'body_area', 'hamstring',
  'restricted_details', 'Grade 2 tear confirmed by MRI; avoid max-velocity sprinting.',
  'onset_date', '2026-08-20',
  'review_date', '2026-09-30'
))->>'episode_id' as ep1_id \gset

select public.recovery_command(jsonb_build_object(
  'operation', 'add_restriction',
  'episode_id', :'ep1_id',
  'scope_kind', 'category',
  'target_code', 'speed',
  'reason', 'Hamstring speed restriction',
  'review_date', '2026-09-30',
  'conditional_protocols', jsonb_build_array('submax_jog')
)) as r1_res \gset

select public.recovery_command(jsonb_build_object(
  'operation', 'create_episode',
  'enrolment_id', :'rec_enr',
  'episode_label', 'Left ankle sprain',
  'body_area', 'ankle',
  'restricted_details', 'Lateral ligament sprain; no plyometric jumps.',
  'onset_date', '2026-08-25',
  'review_date', '2026-10-15'
))->>'episode_id' as ep2_id \gset

select public.recovery_command(jsonb_build_object(
  'operation', 'add_restriction',
  'episode_id', :'ep2_id',
  'scope_kind', 'protocol',
  'target_code', 'broad_jump',
  'reason', 'Ankle landing restriction',
  'review_date', '2026-10-15'
)) as r2_res \gset

select set_config('test.ep1_id', :'ep1_id', true);
reset role;

-- Verify restriction scope: sprint_20m blocked, submax_jog conditionally allowed, handgrip_test allowed, broad_jump blocked (P32)
select pg_temp.check_access(ams_private.is_athlete_restricted(:'rec_org', :'rec_ath', :'pv_sprint'));
select pg_temp.check_access(not ams_private.is_athlete_restricted(:'rec_org', :'rec_ath', :'pv_jog'));
select pg_temp.check_access(not ams_private.is_athlete_restricted(:'rec_org', :'rec_ath', :'pv_grip'));
select pg_temp.check_access(ams_private.is_athlete_restricted(:'rec_org', :'rec_ath', :'pv_jump'));

-- 2. Branch Manager sees operational availability ONLY, zero episode details (P68)
set local role authenticated;
select set_config('request.jwt.claim.sub', :'rec_bm', true);
do $$
declare
  avail jsonb;
  v_enr uuid := current_setting('test.rec_enr')::uuid;
begin
  avail := public.recovery_command(jsonb_build_object(
    'operation', 'get_availability',
    'enrolment_id', v_enr
  ));
  assert avail->>'availability_status' = 'restricted';
  assert (avail->>'active_restriction_count')::int = 2;
  assert not (avail::text like '%MRI%');
  assert not (avail::text like '%hamstring%');

  begin
    perform public.recovery_command(jsonb_build_object(
      'operation', 'get_episode_details',
      'enrolment_id', v_enr
    ));
    raise exception 'branch manager should not see restricted episode details';
  exception when sqlstate 'PT403' then null; end;
end $$;

-- 3. Performance Coach without view_restricted_recovery: can see availability & compute gaps, denied episode details (P31, P68)
select set_config('request.jwt.claim.sub', :'rec_pc', true);
do $$
declare
  g1 jsonb;
  g2 jsonb;
  g3 jsonb;
  g_fast jsonb;
  g_incompat jsonb;
  v_enr uuid := current_setting('test.rec_enr')::uuid;
begin
  begin
    perform public.recovery_command(jsonb_build_object(
      'operation', 'get_episode_details',
      'enrolment_id', v_enr
    ));
    raise exception 'coach without view_restricted_recovery should be denied';
  exception when sqlstate 'PT403' then null; end;

  -- Gap math: 3.85s vs 3.20s -> 0.65s slower; 3.35s vs 3.20s -> 0.15s slower
  g1 := public.recovery_command(jsonb_build_object(
    'operation', 'compute_recovery_gap',
    'enrolment_id', v_enr,
    'result_id', current_setting('test.r_sprint_1')::uuid,
    'reference_value', 3.20,
    'higher_is_better', false
  ));
  assert g1->>'status' = 'available';
  assert (g1->>'abs_gap')::numeric = 0.65;
  assert g1->>'gap_direction' = 'slower';
  assert (g1->>'clearance_granted')::boolean = false;

  g2 := public.recovery_command(jsonb_build_object(
    'operation', 'compute_recovery_gap',
    'enrolment_id', v_enr,
    'result_id', current_setting('test.r_sprint_2')::uuid,
    'reference_value', 3.20,
    'higher_is_better', false
  ));
  assert (g2->>'abs_gap')::numeric = 0.15;
  assert g2->>'gap_direction' = 'slower';

  -- Broad jump: 198cm vs 210cm -> 12cm shorter
  g3 := public.recovery_command(jsonb_build_object(
    'operation', 'compute_recovery_gap',
    'enrolment_id', v_enr,
    'result_id', current_setting('test.r_jump_1')::uuid,
    'reference_value', 210,
    'higher_is_better', true
  ));
  assert (g3->>'abs_gap')::numeric = 12;
  assert g3->>'gap_direction' = 'shorter';

  -- Exceeding reference (3.10s vs 3.20s) NEVER lifts restrictions (P34)
  g_fast := public.recovery_command(jsonb_build_object(
    'operation', 'compute_recovery_gap',
    'enrolment_id', v_enr,
    'result_id', current_setting('test.r_sprint_fast')::uuid,
    'reference_value', 3.20,
    'higher_is_better', false
  ));
  assert (g_fast->>'exceeds_reference')::boolean = true;
  assert (g_fast->>'clearance_granted')::boolean = false;
  assert (g_fast->>'active_restrictions')::int = 2;

  -- Incompatible method -> unavailable
  g_incompat := public.recovery_command(jsonb_build_object(
    'operation', 'compute_recovery_gap',
    'enrolment_id', v_enr,
    'result_id', current_setting('test.r_sprint_1')::uuid,
    'reference_value', 3.20,
    'reference_method', 'hand_timed'
  ));
  assert g_incompat->>'status' = 'unavailable';
  assert g_incompat->'gap' = 'null'::jsonb;
end $$;

-- 4. Changing review_date NEVER lifts restrictions; Org Admin & Head Coach WITHOUT record_clearance DENIED (P34)
select set_config('request.jwt.claim.sub', :'rec_admin', true);
do $$
declare
  rev jsonb;
  v_ep1 uuid := current_setting('test.ep1_id')::uuid;
begin
  rev := public.recovery_command(jsonb_build_object(
    'operation', 'update_episode_review',
    'episode_id', v_ep1,
    'review_date', '2026-10-05'
  ));
  assert rev->>'status' = 'active';
  assert (rev->>'clearance_granted')::boolean = false;
  assert (rev->>'active_restrictions')::int = 1;

  -- Even org admin without explicit record_clearance is denied
  begin
    perform public.recovery_command(jsonb_build_object(
      'operation', 'record_clearance',
      'episode_id', v_ep1,
      'clearance_source', 'team_physician',
      'effective_date', '2026-09-28'
    ));
    raise exception 'admin without record_clearance should be denied';
  exception when sqlstate 'PT403' then null; end;
end $$;

-- Grant view_restricted_recovery to PC and record_clearance to HC via staff_permission_command
select public.staff_permission_command(jsonb_build_object(
  'operation', 'set_actions',
  'assignment_id', :'pc_asgn',
  'actions', jsonb_build_array('entry', 'view_restricted_recovery'),
  'reason', 'Recovery oversight'
)) as _grant_pc \gset

select public.staff_permission_command(jsonb_build_object(
  'operation', 'set_actions',
  'assignment_id', :'hc_asgn',
  'actions', jsonb_build_array('entry', 'finalize', 'record_clearance'),
  'reason', 'Designated clearance recorder'
)) as _grant_hc \gset

-- PC with view_restricted_recovery can now read full episode details
select set_config('request.jwt.claim.sub', :'rec_pc', true);
do $$
declare
  det jsonb;
begin
  det := public.recovery_command(jsonb_build_object(
    'operation', 'get_episode_details',
    'enrolment_id', current_setting('test.rec_enr')::uuid
  ));
  assert jsonb_array_length(det->'episodes') = 2;
  assert det::text like '%MRI%';
end $$;

-- 5. HC with record_clearance clears Episode 1 ONLY; Episode 2 stays active and restricted (P32, P34)
select set_config('request.jwt.claim.sub', :'rec_hc', true);
do $$
declare
  clr jsonb;
begin
  clr := public.recovery_command(jsonb_build_object(
    'operation', 'record_clearance',
    'episode_id', current_setting('test.ep1_id')::uuid,
    'clearance_source', 'team_physician',
    'effective_date', '2026-09-28',
    'notes', 'Cleared for full sprint load'
  ));
  assert clr->>'status' = 'cleared';
  assert (clr->>'lifted_restrictions')::int = 1;
  assert (clr->>'remaining_active_episodes')::int = 1;
  assert (clr->>'remaining_active_restrictions')::int = 1;
end $$;

-- Outside org denied
select set_config('request.jwt.claim.sub', :'rec_out', true);
do $$ begin
  begin
    perform public.recovery_command(jsonb_build_object(
      'operation', 'get_availability',
      'enrolment_id', current_setting('test.rec_enr')::uuid
    ));
    raise exception 'outside org should be denied';
  exception when sqlstate 'PT403' then null; end;
end $$;

reset role;

-- Verify episode 1 restriction (sprint_20m) is lifted while episode 2 (broad_jump) remains active
select pg_temp.check_access(not ams_private.is_athlete_restricted(:'rec_org', :'rec_ath', :'pv_sprint'));
select pg_temp.check_access(ams_private.is_athlete_restricted(:'rec_org', :'rec_ath', :'pv_jump'));

rollback to savepoint stage7_2;
release savepoint stage7_2;
