-- Regression suite for PR-1 (20261229000100_auth_helpers_mfa_and_admin_lock.sql):
-- Verifies non-empty action denial, stripped org-admin escalation denial, upload
-- permission enforcement, MFA aal2 enforcement across all 6 previously bypassed RPCs,
-- and last_org_admin guard on set_actions empty array.
savepoint pr1_auth_mfa_admin_lock;

insert into auth.users (id, email, email_confirmed_at) values
  (gen_random_uuid(), 'pr1-admin@example.invalid', now()),
  (gen_random_uuid(), 'pr1-stripped@example.invalid', now()),
  (gen_random_uuid(), 'pr1-zero-coach@example.invalid', now()),
  (gen_random_uuid(), 'pr1-entry-coach@example.invalid', now()),
  (gen_random_uuid(), 'pr1-mfa-user@example.invalid', now());

select id as pr1_admin from auth.users where email = 'pr1-admin@example.invalid' \gset
select id as pr1_stripped from auth.users where email = 'pr1-stripped@example.invalid' \gset
select id as pr1_zero from auth.users where email = 'pr1-zero-coach@example.invalid' \gset
select id as pr1_entry from auth.users where email = 'pr1-entry-coach@example.invalid' \gset
select id as pr1_mfa from auth.users where email = 'pr1-mfa-user@example.invalid' \gset

insert into auth.sessions (id, user_id) values
  (:'pr1_admin', :'pr1_admin'),
  (:'pr1_stripped', :'pr1_stripped'),
  (:'pr1_zero', :'pr1_zero'),
  (:'pr1_entry', :'pr1_entry'),
  (:'pr1_mfa', :'pr1_mfa');
insert into auth.mfa_factors (user_id, status, factor_type)
  values (:'pr1_mfa', 'verified', 'totp');

insert into ams_private.organizations (name, org_type) values ('PR1 Security Club', 'academy') returning id as pr1_org \gset
insert into ams_private.branches (organization_id, name, district) values (:'pr1_org', 'PR1 Main', 'Bole') returning id as pr1_br \gset
update ams_private.organizations set default_branch_id = :'pr1_br' where id = :'pr1_org';

insert into ams_private.staff_assignments (user_id, organization_id, role, actions)
  values (:'pr1_admin', :'pr1_org', 'organization_administrator', array['entry','finalize','register_athletes','manage_invitations'])
  returning id as pr1_admin_asgn \gset
insert into ams_private.staff_assignments (user_id, organization_id, role, actions)
  values (:'pr1_stripped', :'pr1_org', 'organization_administrator', '{}')
  returning id as pr1_stripped_asgn \gset
insert into ams_private.staff_assignments (user_id, organization_id, branch_id, role, actions)
  values (:'pr1_zero', :'pr1_org', :'pr1_br', 'performance_coach', '{}');
insert into ams_private.staff_assignments (user_id, organization_id, branch_id, role, actions)
  values (:'pr1_entry', :'pr1_org', :'pr1_br', 'performance_coach', array['entry']);

insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
  values ('AMS-PR1-0001', 'Selam', 'Tadesse', 'Bekele', '2012-01-01', 'verified', 'p.jpg')
  returning id as pr1_ath \gset
insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status)
  values (:'pr1_org', :'pr1_ath', :'pr1_ath', 'active')
  returning id as pr1_enr \gset
insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary)
  values (:'pr1_org', :'pr1_enr', :'pr1_br', true);
insert into ams_private.athlete_access_bindings (organization_id, athlete_id, user_id, binding_role, verified_by)
  values (:'pr1_org', :'pr1_ath', :'pr1_mfa', 'guardian', :'pr1_admin');

select set_config('test.pr1_org', :'pr1_org', true);
select set_config('test.pr1_ath', :'pr1_ath', true);
select set_config('test.pr1_enr', :'pr1_enr', true);
select set_config('test.pr1_admin', :'pr1_admin', true);
select set_config('test.pr1_admin_asgn', :'pr1_admin_asgn', true);
select set_config('test.pr1_stripped', :'pr1_stripped', true);
select set_config('test.pr1_stripped_asgn', :'pr1_stripped_asgn', true);
select set_config('test.pr1_zero', :'pr1_zero', true);
select set_config('test.pr1_entry', :'pr1_entry', true);
select set_config('test.pr1_mfa', :'pr1_mfa', true);

-- Verify private wrappers are not executable by authenticated/anon/public
select pg_temp.check_access(not has_function_privilege('authenticated', 'ams_private.require_assured(uuid,boolean)', 'execute'));
select pg_temp.check_access(not has_function_privilege('authenticated', 'ams_private.protocol_library_command_v0049(jsonb)', 'execute'));
select pg_temp.check_access(not has_function_privilege('authenticated', 'ams_private.programme_window_command_v0047(jsonb)', 'execute'));

set local role authenticated;

-- 1. Stripped Org Admin (actions='{}') cannot self-escalate via reset_to_default
select set_config('request.jwt.claim.sub', :'pr1_stripped', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
begin
  begin
    perform public.staff_permission_command(jsonb_build_object(
      'operation', 'reset_to_default',
      'assignment_id', current_setting('test.pr1_stripped_asgn')
    ));
    raise exception 'stripped org admin self-escalated';
  exception when sqlstate 'PT403' then null; end;
end $$;

-- 2. Zero-action coach (actions='{}') is denied on list_roster, list_consents, export_report, and prepare_upload
select set_config('request.jwt.claim.sub', :'pr1_zero', true);
do $$
declare
  v_org text := current_setting('test.pr1_org');
  v_ath text := current_setting('test.pr1_ath');
  v_enr text := current_setting('test.pr1_enr');
begin
  begin
    perform public.athlete_registry_command(jsonb_build_object('operation', 'list_roster', 'organization_id', v_org));
    raise exception 'zero-action coach listed roster';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.consent_evidence_command(jsonb_build_object('operation', 'list_consents', 'organization_id', v_org, 'athlete_id', v_ath));
    raise exception 'zero-action coach listed consents';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.report_export_command(jsonb_build_object('operation', 'export_report', 'enrolment_id', v_enr, 'format', 'pdf', 'sections', jsonb_build_array('profile')));
    raise exception 'zero-action coach exported report';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.storage_media_command(jsonb_build_object(
      'operation', 'prepare_upload', 'organization_id', v_org, 'athlete_id', v_ath,
      'purpose', 'photo_replacement', 'mime_type', 'image/jpeg', 'size_bytes', 1024
    ));
    raise exception 'zero-action coach prepared upload';
  exception when sqlstate 'PT403' then null; end;
end $$;

-- 2b. Scoped coach with actions='{entry}' CAN upload photo_replacement and consent_form,
-- while profile_photo still requires register_athletes (per sprint2-storage-exports.md).
select set_config('request.jwt.claim.sub', :'pr1_entry', true);
do $$
declare
  v_org text := current_setting('test.pr1_org');
  v_ath text := current_setting('test.pr1_ath');
  v_res jsonb;
begin
  v_res := public.storage_media_command(jsonb_build_object(
    'operation', 'prepare_upload', 'organization_id', v_org, 'athlete_id', v_ath,
    'purpose', 'photo_replacement', 'mime_type', 'image/jpeg', 'size_bytes', 1024
  ));
  assert (v_res->>'status') = 'pending';

  v_res := public.storage_media_command(jsonb_build_object(
    'operation', 'prepare_upload', 'organization_id', v_org, 'athlete_id', v_ath,
    'purpose', 'consent_form', 'mime_type', 'application/pdf', 'size_bytes', 2048
  ));
  assert (v_res->>'status') = 'pending';

  begin
    perform public.storage_media_command(jsonb_build_object(
      'operation', 'prepare_upload', 'organization_id', v_org, 'athlete_id', v_ath,
      'purpose', 'profile_photo', 'mime_type', 'image/jpeg', 'size_bytes', 1024
    ));
    raise exception 'entry-only coach uploaded profile_photo without register_athletes';
  exception when sqlstate 'PT403' then null; end;
end $$;

-- 3. Active sole org admin cannot strip their own actions to '{}' (last_org_admin guard)
select set_config('request.jwt.claim.sub', :'pr1_admin', true);
do $$
begin
  begin
    perform public.staff_permission_command(jsonb_build_object(
      'operation', 'set_actions',
      'assignment_id', current_setting('test.pr1_admin_asgn'),
      'actions', '[]'::jsonb
    ));
    raise exception 'sole org admin stripped own actions to empty';
  exception when sqlstate 'PT409' then
    assert sqlerrm = 'last_org_admin';
  end;
end $$;

-- 4. MFA-enrolled user at AAL1 is denied with PT403 mfa_required across all 6 previously bypassed RPCs
select set_config('request.jwt.claim.sub', :'pr1_mfa', true);
select set_config('test.claims', '{"aal":"aal1","amr":[{"method":"password"}]}', true);
do $$
begin
  begin
    perform public.athlete_access_command('{"operation":"get_access_status"}'::jsonb);
    raise exception 'get_access_status bypassed aal2';
  exception when sqlstate 'PT403' then assert sqlerrm = 'mfa_required'; end;

  begin
    perform public.benchmark_command('{"operation":"list_band_versions"}'::jsonb);
    raise exception 'list_band_versions bypassed aal2';
  exception when sqlstate 'PT403' then assert sqlerrm = 'mfa_required'; end;

  begin
    perform public.retention_command('{"operation":"list_policies"}'::jsonb);
    raise exception 'list_policies bypassed aal2';
  exception when sqlstate 'PT403' then assert sqlerrm = 'mfa_required'; end;

  begin
    perform public.staff_permission_command('{"operation":"list_templates"}'::jsonb);
    raise exception 'list_templates bypassed aal2';
  exception when sqlstate 'PT403' then assert sqlerrm = 'mfa_required'; end;

  begin
    perform public.protocol_library_command('{"operation":"list_catalogue"}'::jsonb);
    raise exception 'list_catalogue bypassed aal2';
  exception when sqlstate 'PT403' then assert sqlerrm = 'mfa_required'; end;

  begin
    perform public.programme_window_command('{"operation":"list_releases"}'::jsonb);
    raise exception 'list_releases bypassed aal2';
  exception when sqlstate 'PT403' then assert sqlerrm = 'mfa_required'; end;
end $$;

-- 5. Same MFA-enrolled user succeeds once verified at AAL2 with TOTP
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
do $$
begin
  assert jsonb_array_length(public.athlete_access_command('{"operation":"get_access_status"}'::jsonb)->'bindings') = 1;
  assert jsonb_array_length(public.staff_permission_command('{"operation":"list_templates"}'::jsonb)->'templates') >= 4;
  assert jsonb_array_length(public.retention_command('{"operation":"list_policies"}'::jsonb)->'policies') >= 5;
end $$;

reset role;
rollback to savepoint pr1_auth_mfa_admin_lock;
