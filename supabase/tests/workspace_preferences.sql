savepoint workspace_prefs;

-- P56/P57 scenario: one staff user is Bole Branch Manager (finalize) AND Yeka U16 Coach (entry)
-- in Org 1, plus has a separate Org 2 assignment, plus another user in Org 1.
insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'hybrid-s34@example.invalid', now()) returning id as hybrid \gset
insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'peer-s34@example.invalid', now()) returning id as peer \gset
insert into auth.sessions(id, user_id) values (:'hybrid', :'hybrid'), (:'peer', :'peer');

insert into ams_private.organizations(name) values ('Org One') returning id as o1 \gset
insert into ams_private.organizations(name) values ('Org Two') returning id as o2 \gset
insert into ams_private.branches(organization_id, name) values (:'o1', 'Bole') returning id as bole34 \gset
insert into ams_private.branches(organization_id, name) values (:'o1', 'Yeka') returning id as yeka34 \gset
insert into ams_private.teams(organization_id, name) values (:'o1', 'Yeka U16') returning id as yeka_u16 \gset

-- Active enrolment at Bole so widget query returns deduplicated count
insert into ams_private.enrolments(organization_id, athlete_ref, status)
  values (:'o1', gen_random_uuid(), 'active') returning id as e34 \gset
insert into ams_private.enrolment_branches(organization_id, enrolment_id, branch_id, is_primary)
  values (:'o1', :'e34', :'bole34', true);

-- Hybrid holds two assignments in Org 1 (Bole manager + Yeka U16 coach) and one in Org 2
insert into ams_private.staff_assignments(user_id, organization_id, branch_id, role, actions)
  values (:'hybrid', :'o1', :'bole34', 'branch_manager', '{finalize}') returning id as bole_asgn \gset
insert into ams_private.staff_assignments(user_id, organization_id, branch_id, team_id, role, actions)
  values (:'hybrid', :'o1', :'yeka34', :'yeka_u16', 'performance_coach', '{entry}') returning id as yeka_asgn \gset
insert into ams_private.staff_assignments(user_id, organization_id, role, actions)
  values (:'hybrid', :'o2', 'performance_coach', '{entry}');
insert into ams_private.staff_assignments(user_id, organization_id, branch_id, role, actions)
  values (:'peer', :'o1', :'bole34', 'performance_coach', '{entry}');

select set_config('test.o1', :'o1', true);
select set_config('test.o2', :'o2', true);
select set_config('test.bole34', :'bole34', true);
select set_config('test.yeka34', :'yeka34', true);
select set_config('test.yeka_u16', :'yeka_u16', true);

-- 1. Combined workspace in Org 1 exposes both coverage (Bole) and calendar (Yeka U16) without switching roles (P56)
set local role authenticated;
select set_config('request.jwt.claim.sub', :'hybrid', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
select public.workspace_preferences_command(jsonb_build_object(
  'operation', 'get_preferences', 'workspace_key', :'o1'
)) as init_p \gset
select pg_temp.check_access((:'init_p'::jsonb->'permitted_widgets') @> '["calendar","coverage","activity","shortcuts"]'::jsonb);
select pg_temp.check_access(not ((:'init_p'::jsonb->'permitted_widgets') @> '["pending"]'::jsonb));

-- Save personalized layout with preferred Yeka U16 team and calendar landing page
select public.workspace_preferences_command(jsonb_build_object(
  'operation', 'save_preferences',
  'workspace_key', :'o1',
  'widget_order', jsonb_build_array('coverage', 'calendar', 'shortcuts'),
  'hidden_widgets', jsonb_build_array('activity'),
  'wide_widgets', jsonb_build_array('coverage'),
  'preferred_branch_id', :'yeka34',
  'preferred_team_id', :'yeka_u16',
  'reporting_period', '7 days',
  'landing_page', 'calendar'
)) as saved_p \gset
select pg_temp.check_access((:'saved_p'::jsonb->>'landing_page') = 'calendar');
select pg_temp.check_access((:'saved_p'::jsonb->>'preferred_team_id') = :'yeka_u16');
select pg_temp.check_access((:'saved_p'::jsonb->>'reporting_period') = '7 days');

-- Other workspace (Org 2) and other user (peer) remain untouched (P57)
select pg_temp.check_access((public.workspace_preferences_command(jsonb_build_object(
  'operation', 'get_preferences', 'workspace_key', :'o2'
))->>'reporting_period') = '30 days');

-- Widget queries enforce exact assignment scope: Bole coverage succeeds, Yeka coverage DENIED (P56)
select pg_temp.check_access((public.workspace_preferences_command(jsonb_build_object(
  'operation', 'query_widget', 'workspace_key', :'o1', 'widget', 'coverage', 'branch_id', :'bole34'
))->>'active_enrolments')::int = 1);
do $$ begin
  perform public.workspace_preferences_command(jsonb_build_object(
    'operation', 'query_widget',
    'workspace_key', current_setting('test.o1', true),
    'widget', 'coverage',
    'branch_id', current_setting('test.yeka34', true)
  ));
  raise exception 'Yeka finalize coverage allowed without Yeka finalize grant';
exception when sqlstate 'PT403' then null; end $$;

-- Unpermitted widget cannot be saved or queried
do $$ begin
  perform public.workspace_preferences_command(jsonb_build_object(
    'operation', 'save_preferences',
    'workspace_key', current_setting('test.o1', true),
    'widget_order', jsonb_build_array('pending')
  ));
  raise exception 'unpermitted widget saved';
exception when sqlstate 'PT403' then null; end $$;

-- Peer's Org 1 preferences remain defaults
select set_config('request.jwt.claim.sub', :'peer', true);
select pg_temp.check_access((public.workspace_preferences_command(jsonb_build_object(
  'operation', 'get_preferences', 'workspace_key', :'o1'
))->>'landing_page') = 'dashboard');
reset role;

-- 2. Revoke Yeka U16 coaching assignment: calendar widget, preferred team & landing page must drop (P56, P57)
update ams_private.staff_assignments set revoked_at = now() where id = :'yeka_asgn';

set local role authenticated;
select set_config('request.jwt.claim.sub', :'hybrid', true);
select public.workspace_preferences_command(jsonb_build_object(
  'operation', 'get_preferences', 'workspace_key', :'o1'
)) as after_rev \gset
select pg_temp.check_access(not ((:'after_rev'::jsonb->'permitted_widgets') @> '["calendar"]'::jsonb));
select pg_temp.check_access(not ((:'after_rev'::jsonb->'widget_order') @> '["calendar"]'::jsonb));
select pg_temp.check_access((:'after_rev'::jsonb->>'landing_page') = 'dashboard');
select pg_temp.check_access((:'after_rev'::jsonb->>'preferred_team_id') is null);
select pg_temp.check_access((:'after_rev'::jsonb->>'scope_selection_required')::boolean = true);

-- Querying widget with revoked persisted preferred team fails closed instead of expanding to all teams (P57)
do $$ begin
  perform public.workspace_preferences_command(jsonb_build_object(
    'operation', 'query_widget',
    'workspace_key', current_setting('test.o1', true),
    'widget', 'activity'
  ));
  raise exception 'revoked preferred team silently expanded';
exception when sqlstate 'PT403' then null; end $$;

-- Reset restores only currently permitted widgets (coverage, activity, shortcuts — no calendar) (P57)
select public.workspace_preferences_command(jsonb_build_object(
  'operation', 'reset_preferences', 'workspace_key', :'o1'
)) as reset_p \gset
select pg_temp.check_access((:'reset_p'::jsonb->'widget_order') = '["coverage","activity","shortcuts"]'::jsonb);
select pg_temp.check_access((:'reset_p'::jsonb->>'scope_selection_required')::boolean = false);
reset role;

rollback to workspace_prefs;
