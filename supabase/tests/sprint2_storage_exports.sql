-- Sprint 2 (19.1–19.2) SQL verification:
-- 1. Private storage bucket rules, canonical path issuance & validation,
--    cross-org/branch/role denials, verified ID purge queueing, approved photo
--    replacement purge queueing, and investigation hold protection.
-- 2. Suppression-enforced structured export payloads on report_export_command
--    ('export_report') and cycle_report_command ('export_release') with exact
--    'Insufficient sample' / 'Withheld' labels, recovery omission, and
--    immutable 'report_exported' audit logging.
savepoint sprint2_storage_exports;

-- Privilege hygiene
select pg_temp.check_access(not has_function_privilege('anon', 'public.storage_media_command(jsonb)', 'execute'));
select pg_temp.check_access(has_function_privilege('authenticated', 'public.storage_media_command(jsonb)', 'execute'));
select pg_temp.check_access(not has_function_privilege('anon', 'ams_private.storage_object_permitted(text,text,text)', 'execute'));
select pg_temp.check_access(has_function_privilege('authenticated', 'ams_private.storage_object_permitted(text,text,text)', 'execute'));
select pg_temp.check_access(not has_function_privilege('authenticated', 'ams_private.cycle_report_command(jsonb)', 'execute'));
select pg_temp.check_access(not has_function_privilege('authenticated', 'ams_private.build_cycle_export(jsonb,text,timestamptz)', 'execute'));

-- Fixtures
insert into auth.users (id, email, email_confirmed_at) values
  (gen_random_uuid(), 's2-adm-a@example.invalid', now()),
  (gen_random_uuid(), 's2-adm-b@example.invalid', now()),
  (gen_random_uuid(), 's2-pc-a@example.invalid', now()),
  (gen_random_uuid(), 's2-lead-a@example.invalid', now()),
  (gen_random_uuid(), 's2-lead-b@example.invalid', now());

select id as s2_adm_a from auth.users where email = 's2-adm-a@example.invalid' \gset
select id as s2_adm_b from auth.users where email = 's2-adm-b@example.invalid' \gset
select id as s2_pc_a from auth.users where email = 's2-pc-a@example.invalid' \gset
select id as s2_lead_a from auth.users where email = 's2-lead-a@example.invalid' \gset
select id as s2_lead_b from auth.users where email = 's2-lead-b@example.invalid' \gset

insert into auth.sessions (id, user_id) values
  (:'s2_adm_a', :'s2_adm_a'), (:'s2_adm_b', :'s2_adm_b'), (:'s2_pc_a', :'s2_pc_a'),
  (:'s2_lead_a', :'s2_lead_a'), (:'s2_lead_b', :'s2_lead_b');
insert into auth.mfa_factors (user_id, status, factor_type) values
  (:'s2_lead_a', 'verified', 'totp'), (:'s2_lead_b', 'verified', 'totp');

insert into ams_private.programmes (name) values ('S2 Export Prog A') returning id as s2_prog_a \gset
insert into ams_private.programmes (name) values ('S2 Export Prog B') returning id as s2_prog_b \gset
insert into ams_private.platform_assignments (user_id, role, programme_id) values
  (:'s2_lead_a', 'programme_lead', :'s2_prog_a'),
  (:'s2_lead_b', 'programme_lead', :'s2_prog_b');

insert into ams_private.organizations (name, org_type) values ('S2 Club Alpha', 'academy') returning id as s2_org_a \gset
insert into ams_private.organizations (name, org_type) values ('S2 Club Beta', 'academy') returning id as s2_org_b \gset
insert into ams_private.branches (organization_id, name, district) values (:'s2_org_a', 'S2 Bole', 'Bole') returning id as s2_br_bole \gset
insert into ams_private.branches (organization_id, name, district) values (:'s2_org_a', 'S2 Yeka', 'Yeka') returning id as s2_br_yeka \gset
insert into ams_private.branches (organization_id, name, district) values (:'s2_org_b', 'S2 Kirkos', 'Kirkos') returning id as s2_br_kirkos \gset
update ams_private.organizations set default_branch_id = :'s2_br_bole' where id = :'s2_org_a';
update ams_private.organizations set default_branch_id = :'s2_br_kirkos' where id = :'s2_org_b';

insert into ams_private.programme_participants (programme_id, organization_id, active) values
  (:'s2_prog_a', :'s2_org_a', true),
  (:'s2_prog_a', :'s2_org_b', true);

insert into ams_private.staff_assignments (user_id, organization_id, role, actions) values
  (:'s2_adm_a', :'s2_org_a', 'organization_administrator', array['entry','finalize','register_athletes','manage_invitations','view_restricted_recovery']),
  (:'s2_adm_b', :'s2_org_b', 'organization_administrator', array['entry','finalize','register_athletes','manage_invitations']);
insert into ams_private.staff_assignments (user_id, organization_id, branch_id, role, actions) values
  (:'s2_pc_a', :'s2_org_a', :'s2_br_bole', 'performance_coach', array['entry']);

select set_config('test.s2_org_a', :'s2_org_a', true);
select set_config('test.s2_org_b', :'s2_org_b', true);
select set_config('test.s2_br_bole', :'s2_br_bole', true);
select set_config('test.s2_br_yeka', :'s2_br_yeka', true);
select set_config('test.s2_br_kirkos', :'s2_br_kirkos', true);
select set_config('test.s2_adm_a', :'s2_adm_a', true);

-- ============================================================================
-- PART 1: Private Storage Buckets, Path Issuance, RLS Helper & Purge Lifecycle
-- ============================================================================
set local role authenticated;
select set_config('request.jwt.claim.sub', :'s2_adm_a', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
declare
  v_oa uuid := current_setting('test.s2_org_a')::uuid;
  v_ob uuid := current_setting('test.s2_org_b')::uuid;
  v_ba uuid := current_setting('test.s2_br_bole')::uuid;
  v_ath jsonb;
  v_aid uuid;
  v_enr uuid;
  v_p1 jsonb;
  v_p2 jsonb;
  v_id_up jsonb;
  v_cons_up jsonb;
  v_ev_photo jsonb;
  v_ev_id jsonb;
  v_repl jsonb;
  v_media jsonb;
  v_q jsonb;
begin
  v_ath := public.athlete_registry_command(jsonb_build_object(
    'operation', 'register', 'organization_id', v_oa, 'branch_id', v_ba,
    'given_name', 'Hanna', 'father_name', 'Bekele', 'grandfather_name', 'Tadesse',
    'date_of_birth', '2011-08-12', 'photo_ref', 'photos/hanna-legacy.jpg'
  ));
  v_aid := (v_ath->>'athlete_id')::uuid;
  v_enr := (v_ath->>'enrolment_id')::uuid;
  perform set_config('test.s2_ath_id', v_aid::text, true);
  perform set_config('test.s2_enr_id', v_enr::text, true);

  -- Clean empty media list initially
  v_media := public.storage_media_command(jsonb_build_object(
    'operation', 'list_athlete_media', 'organization_id', v_oa, 'athlete_id', v_aid
  ));
  assert v_media->'media' = '[]'::jsonb;

  -- Validation checks: disallowed MIME, oversized file, mismatched bucket
  begin
    perform public.storage_media_command(jsonb_build_object(
      'operation', 'prepare_upload', 'organization_id', v_oa, 'athlete_id', v_aid,
      'purpose', 'profile_photo', 'mime_type', 'application/pdf', 'size_bytes', 1024
    ));
    raise exception 'PDF accepted for athlete-photos';
  exception when sqlstate 'PT422' then
    assert sqlerrm = 'mime_type_not_allowed';
  end;

  begin
    perform public.storage_media_command(jsonb_build_object(
      'operation', 'prepare_upload', 'organization_id', v_oa, 'athlete_id', v_aid,
      'purpose', 'profile_photo', 'mime_type', 'image/jpeg', 'size_bytes', 6000000
    ));
    raise exception '6MB file accepted for athlete-photos';
  exception when sqlstate 'PT422' then
    assert sqlerrm = 'file_too_large';
  end;

  begin
    perform public.storage_media_command(jsonb_build_object(
      'operation', 'prepare_upload', 'organization_id', v_oa, 'athlete_id', v_aid,
      'bucket', 'consent-evidence', 'purpose', 'profile_photo', 'mime_type', 'image/jpeg', 'size_bytes', 1024
    ));
    raise exception 'mismatched bucket/purpose accepted';
  exception when sqlstate 'PT422' then
    assert sqlerrm = 'invalid_purpose';
  end;

  -- 1a. Upload & confirm profile photo, register as evidence, then replace it -> old photo purge queued
  v_p1 := public.storage_media_command(jsonb_build_object(
    'operation', 'prepare_upload', 'organization_id', v_oa, 'athlete_id', v_aid,
    'purpose', 'profile_photo', 'mime_type', 'image/jpeg', 'size_bytes', 204800
  ));
  assert (v_p1->>'bucket') = 'athlete-photos';
  assert (v_p1->>'object_path') like (v_oa::text || '/' || v_aid::text || '/profile_photo/%.jpg');
  assert ams_private.storage_object_permitted('athlete-photos', v_p1->>'object_path', 'insert') = true;
  assert ams_private.storage_object_permitted('athlete-photos', v_p1->>'object_path', 'delete') = true;

  -- Unconfirmed storage ref cannot be registered in evidence_files
  begin
    perform public.consent_evidence_command(jsonb_build_object(
      'operation', 'register_evidence', 'organization_id', v_oa, 'athlete_id', v_aid,
      'evidence_kind', 'profile_photo', 'file_ref', v_p1->>'file_ref'
    ));
    raise exception 'unconfirmed media accepted in register_evidence';
  exception when sqlstate 'PT422' then
    assert sqlerrm = 'media_reference_invalid';
  end;

  v_p1 := public.storage_media_command(jsonb_build_object(
    'operation', 'confirm_upload', 'storage_object_id', v_p1->>'storage_object_id'
  ));
  assert (v_p1->>'status') = 'confirmed';
  assert ams_private.storage_object_permitted('athlete-photos', v_p1->>'object_path', 'select') = true;
  assert ams_private.storage_object_permitted('athlete-photos', v_p1->>'object_path', 'delete') = false;

  v_ev_photo := public.consent_evidence_command(jsonb_build_object(
    'operation', 'register_evidence', 'organization_id', v_oa, 'athlete_id', v_aid,
    'evidence_kind', 'profile_photo', 'file_ref', v_p1->>'file_ref'
  ));

  -- Active current photo cannot be manually purge-queued
  begin
    perform public.storage_media_command(jsonb_build_object(
      'operation', 'queue_purge', 'storage_object_id', v_p1->>'storage_object_id'
    ));
    raise exception 'current photo allowed manual purge';
  exception when sqlstate 'PT409' then
    assert sqlerrm = 'media_in_use';
  end;

  -- Prepare + confirm replacement photo, request & approve photo replacement
  v_p2 := public.storage_media_command(jsonb_build_object(
    'operation', 'prepare_upload', 'organization_id', v_oa, 'athlete_id', v_aid,
    'purpose', 'photo_replacement', 'mime_type', 'image/webp', 'size_bytes', 180000
  ));
  perform public.storage_media_command(jsonb_build_object(
    'operation', 'confirm_upload', 'storage_object_id', v_p2->>'storage_object_id'
  ));
  v_repl := public.consent_evidence_command(jsonb_build_object(
    'operation', 'request_photo_replacement', 'organization_id', v_oa, 'athlete_id', v_aid,
    'proposed_file_ref', v_p2->>'file_ref'
  ));
  perform public.consent_evidence_command(jsonb_build_object(
    'operation', 'approve_photo_replacement', 'replacement_id', v_repl->>'replacement_id'
  ));
  perform set_config('test.s2_old_photo_id', v_p1->>'storage_object_id', true);
  perform set_config('test.s2_new_photo_path', v_p2->>'object_path', true);

  -- 1b. Upload & confirm school ID -> place hold -> verify_and_purge_id -> held in storage_purge_queue -> release hold -> queued
  v_id_up := public.storage_media_command(jsonb_build_object(
    'operation', 'prepare_upload', 'organization_id', v_oa, 'athlete_id', v_aid,
    'purpose', 'school_id', 'mime_type', 'application/pdf', 'size_bytes', 512000
  ));
  assert (v_id_up->>'bucket') = 'id-verification-temp';
  perform public.storage_media_command(jsonb_build_object(
    'operation', 'confirm_upload', 'storage_object_id', v_id_up->>'storage_object_id'
  ));
  v_ev_id := public.consent_evidence_command(jsonb_build_object(
    'operation', 'register_evidence', 'organization_id', v_oa, 'athlete_id', v_aid,
    'evidence_kind', 'school_id', 'file_ref', v_id_up->>'file_ref'
  ));
  perform public.consent_evidence_command(jsonb_build_object(
    'operation', 'place_evidence_hold', 'evidence_file_id', v_ev_id->>'evidence_file_id',
    'basis', 'Age verification review'
  ));
  -- Direct manual purge blocked while under investigation hold
  begin
    perform public.storage_media_command(jsonb_build_object(
      'operation', 'queue_purge', 'storage_object_id', v_id_up->>'storage_object_id'
    ));
    raise exception 'held ID allowed manual purge';
  exception when sqlstate 'PT409' then
    assert sqlerrm = 'investigation_hold_active';
  end;

  perform public.consent_evidence_command(jsonb_build_object(
    'operation', 'verify_and_purge_id', 'evidence_file_id', v_ev_id->>'evidence_file_id',
    'verification_method', 'in_person_visual'
  ));
  perform set_config('test.s2_id_obj_id', v_id_up->>'storage_object_id', true);
  perform set_config('test.s2_id_ev_id', v_ev_id->>'evidence_file_id', true);
  perform set_config('test.s2_id_path', v_id_up->>'object_path', true);

  -- 1c. Upload & confirm consent form
  v_cons_up := public.storage_media_command(jsonb_build_object(
    'operation', 'prepare_upload', 'organization_id', v_oa, 'athlete_id', v_aid,
    'purpose', 'consent_form', 'mime_type', 'application/pdf', 'size_bytes', 300000
  ));
  assert (v_cons_up->>'bucket') = 'consent-evidence';
  perform public.storage_media_command(jsonb_build_object(
    'operation', 'confirm_upload', 'storage_object_id', v_cons_up->>'storage_object_id'
  ));
  perform set_config('test.s2_cons_path', v_cons_up->>'object_path', true);
end $$;
reset role;

-- Verify automatic purge queue rows: old photo = 'queued' ('photo_replaced'), held ID = 'held' ('verified_id_purge')
do $$
begin
  assert exists (
    select 1 from ams_private.storage_purge_queue
     where storage_object_id = current_setting('test.s2_old_photo_id')::uuid
       and reason = 'photo_replaced' and status = 'queued'
  );
  assert exists (
    select 1 from ams_private.storage_purge_queue
     where storage_object_id = current_setting('test.s2_id_obj_id')::uuid
       and reason = 'verified_id_purge' and status = 'held'
       and hold_reason = 'Age verification review'
  );
end $$;

-- Release investigation hold -> storage_purge_queue transitions from 'held' to 'queued'
set local role authenticated;
select set_config('request.jwt.claim.sub', :'s2_adm_a', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
begin
  perform public.consent_evidence_command(jsonb_build_object(
    'operation', 'release_evidence_hold', 'evidence_file_id', current_setting('test.s2_id_ev_id')
  ));
end $$;
reset role;

do $$
begin
  assert exists (
    select 1 from ams_private.storage_purge_queue
     where storage_object_id = current_setting('test.s2_id_obj_id')::uuid
       and status = 'queued' and hold_reason is null
  );
end $$;

-- Performance coach scope: can read confirmed photo & consent form, cannot touch id-verification-temp or upload profile_photo
set local role authenticated;
select set_config('request.jwt.claim.sub', :'s2_pc_a', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
declare
  v_oa uuid := current_setting('test.s2_org_a')::uuid;
  v_aid uuid := current_setting('test.s2_ath_id')::uuid;
  v_media jsonb;
begin
  assert ams_private.storage_object_permitted('athlete-photos', current_setting('test.s2_new_photo_path'), 'select') = true;
  assert ams_private.storage_object_permitted('consent-evidence', current_setting('test.s2_cons_path'), 'select') = true;
  assert ams_private.storage_object_permitted('id-verification-temp', current_setting('test.s2_id_path'), 'select') = false;

  v_media := public.storage_media_command(jsonb_build_object(
    'operation', 'list_athlete_media', 'organization_id', v_oa, 'athlete_id', v_aid
  ));
  assert jsonb_array_length(v_media->'media') = 2;
  assert not exists (
    select 1 from jsonb_array_elements(v_media->'media') m where m->>'bucket' = 'id-verification-temp'
  );

  begin
    perform public.storage_media_command(jsonb_build_object(
      'operation', 'prepare_upload', 'organization_id', v_oa, 'athlete_id', v_aid,
      'purpose', 'school_id', 'mime_type', 'application/pdf', 'size_bytes', 1024
    ));
    raise exception 'coach prepared id-verification-temp upload';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.storage_media_command(jsonb_build_object(
      'operation', 'prepare_upload', 'organization_id', v_oa, 'athlete_id', v_aid,
      'purpose', 'profile_photo', 'mime_type', 'image/jpeg', 'size_bytes', 1024
    ));
    raise exception 'coach without register_athletes prepared profile_photo upload';
  exception when sqlstate 'PT403' then null; end;
end $$;
reset role;

-- Cross-org admin (Org B) completely denied on Org A's media and storage policies
set local role authenticated;
select set_config('request.jwt.claim.sub', :'s2_adm_b', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
declare
  v_oa uuid := current_setting('test.s2_org_a')::uuid;
  v_aid uuid := current_setting('test.s2_ath_id')::uuid;
begin
  assert ams_private.storage_object_permitted('athlete-photos', current_setting('test.s2_new_photo_path'), 'select') = false;
  assert ams_private.storage_object_permitted('consent-evidence', current_setting('test.s2_cons_path'), 'select') = false;

  begin
    perform public.storage_media_command(jsonb_build_object(
      'operation', 'list_athlete_media', 'organization_id', v_oa, 'athlete_id', v_aid
    ));
    raise exception 'cross-org admin listed Org A media';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.storage_media_command(jsonb_build_object(
      'operation', 'prepare_upload', 'organization_id', v_oa, 'athlete_id', v_aid,
      'purpose', 'consent_form', 'mime_type', 'application/pdf', 'size_bytes', 1024
    ));
    raise exception 'cross-org admin prepared upload for Org A';
  exception when sqlstate 'PT403' then null; end;
end $$;
reset role;

-- ============================================================================
-- PART 2: Structured Export Payloads (report_export_command & cycle_report_command)
-- ============================================================================
-- Seed verified assessment result, development plan, and recovery episode for Hanna
do $$
declare
  v_oa uuid := current_setting('test.s2_org_a')::uuid;
  v_aid uuid := current_setting('test.s2_ath_id')::uuid;
  v_enr uuid := current_setting('test.s2_enr_id')::uuid;
begin
  insert into ams_private.performance_results
    (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, protocol_version, metric_code, measured_value, unit, method, source_kind, verified, verified_at, report_eligible)
    values (v_oa, v_aid, v_enr, date '2026-09-10', 'sprint_30m_splits', '1', 'split_30m_s', 4.45, 's', 'timing_gate', 'event', true, now(), true);
end $$;

set local role authenticated;
select set_config('request.jwt.claim.sub', :'s2_adm_a', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
declare
  v_oa uuid := current_setting('test.s2_org_a')::uuid;
  v_enr uuid := current_setting('test.s2_enr_id')::uuid;
  v_tpl jsonb;
  v_exp_pdf jsonb;
  v_exp_xlsx jsonb;
  v_bench_tbl jsonb;
begin
  perform public.development_plan_command(jsonb_build_object(
    'operation', 'upsert_plan', 'organization_id', v_oa, 'enrolment_id', v_enr,
    'strengths', 'Explosive start', 'improvement_areas', 'Top-end speed', 'recommendations', 'Flying 20m sprints'
  ));
  perform public.recovery_command(jsonb_build_object(
    'operation', 'create_episode', 'organization_id', v_oa, 'enrolment_id', v_enr,
    'episode_label', 'Right Ankle Sprain', 'body_area', 'Ankle',
    'restricted_details', 'Grade 1 ATFL - restricted physio note', 'onset_date', current_date::text
  ));
  v_tpl := public.report_export_command(jsonb_build_object(
    'operation', 'save_template', 'organization_id', v_oa, 'name', 'S2 Complete Template',
    'sections', jsonb_build_array('profile', 'assessments', 'benchmarks', 'development_plan', 'recovery_summary')
  ));
  perform set_config('test.s2_tpl_id', v_tpl->>'template_id', true);

  -- Admin WITH recovery access exports PDF
  v_exp_pdf := public.report_export_command(jsonb_build_object(
    'operation', 'export_report', 'enrolment_id', v_enr, 'template_id', v_tpl->>'template_id', 'format', 'pdf'
  ));
  assert (v_exp_pdf->>'format') = 'pdf';
  assert (v_exp_pdf->>'title') = 'S2 Complete Template';
  assert (v_exp_pdf->>'minimum_contributors')::int = 10;
  assert (v_exp_pdf->>'contains_recovery')::boolean = true;
  assert v_exp_pdf->'omitted_sections' = '[]'::jsonb;
  assert jsonb_array_length(v_exp_pdf->'summary_metrics') >= 5;
  assert length(v_exp_pdf->>'methodology_note') > 20;

  -- Peer comparison cohort has n = 1 < 10 -> exact 'Insufficient sample' labels (never 1 or 0)
  select t into v_bench_tbl from jsonb_array_elements(v_exp_pdf->'tables') t where t->>'key' = 'benchmarks';
  assert (v_bench_tbl->'rows'->0->>5) = 'Insufficient sample';
  assert (v_bench_tbl->'rows'->0->>6) = 'Insufficient sample';

  -- Admin also exports XLSX
  v_exp_xlsx := public.report_export_command(jsonb_build_object(
    'operation', 'export_report', 'enrolment_id', v_enr, 'template_id', v_tpl->>'template_id', 'format', 'xlsx'
  ));
  assert (v_exp_xlsx->>'format') = 'xlsx';
  assert (v_exp_xlsx->>'mime_type') = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  perform set_config('test.s2_exp_pdf_id', v_exp_pdf->>'export_id', true);
end $$;
reset role;

-- Coach WITHOUT view_restricted_recovery exports same template -> recovery_summary strictly omitted!
set local role authenticated;
select set_config('request.jwt.claim.sub', :'s2_pc_a', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
declare
  v_enr uuid := current_setting('test.s2_enr_id')::uuid;
  v_tpl uuid := current_setting('test.s2_tpl_id')::uuid;
  v_exp jsonb;
begin
  v_exp := public.report_export_command(jsonb_build_object(
    'operation', 'export_report', 'enrolment_id', v_enr, 'template_id', v_tpl, 'format', 'pdf'
  ));
  assert (v_exp->>'contains_recovery')::boolean = false;
  assert v_exp->'omitted_sections' @> '["recovery_summary"]'::jsonb;
  assert not exists (
    select 1 from jsonb_array_elements(v_exp->'tables') t where t->>'key' = 'recovery_summary'
  );
  assert position('ATFL' in v_exp::text) = 0;
end $$;
reset role;

-- Cycle release export with primary ('Insufficient sample') & complementary ('Withheld') suppression
set local role authenticated;
select set_config('request.jwt.claim.sub', :'s2_lead_a', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
do $$
declare
  v_d jsonb;
  v_p jsonb;
  v_cyc jsonb;
begin
  v_d := public.protocol_library_command('{"operation":"create_shared_draft","template_key":"sprint_30m_splits"}');
  v_p := public.protocol_library_command(jsonb_build_object(
    'operation', 'publish_version',
    'version_id', v_d->>'version_id',
    'expected_revision', (v_d->>'draft_revision')::int,
    'approval_reference', 'GOV-S2-001',
    'approval_authority', 'Addis Youth Sports Commission',
    'approval_date', current_date::text
  ));
  v_cyc := public.programme_cycle_command(jsonb_build_object(
    'operation', 'create_cycle_draft',
    'title', 'S2 Export Cycle',
    'sport_code', 'football',
    'age_groups', jsonb_build_array('U15'),
    'organization_ids', jsonb_build_array(current_setting('test.s2_org_a'), current_setting('test.s2_org_b')),
    'baseline_window', jsonb_build_object('starts_on', '2026-09-01', 'ends_on', '2026-09-30'),
    'retest_window', jsonb_build_object('starts_on', '2026-11-01', 'ends_on', '2026-11-30'),
    'requirements', jsonb_build_array(jsonb_build_object('protocol_version_id', v_p->>'version_id', 'is_required', true))
  ));
  perform public.programme_cycle_command(jsonb_build_object(
    'operation', 'activate_cycle', 'cycle_id', v_cyc->>'cycle_id', 'expected_revision', 1
  ));
  perform set_config('test.s2_ver_id', v_p->>'version_id', true);
  perform set_config('test.s2_cycle_id', v_cyc->>'cycle_id', true);
end $$;
reset role;

-- Seed Bole (10 base, 9 paired -> primary suppressed), Yeka (11 paired -> complementary withheld), Kirkos (12 paired -> published)
do $$
declare
  v_oa uuid := current_setting('test.s2_org_a')::uuid;
  v_ob uuid := current_setting('test.s2_org_b')::uuid;
  v_bb uuid := current_setting('test.s2_br_bole')::uuid;
  v_by uuid := current_setting('test.s2_br_yeka')::uuid;
  v_bk uuid := current_setting('test.s2_br_kirkos')::uuid;
  v_adm uuid := current_setting('test.s2_adm_a')::uuid;
  v_cid uuid := current_setting('test.s2_cycle_id')::uuid;
  v_vid uuid := current_setting('test.s2_ver_id')::uuid;
  v_ath uuid;
  v_enr uuid;
  i integer;
begin
  for i in 1..10 loop
    insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, sex, identity_status, photo_ref)
      values ('AMS-S2B-' || i, 'S2B-' || i, 'T', 'M', date '2012-03-01', 'male', 'verified', 'photos/s2b' || i || '.jpg') returning id into v_ath;
    insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status)
      values (v_oa, v_ath, v_ath, 'active') returning id into v_enr;
    insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary, starts_at)
      values (v_oa, v_enr, v_bb, true, timestamptz '2026-08-01 00:00:00Z');
    insert into ams_private.consent_records (organization_id, athlete_id, purpose, status, method, authorized_by_name, wording_version, recorded_by)
      values (v_oa, v_ath, 'assessment', 'granted', 'in_person_guardian', 'P', 'v1', v_adm);
    insert into ams_private.performance_results
      (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, protocol_version, protocol_version_id, cycle_id, metric_code, measured_value, unit, method, source_kind, verified, verified_at, report_eligible)
      values (v_oa, v_ath, v_enr, date '2026-09-10', 'sprint_30m_splits', '1', v_vid, v_cid, 'split_30m_s', 4.60, 's', 'timing_gate', 'event', true, now(), true);
    if i <= 9 then
      insert into ams_private.performance_results
        (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, protocol_version, protocol_version_id, cycle_id, metric_code, measured_value, unit, method, source_kind, verified, verified_at, report_eligible)
        values (v_oa, v_ath, v_enr, date '2026-11-10', 'sprint_30m_splits', '1', v_vid, v_cid, 'split_30m_s', 4.40, 's', 'timing_gate', 'event', true, now(), true);
    end if;
  end loop;

  for i in 1..11 loop
    insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, sex, identity_status, photo_ref)
      values ('AMS-S2Y-' || i, 'S2Y-' || i, 'T', 'M', date '2012-04-01', 'male', 'verified', 'photos/s2y' || i || '.jpg') returning id into v_ath;
    insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status)
      values (v_oa, v_ath, v_ath, 'active') returning id into v_enr;
    insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary, starts_at)
      values (v_oa, v_enr, v_by, true, timestamptz '2026-08-01 00:00:00Z');
    insert into ams_private.consent_records (organization_id, athlete_id, purpose, status, method, authorized_by_name, wording_version, recorded_by)
      values (v_oa, v_ath, 'assessment', 'granted', 'in_person_guardian', 'P', 'v1', v_adm);
    insert into ams_private.performance_results
      (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, protocol_version, protocol_version_id, cycle_id, metric_code, measured_value, unit, method, source_kind, verified, verified_at, report_eligible)
      values
        (v_oa, v_ath, v_enr, date '2026-09-12', 'sprint_30m_splits', '1', v_vid, v_cid, 'split_30m_s', 4.55, 's', 'timing_gate', 'event', true, now(), true),
        (v_oa, v_ath, v_enr, date '2026-11-12', 'sprint_30m_splits', '1', v_vid, v_cid, 'split_30m_s', 4.30, 's', 'timing_gate', 'event', true, now(), true);
  end loop;

  for i in 1..12 loop
    insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, sex, identity_status, photo_ref)
      values ('AMS-S2K-' || i, 'S2K-' || i, 'T', 'M', date '2012-05-01', 'male', 'verified', 'photos/s2k' || i || '.jpg') returning id into v_ath;
    insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status)
      values (v_ob, v_ath, v_ath, 'active') returning id into v_enr;
    insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary, starts_at)
      values (v_ob, v_enr, v_bk, true, timestamptz '2026-08-01 00:00:00Z');
    insert into ams_private.consent_records (organization_id, athlete_id, purpose, status, method, authorized_by_name, wording_version, recorded_by)
      values (v_ob, v_ath, 'assessment', 'granted', 'in_person_guardian', 'P', 'v1', v_adm);
    insert into ams_private.performance_results
      (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, protocol_version, protocol_version_id, cycle_id, metric_code, measured_value, unit, method, source_kind, verified, verified_at, report_eligible)
      values
        (v_ob, v_ath, v_enr, date '2026-09-14', 'sprint_30m_splits', '1', v_vid, v_cid, 'split_30m_s', 4.50, 's', 'timing_gate', 'event', true, now(), true),
        (v_ob, v_ath, v_enr, date '2026-11-14', 'sprint_30m_splits', '1', v_vid, v_cid, 'split_30m_s', 4.20, 's', 'timing_gate', 'event', true, now(), true);
  end loop;
end $$;

set local role authenticated;
select set_config('request.jwt.claim.sub', :'s2_lead_a', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
do $$
declare
  v_cid uuid := current_setting('test.s2_cycle_id')::uuid;
  v_vid uuid := current_setting('test.s2_ver_id')::uuid;
  v_r1 jsonb;
  v_exp jsonb;
  v_row_bole jsonb;
  v_row_yeka jsonb;
  v_row_kirkos jsonb;
begin
  v_r1 := public.cycle_report_command(jsonb_build_object(
    'operation', 'approve_release',
    'cycle_id', v_cid, 'protocol_version_id', v_vid,
    'minimum_contributors', 10, 'approval_note', 'S2 official v1.0 release'
  ));
  perform set_config('test.s2_rel1_id', v_r1->>'release_id', true);

  v_exp := public.cycle_report_command(jsonb_build_object(
    'operation', 'export_release',
    'release_id', v_r1->>'release_id',
    'format', 'xlsx'
  ));
  assert (v_exp->>'format') = 'xlsx';
  assert (v_exp->>'release_version') = 'v1.0';
  assert (v_exp->>'minimum_contributors')::int = 10;
  assert v_exp->'omitted_sections' = '["individual_athlete_records"]'::jsonb;
  assert jsonb_array_length(v_exp->'headers') = 9;
  assert jsonb_array_length(v_exp->'rows') = 3;
  assert jsonb_array_length(v_exp->'summary_metrics') = 11;

  select r into v_row_bole from jsonb_array_elements(v_exp->'rows') r where r->>0 = 'Bole';
  select r into v_row_yeka from jsonb_array_elements(v_exp->'rows') r where r->>0 = 'Yeka';
  select r into v_row_kirkos from jsonb_array_elements(v_exp->'rows') r where r->>0 = 'Kirkos';

  -- Bole: baseline published (10), paired primary-suppressed ('Insufficient sample')
  assert (v_row_bole->>2)::int = 10;
  assert (v_row_bole->>4) = 'Insufficient sample';
  assert (v_row_bole->>7) = 'Insufficient sample';

  -- Yeka: paired complementary-suppressed ('Withheld')
  assert (v_row_yeka->>4) = 'Withheld';
  assert (v_row_yeka->>7) = 'Withheld';

  -- Kirkos: paired published (12)
  assert (v_row_kirkos->>4)::int = 12;

  -- Also verify export_release by cycle_id (picks latest active release) as PDF
  v_exp := public.cycle_report_command(jsonb_build_object(
    'operation', 'export_release', 'cycle_id', v_cid, 'format', 'pdf'
  ));
  assert (v_exp->>'format') = 'pdf';
  assert (v_exp->>'release_version') = 'v1.0';

  -- Individual athlete disclosure rejected
  begin
    perform public.cycle_report_command(jsonb_build_object(
      'operation', 'export_release', 'release_id', v_r1->>'release_id',
      'format', 'pdf', 'include_identities', true
    ));
    raise exception 'include_identities accepted in export_release';
  exception when sqlstate 'PT403' then null; end;
end $$;
reset role;

-- Cross-programme lead B denied export_release
set local role authenticated;
select set_config('request.jwt.claim.sub', :'s2_lead_b', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
do $$
begin
  begin
    perform public.cycle_report_command(jsonb_build_object(
      'operation', 'export_release', 'release_id', current_setting('test.s2_rel1_id'), 'format', 'pdf'
    ));
    raise exception 'cross-programme lead exported Programme A release';
  exception when sqlstate 'PT403' then null; end;
end $$;
reset role;

-- Verify immutable report_exported audit events exist for both athlete & cycle exports,
-- and that ams_private.audit_logs rejects UPDATE/DELETE with PT409.
do $$
declare
  v_audit_id uuid;
begin
  select id into v_audit_id
    from ams_private.audit_logs
   where event_type = 'report_exported'
     and target_type = 'report_export'
     and target_id = current_setting('test.s2_exp_pdf_id')
     and metadata->>'format' = 'pdf'
   limit 1;
  assert v_audit_id is not null;

  assert exists (
    select 1 from ams_private.audit_logs
     where event_type = 'report_exported'
       and target_type = 'cycle_report_release'
       and target_id = current_setting('test.s2_rel1_id')
       and metadata->>'format' = 'xlsx'
       and metadata->>'release_version' = 'v1.0'
       and metadata->>'cycle_id' = current_setting('test.s2_cycle_id')
  );

  begin
    update ams_private.audit_logs set summary = 'tampered' where id = v_audit_id;
    raise exception 'audit_logs UPDATE allowed';
  exception when sqlstate 'PT409' then
    assert sqlerrm = 'audit_log_immutable';
  end;

  begin
    delete from ams_private.audit_logs where id = v_audit_id;
    raise exception 'audit_logs DELETE allowed';
  exception when sqlstate 'PT409' then
    assert sqlerrm = 'audit_log_immutable';
  end;
end $$;

rollback to sprint2_storage_exports;
