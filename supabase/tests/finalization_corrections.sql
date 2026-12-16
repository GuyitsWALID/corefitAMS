savepoint finalization_corrections;

insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'pl-64@example.invalid', now()) returning id as pl64 \gset
insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'lead-64@example.invalid', now()) returning id as lead64 \gset
insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'st-64@example.invalid', now()) returning id as st64 \gset
insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'rev-64@example.invalid', now()) returning id as rev64 \gset
insert into auth.sessions(id, user_id)
  values (:'pl64', :'pl64'), (:'lead64', :'lead64'), (:'st64', :'st64'), (:'rev64', :'rev64');
insert into auth.mfa_factors(user_id, status, factor_type) values (:'pl64', 'verified', 'totp');
insert into ams_private.platform_assignments(user_id, role, programme_id)
  values (:'pl64', 'programme_lead', gen_random_uuid());

insert into ams_private.organizations(name) values ('Club 64') returning id as org64 \gset
insert into ams_private.branches(organization_id, name) values (:'org64', 'Main 64') returning id as br64 \gset
update ams_private.organizations set default_branch_id = :'br64' where id = :'org64';

insert into ams_private.staff_assignments(user_id, organization_id, branch_id, role, actions)
  values (:'lead64', :'org64', :'br64', 'head_coach', '{entry,finalize}'),
         (:'st64', :'org64', :'br64', 'performance_coach', '{entry}'),
         (:'rev64', :'org64', :'br64', 'head_coach', '{entry,finalize,approve_corrections}');

insert into ams_private.athletes(ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
  values ('AMS-FN64001', 'Henos', 'Teka', 'Beka', '2010-09-09', 'verified', 'photos/h64.jpg') returning id as ath64 \gset
insert into ams_private.enrolments(organization_id, athlete_ref, athlete_id, status)
  values (:'org64', :'ath64', :'ath64', 'active') returning id as enr64 \gset
insert into ams_private.enrolment_branches(organization_id, enrolment_id, branch_id, is_primary)
  values (:'org64', :'enr64', :'br64', true);
insert into ams_private.consent_records(organization_id, athlete_id, purpose, status, method, authorized_by_name, wording_version, recorded_by)
  values (:'org64', :'ath64', 'assessment', 'granted', 'in_person_guardian', 'Teka Beka', 'v1.0', :'lead64');

select v.id as sp64 from ams_private.protocol_versions v
  join ams_private.protocols p on p.id = v.protocol_id where p.source_key = 'sprint_30m_splits' and v.version_number = 1 \gset
select v.id as cmj64 from ams_private.protocol_versions v
  join ams_private.protocols p on p.id = v.protocol_id where p.source_key = 'cmj_jump' and v.version_number = 1 \gset

set local role authenticated;
select set_config('request.jwt.claim.sub', :'pl64', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
select public.protocol_library_command(jsonb_build_object('operation','publish_version','version_id',:'sp64'));
select public.protocol_library_command(jsonb_build_object('operation','publish_version','version_id',:'cmj64'));

-- 1. Group event with 2 stations; confirm station 1, leave station 2 unconfirmed (P29)
select set_config('request.jwt.claim.sub', :'lead64', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
select public.assessment_event_command(jsonb_build_object(
  'operation','create_event','organization_id',:'org64','branch_id',:'br64','title','Group Combine 64','mode','group'
))->>'event_id' as ev64 \gset
select public.assessment_event_command(jsonb_build_object(
  'operation','pin_protocol','event_id',:'ev64','protocol_version_id',:'sp64','station_name','Sprint','assigned_coach_id',:'lead64'
))->>'event_protocol_id' as st1_64 \gset
select public.assessment_event_command(jsonb_build_object(
  'operation','pin_protocol','event_id',:'ev64','protocol_version_id',:'cmj64','station_name','Jump','assigned_coach_id',:'st64'
))->>'event_protocol_id' as st2_64 \gset
select public.assessment_event_command(jsonb_build_object('operation','add_roster','event_id',:'ev64','enrolment_id',:'enr64'));
select public.assessment_event_command(jsonb_build_object(
  'operation','save_station_entry','event_protocol_id',:'st1_64','enrolment_id',:'enr64',
  'entry_status','completed','readings','{"split_30m_s":4.48}'::jsonb
));
select public.event_finalization_command(jsonb_build_object('operation','confirm_station','event_protocol_id',:'st1_64'));

select set_config('test.ev64', :'ev64', true);

-- Station-only coach cannot finalize (P27)
select set_config('request.jwt.claim.sub', :'st64', true);
do $$ begin
  perform public.event_finalization_command(jsonb_build_object(
    'operation','finalize_event','event_id',current_setting('test.ev64', true),'request_id',gen_random_uuid()
  ));
  raise exception 'station-only coach finalized event';
exception when sqlstate 'PT403' then null; end $$;

-- Lead cannot finalize normally while station 2 is unconfirmed, nor override with blank reason (P29)
select set_config('request.jwt.claim.sub', :'lead64', true);
do $$ begin
  perform public.event_finalization_command(jsonb_build_object(
    'operation','finalize_event','event_id',current_setting('test.ev64', true),'request_id',gen_random_uuid()
  ));
  raise exception 'unconfirmed station finalized without override';
exception when sqlstate 'PT409' then null; end $$;

do $$ begin
  perform public.event_finalization_command(jsonb_build_object(
    'operation','finalize_event','event_id',current_setting('test.ev64', true),'request_id',gen_random_uuid(),
    'override_unconfirmed',true,'override_reason','   '
  ));
  raise exception 'blank override reason accepted';
exception when sqlstate 'PT422' then null; end $$;

-- Permitted override with reason succeeds & replay returns exact original receipt (P04, P29)
select gen_random_uuid() as fin_req \gset
select public.event_finalization_command(jsonb_build_object(
  'operation','finalize_event','event_id',:'ev64','request_id',:'fin_req',
  'override_unconfirmed',true,'override_reason','Jump mat battery died; lead verified remaining stations'
)) as fin1 \gset
select pg_temp.check_access((:'fin1'::jsonb->>'override_used')::boolean = true);
select pg_temp.check_access((:'fin1'::jsonb->>'official_results_count')::int = 1);
select pg_temp.check_access((public.event_finalization_command(jsonb_build_object(
  'operation','finalize_event','event_id',:'ev64','request_id',:'fin_req',
  'override_unconfirmed',true,'override_reason','Jump mat battery died; lead verified remaining stations'
))->>'replayed')::boolean = true);

-- 2. Late reconnect twice after finalization creates ONE pending review and leaves official result unchanged (P29)
select gen_random_uuid() as late_req \gset
select set_config('request.jwt.claim.sub', :'st64', true);
select pg_temp.check_access((public.offline_sync_command(jsonb_build_object(
  'operation','sync_entry','event_id',:'ev64','event_protocol_id',:'st2_64','enrolment_id',:'enr64',
  'request_id',:'late_req','entry_status','completed','readings','{"height_cm":41}'::jsonb
))->>'outcome') = 'routed_late_review');
select pg_temp.check_access((public.offline_sync_command(jsonb_build_object(
  'operation','sync_entry','event_id',:'ev64','event_protocol_id',:'st2_64','enrolment_id',:'enr64',
  'request_id',:'late_req','entry_status','completed','readings','{"height_cm":41}'::jsonb
))->>'replayed')::boolean = true);
reset role;

select pg_temp.check_access((select count(*) from ams_private.late_sync_reviews where event_id = :'ev64') = 1);
select id as orig_res from ams_private.performance_results where organization_id = :'org64' and not is_reversed limit 1 \gset

-- 3. Two-person independent finalized-result correction retains earlier revision (P04)
set local role authenticated;
select set_config('request.jwt.claim.sub', :'lead64', true);
select public.event_finalization_command(jsonb_build_object(
  'operation','request_correction','result_id',:'orig_res','new_value',4.44,'reason','Gate log verified 4.44s'
))->>'correction_id' as corr64 \gset
select set_config('test.corr64', :'corr64', true);

-- Self-approval rejected (P04)
do $$ begin
  perform public.event_finalization_command(jsonb_build_object(
    'operation','approve_correction','correction_id',current_setting('test.corr64', true)
  ));
  raise exception 'self-approval of correction allowed';
exception when sqlstate 'PT403' then null; end $$;

-- Independent reviewer approves -> creates successor revision while retaining earlier revision!
select set_config('request.jwt.claim.sub', :'rev64', true);
select pg_temp.check_access((public.event_finalization_command(jsonb_build_object(
  'operation','approve_correction','correction_id',:'corr64'
))->>'status') = 'approved');
reset role;

select pg_temp.check_access((select count(*) from ams_private.performance_results where organization_id = :'org64') = 2);
select pg_temp.check_access((select measured_value = 4.48 and is_reversed = true from ams_private.performance_results where id = :'orig_res'));
select pg_temp.check_access((select measured_value = 4.44 and is_reversed = false from ams_private.performance_results where organization_id = :'org64' and not is_reversed));

rollback to finalization_corrections;
