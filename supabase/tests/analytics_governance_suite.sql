-- Analytics, Governance, Audit, and System Health Suite tests:
-- SysAdmin platform-wide analytics, OrgAdmin strict isolation, >=10 suppression vs
-- internal low_sample, strict method separation, AAL2-audited named Talent ID,
-- self-lockout prevention on revoke_platform_role, staff list_assignments, and
-- system_health_command.
savepoint analytics_governance_suite;
insert into ams_private.programmes(name) values ('Governance test') returning id as governance_prog \gset
select set_config('test.governance_prog', :'governance_prog', true);

-- 1. Privilege checks
select pg_temp.check_access(not has_function_privilege('anon', 'public.system_outlook_command(text,jsonb)', 'execute'));
select pg_temp.check_access(not has_function_privilege('anon', 'public.platform_user_command(text,jsonb)', 'execute'));
select pg_temp.check_access(not has_function_privilege('anon', 'public.audit_log_command(text,jsonb)', 'execute'));
select pg_temp.check_access(not has_function_privilege('anon', 'public.system_health_command(text,jsonb)', 'execute'));
select pg_temp.check_access(has_function_privilege('authenticated', 'public.system_outlook_command(text,jsonb)', 'execute'));
select pg_temp.check_access(has_function_privilege('authenticated', 'public.platform_user_command(text,jsonb)', 'execute'));
select pg_temp.check_access(has_function_privilege('authenticated', 'public.audit_log_command(text,jsonb)', 'execute'));
select pg_temp.check_access(has_function_privilege('authenticated', 'public.system_health_command(text,jsonb)', 'execute'));
select pg_temp.check_access(not has_function_privilege('authenticated', 'ams_private.log_audit_event(text,text,uuid,uuid,text,text,text,jsonb)', 'execute'));
select pg_temp.check_access(not has_function_privilege('authenticated', 'ams_private.age_band_of(date,date)', 'execute'));

-- 2. Seed users, organizations, branches, and athletes (Org A: 12 timing_gate + 2 stopwatch; Org B: 6 timing_gate)
insert into auth.users (id, email, email_confirmed_at) values
  (gen_random_uuid(), 'gov-sys1@example.invalid', now()),
  (gen_random_uuid(), 'gov-sys2@example.invalid', now()),
  (gen_random_uuid(), 'gov-adma@example.invalid', now()),
  (gen_random_uuid(), 'gov-admb@example.invalid', now()),
  (gen_random_uuid(), 'gov-coachb@example.invalid', now());

select id as gov_sys1 from auth.users where email = 'gov-sys1@example.invalid' \gset
select id as gov_sys2 from auth.users where email = 'gov-sys2@example.invalid' \gset
select id as gov_adma from auth.users where email = 'gov-adma@example.invalid' \gset
select id as gov_admb from auth.users where email = 'gov-admb@example.invalid' \gset
select id as gov_coachb from auth.users where email = 'gov-coachb@example.invalid' \gset

insert into auth.sessions (id, user_id) values
  (:'gov_sys1', :'gov_sys1'), (:'gov_sys2', :'gov_sys2'),
  (:'gov_adma', :'gov_adma'), (:'gov_admb', :'gov_admb'), (:'gov_coachb', :'gov_coachb');

insert into auth.mfa_factors (user_id, status, factor_type) values
  (:'gov_sys1', 'verified', 'totp'),
  (:'gov_admb', 'verified', 'totp');

-- Revoke any pre-existing test sysadmins in this savepoint so last-sysadmin self-lockout test is exact
update ams_private.platform_assignments set revoked_at = now() where role = 'system_administrator' and revoked_at is null;
insert into ams_private.platform_assignments (user_id, role) values (:'gov_sys1', 'system_administrator');

insert into ams_private.organizations (name, org_type) values ('Gov Academy A', 'academy') returning id as gov_orga \gset
insert into ams_private.organizations (name, org_type) values ('Gov Academy B', 'academy') returning id as gov_orgb \gset
insert into ams_private.branches (organization_id, name, district) values (:'gov_orga', 'Bole Main', 'Bole') returning id as gov_bra \gset
insert into ams_private.branches (organization_id, name, district) values (:'gov_orgb', 'Yeka Small', 'Yeka') returning id as gov_brb \gset
update ams_private.organizations set default_branch_id = :'gov_bra' where id = :'gov_orga';
update ams_private.organizations set default_branch_id = :'gov_brb' where id = :'gov_orgb';

insert into ams_private.staff_assignments (user_id, organization_id, role, actions) values
  (:'gov_adma', :'gov_orga', 'organization_administrator', array['entry','finalize','register_athletes','manage_invitations']),
  (:'gov_admb', :'gov_orgb', 'organization_administrator', array['entry','finalize','register_athletes','manage_invitations']);
insert into ams_private.staff_assignments (user_id, organization_id, branch_id, role, actions) values
  (:'gov_coachb', :'gov_orgb', :'gov_brb', 'performance_coach', array['entry']);

select set_config('test.gov_orga', :'gov_orga', true);
select set_config('test.gov_orgb', :'gov_orgb', true);
select set_config('test.gov_bra', :'gov_bra', true);
select set_config('test.gov_brb', :'gov_brb', true);
select set_config('test.gov_sys1', :'gov_sys1', true);
select set_config('test.gov_sys2', :'gov_sys2', true);

do $$
declare
  v_orga uuid := current_setting('test.gov_orga')::uuid;
  v_orgb uuid := current_setting('test.gov_orgb')::uuid;
  v_bra uuid := current_setting('test.gov_bra')::uuid;
  v_brb uuid := current_setting('test.gov_brb')::uuid;
  v_ath uuid;
  v_enr uuid;
  i integer;
begin
  -- Org A: 12 athletes with timing_gate (baseline + retest)
  for i in 1..12 loop
    insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, sex, identity_status, photo_ref)
      values ('AMS-GA-' || i, 'AthA' || i, 'Test', 'Gov', date '2009-02-15', 'male', 'verified', 'photos/ga' || i || '.jpg')
      returning id into v_ath;
    insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status)
      values (v_orga, v_ath, v_ath, 'active') returning id into v_enr;
    insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary)
      values (v_orga, v_enr, v_bra, true);
    insert into ams_private.performance_results
      (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified, verified_at)
      values
        (v_orga, v_ath, v_enr, current_date - 40, 'sprint_20m_gov', 'time', 3.50 + (i * 0.02), 's', 'timing_gate', true, now()),
        (v_orga, v_ath, v_enr, current_date - 5,  'sprint_20m_gov', 'time', 3.30 + (i * 0.02), 's', 'timing_gate', true, now());
    if i = 1 then
      perform set_config('test.gov_ath_a1', v_ath::text, true);
    end if;
  end loop;

  -- Org A: 2 incompatible manual_stopwatch athletes (must NOT mix into timing_gate!)
  for i in 13..14 loop
    insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, sex, identity_status, photo_ref)
      values ('AMS-GA-' || i, 'StopA' || i, 'Test', 'Gov', date '2009-02-15', 'male', 'verified', 'photos/ga' || i || '.jpg')
      returning id into v_ath;
    insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status)
      values (v_orga, v_ath, v_ath, 'active') returning id into v_enr;
    insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary)
      values (v_orga, v_enr, v_bra, true);
    insert into ams_private.performance_results
      (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified, verified_at)
      values (v_orga, v_ath, v_enr, current_date - 5, 'sprint_20m_gov', 'time', 2.80, 's', 'manual_stopwatch', true, now());
  end loop;

  -- Org B: 6 athletes with timing_gate (baseline + retest) -> suppressed for SysAdmin (<10), visible with low_sample=true for OrgB Admin!
  for i in 1..6 loop
    insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, sex, identity_status, photo_ref)
      values ('AMS-GB-' || i, 'AthB' || i, 'Test', 'Gov', date '2009-08-10', 'male', 'verified', 'photos/gb' || i || '.jpg')
      returning id into v_ath;
    insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status)
      values (v_orgb, v_ath, v_ath, 'active') returning id into v_enr;
    insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary)
      values (v_orgb, v_enr, v_brb, true);
    insert into ams_private.performance_results
      (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified, verified_at)
      values
        (v_orgb, v_ath, v_enr, current_date - 35, 'sprint_20m_gov', 'time', 3.60 + (i * 0.01), 's', 'timing_gate', true, now()),
        (v_orgb, v_ath, v_enr, current_date - 4,  'sprint_20m_gov', 'time', 3.45 + (i * 0.01), 's', 'timing_gate', true, now());
    if i = 1 then
      perform set_config('test.gov_ath_b1', v_ath::text, true);
    end if;
  end loop;
end $$;

-- 3. SysAdmin at AAL1 DENIED on all governance/analytics RPCs
set local role authenticated;
select set_config('request.jwt.claim.sub', :'gov_sys1', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$ begin
  begin
    perform public.system_health_command('overview');
    raise exception 'sysadmin AAL1 should be denied health';
  exception when sqlstate 'PT403' then null; end;
  begin
    perform public.platform_user_command('list_users');
    raise exception 'sysadmin AAL1 should be denied users';
  exception when sqlstate 'PT403' then null; end;
end $$;

-- 4. SysAdmin at AAL2: platform-wide analytics, >=10 suppression, method separation, AAL2-audited named Talent ID
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
do $$
declare
  kpis jsonb;
  rank jsonb;
  row_a jsonb;
  row_b jsonb;
  dumb jsonb;
  quad_mask jsonb;
  quad_named jsonb;
  short_res jsonb;
  zprof jsonb;
  hlth jsonb;
  aud jsonb;
  pulse jsonb;
  users_res jsonb;
  progs jsonb;
  v_orga uuid := current_setting('test.gov_orga')::uuid;
  v_orgb uuid := current_setting('test.gov_orgb')::uuid;
  v_sys1 uuid := current_setting('test.gov_sys1')::uuid;
  v_sys2 uuid := current_setting('test.gov_sys2')::uuid;
begin
  kpis := public.system_outlook_command('executive_kpis');
  assert jsonb_array_length(kpis->'kpis') = 4;
  assert jsonb_array_length(kpis->'activity_trend') = 6;

  -- Benchmark ranking: Org A (12) unsuppressed; Org B (6 < 10) SUPPRESSED; manual_stopwatch NOT mixed into timing_gate!
  rank := public.system_outlook_command('benchmark_ranking', jsonb_build_object(
    'protocol_id', 'sprint_20m_gov', 'method_family', 'timing_gate'
  ));
  assert rank->>'method_label' = 'timing_gate';
  select elem into row_a from jsonb_array_elements(rank->'rows') elem where elem->>'group_id' = v_orga::text;
  select elem into row_b from jsonb_array_elements(rank->'rows') elem where elem->>'group_id' = v_orgb::text;
  assert (row_a->>'n_tested')::int = 12;
  assert (row_a->>'suppressed')::boolean = false;
  assert row_a->'value' <> 'null'::jsonb;
  assert (row_b->>'n_tested')::int = 6;
  assert (row_b->>'suppressed')::boolean = true;
  assert row_b->'value' = 'null'::jsonb;

  -- Paired dumbbell
  dumb := public.system_outlook_command('paired_dumbbell', jsonb_build_object(
    'protocol_id', 'sprint_20m_gov', 'method_family', 'timing_gate'
  ));
  assert jsonb_array_length(dumb->'rows') = 2;

  -- Talent quadrant masked vs named (AAL2-audited)
  quad_mask := public.system_outlook_command('talent_quadrant', jsonb_build_object(
    'protocol_id', 'sprint_20m_gov', 'method_family', 'timing_gate', 'include_identities', false
  ));
  assert (quad_mask->'points'->0->>'display_name') like 'Athlete #%';
  assert (quad_mask->'points'->0->>'birth_quarter') in ('Q1','Q2','Q3','Q4');

  quad_named := public.system_outlook_command('talent_quadrant', jsonb_build_object(
    'protocol_id', 'sprint_20m_gov', 'method_family', 'timing_gate', 'include_identities', true
  ));
  assert not ((quad_named->'points'->0->>'display_name') like 'Athlete #%');

  -- Talent shortlist & athlete_zscore_profile
  short_res := public.system_outlook_command('talent_shortlist', jsonb_build_object(
    'protocol_id', 'sprint_20m_gov', 'method_family', 'timing_gate', 'sort_by', 'z_score', 'limit', 5
  ));
  assert (short_res->>'total_count')::int = 18;
  assert jsonb_array_length(short_res->'rows') = 5;

  zprof := public.system_outlook_command('athlete_zscore_profile', jsonb_build_object(
    'athlete_id', current_setting('test.gov_ath_a1')::uuid, 'include_identities', true
  ));
  assert zprof->'athlete'->>'birth_quarter' = 'Q1';
  assert jsonb_array_length(zprof->'metrics') >= 1;

  -- Platform user management & self-lockout prevention
  users_res := public.platform_user_command('list_users', jsonb_build_object('search', 'gov-sys1'));
  assert (users_res->>'total_count')::int = 1;

  begin
    perform public.platform_user_command('revoke_platform_role', jsonb_build_object(
      'user_id', v_sys1, 'role', 'system_administrator'
    ));
    raise exception 'revoking last system_administrator should be blocked';
  exception when sqlstate 'PT409' then null; end;

  perform public.platform_user_command('grant_platform_role', jsonb_build_object(
    'user_id', v_sys2, 'role', 'system_administrator'
  ));
  perform public.platform_user_command('revoke_platform_role', jsonb_build_object(
    'user_id', v_sys2, 'role', 'system_administrator'
  ));
  if to_regprocedure('ams_private.selected_programme(jsonb)') is not null then
    begin
      perform public.platform_user_command('assign_programme_lead',jsonb_build_object('user_id',v_sys2));
      raise exception 'implicit assignment';
    exception when sqlstate 'PT422' then assert sqlerrm='programme_selection_required'; end;
    assert public.platform_user_command('assign_programme_lead',jsonb_build_object(
      'programme_id',current_setting('test.governance_prog'),'email',' GOV-SYS2@example.invalid '
    ))->>'user_id'=v_sys2::text;
    begin
      perform public.platform_user_command('revoke_platform_role',jsonb_build_object(
        'user_id',v_sys2,'role','programme_lead'));
      raise exception 'unscoped revocation';
    exception when sqlstate 'PT422' then assert sqlerrm='programme_selection_required'; end;
  end if;
  perform public.platform_user_command('assign_programme_lead', jsonb_build_object('user_id', v_sys2,
    'programme_id',current_setting('test.governance_prog')));
  progs := public.platform_user_command('list_programmes_and_leads');
  assert jsonb_array_length(progs->'programmes') >= 1;
  perform public.platform_user_command('remove_programme_lead', jsonb_build_object('user_id', v_sys2,
    'programme_id',current_setting('test.governance_prog')));

  -- Audit log & pulse reflect named_talent_id_access + role changes
  aud := public.audit_log_command('list_events', jsonb_build_object('event_type', 'named_talent_id_access'));
  assert (aud->>'total_count')::int >= 2;
  pulse := public.audit_log_command('summary_pulse', jsonb_build_object('window_days', 7));
  assert (pulse->>'total_24h')::int >= 5;

  -- System health overview
  hlth := public.system_health_command('overview');
  assert (hlth->'database'->>'rls_coverage_pct')::numeric = 100.0;
  assert jsonb_array_length(hlth->'recent_privileged_events') >= 1;
end $$;

-- 5. Org B Admin: strict own-org isolation, internal low_sample=true without suppression, live staff list_assignments
select set_config('request.jwt.claim.sub', :'gov_admb', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
do $$
declare
  v_orga uuid := current_setting('test.gov_orga')::uuid;
  v_orgb uuid := current_setting('test.gov_orgb')::uuid;
  kpis_b jsonb;
  rank_b jsonb;
  fun_b jsonb;
  asgns jsonb;
begin
  -- Cross-org attempts DENIED (PT403)
  begin
    perform public.system_outlook_command('executive_kpis', jsonb_build_object('organization_id', v_orga));
    raise exception 'Org B admin should be denied Org A KPIs';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.system_outlook_command('athlete_zscore_profile', jsonb_build_object('athlete_id', current_setting('test.gov_ath_a1')::uuid));
    raise exception 'Org B admin should be denied Org A athlete profile';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.audit_log_command('list_events', jsonb_build_object('organization_id', v_orga));
    raise exception 'Org B admin should be denied Org A audit logs';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.staff_permission_command(jsonb_build_object('operation', 'list_assignments', 'organization_id', v_orga));
    raise exception 'Org B admin should be denied Org A staff list';
  exception when sqlstate 'PT403' then null; end;

  -- Own org (6 athletes): unsuppressed with low_sample=true!
  kpis_b := public.system_outlook_command('executive_kpis', jsonb_build_object('organization_id', v_orgb));
  assert (kpis_b->'kpis'->1->>'value')::int = 6;

  rank_b := public.system_outlook_command('benchmark_ranking', jsonb_build_object(
    'organization_id', v_orgb, 'protocol_id', 'sprint_20m_gov', 'method_family', 'timing_gate'
  ));
  assert (rank_b->'rows'->0->>'n_tested')::int = 6;
  assert (rank_b->'rows'->0->>'suppressed')::boolean = false;
  assert (rank_b->'rows'->0->>'low_sample')::boolean = true;
  assert rank_b->'rows'->0->'value' <> 'null'::jsonb;

  fun_b := public.system_outlook_command('coverage_funnel', jsonb_build_object('organization_id', v_orgb));
  assert (fun_b->'rows'->0->>'n_registered')::int = 6;
  assert (fun_b->'rows'->0->>'suppressed')::boolean = false;

  -- Live staff list_assignments for Settings -> Organization Users
  asgns := public.staff_permission_command(jsonb_build_object('operation', 'list_assignments', 'organization_id', v_orgb));
  assert jsonb_array_length(asgns->'assignments') = 2;
end $$;

reset role;
rollback to savepoint analytics_governance_suite;
release savepoint analytics_governance_suite;
