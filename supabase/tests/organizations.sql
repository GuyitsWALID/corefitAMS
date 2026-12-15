savepoint org_provisioning;

-- Setup synthetic accounts: system admin + two first-admin recipients + applicant
insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'sysadmin-p09@example.invalid', now()) returning id as sysadmin \gset
insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'admin-a@example.invalid', now()) returning id as admin_a \gset
insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'admin-b@example.invalid', now()) returning id as admin_b \gset
insert into auth.sessions(id, user_id) values (:'sysadmin', :'sysadmin'), (:'admin_a', :'admin_a'), (:'admin_b', :'admin_b');
insert into auth.mfa_factors(user_id, status, factor_type) values (:'sysadmin', 'verified', 'totp');
insert into ams_private.platform_assignments(user_id, role) values (:'sysadmin', 'system_administrator');

-- Privilege checks
select pg_temp.check_access(has_function_privilege('anon', 'public.submit_organization_application(jsonb)', 'execute'));
select pg_temp.check_access(not has_function_privilege('anon', 'public.organization_provisioning_command(jsonb)', 'execute'));
select pg_temp.check_access(not has_table_privilege('authenticated', 'ams_private.organization_applications', 'select'));

-- 1. Public application submission (idempotent, grants zero workspace access)
select gen_random_uuid() as app_req \gset
set local role anon;
select public.submit_organization_application(jsonb_build_object(
  'request_id', :'app_req',
  'name', 'Addis Youth Football',
  'org_type', 'academy',
  'location', 'Addis Ababa',
  'contact_email', 'info-b@example.invalid',
  'primary_admin_name', 'Admin B',
  'primary_admin_email', 'admin-b@example.invalid'
)) as app_res \gset
select pg_temp.check_access((:'app_res'::jsonb->>'decision') = 'pending');
-- Replay same request_id returns exact same application_id
select pg_temp.check_access((public.submit_organization_application(jsonb_build_object(
  'request_id', :'app_req',
  'name', 'Addis Youth Football',
  'org_type', 'academy',
  'location', 'Addis Ababa',
  'contact_email', 'info-b@example.invalid',
  'primary_admin_name', 'Admin B',
  'primary_admin_email', 'admin-b@example.invalid'
))->>'application_id') = (:'app_res'::jsonb->>'application_id'));
-- Conflicting payload on same request_id is rejected
select set_config('test.app_req', :'app_req', true);
do $$ begin
  perform public.submit_organization_application(jsonb_build_object(
    'request_id', current_setting('test.app_req', true),
    'name', 'Different Name', 'org_type', 'gym', 'location', 'Bole',
    'contact_email', 'x@example.invalid', 'primary_admin_name', 'X', 'primary_admin_email', 'x@example.invalid'
  ));
  raise exception 'expected conflict';
exception when sqlstate 'PT409' then null; end $$;
reset role;

-- Pending application grants zero access to admin_b
set local role authenticated;
select set_config('request.jwt.claim.sub', :'admin_b', true);
select pg_temp.check_access(public.get_workspace_context() = '{"assignments":[]}'::jsonb);
-- Non-sysadmin cannot provision
do $$ begin
  perform public.organization_provisioning_command('{"operation":"list_applications"}'::jsonb);
  raise exception 'non-sysadmin allowed';
exception when sqlstate 'PT403' then null; end $$;

-- AAL1 sysadmin blocked by MFA
select set_config('request.jwt.claim.sub', :'sysadmin', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$ begin
  perform public.organization_provisioning_command('{"operation":"list_applications"}'::jsonb);
  raise exception 'AAL1 sysadmin allowed';
exception when sqlstate 'PT403' then null; end $$;

-- Elevate sysadmin to AAL2 with TOTP
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);

-- 2. Direct creation for Org A (atomic + idempotent replay)
select gen_random_uuid() as direct_req \gset
select public.organization_provisioning_command(jsonb_build_object(
  'operation', 'create_direct',
  'request_id', :'direct_req',
  'name', 'CoreFit Bole Academy',
  'org_type', 'gym',
  'location', 'Bole, Addis Ababa',
  'contact_email', 'info-a@example.invalid',
  'primary_admin_name', 'Admin A',
  'primary_admin_email', 'admin-a@example.invalid'
)) as prov_a \gset
select pg_temp.check_access((:'prov_a'::jsonb->>'decision') = 'approved');
-- Replay create_direct with identical request_id creates no duplicates
select pg_temp.check_access(public.organization_provisioning_command(jsonb_build_object(
  'operation', 'create_direct',
  'request_id', :'direct_req',
  'name', 'CoreFit Bole Academy',
  'org_type', 'gym',
  'location', 'Bole, Addis Ababa',
  'contact_email', 'info-a@example.invalid',
  'primary_admin_name', 'Admin A',
  'primary_admin_email', 'admin-a@example.invalid'
)) = :'prov_a'::jsonb);

-- 3. Approve Org B application (atomic + idempotent replay)
select public.organization_provisioning_command(jsonb_build_object(
  'operation', 'approve_application',
  'request_id', gen_random_uuid(),
  'application_id', (:'app_res'::jsonb->>'application_id')
)) as prov_b \gset
select pg_temp.check_access((:'prov_b'::jsonb->>'decision') = 'approved');
select pg_temp.check_access((:'prov_b'::jsonb->>'organization_id') <> (:'prov_a'::jsonb->>'organization_id'));
-- Replaying approval (even with a new request_id) returns the exact same org/branch/site/invitation
select pg_temp.check_access(public.organization_provisioning_command(jsonb_build_object(
  'operation', 'approve_application',
  'request_id', gen_random_uuid(),
  'application_id', (:'app_res'::jsonb->>'application_id')
)) = :'prov_b'::jsonb);
reset role;

-- Verify exactly 1 default branch, 1 default site, 1 pending invitation, and 2 queued jobs per org
select pg_temp.check_access((select count(*) from ams_private.branches where organization_id = (:'prov_a'::jsonb->>'organization_id')::uuid) = 1);
select pg_temp.check_access((select count(*) from ams_private.sites where organization_id = (:'prov_a'::jsonb->>'organization_id')::uuid) = 1);
select pg_temp.check_access((select count(*) from ams_private.invitation_jobs where invitation_id = (:'prov_a'::jsonb->>'invitation_id')::uuid) = 2);
select pg_temp.check_access((select count(*) from ams_private.branches where organization_id = (:'prov_b'::jsonb->>'organization_id')::uuid) = 1);
select pg_temp.check_access((select count(*) from ams_private.sites where organization_id = (:'prov_b'::jsonb->>'organization_id')::uuid) = 1);
select pg_temp.check_access((select count(*) from ams_private.invitation_jobs where invitation_id = (:'prov_b'::jsonb->>'invitation_id')::uuid) = 2);

-- Unaccepted invitation grants zero access to admin_a
set local role authenticated;
select set_config('request.jwt.claim.sub', :'admin_a', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
select pg_temp.check_access(public.get_workspace_context() = '{"assignments":[]}'::jsonb);
reset role;

-- Accept both first-admin invitations and verify strict cross-organization isolation (P09)
select secret as sec_a from ams_private.delivery_material where invitation_id = (:'prov_a'::jsonb->>'invitation_id')::uuid \gset
select secret as sec_b from ams_private.delivery_material where invitation_id = (:'prov_b'::jsonb->>'invitation_id')::uuid \gset

set local role authenticated;
select set_config('request.jwt.claim.sub', :'admin_a', true);
select pg_temp.check_access((public.staff_invitation_command(jsonb_build_object(
  'operation', 'accept', 'request_id', gen_random_uuid(), 'secret', :'sec_a'
))->>'accepted')::boolean);
select pg_temp.check_access(jsonb_array_length(public.get_workspace_context()->'assignments') = 1);
select pg_temp.check_access((public.get_workspace_context()->'assignments'->0->>'organization_id') = (:'prov_a'::jsonb->>'organization_id'));
-- Admin A cannot list Org B's invitations
select set_config('test.org_b', (:'prov_b'::jsonb->>'organization_id'), true);
do $$ begin
  perform public.staff_invitation_command(jsonb_build_object(
    'operation', 'list', 'request_id', gen_random_uuid(),
    'organization_id', current_setting('test.org_b', true)
  ));
  raise exception 'Admin A accessed Org B invitations';
exception when sqlstate 'PT403' then null; end $$;

select set_config('request.jwt.claim.sub', :'admin_b', true);
select pg_temp.check_access((public.staff_invitation_command(jsonb_build_object(
  'operation', 'accept', 'request_id', gen_random_uuid(), 'secret', :'sec_b'
))->>'accepted')::boolean);
select pg_temp.check_access(jsonb_array_length(public.get_workspace_context()->'assignments') = 1);
select pg_temp.check_access((public.get_workspace_context()->'assignments'->0->>'organization_id') = (:'prov_b'::jsonb->>'organization_id'));
reset role;

rollback to org_provisioning;
