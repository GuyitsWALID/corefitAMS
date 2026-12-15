savepoint setup_progress;

-- Create sysadmin + two org admins (one gym, one academy) + one performance coach
insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'sys-s32@example.invalid', now()) returning id as sys32 \gset
insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'gym-admin@example.invalid', now()) returning id as gym_admin \gset
insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'acad-admin@example.invalid', now()) returning id as acad_admin \gset
insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'coach-s32@example.invalid', now()) returning id as coach32 \gset
insert into auth.sessions(id, user_id)
  values (:'sys32', :'sys32'), (:'gym_admin', :'gym_admin'), (:'acad_admin', :'acad_admin'), (:'coach32', :'coach32');
insert into auth.mfa_factors(user_id, status, factor_type) values (:'sys32', 'verified', 'totp');
insert into ams_private.platform_assignments(user_id, role) values (:'sys32', 'system_administrator');

-- Provision Gym and Academy via 3.1 command
set local role authenticated;
select set_config('request.jwt.claim.sub', :'sys32', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
select public.organization_provisioning_command(jsonb_build_object(
  'operation', 'create_direct', 'request_id', gen_random_uuid(),
  'name', 'CoreFit Gym', 'org_type', 'gym', 'location', 'Bole',
  'contact_email', 'gym@example.invalid', 'primary_admin_name', 'Gym Admin', 'primary_admin_email', 'gym-admin@example.invalid'
)) as prov_gym \gset
select public.organization_provisioning_command(jsonb_build_object(
  'operation', 'create_direct', 'request_id', gen_random_uuid(),
  'name', 'CoreFit Academy', 'org_type', 'academy', 'location', 'Yeka',
  'contact_email', 'acad@example.invalid', 'primary_admin_name', 'Acad Admin', 'primary_admin_email', 'acad-admin@example.invalid'
)) as prov_acad \gset
reset role;

select secret as gym_sec from ams_private.delivery_material where invitation_id = (:'prov_gym'::jsonb->>'invitation_id')::uuid \gset
select secret as acad_sec from ams_private.delivery_material where invitation_id = (:'prov_acad'::jsonb->>'invitation_id')::uuid \gset
select set_config('test.gym_org', (:'prov_gym'::jsonb->>'organization_id'), true);
select set_config('test.acad_org', (:'prov_acad'::jsonb->>'organization_id'), true);

-- Accept both admin invitations
set local role authenticated;
select set_config('test.claims', '{"aal":"aal1"}', true);
select set_config('request.jwt.claim.sub', :'gym_admin', true);
select pg_temp.check_access((public.staff_invitation_command(jsonb_build_object(
  'operation', 'accept', 'request_id', gen_random_uuid(), 'secret', :'gym_sec'
))->>'accepted')::boolean);

-- 1. Initial checklist derived from DB: 1 default branch, 1 default site, not yet confirmed, no sport enabled
select public.organization_setup_command(jsonb_build_object(
  'operation', 'get_setup', 'organization_id', current_setting('test.gym_org', true)
)) as snap1 \gset
select pg_temp.check_access((:'snap1'::jsonb->'checklist'->>'branches_count')::int = 1);
select pg_temp.check_access((:'snap1'::jsonb->'checklist'->>'sites_count')::int = 1);
select pg_temp.check_access((:'snap1'::jsonb->'checklist'->>'location_confirmed')::boolean = false);
select pg_temp.check_access((:'snap1'::jsonb->'checklist'->>'sport_configured')::boolean = false);

-- 2. Confirm default location twice (simulating resume on another device): renames in place, zero duplicates (P58)
select public.organization_setup_command(jsonb_build_object(
  'operation', 'confirm_default_location',
  'organization_id', current_setting('test.gym_org', true),
  'branch_name', 'Bole HQ', 'site_name', 'Bole Pitch 1'
)) as snap2 \gset
select public.organization_setup_command(jsonb_build_object(
  'operation', 'confirm_default_location',
  'organization_id', current_setting('test.gym_org', true),
  'branch_name', 'Bole Main', 'site_name', 'Bole Turf'
)) as snap3 \gset
select pg_temp.check_access((:'snap3'::jsonb->>'default_branch_id') = (:'snap1'::jsonb->>'default_branch_id'));
select pg_temp.check_access((:'snap3'::jsonb->>'default_site_id') = (:'snap1'::jsonb->>'default_site_id'));
select pg_temp.check_access((:'snap3'::jsonb->>'default_branch_name') = 'Bole Main');
select pg_temp.check_access((:'snap3'::jsonb->'checklist'->>'branches_count')::int = 1);
select pg_temp.check_access((:'snap3'::jsonb->'checklist'->>'sites_count')::int = 1);
select pg_temp.check_access((:'snap3'::jsonb->'checklist'->>'location_confirmed')::boolean = true);

-- 3. Sport availability (P59): Gym can enable Football; direct API attempts for non-football sports are rejected
select public.organization_setup_command(jsonb_build_object(
  'operation', 'set_sports',
  'organization_id', current_setting('test.gym_org', true),
  'sports', jsonb_build_array('football')
)) as snap_fb \gset
select pg_temp.check_access((:'snap_fb'::jsonb->'checklist'->>'sport_configured')::boolean = true);
select pg_temp.check_access((:'snap_fb'::jsonb->'checklist'->>'essential_complete')::boolean = true);

do $$ begin
  perform public.organization_setup_command(jsonb_build_object(
    'operation', 'set_sports',
    'organization_id', current_setting('test.gym_org', true),
    'sports', jsonb_build_array('basketball')
  ));
  raise exception 'unavailable sport basketball accepted';
exception when sqlstate 'PT422' then null; end $$;

do $$ begin
  perform public.organization_setup_command(jsonb_build_object(
    'operation', 'set_sports',
    'organization_id', current_setting('test.gym_org', true),
    'sports', jsonb_build_array('football', 'swimming')
  ));
  raise exception 'unavailable sport swimming accepted';
exception when sqlstate 'PT422' then null; end $$;

-- 4. Optional preferences saved independently without duplicating branch/site or requiring teams (P11, P58)
select public.organization_setup_command(jsonb_build_object(
  'operation', 'update_preferences',
  'organization_id', current_setting('test.gym_org', true),
  'individual_coaching', true, 'team_coaching', false
)) as snap_pref \gset
select pg_temp.check_access((:'snap_pref'::jsonb->'preferences'->>'individual_coaching')::boolean = true);
select pg_temp.check_access((:'snap_pref'::jsonb->'preferences'->>'team_coaching')::boolean = false);
select pg_temp.check_access((:'snap_pref'::jsonb->'checklist'->>'teams_count')::int = 0);
select pg_temp.check_access((:'snap_pref'::jsonb->'checklist'->>'branches_count')::int = 1);

-- 5. Cross-org denial: Gym admin cannot read or mutate Academy setup
do $$ begin
  perform public.organization_setup_command(jsonb_build_object(
    'operation', 'get_setup', 'organization_id', current_setting('test.acad_org', true)
  ));
  raise exception 'cross-org setup read allowed';
exception when sqlstate 'PT403' then null; end $$;

-- 6. Academy admin accepts and also enables Football (P59: available to both gyms and academies)
select set_config('request.jwt.claim.sub', :'acad_admin', true);
select pg_temp.check_access((public.staff_invitation_command(jsonb_build_object(
  'operation', 'accept', 'request_id', gen_random_uuid(), 'secret', :'acad_sec'
))->>'accepted')::boolean);
select public.organization_setup_command(jsonb_build_object(
  'operation', 'set_sports',
  'organization_id', current_setting('test.acad_org', true),
  'sports', jsonb_build_array('football')
)) as acad_fb \gset
select pg_temp.check_access((:'acad_fb'::jsonb->'checklist'->>'sport_configured')::boolean = true);
reset role;

-- 7. Non-admin coach cannot mutate setup
insert into ams_private.staff_assignments(user_id, organization_id, role, actions)
  values (:'coach32', current_setting('test.gym_org', true)::uuid, 'performance_coach', '{entry}');
set local role authenticated;
select set_config('request.jwt.claim.sub', :'coach32', true);
do $$ begin
  perform public.organization_setup_command(jsonb_build_object(
    'operation', 'get_setup', 'organization_id', current_setting('test.gym_org', true)
  ));
  raise exception 'coach accessed admin setup';
exception when sqlstate 'PT403' then null; end $$;
reset role;

rollback to setup_progress;
