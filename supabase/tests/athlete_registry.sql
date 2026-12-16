savepoint athlete_registry;

-- Setup two organizations (Org A with Bole/Yeka + U16 team, Org B), admins and scoped coaches
insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'admin-a41@example.invalid', now()) returning id as adm_a41 \gset
insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'coach-bole41@example.invalid', now()) returning id as c_bole41 \gset
insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'coach-yeka41@example.invalid', now()) returning id as c_yeka41 \gset
insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'admin-b41@example.invalid', now()) returning id as adm_b41 \gset
insert into auth.sessions(id, user_id)
  values (:'adm_a41', :'adm_a41'), (:'c_bole41', :'c_bole41'), (:'c_yeka41', :'c_yeka41'), (:'adm_b41', :'adm_b41');

insert into ams_private.organizations(name) values ('Academy A41') returning id as org_a41 \gset
insert into ams_private.organizations(name) values ('Academy B41') returning id as org_b41 \gset
insert into ams_private.branches(organization_id, name) values (:'org_a41', 'Bole') returning id as bole41 \gset
insert into ams_private.branches(organization_id, name) values (:'org_a41', 'Yeka') returning id as yeka41 \gset
insert into ams_private.branches(organization_id, name) values (:'org_b41', 'Main') returning id as main_b41 \gset
update ams_private.organizations set default_branch_id = :'bole41' where id = :'org_a41';
update ams_private.organizations set default_branch_id = :'main_b41' where id = :'org_b41';
insert into ams_private.teams(organization_id, name) values (:'org_a41', 'U16') returning id as u16_41 \gset

insert into ams_private.staff_assignments(user_id, organization_id, role, actions)
  values (:'adm_a41', :'org_a41', 'organization_administrator', '{entry,finalize,register_athletes,manage_invitations}'),
         (:'adm_b41', :'org_b41', 'organization_administrator', '{entry,finalize,register_athletes,manage_invitations}');
insert into ams_private.staff_assignments(user_id, organization_id, branch_id, team_id, role, actions)
  values (:'c_bole41', :'org_a41', :'bole41', :'u16_41', 'performance_coach', '{entry,register_athletes}'),
         (:'c_yeka41', :'org_a41', :'yeka41', null, 'performance_coach', '{entry}');

select set_config('test.org_a41', :'org_a41', true);
select set_config('test.org_b41', :'org_b41', true);
select set_config('test.bole41', :'bole41', true);
select set_config('test.u16_41', :'u16_41', true);

-- Privilege check
select pg_temp.check_access(not has_function_privilege('anon', 'public.athlete_registry_command(jsonb)', 'execute'));
select pg_temp.check_access(not has_table_privilege('authenticated', 'ams_private.athletes', 'select'));

set local role authenticated;
select set_config('test.claims', '{"aal":"aal1"}', true);
select set_config('request.jwt.claim.sub', :'c_bole41', true);

-- 1. Missing grandfather_name or missing photo without exception is blocked (P15)
do $$ begin
  perform public.athlete_registry_command(jsonb_build_object(
    'operation', 'register', 'organization_id', current_setting('test.org_a41', true),
    'given_name', 'Abebe', 'father_name', 'Kebede', 'grandfather_name', '',
    'date_of_birth', '2011-05-12', 'photo_ref', 'photos/a1.jpg'
  ));
  raise exception 'missing third name accepted';
exception when sqlstate 'PT422' then null; end $$;

do $$ begin
  perform public.athlete_registry_command(jsonb_build_object(
    'operation', 'register', 'organization_id', current_setting('test.org_a41', true),
    'team_id', current_setting('test.u16_41', true),
    'given_name', 'Abebe', 'father_name', 'Kebede', 'grandfather_name', 'Tadesse',
    'date_of_birth', '2011-05-12'
  ));
  raise exception 'missing photo without exception accepted';
exception when sqlstate 'PT422' then null; end $$;

-- Coach cannot self-approve a photo exception (requires org admin, P15)
do $$ begin
  perform public.athlete_registry_command(jsonb_build_object(
    'operation', 'register', 'organization_id', current_setting('test.org_a41', true),
    'given_name', 'Abebe', 'father_name', 'Kebede', 'grandfather_name', 'Tadesse',
    'date_of_birth', '2011-05-12', 'photo_exception', true, 'photo_exception_reason', 'guardian declined'
  ));
  raise exception 'coach approved photo exception';
exception when sqlstate 'PT403' then null; end $$;

-- 2. Coach registers athlete with photo at Bole U16
select public.athlete_registry_command(jsonb_build_object(
  'operation', 'register', 'organization_id', :'org_a41',
  'branch_id', :'bole41', 'team_id', :'u16_41',
  'given_name', 'Abebe', 'father_name', 'Kebede', 'grandfather_name', 'Tadesse',
  'date_of_birth', '2011-05-12', 'photo_ref', 'photos/abebe.jpg'
)) as reg1 \gset
select pg_temp.check_access((:'reg1'::jsonb->>'ams_number') like 'AMS-%');

-- Org admin registers second athlete with declined photo + approved exception (P15)
select set_config('request.jwt.claim.sub', :'adm_a41', true);
select public.athlete_registry_command(jsonb_build_object(
  'operation', 'register', 'organization_id', :'org_a41',
  'branch_id', :'bole41',
  'given_name', 'Dawit', 'father_name', 'Mulugeta', 'grandfather_name', 'Alemu',
  'date_of_birth', '2010-08-20', 'photo_exception', true, 'photo_exception_reason', 'Guardian declined; verified in person'
)) as reg2 \gset
select pg_temp.check_access((:'reg2'::jsonb->>'identity_status') = 'verified');

-- 3. Scoped roster browsing & QR/AMS resolution (P01, P17)
-- Bole U16 coach sees only Abebe (in U16), NOT Dawit (not in U16)
select set_config('request.jwt.claim.sub', :'c_bole41', true);
select pg_temp.check_access(jsonb_array_length(public.athlete_registry_command(jsonb_build_object(
  'operation', 'list_roster', 'organization_id', :'org_a41'
))->'athletes') = 1);
-- Authorized QR resolution returns full permitted record
select public.athlete_registry_command(jsonb_build_object(
  'operation', 'resolve_reference', 'organization_id', :'org_a41',
  'qr_token', (:'reg1'::jsonb->>'qr_token')
)) as qr_ok \gset
select pg_temp.check_access((:'qr_ok'::jsonb->>'status') = 'authorized' and (:'qr_ok'::jsonb->>'given_name') = 'Abebe');
-- Wrong code resolves cleanly as not_found
select pg_temp.check_access((public.athlete_registry_command(jsonb_build_object(
  'operation', 'resolve_reference', 'organization_id', :'org_a41', 'ams_number', 'AMS-DOESNOTEXIST'
))->>'status') = 'not_found');

-- Yeka coach (different branch in same org) sees 0 athletes and gets opaque match_requires_review on AMS lookup
select set_config('request.jwt.claim.sub', :'c_yeka41', true);
select pg_temp.check_access(jsonb_array_length(public.athlete_registry_command(jsonb_build_object(
  'operation', 'list_roster', 'organization_id', :'org_a41'
))->'athletes') = 0);
select public.athlete_registry_command(jsonb_build_object(
  'operation', 'resolve_reference', 'organization_id', :'org_a41',
  'ams_number', (:'reg1'::jsonb->>'ams_number')
)) as yeka_lookup \gset
select pg_temp.check_access(:'yeka_lookup'::jsonb = '{"status":"match_requires_review"}'::jsonb);

-- Org B admin resolving Org A's AMS number or QR gets ZERO candidate names, photos, DOB or affiliations (P17)
select set_config('request.jwt.claim.sub', :'adm_b41', true);
select public.athlete_registry_command(jsonb_build_object(
  'operation', 'resolve_reference', 'organization_id', :'org_b41',
  'ams_number', (:'reg1'::jsonb->>'ams_number')
)) as cross_ams \gset
select public.athlete_registry_command(jsonb_build_object(
  'operation', 'resolve_reference', 'organization_id', :'org_b41',
  'qr_token', (:'reg1'::jsonb->>'qr_token')
)) as cross_qr \gset
select pg_temp.check_access(:'cross_ams'::jsonb = '{"status":"match_requires_review"}'::jsonb);
select pg_temp.check_access(:'cross_qr'::jsonb = '{"status":"match_requires_review"}'::jsonb);
reset role;

rollback to athlete_registry;
