-- Staff Role Management SQL verification (20261213006100_staff_role_management.sql):
-- Verifies enriched list_assignments (site_name, team_name, branches, sites, teams),
-- assign_role, update_assignment, last_org_admin lockout guard on update/revoke,
-- and strict read-only boundary for branch_manager.
savepoint staff_role_management;

-- Fixtures
insert into auth.users (id, email, email_confirmed_at) values
  (gen_random_uuid(), 'srm-adm@example.invalid', now()),
  (gen_random_uuid(), 'srm-bm@example.invalid', now()),
  (gen_random_uuid(), 'srm-coach@example.invalid', now()),
  (gen_random_uuid(), 'srm-outsider@example.invalid', now());

select id as srm_adm from auth.users where email = 'srm-adm@example.invalid' \gset
select id as srm_bm from auth.users where email = 'srm-bm@example.invalid' \gset
select id as srm_coach from auth.users where email = 'srm-coach@example.invalid' \gset
select id as srm_outsider from auth.users where email = 'srm-outsider@example.invalid' \gset

insert into auth.sessions (id, user_id) values
  (:'srm_adm', :'srm_adm'), (:'srm_bm', :'srm_bm'),
  (:'srm_coach', :'srm_coach'), (:'srm_outsider', :'srm_outsider');

insert into ams_private.organizations (name, org_type) values ('SRM Club', 'academy') returning id as srm_org \gset
insert into ams_private.branches (organization_id, name, district) values (:'srm_org', 'SRM Bole', 'Bole') returning id as srm_br1 \gset
insert into ams_private.branches (organization_id, name, district) values (:'srm_org', 'SRM Yeka', 'Yeka') returning id as srm_br2 \gset
update ams_private.organizations set default_branch_id = :'srm_br1' where id = :'srm_org';

insert into ams_private.sites (organization_id, branch_id, name) values (:'srm_org', :'srm_br1', 'Bole Pitch') returning id as srm_site1 \gset
insert into ams_private.sites (organization_id, branch_id, name) values (:'srm_org', :'srm_br2', 'Yeka Track') returning id as srm_site2 \gset
insert into ams_private.teams (organization_id, name) values (:'srm_org', 'U15 Boys') returning id as srm_team1 \gset
insert into ams_private.team_sites (organization_id, team_id, branch_id, site_id) values (:'srm_org', :'srm_team1', :'srm_br1', :'srm_site1');

insert into ams_private.staff_assignments (user_id, organization_id, role, actions)
  values (:'srm_adm', :'srm_org', 'organization_administrator', array['entry','finalize','register_athletes','manage_invitations'])
  returning id as srm_adm_asgn \gset
insert into ams_private.staff_assignments (user_id, organization_id, branch_id, role, actions)
  values (:'srm_bm', :'srm_org', :'srm_br1', 'branch_manager', array['entry','finalize','register_athletes','manage_invitations'])
  returning id as srm_bm_asgn \gset
insert into ams_private.staff_assignments (user_id, organization_id, branch_id, site_id, team_id, role, actions)
  values (:'srm_coach', :'srm_org', :'srm_br1', :'srm_site1', :'srm_team1', 'performance_coach', array['entry'])
  returning id as srm_coach_asgn \gset

select set_config('test.srm_org', :'srm_org', true);
select set_config('test.srm_br1', :'srm_br1', true);
select set_config('test.srm_br2', :'srm_br2', true);
select set_config('test.srm_site1', :'srm_site1', true);
select set_config('test.srm_site2', :'srm_site2', true);
select set_config('test.srm_team1', :'srm_team1', true);
select set_config('test.srm_coach', :'srm_coach', true);
select set_config('test.srm_outsider', :'srm_outsider', true);
select set_config('test.srm_adm_asgn', :'srm_adm_asgn', true);
select set_config('test.srm_coach_asgn', :'srm_coach_asgn', true);

-- 1. Org Admin: enriched list_assignments, assign_role, update_assignment, last_org_admin guard
set local role authenticated;
select set_config('request.jwt.claim.sub', :'srm_adm', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
declare
  v_org uuid := current_setting('test.srm_org')::uuid;
  v_br1 uuid := current_setting('test.srm_br1')::uuid;
  v_br2 uuid := current_setting('test.srm_br2')::uuid;
  v_site2 uuid := current_setting('test.srm_site2')::uuid;
  v_team1 uuid := current_setting('test.srm_team1')::uuid;
  v_coach uuid := current_setting('test.srm_coach')::uuid;
  v_outsider uuid := current_setting('test.srm_outsider')::uuid;
  v_adm_asgn uuid := current_setting('test.srm_adm_asgn')::uuid;
  v_coach_asgn uuid := current_setting('test.srm_coach_asgn')::uuid;
  v_res jsonb;
  v_coach_row jsonb;
  v_new jsonb;
  v_upd jsonb;
begin
  -- Enriched list_assignments includes site_name, team_name, branches, sites, teams
  v_res := public.staff_permission_command(jsonb_build_object(
    'operation', 'list_assignments', 'organization_id', v_org
  ));
  assert jsonb_array_length(v_res->'assignments') = 3;
  assert jsonb_array_length(v_res->'branches') = 2;
  assert jsonb_array_length(v_res->'sites') = 2;
  assert jsonb_array_length(v_res->'teams') = 1;
  assert (v_res->'teams'->0->>'branch_id')::uuid = v_br1;

  select a into v_coach_row
    from jsonb_array_elements(v_res->'assignments') a
   where (a->>'assignment_id')::uuid = v_coach_asgn;
  assert (v_coach_row->>'site_name') = 'Bole Pitch';
  assert (v_coach_row->>'team_name') = 'U15 Boys';

  -- assign_role rejects non-member outsider (PT403)
  begin
    perform public.staff_permission_command(jsonb_build_object(
      'operation', 'assign_role', 'organization_id', v_org,
      'user_id', v_outsider, 'role', 'head_coach', 'branch_id', v_br1
    ));
    raise exception 'outsider assigned role';
  exception when sqlstate 'PT403' then null; end;

  -- assign_role rejects branch_manager without branch_id (PT422)
  begin
    perform public.staff_permission_command(jsonb_build_object(
      'operation', 'assign_role', 'organization_id', v_org,
      'user_id', v_coach, 'role', 'branch_manager'
    ));
    raise exception 'branch_manager assigned without branch_id';
  exception when sqlstate 'PT422' then null; end;

  -- assign_role rejects disallowed action (PT403 action_not_allowed)
  begin
    perform public.staff_permission_command(jsonb_build_object(
      'operation', 'assign_role', 'organization_id', v_org,
      'user_id', v_coach, 'role', 'performance_coach', 'branch_id', v_br2,
      'actions', jsonb_build_array('entry', 'manage_invitations')
    ));
    raise exception 'disallowed action accepted in assign_role';
  exception when sqlstate 'PT403' then
    assert sqlerrm = 'action_not_allowed';
  end;

  -- assign_role grants second role on Yeka branch + site to existing coach
  v_new := public.staff_permission_command(jsonb_build_object(
    'operation', 'assign_role', 'organization_id', v_org,
    'user_id', v_coach, 'role', 'head_coach',
    'branch_id', v_br2, 'site_id', v_site2,
    'reason', 'Covers Yeka track sessions'
  ));
  assert (v_new->>'role') = 'head_coach';
  assert (v_new->>'branch_id')::uuid = v_br2;
  assert (v_new->>'site_id')::uuid = v_site2;
  assert v_new->'actions' @> '["entry","finalize"]'::jsonb;
  perform set_config('test.srm_new_asgn', v_new->>'assignment_id', true);

  -- update_assignment changes role, branch, and bounded actions
  v_upd := public.staff_permission_command(jsonb_build_object(
    'operation', 'update_assignment',
    'assignment_id', v_new->>'assignment_id',
    'role', 'branch_manager',
    'branch_id', v_br2,
    'site_id', null,
    'actions', jsonb_build_array('entry', 'finalize', 'register_athletes'),
    'reason', 'Promoted to Yeka Branch Manager'
  ));
  assert (v_upd->>'role') = 'branch_manager';
  assert (v_upd->>'branch_id')::uuid = v_br2;
  assert (v_upd->>'site_id') is null;
  assert v_upd->'actions' @> '["entry","finalize","register_athletes"]'::jsonb;

  -- Last active organization_administrator cannot be downgraded (PT409 last_org_admin)
  begin
    perform public.staff_permission_command(jsonb_build_object(
      'operation', 'update_assignment',
      'assignment_id', v_adm_asgn,
      'role', 'head_coach'
    ));
    raise exception 'last org admin downgraded';
  exception when sqlstate 'PT409' then
    assert sqlerrm = 'last_org_admin';
  end;

  -- Last active organization_administrator cannot be revoked (PT409 last_org_admin)
  begin
    perform public.staff_permission_command(jsonb_build_object(
      'operation', 'revoke_assignment',
      'assignment_id', v_adm_asgn
    ));
    raise exception 'last org admin revoked';
  exception when sqlstate 'PT409' then
    assert sqlerrm = 'last_org_admin';
  end;
end $$;
reset role;

-- Verify audit events recorded for assign_role & update_assignment
do $$
begin
  assert exists (
    select 1 from ams_private.audit_logs
     where event_type = 'staff_role_assigned'
       and target_id = current_setting('test.srm_new_asgn')
  );
  assert exists (
    select 1 from ams_private.audit_logs
     where event_type = 'staff_assignment_updated'
       and target_id = current_setting('test.srm_new_asgn')
  );
  assert exists (
    select 1 from ams_private.assignment_override_audit
     where assignment_id = current_setting('test.srm_new_asgn')::uuid
  );
end $$;

-- 2. Branch Manager: strictly read-only, scoped to Bole branch only
set local role authenticated;
select set_config('request.jwt.claim.sub', :'srm_bm', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
declare
  v_org uuid := current_setting('test.srm_org')::uuid;
  v_br1 uuid := current_setting('test.srm_br1')::uuid;
  v_coach uuid := current_setting('test.srm_coach')::uuid;
  v_coach_asgn uuid := current_setting('test.srm_coach_asgn')::uuid;
  v_res jsonb;
begin
  v_res := public.staff_permission_command(jsonb_build_object(
    'operation', 'list_assignments', 'organization_id', v_org
  ));
  assert jsonb_array_length(v_res->'branches') = 1;
  assert (v_res->'branches'->0->>'branch_id')::uuid = v_br1;
  assert jsonb_array_length(v_res->'sites') = 1;

  begin
    perform public.staff_permission_command(jsonb_build_object(
      'operation', 'assign_role', 'organization_id', v_org,
      'user_id', v_coach, 'role', 'head_coach', 'branch_id', v_br1
    ));
    raise exception 'branch_manager called assign_role';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.staff_permission_command(jsonb_build_object(
      'operation', 'update_assignment', 'assignment_id', v_coach_asgn, 'role', 'head_coach'
    ));
    raise exception 'branch_manager called update_assignment';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.staff_permission_command(jsonb_build_object(
      'operation', 'revoke_assignment', 'assignment_id', v_coach_asgn
    ));
    raise exception 'branch_manager called revoke_assignment';
  exception when sqlstate 'PT403' then null; end;
end $$;
reset role;

rollback to staff_role_management;
