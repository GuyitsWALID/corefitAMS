-- Branch Manager Outlook & Read-Only Branch Staff tests:
-- Strict branch isolation, cohort/age-band grouping for branch_manager and
-- single-branch org_admin, branch-scoped Talent ID audit, sibling-branch and
-- cross-org denial, read-only branch staff listing, and mutation rejection.
savepoint branch_manager_outlook;

insert into auth.users (id, email, email_confirmed_at) values
  (gen_random_uuid(), 'bm-multi-adm@example.invalid', now()),
  (gen_random_uuid(), 'bm-bole-mgr@example.invalid', now()),
  (gen_random_uuid(), 'bm-bole-coach@example.invalid', now()),
  (gen_random_uuid(), 'bm-yeka-coach@example.invalid', now()),
  (gen_random_uuid(), 'bm-single-adm@example.invalid', now());

select id as bm_adm from auth.users where email = 'bm-multi-adm@example.invalid' \gset
select id as bm_bole from auth.users where email = 'bm-bole-mgr@example.invalid' \gset
select id as bm_c_bole from auth.users where email = 'bm-bole-coach@example.invalid' \gset
select id as bm_c_yeka from auth.users where email = 'bm-yeka-coach@example.invalid' \gset
select id as bm_s_adm from auth.users where email = 'bm-single-adm@example.invalid' \gset

insert into auth.sessions (id, user_id) values
  (:'bm_adm', :'bm_adm'), (:'bm_bole', :'bm_bole'), (:'bm_c_bole', :'bm_c_bole'),
  (:'bm_c_yeka', :'bm_c_yeka'), (:'bm_s_adm', :'bm_s_adm');

insert into ams_private.organizations (name, org_type) values ('Multi-Branch Club', 'academy') returning id as org_multi \gset
insert into ams_private.organizations (name, org_type) values ('Single-Branch Club', 'academy') returning id as org_single \gset

insert into ams_private.branches (organization_id, name, district) values (:'org_multi', 'Bole Branch', 'Bole') returning id as br_m_bole \gset
insert into ams_private.branches (organization_id, name, district) values (:'org_multi', 'Yeka Branch', 'Yeka') returning id as br_m_yeka \gset
insert into ams_private.branches (organization_id, name, district) values (:'org_single', 'Only Branch', 'Kirkos') returning id as br_s_only \gset
update ams_private.organizations set default_branch_id = :'br_m_bole' where id = :'org_multi';
update ams_private.organizations set default_branch_id = :'br_s_only' where id = :'org_single';

insert into ams_private.staff_assignments (user_id, organization_id, role, actions) values
  (:'bm_adm', :'org_multi', 'organization_administrator', array['entry','finalize','register_athletes','manage_invitations']),
  (:'bm_s_adm', :'org_single', 'organization_administrator', array['entry','finalize','register_athletes','manage_invitations']);
insert into ams_private.staff_assignments (user_id, organization_id, branch_id, role, actions) values
  (:'bm_bole', :'org_multi', :'br_m_bole', 'branch_manager', array['entry']),
  (:'bm_c_yeka', :'org_multi', :'br_m_yeka', 'performance_coach', array['entry']);
insert into ams_private.staff_assignments (user_id, organization_id, branch_id, role, actions)
  values (:'bm_c_bole', :'org_multi', :'br_m_bole', 'performance_coach', array['entry'])
  returning id as bole_coach_asgn \gset

select set_config('test.bm_org_multi', :'org_multi', true);
select set_config('test.bm_org_single', :'org_single', true);
select set_config('test.bm_br_bole', :'br_m_bole', true);
select set_config('test.bm_br_yeka', :'br_m_yeka', true);
select set_config('test.bm_br_single', :'br_s_only', true);
select set_config('test.bm_coach_asgn', :'bole_coach_asgn', true);

-- Seed Bole: 3 U15 + 2 U17 athletes; Yeka: 4 U17 athletes; Single-Branch Org: 4 U17 athletes
do $$
declare
  v_om uuid := current_setting('test.bm_org_multi')::uuid;
  v_os uuid := current_setting('test.bm_org_single')::uuid;
  v_bb uuid := current_setting('test.bm_br_bole')::uuid;
  v_by uuid := current_setting('test.bm_br_yeka')::uuid;
  v_bs uuid := current_setting('test.bm_br_single')::uuid;
  v_ath uuid;
  v_enr uuid;
  i integer;
begin
  -- Bole: 3 U15 (born 2012-03-01) + 2 U17 (born 2010-03-01)
  for i in 1..5 loop
    insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, sex, identity_status, photo_ref)
      values ('AMS-BMB-' || i, 'BoleAth' || i, 'T', 'M', case when i <= 3 then date '2012-03-01' else date '2010-03-01' end, 'male', 'verified', 'photos/bmb' || i || '.jpg')
      returning id into v_ath;
    insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status)
      values (v_om, v_ath, v_ath, 'active') returning id into v_enr;
    insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary)
      values (v_om, v_enr, v_bb, true);
    insert into ams_private.performance_results
      (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified, verified_at)
      values
        (v_om, v_ath, v_enr, current_date - 30, 'sprint_bm_test', 'time', 3.60 + (i * 0.02), 's', 'timing_gate', true, now()),
        (v_om, v_ath, v_enr, current_date - 3,  'sprint_bm_test', 'time', 3.40 + (i * 0.02), 's', 'timing_gate', true, now());
    if i = 1 then perform set_config('test.bm_ath_bole', v_ath::text, true); end if;
  end loop;

  -- Yeka sibling branch: 4 U17 athletes (must NEVER leak to bm_bole!)
  for i in 1..4 loop
    insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, sex, identity_status, photo_ref)
      values ('AMS-BMY-' || i, 'YekaAth' || i, 'T', 'M', date '2010-03-01', 'male', 'verified', 'photos/bmy' || i || '.jpg')
      returning id into v_ath;
    insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status)
      values (v_om, v_ath, v_ath, 'active') returning id into v_enr;
    insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary)
      values (v_om, v_enr, v_by, true);
    insert into ams_private.performance_results
      (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified, verified_at)
      values (v_om, v_ath, v_enr, current_date - 3, 'sprint_bm_test', 'time', 3.10, 's', 'timing_gate', true, now());
    if i = 1 then perform set_config('test.bm_ath_yeka', v_ath::text, true); end if;
  end loop;

  -- Single-Branch Org: 4 U17 athletes
  for i in 1..4 loop
    insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, sex, identity_status, photo_ref)
      values ('AMS-BMS-' || i, 'SingleAth' || i, 'T', 'M', date '2010-03-01', 'male', 'verified', 'photos/bms' || i || '.jpg')
      returning id into v_ath;
    insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status)
      values (v_os, v_ath, v_ath, 'active') returning id into v_enr;
    insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary)
      values (v_os, v_enr, v_bs, true);
    insert into ams_private.performance_results
      (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified, verified_at)
      values (v_os, v_ath, v_enr, current_date - 3, 'sprint_bm_test', 'time', 3.35 + (i * 0.01), 's', 'timing_gate', true, now());
  end loop;
end $$;

-- 1. Branch Manager (bm_bole): strict branch isolation, cohort grouping, read-only branch staff
set local role authenticated;
select set_config('request.jwt.claim.sub', :'bm_bole', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
declare
  v_om uuid := current_setting('test.bm_org_multi')::uuid;
  v_os uuid := current_setting('test.bm_org_single')::uuid;
  v_by uuid := current_setting('test.bm_br_yeka')::uuid;
  kpis jsonb;
  rank jsonb;
  dumb jsonb;
  fun jsonb;
  quad jsonb;
  staff jsonb;
begin
  kpis := public.system_outlook_command('executive_kpis');
  -- Sees ONLY Bole's 5 athletes and 2 branch staff (bm_bole + bm_c_bole)
  assert (kpis->'kpis'->0->>'value')::int = 5;
  assert (kpis->'kpis'->2->>'value')::int = 2;

  -- Cohort grouping: 2 age bands (U15 and U17), group_type='cohort', suppressed=false, low_sample=true
  rank := public.system_outlook_command('benchmark_ranking', jsonb_build_object(
    'protocol_id', 'sprint_bm_test', 'method_family', 'timing_gate'
  ));
  assert jsonb_array_length(rank->'rows') = 2;
  assert (rank->'rows'->0->>'group_type') = 'cohort';
  assert (rank->'rows'->0->>'suppressed')::boolean = false;
  assert (rank->'rows'->0->>'low_sample')::boolean = true;

  dumb := public.system_outlook_command('paired_dumbbell', jsonb_build_object(
    'protocol_id', 'sprint_bm_test', 'method_family', 'timing_gate'
  ));
  assert jsonb_array_length(dumb->'rows') = 2;
  assert (dumb->'rows'->0->>'group_type') = 'cohort';

  fun := public.system_outlook_command('coverage_funnel');
  assert jsonb_array_length(fun->'rows') = 2;
  assert (fun->'rows'->0->>'group_type') = 'cohort';

  -- Branch-scoped Talent ID: ONLY Bole's 5 athletes, audited when include_identities=true
  quad := public.system_outlook_command('talent_quadrant', jsonb_build_object(
    'protocol_id', 'sprint_bm_test', 'method_family', 'timing_gate', 'include_identities', true
  ));
  assert jsonb_array_length(quad->'points') = 5;
  assert not (quad::text like '%YekaAth%');

  -- Sibling branch Yeka DENIED (PT403)
  begin
    perform public.system_outlook_command('executive_kpis', jsonb_build_object('branch_id', v_by));
    raise exception 'branch manager should be denied sibling branch';
  exception when sqlstate 'PT403' then null; end;

  -- Yeka athlete profile DENIED (PT403)
  begin
    perform public.system_outlook_command('athlete_zscore_profile', jsonb_build_object(
      'athlete_id', current_setting('test.bm_ath_yeka')::uuid
    ));
    raise exception 'branch manager should be denied sibling branch athlete';
  exception when sqlstate 'PT403' then null; end;

  -- Other org DENIED (PT403)
  begin
    perform public.system_outlook_command('executive_kpis', jsonb_build_object('organization_id', v_os));
    raise exception 'branch manager should be denied other org';
  exception when sqlstate 'PT403' then null; end;

  -- Read-only Branch Staff: sees ONLY Bole's 2 staff rows (never Yeka coach or org admin)
  staff := public.staff_permission_command(jsonb_build_object(
    'operation', 'list_assignments', 'organization_id', v_om
  ));
  assert jsonb_array_length(staff->'assignments') = 2;
  assert not (staff::text like '%yeka%');
  assert not (staff::text like '%multi-adm%');

  -- Mutations strictly DENIED for branch_manager (PT403)
  begin
    perform public.staff_permission_command(jsonb_build_object(
      'operation', 'set_actions', 'assignment_id', current_setting('test.bm_coach_asgn')::uuid,
      'actions', jsonb_build_array('entry', 'finalize')
    ));
    raise exception 'branch manager should not mutate staff actions';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.staff_permission_command(jsonb_build_object(
      'operation', 'revoke_assignment', 'assignment_id', current_setting('test.bm_coach_asgn')::uuid
    ));
    raise exception 'branch manager should not revoke staff assignment';
  exception when sqlstate 'PT403' then null; end;
end $$;

-- 2. Single-branch Org Admin auto-groups benchmark_ranking by cohort!
select set_config('request.jwt.claim.sub', :'bm_s_adm', true);
do $$
declare
  rank_s jsonb;
begin
  rank_s := public.system_outlook_command('benchmark_ranking', jsonb_build_object(
    'organization_id', current_setting('test.bm_org_single')::uuid,
    'protocol_id', 'sprint_bm_test', 'method_family', 'timing_gate'
  ));
  assert jsonb_array_length(rank_s->'rows') = 1;
  assert (rank_s->'rows'->0->>'group_type') = 'cohort';
  assert (rank_s->'rows'->0->>'suppressed')::boolean = false;
  assert (rank_s->'rows'->0->>'low_sample')::boolean = true;
end $$;

reset role;
rollback to savepoint branch_manager_outlook;
release savepoint branch_manager_outlook;
