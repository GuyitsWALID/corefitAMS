-- Regression suite for PR-7 (20261229000500_rpc_contract_alignment.sql):
-- Verifies Finding 12 backend contract alignment and all 8 Astra review hardening items.
savepoint pr7_rpc_alignment;

insert into auth.users(id, email, email_confirmed_at) values
  (gen_random_uuid(), 'pr7-adm@example.invalid', now()),
  (gen_random_uuid(), 'pr7-bm1@example.invalid', now()),
  (gen_random_uuid(), 'pr7-bm2@example.invalid', now()),
  (gen_random_uuid(), 'pr7-coach1@example.invalid', now()),
  (gen_random_uuid(), 'pr7-t1coach@example.invalid', now()),
  (gen_random_uuid(), 'pr7-t2coach@example.invalid', now()),
  (gen_random_uuid(), 'pr7-rec-hc@example.invalid', now()),
  (gen_random_uuid(), 'pr7-multi@example.invalid', now()),
  (gen_random_uuid(), 'pr7-sys@example.invalid', now());

select id as p7_adm from auth.users where email = 'pr7-adm@example.invalid' \gset
select id as p7_bm1 from auth.users where email = 'pr7-bm1@example.invalid' \gset
select id as p7_bm2 from auth.users where email = 'pr7-bm2@example.invalid' \gset
select id as p7_coach1 from auth.users where email = 'pr7-coach1@example.invalid' \gset
select id as p7_t1coach from auth.users where email = 'pr7-t1coach@example.invalid' \gset
select id as p7_t2coach from auth.users where email = 'pr7-t2coach@example.invalid' \gset
select id as p7_rec_hc from auth.users where email = 'pr7-rec-hc@example.invalid' \gset
select id as p7_multi from auth.users where email = 'pr7-multi@example.invalid' \gset
select id as p7_sys from auth.users where email = 'pr7-sys@example.invalid' \gset

insert into auth.sessions(id, user_id) values
  (:'p7_adm', :'p7_adm'), (:'p7_bm1', :'p7_bm1'), (:'p7_bm2', :'p7_bm2'),
  (:'p7_coach1', :'p7_coach1'), (:'p7_t1coach', :'p7_t1coach'), (:'p7_t2coach', :'p7_t2coach'),
  (:'p7_rec_hc', :'p7_rec_hc'), (:'p7_multi', :'p7_multi'), (:'p7_sys', :'p7_sys');
insert into auth.mfa_factors(user_id, status, factor_type) values
  (:'p7_sys', 'verified', 'totp');
insert into ams_private.platform_assignments(user_id, role) values
  (:'p7_sys', 'system_administrator');

insert into ams_private.organizations(name) values ('PR7 Org A') returning id as p7_org_a \gset
insert into ams_private.organizations(name) values ('PR7 Org B') returning id as p7_org_b \gset
insert into ams_private.branches(organization_id, name, district) values (:'p7_org_a', 'Bole 7', 'Bole') returning id as p7_br1 \gset
insert into ams_private.branches(organization_id, name, district) values (:'p7_org_a', 'Yeka 7', 'Yeka') returning id as p7_br2 \gset
insert into ams_private.branches(organization_id, name, district) values (:'p7_org_b', 'Kirkos 7', 'Kirkos') returning id as p7_br_b \gset
update ams_private.organizations set default_branch_id = :'p7_br1' where id = :'p7_org_a';
update ams_private.organizations set default_branch_id = :'p7_br_b' where id = :'p7_org_b';

insert into ams_private.teams(organization_id, name) values (:'p7_org_a', 'U15 Team 1') returning id as p7_team1 \gset
insert into ams_private.teams(organization_id, name) values (:'p7_org_a', 'U15 Team 2') returning id as p7_team2 \gset

insert into ams_private.staff_assignments(user_id, organization_id, branch_id, team_id, role, actions) values
  (:'p7_adm', :'p7_org_a', null, null, 'organization_administrator', array['entry','finalize','register_athletes','manage_invitations','approve_corrections']),
  (:'p7_bm1', :'p7_org_a', :'p7_br1', null, 'branch_manager', array['entry','register_athletes']),
  (:'p7_bm2', :'p7_org_a', :'p7_br2', null, 'branch_manager', array['entry','register_athletes']),
  (:'p7_coach1', :'p7_org_a', :'p7_br1', null, 'performance_coach', array['entry']),
  (:'p7_t1coach', :'p7_org_a', :'p7_br1', :'p7_team1', 'performance_coach', array['entry']),
  (:'p7_t2coach', :'p7_org_a', :'p7_br1', :'p7_team2', 'performance_coach', array['entry']),
  (:'p7_rec_hc', :'p7_org_a', :'p7_br1', null, 'head_coach', array['entry','finalize','view_restricted_recovery']),
  (:'p7_multi', :'p7_org_a', :'p7_br1', null, 'head_coach', array['entry','finalize','view_restricted_recovery']),
  (:'p7_multi', :'p7_org_a', :'p7_br2', null, 'head_coach', array['entry','finalize','view_restricted_recovery']);

select set_config('test.p7_org_a', :'p7_org_a', true);
select set_config('test.p7_org_b', :'p7_org_b', true);
select set_config('test.p7_br1', :'p7_br1', true);
select set_config('test.p7_br2', :'p7_br2', true);
select set_config('test.p7_br_b', :'p7_br_b', true);
select set_config('test.p7_team1', :'p7_team1', true);
select set_config('test.p7_team2', :'p7_team2', true);
select set_config('test.p7_adm', :'p7_adm', true);
select set_config('test.p7_bm1', :'p7_bm1', true);
select set_config('test.p7_bm2', :'p7_bm2', true);
select set_config('test.p7_coach1', :'p7_coach1', true);
select set_config('test.p7_t1coach', :'p7_t1coach', true);
select set_config('test.p7_t2coach', :'p7_t2coach', true);
select set_config('test.p7_rec_hc', :'p7_rec_hc', true);
select set_config('test.p7_multi', :'p7_multi', true);
select set_config('test.p7_sys', :'p7_sys', true);

-- 1. staff_invitation_command('issue'): permits register_athletes, rejects out-of-template actions AND rejects empty actions.
set local role authenticated;
select set_config('request.jwt.claim.sub', :'p7_adm', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
declare
  v_inv jsonb;
  v_denied_tpl boolean := false;
  v_denied_empty boolean := false;
begin
  v_inv := public.staff_invitation_command(jsonb_build_object(
    'operation', 'issue',
    'request_id', gen_random_uuid(),
    'organization_id', current_setting('test.p7_org_a'),
    'branch_id', current_setting('test.p7_br1'),
    'site_id', null,
    'team_id', null,
    'role', 'head_coach',
    'email', 'pr7-hc@example.invalid',
    'actions', jsonb_build_array('entry', 'register_athletes')
  ));
  assert v_inv->>'state' = 'pending';
  assert v_inv->'actions' ? 'register_athletes';

  begin
    perform public.staff_invitation_command(jsonb_build_object(
      'operation', 'issue',
      'request_id', gen_random_uuid(),
      'organization_id', current_setting('test.p7_org_a'),
      'branch_id', current_setting('test.p7_br1'),
      'site_id', null,
      'team_id', null,
      'role', 'performance_coach',
      'email', 'pr7-bad@example.invalid',
      'actions', jsonb_build_array('entry', 'manage_invitations')
    ));
  exception when sqlstate 'PT403' then
    v_denied_tpl := true;
  end;
  assert v_denied_tpl;

  begin
    perform public.staff_invitation_command(jsonb_build_object(
      'operation', 'issue',
      'request_id', gen_random_uuid(),
      'organization_id', current_setting('test.p7_org_a'),
      'branch_id', current_setting('test.p7_br1'),
      'site_id', null,
      'team_id', null,
      'role', 'performance_coach',
      'email', 'pr7-empty@example.invalid',
      'actions', '[]'::jsonb
    ));
  exception when sqlstate 'PT422' then
    v_denied_empty := true;
  end;
  assert v_denied_empty;
end $$;

-- 2. Registration -> prepare_upload -> confirm_upload atomically attaches initial profile_photo
--    without overwriting an already-verified real photo (preserving P71).
select set_config('request.jwt.claim.sub', :'p7_bm1', true);
do $$
declare
  v_reg jsonb; v_prep jsonb; v_conf1 jsonb; v_conf2 jsonb; v_res jsonb;
  v_prep_second jsonb; v_conf_second jsonb;
begin
  v_reg := public.athlete_registry_command(jsonb_build_object(
    'operation', 'register',
    'organization_id', current_setting('test.p7_org_a'),
    'branch_id', current_setting('test.p7_br1'),
    'team_id', current_setting('test.p7_team1'),
    'given_name', 'Selam',
    'father_name', 'Tesfaye',
    'grandfather_name', 'Girma',
    'date_of_birth', '2011-05-12',
    'photo_ref', 'pending-photo-upload'
  ));
  v_prep := public.storage_media_command(jsonb_build_object(
    'operation', 'prepare_upload',
    'organization_id', current_setting('test.p7_org_a'),
    'athlete_id', v_reg->>'athlete_id',
    'purpose', 'profile_photo',
    'mime_type', 'image/jpeg',
    'size_bytes', 10240
  ));
  v_conf1 := public.storage_media_command(jsonb_build_object(
    'operation', 'confirm_upload',
    'storage_object_id', v_prep->>'storage_object_id'
  ));
  assert (v_conf1->>'photo_attached')::boolean = true;

  v_conf2 := public.storage_media_command(jsonb_build_object(
    'operation', 'confirm_upload',
    'storage_object_id', v_prep->>'storage_object_id'
  ));
  assert (v_conf2->>'photo_attached')::boolean = true;

  v_res := public.athlete_registry_command(jsonb_build_object(
    'operation', 'resolve_reference',
    'organization_id', current_setting('test.p7_org_a'),
    'ams_number', v_reg->>'ams_number'
  ));
  assert v_res->>'status' = 'authorized';
  assert v_res->>'photo_ref' = v_conf1->>'file_ref';

  v_prep_second := public.storage_media_command(jsonb_build_object(
    'operation', 'prepare_upload',
    'organization_id', current_setting('test.p7_org_a'),
    'athlete_id', v_reg->>'athlete_id',
    'purpose', 'profile_photo',
    'mime_type', 'image/jpeg',
    'size_bytes', 10240
  ));
  v_conf_second := public.storage_media_command(jsonb_build_object(
    'operation', 'confirm_upload',
    'storage_object_id', v_prep_second->>'storage_object_id'
  ));
  assert (v_conf_second->>'photo_attached')::boolean = false;

  perform set_config('test.p7_ath1', v_reg->>'athlete_id', true);
  perform set_config('test.p7_enr1', v_reg->>'enrolment_id', true);
end $$;

-- 3. Branch-scoped roster_import_command: stage/list/confirm Branch 1, reject empty batch,
--    reject out-of-branch/mixed batches, reject out-of-branch confirmation, reject cross-branch request_id replay!
select set_config('request.jwt.claim.sub', :'p7_adm', true);
do $$
declare
  v_b2 jsonb;
  v_shared_req uuid := gen_random_uuid();
begin
  v_b2 := public.roster_import_command(jsonb_build_object(
    'operation', 'stage_batch',
    'organization_id', current_setting('test.p7_org_a'),
    'request_id', v_shared_req,
    'rows', jsonb_build_array(jsonb_build_object(
      'given_name', 'YekaSecret', 'father_name', 'Two', 'grandfather_name', 'Three',
      'date_of_birth', '2011-02-02', 'branch_id', current_setting('test.p7_br2'),
      'photo_ref', 'y.jpg', 'consent_recorded', true
    ))
  ));
  perform set_config('test.p7_b2_batch', v_b2->>'batch_id', true);
  perform set_config('test.p7_shared_req', v_shared_req::text, true);
end $$;

select set_config('request.jwt.claim.sub', :'p7_bm1', true);
do $$
declare
  v_b1 jsonb; v_list jsonb; v_conf jsonb;
  v_denied_empty boolean := false;
  v_denied_replay boolean := false;
  v_denied_single boolean := false;
  v_denied_mixed boolean := false;
  v_denied_confirm boolean := false;
begin
  -- Empty rows array rejected with PT422
  begin
    perform public.roster_import_command(jsonb_build_object(
      'operation', 'stage_batch',
      'organization_id', current_setting('test.p7_org_a'),
      'request_id', gen_random_uuid(),
      'rows', '[]'::jsonb
    ));
  exception when sqlstate 'PT422' then
    v_denied_empty := true;
  end;
  assert v_denied_empty;

  -- Reusing another caller's/branch's request_id with authorized Branch 1 input MUST fail (PT409 conflict)
  begin
    perform public.roster_import_command(jsonb_build_object(
      'operation', 'stage_batch',
      'organization_id', current_setting('test.p7_org_a'),
      'request_id', current_setting('test.p7_shared_req'),
      'rows', jsonb_build_array(jsonb_build_object(
        'given_name', 'BoleReplay', 'father_name', 'One', 'grandfather_name', 'Two',
        'date_of_birth', '2011-03-03', 'branch_id', current_setting('test.p7_br1'),
        'photo_ref', 'b.jpg', 'consent_recorded', true
      ))
    ));
  exception when sqlstate 'PT409' then
    v_denied_replay := true;
  end;
  assert v_denied_replay;

  v_b1 := public.roster_import_command(jsonb_build_object(
    'operation', 'stage_batch',
    'organization_id', current_setting('test.p7_org_a'),
    'request_id', gen_random_uuid(),
    'rows', jsonb_build_array(jsonb_build_object(
      'given_name', 'BolePlayer', 'father_name', 'One', 'grandfather_name', 'Two',
      'date_of_birth', '2011-03-03', 'branch_id', current_setting('test.p7_br1'),
      'photo_ref', 'b.jpg', 'consent_recorded', true
    ))
  ));
  assert (v_b1->'counts'->>'ready')::int = 1;

  v_list := public.roster_import_command(jsonb_build_object(
    'operation', 'list_batches',
    'organization_id', current_setting('test.p7_org_a')
  ));
  assert jsonb_array_length(v_list->'batches') = 1;
  assert position('YekaSecret' in v_list::text) = 0;

  v_conf := public.roster_import_command(jsonb_build_object(
    'operation', 'confirm_ready_rows',
    'organization_id', current_setting('test.p7_org_a'),
    'batch_id', v_b1->>'batch_id',
    'confirm_request_id', gen_random_uuid()
  ));
  assert (v_conf->>'confirmed_count')::int = 1;

  begin
    perform public.roster_import_command(jsonb_build_object(
      'operation', 'stage_batch',
      'organization_id', current_setting('test.p7_org_a'),
      'request_id', gen_random_uuid(),
      'rows', jsonb_build_array(jsonb_build_object(
        'given_name', 'No', 'father_name', 'Way', 'grandfather_name', 'Here',
        'date_of_birth', '2011-03-03', 'branch_id', current_setting('test.p7_br2'),
        'photo_ref', 'x.jpg', 'consent_recorded', true
      ))
    ));
  exception when sqlstate 'PT403' then
    v_denied_single := true;
  end;
  assert v_denied_single;

  begin
    perform public.roster_import_command(jsonb_build_object(
      'operation', 'stage_batch',
      'organization_id', current_setting('test.p7_org_a'),
      'request_id', gen_random_uuid(),
      'rows', jsonb_build_array(
        jsonb_build_object('given_name', 'Ok', 'father_name', 'One', 'grandfather_name', 'Two',
          'date_of_birth', '2011-03-04', 'branch_id', current_setting('test.p7_br1'),
          'photo_ref', 'a.jpg', 'consent_recorded', true),
        jsonb_build_object('given_name', 'Bad', 'father_name', 'Two', 'grandfather_name', 'Three',
          'date_of_birth', '2011-03-05', 'branch_id', current_setting('test.p7_br2'),
          'photo_ref', 'b.jpg', 'consent_recorded', true)
      )
    ));
  exception when sqlstate 'PT403' then
    v_denied_mixed := true;
  end;
  assert v_denied_mixed;

  begin
    perform public.roster_import_command(jsonb_build_object(
      'operation', 'confirm_ready_rows',
      'organization_id', current_setting('test.p7_org_a'),
      'batch_id', current_setting('test.p7_b2_batch'),
      'confirm_request_id', gen_random_uuid()
    ));
  exception when sqlstate 'PT403' then
    v_denied_confirm := true;
  end;
  assert v_denied_confirm;
end $$;

-- 4. transfer_command('list_escalations'): SysAdmin AAL2 only (denies BOTH org admin AND AAL1 sysadmin with PT403).
reset role;
insert into ams_private.transfer_requests(
  request_id, athlete_id, from_organization_id, from_enrolment_id,
  to_organization_id, to_branch_id, kind, status, notified_at, deadline_at, escalated_at, requested_by
) values (
  gen_random_uuid(), current_setting('test.p7_ath1')::uuid,
  :'p7_org_a', current_setting('test.p7_enr1')::uuid, :'p7_org_b', :'p7_br_b',
  'transfer', 'escalated', now() - interval '75 hours', now() - interval '3 hours', now() - interval '2 hours', :'p7_adm'
);

set local role authenticated;
select set_config('request.jwt.claim.sub', :'p7_adm', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
declare
  v_denied_org boolean := false;
begin
  begin
    perform public.transfer_command('{"operation":"list_escalations"}'::jsonb);
  exception when sqlstate 'PT403' then
    v_denied_org := true;
  end;
  assert v_denied_org;
end $$;

select set_config('request.jwt.claim.sub', :'p7_sys', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
declare
  v_denied_aal1 boolean := false;
  v_list jsonb;
begin
  begin
    perform public.transfer_command('{"operation":"list_escalations"}'::jsonb);
  exception when sqlstate 'PT403' then
    v_denied_aal1 := true;
  end;
  assert v_denied_aal1;

  perform set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
  v_list := public.transfer_command('{"operation":"list_escalations"}'::jsonb);
  assert jsonb_array_length(v_list->'escalations') >= 1;
end $$;

-- 5. event_finalization_command('review_late_sync'): resolves cleanly (no 42702 ambiguity), idempotent replay, rejects conflicting re-review (PT409).
reset role;
do $$
declare
  v_proto uuid; v_ver uuid; v_ev uuid; v_ep uuid; v_lr uuid;
begin
  insert into ams_private.protocols(scope, organization_id, source_key, name_en, name_am, category, created_by)
    values ('local', current_setting('test.p7_org_a')::uuid, 'p7_sp', 'P7 Sprint', 'ሩጫ', 'speed', current_setting('test.p7_adm')::uuid)
    returning id into v_proto;
  insert into ams_private.protocol_versions(protocol_id, version_number, status, purpose, apparatus, instructions_en, instructions_am, reporting_designated, scoring_rule, improvement_direction, designated_metric, measurement_method, metrics_schema, published_by, published_at)
    values (v_proto, 1, 'published', 'Speed', 'Gates', 'Run', 'ሩጥ', false, 'minimum', 'lower_is_better', 'time_s', 'timing_gate', '[{"code":"time_s","unit":"s"}]'::jsonb, current_setting('test.p7_adm')::uuid, now())
    returning id into v_ver;
  insert into ams_private.assessment_events(organization_id, branch_id, title, event_date, mode, lead_user_id, status, created_by)
    values (current_setting('test.p7_org_a')::uuid, current_setting('test.p7_br1')::uuid, 'P7 Finalized Ev', date '2026-11-18', 'solo', current_setting('test.p7_adm')::uuid, 'finalized', current_setting('test.p7_adm')::uuid)
    returning id into v_ev;
  insert into ams_private.event_protocols(event_id, protocol_version_id, station_name, assigned_coach_id)
    values (v_ev, v_ver, 'Lane 1', current_setting('test.p7_adm')::uuid) returning id into v_ep;
  insert into ams_private.late_sync_reviews(event_id, event_protocol_id, enrolment_id, request_id, submitted_by, payload)
    values (v_ev, v_ep, current_setting('test.p7_enr1')::uuid, gen_random_uuid(), current_setting('test.p7_coach1')::uuid, '{"readings":{"time_s":3.4}}'::jsonb)
    returning id into v_lr;
  perform set_config('test.p7_lr_id', v_lr::text, true);
  perform set_config('test.p7_ver_id', v_ver::text, true);
end $$;

set local role authenticated;
select set_config('request.jwt.claim.sub', :'p7_adm', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
declare
  v_r1 jsonb; v_r2 jsonb; v_conflict boolean := false;
begin
  v_r1 := public.event_finalization_command(jsonb_build_object(
    'operation', 'review_late_sync',
    'late_review_id', current_setting('test.p7_lr_id'),
    'decision', 'accepted',
    'reason', 'Confirmed against backup timing sheet'
  ));
  assert v_r1->>'status' = 'accepted';

  v_r2 := public.event_finalization_command(jsonb_build_object(
    'operation', 'review_late_sync',
    'late_review_id', current_setting('test.p7_lr_id'),
    'decision', 'accepted',
    'reason', 'Confirmed against backup timing sheet'
  ));
  assert (v_r2->>'replayed')::boolean = true;

  begin
    perform public.event_finalization_command(jsonb_build_object(
      'operation', 'review_late_sync',
      'late_review_id', current_setting('test.p7_lr_id'),
      'decision', 'rejected',
      'reason', 'Trying to overwrite prior accepted decision'
    ));
  exception when sqlstate 'PT409' then
    v_conflict := true;
  end;
  assert v_conflict;
end $$;

-- 6 & 7. Org-level recovery get_availability + org-template report_export_command:
--    - Period filter excludes 90-day-old results under "30 days"
--    - Unrequested assessments omitted when only profile requested
--    - Team 2 coach cannot download Team 1 export within same branch
--    - Authorized Head Coach with view_restricted_recovery succeeds on recovery export
--    - Multi-branch creator loses download access to multi-branch export after Branch 2 is revoked!
reset role;
do $$
declare
  v_org uuid := current_setting('test.p7_org_a')::uuid;
  v_br2 uuid := current_setting('test.p7_br2')::uuid;
  v_adm uuid := current_setting('test.p7_adm')::uuid;
  v_ver uuid := current_setting('test.p7_ver_id')::uuid;
  v_ath1 uuid := current_setting('test.p7_ath1')::uuid;
  v_enr1 uuid := current_setting('test.p7_enr1')::uuid;
  v_ath2 uuid; v_enr2 uuid;
begin
  -- Add recent + old (60 days prior) results for Team 1 / Branch 1 athlete
  insert into ams_private.performance_results(organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, protocol_version, protocol_version_id, metric_code, measured_value, unit, method, source_kind, verified, verified_at, report_eligible) values
    (v_org, v_ath1, v_enr1, date '2026-11-20', 'p7_sp', '1', v_ver, 'time_s', 3.20, 's', 'timing_gate', 'event', true, now(), false),
    (v_org, v_ath1, v_enr1, date '2026-09-01', 'p7_sp', '1', v_ver, 'time_s', 3.99, 's', 'timing_gate', 'event', true, now(), false);

  insert into ams_private.injury_episodes(organization_id, enrolment_id, athlete_id, episode_label, body_area, restricted_details, onset_date, status, created_by)
    values (v_org, v_enr1, v_ath1, 'PR7 Episode', 'Knee', 'PR7 Secret Diagnosis', date '2026-11-01', 'active', v_adm);

  -- Second athlete in Branch 2 with result + episode
  insert into ams_private.athletes(ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
    values ('AMS-P7BR2', 'YekaTwo', 'F', 'G', date '2011-01-01', 'verified', 'p.jpg') returning id into v_ath2;
  insert into ams_private.enrolments(organization_id, athlete_ref, athlete_id, status)
    values (v_org, v_ath2, v_ath2, 'active') returning id into v_enr2;
  insert into ams_private.enrolment_branches(organization_id, enrolment_id, branch_id, is_primary, starts_at)
    values (v_org, v_enr2, v_br2, true, '2026-01-01'::timestamptz);
  insert into ams_private.performance_results(organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, protocol_version, protocol_version_id, metric_code, measured_value, unit, method, source_kind, verified, verified_at, report_eligible)
    values (v_org, v_ath2, v_enr2, date '2026-11-20', 'p7_sp', '1', v_ver, 'time_s', 3.55, 's', 'timing_gate', 'event', true, now(), false);
  insert into ams_private.injury_episodes(organization_id, enrolment_id, athlete_id, episode_label, body_area, restricted_details, onset_date, status, created_by)
    values (v_org, v_enr2, v_ath2, 'Yeka Episode', 'Ankle', 'Yeka Secret', date '2026-11-05', 'active', v_adm);
end $$;

-- Team 1 coach generates assessments export -> 30-day window excludes 2026-09-01 (3.99), omits recovery_summary
set local role authenticated;
select set_config('request.jwt.claim.sub', :'p7_t1coach', true);
do $$
declare
  v_av jsonb; v_exp jsonb; v_prof_only jsonb; v_bad_tpl boolean := false;
begin
  v_av := public.recovery_command(jsonb_build_object('operation', 'get_availability', 'organization_id', current_setting('test.p7_org_a')));
  assert (v_av->>'restricted_access')::boolean = false;
  assert position('PR7 Secret Diagnosis' in v_av::text) = 0;

  v_exp := public.report_export_command(jsonb_build_object(
    'operation', 'generate_export', 'organization_id', current_setting('test.p7_org_a'),
    'template_key', 'team', 'period', '30 days', 'format', 'pdf',
    'sections', jsonb_build_array('assessments', 'recovery_summary')
  ));
  assert (v_exp->>'contains_recovery')::boolean = false;
  assert v_exp->'omitted_sections' ? 'recovery_summary';
  assert jsonb_array_length(v_exp->'rows') = 1; -- 2026-09-01 excluded by 30-day window!
  assert position('3.99' in v_exp::text) = 0;
  assert position('PR7 Secret Diagnosis' in v_exp::text) = 0;
  perform set_config('test.p7_t1_exp', v_exp->>'export_id', true);

  -- Profile-only request does NOT emit unrequested assessments section
  v_prof_only := public.report_export_command(jsonb_build_object(
    'operation', 'generate_export', 'organization_id', current_setting('test.p7_org_a'),
    'template_key', 'organization', 'period', '30 days', 'format', 'pdf',
    'sections', jsonb_build_array('profile')
  ));
  assert not ((v_prof_only->'payload_manifest'->'sections') ? 'assessments');
  assert (v_prof_only->'payload_manifest'->'sections') ? 'roster';

  -- Invalid template_key rejected with PT422
  begin
    perform public.report_export_command(jsonb_build_object(
      'operation', 'generate_export', 'organization_id', current_setting('test.p7_org_a'),
      'template_key', 'bogus_template', 'period', '30 days', 'format', 'pdf',
      'sections', jsonb_build_array('assessments')
    ));
  exception when sqlstate 'PT422' then
    v_bad_tpl := true;
  end;
  assert v_bad_tpl;
end $$;

-- Team 2 coach in the SAME branch MUST NOT see or download Team 1's export!
select set_config('request.jwt.claim.sub', :'p7_t2coach', true);
do $$
declare
  v_list jsonb; v_denied_dl boolean := false;
begin
  v_list := public.report_export_command(jsonb_build_object('operation', 'list_exports', 'organization_id', current_setting('test.p7_org_a')));
  assert position(current_setting('test.p7_t1_exp') in v_list::text) = 0;

  begin
    perform public.report_export_command(jsonb_build_object('operation', 'download_export', 'export_id', current_setting('test.p7_t1_exp')));
  exception when sqlstate 'PT403' then
    v_denied_dl := true;
  end;
  assert v_denied_dl;
end $$;

-- Authorized Head Coach with view_restricted_recovery CAN generate and download recovery export
select set_config('request.jwt.claim.sub', :'p7_rec_hc', true);
do $$
declare
  v_rec_exp jsonb; v_dl jsonb;
begin
  v_rec_exp := public.report_export_command(jsonb_build_object(
    'operation', 'generate_export', 'organization_id', current_setting('test.p7_org_a'),
    'template_key', 'recovery', 'period', '30 days', 'format', 'pdf',
    'sections', jsonb_build_array('recovery_summary')
  ));
  assert (v_rec_exp->>'contains_recovery')::boolean = true;
  assert v_rec_exp->'included_sections' ? 'recovery_summary';
  assert jsonb_array_length(v_rec_exp->'rows') = 1;
  assert position('Yeka Episode' in v_rec_exp::text) = 0;

  v_dl := public.report_export_command(jsonb_build_object('operation', 'download_export', 'export_id', v_rec_exp->>'export_id'));
  assert v_dl->>'export_id' = v_rec_exp->>'export_id';
end $$;

-- Multi-branch Head Coach creates multi-branch recovery export, then loses Branch 2 -> MUST lose access on list_exports & download_export!
select set_config('request.jwt.claim.sub', :'p7_multi', true);
do $$
declare
  v_multi_exp jsonb;
begin
  v_multi_exp := public.report_export_command(jsonb_build_object(
    'operation', 'generate_export', 'organization_id', current_setting('test.p7_org_a'),
    'template_key', 'recovery', 'period', '30 days', 'format', 'pdf',
    'sections', jsonb_build_array('assessments', 'recovery_summary')
  ));
  assert (v_multi_exp->>'contains_recovery')::boolean = true;
  perform set_config('test.p7_multi_exp', v_multi_exp->>'export_id', true);
end $$;

reset role;
update ams_private.staff_assignments
   set revoked_at = now()
 where user_id = :'p7_multi' and branch_id = :'p7_br2';

set local role authenticated;
select set_config('request.jwt.claim.sub', :'p7_multi', true);
do $$
declare
  v_list jsonb; v_denied_partial boolean := false;
begin
  v_list := public.report_export_command(jsonb_build_object('operation', 'list_exports', 'organization_id', current_setting('test.p7_org_a')));
  assert position(current_setting('test.p7_multi_exp') in v_list::text) = 0;

  begin
    perform public.report_export_command(jsonb_build_object('operation', 'download_export', 'export_id', current_setting('test.p7_multi_exp')));
  exception when sqlstate 'PT403' then
    v_denied_partial := true;
  end;
  assert v_denied_partial;
end $$;

-- 8. Check least-privilege revokes on wrapped ams_private functions
reset role;
do $$
begin
  assert not has_function_privilege('authenticated', 'ams_private.storage_media_command_v0056(jsonb)', 'execute');
  assert not has_function_privilege('authenticated', 'ams_private.roster_import_command_v0053(jsonb)', 'execute');
  assert not has_function_privilege('authenticated', 'ams_private.transfer_command_v0002(jsonb)', 'execute');
  assert not has_function_privilege('authenticated', 'ams_private.event_finalization_command_v0003(jsonb)', 'execute');
  assert not has_function_privilege('authenticated', 'ams_private.recovery_command_v0002(jsonb)', 'execute');
  assert not has_function_privilege('authenticated', 'ams_private.report_export_command_v0002(jsonb)', 'execute');
  assert not has_function_privilege('authenticated', 'ams_private.has_any_register_scope(uuid)', 'execute');
end $$;

rollback to pr7_rpc_alignment;
