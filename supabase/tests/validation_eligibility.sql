savepoint validation_eligibility;

insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'pl-53@example.invalid', now()) returning id as pl53 \gset
insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'adm-53@example.invalid', now()) returning id as adm53 \gset
insert into auth.sessions(id, user_id) values (:'pl53', :'pl53'), (:'adm53', :'adm53');
insert into auth.mfa_factors(user_id, status, factor_type) values (:'pl53', 'verified', 'totp');
insert into ams_private.platform_assignments(user_id, role, programme_id)
  values (:'pl53', 'programme_lead', gen_random_uuid());

insert into ams_private.organizations(name) values ('Academy 53') returning id as org53 \gset
insert into ams_private.branches(organization_id, name) values (:'org53', 'Main 53') returning id as br53 \gset
update ams_private.organizations set default_branch_id = :'br53' where id = :'org53';
insert into ams_private.staff_assignments(user_id, organization_id, role, actions)
  values (:'adm53', :'org53', 'organization_administrator', '{entry,finalize,register_athletes,manage_invitations}');

insert into ams_private.athletes(ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
  values ('AMS-VL53001', 'Robel', 'Kassa', 'Teshome', '2010-02-02', 'verified', 'photos/r53.jpg')
  returning id as ath53 \gset
insert into ams_private.enrolments(organization_id, athlete_ref, athlete_id, status)
  values (:'org53', :'ath53', :'ath53', 'active') returning id as enr53 \gset
insert into ams_private.enrolment_branches(organization_id, enrolment_id, branch_id, is_primary)
  values (:'org53', :'enr53', :'br53', true);

-- Publish & designate 30m Sprint (timing_gate)
select v.id as sp53 from ams_private.protocol_versions v
  join ams_private.protocols p on p.id = v.protocol_id where p.source_key = 'sprint_30m_splits' and v.version_number = 1 \gset

set local role authenticated;
select set_config('request.jwt.claim.sub', :'pl53', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
select public.protocol_library_command(jsonb_build_object('operation','publish_version','version_id',:'sp53'));
select public.protocol_library_command(jsonb_build_object('operation','designate_for_reporting','version_id',:'sp53','designated',true));

select set_config('request.jwt.claim.sub', :'adm53', true);
select set_config('test.claims', '{"aal":"aal1"}', true);

-- 1. Standard compliant session -> valid, method_compatible=true, reporting_eligible=true
select public.assessment_scoring_command(jsonb_build_object(
  'operation','open_session','enrolment_id',:'enr53','protocol_version_id',:'sp53'
))->>'session_id' as s_std \gset
select public.assessment_scoring_command(jsonb_build_object(
  'operation','record_attempt','session_id',:'s_std','readings','{"split_10m_s":1.85,"split_30m_s":4.45}'::jsonb
));
select public.protocol_validation_command(jsonb_build_object(
  'operation','evaluate_session','session_id',:'s_std',
  'actual_equipment','Dual-beam timing gates','actual_method','timing_gate'
)) as v_std \gset
select pg_temp.check_access((:'v_std'::jsonb->>'validity_status') = 'valid');
select pg_temp.check_access((:'v_std'::jsonb->>'method_compatible')::boolean = true);
select pg_temp.check_access((:'v_std'::jsonb->>'reporting_eligible')::boolean = true);

-- 2. Suspicious outlier + wrong method (stopwatch) + material deviation (wrong distance):
--    approving the outlier makes validity_status='valid', but NEVER overrides method_compatible=false or reporting_eligible=false (P73)!
select public.assessment_scoring_command(jsonb_build_object(
  'operation','open_session','enrolment_id',:'enr53','protocol_version_id',:'sp53'
))->>'session_id' as s_out \gset
select public.assessment_scoring_command(jsonb_build_object(
  'operation','record_attempt','session_id',:'s_out','readings','{"split_10m_s":1.10,"split_30m_s":3.40}'::jsonb
));
select public.protocol_validation_command(jsonb_build_object(
  'operation','evaluate_session','session_id',:'s_out',
  'actual_equipment','Handheld stopwatch','actual_method','stopwatch',
  'material_deviation',true,'deviation_reason','Run measured at 25m instead of 30m'
)) as v_out \gset
select pg_temp.check_access((:'v_out'::jsonb->>'validity_status') = 'suspicious_pending');
select pg_temp.check_access((:'v_out'::jsonb->>'method_compatible')::boolean = false);
select pg_temp.check_access((:'v_out'::jsonb->>'reporting_eligible')::boolean = false);
select pg_temp.check_access((:'v_out'::jsonb->>'comparability_series') <> (:'v_std'::jsonb->>'comparability_series'));

select public.protocol_validation_command(jsonb_build_object(
  'operation','review_outlier_exception','session_id',:'s_out',
  'decision','approved_outlier','reason','Plausible hand-timed 25m run'
)) as v_rev \gset
select pg_temp.check_access((:'v_rev'::jsonb->>'validity_status') = 'valid');
select pg_temp.check_access((:'v_rev'::jsonb->>'method_compatible')::boolean = false);
select pg_temp.check_access((:'v_rev'::jsonb->>'reporting_eligible')::boolean = false);
reset role;

rollback to validation_eligibility;
