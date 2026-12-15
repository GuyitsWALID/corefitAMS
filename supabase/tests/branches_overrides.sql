savepoint branches_overrides;

-- Setup synthetic org with two branches (Bole, Yeka), two sites, one team, org admin, and two performance coaches
insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'admin-s33@example.invalid', now()) returning id as adm33 \gset
insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'coach1-s33@example.invalid', now()) returning id as c1 \gset
insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'coach2-s33@example.invalid', now()) returning id as c2 \gset
insert into auth.sessions(id, user_id)
  values (:'adm33', :'adm33'), (:'c1', :'c1'), (:'c2', :'c2');

insert into ams_private.organizations(name) values ('Bole-Yeka Club') returning id as org33 \gset
insert into ams_private.branches(organization_id, name) values (:'org33', 'Bole') returning id as bole33 \gset
insert into ams_private.branches(organization_id, name) values (:'org33', 'Yeka') returning id as yeka33 \gset
insert into ams_private.sites(organization_id, branch_id, name) values (:'org33', :'bole33', 'Bole Pitch') returning id as bole_site \gset
insert into ams_private.sites(organization_id, branch_id, name) values (:'org33', :'yeka33', 'Yeka Pitch') returning id as yeka_site \gset
update ams_private.organizations set default_branch_id = :'bole33', default_site_id = :'bole_site' where id = :'org33';
insert into ams_private.teams(organization_id, name) values (:'org33', 'U16 Select') returning id as u16 \gset

insert into ams_private.staff_assignments(user_id, organization_id, role, actions)
  values (:'adm33', :'org33', 'organization_administrator', '{entry,finalize,register_athletes,manage_invitations}');
-- Two performance coaches with identical template defaults at Bole
insert into ams_private.staff_assignments(user_id, organization_id, branch_id, role, actions)
  values (:'c1', :'org33', :'bole33', 'performance_coach', '{entry}') returning id as c1_asgn \gset
insert into ams_private.staff_assignments(user_id, organization_id, branch_id, role, actions)
  values (:'c2', :'org33', :'bole33', 'performance_coach', '{entry}') returning id as c2_asgn \gset

select set_config('test.org33', :'org33', true);
select set_config('test.bole33', :'bole33', true);
select set_config('test.yeka33', :'yeka33', true);
select set_config('test.bole_site', :'bole_site', true);
select set_config('test.yeka_site', :'yeka_site', true);
select set_config('test.u16', :'u16', true);
select set_config('test.c1_asgn', :'c1_asgn', true);

-- 1. Team can test at two sites across branches (P11) while mismatched branch/site is rejected
set local role authenticated;
select set_config('request.jwt.claim.sub', :'adm33', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
select pg_temp.check_access((public.staff_permission_command(jsonb_build_object(
  'operation', 'link_team_site', 'organization_id', :'org33',
  'team_id', :'u16', 'branch_id', :'bole33', 'site_id', :'bole_site'
))->>'site_id') = :'bole_site');
select pg_temp.check_access((public.staff_permission_command(jsonb_build_object(
  'operation', 'link_team_site', 'organization_id', :'org33',
  'team_id', :'u16', 'branch_id', :'yeka33', 'site_id', :'yeka_site'
))->>'site_id') = :'yeka_site');
-- Mismatched branch/site rejected
do $$ begin
  perform public.staff_permission_command(jsonb_build_object(
    'operation', 'link_team_site',
    'organization_id', current_setting('test.org33', true),
    'team_id', current_setting('test.u16', true),
    'branch_id', current_setting('test.bole33', true),
    'site_id', current_setting('test.yeka_site', true)
  ));
  raise exception 'mismatched branch/site accepted';
exception when sqlstate 'PT403' then null; end $$;

-- 2. Bounded permission overrides (P23): grant register_athletes to Coach 1 at Bole only
select pg_temp.check_access((public.staff_permission_command(jsonb_build_object(
  'operation', 'set_actions', 'assignment_id', :'c1_asgn',
  'actions', jsonb_build_array('entry', 'register_athletes'),
  'reason', 'Bole intake duty'
))->'actions') @> '["register_athletes"]'::jsonb);

-- Reject platform escalation or out-of-template actions on performance_coach
do $$ begin
  perform public.staff_permission_command(jsonb_build_object(
    'operation', 'set_actions', 'assignment_id', current_setting('test.c1_asgn', true),
    'actions', jsonb_build_array('entry', 'manage_platform')
  ));
  raise exception 'platform action escalation accepted';
exception when sqlstate 'PT403' then null; end $$;
do $$ begin
  perform public.staff_permission_command(jsonb_build_object(
    'operation', 'set_actions', 'assignment_id', current_setting('test.c1_asgn', true),
    'actions', jsonb_build_array('entry', 'manage_invitations')
  ));
  raise exception 'out-of-template manage_invitations accepted';
exception when sqlstate 'PT403' then null; end $$;

-- Coach 1 can enrol at Bole, CANNOT enrol at Yeka; Coach 2 CANNOT enrol at Bole
select set_config('request.jwt.claim.sub', :'c1', true);
select public.enrolment_branch_command(jsonb_build_object(
  'operation', 'enrol', 'organization_id', :'org33', 'athlete_ref', gen_random_uuid()
)) as enr1 \gset
select pg_temp.check_access((:'enr1'::jsonb->>'primary_branch_id') = :'bole33');
do $$ begin
  perform public.enrolment_branch_command(jsonb_build_object(
    'operation', 'enrol', 'organization_id', current_setting('test.org33', true),
    'athlete_ref', gen_random_uuid(), 'branch_id', current_setting('test.yeka33', true)
  ));
  raise exception 'Coach 1 enrolled at Yeka without scope';
exception when sqlstate 'PT403' then null; end $$;

select set_config('request.jwt.claim.sub', :'c2', true);
do $$ begin
  perform public.enrolment_branch_command(jsonb_build_object(
    'operation', 'enrol', 'organization_id', current_setting('test.org33', true),
    'athlete_ref', gen_random_uuid(), 'branch_id', current_setting('test.bole33', true)
  ));
  raise exception 'Coach 2 enrolled at Bole without grant';
exception when sqlstate 'PT403' then null; end $$;

-- Reset Coach 1 override -> takes effect immediately on next request (P23)
select set_config('request.jwt.claim.sub', :'adm33', true);
select pg_temp.check_access((public.staff_permission_command(jsonb_build_object(
  'operation', 'reset_to_default', 'assignment_id', :'c1_asgn'
))->'actions') = '["entry"]'::jsonb);

select set_config('request.jwt.claim.sub', :'c1', true);
do $$ begin
  perform public.enrolment_branch_command(jsonb_build_object(
    'operation', 'enrol', 'organization_id', current_setting('test.org33', true),
    'athlete_ref', gen_random_uuid(), 'branch_id', current_setting('test.bole33', true)
  ));
  raise exception 'Coach 1 still enrolled after reset';
exception when sqlstate 'PT403' then null; end $$;

-- 3. Internal branch movement without transfer + one primary branch + history preserved (P14, P45)
select set_config('request.jwt.claim.sub', :'adm33', true);
select public.enrolment_branch_command(jsonb_build_object(
  'operation', 'add_additional_branch',
  'enrolment_id', (:'enr1'::jsonb->>'enrolment_id'),
  'branch_id', :'yeka33'
)) as add_res \gset
select public.enrolment_branch_command(jsonb_build_object(
  'operation', 'switch_primary_branch',
  'enrolment_id', (:'enr1'::jsonb->>'enrolment_id'),
  'branch_id', :'yeka33'
)) as sw_res \gset
select pg_temp.check_access((:'sw_res'::jsonb->>'primary_branch_id') = :'yeka33');
reset role;

-- Verify audit trail, exactly 1 active primary branch, history preserved, and independent approval guard
select pg_temp.check_access((select count(*) from ams_private.assignment_override_audit where assignment_id = :'c1_asgn') = 2);
select pg_temp.check_access((select count(*) from ams_private.enrolment_branches where enrolment_id = (:'enr1'::jsonb->>'enrolment_id')::uuid and is_primary and ends_at is null) = 1);
select pg_temp.check_access((select count(*) from ams_private.enrolment_branches where enrolment_id = (:'enr1'::jsonb->>'enrolment_id')::uuid and branch_id = :'bole33' and ends_at is not null) = 1);
select pg_temp.check_access(not ams_private.independent_approver(:'c1', :'c1'));
select pg_temp.check_access(ams_private.independent_approver(:'c1', :'c2'));

-- Verify unique index rejects two concurrent primary branches
do $$ begin
  insert into ams_private.enrolment_branches(organization_id, enrolment_id, branch_id, is_primary)
    values (
      current_setting('test.org33', true)::uuid,
      (select id from ams_private.enrolments where organization_id = current_setting('test.org33', true)::uuid limit 1),
      current_setting('test.bole33', true)::uuid,
      true
    );
  raise exception 'two concurrent primary branches accepted';
exception when unique_violation then null; end $$;

rollback to branches_overrides;
