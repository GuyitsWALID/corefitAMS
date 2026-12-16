savepoint offline_sync;

insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'pl-62@example.invalid', now()) returning id as pl62 \gset
insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'coach-62@example.invalid', now()) returning id as c62 \gset
insert into auth.sessions(id, user_id) values (:'pl62', :'pl62'), (:'c62', :'c62');
insert into auth.mfa_factors(user_id, status, factor_type) values (:'pl62', 'verified', 'totp');
insert into ams_private.platform_assignments(user_id, role, programme_id)
  values (:'pl62', 'programme_lead', gen_random_uuid());

insert into ams_private.organizations(name) values ('Club 62') returning id as org62 \gset
insert into ams_private.branches(organization_id, name) values (:'org62', 'Main 62') returning id as br62 \gset
update ams_private.organizations set default_branch_id = :'br62' where id = :'org62';
insert into ams_private.staff_assignments(user_id, organization_id, branch_id, role, actions)
  values (:'c62', :'org62', :'br62', 'performance_coach', '{entry}') returning id as c62_asgn \gset

insert into ams_private.athletes(ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
  values ('AMS-OF62001', 'Dawit', 'Girma', 'Tola', '2010-06-06', 'verified', 'photos/d62.jpg') returning id as ath62 \gset
insert into ams_private.enrolments(organization_id, athlete_ref, athlete_id, status)
  values (:'org62', :'ath62', :'ath62', 'active') returning id as enr62 \gset
insert into ams_private.enrolment_branches(organization_id, enrolment_id, branch_id, is_primary)
  values (:'org62', :'enr62', :'br62', true);
insert into ams_private.consent_records(organization_id, athlete_id, purpose, status, method, authorized_by_name, wording_version, recorded_by)
  values (:'org62', :'ath62', 'assessment', 'granted', 'in_person_guardian', 'Girma Tola', 'v1.0', :'c62');

select v.id as sp62 from ams_private.protocol_versions v
  join ams_private.protocols p on p.id = v.protocol_id where p.source_key = 'sprint_30m_splits' and v.version_number = 1 \gset

set local role authenticated;
select set_config('request.jwt.claim.sub', :'pl62', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
select public.protocol_library_command(jsonb_build_object('operation','publish_version','version_id',:'sp62'));

select set_config('request.jwt.claim.sub', :'c62', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
select public.assessment_event_command(jsonb_build_object(
  'operation','create_event','organization_id',:'org62','branch_id',:'br62','title','Solo Offline','mode','solo'
))->>'event_id' as ev62 \gset
select public.assessment_event_command(jsonb_build_object(
  'operation','pin_protocol','event_id',:'ev62','protocol_version_id',:'sp62'
))->>'event_protocol_id' as ep62 \gset
select public.assessment_event_command(jsonb_build_object('operation','add_roster','event_id',:'ev62','enrolment_id',:'enr62'));

-- 1. Prepare offline bundle includes roster, consent, restrictions, and instructions (P28, P81)
select public.offline_sync_command(jsonb_build_object('operation','prepare_offline_bundle','event_id',:'ev62')) as bundle62 \gset
select pg_temp.check_access(jsonb_array_length(:'bundle62'::jsonb->'roster') = 1);
select pg_temp.check_access((:'bundle62'::jsonb->'roster'->0->>'assessment_consent_active')::boolean = true);

-- 2. Sync entry + replay same request_id returns exact prior receipt with replayed=true (P28, P78)
select gen_random_uuid() as sync_req1 \gset
select public.offline_sync_command(jsonb_build_object(
  'operation','sync_entry','event_id',:'ev62','event_protocol_id',:'ep62','enrolment_id',:'enr62',
  'request_id',:'sync_req1','entry_status','completed','readings','{"split_30m_s":4.50}'::jsonb,'expected_revision',0
)) as s1 \gset
select pg_temp.check_access((:'s1'::jsonb->>'outcome') = 'applied' and (:'s1'::jsonb->>'replayed')::boolean = false);
select pg_temp.check_access((public.offline_sync_command(jsonb_build_object(
  'operation','sync_entry','event_id',:'ev62','event_protocol_id',:'ep62','enrolment_id',:'enr62',
  'request_id',:'sync_req1','entry_status','completed','readings','{"split_30m_s":4.50}'::jsonb,'expected_revision',0
))->>'replayed')::boolean = true);

select set_config('test.ev62', :'ev62', true);
select set_config('test.ep62', :'ep62', true);
select set_config('test.enr62', :'enr62', true);
reset role;

-- 3. Add active restriction while offline -> completed sync blocked, deferred sync allowed (P81)
insert into ams_private.participation_restrictions(organization_id, athlete_id, scope_kind, target_code, reason, recorded_by)
  values (:'org62', :'ath62', 'category', 'speed', 'Hamstring strain', :'c62');

set local role authenticated;
select set_config('request.jwt.claim.sub', :'c62', true);
do $$ begin
  perform public.offline_sync_command(jsonb_build_object(
    'operation','sync_entry','event_id',current_setting('test.ev62', true),'event_protocol_id',current_setting('test.ep62', true),
    'enrolment_id',current_setting('test.enr62', true),'request_id',gen_random_uuid(),
    'entry_status','completed','readings','{"split_30m_s":4.40}'::jsonb,'expected_revision',1
  ));
  raise exception 'restricted athlete completed sync allowed';
exception when sqlstate 'PT409' then null; end $$;

-- Deferred entry succeeds despite speed restriction
select pg_temp.check_access((public.offline_sync_command(jsonb_build_object(
  'operation','sync_entry','event_id',:'ev62','event_protocol_id',:'ep62','enrolment_id',:'enr62',
  'request_id',gen_random_uuid(),'entry_status','deferred','defer_reason','Hamstring strain','expected_revision',1
))->>'outcome') = 'applied');
reset role;

-- 4. Withdraw assessment consent while offline -> completed sync rejected (P28, P43)
update ams_private.participation_restrictions set active = false where athlete_id = :'ath62';
insert into ams_private.consent_records(organization_id, athlete_id, purpose, status, method, authorized_by_name, wording_version, recorded_by)
  values (:'org62', :'ath62', 'assessment', 'withdrawn', 'in_person_guardian', 'Girma Tola', 'v1.0', :'c62');

set local role authenticated;
do $$ begin
  perform public.offline_sync_command(jsonb_build_object(
    'operation','sync_entry','event_id',current_setting('test.ev62', true),'event_protocol_id',current_setting('test.ep62', true),
    'enrolment_id',current_setting('test.enr62', true),'request_id',gen_random_uuid(),
    'entry_status','completed','readings','{"split_30m_s":4.40}'::jsonb,'expected_revision',2
  ));
  raise exception 'withdrawn consent sync allowed';
exception when sqlstate 'PT403' then null; end $$;
reset role;

-- 5. Revoke coach assignment while offline -> sync immediately rejected (P28)
update ams_private.staff_assignments set revoked_at = now() where id = :'c62_asgn';
set local role authenticated;
do $$ begin
  perform public.offline_sync_command(jsonb_build_object(
    'operation','sync_entry','event_id',current_setting('test.ev62', true),'event_protocol_id',current_setting('test.ep62', true),
    'enrolment_id',current_setting('test.enr62', true),'request_id',gen_random_uuid(),
    'entry_status','deferred','defer_reason','Offline note','expected_revision',2
  ));
  raise exception 'revoked coach sync allowed';
exception when sqlstate 'PT403' then null; end $$;
reset role;

rollback to offline_sync;
