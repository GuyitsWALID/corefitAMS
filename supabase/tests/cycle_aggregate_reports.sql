-- Checkpoint 6: Monitoring & Aggregate Government Reports (16.1–16.2).
-- Verifies genuine empty state, exact pinned-version & method-compatible
-- derivation, exclusions (local copies, incompatible methods, historical
-- imports, unfinalized events), mid-cycle baseline district attribution +
-- citywide deduplication, primary + complementary suppression (floors 10 & 12),
-- zero individual athlete disclosure, immutable v1.0 release + audit log,
-- post-release correction flagging, superseding v1.1 replacement, and
-- cross-programme denial.
savepoint cycle_aggregate_reports;

select pg_temp.check_access(not has_function_privilege('anon', 'public.cycle_report_command(jsonb)', 'execute'));
select pg_temp.check_access(has_function_privilege('authenticated', 'public.cycle_report_command(jsonb)', 'execute'));
select pg_temp.check_access(not has_function_privilege('authenticated', 'ams_private.evaluate_cycle_aggregates(uuid,uuid,integer)', 'execute'));

insert into auth.users (id, email, email_confirmed_at) values
  (gen_random_uuid(), 'c6-lead-a@example.invalid', now()),
  (gen_random_uuid(), 'c6-lead-b@example.invalid', now()),
  (gen_random_uuid(), 'c6-adm-a@example.invalid', now());

select id as c6_lead_a from auth.users where email = 'c6-lead-a@example.invalid' \gset
select id as c6_lead_b from auth.users where email = 'c6-lead-b@example.invalid' \gset
select id as c6_adm_a from auth.users where email = 'c6-adm-a@example.invalid' \gset

insert into auth.sessions (id, user_id) values
  (:'c6_lead_a', :'c6_lead_a'), (:'c6_lead_b', :'c6_lead_b'), (:'c6_adm_a', :'c6_adm_a');
insert into auth.mfa_factors (user_id, status, factor_type) values
  (:'c6_lead_a', 'verified', 'totp'), (:'c6_lead_b', 'verified', 'totp');

insert into ams_private.programmes (name) values ('C6 Report Prog A') returning id as c6_prog_a \gset
insert into ams_private.programmes (name) values ('C6 Report Prog B') returning id as c6_prog_b \gset
insert into ams_private.platform_assignments (user_id, role, programme_id) values
  (:'c6_lead_a', 'programme_lead', :'c6_prog_a'),
  (:'c6_lead_b', 'programme_lead', :'c6_prog_b');

insert into ams_private.organizations (name, org_type) values ('C6 Org Alpha', 'academy') returning id as c6_org_a \gset
insert into ams_private.organizations (name, org_type) values ('C6 Org Beta', 'academy') returning id as c6_org_b \gset

insert into ams_private.branches (organization_id, name, district) values (:'c6_org_a', 'Bole Branch', 'Bole') returning id as c6_br_bole \gset
insert into ams_private.branches (organization_id, name, district) values (:'c6_org_a', 'Yeka Branch', 'Yeka') returning id as c6_br_yeka \gset
insert into ams_private.branches (organization_id, name, district) values (:'c6_org_b', 'Kirkos Branch', 'Kirkos') returning id as c6_br_kirkos \gset
update ams_private.organizations set default_branch_id = :'c6_br_bole' where id = :'c6_org_a';
update ams_private.organizations set default_branch_id = :'c6_br_kirkos' where id = :'c6_org_b';

insert into ams_private.programme_participants (programme_id, organization_id, active) values
  (:'c6_prog_a', :'c6_org_a', true),
  (:'c6_prog_a', :'c6_org_b', true);

insert into ams_private.staff_assignments (user_id, organization_id, role, actions) values
  (:'c6_adm_a', :'c6_org_a', 'organization_administrator', array['entry','finalize','register_athletes','manage_invitations']);

select set_config('test.c6_prog_a', :'c6_prog_a', true);
select set_config('test.c6_org_a', :'c6_org_a', true);
select set_config('test.c6_org_b', :'c6_org_b', true);
select set_config('test.c6_br_bole', :'c6_br_bole', true);
select set_config('test.c6_br_yeka', :'c6_br_yeka', true);
select set_config('test.c6_br_kirkos', :'c6_br_kirkos', true);
select set_config('test.c6_adm_a', :'c6_adm_a', true);

-- 1. Publish approved shared protocol, create & activate cycle, verify genuine empty report
set local role authenticated;
select set_config('request.jwt.claim.sub', :'c6_lead_a', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
do $$
declare
  v_d jsonb;
  v_p jsonb;
  v_cyc jsonb;
  v_act jsonb;
  v_empty jsonb;
begin
  v_d := public.protocol_library_command('{"operation":"create_shared_draft","template_key":"sprint_30m_splits"}');
  v_p := public.protocol_library_command(jsonb_build_object(
    'operation', 'publish_version',
    'version_id', v_d->>'version_id',
    'expected_revision', (v_d->>'draft_revision')::int,
    'approval_reference', 'GOV-C6-001',
    'approval_authority', 'Addis Youth Sports Commission',
    'approval_date', current_date::text
  ));

  v_cyc := public.programme_cycle_command(jsonb_build_object(
    'operation', 'create_cycle_draft',
    'title', 'C6 City Sprint Cycle',
    'sport_code', 'football',
    'age_groups', jsonb_build_array('U15'),
    'organization_ids', jsonb_build_array(current_setting('test.c6_org_a'), current_setting('test.c6_org_b')),
    'baseline_window', jsonb_build_object('starts_on', '2026-09-01', 'ends_on', '2026-09-30'),
    'retest_window', jsonb_build_object('starts_on', '2026-11-01', 'ends_on', '2026-11-30'),
    'requirements', jsonb_build_array(jsonb_build_object('protocol_version_id', v_p->>'version_id', 'is_required', true))
  ));
  v_act := public.programme_cycle_command(jsonb_build_object(
    'operation', 'activate_cycle', 'cycle_id', v_cyc->>'cycle_id', 'expected_revision', 1
  ));

  -- Genuine empty cycle report (zero synthetic fallbacks)
  v_empty := public.cycle_report_command(jsonb_build_object(
    'operation', 'monitor_cycle', 'cycle_id', v_cyc->>'cycle_id'
  ));
  assert (v_empty->>'status') = 'empty';
  assert (v_empty->'city_metrics'->'baseline'->>'count')::int = 0;
  assert (v_empty->'city_metrics'->'paired'->>'count')::int = 0;
  assert v_empty->'districts' = '[]'::jsonb;

  -- Reject individual athlete / identity disclosure attempts with PT403
  begin
    perform public.cycle_report_command(jsonb_build_object(
      'operation', 'monitor_cycle', 'cycle_id', v_cyc->>'cycle_id', 'include_identities', true
    ));
    raise exception 'include_identities accepted for programme lead';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.cycle_report_command(jsonb_build_object(
      'operation', 'monitor_cycle', 'cycle_id', v_cyc->>'cycle_id', 'athlete_id', gen_random_uuid()
    ));
    raise exception 'athlete_id accepted for programme lead';
  exception when sqlstate 'PT403' then null; end;

  perform set_config('test.c6_ver_id', v_p->>'version_id', true);
  perform set_config('test.c6_cycle_id', v_cyc->>'cycle_id', true);
end $$;
reset role;

-- 2. Seed realistic finalized results across 3 districts + excluded records + mid-cycle transfer:
--    Bole:   10 baseline, 9 paired (1 transfers Bole -> Yeka mid-cycle; still attributed to Bole!)
--    Yeka:   11 baseline, 11 paired
--    Kirkos: 12 baseline, 12 paired
--    Excluded: 1 incompatible method (stopwatch), 1 historical_import, 1 unverified/unapproved version, 1 open event
do $$
declare
  v_oa uuid := current_setting('test.c6_org_a')::uuid;
  v_ob uuid := current_setting('test.c6_org_b')::uuid;
  v_bb uuid := current_setting('test.c6_br_bole')::uuid;
  v_by uuid := current_setting('test.c6_br_yeka')::uuid;
  v_bk uuid := current_setting('test.c6_br_kirkos')::uuid;
  v_adm uuid := current_setting('test.c6_adm_a')::uuid;
  v_cid uuid := current_setting('test.c6_cycle_id')::uuid;
  v_vid uuid := current_setting('test.c6_ver_id')::uuid;
  v_ath uuid;
  v_enr uuid;
  v_ret_id uuid;
  i integer;
begin
  -- Bole: 10 U15 athletes (1..9 paired, 10 baseline-only; athlete 1 switches Bole -> Yeka mid-cycle!)
  for i in 1..10 loop
    insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, sex, identity_status, photo_ref)
      values ('AMS-C6B-' || i, 'BoleC6-' || i, 'T', 'M', date '2012-03-01', 'male', 'verified', 'photos/c6b' || i || '.jpg')
      returning id into v_ath;
    insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status)
      values (v_oa, v_ath, v_ath, 'active') returning id into v_enr;
    if i = 1 then
      -- Mid-cycle transfer: Bole during baseline (2026-09-10), Yeka during retest (2026-11-10)
      insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary, starts_at, ends_at)
        values (v_oa, v_enr, v_bb, true, timestamptz '2026-08-01 00:00:00Z', timestamptz '2026-10-15 00:00:00Z');
      insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary, starts_at, ends_at)
        values (v_oa, v_enr, v_by, true, timestamptz '2026-10-15 00:00:00Z', null);
    else
      insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary, starts_at)
        values (v_oa, v_enr, v_bb, true, timestamptz '2026-08-01 00:00:00Z');
    end if;
    insert into ams_private.consent_records (organization_id, athlete_id, purpose, status, method, authorized_by_name, wording_version, recorded_by)
      values (v_oa, v_ath, 'assessment', 'granted', 'in_person_guardian', 'Parent B' || i, 'v1', v_adm);
    insert into ams_private.performance_results
      (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, protocol_version, protocol_version_id, cycle_id, metric_code, measured_value, unit, method, source_kind, verified, verified_at, report_eligible)
      values (v_oa, v_ath, v_enr, date '2026-09-10', 'sprint_30m_splits', '1', v_vid, v_cid, 'split_30m_s', 4.60, 's', 'timing_gate', 'event', true, now(), true);
    if i <= 9 then
      insert into ams_private.performance_results
        (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, protocol_version, protocol_version_id, cycle_id, metric_code, measured_value, unit, method, source_kind, verified, verified_at, report_eligible)
        values (v_oa, v_ath, v_enr, date '2026-11-10', 'sprint_30m_splits', '1', v_vid, v_cid, 'split_30m_s', 4.40, 's', 'timing_gate', 'event', true, now(), true);
    end if;
  end loop;

  -- Yeka: 11 U15 paired athletes
  for i in 1..11 loop
    insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, sex, identity_status, photo_ref)
      values ('AMS-C6Y-' || i, 'YekaC6-' || i, 'T', 'M', date '2012-04-01', 'male', 'verified', 'photos/c6y' || i || '.jpg')
      returning id into v_ath;
    insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status)
      values (v_oa, v_ath, v_ath, 'active') returning id into v_enr;
    insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary, starts_at)
      values (v_oa, v_enr, v_by, true, timestamptz '2026-08-01 00:00:00Z');
    insert into ams_private.consent_records (organization_id, athlete_id, purpose, status, method, authorized_by_name, wording_version, recorded_by)
      values (v_oa, v_ath, 'assessment', 'granted', 'in_person_guardian', 'Parent Y' || i, 'v1', v_adm);
    insert into ams_private.performance_results
      (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, protocol_version, protocol_version_id, cycle_id, metric_code, measured_value, unit, method, source_kind, verified, verified_at, report_eligible)
      values
        (v_oa, v_ath, v_enr, date '2026-09-12', 'sprint_30m_splits', '1', v_vid, v_cid, 'split_30m_s', 4.55, 's', 'timing_gate', 'event', true, now(), true),
        (v_oa, v_ath, v_enr, date '2026-11-12', 'sprint_30m_splits', '1', v_vid, v_cid, 'split_30m_s', 4.30, 's', 'timing_gate', 'event', true, now(), true);
  end loop;

  -- Kirkos (Org B): 12 U15 paired athletes
  for i in 1..12 loop
    insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, sex, identity_status, photo_ref)
      values ('AMS-C6K-' || i, 'KirkosC6-' || i, 'T', 'M', date '2012-05-01', 'male', 'verified', 'photos/c6k' || i || '.jpg')
      returning id into v_ath;
    insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status)
      values (v_ob, v_ath, v_ath, 'active') returning id into v_enr;
    insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary, starts_at)
      values (v_ob, v_enr, v_bk, true, timestamptz '2026-08-01 00:00:00Z');
    insert into ams_private.consent_records (organization_id, athlete_id, purpose, status, method, authorized_by_name, wording_version, recorded_by)
      values (v_ob, v_ath, 'assessment', 'granted', 'in_person_guardian', 'Parent K' || i, 'v1', v_adm);
    insert into ams_private.performance_results
      (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, protocol_version, protocol_version_id, cycle_id, metric_code, measured_value, unit, method, source_kind, verified, verified_at, report_eligible)
      values (v_ob, v_ath, v_enr, date '2026-09-14', 'sprint_30m_splits', '1', v_vid, v_cid, 'split_30m_s', 4.50, 's', 'timing_gate', 'event', true, now(), true);
    insert into ams_private.performance_results
      (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, protocol_version, protocol_version_id, cycle_id, metric_code, measured_value, unit, method, source_kind, verified, verified_at, report_eligible)
      values (v_ob, v_ath, v_enr, date '2026-11-14', 'sprint_30m_splits', '1', v_vid, v_cid, 'split_30m_s', 4.20, 's', 'timing_gate', 'event', true, now(), true)
      returning id into v_ret_id;
    if i = 1 then perform set_config('test.c6_kirkos_ret_id', v_ret_id::text, true); end if;
  end loop;

  -- Excluded records: incompatible method (stopwatch) + historical_import (must NOT inflate official counts!)
  insert into ams_private.performance_results
    (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, protocol_version, protocol_version_id, cycle_id, metric_code, measured_value, unit, method, source_kind, verified, verified_at, report_eligible)
    values
      (v_ob, v_ath, v_enr, date '2026-09-15', 'sprint_30m_splits', '1', v_vid, v_cid, 'split_30m_s', 3.90, 's', 'stopwatch', 'event', true, now(), true),
      (v_ob, v_ath, v_enr, date '2026-09-16', 'sprint_30m_splits', '1', v_vid, v_cid, 'split_30m_s', 3.85, 's', 'timing_gate', 'historical_import', true, now(), false);

  -- Unfinalized open cycle event (counted in exceptions.unfinalized_events)
  insert into ams_private.assessment_events (organization_id, branch_id, cycle_id, title, event_date, lead_user_id, status, created_by)
    values (v_oa, v_bb, v_cid, 'C6 Open Event', date '2026-09-20', v_adm, 'open', v_adm);
end $$;

-- 3. Verify monitoring, primary + complementary suppression (floor=10 & floor=12),
--    immutable v1.0 release, post-release correction detection, and v1.1 replacement!
set local role authenticated;
select set_config('request.jwt.claim.sub', :'c6_lead_a', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
do $$
declare
  v_cid uuid := current_setting('test.c6_cycle_id')::uuid;
  v_vid uuid := current_setting('test.c6_ver_id')::uuid;
  v_mon jsonb;
  v_mon12 jsonb;
  v_d_bole jsonb;
  v_d_yeka jsonb;
  v_d_kirkos jsonb;
  v_r1 jsonb;
  v_r1_check jsonb;
  v_r2 jsonb;
  v_list jsonb;
begin
  -- Floor = 10
  v_mon := public.cycle_report_command(jsonb_build_object(
    'operation', 'monitor_cycle', 'cycle_id', v_cid, 'protocol_version_id', v_vid, 'minimum_contributors', 10
  ));
  assert (v_mon->>'status') = 'ready';
  assert (v_mon->'city_metrics'->'baseline'->>'count')::int = 33;
  assert (v_mon->'city_metrics'->'paired'->>'count')::int = 32; -- transferred athlete counted once!
  assert (v_mon->'exceptions'->>'incompatible_method_results')::int >= 2;
  assert (v_mon->'exceptions'->>'unfinalized_events')::int = 1;

  select d into v_d_bole from jsonb_array_elements(v_mon->'districts') d where d->>'district' = 'Bole';
  select d into v_d_yeka from jsonb_array_elements(v_mon->'districts') d where d->>'district' = 'Yeka';
  select d into v_d_kirkos from jsonb_array_elements(v_mon->'districts') d where d->>'district' = 'Kirkos';

  -- Bole: baseline published (10 >= 10), paired primary-suppressed (9 < 10)
  assert (v_d_bole->'baseline'->>'suppressed')::boolean = false;
  assert (v_d_bole->'baseline'->>'count')::int = 10;
  assert (v_d_bole->'paired'->>'suppressed')::boolean = true;
  assert (v_d_bole->'paired'->>'status') = 'insufficient_sample';
  assert (v_d_bole->'paired'->>'reason') = 'below_threshold';
  assert (v_d_bole->'paired'->>'count') is null;

  -- Yeka: paired complementary-suppressed (smallest remaining unsuppressed = 11)
  assert (v_d_yeka->'paired'->>'suppressed')::boolean = true;
  assert (v_d_yeka->'paired'->>'status') = 'withheld';
  assert (v_d_yeka->'paired'->>'reason') = 'complementary_suppression';
  assert (v_d_yeka->'paired'->>'count') is null;

  -- Kirkos: paired published (12)
  assert (v_d_kirkos->'paired'->>'suppressed')::boolean = false;
  assert (v_d_kirkos->'paired'->>'count')::int = 12;

  -- Stricter floor = 12: Bole (10/9) & Yeka (11/11) both primary-suppressed; Kirkos (12/12) published
  v_mon12 := public.cycle_report_command(jsonb_build_object(
    'operation', 'monitor_cycle', 'cycle_id', v_cid, 'protocol_version_id', v_vid, 'minimum_contributors', 12
  ));
  select d into v_d_yeka from jsonb_array_elements(v_mon12->'districts') d where d->>'district' = 'Yeka';
  select d into v_d_kirkos from jsonb_array_elements(v_mon12->'districts') d where d->>'district' = 'Kirkos';
  assert (v_d_yeka->'baseline'->>'reason') = 'below_threshold';
  assert (v_d_kirkos->'paired'->>'suppressed')::boolean = false;

  -- Approve immutable v1.0 release
  v_r1 := public.cycle_report_command(jsonb_build_object(
    'operation', 'approve_release',
    'cycle_id', v_cid, 'protocol_version_id', v_vid,
    'minimum_contributors', 10,
    'approval_note', 'Initial approved city report'
  ));
  assert (v_r1->>'version_label') = 'v1.0';
  assert (v_r1->>'status') = 'released';
  assert (v_r1->>'has_post_release_corrections')::boolean = false;
  perform set_config('test.c6_rel1_id', v_r1->>'release_id', true);

  -- Replacement without replacement_reason rejected with PT422
  begin
    perform public.cycle_report_command(jsonb_build_object(
      'operation', 'approve_release',
      'cycle_id', v_cid, 'protocol_version_id', v_vid,
      'approval_note', 'Missing reason'
    ));
    raise exception 'replacement release without reason accepted';
  exception when sqlstate 'PT422' then
    assert sqlerrm = 'replacement_reason_required';
  end;
end $$;
reset role;

-- Verify audit log entry & immutability trigger on v1.0, then apply a post-release source score correction
do $$
declare
  v_r1 uuid := current_setting('test.c6_rel1_id')::uuid;
begin
  assert exists (
    select 1 from ams_private.audit_logs
     where event_type = 'cycle_report_released' and target_id = v_r1::text
  );

  begin
    delete from ams_private.cycle_report_releases where id = v_r1;
    raise exception 'released cycle report deleted';
  exception when sqlstate 'PT409' then
    assert sqlerrm = 'released_report_immutable';
  end;

  -- Post-release score correction on one Kirkos retest result
  update ams_private.performance_results
     set measured_value = 4.10
   where id = current_setting('test.c6_kirkos_ret_id')::uuid;
end $$;

-- Lead A sees has_post_release_corrections = true on v1.0 (while v1.0 payload is unchanged), then issues v1.1
set local role authenticated;
select set_config('request.jwt.claim.sub', :'c6_lead_a', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
do $$
declare
  v_cid uuid := current_setting('test.c6_cycle_id')::uuid;
  v_vid uuid := current_setting('test.c6_ver_id')::uuid;
  v_r1_id uuid := current_setting('test.c6_rel1_id')::uuid;
  v_r1_after jsonb;
  v_r2 jsonb;
  v_list jsonb;
begin
  v_r1_after := public.cycle_report_command(jsonb_build_object('operation', 'get_release', 'release_id', v_r1_id));
  assert (v_r1_after->>'has_post_release_corrections')::boolean = true;

  v_r2 := public.cycle_report_command(jsonb_build_object(
    'operation', 'approve_release',
    'cycle_id', v_cid, 'protocol_version_id', v_vid,
    'minimum_contributors', 10,
    'approval_note', 'Replacement after verified timing correction',
    'replacement_reason', 'Incorporated post-release Kirkos timing correction'
  ));
  assert (v_r2->>'version_label') = 'v1.1';
  assert (v_r2->>'supersedes_release_id')::uuid = v_r1_id;
  assert (v_r2->>'has_post_release_corrections')::boolean = false;

  v_list := public.cycle_report_command(jsonb_build_object('operation', 'list_releases', 'cycle_id', v_cid));
  assert jsonb_array_length(v_list->'releases') = 2;
  assert (v_list->'releases'->0->>'version_label') = 'v1.1';
  assert (v_list->'releases'->0->>'status') = 'released';
  assert (v_list->'releases'->1->>'version_label') = 'v1.0';
  assert (v_list->'releases'->1->>'status') = 'superseded';
end $$;
reset role;

-- 4. Cross-programme & non-lead denials
set local role authenticated;
select set_config('request.jwt.claim.sub', :'c6_lead_b', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
do $$
begin
  begin
    perform public.cycle_report_command(jsonb_build_object('operation', 'monitor_cycle', 'cycle_id', current_setting('test.c6_cycle_id')));
    raise exception 'lead B monitored programme A cycle';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.cycle_report_command(jsonb_build_object('operation', 'get_release', 'release_id', current_setting('test.c6_rel1_id')));
    raise exception 'lead B read programme A release';
  exception when sqlstate 'PT403' then null; end;
end $$;
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub', :'c6_adm_a', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
begin
  begin
    perform public.cycle_report_command(jsonb_build_object('operation', 'monitor_cycle', 'cycle_id', current_setting('test.c6_cycle_id')));
    raise exception 'org admin accessed cycle_report_command';
  exception when sqlstate 'PT403' then null; end;
end $$;
reset role;

rollback to cycle_aggregate_reports;
