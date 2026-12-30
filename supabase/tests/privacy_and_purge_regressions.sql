-- Regression suite for PR-4 (20261229000400_privacy_floor_id_evidence_and_purge.sql):
-- Verifies Findings 8, 9, and 10 plus all 6 Astra review hardening items across
-- cycle_report_command, consent_evidence_command, retention_command, and worker_claim_storage_purge.
savepoint pr4_privacy_and_purge;

insert into auth.users(id, email, email_confirmed_at) values
  (gen_random_uuid(), 'pr4-lead@example.invalid', now()),
  (gen_random_uuid(), 'pr4-sys@example.invalid', now()),
  (gen_random_uuid(), 'pr4-adm@example.invalid', now()),
  (gen_random_uuid(), 'pr4-coach@example.invalid', now());

select id as p4_lead from auth.users where email = 'pr4-lead@example.invalid' \gset
select id as p4_sys from auth.users where email = 'pr4-sys@example.invalid' \gset
select id as p4_adm from auth.users where email = 'pr4-adm@example.invalid' \gset
select id as p4_coach from auth.users where email = 'pr4-coach@example.invalid' \gset

insert into auth.sessions(id, user_id) values
  (:'p4_lead', :'p4_lead'), (:'p4_sys', :'p4_sys'), (:'p4_adm', :'p4_adm'), (:'p4_coach', :'p4_coach');
insert into auth.mfa_factors(user_id, status, factor_type) values
  (:'p4_lead', 'verified', 'totp'), (:'p4_sys', 'verified', 'totp');

insert into ams_private.programmes(name) values ('PR4 Privacy Prog') returning id as p4_prog \gset
insert into ams_private.platform_assignments(user_id, role, programme_id) values
  (:'p4_lead', 'programme_lead', :'p4_prog'),
  (:'p4_sys', 'system_administrator', null);

insert into ams_private.organizations(name) values ('PR4 Org One') returning id as p4_org \gset
insert into ams_private.branches(organization_id, name, district) values (:'p4_org', 'Bole Br', 'Bole') returning id as p4_br_bole \gset
insert into ams_private.branches(organization_id, name, district) values (:'p4_org', 'Yeka Br', 'Yeka') returning id as p4_br_yeka \gset
update ams_private.organizations set default_branch_id = :'p4_br_bole' where id = :'p4_org';

insert into ams_private.programme_participants(programme_id, organization_id, active)
  values (:'p4_prog', :'p4_org', true);

insert into ams_private.staff_assignments(user_id, organization_id, branch_id, role, actions) values
  (:'p4_adm', :'p4_org', null, 'organization_administrator', array['entry','finalize','register_athletes','manage_invitations']),
  (:'p4_coach', :'p4_org', :'p4_br_bole', 'performance_coach', array['entry']);

insert into ams_private.protocols(scope, source_key, name_en, name_am, category, created_by)
  values ('shared', 'pr4_sprint_20m', 'PR4 20m Sprint', 'ሩጫ', 'speed', :'p4_lead') returning id as p4_proto \gset
insert into ams_private.protocol_versions(protocol_id, version_number, status, purpose, apparatus, instructions_en, instructions_am, reporting_designated, scoring_rule, improvement_direction, designated_metric, measurement_method, metrics_schema, approval_reference, approval_authority, approval_date, published_by, published_at)
  values (:'p4_proto', 1, 'published', 'Speed', 'Gates', 'Run', 'ሩጥ', true, 'minimum', 'lower_is_better', 'time_s', 'timing_gate', '[{"code":"time_s","unit":"s"}]'::jsonb, 'REF-P4', 'MoS', '2026-01-01', :'p4_lead', now()) returning id as p4_ver \gset

select set_config('test.p4_prog', :'p4_prog', true);
select set_config('test.p4_org', :'p4_org', true);
select set_config('test.p4_br_bole', :'p4_br_bole', true);
select set_config('test.p4_br_yeka', :'p4_br_yeka', true);
select set_config('test.p4_ver', :'p4_ver', true);
select set_config('test.p4_adm', :'p4_adm', true);

-- Seed 12 Bole athletes (all 12 baseline, ONLY 3 retest -> paired=3 < 10)
-- and 5 Yeka athletes (0 baseline -> eligible=5 < 10)
do $$
declare
  v_org uuid := current_setting('test.p4_org')::uuid;
  v_bb uuid := current_setting('test.p4_br_bole')::uuid;
  v_by uuid := current_setting('test.p4_br_yeka')::uuid;
  v_ver uuid := current_setting('test.p4_ver')::uuid;
  v_adm uuid := current_setting('test.p4_adm')::uuid;
  aid uuid;
  eid uuid;
  i int;
begin
  for i in 1..17 loop
    insert into ams_private.athletes(ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
      values ('AMS-P4-' || lpad(i::text, 3, '0'), 'Ath' || i, 'F', 'G', date '2012-06-01', 'verified', 'p.jpg')
      returning id into aid;
    if i = 1 then perform set_config('test.p4_ath1', aid::text, true); end if;
    if i = 2 then perform set_config('test.p4_ath2', aid::text, true); end if;
    insert into ams_private.enrolments(organization_id, athlete_ref, athlete_id, status)
      values (v_org, aid, aid, 'active') returning id into eid;
    insert into ams_private.enrolment_branches(organization_id, enrolment_id, branch_id, is_primary, starts_at)
      values (v_org, eid, case when i <= 12 then v_bb else v_by end, true, '2026-01-01'::timestamptz);
    insert into ams_private.consent_records(organization_id, athlete_id, purpose, status, method, authorized_by_name, wording_version, recorded_by)
      values (v_org, aid, 'assessment', 'granted', 'in_person_guardian', 'Parent', 'v1', v_adm);
    if i <= 12 then
      insert into ams_private.performance_results(organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, protocol_version_id, metric_code, measured_value, unit, method, source_kind, verified, report_eligible)
        values (v_org, aid, eid, date '2026-09-10', 'pr4_sprint_20m', v_ver, 'time_s', 3.50 + i * 0.01, 's', 'timing_gate', 'event', true, true);
    end if;
    if i <= 3 then
      insert into ams_private.performance_results(organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, protocol_version_id, metric_code, measured_value, unit, method, source_kind, verified, report_eligible)
        values (v_org, aid, eid, date '2026-11-10', 'pr4_sprint_20m', v_ver, 'time_s', 3.30 + i * 0.01, 's', 'timing_gate', 'event', true, true);
    end if;
  end loop;
end $$;

-- 1. Finding 8: monitor_cycle & export_release MUST suppress paired, retest_gap, missing_required_tests,
--    and complementary district eligible; legacy unsafe frozen releases are also sanitized on get_release & export_release.
set local role authenticated;
select set_config('request.jwt.claim.sub', :'p4_lead', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
do $$
declare
  v_cyc jsonb;
  v_rep jsonb;
  v_rel jsonb;
  v_exp jsonb;
  v_d_bole jsonb;
  v_d_yeka jsonb;
  v_org_row jsonb;
  v_exp_org jsonb;
  v_exp_bole jsonb;
begin
  v_cyc := public.programme_cycle_command(jsonb_build_object(
    'operation', 'create_cycle_draft',
    'programme_id', current_setting('test.p4_prog'),
    'title', 'PR4 Privacy Cycle',
    'sport_code', 'football',
    'age_groups', jsonb_build_array('U15'),
    'baseline_window', jsonb_build_object('starts_on', '2026-09-01', 'ends_on', '2026-09-30'),
    'retest_window', jsonb_build_object('starts_on', '2026-11-01', 'ends_on', '2026-11-30'),
    'organization_ids', jsonb_build_array(current_setting('test.p4_org')),
    'requirements', jsonb_build_array(jsonb_build_object('protocol_version_id', current_setting('test.p4_ver'), 'is_required', true))
  ));
  perform public.programme_cycle_command(jsonb_build_object(
    'operation', 'activate_cycle', 'programme_id', current_setting('test.p4_prog'),
    'cycle_id', v_cyc->>'cycle_id', 'expected_revision', 1
  ));
  perform set_config('test.p4_cycle_id', v_cyc->>'cycle_id', true);

  v_rep := public.cycle_report_command(jsonb_build_object(
    'operation', 'monitor_cycle', 'programme_id', current_setting('test.p4_prog'),
    'cycle_id', v_cyc->>'cycle_id', 'minimum_contributors', 10
  ));

  assert (v_rep->'summary'->>'paired') is null;
  assert (v_rep->'summary'->>'retest_gap') is null;
  assert (v_rep->'summary'->>'suppressed')::boolean = true;
  assert (v_rep->'exceptions'->>'missing_required_tests') is null;

  v_org_row := v_rep->'organizations'->0;
  assert (v_org_row->>'paired') is null;
  assert (v_org_row->>'retest_gap') is null;
  assert (v_org_row->>'paired_status') = 'insufficient_sample';

  select d into v_d_bole from jsonb_array_elements(v_rep->'districts') d where d->>'district' = 'Bole';
  select d into v_d_yeka from jsonb_array_elements(v_rep->'districts') d where d->>'district' = 'Yeka';
  assert (v_d_yeka->>'eligible') is null;
  assert (v_d_yeka->>'eligible_status') = 'insufficient_sample';
  assert (v_d_bole->>'eligible') is null;
  assert (v_d_bole->>'eligible_status') = 'withheld';

  v_rel := public.cycle_report_command(jsonb_build_object(
    'operation', 'approve_release', 'programme_id', current_setting('test.p4_prog'),
    'cycle_id', v_cyc->>'cycle_id', 'approval_note', 'PR4 release'
  ));
  v_exp := public.cycle_report_command(jsonb_build_object(
    'operation', 'export_release', 'programme_id', current_setting('test.p4_prog'),
    'release_id', v_rel->>'release_id', 'format', 'xlsx'
  ));
  select r into v_exp_bole from jsonb_array_elements(v_exp->'tables'->0->'rows') r where r->>0 = 'Bole';
  assert v_exp_bole->>1 = 'Withheld';
  v_exp_org := v_exp->'tables'->1->'rows'->0;
  assert v_exp_org->>4 = 'Insufficient sample';
  assert v_exp_org->>5 = 'Insufficient sample';
end $$;

-- 1b. Small derived gap protection (12 completed, 10 paired -> gap=2 < 10) AND exact reconstruction
--     protection (two districts with 1 and 10 -> total 11 MUST be suppressed!)
reset role;
do $$
declare
  v_prog uuid := current_setting('test.p4_prog')::uuid;
  v_ver uuid := current_setting('test.p4_ver')::uuid;
  v_adm uuid := current_setting('test.p4_adm')::uuid;
  v_org2 uuid; v_b1 uuid; v_b2 uuid; v_aid uuid; v_eid uuid; i int;
begin
  insert into ams_private.organizations(name) values ('PR4 Recon Org') returning id into v_org2;
  insert into ams_private.branches(organization_id, name, district) values (v_org2, 'D1 Br', 'District1') returning id into v_b1;
  insert into ams_private.branches(organization_id, name, district) values (v_org2, 'D2 Br', 'District2') returning id into v_b2;
  insert into ams_private.programme_participants(programme_id, organization_id, active) values (v_prog, v_org2, true);
  perform set_config('test.p4_org2', v_org2::text, true);

  -- 10 in District1 + 1 in District2 = 11 total -> exact reconstruction if total 11 were published!
  -- Plus 2 more in District1 baseline-only -> 12 baseline, 10 paired (gap = 2 < 10)!
  for i in 1..13 loop
    insert into ams_private.athletes(ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
      values ('AMS-P4R-' || lpad(i::text, 3, '0'), 'Recon' || i, 'F', 'G', date '2012-06-01', 'verified', 'p.jpg') returning id into v_aid;
    insert into ams_private.enrolments(organization_id, athlete_ref, athlete_id, status)
      values (v_org2, v_aid, v_aid, 'active') returning id into v_eid;
    insert into ams_private.enrolment_branches(organization_id, enrolment_id, branch_id, is_primary, starts_at)
      values (v_org2, v_eid, case when i <= 12 then v_b1 else v_b2 end, true, '2026-01-01'::timestamptz);
    insert into ams_private.consent_records(organization_id, athlete_id, purpose, status, method, authorized_by_name, wording_version, recorded_by)
      values (v_org2, v_aid, 'assessment', 'granted', 'in_person_guardian', 'Parent', 'v1', v_adm);
    if i <= 12 then
      insert into ams_private.performance_results(organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, protocol_version_id, metric_code, measured_value, unit, method, source_kind, verified, report_eligible)
        values (v_org2, v_aid, v_eid, date '2026-09-10', 'pr4_sprint_20m', v_ver, 'time_s', 3.50, 's', 'timing_gate', 'event', true, true);
    end if;
    if i <= 10 then
      insert into ams_private.performance_results(organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, protocol_version_id, metric_code, measured_value, unit, method, source_kind, verified, report_eligible)
        values (v_org2, v_aid, v_eid, date '2026-11-10', 'pr4_sprint_20m', v_ver, 'time_s', 3.30, 's', 'timing_gate', 'event', true, true);
    end if;
  end loop;
end $$;

set local role authenticated;
select set_config('request.jwt.claim.sub', :'p4_lead', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
do $$
declare
  v_cyc jsonb;
  v_rep jsonb;
  v_san jsonb;
begin
  v_cyc := public.programme_cycle_command(jsonb_build_object(
    'operation', 'create_cycle_draft',
    'programme_id', current_setting('test.p4_prog'),
    'title', 'PR4 Recon Cycle',
    'sport_code', 'football',
    'age_groups', jsonb_build_array('U15'),
    'baseline_window', jsonb_build_object('starts_on', '2026-09-01', 'ends_on', '2026-09-30'),
    'retest_window', jsonb_build_object('starts_on', '2026-11-01', 'ends_on', '2026-11-30'),
    'organization_ids', jsonb_build_array(current_setting('test.p4_org2')),
    'requirements', jsonb_build_array(jsonb_build_object('protocol_version_id', current_setting('test.p4_ver'), 'is_required', true))
  ));
  perform public.programme_cycle_command(jsonb_build_object(
    'operation', 'activate_cycle', 'programme_id', current_setting('test.p4_prog'),
    'cycle_id', v_cyc->>'cycle_id', 'expected_revision', 1
  ));
  v_rep := public.cycle_report_command(jsonb_build_object(
    'operation', 'monitor_cycle', 'programme_id', current_setting('test.p4_prog'),
    'cycle_id', v_cyc->>'cycle_id', 'minimum_contributors', 10
  ));
  -- Derived gap (12 - 10 = 2 < 10) and missing_required_tests (13 - 10 = 3 < 10) MUST be suppressed
  -- consistently across summary, city_metrics, districts, and organizations (floors 10, 12, 15)!
  assert (v_rep->'summary'->>'retest_gap') is null;
  assert (v_rep->'summary'->>'completed') is null;
  assert (v_rep->'summary'->>'eligible') is null;
  assert (v_rep->'city_metrics'->'baseline'->>'count') is null;
  assert (v_rep->'exceptions'->>'missing_required_tests') is null;
  assert (v_rep->'organizations'->0->>'retest_gap') is null;
  assert (v_rep->'organizations'->0->>'completed') is null;
  assert (v_rep->'organizations'->0->>'eligible') is null;
  assert (v_rep->'districts'->0->'baseline'->>'count') is null;
  assert (v_rep->'districts'->0->>'eligible') is null;

  -- Check floor 12 and 15 on the same cycle
  v_rep := public.cycle_report_command(jsonb_build_object(
    'operation', 'monitor_cycle', 'programme_id', current_setting('test.p4_prog'),
    'cycle_id', v_cyc->>'cycle_id', 'minimum_contributors', 12
  ));
  assert (v_rep->'summary'->>'paired') is null;
  assert (v_rep->'summary'->>'retest_gap') is null;
  assert (v_rep->'exceptions'->>'missing_required_tests') is null;

  v_rep := public.cycle_report_command(jsonb_build_object(
    'operation', 'monitor_cycle', 'programme_id', current_setting('test.p4_prog'),
    'cycle_id', v_cyc->>'cycle_id', 'minimum_contributors', 15
  ));
  assert (v_rep->'summary'->>'eligible') is null;
  assert (v_rep->'summary'->>'completed') is null;
  assert (v_rep->'summary'->>'paired') is null;
end $$;

-- Exact reconstruction & legacy projection helper checks (run as owner; private helper stays revoked from authenticated)
reset role;
do $$
declare
  v_san jsonb;
begin
  assert not has_function_privilege('authenticated', 'ams_private.sanitize_cycle_release_payload(jsonb,integer)', 'execute');

  -- Exact reconstruction guard: two districts with counts 1 and 10 (total 11) MUST suppress the total!
  v_san := ams_private.sanitize_cycle_release_payload(jsonb_build_object(
    'summary', jsonb_build_object('eligible', 11, 'completed', 11, 'paired', 11, 'retest_gap', 0),
    'city_metrics', jsonb_build_object(
      'baseline', jsonb_build_object('status', 'published', 'suppressed', false, 'count', 11),
      'paired', jsonb_build_object('status', 'published', 'suppressed', false, 'count', 11)
    ),
    'exceptions', jsonb_build_object('missing_required_tests', 0),
    'districts', jsonb_build_array(
      jsonb_build_object('district', 'D1', 'eligible', 10, 'baseline', jsonb_build_object('count', 10, 'suppressed', false, 'status', 'published'), 'paired', jsonb_build_object('count', 10, 'suppressed', false, 'status', 'published')),
      jsonb_build_object('district', 'D2', 'eligible', 1, 'baseline', jsonb_build_object('count', 1, 'suppressed', false, 'status', 'published'), 'paired', jsonb_build_object('count', 1, 'suppressed', false, 'status', 'published'))
    ),
    'organizations', '[]'::jsonb
  ), 10);
  assert (v_san->'summary'->>'eligible') is null;
  assert (v_san->'summary'->>'completed') is null;
  assert (v_san->'summary'->>'paired') is null;
  assert (v_san->'city_metrics'->'baseline'->>'count') is null;
  assert (v_san->'city_metrics'->'paired'->>'count') is null;

  -- Independent org stats: two orgs with 10 eligible and 1 completed each -> org completed & total suppressed!
  v_san := ams_private.sanitize_cycle_release_payload(jsonb_build_object(
    'summary', jsonb_build_object('eligible', 20, 'completed', 2, 'paired', 0, 'retest_gap', 2),
    'city_metrics', jsonb_build_object(
      'baseline', jsonb_build_object('status', 'published', 'suppressed', false, 'count', 2),
      'paired', jsonb_build_object('status', 'empty', 'suppressed', false, 'count', 0)
    ),
    'exceptions', jsonb_build_object('missing_required_tests', 20),
    'districts', '[]'::jsonb,
    'organizations', jsonb_build_array(
      jsonb_build_object('organization_name', 'Org A', 'status', 'published', 'suppressed', false, 'eligible', 10, 'completed', 1, 'paired', 0, 'retest_gap', 1),
      jsonb_build_object('organization_name', 'Org B', 'status', 'published', 'suppressed', false, 'eligible', 10, 'completed', 1, 'paired', 0, 'retest_gap', 1)
    )
  ), 10);
  assert (v_san->'organizations'->0->>'completed') is null;
  assert (v_san->'organizations'->1->>'completed') is null;
  assert (v_san->'summary'->>'completed') is null;
  assert (v_san->'summary'->>'retest_gap') is null;

  -- Legacy frozen release payload containing unsafe paired=3, retest_gap=9 is sanitized on read!
  v_san := ams_private.sanitize_cycle_release_payload(jsonb_build_object(
    'summary', jsonb_build_object('eligible', 17, 'completed', 12, 'paired', 3, 'retest_gap', 9),
    'exceptions', jsonb_build_object('missing_required_tests', 14),
    'districts', jsonb_build_array(
      jsonb_build_object('district', 'Bole', 'eligible', 12, 'baseline', jsonb_build_object('count', 12, 'suppressed', false, 'status', 'published'), 'paired', jsonb_build_object('count', 3, 'suppressed', false, 'status', 'published')),
      jsonb_build_object('district', 'Yeka', 'eligible', 5, 'baseline', jsonb_build_object('count', 0, 'suppressed', false, 'status', 'empty'), 'paired', jsonb_build_object('count', 0, 'suppressed', false, 'status', 'empty'))
    ),
    'organizations', jsonb_build_array(
      jsonb_build_object('organization_name', 'Legacy Org', 'status', 'published', 'suppressed', false, 'eligible', 17, 'completed', 12, 'paired', 3, 'retest_gap', 9)
    )
  ), 10);
  assert (v_san->'summary'->>'paired') is null;
  assert (v_san->'summary'->>'retest_gap') is null;
  assert (v_san->'exceptions'->>'missing_required_tests') is null;
  assert (v_san->'organizations'->0->>'paired') is null;
  assert (v_san->'organizations'->0->>'retest_gap') is null;
  assert (v_san->'districts'->0->>'eligible') is null;
  assert (v_san->'districts'->1->>'eligible') is null;
end $$;

-- 1c. Pre-migration legacy frozen release row stored in cycle_report_releases is sanitized across
--     list_releases, get_release, and export_release while preserving stored frozen_payload untouched.
reset role;
do $$
declare
  v_legacy_id uuid;
  v_raw jsonb := jsonb_build_object(
    'title', 'Legacy Unsafe Release',
    'unit', 's',
    'minimum_contributors', 10,
    'summary', jsonb_build_object('eligible', 12, 'completed', 12, 'paired', 3, 'retest_gap', 9),
    'city_metrics', jsonb_build_object(
      'baseline', jsonb_build_object('status', 'published', 'suppressed', false, 'count', 12, 'median', 3.5),
      'paired', jsonb_build_object('status', 'published', 'suppressed', false, 'count', 3, 'median_improvement', 0.2)
    ),
    'exceptions', jsonb_build_object('missing_required_tests', 9, 'incompatible_method_results', 0, 'unfinalized_events', 0),
    'districts', jsonb_build_array(
      jsonb_build_object('district', 'Bole', 'eligible', 12, 'baseline', jsonb_build_object('count', 12, 'suppressed', false, 'status', 'published'), 'paired', jsonb_build_object('count', 3, 'suppressed', false, 'status', 'published'))
    ),
    'organizations', jsonb_build_array(
      jsonb_build_object('organization_name', 'Legacy Org', 'status', 'published', 'suppressed', false, 'eligible', 12, 'completed', 12, 'paired', 3, 'retest_gap', 9)
    )
  );
begin
  insert into ams_private.cycle_report_releases(
    programme_id, cycle_id, protocol_version_id,
    release_number, version_label, status,
    minimum_contributors, approval_note, approved_by, source_digest, frozen_payload
  ) values (
    current_setting('test.p4_prog')::uuid,
    current_setting('test.p4_cycle_id')::uuid,
    current_setting('test.p4_ver')::uuid,
    99, 'v0.9-legacy', 'superseded',
    10, 'Legacy pre-migration release',
    (select id from auth.users where email = 'pr4-lead@example.invalid'),
    'legacy-digest', v_raw
  ) returning id into v_legacy_id;
  perform set_config('test.p4_legacy_rel', v_legacy_id::text, true);
end $$;

set local role authenticated;
select set_config('request.jwt.claim.sub', :'p4_lead', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
do $$
declare
  v_list jsonb;
  v_leg_list jsonb;
  v_get jsonb;
  v_exp jsonb;
begin
  v_list := public.cycle_report_command(jsonb_build_object(
    'operation', 'list_releases', 'programme_id', current_setting('test.p4_prog'),
    'cycle_id', current_setting('test.p4_cycle_id')
  ));
  select r into v_leg_list from jsonb_array_elements(v_list->'releases') r where r->>'release_id' = current_setting('test.p4_legacy_rel');
  assert (v_leg_list->'release_payload'->'organizations'->0->>'paired') is null;
  assert (v_leg_list->'release_payload'->'summary'->>'paired') is null;

  v_get := public.cycle_report_command(jsonb_build_object(
    'operation', 'get_release', 'programme_id', current_setting('test.p4_prog'),
    'release_id', current_setting('test.p4_legacy_rel')
  ));
  assert (v_get->'release_payload'->'organizations'->0->>'paired') is null;
  assert (v_get->'release_payload'->'summary'->>'retest_gap') is null;
  assert (v_get->'release_payload'->'city_metrics'->'paired'->>'count') is null;

  v_exp := public.cycle_report_command(jsonb_build_object(
    'operation', 'export_release', 'programme_id', current_setting('test.p4_prog'),
    'release_id', current_setting('test.p4_legacy_rel'), 'format', 'pdf'
  ));
  assert v_exp->'tables'->1->'rows'->0->>4 = 'Insufficient sample';
  assert v_exp->'tables'->1->'rows'->0->>5 = 'Insufficient sample';
end $$;

reset role;
do $$
begin
  -- Underlying immutable frozen_payload row stays untouched
  assert (
    select frozen_payload->'organizations'->0->>'paired'
      from ams_private.cycle_report_releases
     where id = current_setting('test.p4_legacy_rel')::uuid
  ) = '3';
end $$;
set local role authenticated;

-- 2. Finding 9 & 10: Admin uploads government_id + profile_photo with holds;
--    regular coach sees ZERO government_id rows and redacted hold_basis;
--    duplicate evidence_files hold protects shared storage object;
--    run_cleanup enqueues new AND previously orphaned verified ID objects cleanly.
select set_config('test.claims', '{"aal":"aal1"}', true);
select set_config('request.jwt.claim.sub', :'p4_adm', true);
do $$
declare
  v_org text := current_setting('test.p4_org');
  v_ath1 text := current_setting('test.p4_ath1');
  v_ath2 text := current_setting('test.p4_ath2');
  v_p1 jsonb; v_c1 jsonb; v_ev1 jsonb;
  v_p2 jsonb; v_c2 jsonb; v_ev2 jsonb;
  v_p3 jsonb; v_c3 jsonb; v_ev3 jsonb; v_ev3_dup jsonb;
  v_p4 jsonb; v_c4 jsonb; v_ev4 jsonb;
  v_adm_list jsonb;
begin
  -- Normal verified ID to be purged by run_cleanup
  v_p1 := public.storage_media_command(jsonb_build_object(
    'operation', 'prepare_upload', 'organization_id', v_org, 'athlete_id', v_ath1,
    'purpose', 'government_id', 'mime_type', 'application/pdf', 'size_bytes', 2048
  ));
  v_c1 := public.storage_media_command(jsonb_build_object('operation', 'confirm_upload', 'storage_object_id', v_p1->>'storage_object_id'));
  v_ev1 := public.consent_evidence_command(jsonb_build_object(
    'operation', 'register_evidence', 'organization_id', v_org, 'athlete_id', v_ath1,
    'evidence_kind', 'government_id', 'file_ref', v_c1->>'file_ref'
  ));
  perform public.consent_evidence_command(jsonb_build_object(
    'operation', 'place_evidence_hold', 'evidence_file_id', v_ev1->>'evidence_file_id', 'basis', 'Safeguarding #99'
  ));

  -- Profile photo with hold (coach sees photo row but redacted hold_basis)
  v_p2 := public.storage_media_command(jsonb_build_object(
    'operation', 'prepare_upload', 'organization_id', v_org, 'athlete_id', v_ath1,
    'purpose', 'profile_photo', 'mime_type', 'image/jpeg', 'size_bytes', 1024
  ));
  v_c2 := public.storage_media_command(jsonb_build_object('operation', 'confirm_upload', 'storage_object_id', v_p2->>'storage_object_id'));
  v_ev2 := public.consent_evidence_command(jsonb_build_object(
    'operation', 'register_evidence', 'organization_id', v_org, 'athlete_id', v_ath1,
    'evidence_kind', 'profile_photo', 'file_ref', v_c2->>'file_ref'
  ));
  perform public.consent_evidence_command(jsonb_build_object(
    'operation', 'place_evidence_hold', 'evidence_file_id', v_ev2->>'evidence_file_id', 'basis', 'Photo hold #77'
  ));

  -- Duplicate evidence reference: ev3 has hold_active=true, ev3_dup points to SAME file_ref with hold_active=false -> storage object MUST stay protected!
  v_p3 := public.storage_media_command(jsonb_build_object(
    'operation', 'prepare_upload', 'organization_id', v_org, 'athlete_id', v_ath2,
    'purpose', 'government_id', 'mime_type', 'application/pdf', 'size_bytes', 2048
  ));
  v_c3 := public.storage_media_command(jsonb_build_object('operation', 'confirm_upload', 'storage_object_id', v_p3->>'storage_object_id'));
  v_ev3 := public.consent_evidence_command(jsonb_build_object(
    'operation', 'register_evidence', 'organization_id', v_org, 'athlete_id', v_ath2,
    'evidence_kind', 'government_id', 'file_ref', v_c3->>'file_ref'
  ));
  perform public.consent_evidence_command(jsonb_build_object(
    'operation', 'place_evidence_hold', 'evidence_file_id', v_ev3->>'evidence_file_id', 'basis', 'Duplicate ref hold'
  ));
  v_ev3_dup := public.consent_evidence_command(jsonb_build_object(
    'operation', 'register_evidence', 'organization_id', v_org, 'athlete_id', v_ath2,
    'evidence_kind', 'government_id', 'file_ref', v_c3->>'file_ref'
  ));

  -- Legacy orphaned storage object (evidence already cleared with purged_at set under old cleanup)
  v_p4 := public.storage_media_command(jsonb_build_object(
    'operation', 'prepare_upload', 'organization_id', v_org, 'athlete_id', v_ath2,
    'purpose', 'school_id', 'mime_type', 'application/pdf', 'size_bytes', 2048
  ));
  v_c4 := public.storage_media_command(jsonb_build_object('operation', 'confirm_upload', 'storage_object_id', v_p4->>'storage_object_id'));
  v_ev4 := public.consent_evidence_command(jsonb_build_object(
    'operation', 'register_evidence', 'organization_id', v_org, 'athlete_id', v_ath2,
    'evidence_kind', 'school_id', 'file_ref', v_c4->>'file_ref'
  ));

  v_adm_list := public.consent_evidence_command(jsonb_build_object(
    'operation', 'list_consents', 'organization_id', v_org, 'athlete_id', v_ath1
  ));
  assert jsonb_array_length(v_adm_list->'evidence_files') = 2;
  assert exists (
    select 1 from jsonb_array_elements(v_adm_list->'evidence_files') ef
     where ef->>'evidence_kind' = 'government_id' and ef->>'hold_basis' = 'Safeguarding #99'
  );

  perform set_config('test.p4_gov_ev', v_ev1->>'evidence_file_id', true);
  perform set_config('test.p4_gov_so', v_p1->>'storage_object_id', true);
  perform set_config('test.p4_dup_ev', v_ev3_dup->>'evidence_file_id', true);
  perform set_config('test.p4_dup_so', v_p3->>'storage_object_id', true);
  perform set_config('test.p4_orph_ev', v_ev4->>'evidence_file_id', true);
  perform set_config('test.p4_orph_so', v_p4->>'storage_object_id', true);
end $$;

select set_config('request.jwt.claim.sub', :'p4_coach', true);
do $$
declare v_coach_list jsonb;
begin
  v_coach_list := public.consent_evidence_command(jsonb_build_object(
    'operation', 'list_consents', 'organization_id', current_setting('test.p4_org'),
    'athlete_id', current_setting('test.p4_ath1')
  ));
  assert not exists (
    select 1 from jsonb_array_elements(v_coach_list->'evidence_files') ef
     where ef->>'evidence_kind' in ('government_id', 'school_id')
  );
  assert jsonb_array_length(v_coach_list->'evidence_files') = 1;
  assert (v_coach_list->'evidence_files'->0->>'hold_basis') is null;
end $$;

reset role;
update ams_private.evidence_files
   set hold_active = false, hold_basis = null, verification_status = 'verified', verified_at = now() - interval '40 days'
 where id = current_setting('test.p4_gov_ev')::uuid;
update ams_private.evidence_files
   set verification_status = 'verified', verified_at = now() - interval '40 days'
 where id = current_setting('test.p4_dup_ev')::uuid;
-- Simulate legacy cleanup that nulled file_ref & set purged_at without touching storage_objects
update ams_private.evidence_files
   set verification_status = 'verified', verified_at = now() - interval '45 days',
       file_ref = null, purged_at = now() - interval '10 days'
 where id = current_setting('test.p4_orph_ev')::uuid;

set local role authenticated;
select set_config('request.jwt.claim.sub', :'p4_sys', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
do $$
declare v_cln jsonb;
begin
  v_cln := public.retention_command('{"operation":"run_cleanup"}'::jsonb);
  assert (v_cln->>'evidence_purged')::int >= 1;
  assert (v_cln->>'orphans_reconciled')::int = 1;
  assert (v_cln->>'storage_purge_queued')::int >= 2;
end $$;
reset role;

-- 1. Unheld verified ID queued for storage deletion
select pg_temp.check_access((select status = 'purge_queued' from ams_private.storage_objects where id = current_setting('test.p4_gov_so')::uuid));
select pg_temp.check_access((select count(*) = 1 from ams_private.storage_purge_queue where storage_object_id = current_setting('test.p4_gov_so')::uuid and status = 'queued'));
-- 2. Duplicate-reference held storage object NOT queued for deletion!
select pg_temp.check_access((select status = 'confirmed' from ams_private.storage_objects where id = current_setting('test.p4_dup_so')::uuid));
select pg_temp.check_access((select count(*) = 0 from ams_private.storage_purge_queue where storage_object_id = current_setting('test.p4_dup_so')::uuid));
-- 3. Legacy orphaned storage object reconciled and queued for deletion!
select pg_temp.check_access((select status = 'purge_queued' from ams_private.storage_objects where id = current_setting('test.p4_orph_so')::uuid));
select pg_temp.check_access((select count(*) = 1 from ams_private.storage_purge_queue where storage_object_id = current_setting('test.p4_orph_so')::uuid and status = 'queued'));

rollback to savepoint pr4_privacy_and_purge;
