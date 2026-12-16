savepoint assessment_events;

insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'pl-61@example.invalid', now()) returning id as pl61 \gset
insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'lead-61@example.invalid', now()) returning id as lead61 \gset
insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'c1-61@example.invalid', now()) returning id as c1_61 \gset
insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'c2-61@example.invalid', now()) returning id as c2_61 \gset
insert into auth.sessions(id, user_id)
  values (:'pl61', :'pl61'), (:'lead61', :'lead61'), (:'c1_61', :'c1_61'), (:'c2_61', :'c2_61');
insert into auth.mfa_factors(user_id, status, factor_type) values (:'pl61', 'verified', 'totp');
insert into ams_private.platform_assignments(user_id, role, programme_id)
  values (:'pl61', 'programme_lead', gen_random_uuid());

insert into ams_private.organizations(name) values ('Club 61') returning id as org61 \gset
insert into ams_private.branches(organization_id, name) values (:'org61', 'Bole 61') returning id as br61 \gset
update ams_private.organizations set default_branch_id = :'br61' where id = :'org61';

insert into ams_private.staff_assignments(user_id, organization_id, branch_id, role, actions)
  values (:'lead61', :'org61', :'br61', 'head_coach', '{entry,finalize}'),
         (:'c1_61', :'org61', :'br61', 'performance_coach', '{entry}'),
         (:'c2_61', :'org61', :'br61', 'performance_coach', '{entry}');

insert into ams_private.athletes(ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
  values ('AMS-EV61001', 'Kaleb', 'Hailu', 'Beka', '2010-01-01', 'verified', 'photos/k61.jpg') returning id as ath1_61 \gset
insert into ams_private.athletes(ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
  values ('AMS-EV61002', 'Nati', 'Desta', 'Saba', '2010-02-02', 'verified', 'photos/n61.jpg') returning id as ath2_61 \gset
insert into ams_private.enrolments(organization_id, athlete_ref, athlete_id, status)
  values (:'org61', :'ath1_61', :'ath1_61', 'active') returning id as e1_61 \gset
insert into ams_private.enrolments(organization_id, athlete_ref, athlete_id, status)
  values (:'org61', :'ath2_61', :'ath2_61', 'active') returning id as e2_61 \gset
insert into ams_private.enrolment_branches(organization_id, enrolment_id, branch_id, is_primary)
  values (:'org61', :'e1_61', :'br61', true), (:'org61', :'e2_61', :'br61', true);

-- Publish two shared protocols
select v.id as p_sp61 from ams_private.protocol_versions v
  join ams_private.protocols p on p.id = v.protocol_id where p.source_key = 'sprint_30m_splits' and v.version_number = 1 \gset
select v.id as p_cmj61 from ams_private.protocol_versions v
  join ams_private.protocols p on p.id = v.protocol_id where p.source_key = 'cmj_jump' and v.version_number = 1 \gset

set local role authenticated;
select set_config('request.jwt.claim.sub', :'pl61', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
select public.protocol_library_command(jsonb_build_object('operation','publish_version','version_id',:'p_sp61'));
select public.protocol_library_command(jsonb_build_object('operation','publish_version','version_id',:'p_cmj61'));

-- 1. Create group event with 2 stations (c1 on Sprint, c2 on CMJ), add 2 athletes (P27)
select set_config('request.jwt.claim.sub', :'lead61', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
select public.assessment_event_command(jsonb_build_object(
  'operation','create_event','organization_id',:'org61','branch_id',:'br61','title','U16 Combine','mode','group'
))->>'event_id' as ev61 \gset
select public.assessment_event_command(jsonb_build_object(
  'operation','pin_protocol','event_id',:'ev61','protocol_version_id',:'p_sp61','station_name','Sprint','assigned_coach_id',:'c1_61'
))->>'event_protocol_id' as st_sp \gset
select public.assessment_event_command(jsonb_build_object(
  'operation','pin_protocol','event_id',:'ev61','protocol_version_id',:'p_cmj61','station_name','Jump','assigned_coach_id',:'c2_61'
))->>'event_protocol_id' as st_cmj \gset
select public.assessment_event_command(jsonb_build_object('operation','add_roster','event_id',:'ev61','enrolment_id',:'e1_61'));
select public.assessment_event_command(jsonb_build_object('operation','add_roster','event_id',:'ev61','enrolment_id',:'e2_61'));

-- Shared attendance: e1 present, e2 absent (P08)
select public.assessment_event_command(jsonb_build_object('operation','set_attendance','event_id',:'ev61','enrolment_id',:'e1_61','attendance','present','expected_revision',1));
select public.assessment_event_command(jsonb_build_object('operation','set_attendance','event_id',:'ev61','enrolment_id',:'e2_61','attendance','absent','expected_revision',1));

select set_config('test.st_cmj', :'st_cmj', true);
select set_config('test.st_sp', :'st_sp', true);
select set_config('test.e1_61', :'e1_61', true);

-- 2. c1 saves Sprint (completed), c2 saves Jump (deferred) concurrently -> both succeed; c1 CANNOT edit Jump (P27)
select set_config('request.jwt.claim.sub', :'c1_61', true);
select pg_temp.check_access((public.assessment_event_command(jsonb_build_object(
  'operation','save_station_entry','event_protocol_id',:'st_sp','enrolment_id',:'e1_61',
  'entry_status','completed','readings','{"split_30m_s":4.42}'::jsonb,'expected_revision',0
))->>'entry_revision')::int = 1);
-- Unassigned station edit rejected
do $$ begin
  perform public.assessment_event_command(jsonb_build_object(
    'operation','save_station_entry','event_protocol_id',current_setting('test.st_cmj', true),
    'enrolment_id',current_setting('test.e1_61', true),'entry_status','completed','readings','{"height_cm":40}'::jsonb
  ));
  raise exception 'unassigned station edit allowed';
exception when sqlstate 'PT403' then null; end $$;
-- Stale revision edit rejected (P27)
do $$ begin
  perform public.assessment_event_command(jsonb_build_object(
    'operation','save_station_entry','event_protocol_id',current_setting('test.st_sp', true),
    'enrolment_id',current_setting('test.e1_61', true),'entry_status','completed','readings','{"split_30m_s":4.30}'::jsonb,'expected_revision',0
  ));
  raise exception 'stale revision edit allowed';
exception when sqlstate 'PT409' then null; end $$;

select set_config('request.jwt.claim.sub', :'c2_61', true);
select pg_temp.check_access((public.assessment_event_command(jsonb_build_object(
  'operation','save_station_entry','event_protocol_id',:'st_cmj','enrolment_id',:'e1_61',
  'entry_status','deferred','defer_reason','Mild ankle soreness'
))->>'entry_status') = 'deferred');

-- Progress: 1 present, 1 absent, 1 completed, 1 deferred (present-but-deferred counts toward attendance, not completion, P08)
select public.assessment_event_command(jsonb_build_object('operation','get_event_progress','event_id',:'ev61')) as prog61 \gset
select pg_temp.check_access((:'prog61'::jsonb->>'present_count')::int = 1);
select pg_temp.check_access((:'prog61'::jsonb->>'absent_count')::int = 1);
select pg_temp.check_access((:'prog61'::jsonb->>'completed_entries')::int = 1);
select pg_temp.check_access((:'prog61'::jsonb->>'deferred_entries')::int = 1);
reset role;

rollback to assessment_events;
