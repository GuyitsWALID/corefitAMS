-- Regression suite for PR-2 (20261229000200_tenant_isolation_merges_results_recovery.sql):
-- Verifies Findings 1, 2, and 5 plus Astra review hardening across identity_resolution_command,
-- recovery_command, development_plan_command, transfer_command, and report_export_command.
savepoint pr2_tenant_isolation;

insert into auth.users(id, email, email_confirmed_at) values
  (gen_random_uuid(), 'pr2-adma1@example.invalid', now()),
  (gen_random_uuid(), 'pr2-adma2@example.invalid', now()),
  (gen_random_uuid(), 'pr2-hc-br1@example.invalid', now()),
  (gen_random_uuid(), 'pr2-hc-br2@example.invalid', now()),
  (gen_random_uuid(), 'pr2-pc-br2@example.invalid', now()),
  (gen_random_uuid(), 'pr2-mix-bm@example.invalid', now()),
  (gen_random_uuid(), 'pr2-admb@example.invalid', now()),
  (gen_random_uuid(), 'pr2-admc@example.invalid', now()),
  (gen_random_uuid(), 'pr2-sys1@example.invalid', now()),
  (gen_random_uuid(), 'pr2-sys2@example.invalid', now());

select id as p2_adma1 from auth.users where email = 'pr2-adma1@example.invalid' \gset
select id as p2_adma2 from auth.users where email = 'pr2-adma2@example.invalid' \gset
select id as p2_hc1 from auth.users where email = 'pr2-hc-br1@example.invalid' \gset
select id as p2_hc2 from auth.users where email = 'pr2-hc-br2@example.invalid' \gset
select id as p2_pc2 from auth.users where email = 'pr2-pc-br2@example.invalid' \gset
select id as p2_mixbm from auth.users where email = 'pr2-mix-bm@example.invalid' \gset
select id as p2_admb from auth.users where email = 'pr2-admb@example.invalid' \gset
select id as p2_admc from auth.users where email = 'pr2-admc@example.invalid' \gset
select id as p2_sys1 from auth.users where email = 'pr2-sys1@example.invalid' \gset
select id as p2_sys2 from auth.users where email = 'pr2-sys2@example.invalid' \gset

insert into auth.sessions(id, user_id) values
  (:'p2_adma1', :'p2_adma1'), (:'p2_adma2', :'p2_adma2'),
  (:'p2_hc1', :'p2_hc1'), (:'p2_hc2', :'p2_hc2'), (:'p2_pc2', :'p2_pc2'),
  (:'p2_mixbm', :'p2_mixbm'), (:'p2_admb', :'p2_admb'), (:'p2_admc', :'p2_admc'),
  (:'p2_sys1', :'p2_sys1'), (:'p2_sys2', :'p2_sys2');

insert into auth.mfa_factors(user_id, status, factor_type) values
  (:'p2_sys1', 'verified', 'totp'),
  (:'p2_sys2', 'verified', 'totp');

insert into ams_private.platform_assignments(user_id, role) values
  (:'p2_sys1', 'system_administrator'),
  (:'p2_sys2', 'system_administrator');

insert into ams_private.organizations(name) values ('PR2 Org A') returning id as p2_orga \gset
insert into ams_private.organizations(name) values ('PR2 Org B') returning id as p2_orgb \gset
insert into ams_private.organizations(name) values ('PR2 Org C') returning id as p2_orgc \gset

insert into ams_private.branches(organization_id, name) values (:'p2_orga', 'A Br1') returning id as p2_abr1 \gset
insert into ams_private.branches(organization_id, name) values (:'p2_orga', 'A Br2') returning id as p2_abr2 \gset
insert into ams_private.branches(organization_id, name) values (:'p2_orgb', 'B Main') returning id as p2_bbr \gset
insert into ams_private.branches(organization_id, name) values (:'p2_orgc', 'C Main') returning id as p2_cbr \gset
update ams_private.organizations set default_branch_id = :'p2_abr1' where id = :'p2_orga';
update ams_private.organizations set default_branch_id = :'p2_bbr' where id = :'p2_orgb';
update ams_private.organizations set default_branch_id = :'p2_cbr' where id = :'p2_orgc';

-- Org Admin A1/A2 do NOT hold view_restricted_recovery.
-- hc1 holds view_restricted_recovery on Br1; hc2 holds view_restricted_recovery on Br2.
-- mixbm has active entry on Br1 and EMPTY-action branch_manager on Br2.
insert into ams_private.staff_assignments(user_id, organization_id, branch_id, role, actions) values
  (:'p2_adma1', :'p2_orga', null, 'organization_administrator', array['entry','finalize','register_athletes','manage_invitations']),
  (:'p2_adma2', :'p2_orga', null, 'organization_administrator', array['entry','finalize','register_athletes','manage_invitations']),
  (:'p2_hc1', :'p2_orga', :'p2_abr1', 'head_coach', array['entry','finalize','view_restricted_recovery','manage_restrictions']),
  (:'p2_hc2', :'p2_orga', :'p2_abr2', 'head_coach', array['entry','finalize','view_restricted_recovery','manage_restrictions']),
  (:'p2_pc2', :'p2_orga', :'p2_abr2', 'performance_coach', array['entry']),
  (:'p2_mixbm', :'p2_orga', :'p2_abr1', 'branch_manager', array['entry']),
  (:'p2_mixbm', :'p2_orga', :'p2_abr2', 'branch_manager', '{}'),
  (:'p2_admb', :'p2_orgb', null, 'organization_administrator', array['entry','finalize','register_athletes','manage_invitations']),
  (:'p2_admc', :'p2_orgc', null, 'organization_administrator', array['entry','finalize','register_athletes','manage_invitations']);

-- Athletes:
-- ath_a: active in Org A (multi-branch Br1 primary + Br2 secondary) + active in Org B (NO sharing grant)
-- ath_a_dup1 & ath_a_dup2: active ONLY in Org A Br1 (for positive same-org merge + reversal)
-- ath_b: ONLY in Org B (also for SysAdmin cross-org merge + reversal)
-- ath_ended: ended enrolment in Org A Br1 (must NOT be mergeable by local admin and NOT readable via history grant)
-- ath_grant: active in Org A Br1 + active history_grant from Org B + prior ended Org A enrolment
insert into ams_private.athletes(ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
  values ('AMS-PR2-A', 'Abel', 'Kebede', 'Tadesse', '2010-01-01', 'verified', 'p.jpg') returning id as p2_atha \gset
insert into ams_private.athletes(ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
  values ('AMS-PR2-D1', 'DupOne', 'Local', 'Same', '2010-01-05', 'verified', 'p.jpg') returning id as p2_athd1 \gset
insert into ams_private.athletes(ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
  values ('AMS-PR2-D2', 'DupTwo', 'Local', 'Same', '2010-01-05', 'verified', 'p.jpg') returning id as p2_athd2 \gset
insert into ams_private.athletes(ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
  values ('AMS-PR2-B', 'SecretOrgB', 'Victim', 'Name', '2010-02-02', 'verified', 'p.jpg') returning id as p2_athb \gset
insert into ams_private.athletes(ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
  values ('AMS-PR2-END', 'Ended', 'Player', 'One', '2010-03-03', 'verified', 'p.jpg') returning id as p2_athend \gset
insert into ams_private.athletes(ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
  values ('AMS-PR2-GR', 'Granted', 'Cross', 'Org', '2010-04-04', 'verified', 'p.jpg') returning id as p2_athgr \gset

insert into ams_private.enrolments(organization_id, athlete_ref, athlete_id, status)
  values (:'p2_orga', :'p2_atha', :'p2_atha', 'active') returning id as p2_enr_a1 \gset
insert into ams_private.enrolments(organization_id, athlete_ref, athlete_id, status)
  values (:'p2_orga', :'p2_athd1', :'p2_athd1', 'active') returning id as p2_enr_d1 \gset
insert into ams_private.enrolments(organization_id, athlete_ref, athlete_id, status)
  values (:'p2_orga', :'p2_athd2', :'p2_athd2', 'active') returning id as p2_enr_d2 \gset
insert into ams_private.enrolments(organization_id, athlete_ref, athlete_id, status)
  values (:'p2_orgb', :'p2_atha', :'p2_atha', 'active') returning id as p2_enr_ab \gset
insert into ams_private.enrolments(organization_id, athlete_ref, athlete_id, status)
  values (:'p2_orgb', :'p2_athb', :'p2_athb', 'active') returning id as p2_enr_b \gset
insert into ams_private.enrolments(organization_id, athlete_ref, athlete_id, status, started_at, ended_at)
  values (:'p2_orga', :'p2_athend', :'p2_athend', 'ended', now() - interval '30 days', now() - interval '1 day') returning id as p2_enr_end \gset
insert into ams_private.enrolments(organization_id, athlete_ref, athlete_id, status)
  values (:'p2_orga', :'p2_athgr', :'p2_athgr', 'active') returning id as p2_enr_gr_a \gset
insert into ams_private.enrolments(organization_id, athlete_ref, athlete_id, status, started_at, ended_at)
  values (:'p2_orga', :'p2_athgr', :'p2_athgr', 'ended', now() - interval '90 days', now() - interval '60 days') returning id as p2_enr_gr_a_old \gset
insert into ams_private.enrolments(organization_id, athlete_ref, athlete_id, status, started_at, ended_at)
  values (:'p2_orgb', :'p2_athgr', :'p2_athgr', 'ended', now() - interval '60 days', now() - interval '5 days') returning id as p2_enr_gr_b \gset

insert into ams_private.enrolment_branches(organization_id, enrolment_id, branch_id, is_primary) values
  (:'p2_orga', :'p2_enr_a1', :'p2_abr1', true),
  (:'p2_orga', :'p2_enr_a1', :'p2_abr2', false),
  (:'p2_orga', :'p2_enr_d1', :'p2_abr1', true),
  (:'p2_orga', :'p2_enr_d2', :'p2_abr1', true),
  (:'p2_orgb', :'p2_enr_ab', :'p2_bbr', true),
  (:'p2_orgb', :'p2_enr_b', :'p2_bbr', true),
  (:'p2_orga', :'p2_enr_end', :'p2_abr1', true),
  (:'p2_orga', :'p2_enr_gr_a', :'p2_abr1', true),
  (:'p2_orga', :'p2_enr_gr_a_old', :'p2_abr2', true),
  (:'p2_orgb', :'p2_enr_gr_b', :'p2_bbr', true);

insert into ams_private.performance_results(organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified)
  values (:'p2_orga', :'p2_atha', :'p2_enr_a1', '2026-09-01', 'sprint_20m', 'time_s', 3.40, 's', 'timing_gate', true) returning id as p2_res_a \gset
insert into ams_private.performance_results(organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified)
  values (:'p2_orgb', :'p2_atha', :'p2_enr_ab', '2026-09-10', 'sprint_20m', 'time_s', 3.12, 's', 'timing_gate', true) returning id as p2_res_b \gset
insert into ams_private.performance_results(organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified)
  values (:'p2_orga', :'p2_athend', :'p2_enr_end', '2026-08-01', 'sprint_20m', 'time_s', 3.55, 's', 'timing_gate', true);
insert into ams_private.performance_results(organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified)
  values (:'p2_orgb', :'p2_athgr', :'p2_enr_gr_b', '2026-08-15', 'sprint_20m', 'time_s', 3.30, 's', 'timing_gate', true) returning id as p2_res_gr_b \gset
insert into ams_private.performance_results(organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified)
  values (:'p2_orga', :'p2_athgr', :'p2_enr_gr_a_old', '2026-07-01', 'sprint_20m', 'time_s', 3.80, 's', 'timing_gate', true) returning id as p2_res_gr_a_old \gset

insert into ams_private.history_grants(athlete_id, receiving_organization_id, receiving_enrolment_id, cutoff_at, status)
  values (:'p2_athgr', :'p2_orga', :'p2_enr_gr_a', '2026-10-01T00:00:00Z'::timestamptz, 'active');

insert into ams_private.consent_records(organization_id, athlete_id, purpose, status, method, authorized_by_name, wording_version, recorded_by)
  values (:'p2_orga', :'p2_athgr', 'cross_org_sharing', 'granted', 'in_person_guardian', 'Parent', 'v1', :'p2_adma1'),
         (:'p2_orgb', :'p2_atha', 'cross_org_sharing', 'granted', 'in_person_guardian', 'Parent', 'v1', :'p2_admb'),
         (:'p2_orgc', :'p2_athb', 'cross_org_sharing', 'granted', 'in_person_guardian', 'Parent', 'v1', :'p2_admc');

select set_config('test.p2_orga', :'p2_orga', true);
select set_config('test.p2_orgb', :'p2_orgb', true);
select set_config('test.p2_orgc', :'p2_orgc', true);
select set_config('test.p2_abr1', :'p2_abr1', true);
select set_config('test.p2_abr2', :'p2_abr2', true);
select set_config('test.p2_atha', :'p2_atha', true);
select set_config('test.p2_athd1', :'p2_athd1', true);
select set_config('test.p2_athd2', :'p2_athd2', true);
select set_config('test.p2_athb', :'p2_athb', true);
select set_config('test.p2_athend', :'p2_athend', true);
select set_config('test.p2_athgr', :'p2_athgr', true);
select set_config('test.p2_enr_a1', :'p2_enr_a1', true);
select set_config('test.p2_enr_b', :'p2_enr_b', true);
select set_config('test.p2_enr_gr_a', :'p2_enr_gr_a', true);
select set_config('test.p2_res_a', :'p2_res_a', true);
select set_config('test.p2_res_b', :'p2_res_b', true);
select set_config('test.p2_res_gr_b', :'p2_res_gr_b', true);
select set_config('test.p2_res_gr_a_old', :'p2_res_gr_a_old', true);

-- Verify private wrappers are revoked from authenticated
select pg_temp.check_access(not has_function_privilege('authenticated', 'ams_private.can_read_result(uuid,uuid,uuid)', 'execute'));
select pg_temp.check_access(not has_function_privilege('authenticated', 'ams_private.can_view_restricted_recovery(uuid,uuid)', 'execute'));

set local role authenticated;
select set_config('test.claims', '{"aal":"aal1"}', true);

-- 1. Cross-tenant & ended-enrolment merge requests rejected for local Org Admin;
--    same-org active merge succeeds with 2-person approval + reversal;
--    SysAdmin AAL2 cross-org merge succeeds, local admin CANNOT reverse it, SysAdmin CAN reverse it.
select set_config('request.jwt.claim.sub', :'p2_adma1', true);
do $$
declare v_m jsonb;
begin
  begin
    perform public.identity_resolution_command(jsonb_build_object(
      'operation', 'request_merge',
      'organization_id', current_setting('test.p2_orga'),
      'source_athlete_id', current_setting('test.p2_athb'),
      'target_athlete_id', current_setting('test.p2_atha'),
      'reason', 'cross-tenant probe'
    ));
    raise exception 'cross-tenant request_merge allowed';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.identity_resolution_command(jsonb_build_object(
      'operation', 'request_merge',
      'organization_id', current_setting('test.p2_orga'),
      'source_athlete_id', current_setting('test.p2_athend'),
      'target_athlete_id', current_setting('test.p2_athd1'),
      'reason', 'ended enrolment probe'
    ));
    raise exception 'ended-enrolment local request_merge allowed';
  exception when sqlstate 'PT403' then null; end;

  v_m := public.identity_resolution_command(jsonb_build_object(
    'operation', 'request_merge',
    'organization_id', current_setting('test.p2_orga'),
    'source_athlete_id', current_setting('test.p2_athd2'),
    'target_athlete_id', current_setting('test.p2_athd1'),
    'reason', 'Legitimate same-org duplicate'
  ));
  perform set_config('test.p2_local_merge', v_m->>'merge_id', true);
end $$;

select set_config('request.jwt.claim.sub', :'p2_adma2', true);
do $$
declare v_res jsonb;
begin
  v_res := public.identity_resolution_command(jsonb_build_object(
    'operation', 'approve_merge', 'merge_id', current_setting('test.p2_local_merge')
  ));
  assert v_res->>'status' = 'approved';
  v_res := public.identity_resolution_command(jsonb_build_object(
    'operation', 'request_merge_reversal', 'merge_id', current_setting('test.p2_local_merge'),
    'reason', 'Verified distinct twins'
  ));
  assert v_res->>'status' = 'reversal_pending';
end $$;

select set_config('request.jwt.claim.sub', :'p2_adma1', true);
do $$
declare v_res jsonb;
begin
  v_res := public.identity_resolution_command(jsonb_build_object(
    'operation', 'approve_merge_reversal', 'merge_id', current_setting('test.p2_local_merge')
  ));
  assert v_res->>'status' = 'reversed';
end $$;

-- SysAdmin AAL2 cross-org merge (athd2 in Org A + athb in Org B)
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
select set_config('request.jwt.claim.sub', :'p2_sys1', true);
do $$
declare v_m jsonb;
begin
  v_m := public.identity_resolution_command(jsonb_build_object(
    'operation', 'request_merge',
    'organization_id', current_setting('test.p2_orga'),
    'source_athlete_id', current_setting('test.p2_athb'),
    'target_athlete_id', current_setting('test.p2_athd1'),
    'reason', 'SysAdmin verified cross-org duplicate'
  ));
  perform set_config('test.p2_sys_merge', v_m->>'merge_id', true);
end $$;

select set_config('request.jwt.claim.sub', :'p2_sys2', true);
do $$
declare v_res jsonb;
begin
  v_res := public.identity_resolution_command(jsonb_build_object(
    'operation', 'approve_merge', 'merge_id', current_setting('test.p2_sys_merge')
  ));
  assert v_res->>'status' = 'approved';
end $$;

-- Local Org Admin A1 MUST NOT reverse SysAdmin cross-org merge
select set_config('test.claims', '{"aal":"aal1"}', true);
select set_config('request.jwt.claim.sub', :'p2_adma1', true);
do $$
begin
  begin
    perform public.identity_resolution_command(jsonb_build_object(
      'operation', 'request_merge_reversal', 'merge_id', current_setting('test.p2_sys_merge'),
      'reason', 'Local admin reversal attempt'
    ));
    raise exception 'local admin requested reversal of cross-org merge';
  exception when sqlstate 'PT403' then null; end;
end $$;

-- SysAdmin AAL2 two-person reversal restores cross-org merge cleanly
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
select set_config('request.jwt.claim.sub', :'p2_sys2', true);
do $$
declare v_res jsonb;
begin
  v_res := public.identity_resolution_command(jsonb_build_object(
    'operation', 'request_merge_reversal', 'merge_id', current_setting('test.p2_sys_merge'),
    'reason', 'SysAdmin reversal test'
  ));
  assert v_res->>'status' = 'reversal_pending';
end $$;
select set_config('request.jwt.claim.sub', :'p2_sys1', true);
do $$
declare v_res jsonb;
begin
  v_res := public.identity_resolution_command(jsonb_build_object(
    'operation', 'approve_merge_reversal', 'merge_id', current_setting('test.p2_sys_merge')
  ));
  assert v_res->>'status' = 'reversed';
end $$;

select set_config('test.claims', '{"aal":"aal1"}', true);

-- 2. Branch-1 Head Coach (WITH view_restricted_recovery on Br1) creates episode + Br1 recovery export and sees full details;
--    Branch-2 Head Coach (WITH view_restricted_recovery on Br2 ONLY, on multi-branch athlete) MUST NOT see Br1 recovery export;
--    Org Admin A1 (WITHOUT grant) receives redacted list_episodes and zero recovery exports (Finding 5).
select set_config('request.jwt.claim.sub', :'p2_hc1', true);
do $$
declare
  v_orga text := current_setting('test.p2_orga');
  v_enr text := current_setting('test.p2_enr_a1');
  v_list jsonb;
  v_exps jsonb;
  v_tpls jsonb;
begin
  perform public.recovery_command(jsonb_build_object(
    'operation', 'create_episode',
    'enrolment_id', v_enr,
    'episode_label', 'ACL Partial Tear',
    'body_area', 'Left knee',
    'restricted_details', 'CONFIDENTIAL MRI RESULT',
    'onset_date', '2026-11-01'
  ));
  perform public.report_export_command(jsonb_build_object(
    'operation', 'generate_export',
    'enrolment_id', v_enr,
    'format', 'pdf',
    'sections', jsonb_build_array('profile', 'recovery_summary')
  ));

  v_list := public.recovery_command(jsonb_build_object('operation', 'list_episodes', 'organization_id', v_orga));
  assert (v_list->>'restricted_access')::boolean = true;
  assert (v_list->'episodes'->0->>'restricted_details') = 'CONFIDENTIAL MRI RESULT';

  v_exps := public.report_export_command(jsonb_build_object('operation', 'list_exports', 'organization_id', v_orga));
  assert jsonb_array_length(v_exps->'exports') = 1;

  v_tpls := public.report_export_command(jsonb_build_object('operation', 'list_templates', 'organization_id', v_orga));
  assert (v_tpls->>'recovery_access')::boolean = true;
end $$;

select set_config('request.jwt.claim.sub', :'p2_hc2', true);
do $$
declare v_exps jsonb;
begin
  -- Export was persisted with branch_id = Br1; Br2-only coach must NOT see it even though athlete is multi-branch.
  v_exps := public.report_export_command(jsonb_build_object('operation', 'list_exports', 'organization_id', current_setting('test.p2_orga')));
  assert jsonb_array_length(v_exps->'exports') = 0;
end $$;

select set_config('request.jwt.claim.sub', :'p2_adma1', true);
do $$
declare
  v_orga text := current_setting('test.p2_orga');
  v_list jsonb;
  v_exps jsonb;
  v_tpls jsonb;
begin
  v_list := public.recovery_command(jsonb_build_object('operation', 'list_episodes', 'organization_id', v_orga));
  assert (v_list->>'restricted_access')::boolean = false;
  assert (v_list->'episodes'->0->>'restricted_details') is null;
  assert (v_list->'episodes'->0->>'episode_label') = 'Active recovery episode';

  v_exps := public.report_export_command(jsonb_build_object('operation', 'list_exports', 'organization_id', v_orga));
  assert jsonb_array_length(v_exps->'exports') = 0;

  v_tpls := public.report_export_command(jsonb_build_object('operation', 'list_templates', 'organization_id', v_orga));
  assert (v_tpls->>'recovery_access')::boolean = false;
end $$;

-- 3. Cross-tenant performance_results exfiltration blocked AND active cross-org history grant works
--    while NEVER unlocking same-org ended/inaccessible enrolment results.
select set_config('request.jwt.claim.sub', :'p2_hc1', true);
do $$
declare
  v_enr text := current_setting('test.p2_enr_a1');
  v_enr_gr text := current_setting('test.p2_enr_gr_a');
  v_res_a text := current_setting('test.p2_res_a');
  v_res_b text := current_setting('test.p2_res_b');
  v_res_gr_b text := current_setting('test.p2_res_gr_b');
  v_res_gr_old text := current_setting('test.p2_res_gr_a_old');
  v_obj jsonb;
  v_gap jsonb;
  v_hist jsonb;
begin
  begin
    perform public.recovery_command(jsonb_build_object(
      'operation', 'compute_recovery_gap', 'enrolment_id', v_enr,
      'result_id', v_res_b, 'reference_value', 3.50
    ));
    raise exception 'compute_recovery_gap leaked Org B result';
  exception when sqlstate 'PT404' then null; end;

  begin
    perform public.recovery_command(jsonb_build_object(
      'operation', 'compute_recovery_gap', 'enrolment_id', v_enr,
      'result_id', v_res_a, 'reference_result_id', v_res_b
    ));
    raise exception 'compute_recovery_gap leaked Org B reference_result';
  exception when sqlstate 'PT404' then null; end;

  -- Active cross-org history grant authorizes Org B's pre-cutoff result for ath_grant
  v_gap := public.recovery_command(jsonb_build_object(
    'operation', 'compute_recovery_gap', 'enrolment_id', v_enr_gr,
    'result_id', v_res_gr_b, 'reference_value', 3.50
  ));
  assert v_gap->>'status' = 'available';

  -- Same active history grant MUST NOT authorize same-org ended Br2 result (p2_res_gr_a_old)
  begin
    perform public.recovery_command(jsonb_build_object(
      'operation', 'compute_recovery_gap', 'enrolment_id', v_enr_gr,
      'result_id', v_res_gr_old, 'reference_value', 3.50
    ));
    raise exception 'history_grant authorized same-org ended enrolment result';
  exception when sqlstate 'PT404' then null; end;

  v_hist := public.transfer_command(jsonb_build_object(
    'operation', 'get_authorized_history', 'organization_id', current_setting('test.p2_orga'),
    'athlete_id', current_setting('test.p2_athgr')
  ));
  assert jsonb_array_length(v_hist->'results') = 1;
  assert (v_hist->'results'->0->>'result_id') = v_res_gr_b;

  begin
    perform public.development_plan_command(jsonb_build_object(
      'operation', 'create_objective', 'enrolment_id', v_enr,
      'baseline_result_id', v_res_b, 'target_value', 3.00, 'retest_date', '2026-12-01'
    ));
    raise exception 'create_objective bound Org B result';
  exception when sqlstate 'PT403' then null; end;

  v_obj := public.development_plan_command(jsonb_build_object(
    'operation', 'create_objective', 'enrolment_id', v_enr,
    'baseline_result_id', v_res_a, 'target_value', 3.00, 'retest_date', '2026-12-01'
  ));
  begin
    perform public.development_plan_command(jsonb_build_object(
      'operation', 'review_objective', 'objective_id', v_obj->>'objective_id',
      'retest_result_id', v_res_b
    ));
    raise exception 'review_objective leaked Org B result';
  exception when sqlstate 'PT403' then null; end;
end $$;

-- 4. Branch-2 coach sees 0 results for Branch-1-only ended enrolment in get_authorized_history (Finding 2)
select set_config('request.jwt.claim.sub', :'p2_pc2', true);
do $$
declare v_orga text := current_setting('test.p2_orga');
begin
  assert jsonb_array_length(public.transfer_command(jsonb_build_object(
    'operation', 'get_authorized_history', 'organization_id', v_orga, 'athlete_id', current_setting('test.p2_athend')
  ))->'results') = 0;
  assert jsonb_array_length(public.transfer_command(jsonb_build_object(
    'operation', 'get_authorized_history', 'organization_id', v_orga, 'athlete_id', current_setting('test.p2_athgr')
  ))->'results') = 0;
end $$;

-- 5. Unrelated Org C using Org B's request_id creates its own transfer; same caller changing body OR supplementary_flags gets PT409;
--    mixed-assignment Branch Manager (active Br1 + empty-actions Br2) sees ONLY Br1 transfers, never Br2.
select set_config('request.jwt.claim.sub', :'p2_admb', true);
do $$
declare
  v_tr_b jsonb;
  v_tr_b_retry jsonb;
  v_req uuid := '99999999-9999-4999-8999-999999999912';
begin
  v_tr_b := public.transfer_command(jsonb_build_object(
    'operation', 'request_transfer', 'request_id', v_req,
    'athlete_id', current_setting('test.p2_atha'),
    'from_enrolment_id', current_setting('test.p2_enr_a1'),
    'to_organization_id', current_setting('test.p2_orgb'),
    'supplementary_flags', jsonb_build_object('urgent', true)
  ));
  v_tr_b_retry := public.transfer_command(jsonb_build_object(
    'operation', 'request_transfer', 'request_id', v_req,
    'athlete_id', current_setting('test.p2_atha'),
    'from_enrolment_id', current_setting('test.p2_enr_a1'),
    'to_organization_id', current_setting('test.p2_orgb'),
    'supplementary_flags', jsonb_build_object('urgent', true)
  ));
  assert (v_tr_b->>'transfer_id') = (v_tr_b_retry->>'transfer_id');
  perform set_config('test.p2_tr_b_id', v_tr_b->>'transfer_id', true);

  -- Changed supplementary_flags with same request_id returns PT409 conflict
  begin
    perform public.transfer_command(jsonb_build_object(
      'operation', 'request_transfer', 'request_id', v_req,
      'athlete_id', current_setting('test.p2_atha'),
      'from_enrolment_id', current_setting('test.p2_enr_a1'),
      'to_organization_id', current_setting('test.p2_orgb'),
      'supplementary_flags', jsonb_build_object('urgent', false)
    ));
    raise exception 'changed supplementary_flags with same request_id accepted';
  exception when sqlstate 'PT409' then null; end;
end $$;

select set_config('request.jwt.claim.sub', :'p2_admc', true);
do $$
declare
  v_tr_c jsonb;
  v_req uuid := '99999999-9999-4999-8999-999999999912';
begin
  v_tr_c := public.transfer_command(jsonb_build_object(
    'operation', 'request_transfer', 'request_id', v_req,
    'athlete_id', current_setting('test.p2_athb'),
    'to_organization_id', current_setting('test.p2_orgc'),
    'kind', 'additional_enrolment'
  ));
  assert (v_tr_c->>'transfer_id') <> current_setting('test.p2_tr_b_id');
end $$;

-- Seed an incoming transfer to Org A Br2 and verify mixbm (active Br1 + empty-actions Br2) does NOT see the Br2 transfer
reset role;
insert into ams_private.transfer_requests (
  request_id, athlete_id, from_organization_id, from_enrolment_id,
  to_organization_id, to_branch_id, kind, status, notified_at, deadline_at, requested_by
) values (
  gen_random_uuid(), :'p2_athb', :'p2_orgb', :'p2_enr_b',
  :'p2_orga', :'p2_abr2', 'transfer', 'pending', now(), now() + interval '72 hours', :'p2_adma1'
);

set local role authenticated;
select set_config('request.jwt.claim.sub', :'p2_mixbm', true);
do $$
declare v_trs jsonb;
begin
  v_trs := public.transfer_command(jsonb_build_object(
    'operation', 'list_transfers', 'organization_id', current_setting('test.p2_orga')
  ));
  -- mixbm sees outgoing Br1 transfer (p2_tr_b_id) but NOT the incoming Br2 transfer where mixbm has actions = '{}'
  assert not exists (
    select 1 from jsonb_array_elements(v_trs->'transfers') t
     where t->>'to_branch_id' = current_setting('test.p2_abr2')
  );
end $$;

reset role;
rollback to savepoint pr2_tenant_isolation;
