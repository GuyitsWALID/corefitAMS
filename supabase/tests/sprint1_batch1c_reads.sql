-- Sprint 1 Batch 1C (18.3–18.4) SQL verification:
-- Verifies pristine empty reads ([]), round-trip writes -> live reads,
-- restricted recovery concealment, sibling isolation, and org/role boundaries
-- across all Batch 1C RPCs.
savepoint sprint1_batch1c_reads;

-- Privilege hygiene
select pg_temp.check_access(not has_function_privilege('anon', 'public.development_plan_command(jsonb)', 'execute'));
select pg_temp.check_access(not has_function_privilege('anon', 'public.recovery_command(jsonb)', 'execute'));
select pg_temp.check_access(not has_function_privilege('anon', 'public.recovery_reference_command(jsonb)', 'execute'));
select pg_temp.check_access(not has_function_privilege('anon', 'public.benchmark_command(jsonb)', 'execute'));
select pg_temp.check_access(not has_function_privilege('anon', 'public.report_export_command(jsonb)', 'execute'));
select pg_temp.check_access(not has_function_privilege('anon', 'public.retention_command(jsonb)', 'execute'));
select pg_temp.check_access(not has_function_privilege('anon', 'public.operational_telemetry_command(jsonb)', 'execute'));
select pg_temp.check_access(not has_function_privilege('anon', 'public.athlete_access_command(jsonb)', 'execute'));
select pg_temp.check_access(not has_function_privilege('authenticated', 'ams_private.development_plan_command(jsonb)', 'execute'));
select pg_temp.check_access(not has_function_privilege('authenticated', 'ams_private.recovery_command(jsonb)', 'execute'));

insert into auth.users (id, email, email_confirmed_at) values
  (gen_random_uuid(), 'b1c-sys@example.invalid', now()),
  (gen_random_uuid(), 'b1c-adm-a@example.invalid', now()),
  (gen_random_uuid(), 'b1c-adm-b@example.invalid', now()),
  (gen_random_uuid(), 'b1c-pc-a@example.invalid', now()),
  (gen_random_uuid(), 'b1c-guard@example.invalid', now());

select id as b1c_sys from auth.users where email = 'b1c-sys@example.invalid' \gset
select id as b1c_adm_a from auth.users where email = 'b1c-adm-a@example.invalid' \gset
select id as b1c_adm_b from auth.users where email = 'b1c-adm-b@example.invalid' \gset
select id as b1c_pc_a from auth.users where email = 'b1c-pc-a@example.invalid' \gset
select id as b1c_guard from auth.users where email = 'b1c-guard@example.invalid' \gset

insert into auth.sessions (id, user_id) values
  (:'b1c_sys', :'b1c_sys'), (:'b1c_adm_a', :'b1c_adm_a'),
  (:'b1c_adm_b', :'b1c_adm_b'), (:'b1c_pc_a', :'b1c_pc_a'), (:'b1c_guard', :'b1c_guard');
insert into auth.mfa_factors (user_id, status, factor_type) values (:'b1c_sys', 'verified', 'totp');

insert into ams_private.platform_assignments (user_id, role) values (:'b1c_sys', 'system_administrator');
insert into ams_private.organizations (name, org_type) values ('B1C Club A', 'academy') returning id as b1c_org_a \gset
insert into ams_private.organizations (name, org_type) values ('B1C Club B', 'academy') returning id as b1c_org_b \gset
insert into ams_private.branches (organization_id, name, district) values (:'b1c_org_a', 'B1C Bole', 'Bole') returning id as b1c_br_a \gset
insert into ams_private.branches (organization_id, name, district) values (:'b1c_org_b', 'B1C Yeka', 'Yeka') returning id as b1c_br_b \gset
update ams_private.organizations set default_branch_id = :'b1c_br_a' where id = :'b1c_org_a';
update ams_private.organizations set default_branch_id = :'b1c_br_b' where id = :'b1c_org_b';

insert into ams_private.staff_assignments (user_id, organization_id, role, actions) values
  (:'b1c_adm_a', :'b1c_org_a', 'organization_administrator', array['entry','finalize','register_athletes','manage_invitations','view_restricted_recovery']),
  (:'b1c_adm_b', :'b1c_org_b', 'organization_administrator', array['entry','finalize','register_athletes','manage_invitations']);
insert into ams_private.staff_assignments (user_id, organization_id, branch_id, role, actions) values
  (:'b1c_pc_a', :'b1c_org_a', :'b1c_br_a', 'performance_coach', array['entry']);

select set_config('test.b1c_org_a', :'b1c_org_a', true);
select set_config('test.b1c_org_b', :'b1c_org_b', true);
select set_config('test.b1c_br_a', :'b1c_br_a', true);

-- 1. Empty reads + round-trip writes -> live reads as Org A Admin
set local role authenticated;
select set_config('request.jwt.claim.sub', :'b1c_adm_a', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
declare
  v_oa uuid := current_setting('test.b1c_org_a')::uuid;
  v_ob uuid := current_setting('test.b1c_org_b')::uuid;
  v_ba uuid := current_setting('test.b1c_br_a')::uuid;
  v_ath jsonb;
  v_ep jsonb;
  v_r jsonb;
begin
  -- Clean empty reads on pristine org
  assert (public.development_plan_command(jsonb_build_object('operation', 'list_plans', 'organization_id', v_oa))->'plans') = '[]'::jsonb;
  assert (public.recovery_command(jsonb_build_object('operation', 'list_episodes', 'organization_id', v_oa))->'episodes') = '[]'::jsonb;
  assert (public.recovery_reference_command(jsonb_build_object('operation', 'list_references', 'organization_id', v_oa))->'references') = '[]'::jsonb;
  assert (public.report_export_command(jsonb_build_object('operation', 'list_templates', 'organization_id', v_oa))->'templates') = '[]'::jsonb;
  assert (public.report_export_command(jsonb_build_object('operation', 'list_exports', 'organization_id', v_oa))->'exports') = '[]'::jsonb;
  assert (public.retention_command(jsonb_build_object('operation', 'list_deletion_requests', 'organization_id', v_oa))->'requests') = '[]'::jsonb;
  assert jsonb_typeof(public.benchmark_command('{"operation":"list_band_versions"}')->'standards') = 'array';

  -- Register athlete, upsert development plan, create recovery episode, save report template, schedule deletion
  v_ath := public.athlete_registry_command(jsonb_build_object(
    'operation', 'register', 'organization_id', v_oa, 'branch_id', v_ba,
    'given_name', 'Sami', 'father_name', 'Girma', 'grandfather_name', 'Alemu',
    'date_of_birth', '2011-05-01', 'photo_ref', 'photos/sami.jpg'
  ));
  perform set_config('test.b1c_ath_id', v_ath->>'athlete_id', true);

  perform public.development_plan_command(jsonb_build_object(
    'operation', 'upsert_plan', 'organization_id', v_oa, 'enrolment_id', v_ath->>'enrolment_id',
    'strengths', 'Speed', 'improvement_areas', 'Endurance', 'recommendations', 'Interval work'
  ));
  v_r := public.development_plan_command(jsonb_build_object('operation', 'list_plans', 'organization_id', v_oa));
  assert jsonb_array_length(v_r->'plans') = 1;

  v_ep := public.recovery_command(jsonb_build_object(
    'operation', 'create_episode', 'organization_id', v_oa, 'enrolment_id', v_ath->>'enrolment_id',
    'episode_label', 'Left Hamstring Grade 1', 'body_area', 'Hamstring',
    'restricted_details', 'Confidential physio notes', 'onset_date', current_date::text
  ));
  v_r := public.recovery_command(jsonb_build_object('operation', 'list_episodes', 'organization_id', v_oa));
  assert (v_r->>'restricted_access')::boolean = true;
  assert (v_r->'episodes'->0->>'restricted_details') = 'Confidential physio notes';

  perform public.report_export_command(jsonb_build_object(
    'operation', 'save_template', 'organization_id', v_oa, 'name', 'B1C Full Report',
    'sections', jsonb_build_array('profile', 'assessments', 'recovery_summary')
  ));
  v_r := public.report_export_command(jsonb_build_object('operation', 'list_templates', 'organization_id', v_oa));
  assert jsonb_array_length(v_r->'templates') = 1;

  perform public.retention_command(jsonb_build_object(
    'operation', 'schedule_deletion', 'organization_id', v_oa,
    'category', 'soft_deleted_records', 'target_table', 'athletes', 'target_id', gen_random_uuid()
  ));
  v_r := public.retention_command(jsonb_build_object('operation', 'list_deletion_requests', 'organization_id', v_oa));
  assert jsonb_array_length(v_r->'requests') = 1;

  -- Cross-org & SysAdmin-only denials
  begin
    perform public.development_plan_command(jsonb_build_object('operation', 'list_plans', 'organization_id', v_ob));
    raise exception 'cross-org list_plans allowed';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.operational_telemetry_command('{"operation":"get_release_readiness"}');
    raise exception 'org admin accessed get_release_readiness';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.government_privacy_command('{"operation":"get_policy"}');
    raise exception 'org admin accessed government_privacy get_policy';
  exception when sqlstate 'PT403' then null; end;
end $$;
reset role;

-- 2. Performance Coach WITHOUT view_restricted_recovery sees concealed episode details and denied retention queue
set local role authenticated;
select set_config('request.jwt.claim.sub', :'b1c_pc_a', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
declare
  v_oa uuid := current_setting('test.b1c_org_a')::uuid;
  v_r jsonb;
begin
  v_r := public.recovery_command(jsonb_build_object('operation', 'list_episodes', 'organization_id', v_oa));
  assert (v_r->>'restricted_access')::boolean = false;
  assert (v_r->'episodes'->0->>'restricted_details') is null;
  assert (v_r->'episodes'->0->>'body_area') is null;

  begin
    perform public.retention_command(jsonb_build_object('operation', 'list_deletion_requests', 'organization_id', v_oa));
    raise exception 'coach accessed list_deletion_requests';
  exception when sqlstate 'PT403' then null; end;
end $$;
reset role;

-- 3. SysAdmin AAL2 reads get_policy, get_release_readiness, platform-wide list_deletion_requests
set local role authenticated;
select set_config('request.jwt.claim.sub', :'b1c_sys', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
do $$
declare
  v_pol jsonb;
  v_ready jsonb;
  v_ret jsonb;
begin
  v_pol := public.government_privacy_command('{"operation":"get_policy"}');
  assert (v_pol->>'minimum_threshold')::int = 10;
  assert (v_pol->>'complementary_suppression')::boolean = true;

  v_ready := public.operational_telemetry_command('{"operation":"get_release_readiness"}');
  assert (v_ready->>'rls_coverage_pct')::numeric = 100.0;
  assert (v_ready->>'pii_free_enforced')::boolean = true;

  v_ret := public.retention_command('{"operation":"list_deletion_requests"}');
  assert jsonb_array_length(v_ret->'requests') >= 1;
end $$;
reset role;

-- 4. Phase 2 Guardian get_access_status returns clean empty [] before binding
set local role authenticated;
select set_config('request.jwt.claim.sub', :'b1c_guard', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
declare v_st jsonb;
begin
  v_st := public.athlete_access_command('{"operation":"get_access_status"}');
  assert v_st->'bindings' = '[]'::jsonb;
  assert v_st->'requests' = '[]'::jsonb;
end $$;
reset role;

rollback to sprint1_batch1c_reads;
