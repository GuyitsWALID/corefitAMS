-- Checkpoint 5: Delivery & Measurement (15.1–15.2) SQL verification.
-- Verifies deduplicated mandatory activation notices (in_app + pending email),
-- separate worker delivery, scoped org/staff cycle reads, cycle-bound events,
-- local-copy rejection, cohort/consent/restriction enforcement, idempotent
-- offline sync & capture retries, finalization permission boundaries, and
-- two-person independent corrections preserving cycle_id & protocol_version_id.
savepoint cycle_delivery_measurement;

select pg_temp.check_access(not has_function_privilege('authenticated', 'ams_private.org_cycle_payload(uuid,uuid)', 'execute'));

insert into auth.users (id, email, email_confirmed_at) values
  (gen_random_uuid(), 'c5-lead@example.invalid', now()),
  (gen_random_uuid(), 'c5-adm-in@example.invalid', now()),
  (gen_random_uuid(), 'c5-adm-out@example.invalid', now()),
  (gen_random_uuid(), 'c5-hc-in@example.invalid', now()),
  (gen_random_uuid(), 'c5-pc-in@example.invalid', now());

select id as c5_lead from auth.users where email = 'c5-lead@example.invalid' \gset
select id as c5_adm_in from auth.users where email = 'c5-adm-in@example.invalid' \gset
select id as c5_adm_out from auth.users where email = 'c5-adm-out@example.invalid' \gset
select id as c5_hc_in from auth.users where email = 'c5-hc-in@example.invalid' \gset
select id as c5_pc_in from auth.users where email = 'c5-pc-in@example.invalid' \gset

insert into auth.sessions (id, user_id) values
  (:'c5_lead', :'c5_lead'),
  (:'c5_adm_in', :'c5_adm_in'),
  (:'c5_adm_out', :'c5_adm_out'),
  (:'c5_hc_in', :'c5_hc_in'),
  (:'c5_pc_in', :'c5_pc_in');

insert into auth.mfa_factors (user_id, status, factor_type) values
  (:'c5_lead', 'verified', 'totp');

insert into ams_private.programmes (name) values ('C5 Delivery Programme') returning id as c5_prog \gset
insert into ams_private.platform_assignments (user_id, role, programme_id)
  values (:'c5_lead', 'programme_lead', :'c5_prog');

insert into ams_private.organizations (name, org_type) values ('C5 Participating Club', 'academy') returning id as c5_org_in \gset
insert into ams_private.organizations (name, org_type) values ('C5 Non-Participating Club', 'academy') returning id as c5_org_out \gset

insert into ams_private.branches (organization_id, name, district) values (:'c5_org_in', 'Bole', 'Bole') returning id as c5_br_in \gset
insert into ams_private.branches (organization_id, name, district) values (:'c5_org_out', 'Yeka', 'Yeka') returning id as c5_br_out \gset
update ams_private.organizations set default_branch_id = :'c5_br_in' where id = :'c5_org_in';
update ams_private.organizations set default_branch_id = :'c5_br_out' where id = :'c5_org_out';

insert into ams_private.programme_participants (programme_id, organization_id, active)
  values (:'c5_prog', :'c5_org_in', true);

insert into ams_private.staff_assignments (user_id, organization_id, role, actions) values
  (:'c5_adm_in', :'c5_org_in', 'organization_administrator', array['entry','finalize','register_athletes','manage_invitations']),
  (:'c5_adm_out', :'c5_org_out', 'organization_administrator', array['entry','finalize','register_athletes','manage_invitations']);

insert into ams_private.staff_assignments (user_id, organization_id, branch_id, role, actions) values
  (:'c5_hc_in', :'c5_org_in', :'c5_br_in', 'head_coach', array['entry','finalize']),
  (:'c5_pc_in', :'c5_org_in', :'c5_br_in', 'performance_coach', array['entry']);

-- Opt out of optional notices for c5_adm_in to prove mandatory 'administrative' notices are still queued!
insert into ams_private.notice_preferences (user_id, optional_enabled, push_enabled)
  values (:'c5_adm_in', false, false);

-- Seed 4 athletes in c5_org_in:
--   ath_ok: U15 (born 2012-03-01), active assessment consent
--   ath_noconsent: U15, NO assessment consent
--   ath_restricted: U15, active assessment consent + active participation restriction
--   ath_senior: Senior (born 2000-01-01), ineligible for U15 cycle
insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, sex, identity_status, photo_ref)
  values ('AMS-C5-1', 'OkAth', 'T', 'M', date '2012-03-01', 'male', 'verified', 'photos/c5-1.jpg') returning id as c5_ath_ok \gset
insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, sex, identity_status, photo_ref)
  values ('AMS-C5-2', 'NoConsent', 'T', 'M', date '2012-03-01', 'male', 'verified', 'photos/c5-2.jpg') returning id as c5_ath_nc \gset
insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, sex, identity_status, photo_ref)
  values ('AMS-C5-3', 'Restricted', 'T', 'M', date '2012-03-01', 'male', 'verified', 'photos/c5-3.jpg') returning id as c5_ath_res \gset
insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, sex, identity_status, photo_ref)
  values ('AMS-C5-4', 'SeniorAth', 'T', 'M', date '2000-01-01', 'male', 'verified', 'photos/c5-4.jpg') returning id as c5_ath_sen \gset

insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status)
  values (:'c5_org_in', :'c5_ath_ok', :'c5_ath_ok', 'active') returning id as c5_enr_ok \gset
insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status)
  values (:'c5_org_in', :'c5_ath_nc', :'c5_ath_nc', 'active') returning id as c5_enr_nc \gset
insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status)
  values (:'c5_org_in', :'c5_ath_res', :'c5_ath_res', 'active') returning id as c5_enr_res \gset
insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status)
  values (:'c5_org_in', :'c5_ath_sen', :'c5_ath_sen', 'active') returning id as c5_enr_sen \gset

insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary) values
  (:'c5_org_in', :'c5_enr_ok', :'c5_br_in', true),
  (:'c5_org_in', :'c5_enr_nc', :'c5_br_in', true),
  (:'c5_org_in', :'c5_enr_res', :'c5_br_in', true),
  (:'c5_org_in', :'c5_enr_sen', :'c5_br_in', true);

insert into ams_private.consent_records (
  organization_id, athlete_id, purpose, status, method, authorized_by_name, wording_version, recorded_by
) values
  (:'c5_org_in', :'c5_ath_ok', 'assessment', 'granted', 'in_person_guardian', 'Parent Ok', 'v1', :'c5_adm_in'),
  (:'c5_org_in', :'c5_ath_res', 'assessment', 'granted', 'in_person_guardian', 'Parent Res', 'v1', :'c5_adm_in');

insert into ams_private.participation_restrictions (
  organization_id, athlete_id, scope_kind, active, reason, recorded_by
) values (:'c5_org_in', :'c5_ath_res', 'all_assessments', true, 'Hamstring strain', :'c5_hc_in');

select set_config('test.c5_org_in', :'c5_org_in', true);
select set_config('test.c5_org_out', :'c5_org_out', true);
select set_config('test.c5_br_in', :'c5_br_in', true);
select set_config('test.c5_enr_ok', :'c5_enr_ok', true);
select set_config('test.c5_enr_nc', :'c5_enr_nc', true);
select set_config('test.c5_enr_res', :'c5_enr_res', true);
select set_config('test.c5_enr_sen', :'c5_enr_sen', true);
select set_config('test.c5_adm_in', :'c5_adm_in', true);
select set_config('test.c5_adm_out', :'c5_adm_out', true);

-- 1. Programme Lead publishes an approved shared protocol, creates & activates a U15 cycle
set local role authenticated;
select set_config('request.jwt.claim.sub', :'c5_lead', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
do $$
declare
  v_d jsonb;
  v_p jsonb;
  v_cyc jsonb;
  v_act jsonb;
  v_retry jsonb;
  v_req uuid := gen_random_uuid();
begin
  v_d := public.protocol_library_command('{"operation":"create_shared_draft","template_key":"sprint_30m_splits"}');
  v_p := public.protocol_library_command(jsonb_build_object(
    'operation', 'publish_version',
    'version_id', v_d->>'version_id',
    'expected_revision', (v_d->>'draft_revision')::int,
    'approval_reference', 'GOV-C5-001',
    'approval_authority', 'Addis Youth Sports Commission',
    'approval_date', current_date::text
  ));

  v_cyc := public.programme_cycle_command(jsonb_build_object(
    'operation', 'create_cycle_draft',
    'title', 'C5 U15 Sprint Cycle',
    'sport_code', 'football',
    'age_groups', jsonb_build_array('U15'),
    'organization_ids', jsonb_build_array(current_setting('test.c5_org_in')),
    'baseline_window', jsonb_build_object('starts_on', (current_date - 5)::text, 'ends_on', (current_date + 5)::text),
    'retest_window', jsonb_build_object('starts_on', (current_date + 20)::text, 'ends_on', (current_date + 35)::text),
    'requirements', jsonb_build_array(jsonb_build_object('protocol_version_id', v_p->>'version_id', 'is_required', true))
  ));

  v_act := public.programme_cycle_command(jsonb_build_object(
    'operation', 'activate_cycle',
    'cycle_id', v_cyc->>'cycle_id',
    'expected_revision', 1,
    'request_id', v_req
  ));
  assert (v_act->>'status') = 'active';
  assert (v_act->>'notices_queued')::int = 2; -- in_app + email for c5_adm_in only

  -- Idempotent retry queues zero extra notices
  v_retry := public.programme_cycle_command(jsonb_build_object(
    'operation', 'activate_cycle',
    'cycle_id', v_cyc->>'cycle_id',
    'expected_revision', 1,
    'request_id', v_req
  ));
  assert (v_retry->>'notices_queued')::int = 0;

  perform set_config('test.c5_ver_shared', v_p->>'version_id', true);
  perform set_config('test.c5_cycle_id', v_cyc->>'cycle_id', true);
  perform set_config('test.c5_bw_id', v_act->'baseline_window'->>'window_id', true);
end $$;
reset role;

-- Verify delivery queue: 1 delivered in_app + 1 pending email for c5_adm_in, 0 for c5_adm_out;
-- verify separate delivery worker delivers pending email notice cleanly.
do $$
declare
  v_cid uuid := current_setting('test.c5_cycle_id')::uuid;
  v_job ams_private.staff_notices;
begin
  assert (select count(*) from ams_private.staff_notices where occurrence_id = v_cid and recipient = current_setting('test.c5_adm_in')::uuid) = 2;
  assert (select count(*) from ams_private.staff_notices where occurrence_id = v_cid and recipient = current_setting('test.c5_adm_out')::uuid) = 0;
  assert (select state from ams_private.staff_notices where occurrence_id = v_cid and channel = 'in_app') = 'delivered';
  assert (select state from ams_private.staff_notices where occurrence_id = v_cid and channel = 'email') = 'pending';

  v_job := ams_private.take_staff_notice();
  assert v_job.occurrence_id = v_cid and v_job.channel = 'email' and v_job.category = 'administrative';
  perform ams_private.finish_staff_notice(v_job.id, true);
  assert (select state from ams_private.staff_notices where id = v_job.id) = 'delivered';
end $$;

-- 2. Participating Org Admin reads activation notice & active cycle; creates local copy for rejection test
set local role authenticated;
select set_config('request.jwt.claim.sub', :'c5_adm_in', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
declare
  v_oin uuid := current_setting('test.c5_org_in')::uuid;
  v_cid uuid := current_setting('test.c5_cycle_id')::uuid;
  v_notices jsonb;
  v_cycles jsonb;
  v_one jsonb;
  v_loc jsonb;
begin
  v_notices := public.staff_notice_command(jsonb_build_object('operation', 'list_notices', 'organization_id', v_oin));
  assert exists (
    select 1 from jsonb_array_elements(v_notices->'notices') n
     where (n->>'occurrence_id')::uuid = v_cid and (n->>'category') = 'administrative'
  );

  v_cycles := public.programme_cycle_command(jsonb_build_object('operation', 'list_org_cycles', 'organization_id', v_oin));
  assert jsonb_array_length(v_cycles->'cycles') = 1;
  assert not (v_cycles->'cycles'->0 ? 'organizations'); -- never leaks other participating orgs

  v_one := public.programme_cycle_command(jsonb_build_object('operation', 'get_org_cycle', 'organization_id', v_oin, 'cycle_id', v_cid));
  assert (v_one->>'cycle_id')::uuid = v_cid;
  assert jsonb_array_length(v_one->'requirements') = 1;

  v_loc := public.protocol_library_command(jsonb_build_object(
    'operation', 'duplicate_shared_to_local',
    'organization_id', v_oin,
    'source_version_id', current_setting('test.c5_ver_shared')
  ));
  perform public.protocol_library_command(jsonb_build_object('operation', 'publish_version', 'version_id', v_loc->>'version_id'));
  perform set_config('test.c5_ver_local', v_loc->>'version_id', true);
end $$;
reset role;

-- 3. Non-participating Org Admin sees zero notices, empty list_org_cycles, and PT403 on get_org_cycle / cross-org
set local role authenticated;
select set_config('request.jwt.claim.sub', :'c5_adm_out', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
declare
  v_oin uuid := current_setting('test.c5_org_in')::uuid;
  v_oout uuid := current_setting('test.c5_org_out')::uuid;
  v_cid uuid := current_setting('test.c5_cycle_id')::uuid;
  v_cycles jsonb;
begin
  v_cycles := public.programme_cycle_command(jsonb_build_object('operation', 'list_org_cycles', 'organization_id', v_oout));
  assert v_cycles->'cycles' = '[]'::jsonb;

  begin
    perform public.programme_cycle_command(jsonb_build_object('operation', 'get_org_cycle', 'organization_id', v_oout, 'cycle_id', v_cid));
    raise exception 'non-participating org read cycle';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.programme_cycle_command(jsonb_build_object('operation', 'list_org_cycles', 'organization_id', v_oin));
    raise exception 'cross-org admin read org_in cycles';
  exception when sqlstate 'PT403' then null; end;
end $$;
reset role;

-- 4. Head Coach creates cycle-bound event, pins exact approved version (local copy rejected),
--    adds eligible U15 roster (Senior rejected), syncs offline entries (consent & restriction enforced,
--    idempotent retry), and records idempotent attempt capture
set local role authenticated;
select set_config('request.jwt.claim.sub', :'c5_hc_in', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
declare
  v_oin uuid := current_setting('test.c5_org_in')::uuid;
  v_br uuid := current_setting('test.c5_br_in')::uuid;
  v_cid uuid := current_setting('test.c5_cycle_id')::uuid;
  v_ver uuid := current_setting('test.c5_ver_shared')::uuid;
  v_loc uuid := current_setting('test.c5_ver_local')::uuid;
  v_ev jsonb;
  v_ep jsonb;
  v_sync1 jsonb;
  v_sync2 jsonb;
  v_cap1 jsonb;
  v_cap2 jsonb;
  v_req uuid := gen_random_uuid();
  v_cap_id uuid := gen_random_uuid();
begin
  -- Date outside cycle baseline/retest window rejected
  begin
    perform public.assessment_event_command(jsonb_build_object(
      'operation', 'create_event', 'organization_id', v_oin, 'branch_id', v_br,
      'cycle_id', v_cid, 'title', 'Out of window', 'event_date', (current_date + 10)::text
    ));
    raise exception 'out-of-window cycle event accepted';
  exception when sqlstate 'PT422' then
    assert sqlerrm = 'event_date_outside_cycle_window';
  end;

  -- Valid cycle-bound event inside baseline window
  v_ev := public.assessment_event_command(jsonb_build_object(
    'operation', 'create_event', 'organization_id', v_oin, 'branch_id', v_br,
    'cycle_id', v_cid, 'title', 'C5 Baseline Event', 'event_date', current_date::text, 'mode', 'solo'
  ));
  assert (v_ev->>'cycle_id')::uuid = v_cid;
  assert (v_ev->>'cycle_window_id')::uuid = current_setting('test.c5_bw_id')::uuid;

  -- Local copy rejected on cycle-bound event
  begin
    perform public.assessment_event_command(jsonb_build_object(
      'operation', 'pin_protocol', 'event_id', v_ev->>'event_id', 'protocol_version_id', v_loc
    ));
    raise exception 'local copy pinned to cycle event';
  exception when sqlstate 'PT422' then
    assert sqlerrm = 'protocol_not_in_cycle';
  end;

  -- Exact approved shared version accepted
  v_ep := public.assessment_event_command(jsonb_build_object(
    'operation', 'pin_protocol', 'event_id', v_ev->>'event_id', 'protocol_version_id', v_ver
  ));

  -- Senior athlete rejected by cycle age_groups (U15 only)
  begin
    perform public.assessment_event_command(jsonb_build_object(
      'operation', 'add_roster', 'event_id', v_ev->>'event_id', 'enrolment_id', current_setting('test.c5_enr_sen')
    ));
    raise exception 'ineligible Senior athlete added to U15 cycle event';
  exception when sqlstate 'PT422' then
    assert sqlerrm = 'athlete_ineligible_for_cycle';
  end;

  -- Add eligible U15 athletes
  perform public.assessment_event_command(jsonb_build_object('operation', 'add_roster', 'event_id', v_ev->>'event_id', 'enrolment_id', current_setting('test.c5_enr_ok')));
  perform public.assessment_event_command(jsonb_build_object('operation', 'add_roster', 'event_id', v_ev->>'event_id', 'enrolment_id', current_setting('test.c5_enr_nc')));
  perform public.assessment_event_command(jsonb_build_object('operation', 'add_roster', 'event_id', v_ev->>'event_id', 'enrolment_id', current_setting('test.c5_enr_res')));

  -- Offline sync rejects missing consent (PT403 consent_withdrawn) and active participation restriction (PT409 athlete_restricted)
  begin
    perform public.offline_sync_command(jsonb_build_object(
      'operation', 'sync_entry', 'event_id', v_ev->>'event_id', 'request_id', gen_random_uuid(),
      'event_protocol_id', v_ep->>'event_protocol_id', 'enrolment_id', current_setting('test.c5_enr_nc'),
      'entry_status', 'completed', 'readings', jsonb_build_object('split_30m_s', 4.50)
    ));
    raise exception 'missing consent accepted';
  exception when sqlstate 'PT403' then
    assert sqlerrm = 'consent_withdrawn';
  end;

  begin
    perform public.offline_sync_command(jsonb_build_object(
      'operation', 'sync_entry', 'event_id', v_ev->>'event_id', 'request_id', gen_random_uuid(),
      'event_protocol_id', v_ep->>'event_protocol_id', 'enrolment_id', current_setting('test.c5_enr_res'),
      'entry_status', 'completed', 'readings', jsonb_build_object('split_30m_s', 4.60)
    ));
    raise exception 'restricted athlete accepted';
  exception when sqlstate 'PT409' then
    assert sqlerrm = 'athlete_restricted';
  end;

  -- Eligible consented athlete syncs cleanly; retry with same request_id is idempotent
  v_sync1 := public.offline_sync_command(jsonb_build_object(
    'operation', 'sync_entry', 'event_id', v_ev->>'event_id', 'request_id', v_req,
    'event_protocol_id', v_ep->>'event_protocol_id', 'enrolment_id', current_setting('test.c5_enr_ok'),
    'entry_status', 'completed', 'readings', jsonb_build_object('split_30m_s', 4.42)
  ));
  assert (v_sync1->>'outcome') = 'applied';

  v_sync2 := public.offline_sync_command(jsonb_build_object(
    'operation', 'sync_entry', 'event_id', v_ev->>'event_id', 'request_id', v_req,
    'event_protocol_id', v_ep->>'event_protocol_id', 'enrolment_id', current_setting('test.c5_enr_ok'),
    'entry_status', 'completed', 'readings', jsonb_build_object('split_30m_s', 4.42)
  ));
  assert (v_sync2->>'replayed')::boolean = true;

  -- Idempotent attempt capture retry by capture_id
  v_cap1 := public.attempt_capture_command(jsonb_build_object(
    'operation', 'record_capture', 'capture_id', v_cap_id,
    'event_protocol_id', v_ep->>'event_protocol_id', 'enrolment_id', current_setting('test.c5_enr_ok'),
    'suggested_ordinal', 1, 'readings', jsonb_build_object('split_30m_s', 4.42)
  ));
  v_cap2 := public.attempt_capture_command(jsonb_build_object(
    'operation', 'record_capture', 'capture_id', v_cap_id,
    'event_protocol_id', v_ep->>'event_protocol_id', 'enrolment_id', current_setting('test.c5_enr_ok'),
    'suggested_ordinal', 1, 'readings', jsonb_build_object('split_30m_s', 4.42)
  ));
  assert (v_cap2->>'replayed')::boolean = true;

  perform set_config('test.c5_event_id', v_ev->>'event_id', true);
end $$;
reset role;

-- 5. Performance Coach without finalize override CANNOT finalize event
set local role authenticated;
select set_config('request.jwt.claim.sub', :'c5_pc_in', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
begin
  begin
    perform public.event_finalization_command(jsonb_build_object(
      'operation', 'finalize_event', 'event_id', current_setting('test.c5_event_id'), 'request_id', gen_random_uuid()
    ));
    raise exception 'performance coach finalized cycle event';
  exception when sqlstate 'PT403' then null; end;
end $$;
reset role;

-- 6. Head Coach finalizes event -> persists exact protocol_version_id + cycle_id + report_eligible=true;
--    Head Coach requests correction (cannot self-approve); Org Admin approves independent correction
set local role authenticated;
select set_config('request.jwt.claim.sub', :'c5_hc_in', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
declare
  v_fin jsonb;
  v_res_id uuid;
  v_corr jsonb;
begin
  v_fin := public.event_finalization_command(jsonb_build_object(
    'operation', 'finalize_event', 'event_id', current_setting('test.c5_event_id'), 'request_id', gen_random_uuid()
  ));
  assert (v_fin->>'status') = 'finalized';
  assert (v_fin->>'official_results_count')::int = 1;
end $$;
reset role;

-- Inspect persisted performance_results lineage and run two-person independent correction
select id as c5_res_id from ams_private.performance_results
 where cycle_id = current_setting('test.c5_cycle_id')::uuid
   and protocol_version_id = current_setting('test.c5_ver_shared')::uuid
   and report_eligible = true
   and not is_reversed \gset

select set_config('test.c5_res_id', :'c5_res_id', true);

set local role authenticated;
select set_config('request.jwt.claim.sub', :'c5_hc_in', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
declare
  v_corr jsonb;
begin
  v_corr := public.event_finalization_command(jsonb_build_object(
    'operation', 'request_correction', 'result_id', current_setting('test.c5_res_id'),
    'new_value', 4.38, 'reason', 'Timing gate sync offset verified'
  ));
  perform set_config('test.c5_corr_id', v_corr->>'correction_id', true);

  -- Self-approval blocked
  begin
    perform public.event_finalization_command(jsonb_build_object(
      'operation', 'approve_correction', 'correction_id', v_corr->>'correction_id'
    ));
    raise exception 'head coach self-approved correction';
  exception when sqlstate 'PT403' then
    assert sqlerrm = 'self_approval_forbidden';
  end;
end $$;
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub', :'c5_adm_in', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
declare
  v_app jsonb;
begin
  v_app := public.event_finalization_command(jsonb_build_object(
    'operation', 'approve_correction', 'correction_id', current_setting('test.c5_corr_id')
  ));
  assert (v_app->>'status') = 'approved';
  perform set_config('test.c5_succ_id', v_app->>'successor_result_id', true);
end $$;
reset role;

-- Confirm successor result preserves cycle_id, protocol_version_id, and report_eligible=true
do $$
begin
  assert exists (
    select 1 from ams_private.performance_results
     where id = current_setting('test.c5_succ_id')::uuid
       and cycle_id = current_setting('test.c5_cycle_id')::uuid
       and protocol_version_id = current_setting('test.c5_ver_shared')::uuid
       and measured_value = 4.38
       and report_eligible = true
       and not is_reversed
  );
  assert exists (
    select 1 from ams_private.performance_results
     where id = current_setting('test.c5_res_id')::uuid
       and is_reversed = true
  );
end $$;

rollback to cycle_delivery_measurement;
