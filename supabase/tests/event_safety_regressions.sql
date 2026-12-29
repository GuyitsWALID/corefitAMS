-- Regression suite for PR-3 (20261229000300_event_scope_restrictions_finalization.sql):
-- Verifies Findings 6 & 7 and Astra review hardening across assessment_event_command
-- and event_finalization_command.
savepoint pr3_event_safety;

insert into auth.users(id, email, email_confirmed_at) values
  (gen_random_uuid(), 'pr3-lead-b1@example.invalid', now()),
  (gen_random_uuid(), 'pr3-pc-fin@example.invalid', now()),
  (gen_random_uuid(), 'pr3-hc-corr@example.invalid', now()),
  (gen_random_uuid(), 'pr3-b2-coach@example.invalid', now()),
  (gen_random_uuid(), 'pr3-sitea-only@example.invalid', now()),
  (gen_random_uuid(), 'pr3-teama-only@example.invalid', now()),
  (gen_random_uuid(), 'pr3-revoked-st@example.invalid', now()),
  (gen_random_uuid(), 'pr3-orgb-adm@example.invalid', now());

select id as p3_lead from auth.users where email = 'pr3-lead-b1@example.invalid' \gset
select id as p3_pcfin from auth.users where email = 'pr3-pc-fin@example.invalid' \gset
select id as p3_hccorr from auth.users where email = 'pr3-hc-corr@example.invalid' \gset
select id as p3_b2c from auth.users where email = 'pr3-b2-coach@example.invalid' \gset
select id as p3_sitea from auth.users where email = 'pr3-sitea-only@example.invalid' \gset
select id as p3_teama from auth.users where email = 'pr3-teama-only@example.invalid' \gset
select id as p3_rev from auth.users where email = 'pr3-revoked-st@example.invalid' \gset
select id as p3_orgb_adm from auth.users where email = 'pr3-orgb-adm@example.invalid' \gset

insert into auth.sessions(id, user_id) values
  (:'p3_lead', :'p3_lead'), (:'p3_pcfin', :'p3_pcfin'), (:'p3_hccorr', :'p3_hccorr'),
  (:'p3_b2c', :'p3_b2c'), (:'p3_sitea', :'p3_sitea'), (:'p3_teama', :'p3_teama'),
  (:'p3_rev', :'p3_rev'), (:'p3_orgb_adm', :'p3_orgb_adm');

insert into ams_private.organizations(name) values ('PR3 Org A') returning id as p3_orga \gset
insert into ams_private.organizations(name) values ('PR3 Org B') returning id as p3_orgb \gset

insert into ams_private.branches(organization_id, name) values (:'p3_orga', 'A Br1') returning id as p3_br1 \gset
insert into ams_private.branches(organization_id, name) values (:'p3_orga', 'A Br2') returning id as p3_br2 \gset
insert into ams_private.branches(organization_id, name) values (:'p3_orgb', 'B Main') returning id as p3_bbr \gset
update ams_private.organizations set default_branch_id = :'p3_br1' where id = :'p3_orga';
update ams_private.organizations set default_branch_id = :'p3_bbr' where id = :'p3_orgb';

insert into ams_private.sites(organization_id, branch_id, name) values (:'p3_orga', :'p3_br1', 'Site A') returning id as p3_site_a \gset
insert into ams_private.sites(organization_id, branch_id, name) values (:'p3_orga', :'p3_br1', 'Site B') returning id as p3_site_b \gset
insert into ams_private.teams(organization_id, name) values (:'p3_orga', 'Team A') returning id as p3_team_a \gset

insert into ams_private.staff_assignments(user_id, organization_id, branch_id, site_id, team_id, role, actions) values
  (:'p3_lead', :'p3_orga', :'p3_br1', null, null, 'head_coach', array['entry','finalize']) returning id as p3_lead_asgn \gset
insert into ams_private.staff_assignments(user_id, organization_id, branch_id, site_id, team_id, role, actions) values
  (:'p3_pcfin', :'p3_orga', :'p3_br1', null, null, 'performance_coach', array['entry','finalize']),
  (:'p3_hccorr', :'p3_orga', :'p3_br1', null, null, 'head_coach', array['entry','finalize','approve_corrections']),
  (:'p3_b2c', :'p3_orga', :'p3_br2', null, null, 'performance_coach', array['entry']),
  (:'p3_sitea', :'p3_orga', :'p3_br1', :'p3_site_a', null, 'performance_coach', array['entry']),
  (:'p3_teama', :'p3_orga', :'p3_br1', null, :'p3_team_a', 'performance_coach', array['entry']),
  (:'p3_orgb_adm', :'p3_orgb', null, null, null, 'organization_administrator', array['entry','finalize','register_athletes','manage_invitations']);

insert into ams_private.staff_assignments(user_id, organization_id, branch_id, role, actions, revoked_at) values
  (:'p3_rev', :'p3_orga', :'p3_br1', 'performance_coach', array['entry'], now() - interval '1 hour');

-- Protocols: shared sprint + Org B private local protocol
insert into ams_private.protocols(scope, source_key, name_en, name_am, category, created_by)
  values ('shared', 'pr3_sprint_20m', 'PR3 20m Sprint', 'ሩጫ', 'speed', :'p3_lead') returning id as p3_sp_p \gset
insert into ams_private.protocol_versions(protocol_id, version_number, status, purpose, apparatus, instructions_en, instructions_am, reporting_designated, scoring_rule, improvement_direction, designated_metric, measurement_method, metrics_schema, approval_reference, approval_authority, approval_date, published_by, published_at)
  values (:'p3_sp_p', 1, 'published', 'Speed', 'Gates', 'Run', 'ሩጥ', true, 'minimum', 'lower_is_better', 'time_s', 'timing_gate', '[{"code":"time_s","unit":"s"}]'::jsonb, 'REF-P3', 'MoS', '2026-01-01', :'p3_lead', now()) returning id as p3_sp_v \gset

insert into ams_private.protocols(organization_id, scope, name_en, name_am, category, created_by)
  values (:'p3_orgb', 'local', 'Org B Secret Drill', 'ሚስጥር', 'speed', :'p3_orgb_adm') returning id as p3_locb_p \gset
insert into ams_private.protocol_versions(protocol_id, version_number, status, purpose, apparatus, instructions_en, instructions_am, scoring_rule, improvement_direction, designated_metric, measurement_method, metrics_schema, published_by, published_at)
  values (:'p3_locb_p', 1, 'published', 'Secret', 'Gates', 'Secret Org B', 'ሚስጥር', 'minimum', 'lower_is_better', 'time_s', 'timing_gate', '[{"code":"time_s","unit":"s"}]'::jsonb, :'p3_orgb_adm', now()) returning id as p3_locb_v \gset

-- Athletes in Org A:
-- ath_ok: Br1 verified, consented, unrestricted
-- ath_rs: Br1 verified, consented, ACTIVE restriction
-- ath_pr: Br1 PROVISIONAL pending_review, consented
-- ath_b2: Br2 verified, consented
-- ath_merged_src: Br1 verified, initially unrestricted, then merged into restricted ath_rs
insert into ams_private.athletes(ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
  values ('AMS-P3-OK', 'Valid', 'Ath', 'One', '2010-01-01', 'verified', 'p.jpg') returning id as p3_ath_ok \gset
insert into ams_private.athletes(ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
  values ('AMS-P3-RS', 'Restricted', 'Ath', 'Two', '2010-01-02', 'verified', 'p.jpg') returning id as p3_ath_rs \gset
insert into ams_private.athletes(ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
  values (null, 'Provisional', 'Ath', 'Three', '2010-01-03', 'pending_review', null) returning id as p3_ath_pr \gset
insert into ams_private.athletes(ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
  values ('AMS-P3-B2', 'Branch2', 'Ath', 'Four', '2010-01-04', 'verified', 'p.jpg') returning id as p3_ath_b2 \gset
insert into ams_private.athletes(ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
  values ('AMS-P3-MG', 'MergeSrc', 'Ath', 'Five', '2010-01-05', 'verified', 'p.jpg') returning id as p3_ath_mg \gset

insert into ams_private.enrolments(organization_id, athlete_ref, athlete_id, status, is_provisional)
  values (:'p3_orga', :'p3_ath_ok', :'p3_ath_ok', 'active', false) returning id as p3_enr_ok \gset
insert into ams_private.enrolments(organization_id, athlete_ref, athlete_id, status, is_provisional)
  values (:'p3_orga', :'p3_ath_rs', :'p3_ath_rs', 'active', false) returning id as p3_enr_rs \gset
insert into ams_private.enrolments(organization_id, athlete_ref, athlete_id, status, is_provisional)
  values (:'p3_orga', :'p3_ath_pr', :'p3_ath_pr', 'active', true) returning id as p3_enr_pr \gset
insert into ams_private.enrolments(organization_id, athlete_ref, athlete_id, status, is_provisional)
  values (:'p3_orga', :'p3_ath_b2', :'p3_ath_b2', 'active', false) returning id as p3_enr_b2 \gset
insert into ams_private.enrolments(organization_id, athlete_ref, athlete_id, status, is_provisional)
  values (:'p3_orga', :'p3_ath_mg', :'p3_ath_mg', 'active', false) returning id as p3_enr_mg \gset

insert into ams_private.enrolment_branches(organization_id, enrolment_id, branch_id, is_primary) values
  (:'p3_orga', :'p3_enr_ok', :'p3_br1', true),
  (:'p3_orga', :'p3_enr_rs', :'p3_br1', true),
  (:'p3_orga', :'p3_enr_pr', :'p3_br1', true),
  (:'p3_orga', :'p3_enr_b2', :'p3_br2', true),
  (:'p3_orga', :'p3_enr_mg', :'p3_br1', true);

insert into ams_private.consent_records(organization_id, athlete_id, purpose, status, method, authorized_by_name, wording_version, recorded_by) values
  (:'p3_orga', :'p3_ath_ok', 'assessment', 'granted', 'in_person_guardian', 'Parent', 'v1', :'p3_lead'),
  (:'p3_orga', :'p3_ath_rs', 'assessment', 'granted', 'in_person_guardian', 'Parent', 'v1', :'p3_lead'),
  (:'p3_orga', :'p3_ath_pr', 'assessment', 'granted', 'in_person_guardian', 'Parent', 'v1', :'p3_lead'),
  (:'p3_orga', :'p3_ath_b2', 'assessment', 'granted', 'in_person_guardian', 'Parent', 'v1', :'p3_lead'),
  (:'p3_orga', :'p3_ath_mg', 'assessment', 'granted', 'in_person_guardian', 'Parent', 'v1', :'p3_lead');

insert into ams_private.participation_restrictions(organization_id, athlete_id, scope_kind, active, reason, recorded_by)
  values (:'p3_orga', :'p3_ath_rs', 'all_assessments', true, 'Acute injury', :'p3_lead');

select set_config('test.p3_orga', :'p3_orga', true);
select set_config('test.p3_br1', :'p3_br1', true);
select set_config('test.p3_site_b', :'p3_site_b', true);
select set_config('test.p3_sp_v', :'p3_sp_v', true);
select set_config('test.p3_locb_v', :'p3_locb_v', true);
select set_config('test.p3_rev', :'p3_rev', true);
select set_config('test.p3_enr_ok', :'p3_enr_ok', true);
select set_config('test.p3_enr_rs', :'p3_enr_rs', true);
select set_config('test.p3_enr_pr', :'p3_enr_pr', true);
select set_config('test.p3_enr_b2', :'p3_enr_b2', true);
select set_config('test.p3_enr_mg', :'p3_enr_mg', true);

-- Verify private helper is revoked from authenticated
select pg_temp.check_access(not has_function_privilege('authenticated', 'ams_private.can_view_event(uuid)', 'execute'));

set local role authenticated;
select set_config('test.claims', '{"aal":"aal1"}', true);
select set_config('request.jwt.claim.sub', :'p3_lead', true);

-- 1. Create Site B group event; reject Org B local protocol pin & Branch 2 roster add; enforce restriction on save_station_entry
do $$
declare
  v_ev jsonb;
  v_ep jsonb;
  v_def jsonb;
begin
  v_ev := public.assessment_event_command(jsonb_build_object(
    'operation', 'create_event', 'organization_id', current_setting('test.p3_orga'),
    'branch_id', current_setting('test.p3_br1'), 'site_id', current_setting('test.p3_site_b'),
    'title', 'Site B Combine', 'mode', 'group'
  ));
  perform set_config('test.p3_ev', v_ev->>'event_id', true);

  -- Cross-tenant local protocol pinning rejected (Finding 6)
  begin
    perform public.assessment_event_command(jsonb_build_object(
      'operation', 'pin_protocol', 'event_id', v_ev->>'event_id',
      'protocol_version_id', current_setting('test.p3_locb_v')
    ));
    raise exception 'foreign local protocol pinned';
  exception when sqlstate 'PT403' then null; end;

  -- Shared protocol pins cleanly with revoked coach assigned to test confirm_station denial
  v_ep := public.assessment_event_command(jsonb_build_object(
    'operation', 'pin_protocol', 'event_id', v_ev->>'event_id',
    'protocol_version_id', current_setting('test.p3_sp_v'),
    'station_name', 'Sprint', 'assigned_coach_id', current_setting('test.p3_rev')
  ));
  perform set_config('test.p3_ep', v_ep->>'event_protocol_id', true);

  -- Cross-branch athlete addition rejected (Finding 6)
  begin
    perform public.assessment_event_command(jsonb_build_object(
      'operation', 'add_roster', 'event_id', v_ev->>'event_id',
      'enrolment_id', current_setting('test.p3_enr_b2')
    ));
    raise exception 'cross-branch athlete added to Br1 event';
  exception when sqlstate 'PT403' then null; end;

  perform public.assessment_event_command(jsonb_build_object('operation', 'add_roster', 'event_id', v_ev->>'event_id', 'enrolment_id', current_setting('test.p3_enr_ok')));
  perform public.assessment_event_command(jsonb_build_object('operation', 'add_roster', 'event_id', v_ev->>'event_id', 'enrolment_id', current_setting('test.p3_enr_rs')));
  perform public.assessment_event_command(jsonb_build_object('operation', 'add_roster', 'event_id', v_ev->>'event_id', 'enrolment_id', current_setting('test.p3_enr_pr')));
  perform public.assessment_event_command(jsonb_build_object('operation', 'add_roster', 'event_id', v_ev->>'event_id', 'enrolment_id', current_setting('test.p3_enr_mg')));

  -- Online save_station_entry rejects completed entry for medically restricted athlete (Finding 6)
  begin
    perform public.assessment_event_command(jsonb_build_object(
      'operation', 'save_station_entry', 'event_protocol_id', v_ep->>'event_protocol_id',
      'enrolment_id', current_setting('test.p3_enr_rs'),
      'entry_status', 'completed', 'readings', jsonb_build_object('time_s', 3.40)
    ));
    raise exception 'online save_station_entry allowed restricted athlete';
  exception when sqlstate 'PT409' then
    assert sqlerrm = 'athlete_restricted';
  end;

  -- Deferred entry IS allowed for restricted athlete
  v_def := public.assessment_event_command(jsonb_build_object(
    'operation', 'save_station_entry', 'event_protocol_id', v_ep->>'event_protocol_id',
    'enrolment_id', current_setting('test.p3_enr_rs'),
    'entry_status', 'deferred', 'defer_reason', 'Active injury restriction'
  ));
  assert v_def->>'entry_status' = 'deferred';

  -- Save completed entries for valid, provisional, and pre-merge athletes
  perform public.assessment_event_command(jsonb_build_object(
    'operation', 'save_station_entry', 'event_protocol_id', v_ep->>'event_protocol_id',
    'enrolment_id', current_setting('test.p3_enr_ok'),
    'entry_status', 'completed', 'readings', jsonb_build_object('time_s', 3.35)
  ));
  perform public.assessment_event_command(jsonb_build_object(
    'operation', 'save_station_entry', 'event_protocol_id', v_ep->>'event_protocol_id',
    'enrolment_id', current_setting('test.p3_enr_pr'),
    'entry_status', 'completed', 'readings', jsonb_build_object('time_s', 3.60)
  ));
  perform public.assessment_event_command(jsonb_build_object(
    'operation', 'save_station_entry', 'event_protocol_id', v_ep->>'event_protocol_id',
    'enrolment_id', current_setting('test.p3_enr_mg'),
    'entry_status', 'completed', 'readings', jsonb_build_object('time_s', 3.50)
  ));
end $$;

-- 2. Independent Site-only (Site A) and Team-only (Team A) coaches MUST NOT see Site B / branch-wide event
select set_config('request.jwt.claim.sub', :'p3_sitea', true);
do $$
begin
  assert jsonb_array_length(public.assessment_event_command(jsonb_build_object(
    'operation', 'list_events', 'organization_id', current_setting('test.p3_orga')
  ))->'events') = 0;
  begin
    perform public.assessment_event_command(jsonb_build_object('operation', 'get_event', 'event_id', current_setting('test.p3_ev')));
    raise exception 'Site-A-only coach read Site-B event';
  exception when sqlstate 'PT403' then null; end;
end $$;

select set_config('request.jwt.claim.sub', :'p3_teama', true);
do $$
begin
  assert jsonb_array_length(public.assessment_event_command(jsonb_build_object(
    'operation', 'list_events', 'organization_id', current_setting('test.p3_orga')
  ))->'events') = 0;
  begin
    perform public.assessment_event_command(jsonb_build_object('operation', 'get_event', 'event_id', current_setting('test.p3_ev')));
    raise exception 'Team-A-only coach read branch-wide event';
  exception when sqlstate 'PT403' then null; end;
  begin
    perform public.assessment_event_command(jsonb_build_object('operation', 'get_event_progress', 'event_id', current_setting('test.p3_ev')));
    raise exception 'Team-A-only coach read branch-wide progress';
  exception when sqlstate 'PT403' then null; end;
end $$;

-- 3. Post-merge identity re-point onto restricted athlete MUST block subsequent save_station_entry AND finalize_event promotion
reset role;
update ams_private.enrolments
   set athlete_id = :'p3_ath_rs', athlete_ref = :'p3_ath_rs'
 where id = :'p3_enr_mg';

set local role authenticated;
select set_config('request.jwt.claim.sub', :'p3_lead', true);
do $$
begin
  begin
    perform public.assessment_event_command(jsonb_build_object(
      'operation', 'save_station_entry', 'event_protocol_id', current_setting('test.p3_ep'),
      'enrolment_id', current_setting('test.p3_enr_mg'),
      'entry_status', 'completed', 'readings', jsonb_build_object('time_s', 3.49)
    ));
    raise exception 'merged enrolment bypassed target athlete restriction on save_station_entry';
  exception when sqlstate 'PT409' then
    assert sqlerrm = 'athlete_restricted';
  end;
end $$;

-- 4. Revoked lead cannot pin_protocol; revoked station coach cannot confirm_station
reset role;
update ams_private.staff_assignments set revoked_at = now() where id = :'p3_lead_asgn';
set local role authenticated;
select set_config('request.jwt.claim.sub', :'p3_lead', true);
do $$
begin
  begin
    perform public.assessment_event_command(jsonb_build_object(
      'operation', 'pin_protocol', 'event_id', current_setting('test.p3_ev'),
      'protocol_version_id', current_setting('test.p3_sp_v'), 'station_name', 'RevokedLeadStation'
    ));
    raise exception 'revoked lead pinned protocol';
  exception when sqlstate 'PT403' then null; end;
end $$;
reset role;
update ams_private.staff_assignments set revoked_at = null where id = :'p3_lead_asgn';

set local role authenticated;
select set_config('request.jwt.claim.sub', :'p3_rev', true);
do $$
begin
  begin
    perform public.event_finalization_command(jsonb_build_object(
      'operation', 'confirm_station', 'event_protocol_id', current_setting('test.p3_ep')
    ));
    raise exception 'revoked coach confirmed station';
  exception when sqlstate 'PT403' then null; end;
end $$;

-- 5. Malformed override_unconfirmed returns PT422; finalize_event promotes ONLY valid verified athlete (official_results_count = 1),
--    excludes both ath_rs and merged-to-restricted ath_mg, routes provisional ath_pr to provisional_attempts, and replays idempotently.
reset role;
update ams_private.event_entries
   set entry_status = 'completed', defer_reason = null, readings = '{"time_s": 3.45}'::jsonb
 where event_id = current_setting('test.p3_ev')::uuid
   and enrolment_id = current_setting('test.p3_enr_rs')::uuid;

set local role authenticated;
select set_config('request.jwt.claim.sub', :'p3_lead', true);
do $$
declare
  v_fin1 jsonb;
  v_fin2 jsonb;
  v_req uuid := gen_random_uuid();
begin
  begin
    perform public.event_finalization_command(jsonb_build_object(
      'operation', 'finalize_event', 'event_id', current_setting('test.p3_ev'),
      'request_id', v_req, 'override_unconfirmed', 'not-a-bool'
    ));
    raise exception 'malformed override_unconfirmed accepted';
  exception when sqlstate 'PT422' then null; end;

  perform public.event_finalization_command(jsonb_build_object(
    'operation', 'confirm_station', 'event_protocol_id', current_setting('test.p3_ep')
  ));
  v_fin1 := public.event_finalization_command(jsonb_build_object(
    'operation', 'finalize_event', 'event_id', current_setting('test.p3_ev'), 'request_id', v_req
  ));
  assert (v_fin1->>'official_results_count')::int = 1;
  assert (v_fin1->>'replayed')::boolean = false;

  v_fin2 := public.event_finalization_command(jsonb_build_object(
    'operation', 'finalize_event', 'event_id', current_setting('test.p3_ev'), 'request_id', v_req
  ));
  assert (v_fin2->>'replayed')::boolean = true;
  assert (v_fin2->>'receipt_id') = (v_fin1->>'receipt_id');
end $$;
reset role;

select pg_temp.check_access((select count(*) from ams_private.performance_results where organization_id = :'p3_orga') = 1);
select pg_temp.check_access((select athlete_id = :'p3_ath_ok' from ams_private.performance_results where organization_id = :'p3_orga'));
select pg_temp.check_access((select count(*) from ams_private.provisional_attempts where organization_id = :'p3_orga' and athlete_id = :'p3_ath_pr' and status = 'pending') = 1);

select id as p3_res_ok from ams_private.performance_results where organization_id = :'p3_orga' limit 1 \gset
select set_config('test.p3_res_ok', :'p3_res_ok', true);

-- 6. Cross-branch request_correction denied; self-approval raises self_approval_forbidden;
--    Performance Coach without approve_corrections denied; ended enrolment blocks approval;
--    re-activated enrolment allows Head Coach WITH approve_corrections.
set local role authenticated;
select set_config('request.jwt.claim.sub', :'p3_b2c', true);
do $$
begin
  begin
    perform public.event_finalization_command(jsonb_build_object(
      'operation', 'request_correction', 'result_id', current_setting('test.p3_res_ok'),
      'new_value', 3.20, 'reason', 'Cross-branch probe'
    ));
    raise exception 'Branch-2 coach requested correction on Branch-1 result';
  exception when sqlstate 'PT403' then null; end;
end $$;

select set_config('request.jwt.claim.sub', :'p3_lead', true);
do $$
declare v_corr jsonb;
begin
  v_corr := public.event_finalization_command(jsonb_build_object(
    'operation', 'request_correction', 'result_id', current_setting('test.p3_res_ok'),
    'new_value', 3.30, 'reason', 'Verified gate log'
  ));
  perform set_config('test.p3_corr_id', v_corr->>'correction_id', true);

  begin
    perform public.event_finalization_command(jsonb_build_object(
      'operation', 'approve_correction', 'correction_id', v_corr->>'correction_id'
    ));
    raise exception 'self-approval allowed';
  exception when sqlstate 'PT403' then
    assert sqlerrm = 'self_approval_forbidden';
  end;
end $$;

select set_config('request.jwt.claim.sub', :'p3_pcfin', true);
do $$
begin
  begin
    perform public.event_finalization_command(jsonb_build_object(
      'operation', 'approve_correction', 'correction_id', current_setting('test.p3_corr_id')
    ));
    raise exception 'Performance Coach without approve_corrections approved correction';
  exception when sqlstate 'PT403' then null; end;
end $$;

-- End enrolment while correction is pending (enrolment_branches stays open, matching end_enrolment) -> approve_correction MUST fail!
reset role;
update ams_private.enrolments set status = 'ended', ended_at = now() where id = :'p3_enr_ok';

set local role authenticated;
select set_config('request.jwt.claim.sub', :'p3_hccorr', true);
do $$
begin
  begin
    perform public.event_finalization_command(jsonb_build_object(
      'operation', 'approve_correction', 'correction_id', current_setting('test.p3_corr_id')
    ));
    raise exception 'ended enrolment correction approved';
  exception when sqlstate 'PT403' then null; end;
end $$;

reset role;
update ams_private.enrolments set status = 'active', ended_at = null where id = :'p3_enr_ok';

set local role authenticated;
select set_config('request.jwt.claim.sub', :'p3_hccorr', true);
do $$
declare v_app jsonb;
begin
  v_app := public.event_finalization_command(jsonb_build_object(
    'operation', 'approve_correction', 'correction_id', current_setting('test.p3_corr_id')
  ));
  assert v_app->>'status' = 'approved';
end $$;

-- 7. Inactive organization blocks get_event (Finding 6)
reset role;
update ams_private.organizations set active = false where id = :'p3_orga';
set local role authenticated;
select set_config('request.jwt.claim.sub', :'p3_lead', true);
do $$
begin
  begin
    perform public.assessment_event_command(jsonb_build_object('operation', 'get_event', 'event_id', current_setting('test.p3_ev')));
    raise exception 'inactive-org coach read get_event';
  exception when sqlstate 'PT403' then null; end;
end $$;

reset role;
rollback to savepoint pr3_event_safety;
