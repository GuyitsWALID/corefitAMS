savepoint consent_evidence;

insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'adm-43@example.invalid', now()) returning id as adm43 \gset
insert into auth.sessions(id, user_id) values (:'adm43', :'adm43');
insert into ams_private.organizations(name) values ('Club 43') returning id as org43 \gset
insert into ams_private.branches(organization_id, name) values (:'org43', 'Main 43') returning id as br43 \gset
update ams_private.organizations set default_branch_id = :'br43' where id = :'org43';
insert into ams_private.staff_assignments(user_id, organization_id, role, actions)
  values (:'adm43', :'org43', 'organization_administrator', '{entry,finalize,register_athletes,manage_invitations}');

set local role authenticated;
select set_config('request.jwt.claim.sub', :'adm43', true);
select set_config('test.claims', '{"aal":"aal1"}', true);

select public.athlete_registry_command(jsonb_build_object(
  'operation', 'register', 'organization_id', :'org43',
  'given_name', 'Hana', 'father_name', 'Tesfaye', 'grandfather_name', 'Desta',
  'date_of_birth', '2012-01-10', 'photo_ref', 'photos/hana_v1.jpg'
)) as ath43 \gset
select set_config('test.ath43', (:'ath43'::jsonb->>'athlete_id'), true);

-- 1. Consent by purpose: grant assessment, decline optional_media -> assessment stays allowed (P42, P43)
select public.consent_evidence_command(jsonb_build_object(
  'operation', 'record_consent', 'organization_id', :'org43', 'athlete_id', current_setting('test.ath43', true),
  'purpose', 'assessment', 'status', 'granted', 'method', 'in_person_guardian',
  'authorized_by_name', 'Tesfaye Desta', 'wording_version', 'v1.0'
)) as c_ass \gset
select pg_temp.check_access((:'c_ass'::jsonb->>'assessment_allowed')::boolean = true);

select public.consent_evidence_command(jsonb_build_object(
  'operation', 'record_consent', 'organization_id', :'org43', 'athlete_id', current_setting('test.ath43', true),
  'purpose', 'optional_media', 'status', 'declined', 'method', 'in_person_guardian',
  'authorized_by_name', 'Tesfaye Desta', 'wording_version', 'v1.0'
)) as c_med \gset
select pg_temp.check_access((:'c_med'::jsonb->>'assessment_allowed')::boolean = true);

-- Withdraw assessment consent -> immediately blocks assessment while preserving append-only history (P43)
select public.consent_evidence_command(jsonb_build_object(
  'operation', 'record_consent', 'organization_id', :'org43', 'athlete_id', current_setting('test.ath43', true),
  'purpose', 'assessment', 'status', 'withdrawn', 'method', 'in_person_guardian',
  'authorized_by_name', 'Tesfaye Desta', 'wording_version', 'v1.0', 'reason', 'Guardian withdrew'
)) as c_wd \gset
select pg_temp.check_access((:'c_wd'::jsonb->>'assessment_allowed')::boolean = false);
select pg_temp.check_access((public.consent_evidence_command(jsonb_build_object(
  'operation', 'check_consent', 'organization_id', :'org43', 'athlete_id', current_setting('test.ath43', true), 'purpose', 'assessment'
))->>'history_count')::int = 2);

-- 2. Photo replacement with investigation hold (P71)
select public.consent_evidence_command(jsonb_build_object(
  'operation', 'register_evidence', 'organization_id', :'org43', 'athlete_id', current_setting('test.ath43', true),
  'evidence_kind', 'profile_photo', 'file_ref', 'photos/hana_v1.jpg'
))->>'evidence_file_id' as ph1 \gset

-- Place investigation hold on v1 photo
select pg_temp.check_access((public.consent_evidence_command(jsonb_build_object(
  'operation', 'place_evidence_hold', 'evidence_file_id', :'ph1', 'basis', 'Identity dispute review'
))->>'hold_active')::boolean = true);

-- Pending & rejected replacement leaves current photo unchanged
select public.consent_evidence_command(jsonb_build_object(
  'operation', 'request_photo_replacement', 'organization_id', :'org43', 'athlete_id', current_setting('test.ath43', true),
  'proposed_file_ref', 'photos/hana_bad.jpg'
))->>'replacement_id' as r_bad \gset
select pg_temp.check_access((public.consent_evidence_command(jsonb_build_object(
  'operation', 'reject_photo_replacement', 'replacement_id', :'r_bad', 'reason', 'Blurry'
))->>'status') = 'rejected');

-- Approved replacement switches photo_ref to v2, but holds v1 out of cleanup queue until hold is released!
select public.consent_evidence_command(jsonb_build_object(
  'operation', 'request_photo_replacement', 'organization_id', :'org43', 'athlete_id', current_setting('test.ath43', true),
  'proposed_file_ref', 'photos/hana_v2.jpg'
))->>'replacement_id' as r_ok \gset
select pg_temp.check_access((public.consent_evidence_command(jsonb_build_object(
  'operation', 'approve_photo_replacement', 'replacement_id', :'r_ok'
))->>'status') = 'approved');
reset role;

select pg_temp.check_access((select photo_ref = 'photos/hana_v2.jpg' from ams_private.athletes where id = current_setting('test.ath43', true)::uuid));
select pg_temp.check_access(not exists(select 1 from ams_private.evidence_cleanup_queue where evidence_file_id = :'ph1'));

-- Release hold -> v1 is now queued for cleanup without touching v2!
set local role authenticated;
select pg_temp.check_access((public.consent_evidence_command(jsonb_build_object(
  'operation', 'release_evidence_hold', 'evidence_file_id', :'ph1'
))->>'hold_active')::boolean = false);

-- 3. Both school_id and government_id purged after verification while retaining verification metadata (P71)
select public.consent_evidence_command(jsonb_build_object(
  'operation', 'register_evidence', 'organization_id', :'org43', 'athlete_id', current_setting('test.ath43', true),
  'evidence_kind', 'school_id', 'file_ref', 'ids/hana_school.pdf'
))->>'evidence_file_id' as id_sch \gset
select public.consent_evidence_command(jsonb_build_object(
  'operation', 'register_evidence', 'organization_id', :'org43', 'athlete_id', current_setting('test.ath43', true),
  'evidence_kind', 'government_id', 'file_ref', 'ids/hana_gov.pdf'
))->>'evidence_file_id' as id_gov \gset

select pg_temp.check_access((public.consent_evidence_command(jsonb_build_object(
  'operation', 'verify_and_purge_id', 'evidence_file_id', :'id_sch', 'verification_method', 'school_roster_check'
))->>'purged')::boolean = true);
select pg_temp.check_access((public.consent_evidence_command(jsonb_build_object(
  'operation', 'verify_and_purge_id', 'evidence_file_id', :'id_gov', 'verification_method', 'kebele_id_visual'
))->>'purged')::boolean = true);
reset role;

select pg_temp.check_access(exists(select 1 from ams_private.evidence_cleanup_queue where evidence_file_id = :'ph1' and status = 'queued'));
select pg_temp.check_access((select count(*) from ams_private.evidence_files where id in (:'id_sch', :'id_gov') and file_ref is null and verification_status = 'verified' and purged_at is not null) = 2);

rollback to consent_evidence;
