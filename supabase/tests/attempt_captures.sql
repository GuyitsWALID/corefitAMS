savepoint attempt_captures;

insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'pl-63@example.invalid', now()) returning id as pl63 \gset
insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'c-63@example.invalid', now()) returning id as c63 \gset
insert into auth.sessions(id, user_id) values (:'pl63', :'pl63'), (:'c63', :'c63');
insert into auth.mfa_factors(user_id, status, factor_type) values (:'pl63', 'verified', 'totp');
insert into ams_private.platform_assignments(user_id, role, programme_id)
  values (:'pl63', 'programme_lead', gen_random_uuid());

insert into ams_private.organizations(name) values ('Club 63') returning id as org63 \gset
insert into ams_private.branches(organization_id, name) values (:'org63', 'Main 63') returning id as br63 \gset
update ams_private.organizations set default_branch_id = :'br63' where id = :'org63';
insert into ams_private.staff_assignments(user_id, organization_id, branch_id, role, actions)
  values (:'c63', :'org63', :'br63', 'performance_coach', '{entry}');

insert into ams_private.athletes(ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
  values ('AMS-CP63001', 'Yared', 'Alemu', 'Tsega', '2010-08-08', 'verified', 'photos/y63.jpg') returning id as ath63 \gset
insert into ams_private.enrolments(organization_id, athlete_ref, athlete_id, status)
  values (:'org63', :'ath63', :'ath63', 'active') returning id as enr63 \gset
insert into ams_private.enrolment_branches(organization_id, enrolment_id, branch_id, is_primary)
  values (:'org63', :'enr63', :'br63', true);

select v.id as sp63 from ams_private.protocol_versions v
  join ams_private.protocols p on p.id = v.protocol_id where p.source_key = 'sprint_30m_splits' and v.version_number = 1 \gset

set local role authenticated;
select set_config('request.jwt.claim.sub', :'pl63', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
select public.protocol_library_command(jsonb_build_object('operation','publish_version','version_id',:'sp63'));

select set_config('request.jwt.claim.sub', :'c63', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
select public.assessment_event_command(jsonb_build_object(
  'operation','create_event','organization_id',:'org63','branch_id',:'br63','title','Sprint Splits','mode','solo'
))->>'event_id' as ev63 \gset
select public.assessment_event_command(jsonb_build_object(
  'operation','pin_protocol','event_id',:'ev63','protocol_version_id',:'sp63'
))->>'event_protocol_id' as ep63 \gset
select public.assessment_event_command(jsonb_build_object('operation','add_roster','event_id',:'ev63','enrolment_id',:'enr63'));

-- 1. Two devices suggest ordinal 1 with different capture_ids and equal 4.45s splits -> second flagged collision_pending (P82)
select gen_random_uuid() as cap_a \gset
select gen_random_uuid() as cap_b \gset
select gen_random_uuid() as cap_c \gset

select public.attempt_capture_command(jsonb_build_object(
  'operation','record_capture','event_protocol_id',:'ep63','enrolment_id',:'enr63',
  'capture_id',:'cap_a','suggested_ordinal',1,'readings','{"split_10m_s":1.85,"split_30m_s":4.45}'::jsonb
)) as r_a \gset
select pg_temp.check_access((:'r_a'::jsonb->>'status') = 'official' and (:'r_a'::jsonb->>'display_ordinal')::int = 1);

-- Retrying cap_a is idempotent (replayed=true, zero duplicates)
select pg_temp.check_access((public.attempt_capture_command(jsonb_build_object(
  'operation','record_capture','event_protocol_id',:'ep63','enrolment_id',:'enr63',
  'capture_id',:'cap_a','suggested_ordinal',1,'readings','{"split_10m_s":1.85,"split_30m_s":4.45}'::jsonb
))->>'replayed')::boolean = true);

-- Device B submits distinct capture_id with SAME suggested_ordinal=1 and SAME time 4.45s -> collision_pending
select public.attempt_capture_command(jsonb_build_object(
  'operation','record_capture','event_protocol_id',:'ep63','enrolment_id',:'enr63',
  'capture_id',:'cap_b','suggested_ordinal',1,'readings','{"split_10m_s":1.85,"split_30m_s":4.45}'::jsonb
)) as r_b \gset
select pg_temp.check_access((:'r_b'::jsonb->>'status') = 'collision_pending' and (:'r_b'::jsonb->>'display_ordinal') is null);

-- Resolve as separate_runs -> cap_b becomes official ordinal 2, preserving both equal-time runs & linked splits!
select public.attempt_capture_command(jsonb_build_object(
  'operation','resolve_collision','event_protocol_id',:'ep63','enrolment_id',:'enr63',
  'winner_capture_id',:'cap_a','other_capture_id',:'cap_b','resolution','separate_runs'
)) as res_sep \gset
select pg_temp.check_access((:'res_sep'::jsonb->>'first_ordinal')::int = 1 and (:'res_sep'::jsonb->>'second_ordinal')::int = 2);

-- 2. Third capture collides on ordinal 2 and is resolved as same_run -> superseded, audit recorded
select public.attempt_capture_command(jsonb_build_object(
  'operation','record_capture','event_protocol_id',:'ep63','enrolment_id',:'enr63',
  'capture_id',:'cap_c','suggested_ordinal',2,'readings','{"split_10m_s":1.84,"split_30m_s":4.44}'::jsonb
));
select pg_temp.check_access((public.attempt_capture_command(jsonb_build_object(
  'operation','resolve_collision','event_protocol_id',:'ep63','enrolment_id',:'enr63',
  'winner_capture_id',:'cap_b','other_capture_id',:'cap_c','resolution','same_run'
))->>'resolution') = 'same_run');
reset role;

select pg_temp.check_access((select count(*) from ams_private.event_attempt_captures where event_protocol_id = :'ep63' and status = 'official') = 2);
select pg_temp.check_access((select count(*) from ams_private.event_attempt_captures where event_protocol_id = :'ep63' and status = 'superseded') = 1);
select pg_temp.check_access((select count(*) from ams_private.attempt_collision_audit where event_protocol_id = :'ep63') = 2);

rollback to attempt_captures;
