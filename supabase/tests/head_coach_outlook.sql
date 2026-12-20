-- Head Coach Scope tests:
-- 1. Squad Outlook (system_outlook_command) strict branch/team/org isolation,
--    cohort grouping with low_sample flagging, squad KPIs (incl. active dev plans),
--    and squad-scoped Talent ID with audit logging.
-- 2. Default read-only athlete roster & profile access without register_athletes,
--    while athlete/profile mutations remain guarded (PT403).
-- 3. Squad-scoped read-only programme_snapshot_command, with mutations on
--    snapshots, privacy settings, report templates, and releases rejected (PT403).
savepoint head_coach_outlook;

insert into auth.users (id, email, email_confirmed_at) values
  (gen_random_uuid(), 'hc-pl@example.invalid', now()),
  (gen_random_uuid(), 'hc-bole@example.invalid', now()),
  (gen_random_uuid(), 'hc-team-a@example.invalid', now()),
  (gen_random_uuid(), 'hc-other-adm@example.invalid', now()),
  (gen_random_uuid(), 'pc-bole@example.invalid', now());

select id as hc_pl from auth.users where email = 'hc-pl@example.invalid' \gset
select id as hc_bole from auth.users where email = 'hc-bole@example.invalid' \gset
select id as hc_team_a from auth.users where email = 'hc-team-a@example.invalid' \gset
select id as hc_other_adm from auth.users where email = 'hc-other-adm@example.invalid' \gset
select id as pc_bole from auth.users where email = 'pc-bole@example.invalid' \gset

insert into auth.sessions (id, user_id) values
  (:'hc_pl', :'hc_pl'), (:'hc_bole', :'hc_bole'), (:'hc_team_a', :'hc_team_a'),
  (:'hc_other_adm', :'hc_other_adm'), (:'pc_bole', :'pc_bole');

insert into ams_private.organizations (name, org_type) values ('HC Primary Club', 'academy') returning id as hc_org_a \gset
insert into ams_private.organizations (name, org_type) values ('HC Foreign Club', 'academy') returning id as hc_org_b \gset

insert into ams_private.branches (organization_id, name, district) values (:'hc_org_a', 'Bole Squad Branch', 'Bole') returning id as hc_br_bole \gset
insert into ams_private.branches (organization_id, name, district) values (:'hc_org_a', 'Yeka Sibling Branch', 'Yeka') returning id as hc_br_yeka \gset
insert into ams_private.branches (organization_id, name, district) values (:'hc_org_b', 'Kirkos Foreign Branch', 'Kirkos') returning id as hc_br_other \gset
update ams_private.organizations set default_branch_id = :'hc_br_bole' where id = :'hc_org_a';
update ams_private.organizations set default_branch_id = :'hc_br_other' where id = :'hc_org_b';

insert into ams_private.teams (organization_id, name) values (:'hc_org_a', 'Team Alpha') returning id as hc_tm_alpha \gset
insert into ams_private.teams (organization_id, name) values (:'hc_org_a', 'Team Beta') returning id as hc_tm_beta \gset

-- Default head_coach actions (entry, finalize — NO register_athletes)
-- Default performance_coach actions (entry only — NO finalize, NO register_athletes)
insert into ams_private.staff_assignments (user_id, organization_id, branch_id, role, actions) values
  (:'hc_bole', :'hc_org_a', :'hc_br_bole', 'head_coach', array['entry','finalize']),
  (:'pc_bole', :'hc_org_a', :'hc_br_bole', 'performance_coach', array['entry']);
insert into ams_private.staff_assignments (user_id, organization_id, branch_id, team_id, role, actions) values
  (:'hc_team_a', :'hc_org_a', :'hc_br_bole', :'hc_tm_alpha', 'head_coach', array['entry','finalize']);
insert into ams_private.staff_assignments (user_id, organization_id, role, actions) values
  (:'hc_other_adm', :'hc_org_b', 'organization_administrator', array['entry','finalize','register_athletes','manage_invitations']);

insert into auth.mfa_factors(user_id,status,factor_type) values (:'hc_pl','verified','totp');
-- Programme & Programme Lead for snapshot testing
insert into ams_private.programmes (name) values ('HC Youth Programme') returning id as hc_prog \gset
insert into ams_private.platform_assignments (user_id, role, programme_id) values (:'hc_pl', 'programme_lead', :'hc_prog');
insert into ams_private.programme_participants (programme_id, organization_id, active) values
  (:'hc_prog', :'hc_org_a', true),
  (:'hc_prog', :'hc_org_b', true);
insert into ams_private.programme_windows (programme_id, title, starts_on, ends_on, created_by, status)
  values (:'hc_prog', 'Baseline W1', current_date - 45, current_date - 15, :'hc_pl','published') returning id as hc_bw \gset
insert into ams_private.programme_windows (programme_id, title, starts_on, ends_on, created_by, status)
  values (:'hc_prog', 'Followup W2', current_date - 10, current_date + 5, :'hc_pl','published') returning id as hc_fw \gset

select set_config('test.hc_org_a', :'hc_org_a', true);
select set_config('test.hc_org_b', :'hc_org_b', true);
select set_config('test.hc_br_bole', :'hc_br_bole', true);
select set_config('test.hc_br_yeka', :'hc_br_yeka', true);
select set_config('test.hc_br_other', :'hc_br_other', true);
select set_config('test.hc_tm_alpha', :'hc_tm_alpha', true);
select set_config('test.hc_tm_beta', :'hc_tm_beta', true);
select set_config('test.hc_prog', :'hc_prog', true);
select set_config('test.hc_bw', :'hc_bw', true);
select set_config('test.hc_fw', :'hc_fw', true);
select set_config('test.hc_bole_uid', :'hc_bole', true);

-- Seed athletes, consents, results, dev plan, and open event
do $$
declare
  v_oa uuid := current_setting('test.hc_org_a')::uuid;
  v_ob uuid := current_setting('test.hc_org_b')::uuid;
  v_bb uuid := current_setting('test.hc_br_bole')::uuid;
  v_by uuid := current_setting('test.hc_br_yeka')::uuid;
  v_bo uuid := current_setting('test.hc_br_other')::uuid;
  v_ta uuid := current_setting('test.hc_tm_alpha')::uuid;
  v_tb uuid := current_setting('test.hc_tm_beta')::uuid;
  v_hc uuid := current_setting('test.hc_bole_uid')::uuid;
  v_ath uuid;
  v_enr uuid;
  v_plan uuid;
  i integer;
begin
  -- Bole Branch: 4 athletes total
  --   1..2: U15, Team Alpha, paired (baseline + followup)
  --   3:    U17, Team Beta, paired (baseline + followup)
  --   4:    U17, Team Beta, NO results (missing baseline)
  for i in 1..4 loop
    insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, sex, identity_status, photo_ref)
      values ('AMS-HCB-' || i, 'BoleHC' || i, 'T', 'M',
              case when i <= 2 then date '2012-02-15' else date '2010-08-15' end,
              'male', 'verified', 'photos/hcb' || i || '.jpg')
      returning id into v_ath;
    insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status)
      values (v_oa, v_ath, v_ath, 'active') returning id into v_enr;
    insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary)
      values (v_oa, v_enr, v_bb, true);
    insert into ams_private.enrolment_teams (organization_id, enrolment_id, team_id)
      values (v_oa, v_enr, case when i <= 2 then v_ta else v_tb end);
    insert into ams_private.consent_records (organization_id, athlete_id, purpose, status, method, authorized_by_name, wording_version, recorded_by)
      values (v_oa, v_ath, 'assessment', 'granted', 'in_person_guardian', 'Guardian', 'consent/hcb' || i || '.pdf', v_hc);

    if i <= 3 then
      insert into ams_private.performance_results
        (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified, verified_at, report_eligible)
        values
          (v_oa, v_ath, v_enr, current_date - 30, 'sprint_hc_test', 'time', 3.70 + (i * 0.02), 's', 'timing_gate', true, now(), true),
          (v_oa, v_ath, v_enr, current_date - 3,  'sprint_hc_test', 'time', 3.45 + (i * 0.02), 's', 'timing_gate', true, now(), true);
    end if;

    if i = 1 then
      perform set_config('test.hc_ath_bole', v_ath::text, true);
      insert into ams_private.development_plans (organization_id, enrolment_id, athlete_id, strengths, improvement_areas, recommendations, updated_by)
        values (v_oa, v_enr, v_ath, 'Acceleration', 'Top speed', 'Sprint mechanics', v_hc)
        returning id into v_plan;
      insert into ams_private.development_objectives
        (organization_id, enrolment_id, athlete_id, plan_id, priority, protocol_code, metric_code, method, target_value, unit, responsible_coach_id, review_period, retest_date, status, created_by)
        values (v_oa, v_enr, v_ath, v_plan, 'high', 'sprint_hc_test', 'time', 'timing_gate', 3.35, 's', v_hc, '6w', current_date + 30, 'active', v_hc);
    end if;
  end loop;

  -- Open assessment event in Bole Branch (Team Alpha)
  insert into ams_private.assessment_events (organization_id, branch_id, team_id, title, lead_user_id, status, created_by)
    values (v_oa, v_bb, v_ta, 'Bole Open Event', v_hc, 'open', v_hc)
    returning id into v_plan;
  perform set_config('test.hc_open_event_id', v_plan::text, true);

  -- Yeka Sibling Branch: 3 athletes with paired results (must NEVER leak to hc_bole!)
  for i in 1..3 loop
    insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, sex, identity_status, photo_ref)
      values ('AMS-HCY-' || i, 'YekaHC' || i, 'T', 'M', date '2010-05-10', 'male', 'verified', 'photos/hcy' || i || '.jpg')
      returning id into v_ath;
    insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status)
      values (v_oa, v_ath, v_ath, 'active') returning id into v_enr;
    insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary)
      values (v_oa, v_enr, v_by, true);
    insert into ams_private.consent_records (organization_id, athlete_id, purpose, status, method, authorized_by_name, wording_version, recorded_by)
      values (v_oa, v_ath, 'assessment', 'granted', 'in_person_guardian', 'Guardian', 'consent/hcy' || i || '.pdf', v_hc);
    insert into ams_private.performance_results
      (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified, verified_at, report_eligible)
      values
        (v_oa, v_ath, v_enr, current_date - 30, 'sprint_hc_test', 'time', 3.20, 's', 'timing_gate', true, now(), true),
        (v_oa, v_ath, v_enr, current_date - 3,  'sprint_hc_test', 'time', 3.05, 's', 'timing_gate', true, now(), true);
    if i = 1 then perform set_config('test.hc_ath_yeka', v_ath::text, true); end if;
  end loop;

  -- Foreign Org: 2 athletes with paired results (must NEVER leak to hc_bole!)
  for i in 1..2 loop
    insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, sex, identity_status, photo_ref)
      values ('AMS-HCO-' || i, 'ForeignHC' || i, 'T', 'M', date '2010-05-10', 'male', 'verified', 'photos/hco' || i || '.jpg')
      returning id into v_ath;
    insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status)
      values (v_ob, v_ath, v_ath, 'active') returning id into v_enr;
    insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary)
      values (v_ob, v_enr, v_bo, true);
    insert into ams_private.consent_records (organization_id, athlete_id, purpose, status, method, authorized_by_name, wording_version, recorded_by)
      values (v_ob, v_ath, 'assessment', 'granted', 'in_person_guardian', 'Guardian', 'consent/hco' || i || '.pdf', v_hc);
    insert into ams_private.performance_results
      (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified, verified_at, report_eligible)
      values
        (v_ob, v_ath, v_enr, current_date - 30, 'sprint_hc_test', 'time', 3.15, 's', 'timing_gate', true, now(), true),
        (v_ob, v_ath, v_enr, current_date - 3,  'sprint_hc_test', 'time', 3.00, 's', 'timing_gate', true, now(), true);
  end loop;
end $$;

-- Programme Lead creates cycle & freezes snapshot (total = 3 Bole + 3 Yeka + 2 Foreign = 8 pairs)
set local role authenticated;
select set_config('request.jwt.claim.sub', :'hc_pl', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
do $$
declare
  v_cyc jsonb;
  v_snap jsonb;
begin
  v_cyc := public.programme_snapshot_command(jsonb_build_object(
    'operation', 'create_cycle',
    'programme_id', current_setting('test.hc_prog'),
    'cycle_label', 'HC Cycle 2026',
    'baseline_window_id', current_setting('test.hc_bw'),
    'followup_window_id', current_setting('test.hc_fw'),
    'protocol_code', 'sprint_hc_test',
    'metric_code', 'time',
    'method', 'timing_gate',
    'higher_is_better', false
  ));
  v_snap := public.programme_snapshot_command(jsonb_build_object(
    'operation', 'freeze_snapshot',
    'cycle_id', v_cyc->>'cycle_id'
  ));
  assert (v_snap->>'paired_athletes')::int = 8;
  perform set_config('test.hc_cycle_id', v_cyc->>'cycle_id', true);
  perform set_config('test.hc_snap_id', v_snap->>'snapshot_id', true);
end $$;
reset role;

-- 1. Head Coach (hc_bole): Squad Outlook, Read-Only Athletes, Read-Only Squad Snapshots
set local role authenticated;
select set_config('request.jwt.claim.sub', :'hc_bole', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
declare
  v_oa uuid := current_setting('test.hc_org_a')::uuid;
  v_ob uuid := current_setting('test.hc_org_b')::uuid;
  v_by uuid := current_setting('test.hc_br_yeka')::uuid;
  v_ab uuid := current_setting('test.hc_ath_bole')::uuid;
  v_ay uuid := current_setting('test.hc_ath_yeka')::uuid;
  v_snap_id uuid := current_setting('test.hc_snap_id')::uuid;
  kpis jsonb;
  rank jsonb;
  dumb jsonb;
  funn jsonb;
  quad jsonb;
  sl jsonb;
  zprof jsonb;
  roster jsonb;
  prof jsonb;
  snaps jsonb;
  snap1 jsonb;
begin
  -- 1a. executive_kpis strictly scoped to Bole (4 athletes, 6 assessments, 1 dev plan, 1 open event + 1 missing baseline = 2)
  kpis := public.system_outlook_command('executive_kpis', jsonb_build_object('organization_id', v_oa));
  assert jsonb_array_length(kpis->'kpis') = 4;
  assert (kpis->'kpis'->0->>'key') = 'squad_athletes_coverage';
  assert (kpis->'kpis'->0->>'value')::int = 4;
  assert (kpis->'kpis'->1->>'key') = 'squad_assessments_retest';
  assert (kpis->'kpis'->1->>'value')::int = 6;
  assert (kpis->'kpis'->2->>'key') = 'active_dev_plans';
  assert (kpis->'kpis'->2->>'value')::int = 1;
  assert (kpis->'kpis'->3->>'key') = 'squad_actions';
  assert (kpis->'kpis'->3->>'value')::int = 2;
  assert jsonb_array_length(kpis->'filters'->'branches') = 1;

  assert (public.system_outlook_command('executive_kpis',jsonb_build_object(
    'organization_id',v_oa,'team_id',current_setting('test.hc_tm_alpha')))->'kpis'->0->>'value')::int=2;
  -- 1b. benchmark_ranking, paired_dumbbell, coverage_funnel group by cohort with low_sample = true, suppressed = false
  rank := public.system_outlook_command('benchmark_ranking', jsonb_build_object('organization_id', v_oa, 'protocol_code', 'sprint_hc_test', 'method', 'timing_gate'));
  assert jsonb_array_length(rank->'rows') = 2; -- U15 (n=2) and U17 (n=1)
  assert (rank->'rows'->0->>'group_type') = 'cohort';
  assert (rank->'rows'->0->>'suppressed')::boolean = false;
  assert (rank->'rows'->0->>'low_sample')::boolean = true;
  assert (select sum((r->>'n_tested')::int) from jsonb_array_elements(rank->'rows') r) = 3;

  dumb := public.system_outlook_command('paired_dumbbell', jsonb_build_object('organization_id', v_oa, 'protocol_code', 'sprint_hc_test', 'method', 'timing_gate'));
  assert (dumb->'rows'->0->>'group_type') = 'cohort';
  assert (dumb->'rows'->0->>'low_sample')::boolean = true;
  assert (select sum((r->>'n_paired')::int) from jsonb_array_elements(dumb->'rows') r) = 3;

  funn := public.system_outlook_command('coverage_funnel', jsonb_build_object('organization_id', v_oa, 'protocol_code', 'sprint_hc_test'));
  assert (funn->'rows'->0->>'group_type') = 'cohort';
  assert (select sum((r->>'n_registered')::int) from jsonb_array_elements(funn->'rows') r) = 4;

  -- 1c. Talent ID scoped to Bole only, preserves birth_quarter Q1-Q4, and logs head_coach audit
  quad := public.system_outlook_command('talent_quadrant', jsonb_build_object('organization_id', v_oa, 'protocol_code', 'sprint_hc_test', 'method', 'timing_gate', 'include_identities', true));
  assert jsonb_array_length(quad->'points') = 3;
  assert (quad->'points'->0->>'birth_quarter') in ('Q1','Q2','Q3','Q4');

  sl := public.system_outlook_command('talent_shortlist', jsonb_build_object('organization_id', v_oa, 'protocol_code', 'sprint_hc_test', 'method', 'timing_gate', 'include_identities', true));
  assert (sl->>'total_count')::int = 3;

  zprof := public.system_outlook_command('athlete_zscore_profile', jsonb_build_object('organization_id', v_oa, 'athlete_id', v_ab, 'include_identities', true));
  assert (zprof->'athlete'->>'athlete_id')::uuid = v_ab;

  -- 1d. Strict isolation denials: sibling branch, foreign org, sibling athlete, programme-only actions
  begin
    perform public.system_outlook_command('executive_kpis', jsonb_build_object('organization_id', v_oa, 'branch_id', v_by));
    raise exception 'head_coach queried sibling branch';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.system_outlook_command('executive_kpis', jsonb_build_object('organization_id', v_ob));
    raise exception 'head_coach queried foreign org';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.system_outlook_command('athlete_zscore_profile', jsonb_build_object('organization_id', v_oa, 'athlete_id', v_ay));
    raise exception 'head_coach read sibling athlete zscore profile';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.system_outlook_command('enrolled_organizations', '{}'::jsonb);
    raise exception 'head_coach accessed enrolled_organizations';
  exception when sqlstate 'PT403' then null; end;

  -- 2. Default read-only athlete roster & profile access (without register_athletes)
  roster := public.athlete_registry_command(jsonb_build_object('operation', 'list_roster', 'organization_id', v_oa));
  assert jsonb_array_length(roster->'athletes') = 4;

  prof := public.athlete_profile_command(jsonb_build_object('operation', 'get_profile', 'organization_id', v_oa, 'athlete_id', v_ab));
  assert (prof->>'athlete_id')::uuid = v_ab;

  -- Sibling-branch athlete profile denied
  begin
    perform public.athlete_profile_command(jsonb_build_object('operation', 'get_profile', 'organization_id', v_oa, 'athlete_id', v_ay));
    raise exception 'head_coach read sibling athlete profile';
  exception when sqlstate 'PT403' then null; end;

  -- Athlete registration & profile mutations denied without register_athletes
  begin
    perform public.athlete_registry_command(jsonb_build_object(
      'operation', 'register', 'organization_id', v_oa,
      'given_name', 'No', 'father_name', 'Perm', 'grandfather_name', 'Coach',
      'date_of_birth', '2012-01-01', 'photo_ref', 'photos/nope.jpg'
    ));
    raise exception 'head_coach registered athlete without register_athletes';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.athlete_profile_command(jsonb_build_object(
      'operation', 'upsert_guardian', 'organization_id', v_oa, 'athlete_id', v_ab,
      'full_name', 'Blocked Guardian', 'relationship', 'mother', 'phone', '+251900000000'
    ));
    raise exception 'head_coach mutated guardian without register_athletes';
  exception when sqlstate 'PT403' then null; end;

  -- 3. Squad-scoped read-only programme_snapshot_command
  snaps := public.programme_snapshot_command(jsonb_build_object('operation', 'list_cycles_and_snapshots', 'organization_id', v_oa));
  assert (snaps->>'scope') = 'squad';
  assert jsonb_array_length(snaps->'cycles') = 1;
  assert (snaps->'cycles'->0->'snapshots'->0->'squad_metrics'->>'paired_athletes')::int = 3;
  assert jsonb_array_length(snaps->'cycles'->0->'snapshots'->0->'district_metrics') = 1;
  assert (snaps->'cycles'->0->'snapshots'->0->'district_metrics'->0->>'district') = 'Bole';

  snap1 := public.programme_snapshot_command(jsonb_build_object('operation', 'get_snapshot', 'organization_id', v_oa, 'snapshot_id', v_snap_id));
  assert (public.programme_snapshot_command(jsonb_build_object('operation','get_snapshot',
    'organization_id',v_oa,'snapshot_id',v_snap_id,'team_id',current_setting('test.hc_tm_alpha')))
    ->'squad_metrics'->>'paired_athletes')::int=2;
  assert (snap1->>'scope') = 'squad';
  assert (snap1->'squad_metrics'->>'paired_athletes')::int = 3;
  assert jsonb_array_length(snap1->'district_metrics') = 1;

  -- Programme snapshot, privacy, template, and release mutations MUST fail with PT403
  begin
    perform public.programme_snapshot_command(jsonb_build_object(
      'operation', 'freeze_snapshot', 'cycle_id', current_setting('test.hc_cycle_id')
    ));
    raise exception 'head_coach froze snapshot';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.government_privacy_command(jsonb_build_object(
      'operation', 'evaluate_snapshot_release', 'snapshot_id', v_snap_id
    ));
    raise exception 'head_coach accessed government_privacy_command';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.programme_release_command(jsonb_build_object(
      'operation', 'approve_release', 'snapshot_id', v_snap_id
    ));
    raise exception 'head_coach approved programme release';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.report_export_command(jsonb_build_object(
      'operation', 'save_template', 'organization_id', v_oa,
      'title', 'Unauthorized Template', 'template_kind', 'programme_summary'
    ));
    raise exception 'head_coach created report template';
  exception when sqlstate 'PT403' then null; end;
end $$;
reset role;

-- A second assignment at Yeka/Beta must not authorize Bole/Beta.
insert into ams_private.staff_assignments(user_id,organization_id,branch_id,team_id,role,actions)
values (:'hc_team_a',:'hc_org_a',:'hc_br_yeka',:'hc_tm_beta','head_coach','{entry}');
insert into ams_private.assessment_events(organization_id,branch_id,team_id,title,lead_user_id,created_by)
values (:'hc_org_a',:'hc_br_bole',:'hc_tm_beta','Other team',:'hc_bole',:'hc_bole');
-- 4. Team-scoped Head Coach (hc_team_a): sees ONLY Team Alpha (2 athletes), NOT Team Beta
set local role authenticated;
select set_config('request.jwt.claim.sub', :'hc_team_a', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
declare
  v_oa uuid := current_setting('test.hc_org_a')::uuid;
  kpis jsonb;
  snaps jsonb;
begin
  kpis := public.system_outlook_command('executive_kpis', jsonb_build_object('organization_id', v_oa));
  assert (kpis->'kpis'->0->>'value')::int = 2; -- only Team Alpha's 2 athletes
  assert (kpis->'action_queue'->0->>'count')::int=1;
  assert jsonb_array_length(public.athlete_registry_command(jsonb_build_object(
    'operation','list_roster','organization_id',v_oa))->'athletes')=2;

  snaps := public.programme_snapshot_command(jsonb_build_object('operation', 'list_cycles_and_snapshots', 'organization_id', v_oa));
  assert (snaps->'cycles'->0->'snapshots'->0->'squad_metrics'->>'paired_athletes')::int = 2;
end $$;
reset role;

-- Verify named_talent_id_access audit entries were recorded for head_coach
do $$
declare
  v_cnt integer;
begin
  select count(*)::int into v_cnt
    from ams_private.audit_logs
   where event_type = 'named_talent_id_access'
     and actor_id = current_setting('test.hc_bole_uid')::uuid
     and metadata->>'role' = 'head_coach';
  assert v_cnt >= 3;
end $$;

-- Use real version IDs so permissions, not missing targets, determine each result.
insert into ams_private.protocols(scope,organization_id,category,name_en,name_am)
values ('local',:'hc_org_a','speed','Coach local','Local'),
       ('shared',null,'speed','Coach shared','Shared'),
       ('local',:'hc_org_b','speed','Coach foreign','Foreign');
insert into ams_private.protocol_versions(protocol_id,version_number,status,purpose,apparatus,measurement_method,
  scoring_rule,improvement_direction,designated_metric,instructions_en,instructions_am)
select id,1,'published','Speed','Gates','timing_gate','best_overall','lower_is_better','time','Run','Run'
from ams_private.protocols where name_en in ('Coach local','Coach shared','Coach foreign');
insert into ams_private.protocol_versions(protocol_id,version_number,status,purpose,apparatus,measurement_method,
  scoring_rule,improvement_direction,designated_metric,instructions_en,instructions_am)
select id,2,'draft','Speed','Gates','timing_gate','best_overall','lower_is_better','time','Run','Run'
from ams_private.protocols where name_en='Coach local' returning id as draft_version \gset
select set_config('test.pc_draft',:'draft_version',true);
update ams_private.assessment_events set lead_user_id=:'pc_bole'
where id=current_setting('test.hc_open_event_id')::uuid;

-- 5. Performance Coach (pc_bole) Access Verification (Final Role 6/6)
set local role authenticated;
select set_config('request.jwt.claim.sub', :'pc_bole', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
declare
  v_oa uuid := current_setting('test.hc_org_a')::uuid;
  v_ab uuid := current_setting('test.hc_ath_bole')::uuid;
  v_ay uuid := current_setting('test.hc_ath_yeka')::uuid;
  v_ev uuid := current_setting('test.hc_open_event_id')::uuid;
  roster jsonb;
  prof jsonb;
  cat jsonb;
begin
  -- 5a. Default read-only athlete roster & profile access for assigned branch
  roster := public.athlete_registry_command(jsonb_build_object('operation', 'list_roster', 'organization_id', v_oa));
  assert jsonb_array_length(roster->'athletes') = 4;

  prof := public.athlete_profile_command(jsonb_build_object('operation', 'get_profile', 'organization_id', v_oa, 'athlete_id', v_ab));
  assert (prof->>'athlete_id')::uuid = v_ab;

  -- Sibling-branch athlete profile denied
  begin
    perform public.athlete_profile_command(jsonb_build_object('operation', 'get_profile', 'organization_id', v_oa, 'athlete_id', v_ay));
    raise exception 'performance_coach read sibling athlete profile';
  exception when sqlstate 'PT403' then null; end;

  -- Athlete registration & profile mutations denied without register_athletes
  begin
    perform public.athlete_registry_command(jsonb_build_object(
      'operation', 'register', 'organization_id', v_oa,
      'given_name', 'No', 'father_name', 'Perm', 'grandfather_name', 'PC',
      'date_of_birth', '2012-01-01', 'photo_ref', 'photos/nope.jpg'
    ));
    raise exception 'performance_coach registered athlete without register_athletes';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.athlete_profile_command(jsonb_build_object(
      'operation', 'upsert_health_context', 'organization_id', v_oa, 'athlete_id', v_ab,
      'height_cm', 170
    ));
    raise exception 'performance_coach mutated health context without register_athletes';
  exception when sqlstate 'PT403' then null; end;

  -- 5b. Read-only protocol catalogue succeeds; create_local_draft denied
  cat := public.protocol_library_command(jsonb_build_object('operation', 'list_catalogue', 'organization_id', v_oa));
  assert cat->'versions' @> '[{"name_en":"Coach local","status":"published"},{"name_en":"Coach shared","status":"published"}]';
  assert not cat->'versions' @> '[{"name_en":"Coach foreign"}]';
  assert not cat->'versions' @> '[{"status":"draft"}]';
  begin
    perform public.roster_import_command(jsonb_build_object('operation','stage_batch','organization_id',v_oa,
      'request_id',gen_random_uuid(),'rows','[]'::jsonb));
    raise exception 'performance coach staged an unauthorized import';
  exception when sqlstate 'PT403' then null; end;
  begin
    perform public.transfer_command(jsonb_build_object('operation','request_transfer','to_organization_id',v_oa,
      'athlete_id',v_ab,'request_id',gen_random_uuid()));
    raise exception 'performance coach requested a transfer';
  exception when sqlstate 'PT403' then null; end;
  begin
    perform public.retention_command(jsonb_build_object('operation','schedule_deletion','organization_id',v_oa,
      'target_id',v_ab,'target_table','athletes'));
    raise exception 'performance coach scheduled deletion';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.protocol_library_command(jsonb_build_object(
      'operation', 'create_local_draft', 'organization_id', v_oa,
      'name_en', 'Blocked Local Proto', 'scoring_rule', 'best_overall',
      'improvement_direction', 'lower_is_better', 'designated_metric', 'time'
    ));
    raise exception 'performance_coach created local protocol draft';
  exception when sqlstate 'PT403' then null; end;

  -- 5c. Strict scope boundaries: denied system_outlook_command, programme_snapshot_command, audit_log_command, finalize_event
  begin
    perform public.system_outlook_command('executive_kpis', jsonb_build_object('organization_id', v_oa));
    raise exception 'performance_coach accessed system_outlook_command';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.programme_snapshot_command(jsonb_build_object('operation', 'list_cycles_and_snapshots', 'organization_id', v_oa));
    raise exception 'performance_coach accessed programme_snapshot_command';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.audit_log_command('list_events', jsonb_build_object('organization_id', v_oa));
    raise exception 'performance_coach accessed audit_log_command';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.event_finalization_command(jsonb_build_object('operation', 'finalize_event', 'event_id', v_ev,'request_id',gen_random_uuid()));
    raise exception 'performance_coach finalized event without finalize override';
  exception when sqlstate 'PT403' then null; end;
end $$;
reset role;

-- An unscoped finalize override allows event finalization as designated
-- lead. It cannot confer protocol editing or report-template rights.
update ams_private.staff_assignments set branch_id=null,actions='{entry,finalize}' where user_id=:'pc_bole';
set local role authenticated;
do $$
declare
  op text;
  org uuid:=current_setting('test.hc_org_a')::uuid;
begin
  foreach op in array array['create_local_draft','edit_draft','publish_version'] loop
    begin
      perform public.protocol_library_command(jsonb_build_object('operation',op,'organization_id',org,
        'version_id',current_setting('test.pc_draft')));
      raise exception 'finalize override allowed %',op;
    exception when sqlstate 'PT403' then null; end;
  end loop;
  perform public.event_finalization_command(jsonb_build_object('operation','finalize_event',
    'event_id',current_setting('test.hc_open_event_id'),'request_id',gen_random_uuid()));
  assert not has_function_privilege('authenticated','ams_private.protocol_library_command(jsonb)','execute');
  assert not has_function_privilege('authenticated','ams_private.roster_import_command(jsonb)','execute');
  assert not has_function_privilege('authenticated','ams_private.report_export_command(jsonb)','execute');
end $$;
reset role;
select pg_temp.check_access((select not override_used from ams_private.event_finalization_receipts
  where event_id=current_setting('test.hc_open_event_id')::uuid));
select pg_temp.check_access((select status='finalized' from ams_private.assessment_events
  where id=current_setting('test.hc_open_event_id')::uuid));
rollback to head_coach_outlook;
