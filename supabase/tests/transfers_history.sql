savepoint transfers_history;

-- Setup Orgs A, B, C + admins + sysadmin
insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'adm-a44@example.invalid', now()) returning id as adm_a44 \gset
insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'adm-b44@example.invalid', now()) returning id as adm_b44 \gset
insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'adm-c44@example.invalid', now()) returning id as adm_c44 \gset
insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'sys-44@example.invalid', now()) returning id as sys44 \gset
insert into auth.sessions(id, user_id)
  values (:'adm_a44', :'adm_a44'), (:'adm_b44', :'adm_b44'), (:'adm_c44', :'adm_c44'), (:'sys44', :'sys44');
insert into auth.mfa_factors(user_id, status, factor_type) values (:'sys44', 'verified', 'totp');
insert into ams_private.platform_assignments(user_id, role) values (:'sys44', 'system_administrator');

insert into ams_private.organizations(name) values ('Org A44') returning id as org_a44 \gset
insert into ams_private.organizations(name) values ('Org B44') returning id as org_b44 \gset
insert into ams_private.organizations(name) values ('Org C44') returning id as org_c44 \gset
insert into ams_private.branches(organization_id, name) values (:'org_a44', 'A Main') returning id as br_a44 \gset
insert into ams_private.branches(organization_id, name) values (:'org_b44', 'B Main') returning id as br_b44 \gset
insert into ams_private.branches(organization_id, name) values (:'org_c44', 'C Main') returning id as br_c44 \gset
update ams_private.organizations set default_branch_id = :'br_a44' where id = :'org_a44';
update ams_private.organizations set default_branch_id = :'br_b44' where id = :'org_b44';
update ams_private.organizations set default_branch_id = :'br_c44' where id = :'org_c44';

insert into ams_private.staff_assignments(user_id, organization_id, role, actions)
  values (:'adm_a44', :'org_a44', 'organization_administrator', '{entry,finalize,register_athletes,manage_invitations}'),
         (:'adm_b44', :'org_b44', 'organization_administrator', '{entry,finalize,register_athletes,manage_invitations}'),
         (:'adm_c44', :'org_c44', 'organization_administrator', '{entry,finalize,register_athletes,manage_invitations}');

-- Register athlete in Org A and also enrol concurrently in Org B (P13: A -> C while B stays active)
insert into ams_private.athletes(ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
  values ('AMS-TR44001', 'Yonas', 'Girma', 'Bekele', '2010-06-01', 'verified', 'photos/yonas.jpg')
  returning id as ath44 \gset
insert into ams_private.enrolments(organization_id, athlete_ref, athlete_id, status)
  values (:'org_a44', :'ath44', :'ath44', 'active') returning id as enr_a44 \gset
insert into ams_private.enrolment_branches(organization_id, enrolment_id, branch_id, is_primary)
  values (:'org_a44', :'enr_a44', :'br_a44', true);
insert into ams_private.enrolments(organization_id, athlete_ref, athlete_id, status)
  values (:'org_b44', :'ath44', :'ath44', 'active') returning id as enr_b44 \gset
insert into ams_private.enrolment_branches(organization_id, enrolment_id, branch_id, is_primary)
  values (:'org_b44', :'enr_b44', :'br_b44', true);

-- Historical verified results in A (pre-transfer), B (pre-transfer), plus a delayed-verification Jan score in A (P83)
-- and a future post-transfer score in A (must be excluded from C's grant!)
insert into ams_private.performance_results(organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, verified, verified_at, private_note)
  values (:'org_a44', :'ath44', :'enr_a44', '2026-01-10', 'sprint_20m', 'time_s', 3.21, 's', true, now() - interval '10 days', 'SECRET COACH NOTE A'),
         (:'org_b44', :'ath44', :'enr_b44', '2026-02-05', 'cmj', 'height_cm', 38.5, 'cm', true, now() - interval '5 days', 'SECRET COACH NOTE B'),
         (:'org_a44', :'ath44', :'enr_a44', '2026-01-20', 'yo_yo_ir1', 'distance_m', 1240, 'm', false, null, 'PENDING VERIFICATION'),
         (:'org_a44', :'ath44', :'enr_a44', (now() at time zone 'UTC')::date + 2, 'sprint_20m', 'time_s', 3.15, 's', true, now(), 'POST-TRANSFER TEST')
  returning id;

select set_config('test.ath44', :'ath44', true);
select set_config('test.org_c44', :'org_c44', true);
select set_config('test.enr_a44', :'enr_a44', true);

-- 1. Transfer without cross_org_sharing consent MUST fail (P44)
set local role authenticated;
select set_config('request.jwt.claim.sub', :'adm_c44', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$ begin
  perform public.transfer_command(jsonb_build_object(
    'operation', 'request_transfer', 'request_id', gen_random_uuid(),
    'athlete_id', current_setting('test.ath44', true),
    'from_enrolment_id', current_setting('test.enr_a44', true),
    'to_organization_id', current_setting('test.org_c44', true)
  ));
  raise exception 'transfer requested without sharing consent';
exception when sqlstate 'PT422' then null; end $$;
reset role;

-- Record cross_org_sharing consent for Org C
insert into ams_private.consent_records(organization_id, athlete_id, purpose, status, method, authorized_by_name, wording_version, recorded_by)
  values (:'org_c44', :'ath44', 'cross_org_sharing', 'granted', 'in_person_guardian', 'Girma Bekele', 'v1.0', :'adm_c44');

-- 2. Request transfer A -> C, test 24h & 48h reminders and 72h escalation (P44, P46)
set local role authenticated;
select set_config('request.jwt.claim.sub', :'adm_c44', true);
select public.transfer_command(jsonb_build_object(
  'operation', 'request_transfer', 'request_id', gen_random_uuid(),
  'athlete_id', :'ath44', 'from_enrolment_id', :'enr_a44', 'to_organization_id', :'org_c44'
)) as tr_req \gset
select pg_temp.check_access((:'tr_req'::jsonb->>'status') = 'pending');
reset role;

select pg_temp.check_access((ams_private.process_transfer_timers(now() + interval '25 hours')->>'reminders_24h')::int = 1);
select pg_temp.check_access((ams_private.process_transfer_timers(now() + interval '49 hours')->>'reminders_48h')::int = 1);
-- Silence at 72h escalates to System Admin and NEVER grants access (P44, P46)
select pg_temp.check_access((ams_private.process_transfer_timers(now() + interval '73 hours')->>'escalated')::int = 1);
select pg_temp.check_access(not exists(select 1 from ams_private.history_grants where receiving_organization_id = :'org_c44'));

-- System Admin (AAL2) approves escalated transfer (idempotent on retry)
set local role authenticated;
select set_config('request.jwt.claim.sub', :'sys44', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
select public.transfer_command(jsonb_build_object(
  'operation', 'approve_transfer', 'transfer_id', (:'tr_req'::jsonb->>'transfer_id')
)) as tr_app \gset
select pg_temp.check_access((:'tr_app'::jsonb->>'status') = 'approved');
select pg_temp.check_access(public.transfer_command(jsonb_build_object(
  'operation', 'approve_transfer', 'transfer_id', (:'tr_req'::jsonb->>'transfer_id')
)) = :'tr_app'::jsonb);
reset role;

-- Verify A closed, B stayed active, C active (P13, P69)
select pg_temp.check_access((select status = 'ended' from ams_private.enrolments where id = :'enr_a44'));
select pg_temp.check_access((select status = 'active' from ams_private.enrolments where id = :'enr_b44'));

-- 3. Org C sees BOTH A and B prior verified results (2 rows), excludes private_note & post-transfer test (P13, P69)
set local role authenticated;
select set_config('request.jwt.claim.sub', :'adm_c44', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
select public.transfer_command(jsonb_build_object(
  'operation', 'get_authorized_history', 'organization_id', :'org_c44', 'athlete_id', :'ath44'
)) as hist1 \gset
select pg_temp.check_access(jsonb_array_length(:'hist1'::jsonb->'results') = 2);
select pg_temp.check_access(position('SECRET COACH NOTE' in :'hist1') = 0);
reset role;

-- 4. P83 delayed verification: verify the Jan 20 score AFTER transfer -> Org C now sees 3 results!
update ams_private.performance_results
  set verified = true, verified_at = clock_timestamp() + interval '1 hour'
  where athlete_id = :'ath44' and assessment_date = '2026-01-20';

set local role authenticated;
select set_config('request.jwt.claim.sub', :'adm_c44', true);
select pg_temp.check_access(jsonb_array_length(public.transfer_command(jsonb_build_object(
  'operation', 'get_authorized_history', 'organization_id', :'org_c44', 'athlete_id', :'ath44'
))->'results') = 3);

-- 5. End C's enrolment -> incoming history grant expires immediately; C sees 0 inherited results (P47, P69)
select pg_temp.check_access((public.transfer_command(jsonb_build_object(
  'operation', 'end_enrolment', 'enrolment_id', (:'tr_app'::jsonb->>'receiving_enrolment_id')
))->>'status') = 'ended');
select pg_temp.check_access(jsonb_array_length(public.transfer_command(jsonb_build_object(
  'operation', 'get_authorized_history', 'organization_id', :'org_c44', 'athlete_id', :'ath44'
))->'results') = 0);
reset role;

rollback to transfers_history;
