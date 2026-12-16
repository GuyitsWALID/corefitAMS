-- Stage 10.1 tests: Phase 2 person-to-athlete access bindings — siblings,
-- rejected request, 18th birthday without automatic access, and verified adult
-- transition revoking obsolete guardian grant (P79).
savepoint stage10_1;

select pg_temp.check_access(not has_function_privilege('anon', 'public.athlete_access_command(jsonb)', 'execute'));
select pg_temp.check_access(has_function_privilege('authenticated', 'public.athlete_access_command(jsonb)', 'execute'));

insert into auth.users (id, email, email_confirmed_at) values
  (gen_random_uuid(), 'p2-adm@example.invalid', now()),
  (gen_random_uuid(), 'p2-guard@example.invalid', now()),
  (gen_random_uuid(), 'p2-stranger@example.invalid', now()),
  (gen_random_uuid(), 'p2-adult@example.invalid', now()),
  (gen_random_uuid(), 'p2-minor@example.invalid', now());

select id as p2_adm from auth.users where email = 'p2-adm@example.invalid' \gset
select id as p2_guard from auth.users where email = 'p2-guard@example.invalid' \gset
select id as p2_stranger from auth.users where email = 'p2-stranger@example.invalid' \gset
select id as p2_adult from auth.users where email = 'p2-adult@example.invalid' \gset
select id as p2_minor from auth.users where email = 'p2-minor@example.invalid' \gset

insert into auth.sessions (id, user_id) values
  (:'p2_adm', :'p2_adm'), (:'p2_guard', :'p2_guard'), (:'p2_stranger', :'p2_stranger'),
  (:'p2_adult', :'p2_adult'), (:'p2_minor', :'p2_minor');

insert into ams_private.organizations (name, org_type) values ('Phase2 Club', 'academy') returning id as p2_org \gset
insert into ams_private.branches (organization_id, name) values (:'p2_org', 'Main P2') returning id as p2_br \gset
update ams_private.organizations set default_branch_id = :'p2_br' where id = :'p2_org';
insert into ams_private.staff_assignments (user_id, organization_id, role, actions)
  values (:'p2_adm', :'p2_org', 'organization_administrator', array['entry','finalize']);

-- Older sibling (DOB 2008-06-01 -> 18 on 2026-06-01), Younger sibling (DOB 2011-06-01 -> 15), Unrelated athlete
insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
  values ('AMS-P2-OLD', 'Abebe', 'K', 'T', date '2008-06-01', 'verified', 'photos/p2-old.jpg') returning id as a_old \gset
insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
  values ('AMS-P2-YNG', 'Bete', 'K', 'T', date '2011-06-01', 'verified', 'photos/p2-yng.jpg') returning id as a_yng \gset
insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
  values ('AMS-P2-OTH', 'Chaltu', 'M', 'D', date '2009-01-01', 'verified', 'photos/p2-oth.jpg') returning id as a_oth \gset

insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status) values (:'p2_org', :'a_old', :'a_old', 'active') returning id as e_old \gset
insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status) values (:'p2_org', :'a_yng', :'a_yng', 'active') returning id as e_yng \gset
insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status) values (:'p2_org', :'a_oth', :'a_oth', 'active') returning id as e_oth \gset
insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary) values
  (:'p2_org', :'e_old', :'p2_br', true), (:'p2_org', :'e_yng', :'p2_br', true), (:'p2_org', :'e_oth', :'p2_br', true);

insert into ams_private.performance_results
  (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified, verified_at)
  values
    (:'p2_org', :'a_old', :'e_old', date '2026-05-01', 'sprint_20m', 'time', 3.25, 's', 'timing_gate', true, now()),
    (:'p2_org', :'a_yng', :'e_yng', date '2026-05-01', 'sprint_20m', 'time', 3.55, 's', 'timing_gate', true, now());

select set_config('test.p2_org', :'p2_org', true);
select set_config('test.a_old', :'a_old', true);
select set_config('test.a_yng', :'a_yng', true);
select set_config('test.a_oth', :'a_oth', true);
select set_config('test.claims', '{"aal":"aal1"}', true);

-- 1. Guardian requests access to both siblings; stranger requests access to older sibling
set local role authenticated;
select set_config('request.jwt.claim.sub', :'p2_guard', true);
select public.athlete_access_command(jsonb_build_object(
  'operation', 'request_binding', 'organization_id', :'p2_org', 'athlete_id', :'a_old', 'binding_role', 'guardian'
))->>'request_id' as r_g_old \gset
select public.athlete_access_command(jsonb_build_object(
  'operation', 'request_binding', 'organization_id', :'p2_org', 'athlete_id', :'a_yng', 'binding_role', 'guardian'
))->>'request_id' as r_g_yng \gset

select set_config('request.jwt.claim.sub', :'p2_stranger', true);
select public.athlete_access_command(jsonb_build_object(
  'operation', 'request_binding', 'organization_id', :'p2_org', 'athlete_id', :'a_old', 'binding_role', 'guardian'
))->>'request_id' as r_stranger \gset

-- Admin approves both guardian sibling requests and rejects stranger
select set_config('request.jwt.claim.sub', :'p2_adm', true);
select public.athlete_access_command(jsonb_build_object(
  'operation', 'decide_request', 'request_id', :'r_g_old', 'decision', 'approved', 'verification_note', 'Verified parent ID'
)) as _app1 \gset
select public.athlete_access_command(jsonb_build_object(
  'operation', 'decide_request', 'request_id', :'r_g_yng', 'decision', 'approved', 'verification_note', 'Verified parent ID'
)) as _app2 \gset
select public.athlete_access_command(jsonb_build_object(
  'operation', 'decide_request', 'request_id', :'r_stranger', 'decision', 'rejected', 'verification_note', 'Not listed guardian'
)) as _rej1 \gset

-- Verify guardian sees both siblings and is denied unrelated athlete
select set_config('request.jwt.claim.sub', :'p2_guard', true);
do $$
declare
  v_old jsonb;
  v_yng jsonb;
  v_org uuid := current_setting('test.p2_org')::uuid;
begin
  v_old := public.athlete_access_command(jsonb_build_object('operation', 'get_my_athlete_view', 'organization_id', v_org, 'athlete_id', current_setting('test.a_old')::uuid));
  v_yng := public.athlete_access_command(jsonb_build_object('operation', 'get_my_athlete_view', 'organization_id', v_org, 'athlete_id', current_setting('test.a_yng')::uuid));
  assert v_old->>'binding_role' = 'guardian';
  assert v_yng->>'binding_role' = 'guardian';

  begin
    perform public.athlete_access_command(jsonb_build_object('operation', 'get_my_athlete_view', 'organization_id', v_org, 'athlete_id', current_setting('test.a_oth')::uuid));
    raise exception 'guardian should not view unrelated athlete';
  exception when sqlstate 'PT403' then null; end;
end $$;

-- Verify rejected stranger has ZERO access
select set_config('request.jwt.claim.sub', :'p2_stranger', true);
do $$ begin
  begin
    perform public.athlete_access_command(jsonb_build_object(
      'operation', 'get_my_athlete_view', 'organization_id', current_setting('test.p2_org')::uuid, 'athlete_id', current_setting('test.a_old')::uuid
    ));
    raise exception 'rejected requester should have zero access';
  exception when sqlstate 'PT403' then null; end;
end $$;

-- 2. Turning 18 grants NO automatic access; adult athlete must request & be verified (P79)
select set_config('request.jwt.claim.sub', :'p2_adult', true);
do $$ begin
  begin
    perform public.athlete_access_command(jsonb_build_object(
      'operation', 'get_my_athlete_view', 'organization_id', current_setting('test.p2_org')::uuid, 'athlete_id', current_setting('test.a_old')::uuid
    ));
    raise exception 'birthday should not grant automatic adult access';
  exception when sqlstate 'PT403' then null; end;
end $$;

select public.athlete_access_command(jsonb_build_object(
  'operation', 'request_binding', 'organization_id', :'p2_org', 'athlete_id', :'a_old', 'binding_role', 'adult_athlete'
))->>'request_id' as r_adult \gset

-- Younger sibling (age 15) requests adult_athlete -> admin approval rejected (PT422)
select set_config('request.jwt.claim.sub', :'p2_minor', true);
select public.athlete_access_command(jsonb_build_object(
  'operation', 'request_binding', 'organization_id', :'p2_org', 'athlete_id', :'a_yng', 'binding_role', 'adult_athlete'
))->>'request_id' as r_minor_adult \gset
select set_config('test.r_adult', :'r_adult', true);
select set_config('test.r_minor_adult', :'r_minor_adult', true);

-- 3. Admin approves verified adult transition for older sibling -> revokes obsolete guardian grant!
select set_config('request.jwt.claim.sub', :'p2_adm', true);
do $$
declare
  tr jsonb;
begin
  -- Minor cannot be approved as adult_athlete
  begin
    perform public.athlete_access_command(jsonb_build_object(
      'operation', 'decide_request', 'request_id', current_setting('test.r_minor_adult')::uuid,
      'decision', 'approved', 'verification_note', 'Check', 'as_of_date', '2026-06-10'
    ));
    raise exception 'minor should not be approved as adult_athlete';
  exception when sqlstate 'PT422' then null; end;

  tr := public.athlete_access_command(jsonb_build_object(
    'operation', 'decide_request', 'request_id', current_setting('test.r_adult')::uuid,
    'decision', 'approved', 'verification_note', 'Verified 18+ government ID', 'as_of_date', '2026-06-10'
  ));
  assert tr->>'binding_role' = 'adult_athlete';
  assert (tr->>'revoked_guardian_bindings')::int = 1;
end $$;

-- Adult athlete can now view own record (and NOT younger sibling)
select set_config('request.jwt.claim.sub', :'p2_adult', true);
do $$
declare
  v_self jsonb;
  v_org uuid := current_setting('test.p2_org')::uuid;
begin
  v_self := public.athlete_access_command(jsonb_build_object('operation', 'get_my_athlete_view', 'organization_id', v_org, 'athlete_id', current_setting('test.a_old')::uuid));
  assert v_self->>'binding_role' = 'adult_athlete';

  begin
    perform public.athlete_access_command(jsonb_build_object('operation', 'get_my_athlete_view', 'organization_id', v_org, 'athlete_id', current_setting('test.a_yng')::uuid));
    raise exception 'adult athlete should not view younger sibling';
  exception when sqlstate 'PT403' then null; end;
end $$;

-- Guardian is now immediately DENIED on older sibling, while STILL accessing younger sibling!
select set_config('request.jwt.claim.sub', :'p2_guard', true);
do $$
declare
  v_yng jsonb;
  v_org uuid := current_setting('test.p2_org')::uuid;
begin
  begin
    perform public.athlete_access_command(jsonb_build_object('operation', 'get_my_athlete_view', 'organization_id', v_org, 'athlete_id', current_setting('test.a_old')::uuid));
    raise exception 'obsolete guardian binding should be revoked';
  exception when sqlstate 'PT403' then null; end;

  v_yng := public.athlete_access_command(jsonb_build_object('operation', 'get_my_athlete_view', 'organization_id', v_org, 'athlete_id', current_setting('test.a_yng')::uuid));
  assert v_yng->>'binding_role' = 'guardian';
end $$;

reset role;
rollback to savepoint stage10_1;
release savepoint stage10_1;
