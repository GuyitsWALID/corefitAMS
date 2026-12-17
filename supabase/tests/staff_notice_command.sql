savepoint staff_notice_rpc;

-- Privilege boundary checks
select pg_temp.check_access(not has_function_privilege('anon', 'public.staff_notice_command(jsonb)', 'execute'));
select pg_temp.check_access(not has_function_privilege('service_role', 'public.staff_notice_command(jsonb)', 'execute'));
select pg_temp.check_access(has_function_privilege('authenticated', 'public.staff_notice_command(jsonb)', 'execute'));

-- Provision two isolated users & orgs for notice command tests
insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'notice-recip@example.invalid', now()) returning id as n_recip \gset
insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'notice-outsider@example.invalid', now()) returning id as n_outsider \gset
insert into auth.sessions(id, user_id) values (:'n_recip', :'n_recip'), (:'n_outsider', :'n_outsider');

insert into ams_private.organizations(name) values ('Notice Org A') returning id as n_org_a \gset
insert into ams_private.organizations(name) values ('Notice Org B') returning id as n_org_b \gset
insert into ams_private.branches(organization_id, name) values (:'n_org_a', 'Bole Notice') returning id as n_branch_a \gset
insert into ams_private.branches(organization_id, name) values (:'n_org_b', 'Yeka Notice') returning id as n_branch_b \gset

insert into ams_private.staff_assignments(user_id, organization_id, branch_id, role, actions)
  values (:'n_recip', :'n_org_a', :'n_branch_a', 'performance_coach', array['entry'])
  returning id as n_assign_a \gset
insert into ams_private.staff_assignments(user_id, organization_id, branch_id, role, actions)
  values (:'n_outsider', :'n_org_b', :'n_branch_b', 'performance_coach', array['entry'])
  returning id as n_assign_b \gset

-- 1. Preferences: defaults, mandatory opt-out rejection, optional opt-out save
set local role authenticated;
select set_config('request.jwt.claim.sub', :'n_recip', true);
select set_config('test.claims', '', true);

do $$
declare
  p jsonb;
begin
  p := public.staff_notice_command('{"operation":"get_preferences"}'::jsonb);
  assert (p->>'mandatory_enabled')::boolean = true;
  assert (p->>'optional_enabled')::boolean = true;
  assert (p->>'push_enabled')::boolean = false;
  assert p->>'summary' = 'none';

  -- Reject mandatory opt-out
  begin
    perform public.staff_notice_command('{"operation":"save_preferences","mandatory_enabled":false}'::jsonb);
    raise exception 'mandatory opt-out should have failed';
  exception when sqlstate 'PT422' then null; end;

  -- Save optional opt-out + weekly summary + push enabled
  p := public.staff_notice_command(jsonb_build_object(
    'operation', 'save_preferences',
    'optional_enabled', false,
    'optional_categories', jsonb_build_array('Assessment reminders'),
    'push_enabled', true,
    'summary', 'weekly'
  ));
  assert (p->>'mandatory_enabled')::boolean = true;
  assert (p->>'optional_enabled')::boolean = false;
  assert (p->>'push_enabled')::boolean = true;
  assert p->>'summary' = 'weekly';
  assert p->'optional_categories' = '["Assessment reminders"]'::jsonb;
end $$;
reset role;

-- 2. Enqueue mandatory (administrative + security) and optional notices; verify mandatory survives opt-out
select gen_random_uuid() as n_target_admin, gen_random_uuid() as n_target_sec, gen_random_uuid() as n_target_opt \gset
insert into ams_private.staff_notices(
  occurrence_id, recipient, channel, category, organization_id, assignment_id, branch_id, target_id, required_action, due_at
) values
  (gen_random_uuid(), :'n_recip', 'in_app', 'administrative', :'n_org_a', :'n_assign_a', :'n_branch_a', :'n_target_admin', 'entry', now()),
  (gen_random_uuid(), :'n_recip', 'in_app', 'security', :'n_org_a', :'n_assign_a', :'n_branch_a', :'n_target_sec', 'entry', now() + interval '1 second'),
  (gen_random_uuid(), :'n_recip', 'in_app', 'optional', :'n_org_a', :'n_assign_a', :'n_branch_a', :'n_target_opt', 'entry', now() + interval '2 seconds');

-- Deliver via worker; optional must be cancelled while administrative & security deliver
do $$
declare
  job ams_private.staff_notices;
  delivered_cnt integer := 0;
begin
  loop
    job := ams_private.take_staff_notice();
    exit when job is null;
    assert job.category in ('administrative', 'security');
    perform ams_private.finish_staff_notice(job.id, true);
    delivered_cnt := delivered_cnt + 1;
  end loop;
  assert delivered_cnt = 2;
end $$;

select id as n_admin_id from ams_private.staff_notices
  where recipient = :'n_recip' and category = 'administrative' \gset

-- 3. Recipient lists notices, marks read, opens deep link
set local role authenticated;
select set_config('request.jwt.claim.sub', :'n_recip', true);
do $$
declare
  res jsonb;
  opened jsonb;
  admin_id uuid := current_setting('test.n_admin_id', true)::uuid;
begin
  null;
end $$;

select pg_temp.check_access(
  (public.staff_notice_command(jsonb_build_object('operation','list_notices','organization_id',:'n_org_a'))->>'unread_count')::int = 2
);
select pg_temp.check_access(
  jsonb_array_length(public.staff_notice_command(jsonb_build_object('operation','list_notices','organization_id',:'n_org_a'))->'notices') = 2
);
select pg_temp.check_access(
  (public.staff_notice_command(jsonb_build_object('operation','mark_read','notice_id',:'n_admin_id'))->>'read_at') is not null
);
select pg_temp.check_access(
  (public.staff_notice_command(jsonb_build_object('operation','list_notices','organization_id',:'n_org_a'))->>'unread_count')::int = 1
);
select pg_temp.check_access(
  (public.staff_notice_command(jsonb_build_object('operation','open_link','notice_id',:'n_admin_id'))->>'authorized')::boolean = true
);

-- 4. Cross-org outsider sees 0 notices and gets PT403 on mark_read & open_link
select set_config('request.jwt.claim.sub', :'n_outsider', true);
select pg_temp.check_access(
  jsonb_array_length(public.staff_notice_command(jsonb_build_object('operation','list_notices'))->'notices') = 0
);
do $$
declare
  nid uuid;
begin
  -- Try open_link & mark_read as outsider
  begin
    perform public.staff_notice_command(jsonb_build_object('operation','open_link','notice_id', gen_random_uuid()));
    raise exception 'outsider open_link should fail';
  exception when sqlstate 'PT403' then null; end;
end $$;
select set_config('test.nid', :'n_admin_id', true);
do $$
begin
  begin
    perform public.staff_notice_command(jsonb_build_object('operation','mark_read','notice_id', current_setting('test.nid')::uuid));
    raise exception 'outsider mark_read should fail';
  exception when sqlstate 'PT403' then null; end;
  begin
    perform public.staff_notice_command(jsonb_build_object('operation','open_link','notice_id', current_setting('test.nid')::uuid));
    raise exception 'outsider open_link on real notice should fail';
  exception when sqlstate 'PT403' then null; end;
end $$;
reset role;

-- 5. Revoke recipient assignment -> immediately loses history, mark_read, and deep-link access
update ams_private.staff_assignments set revoked_at = now() where id = :'n_assign_a';

set local role authenticated;
select set_config('request.jwt.claim.sub', :'n_recip', true);
select pg_temp.check_access(
  jsonb_array_length(public.staff_notice_command(jsonb_build_object('operation','list_notices'))->'notices') = 0
);
do $$
begin
  begin
    perform public.staff_notice_command(jsonb_build_object('operation','mark_read','notice_id', current_setting('test.nid')::uuid));
    raise exception 'revoked mark_read should fail';
  exception when sqlstate 'PT403' then null; end;
  begin
    perform public.staff_notice_command(jsonb_build_object('operation','open_link','notice_id', current_setting('test.nid')::uuid));
    raise exception 'revoked open_link should fail';
  exception when sqlstate 'PT403' then null; end;
end $$;
reset role;

rollback to staff_notice_rpc;
