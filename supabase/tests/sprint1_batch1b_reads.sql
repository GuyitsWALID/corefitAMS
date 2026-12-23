-- Sprint 1 Batch 1B (18.2) SQL verification:
-- Verifies pristine empty reads ([]), round-trip writes -> live reads, and
-- strict org/branch/role isolation across protocol_library_command,
-- assessment_event_command, assessment_scoring_command,
-- protocol_validation_command, and programme_window_command.
savepoint sprint1_batch1b_reads;

select pg_temp.check_access(not has_function_privilege('anon', 'public.assessment_event_command(jsonb)', 'execute'));
select pg_temp.check_access(not has_function_privilege('anon', 'public.assessment_scoring_command(jsonb)', 'execute'));
select pg_temp.check_access(not has_function_privilege('anon', 'public.protocol_validation_command(jsonb)', 'execute'));
select pg_temp.check_access(not has_function_privilege('authenticated', 'ams_private.assessment_event_command(jsonb)', 'execute'));
select pg_temp.check_access(not has_function_privilege('authenticated', 'ams_private.assessment_scoring_command(jsonb)', 'execute'));
select pg_temp.check_access(not has_function_privilege('authenticated', 'ams_private.protocol_validation_command(jsonb)', 'execute'));

insert into auth.users (id, email, email_confirmed_at) values
  (gen_random_uuid(), 'b1b-adm-a@example.invalid', now()),
  (gen_random_uuid(), 'b1b-adm-b@example.invalid', now()),
  (gen_random_uuid(), 'b1b-pc-bole@example.invalid', now()),
  (gen_random_uuid(), 'b1b-pc-yeka@example.invalid', now());

select id as b1b_adm_a from auth.users where email = 'b1b-adm-a@example.invalid' \gset
select id as b1b_adm_b from auth.users where email = 'b1b-adm-b@example.invalid' \gset
select id as b1b_pc_bole from auth.users where email = 'b1b-pc-bole@example.invalid' \gset
select id as b1b_pc_yeka from auth.users where email = 'b1b-pc-yeka@example.invalid' \gset

insert into auth.sessions (id, user_id) values
  (:'b1b_adm_a', :'b1b_adm_a'), (:'b1b_adm_b', :'b1b_adm_b'),
  (:'b1b_pc_bole', :'b1b_pc_bole'), (:'b1b_pc_yeka', :'b1b_pc_yeka');

insert into ams_private.organizations (name, org_type) values ('B1B Club A', 'academy') returning id as b1b_org_a \gset
insert into ams_private.organizations (name, org_type) values ('B1B Club B', 'academy') returning id as b1b_org_b \gset
insert into ams_private.branches (organization_id, name, district) values (:'b1b_org_a', 'B1B Bole', 'Bole') returning id as b1b_br_bole \gset
insert into ams_private.branches (organization_id, name, district) values (:'b1b_org_a', 'B1B Yeka', 'Yeka') returning id as b1b_br_yeka \gset
insert into ams_private.branches (organization_id, name, district) values (:'b1b_org_b', 'B1B Kirkos', 'Kirkos') returning id as b1b_br_b \gset
update ams_private.organizations set default_branch_id = :'b1b_br_bole' where id = :'b1b_org_a';
update ams_private.organizations set default_branch_id = :'b1b_br_b' where id = :'b1b_org_b';

insert into ams_private.staff_assignments (user_id, organization_id, role, actions) values
  (:'b1b_adm_a', :'b1b_org_a', 'organization_administrator', array['entry','finalize','register_athletes','manage_invitations']),
  (:'b1b_adm_b', :'b1b_org_b', 'organization_administrator', array['entry','finalize','register_athletes','manage_invitations']);
insert into ams_private.staff_assignments (user_id, organization_id, branch_id, role, actions) values
  (:'b1b_pc_bole', :'b1b_org_a', :'b1b_br_bole', 'performance_coach', array['entry']),
  (:'b1b_pc_yeka', :'b1b_org_a', :'b1b_br_yeka', 'performance_coach', array['entry']);

select set_config('test.b1b_org_a', :'b1b_org_a', true);
select set_config('test.b1b_org_b', :'b1b_org_b', true);
select set_config('test.b1b_br_bole', :'b1b_br_bole', true);
select set_config('test.b1b_br_yeka', :'b1b_br_yeka', true);

-- 1. Empty reads + round-trip writes -> live reads as Org A Admin
set local role authenticated;
select set_config('request.jwt.claim.sub', :'b1b_adm_a', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
declare
  v_oa uuid := current_setting('test.b1b_org_a')::uuid;
  v_ob uuid := current_setting('test.b1b_org_b')::uuid;
  v_bb uuid := current_setting('test.b1b_br_bole')::uuid;
  v_cat jsonb;
  v_loc jsonb;
  v_ath jsonb;
  v_ev jsonb;
  v_evs jsonb;
  v_ev_one jsonb;
  v_sess jsonb;
  v_slist jsonb;
  v_sone jsonb;
  v_val jsonb;
  v_vlist jsonb;
  v_elist jsonb;
begin
  -- Empty reads on pristine org
  assert (public.assessment_event_command(jsonb_build_object('operation', 'list_events', 'organization_id', v_oa))->'events') = '[]'::jsonb;
  assert (public.assessment_scoring_command(jsonb_build_object('operation', 'list_sessions', 'organization_id', v_oa))->'sessions') = '[]'::jsonb;
  assert (public.protocol_validation_command(jsonb_build_object('operation', 'list_validations', 'organization_id', v_oa))->'validations') = '[]'::jsonb;
  assert (public.programme_window_command(jsonb_build_object('operation', 'list_releases', 'organization_id', v_oa))->'releases') = '[]'::jsonb;

  -- Protocol catalogue hides unpublished shared drafts & templates
  v_cat := public.protocol_library_command(jsonb_build_object('operation', 'list_catalogue', 'organization_id', v_oa));
  assert not exists (
    select 1 from jsonb_array_elements(v_cat->'versions') v
     where v->>'scope' = 'shared' and v->>'status' <> 'published'
  );

  -- Create & publish local protocol -> appears in Org A catalogue
  v_loc := public.protocol_library_command(jsonb_build_object(
    'operation', 'create_local_draft', 'organization_id', v_oa,
    'name_en', 'B1B Local Jump', 'category', 'power',
    'scoring_rule', 'maximum', 'improvement_direction', 'higher_is_better',
    'designated_metric', 'height_cm',
    'metrics_schema', jsonb_build_array(jsonb_build_object('code', 'height_cm', 'unit', 'cm', 'min', 10, 'max', 90))
  ));
  perform public.protocol_library_command(jsonb_build_object('operation', 'publish_version', 'version_id', v_loc->>'version_id'));

  -- Register Bole athlete
  v_ath := public.athlete_registry_command(jsonb_build_object(
    'operation', 'register', 'organization_id', v_oa, 'branch_id', v_bb,
    'given_name', 'Abel', 'father_name', 'Tesfaye', 'grandfather_name', 'Kebede',
    'date_of_birth', '2011-06-01', 'photo_ref', 'photos/abel.jpg'
  ));

  -- Create Bole event, pin local protocol, add roster -> list_events & get_event
  v_ev := public.assessment_event_command(jsonb_build_object(
    'operation', 'create_event', 'organization_id', v_oa, 'branch_id', v_bb,
    'title', 'B1B Bole Event', 'mode', 'solo'
  ));
  perform public.assessment_event_command(jsonb_build_object(
    'operation', 'pin_protocol', 'event_id', v_ev->>'event_id', 'protocol_version_id', v_loc->>'version_id'
  ));
  perform public.assessment_event_command(jsonb_build_object(
    'operation', 'add_roster', 'event_id', v_ev->>'event_id', 'enrolment_id', v_ath->>'enrolment_id'
  ));

  v_evs := public.assessment_event_command(jsonb_build_object('operation', 'list_events', 'organization_id', v_oa));
  assert jsonb_array_length(v_evs->'events') = 1;
  assert (v_evs->'events'->0->>'stations_count')::int = 1;
  assert (v_evs->'events'->0->>'roster_count')::int = 1;

  v_ev_one := public.assessment_event_command(jsonb_build_object('operation', 'get_event', 'event_id', v_ev->>'event_id'));
  assert jsonb_array_length(v_ev_one->'stations') = 1;
  assert jsonb_array_length(v_ev_one->'roster') = 1;

  -- Open scoring session, record outlier attempt (120 cm > max 90), score, evaluate -> list_sessions, get_session, list_validations, list_exceptions
  v_sess := public.assessment_scoring_command(jsonb_build_object(
    'operation', 'open_session', 'organization_id', v_oa,
    'enrolment_id', v_ath->>'enrolment_id', 'protocol_version_id', v_loc->>'version_id'
  ));
  perform public.assessment_scoring_command(jsonb_build_object(
    'operation', 'record_attempt', 'session_id', v_sess->>'session_id',
    'capture_id', gen_random_uuid(), 'display_ordinal', 1, 'validity', 'valid',
    'readings', jsonb_build_object('height_cm', 120)
  ));
  perform public.assessment_scoring_command(jsonb_build_object('operation', 'score_session', 'session_id', v_sess->>'session_id'));
  v_val := public.protocol_validation_command(jsonb_build_object('operation', 'evaluate_session', 'session_id', v_sess->>'session_id'));
  assert (v_val->>'validity_status') = 'suspicious_pending';

  v_slist := public.assessment_scoring_command(jsonb_build_object('operation', 'list_sessions', 'organization_id', v_oa));
  assert jsonb_array_length(v_slist->'sessions') = 1;
  assert (v_slist->'sessions'->0->'current_output'->'outputs'->'height_cm'->>'value')::numeric = 120;

  v_sone := public.assessment_scoring_command(jsonb_build_object('operation', 'get_session', 'session_id', v_sess->>'session_id'));
  assert jsonb_array_length(v_sone->'attempts') = 1;
  assert jsonb_array_length(v_sone->'scored_outputs') = 1;

  v_vlist := public.protocol_validation_command(jsonb_build_object('operation', 'list_validations', 'organization_id', v_oa));
  assert jsonb_array_length(v_vlist->'validations') = 1;
  v_elist := public.protocol_validation_command(jsonb_build_object('operation', 'list_exceptions', 'organization_id', v_oa));
  assert jsonb_array_length(v_elist->'validations') = 1;

  perform set_config('test.b1b_event_id', v_ev->>'event_id', true);
  perform set_config('test.b1b_sess_id', v_sess->>'session_id', true);

  -- Cross-org denials
  begin
    perform public.assessment_event_command(jsonb_build_object('operation', 'list_events', 'organization_id', v_ob));
    raise exception 'cross-org list_events allowed';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.assessment_scoring_command(jsonb_build_object('operation', 'list_sessions', 'organization_id', v_ob));
    raise exception 'cross-org list_sessions allowed';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.protocol_validation_command(jsonb_build_object('operation', 'list_validations', 'organization_id', v_ob));
    raise exception 'cross-org list_validations allowed';
  exception when sqlstate 'PT403' then null; end;
end $$;
reset role;

-- 2. Branch-scoped isolation: Bole PC sees Bole event/session/validation; Yeka PC sees 0 and gets PT403 on Bole get_event/get_session
set local role authenticated;
select set_config('request.jwt.claim.sub', :'b1b_pc_bole', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
declare v_oa uuid := current_setting('test.b1b_org_a')::uuid;
begin
  assert jsonb_array_length(public.assessment_event_command(jsonb_build_object('operation', 'list_events', 'organization_id', v_oa))->'events') = 1;
  assert jsonb_array_length(public.assessment_scoring_command(jsonb_build_object('operation', 'list_sessions', 'organization_id', v_oa))->'sessions') = 1;
  assert jsonb_array_length(public.protocol_validation_command(jsonb_build_object('operation', 'list_validations', 'organization_id', v_oa))->'validations') = 1;
end $$;
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub', :'b1b_pc_yeka', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
declare v_oa uuid := current_setting('test.b1b_org_a')::uuid;
begin
  assert (public.assessment_event_command(jsonb_build_object('operation', 'list_events', 'organization_id', v_oa))->'events') = '[]'::jsonb;
  assert (public.assessment_scoring_command(jsonb_build_object('operation', 'list_sessions', 'organization_id', v_oa))->'sessions') = '[]'::jsonb;
  assert (public.protocol_validation_command(jsonb_build_object('operation', 'list_validations', 'organization_id', v_oa))->'validations') = '[]'::jsonb;

  begin
    perform public.assessment_event_command(jsonb_build_object('operation', 'get_event', 'event_id', current_setting('test.b1b_event_id')));
    raise exception 'sibling branch coach read Bole event';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.assessment_scoring_command(jsonb_build_object('operation', 'get_session', 'session_id', current_setting('test.b1b_sess_id')));
    raise exception 'sibling branch coach read Bole session';
  exception when sqlstate 'PT403' then null; end;
end $$;
reset role;

rollback to sprint1_batch1b_reads;
