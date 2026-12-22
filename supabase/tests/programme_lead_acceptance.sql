-- Checkpoint 7 (17.1–17.2): End-to-End Clean-Slate Acceptance & Adversarial Security Suite.
-- Replays clean sign-in through released aggregate v1.0 & superseding v1.1 using
-- isolated fixtures and persisted IDs, then verifies forged IDs, AAL1, expired &
-- revoked grants, cross-scope reads/writes, individual identity disclosure, and
-- small-group / complementary suppression boundaries.
savepoint programme_lead_acceptance;

-- 1. Provision isolated identities & sessions
insert into auth.users (id, email, email_confirmed_at) values
  (gen_random_uuid(), 'acc-sys@example.invalid', now()),
  (gen_random_uuid(), 'acc-lead-a@example.invalid', now()),
  (gen_random_uuid(), 'acc-lead-b@example.invalid', now()),
  (gen_random_uuid(), 'acc-lead-exp@example.invalid', now()),
  (gen_random_uuid(), 'acc-adm-a@example.invalid', now()),
  (gen_random_uuid(), 'acc-adm-b@example.invalid', now()),
  (gen_random_uuid(), 'acc-adm-out@example.invalid', now()),
  (gen_random_uuid(), 'acc-hc-a@example.invalid', now()),
  (gen_random_uuid(), 'acc-hc-b@example.invalid', now()),
  (gen_random_uuid(), 'acc-pc-a@example.invalid', now());

select id as acc_sys from auth.users where email = 'acc-sys@example.invalid' \gset
select id as acc_lead_a from auth.users where email = 'acc-lead-a@example.invalid' \gset
select id as acc_lead_b from auth.users where email = 'acc-lead-b@example.invalid' \gset
select id as acc_lead_exp from auth.users where email = 'acc-lead-exp@example.invalid' \gset
select id as acc_adm_a from auth.users where email = 'acc-adm-a@example.invalid' \gset
select id as acc_adm_b from auth.users where email = 'acc-adm-b@example.invalid' \gset
select id as acc_adm_out from auth.users where email = 'acc-adm-out@example.invalid' \gset
select id as acc_hc_a from auth.users where email = 'acc-hc-a@example.invalid' \gset
select id as acc_hc_b from auth.users where email = 'acc-hc-b@example.invalid' \gset
select id as acc_pc_a from auth.users where email = 'acc-pc-a@example.invalid' \gset

insert into auth.sessions (id, user_id) values
  (:'acc_sys', :'acc_sys'), (:'acc_lead_a', :'acc_lead_a'), (:'acc_lead_b', :'acc_lead_b'),
  (:'acc_lead_exp', :'acc_lead_exp'), (:'acc_adm_a', :'acc_adm_a'), (:'acc_adm_b', :'acc_adm_b'),
  (:'acc_adm_out', :'acc_adm_out'), (:'acc_hc_a', :'acc_hc_a'), (:'acc_hc_b', :'acc_hc_b'),
  (:'acc_pc_a', :'acc_pc_a');

insert into auth.mfa_factors (user_id, status, factor_type) values
  (:'acc_sys', 'verified', 'totp'),
  (:'acc_lead_a', 'verified', 'totp'),
  (:'acc_lead_b', 'verified', 'totp'),
  (:'acc_lead_exp', 'verified', 'totp');

-- Bootstrap SysAdmin AAL2 + Programmes A & B + Orgs Alpha, Beta, Outside
insert into ams_private.platform_assignments (user_id, role) values (:'acc_sys', 'system_administrator');
insert into ams_private.programmes (name) values ('Acceptance Prog A') returning id as acc_prog_a \gset
insert into ams_private.programmes (name) values ('Acceptance Prog B') returning id as acc_prog_b \gset

insert into ams_private.organizations (name, org_type) values ('Acceptance Org Alpha', 'academy') returning id as acc_org_a \gset
insert into ams_private.organizations (name, org_type) values ('Acceptance Org Beta', 'academy') returning id as acc_org_b \gset
insert into ams_private.organizations (name, org_type) values ('Acceptance Org Outside', 'academy') returning id as acc_org_out \gset

insert into ams_private.branches (organization_id, name, district) values (:'acc_org_a', 'Bole Acc', 'Bole') returning id as acc_br_bole \gset
insert into ams_private.branches (organization_id, name, district) values (:'acc_org_a', 'Yeka Acc', 'Yeka') returning id as acc_br_yeka \gset
insert into ams_private.branches (organization_id, name, district) values (:'acc_org_b', 'Kirkos Acc', 'Kirkos') returning id as acc_br_kirkos \gset
insert into ams_private.branches (organization_id, name, district) values (:'acc_org_out', 'Outside Acc', 'Arada') returning id as acc_br_out \gset
update ams_private.organizations set default_branch_id = :'acc_br_bole' where id = :'acc_org_a';
update ams_private.organizations set default_branch_id = :'acc_br_kirkos' where id = :'acc_org_b';
update ams_private.organizations set default_branch_id = :'acc_br_out' where id = :'acc_org_out';

-- Expired Programme Lead grant (must be denied immediately)
insert into ams_private.platform_assignments (user_id, role, programme_id, starts_at, ends_at)
  values (:'acc_lead_exp', 'programme_lead', :'acc_prog_a', now() - interval '10 days', now() - interval '1 day');

insert into ams_private.staff_assignments (user_id, organization_id, role, actions) values
  (:'acc_adm_a', :'acc_org_a', 'organization_administrator', array['entry','finalize','register_athletes','manage_invitations']),
  (:'acc_adm_b', :'acc_org_b', 'organization_administrator', array['entry','finalize','register_athletes','manage_invitations']),
  (:'acc_adm_out', :'acc_org_out', 'organization_administrator', array['entry','finalize','register_athletes','manage_invitations']);

insert into ams_private.staff_assignments (user_id, organization_id, branch_id, role, actions) values
  (:'acc_hc_a', :'acc_org_a', :'acc_br_bole', 'head_coach', array['entry','finalize']),
  (:'acc_hc_a', :'acc_org_a', :'acc_br_yeka', 'head_coach', array['entry','finalize']),
  (:'acc_hc_b', :'acc_org_b', :'acc_br_kirkos', 'head_coach', array['entry','finalize']),
  (:'acc_pc_a', :'acc_org_a', :'acc_br_bole', 'performance_coach', array['entry']);

select set_config('test.acc_prog_a', :'acc_prog_a', true);
select set_config('test.acc_prog_b', :'acc_prog_b', true);
select set_config('test.acc_org_a', :'acc_org_a', true);
select set_config('test.acc_org_b', :'acc_org_b', true);
select set_config('test.acc_org_out', :'acc_org_out', true);
select set_config('test.acc_br_bole', :'acc_br_bole', true);
select set_config('test.acc_br_yeka', :'acc_br_yeka', true);
select set_config('test.acc_br_kirkos', :'acc_br_kirkos', true);
select set_config('test.acc_adm_a', :'acc_adm_a', true);
select set_config('test.acc_adm_b', :'acc_adm_b', true);

-- 2. SysAdmin assigns Programme Leads (via RPC) and enrolls Alpha & Beta into Programme A
set local role authenticated;
select set_config('request.jwt.claim.sub', :'acc_sys', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
do $$
declare
  v_g1 jsonb;
  v_g2 jsonb;
begin
  v_g1 := public.platform_user_command('assign_programme_lead', jsonb_build_object(
    'programme_id', current_setting('test.acc_prog_a'), 'email', 'acc-lead-a@example.invalid'
  ));
  assert (v_g1->>'granted')::boolean = true;

  v_g2 := public.platform_user_command('assign_programme_lead', jsonb_build_object(
    'programme_id', current_setting('test.acc_prog_b'), 'email', 'acc-lead-b@example.invalid'
  ));
  assert (v_g2->>'granted')::boolean = true;

  perform public.programme_window_command(jsonb_build_object(
    'operation', 'enroll_participant', 'programme_id', current_setting('test.acc_prog_a'), 'organization_id', current_setting('test.acc_org_a')
  ));
  perform public.programme_window_command(jsonb_build_object(
    'operation', 'enroll_participant', 'programme_id', current_setting('test.acc_prog_a'), 'organization_id', current_setting('test.acc_org_b')
  ));
end $$;
reset role;

-- 3. Lead A clean sign-in -> on-demand template -> edit -> approved v1 -> cycle draft -> atomic activate
set local role authenticated;
select set_config('request.jwt.claim.sub', :'acc_lead_a', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
do $$
declare
  v_ctx jsonb;
  v_tmpls jsonb;
  v_d jsonb;
  v_d2 jsonb;
  v_pub jsonb;
  v_cyc jsonb;
  v_act jsonb;
  v_req uuid := gen_random_uuid();
begin
  v_ctx := public.get_platform_context();
  assert jsonb_array_length(v_ctx->'roles') = 1;
  assert (v_ctx->'roles'->0->>'programme_id')::uuid = current_setting('test.acc_prog_a')::uuid;

  v_tmpls := public.protocol_library_command('{"operation":"list_templates"}');
  assert jsonb_array_length(v_tmpls->'templates') >= 4;

  v_d := public.protocol_library_command('{"operation":"create_shared_draft","template_key":"sprint_30m_splits"}');
  v_d2 := public.protocol_library_command(jsonb_build_object(
    'operation', 'edit_draft',
    'version_id', v_d->>'version_id',
    'expected_revision', (v_d->>'draft_revision')::int,
    'purpose', 'Acceptance 30m Sprint official standard'
  ));
  assert (v_d2->>'draft_revision')::int = 2;

  v_pub := public.protocol_library_command(jsonb_build_object(
    'operation', 'publish_version',
    'version_id', v_d->>'version_id',
    'expected_revision', 2,
    'approval_reference', 'GOV-ACC-2026-01',
    'approval_authority', 'Addis Youth Sports Commission',
    'approval_date', current_date::text
  ));
  assert (v_pub->>'status') = 'published';

  v_cyc := public.programme_cycle_command(jsonb_build_object(
    'operation', 'create_cycle_draft',
    'title', 'Acceptance 2026 Youth Sprint Cycle',
    'sport_code', 'football',
    'age_groups', jsonb_build_array('U15'),
    'organization_ids', jsonb_build_array(current_setting('test.acc_org_a'), current_setting('test.acc_org_b')),
    'baseline_window', jsonb_build_object('starts_on', '2026-09-01', 'ends_on', '2026-09-30'),
    'retest_window', jsonb_build_object('starts_on', '2026-11-01', 'ends_on', '2026-11-30'),
    'requirements', jsonb_build_array(jsonb_build_object('protocol_version_id', v_pub->>'version_id', 'is_required', true))
  ));

  v_act := public.programme_cycle_command(jsonb_build_object(
    'operation', 'activate_cycle',
    'cycle_id', v_cyc->>'cycle_id',
    'expected_revision', 1,
    'request_id', v_req
  ));
  assert (v_act->>'status') = 'active';
  assert (v_act->>'notices_queued')::int = 4; -- 2 org admins x (in_app + email)

  perform set_config('test.acc_ver_id', v_pub->>'version_id', true);
  perform set_config('test.acc_cycle_id', v_cyc->>'cycle_id', true);
end $$;
reset role;

-- 4. Seed 33 eligible U15 athletes (Bole: 10, Yeka: 11, Kirkos: 12) with active consent
do $$
declare
  v_oa uuid := current_setting('test.acc_org_a')::uuid;
  v_ob uuid := current_setting('test.acc_org_b')::uuid;
  v_bb uuid := current_setting('test.acc_br_bole')::uuid;
  v_by uuid := current_setting('test.acc_br_yeka')::uuid;
  v_bk uuid := current_setting('test.acc_br_kirkos')::uuid;
  v_aa uuid := current_setting('test.acc_adm_a')::uuid;
  v_ab uuid := current_setting('test.acc_adm_b')::uuid;
  v_ath uuid;
  v_enr uuid;
  v_bole_enrs uuid[] := '{}';
  v_yeka_enrs uuid[] := '{}';
  v_kirkos_enrs uuid[] := '{}';
  i integer;
begin
  for i in 1..10 loop
    insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, sex, identity_status, photo_ref)
      values ('AMS-ACCB-' || i, 'AccBole' || i, 'T', 'M', date '2012-03-01', 'male', 'verified', 'photos/accb' || i || '.jpg')
      returning id into v_ath;
    insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status)
      values (v_oa, v_ath, v_ath, 'active') returning id into v_enr;
    insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary, starts_at)
      values (v_oa, v_enr, v_bb, true, timestamptz '2026-08-01 00:00:00Z');
    insert into ams_private.consent_records (organization_id, athlete_id, purpose, status, method, authorized_by_name, wording_version, recorded_by)
      values (v_oa, v_ath, 'assessment', 'granted', 'in_person_guardian', 'Parent AB' || i, 'v1', v_aa);
    v_bole_enrs := array_append(v_bole_enrs, v_enr);
  end loop;

  for i in 1..11 loop
    insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, sex, identity_status, photo_ref)
      values ('AMS-ACCY-' || i, 'AccYeka' || i, 'T', 'M', date '2012-04-01', 'male', 'verified', 'photos/accy' || i || '.jpg')
      returning id into v_ath;
    insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status)
      values (v_oa, v_ath, v_ath, 'active') returning id into v_enr;
    insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary, starts_at)
      values (v_oa, v_enr, v_by, true, timestamptz '2026-08-01 00:00:00Z');
    insert into ams_private.consent_records (organization_id, athlete_id, purpose, status, method, authorized_by_name, wording_version, recorded_by)
      values (v_oa, v_ath, 'assessment', 'granted', 'in_person_guardian', 'Parent AY' || i, 'v1', v_aa);
    v_yeka_enrs := array_append(v_yeka_enrs, v_enr);
  end loop;

  for i in 1..12 loop
    insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, sex, identity_status, photo_ref)
      values ('AMS-ACCK-' || i, 'AccKirkos' || i, 'T', 'M', date '2012-05-01', 'male', 'verified', 'photos/acck' || i || '.jpg')
      returning id into v_ath;
    insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status)
      values (v_ob, v_ath, v_ath, 'active') returning id into v_enr;
    insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary, starts_at)
      values (v_ob, v_enr, v_bk, true, timestamptz '2026-08-01 00:00:00Z');
    insert into ams_private.consent_records (organization_id, athlete_id, purpose, status, method, authorized_by_name, wording_version, recorded_by)
      values (v_ob, v_ath, 'assessment', 'granted', 'in_person_guardian', 'Parent AK' || i, 'v1', v_ab);
    v_kirkos_enrs := array_append(v_kirkos_enrs, v_enr);
  end loop;

  perform set_config('test.acc_bole_enrs', array_to_string(v_bole_enrs, ','), true);
  perform set_config('test.acc_yeka_enrs', array_to_string(v_yeka_enrs, ','), true);
  perform set_config('test.acc_kirkos_enrs', array_to_string(v_kirkos_enrs, ','), true);
end $$;

-- 5. Coaches execute real cycle-bound events through offline_sync_command & event_finalization_command
--    Org Alpha (Bole: 10 baseline, 9 retest; Yeka: 11 baseline, 11 retest)
set local role authenticated;
select set_config('request.jwt.claim.sub', :'acc_hc_a', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
declare
  v_oa uuid := current_setting('test.acc_org_a')::uuid;
  v_bb uuid := current_setting('test.acc_br_bole')::uuid;
  v_by uuid := current_setting('test.acc_br_yeka')::uuid;
  v_cid uuid := current_setting('test.acc_cycle_id')::uuid;
  v_vid uuid := current_setting('test.acc_ver_id')::uuid;
  v_ev jsonb;
  v_ep jsonb;
  v_enr record;
  v_req uuid;
  v_s1 jsonb;
  v_s2 jsonb;
  v_idx integer;
begin
  -- Bole Baseline (10 athletes) + idempotent offline retry on athlete 1
  v_ev := public.assessment_event_command(jsonb_build_object(
    'operation', 'create_event', 'organization_id', v_oa, 'branch_id', v_bb,
    'cycle_id', v_cid, 'title', 'Bole Baseline', 'event_date', '2026-09-10', 'mode', 'solo'
  ));
  v_ep := public.assessment_event_command(jsonb_build_object(
    'operation', 'pin_protocol', 'event_id', v_ev->>'event_id', 'protocol_version_id', v_vid
  ));
  v_idx := 0;
  for v_enr in
    select u::uuid as id from unnest(string_to_array(current_setting('test.acc_bole_enrs'), ',')) as u
  loop
    v_idx := v_idx + 1;
    perform public.assessment_event_command(jsonb_build_object('operation', 'add_roster', 'event_id', v_ev->>'event_id', 'enrolment_id', v_enr.id));
    v_req := gen_random_uuid();
    v_s1 := public.offline_sync_command(jsonb_build_object(
      'operation', 'sync_entry', 'event_id', v_ev->>'event_id', 'request_id', v_req,
      'event_protocol_id', v_ep->>'event_protocol_id', 'enrolment_id', v_enr.id,
      'entry_status', 'completed', 'readings', jsonb_build_object('split_30m_s', 4.60)
    ));
    if v_idx = 1 then
      v_s2 := public.offline_sync_command(jsonb_build_object(
        'operation', 'sync_entry', 'event_id', v_ev->>'event_id', 'request_id', v_req,
        'event_protocol_id', v_ep->>'event_protocol_id', 'enrolment_id', v_enr.id,
        'entry_status', 'completed', 'readings', jsonb_build_object('split_30m_s', 4.60)
      ));
      assert (v_s2->>'replayed')::boolean = true;
    end if;
  end loop;
  perform set_config('test.acc_bole_ev', v_ev->>'event_id', true);
end $$;
reset role;

-- Verify Performance Coach cannot finalize Bole Baseline event (PT403)
set local role authenticated;
select set_config('request.jwt.claim.sub', :'acc_pc_a', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
begin
  begin
    perform public.event_finalization_command(jsonb_build_object(
      'operation', 'finalize_event', 'event_id', current_setting('test.acc_bole_ev'), 'request_id', gen_random_uuid()
    ));
    raise exception 'performance coach finalized acceptance event';
  exception when sqlstate 'PT403' then null; end;
end $$;
reset role;

-- Head Coach A finalizes Bole Baseline (10), Bole Retest (9), Yeka Baseline (11), Yeka Retest (11)
set local role authenticated;
select set_config('request.jwt.claim.sub', :'acc_hc_a', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
declare
  v_oa uuid := current_setting('test.acc_org_a')::uuid;
  v_bb uuid := current_setting('test.acc_br_bole')::uuid;
  v_by uuid := current_setting('test.acc_br_yeka')::uuid;
  v_cid uuid := current_setting('test.acc_cycle_id')::uuid;
  v_vid uuid := current_setting('test.acc_ver_id')::uuid;
  v_ev jsonb;
  v_ep jsonb;
  v_fin jsonb;
  v_enr record;
  v_idx integer;
begin
  v_fin := public.event_finalization_command(jsonb_build_object(
    'operation', 'finalize_event', 'event_id', current_setting('test.acc_bole_ev'), 'request_id', gen_random_uuid()
  ));
  assert (v_fin->>'official_results_count')::int = 10;

  -- Bole Retest (9 of 10 -> triggers primary suppression < 10!)
  v_ev := public.assessment_event_command(jsonb_build_object(
    'operation', 'create_event', 'organization_id', v_oa, 'branch_id', v_bb,
    'cycle_id', v_cid, 'title', 'Bole Retest', 'event_date', '2026-11-10', 'mode', 'solo'
  ));
  v_ep := public.assessment_event_command(jsonb_build_object('operation', 'pin_protocol', 'event_id', v_ev->>'event_id', 'protocol_version_id', v_vid));
  v_idx := 0;
  for v_enr in
    select u::uuid as id from unnest(string_to_array(current_setting('test.acc_bole_enrs'), ',')) as u limit 9
  loop
    perform public.assessment_event_command(jsonb_build_object('operation', 'add_roster', 'event_id', v_ev->>'event_id', 'enrolment_id', v_enr.id));
    perform public.offline_sync_command(jsonb_build_object(
      'operation', 'sync_entry', 'event_id', v_ev->>'event_id', 'request_id', gen_random_uuid(),
      'event_protocol_id', v_ep->>'event_protocol_id', 'enrolment_id', v_enr.id,
      'entry_status', 'completed', 'readings', jsonb_build_object('split_30m_s', 4.40)
    ));
  end loop;
  v_fin := public.event_finalization_command(jsonb_build_object('operation', 'finalize_event', 'event_id', v_ev->>'event_id', 'request_id', gen_random_uuid()));
  assert (v_fin->>'official_results_count')::int = 9;

  -- Yeka Baseline (11) & Retest (11) -> triggers complementary suppression!
  for v_idx in 1..2 loop
    v_ev := public.assessment_event_command(jsonb_build_object(
      'operation', 'create_event', 'organization_id', v_oa, 'branch_id', v_by,
      'cycle_id', v_cid, 'title', case when v_idx = 1 then 'Yeka Baseline' else 'Yeka Retest' end,
      'event_date', case when v_idx = 1 then '2026-09-12' else '2026-11-12' end, 'mode', 'solo'
    ));
    v_ep := public.assessment_event_command(jsonb_build_object('operation', 'pin_protocol', 'event_id', v_ev->>'event_id', 'protocol_version_id', v_vid));
    for v_enr in
      select u::uuid as id from unnest(string_to_array(current_setting('test.acc_yeka_enrs'), ',')) as u
    loop
      perform public.assessment_event_command(jsonb_build_object('operation', 'add_roster', 'event_id', v_ev->>'event_id', 'enrolment_id', v_enr.id));
      perform public.offline_sync_command(jsonb_build_object(
        'operation', 'sync_entry', 'event_id', v_ev->>'event_id', 'request_id', gen_random_uuid(),
        'event_protocol_id', v_ep->>'event_protocol_id', 'enrolment_id', v_enr.id,
        'entry_status', 'completed', 'readings', jsonb_build_object('split_30m_s', case when v_idx = 1 then 4.55 else 4.30 end)
      ));
    end loop;
    v_fin := public.event_finalization_command(jsonb_build_object('operation', 'finalize_event', 'event_id', v_ev->>'event_id', 'request_id', gen_random_uuid()));
    assert (v_fin->>'official_results_count')::int = 11;
  end loop;
end $$;
reset role;

-- Head Coach B finalizes Kirkos Baseline (12) & Retest (12)
set local role authenticated;
select set_config('request.jwt.claim.sub', :'acc_hc_b', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
declare
  v_ob uuid := current_setting('test.acc_org_b')::uuid;
  v_bk uuid := current_setting('test.acc_br_kirkos')::uuid;
  v_cid uuid := current_setting('test.acc_cycle_id')::uuid;
  v_vid uuid := current_setting('test.acc_ver_id')::uuid;
  v_ev jsonb;
  v_ep jsonb;
  v_fin jsonb;
  v_enr record;
  v_idx integer;
begin
  for v_idx in 1..2 loop
    v_ev := public.assessment_event_command(jsonb_build_object(
      'operation', 'create_event', 'organization_id', v_ob, 'branch_id', v_bk,
      'cycle_id', v_cid, 'title', case when v_idx = 1 then 'Kirkos Baseline' else 'Kirkos Retest' end,
      'event_date', case when v_idx = 1 then '2026-09-14' else '2026-11-14' end, 'mode', 'solo'
    ));
    v_ep := public.assessment_event_command(jsonb_build_object('operation', 'pin_protocol', 'event_id', v_ev->>'event_id', 'protocol_version_id', v_vid));
    for v_enr in
      select u::uuid as id from unnest(string_to_array(current_setting('test.acc_kirkos_enrs'), ',')) as u
    loop
      perform public.assessment_event_command(jsonb_build_object('operation', 'add_roster', 'event_id', v_ev->>'event_id', 'enrolment_id', v_enr.id));
      perform public.offline_sync_command(jsonb_build_object(
        'operation', 'sync_entry', 'event_id', v_ev->>'event_id', 'request_id', gen_random_uuid(),
        'event_protocol_id', v_ep->>'event_protocol_id', 'enrolment_id', v_enr.id,
        'entry_status', 'completed', 'readings', jsonb_build_object('split_30m_s', case when v_idx = 1 then 4.50 else 4.20 end)
      ));
    end loop;
    v_fin := public.event_finalization_command(jsonb_build_object('operation', 'finalize_event', 'event_id', v_ev->>'event_id', 'request_id', gen_random_uuid()));
    assert (v_fin->>'official_results_count')::int = 12;
  end loop;
end $$;
reset role;

-- 6. Lead A monitors live aggregates, verifies primary + complementary suppression,
--    issues immutable v1.0, then after a two-person correction issues superseding v1.1
set local role authenticated;
select set_config('request.jwt.claim.sub', :'acc_lead_a', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
do $$
declare
  v_cid uuid := current_setting('test.acc_cycle_id')::uuid;
  v_vid uuid := current_setting('test.acc_ver_id')::uuid;
  v_mon jsonb;
  v_r1 jsonb;
  v_d_bole jsonb;
  v_d_yeka jsonb;
  v_d_kirkos jsonb;
begin
  v_mon := public.cycle_report_command(jsonb_build_object('operation', 'monitor_cycle', 'cycle_id', v_cid, 'protocol_version_id', v_vid));
  assert (v_mon->'city_metrics'->'baseline'->>'count')::int = 33;
  assert (v_mon->'city_metrics'->'paired'->>'count')::int = 32;

  select d into v_d_bole from jsonb_array_elements(v_mon->'districts') d where d->>'district' = 'Bole';
  select d into v_d_yeka from jsonb_array_elements(v_mon->'districts') d where d->>'district' = 'Yeka';
  select d into v_d_kirkos from jsonb_array_elements(v_mon->'districts') d where d->>'district' = 'Kirkos';
  assert (v_d_bole->'paired'->>'status') = 'insufficient_sample' and (v_d_bole->'paired'->>'count') is null;
  assert (v_d_yeka->'paired'->>'status') = 'withheld' and (v_d_yeka->'paired'->>'count') is null;
  assert (v_d_kirkos->'paired'->>'count')::int = 12;

  v_r1 := public.cycle_report_command(jsonb_build_object(
    'operation', 'approve_release', 'cycle_id', v_cid, 'protocol_version_id', v_vid,
    'approval_note', 'Acceptance official release v1.0'
  ));
  assert (v_r1->>'version_label') = 'v1.0';
  perform set_config('test.acc_rel1_id', v_r1->>'release_id', true);
end $$;
reset role;

-- Two-person independent correction on one Kirkos retest result (Head Coach B requests, Org Admin B approves)
select id as acc_k_res from ams_private.performance_results
 where cycle_id = current_setting('test.acc_cycle_id')::uuid
   and organization_id = current_setting('test.acc_org_b')::uuid
   and assessment_date = date '2026-11-14'
   and not is_reversed
 order by id limit 1 \gset
select set_config('test.acc_k_res', :'acc_k_res', true);

set local role authenticated;
select set_config('request.jwt.claim.sub', :'acc_hc_b', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
declare v_corr jsonb;
begin
  v_corr := public.event_finalization_command(jsonb_build_object(
    'operation', 'request_correction', 'result_id', current_setting('test.acc_k_res'),
    'new_value', 4.15, 'reason', 'Verified gate calibration'
  ));
  perform set_config('test.acc_corr_id', v_corr->>'correction_id', true);
end $$;
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub', :'acc_adm_b', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
begin
  perform public.event_finalization_command(jsonb_build_object(
    'operation', 'approve_correction', 'correction_id', current_setting('test.acc_corr_id')
  ));
end $$;
reset role;

-- Lead A sees post-release correction flag on v1.0 and publishes superseding v1.1
set local role authenticated;
select set_config('request.jwt.claim.sub', :'acc_lead_a', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
do $$
declare
  v_cid uuid := current_setting('test.acc_cycle_id')::uuid;
  v_vid uuid := current_setting('test.acc_ver_id')::uuid;
  v_r1_id uuid := current_setting('test.acc_rel1_id')::uuid;
  v_r1 jsonb;
  v_r2 jsonb;
begin
  v_r1 := public.cycle_report_command(jsonb_build_object('operation', 'get_release', 'release_id', v_r1_id));
  assert (v_r1->>'has_post_release_corrections')::boolean = true;

  v_r2 := public.cycle_report_command(jsonb_build_object(
    'operation', 'approve_release', 'cycle_id', v_cid, 'protocol_version_id', v_vid,
    'approval_note', 'Acceptance replacement v1.1', 'replacement_reason', 'Two-person Kirkos correction applied'
  ));
  assert (v_r2->>'version_label') = 'v1.1';
  assert (v_r2->>'supersedes_release_id')::uuid = v_r1_id;
  assert (v_r2->>'has_post_release_corrections')::boolean = false;

  -- =========================================================================
  -- 7. Adversarial Security & Isolation Verification (17.2)
  -- =========================================================================
  -- 7a. Forged UUIDs rejected across cycle, protocol, and release commands
  begin
    perform public.programme_cycle_command(jsonb_build_object('operation', 'get_cycle', 'cycle_id', gen_random_uuid()));
    raise exception 'forged cycle_id succeeded';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.cycle_report_command(jsonb_build_object('operation', 'get_release', 'release_id', gen_random_uuid()));
    raise exception 'forged release_id succeeded';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.programme_cycle_command(jsonb_build_object('operation', 'list_cycles', 'programme_id', gen_random_uuid()));
    raise exception 'forged programme_id succeeded';
  exception when sqlstate 'PT403' then null; end;

  -- 7b. Individual athlete disclosure & talent-list attempts denied for Programme Lead (even masked!)
  begin
    perform public.system_outlook_command('talent_quadrant', jsonb_build_object('protocol_code', 'sprint_30m_splits', 'include_identities', false));
    raise exception 'programme lead accessed masked talent_quadrant';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.system_outlook_command('talent_shortlist', jsonb_build_object('protocol_code', 'sprint_30m_splits', 'include_identities', false));
    raise exception 'programme lead accessed masked talent_shortlist';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.system_outlook_command('athlete_zscore_profile', jsonb_build_object('athlete_id', gen_random_uuid(), 'include_identities', false));
    raise exception 'programme lead accessed masked athlete_zscore_profile';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.cycle_report_command(jsonb_build_object('operation', 'monitor_cycle', 'cycle_id', v_cid, 'include_identities', true));
    raise exception 'programme lead accessed named cycle_report_command';
  exception when sqlstate 'PT403' then null; end;
end $$;
reset role;

-- 7c. AAL1 session denied on AAL2-protected paths
set local role authenticated;
select set_config('request.jwt.claim.sub', :'acc_lead_a', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
begin
  begin
    perform public.get_platform_context();
    raise exception 'AAL1 lead accessed get_platform_context';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.cycle_report_command(jsonb_build_object('operation', 'monitor_cycle', 'cycle_id', current_setting('test.acc_cycle_id')));
    raise exception 'AAL1 lead accessed cycle_report_command';
  exception when sqlstate 'PT403' then null; end;
end $$;
reset role;

-- 7d. Expired grant denied immediately
set local role authenticated;
select set_config('request.jwt.claim.sub', :'acc_lead_exp', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
do $$
begin
  assert (public.get_platform_context()->'roles') = '[]'::jsonb;
  begin
    perform public.programme_cycle_command(jsonb_build_object('operation', 'list_cycles', 'programme_id', current_setting('test.acc_prog_a')));
    raise exception 'expired lead listed cycles';
  exception when sqlstate 'PT403' then null; end;
end $$;
reset role;

-- 7e. Cross-programme Lead B denied on Programme A's cycle & release
set local role authenticated;
select set_config('request.jwt.claim.sub', :'acc_lead_b', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
do $$
begin
  begin
    perform public.programme_cycle_command(jsonb_build_object('operation', 'get_cycle', 'cycle_id', current_setting('test.acc_cycle_id')));
    raise exception 'lead B read prog A cycle';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.cycle_report_command(jsonb_build_object('operation', 'get_release', 'release_id', current_setting('test.acc_rel1_id')));
    raise exception 'lead B read prog A release';
  exception when sqlstate 'PT403' then null; end;
end $$;
reset role;

-- 7f. Revoking Lead A immediately cuts off access to cycles & reports
update ams_private.platform_assignments
   set revoked_at = now()
 where user_id = :'acc_lead_a' and role = 'programme_lead' and programme_id = :'acc_prog_a';

set local role authenticated;
select set_config('request.jwt.claim.sub', :'acc_lead_a', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
do $$
begin
  assert (public.get_platform_context()->'roles') = '[]'::jsonb;
  begin
    perform public.cycle_report_command(jsonb_build_object('operation', 'monitor_cycle', 'cycle_id', current_setting('test.acc_cycle_id')));
    raise exception 'revoked lead monitored cycle';
  exception when sqlstate 'PT403' then null; end;
end $$;
reset role;

-- 7g. Non-participating Org Outside Admin has zero notices and PT403 on Org Alpha cycle
set local role authenticated;
select set_config('request.jwt.claim.sub', :'acc_adm_out', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
begin
  assert (public.programme_cycle_command(jsonb_build_object('operation', 'list_org_cycles', 'organization_id', current_setting('test.acc_org_out')))->'cycles') = '[]'::jsonb;
  begin
    perform public.programme_cycle_command(jsonb_build_object('operation', 'get_org_cycle', 'organization_id', current_setting('test.acc_org_a'), 'cycle_id', current_setting('test.acc_cycle_id')));
    raise exception 'outside org admin read Org Alpha cycle';
  exception when sqlstate 'PT403' then null; end;
end $$;
reset role;

rollback to programme_lead_acceptance;
