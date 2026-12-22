-- Sprint 1 Batch 1A (18.1) SQL verification:
-- Verifies pristine empty reads ([]), confirmed round-trip writes -> live reads,
-- and strict org/branch/role isolation across all 6 Stage 4 RPCs.
savepoint sprint1_batch1a_reads;

-- Privilege hygiene
select pg_temp.check_access(not has_function_privilege('anon', 'public.athlete_registry_command(jsonb)', 'execute'));
select pg_temp.check_access(not has_function_privilege('anon', 'public.identity_resolution_command(jsonb)', 'execute'));
select pg_temp.check_access(not has_function_privilege('anon', 'public.consent_evidence_command(jsonb)', 'execute'));
select pg_temp.check_access(not has_function_privilege('anon', 'public.transfer_command(jsonb)', 'execute'));
select pg_temp.check_access(not has_function_privilege('anon', 'public.roster_import_command(jsonb)', 'execute'));
select pg_temp.check_access(not has_function_privilege('anon', 'public.historical_import_command(jsonb)', 'execute'));
select pg_temp.check_access(not has_function_privilege('authenticated', 'ams_private.identity_resolution_command(jsonb)', 'execute'));
select pg_temp.check_access(not has_function_privilege('authenticated', 'ams_private.transfer_command(jsonb)', 'execute'));

insert into auth.users (id, email, email_confirmed_at) values
  (gen_random_uuid(), 'b1a-sys@example.invalid', now()),
  (gen_random_uuid(), 'b1a-adm-a@example.invalid', now()),
  (gen_random_uuid(), 'b1a-adm-b@example.invalid', now()),
  (gen_random_uuid(), 'b1a-pc-a@example.invalid', now());

select id as b1a_sys from auth.users where email = 'b1a-sys@example.invalid' \gset
select id as b1a_adm_a from auth.users where email = 'b1a-adm-a@example.invalid' \gset
select id as b1a_adm_b from auth.users where email = 'b1a-adm-b@example.invalid' \gset
select id as b1a_pc_a from auth.users where email = 'b1a-pc-a@example.invalid' \gset

insert into auth.sessions (id, user_id) values
  (:'b1a_sys', :'b1a_sys'), (:'b1a_adm_a', :'b1a_adm_a'),
  (:'b1a_adm_b', :'b1a_adm_b'), (:'b1a_pc_a', :'b1a_pc_a');
insert into auth.mfa_factors (user_id, status, factor_type) values (:'b1a_sys', 'verified', 'totp');

insert into ams_private.platform_assignments (user_id, role) values (:'b1a_sys', 'system_administrator');
insert into ams_private.organizations (name, org_type) values ('B1A Club A', 'academy') returning id as b1a_org_a \gset
insert into ams_private.organizations (name, org_type) values ('B1A Club B', 'academy') returning id as b1a_org_b \gset
insert into ams_private.branches (organization_id, name, district) values (:'b1a_org_a', 'B1A Bole', 'Bole') returning id as b1a_br_a \gset
insert into ams_private.branches (organization_id, name, district) values (:'b1a_org_b', 'B1A Yeka', 'Yeka') returning id as b1a_br_b \gset
update ams_private.organizations set default_branch_id = :'b1a_br_a' where id = :'b1a_org_a';
update ams_private.organizations set default_branch_id = :'b1a_br_b' where id = :'b1a_org_b';

insert into ams_private.staff_assignments (user_id, organization_id, role, actions) values
  (:'b1a_adm_a', :'b1a_org_a', 'organization_administrator', array['entry','finalize','register_athletes','manage_invitations']),
  (:'b1a_adm_b', :'b1a_org_b', 'organization_administrator', array['entry','finalize','register_athletes','manage_invitations']);
insert into ams_private.staff_assignments (user_id, organization_id, branch_id, role, actions) values
  (:'b1a_pc_a', :'b1a_org_a', :'b1a_br_a', 'performance_coach', array['entry']);

select set_config('test.b1a_org_a', :'b1a_org_a', true);
select set_config('test.b1a_org_b', :'b1a_org_b', true);
select set_config('test.b1a_br_a', :'b1a_br_a', true);
select set_config('test.b1a_br_b', :'b1a_br_b', true);

-- 1. Pristine empty reads ([]) across all 6 RPCs as Org A Admin, then round-trip writes -> live reads
set local role authenticated;
select set_config('request.jwt.claim.sub', :'b1a_adm_a', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
declare
  v_oa uuid := current_setting('test.b1a_org_a')::uuid;
  v_ob uuid := current_setting('test.b1a_org_b')::uuid;
  v_ba uuid := current_setting('test.b1a_br_a')::uuid;
  v_r jsonb;
  v_ath jsonb;
  v_ath_id uuid;
  v_enr_id uuid;
  v_ams text;
  v_batch jsonb;
  v_hbatch jsonb;
begin
  -- Empty reads on pristine org
  assert (public.athlete_registry_command(jsonb_build_object('operation', 'list_roster', 'organization_id', v_oa))->'athletes') = '[]'::jsonb;
  assert (public.identity_resolution_command(jsonb_build_object('operation', 'list_cases', 'organization_id', v_oa))->'cases') = '[]'::jsonb;
  assert (public.consent_evidence_command(jsonb_build_object('operation', 'list_consents', 'organization_id', v_oa))->'consents') = '[]'::jsonb;
  assert (public.transfer_command(jsonb_build_object('operation', 'list_transfers', 'organization_id', v_oa))->'transfers') = '[]'::jsonb;
  assert (public.transfer_command(jsonb_build_object('operation', 'list_archived_athletes', 'organization_id', v_oa))->'athletes') = '[]'::jsonb;
  assert (public.roster_import_command(jsonb_build_object('operation', 'list_batches', 'organization_id', v_oa))->'batches') = '[]'::jsonb;
  assert (public.historical_import_command(jsonb_build_object('operation', 'list_batches', 'organization_id', v_oa))->'batches') = '[]'::jsonb;

  -- Register athlete + record consent -> enriched list_roster + list_consents
  v_ath := public.athlete_registry_command(jsonb_build_object(
    'operation', 'register', 'organization_id', v_oa, 'branch_id', v_ba,
    'given_name', 'Dawit', 'father_name', 'Bekele', 'grandfather_name', 'Tadesse',
    'date_of_birth', '2012-04-10', 'photo_ref', 'photos/dawit.jpg'
  ));
  v_ath_id := (v_ath->>'athlete_id')::uuid;
  v_enr_id := (v_ath->>'enrolment_id')::uuid;
  v_ams := v_ath->>'ams_number';

  perform public.consent_evidence_command(jsonb_build_object(
    'operation', 'record_consent', 'organization_id', v_oa, 'athlete_id', v_ath_id,
    'purpose', 'assessment', 'status', 'granted', 'method', 'in_person_guardian',
    'authorized_by_name', 'Bekele Tadesse', 'wording_version', 'v1'
  ));

  v_r := public.athlete_registry_command(jsonb_build_object('operation', 'list_roster', 'organization_id', v_oa));
  assert jsonb_array_length(v_r->'athletes') = 1;
  assert (v_r->'athletes'->0->>'primary_branch_id')::uuid = v_ba;
  assert (v_r->'athletes'->0->>'primary_branch_name') = 'B1A Bole';
  assert (v_r->'athletes'->0->>'assessment_consent_active')::boolean = true;

  v_r := public.consent_evidence_command(jsonb_build_object('operation', 'list_consents', 'organization_id', v_oa, 'athlete_id', v_ath_id));
  assert jsonb_array_length(v_r->'consents') = 1;

  -- Stage roster import batch -> list_batches returns it with counts + rows
  v_batch := public.roster_import_command(jsonb_build_object(
    'operation', 'stage_batch', 'organization_id', v_oa, 'request_id', gen_random_uuid(),
    'rows', jsonb_build_array(jsonb_build_object(
      'row_number', 1, 'given_name', 'Hanna', 'father_name', 'Mekonnen', 'grandfather_name', 'Girma',
      'date_of_birth', '2011-05-05', 'branch_id', v_ba, 'photo_ref', 'photos/hanna.jpg', 'consent_recorded', true
    ))
  ));
  v_r := public.roster_import_command(jsonb_build_object('operation', 'list_batches', 'organization_id', v_oa));
  assert jsonb_array_length(v_r->'batches') = 1;
  assert (v_r->'batches'->0->'counts'->>'ready')::int = 1;

  -- Stage historical import batch -> list_batches returns it with counts + rows
  v_hbatch := public.historical_import_command(jsonb_build_object(
    'operation', 'stage_batch', 'organization_id', v_oa, 'request_id', gen_random_uuid(),
    'source_label', '2025 Sheet',
    'rows', jsonb_build_array(jsonb_build_object(
      'row_number', 1, 'ams_number', v_ams, 'assessment_date', '2025-10-01',
      'original_test_label', '30m Sprint', 'protocol_code', 'sprint_30m', 'metric_code', 'time',
      'measured_value', 4.75, 'unit', 's', 'method', 'stopwatch'
    ))
  ));
  v_r := public.historical_import_command(jsonb_build_object('operation', 'list_batches', 'organization_id', v_oa));
  assert jsonb_array_length(v_r->'batches') = 1;
  assert (v_r->'batches'->0->'counts'->>'ready')::int = 1;

  -- Cross-org read denials
  begin
    perform public.athlete_registry_command(jsonb_build_object('operation', 'list_roster', 'organization_id', v_ob));
    raise exception 'cross-org list_roster allowed';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.identity_resolution_command(jsonb_build_object('operation', 'list_cases', 'organization_id', v_ob));
    raise exception 'cross-org list_cases allowed';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.transfer_command(jsonb_build_object('operation', 'list_transfers', 'organization_id', v_ob));
    raise exception 'cross-org list_transfers allowed';
  exception when sqlstate 'PT403' then null; end;
end $$;
reset role;

-- 2. Performance Coach can read scoped list_roster & list_consents, but denied admin-only list_cases/list_transfers/list_batches
set local role authenticated;
select set_config('request.jwt.claim.sub', :'b1a_pc_a', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
declare
  v_oa uuid := current_setting('test.b1a_org_a')::uuid;
begin
  assert jsonb_array_length(public.athlete_registry_command(jsonb_build_object('operation', 'list_roster', 'organization_id', v_oa))->'athletes') = 1;
  assert jsonb_array_length(public.consent_evidence_command(jsonb_build_object('operation', 'list_consents', 'organization_id', v_oa))->'consents') = 1;

  begin
    perform public.identity_resolution_command(jsonb_build_object('operation', 'list_cases', 'organization_id', v_oa));
    raise exception 'performance_coach accessed list_cases';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.transfer_command(jsonb_build_object('operation', 'list_transfers', 'organization_id', v_oa));
    raise exception 'performance_coach accessed list_transfers';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.roster_import_command(jsonb_build_object('operation', 'list_batches', 'organization_id', v_oa));
    raise exception 'performance_coach accessed roster list_batches';
  exception when sqlstate 'PT403' then null; end;
end $$;
reset role;

-- 3. SysAdmin AAL2 can call platform-wide list_cases & list_transfers without organization_id
set local role authenticated;
select set_config('request.jwt.claim.sub', :'b1a_sys', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
do $$
declare
  v_c jsonb;
  v_t jsonb;
begin
  v_c := public.identity_resolution_command('{"operation":"list_cases"}');
  assert jsonb_typeof(v_c->'cases') = 'array' and jsonb_typeof(v_c->'merges') = 'array';

  v_t := public.transfer_command('{"operation":"list_transfers"}');
  assert jsonb_typeof(v_t->'transfers') = 'array' and (v_t->>'transfer_response_hours')::int >= 24;
end $$;
reset role;

rollback to sprint1_batch1a_reads;
