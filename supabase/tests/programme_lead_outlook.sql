-- Programme Lead Outlook tests: enrolled org scoping, >=10 cross-org suppression,
-- AAL2-audited named Talent ID, enrolled_organizations compliance, live programme
-- reports listing, empty-programme zero-leakage, and governance RPC denials.
savepoint programme_lead_outlook;

insert into auth.users (id, email, email_confirmed_at) values
  (gen_random_uuid(), 'pl-out-1@example.invalid', now()),
  (gen_random_uuid(), 'pl-out-empty@example.invalid', now());

select id as pl_lead from auth.users where email = 'pl-out-1@example.invalid' \gset
select id as pl_empty from auth.users where email = 'pl-out-empty@example.invalid' \gset

insert into auth.sessions (id, user_id) values (:'pl_lead', :'pl_lead'), (:'pl_empty', :'pl_empty');
insert into auth.mfa_factors (user_id, status, factor_type) values
  (:'pl_lead', 'verified', 'totp'), (:'pl_empty', 'verified', 'totp');

insert into ams_private.programmes (name, description) values ('Addis Youth 2026', 'Citywide programme') returning id as prog_main \gset
insert into ams_private.programmes (name, description) values ('Empty Programme', 'No orgs yet') returning id as prog_empty \gset

insert into ams_private.platform_assignments (user_id, role, programme_id) values
  (:'pl_lead', 'programme_lead', :'prog_main'),
  (:'pl_empty', 'programme_lead', :'prog_empty');

insert into ams_private.organizations (name, org_type) values ('Enrolled Big Club', 'academy') returning id as org_big \gset
insert into ams_private.organizations (name, org_type) values ('Enrolled Small Club', 'academy') returning id as org_small \gset
insert into ams_private.organizations (name, org_type) values ('Non-Enrolled Outsider', 'academy') returning id as org_out \gset

insert into ams_private.branches (organization_id, name, district) values (:'org_big', 'Bole Big', 'Bole') returning id as br_big \gset
insert into ams_private.branches (organization_id, name, district) values (:'org_small', 'Yeka Small', 'Yeka') returning id as br_small \gset
insert into ams_private.branches (organization_id, name, district) values (:'org_out', 'Kirkos Out', 'Kirkos') returning id as br_out \gset
update ams_private.organizations set default_branch_id = :'br_big' where id = :'org_big';
update ams_private.organizations set default_branch_id = :'br_small' where id = :'org_small';
update ams_private.organizations set default_branch_id = :'br_out' where id = :'org_out';

-- Only org_big and org_small are enrolled in prog_main; org_out is NOT enrolled!
insert into ams_private.programme_participants (programme_id, organization_id, active) values
  (:'prog_main', :'org_big', true),
  (:'prog_main', :'org_small', true);

-- Seed 11 athletes in org_big, 5 in org_small, and 12 in org_out
select set_config('test.pl_org_big', :'org_big', true);
select set_config('test.pl_org_small', :'org_small', true);
select set_config('test.pl_org_out', :'org_out', true);
select set_config('test.pl_br_big', :'br_big', true);
select set_config('test.pl_br_small', :'br_small', true);
select set_config('test.pl_br_out', :'br_out', true);
select set_config('test.pl_prog_main', :'prog_main', true);

do $$
declare
  v_big uuid := current_setting('test.pl_org_big')::uuid;
  v_sml uuid := current_setting('test.pl_org_small')::uuid;
  v_out uuid := current_setting('test.pl_org_out')::uuid;
  v_bb uuid := current_setting('test.pl_br_big')::uuid;
  v_bs uuid := current_setting('test.pl_br_small')::uuid;
  v_bo uuid := current_setting('test.pl_br_out')::uuid;
  v_ath uuid;
  v_enr uuid;
  i integer;
begin
  for i in 1..11 loop
    insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, sex, identity_status, photo_ref)
      values ('AMS-PLB-' || i, 'Big' || i, 'Lead', 'Test', date '2009-03-10', 'male', 'verified', 'photos/plb' || i || '.jpg') returning id into v_ath;
    insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status)
      values (v_big, v_ath, v_ath, 'active') returning id into v_enr;
    insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary)
      values (v_big, v_enr, v_bb, true);
    insert into ams_private.performance_results
      (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified, verified_at)
      values
        (v_big, v_ath, v_enr, current_date - 30, 'sprint_pl_test', 'time', 3.55 + (i * 0.01), 's', 'timing_gate', true, now()),
        (v_big, v_ath, v_enr, current_date - 3,  'sprint_pl_test', 'time', 3.35 + (i * 0.01), 's', 'timing_gate', true, now());
    if i = 1 then perform set_config('test.pl_ath_big', v_ath::text, true); end if;
  end loop;

  for i in 1..5 loop
    insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, sex, identity_status, photo_ref)
      values ('AMS-PLS-' || i, 'Small' || i, 'Lead', 'Test', date '2009-09-10', 'male', 'verified', 'photos/pls' || i || '.jpg') returning id into v_ath;
    insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status)
      values (v_sml, v_ath, v_ath, 'active') returning id into v_enr;
    insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary)
      values (v_sml, v_enr, v_bs, true);
    insert into ams_private.performance_results
      (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified, verified_at)
      values
        (v_sml, v_ath, v_enr, current_date - 25, 'sprint_pl_test', 'time', 3.65, 's', 'timing_gate', true, now()),
        (v_sml, v_ath, v_enr, current_date - 2,  'sprint_pl_test', 'time', 3.45, 's', 'timing_gate', true, now());
  end loop;

  for i in 1..12 loop
    insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, sex, identity_status, photo_ref)
      values ('AMS-PLO-' || i, 'Out' || i, 'Lead', 'Test', date '2009-05-10', 'male', 'verified', 'photos/plo' || i || '.jpg') returning id into v_ath;
    insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status)
      values (v_out, v_ath, v_ath, 'active') returning id into v_enr;
    insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary)
      values (v_out, v_enr, v_bo, true);
    insert into ams_private.performance_results
      (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified, verified_at)
      values (v_out, v_ath, v_enr, current_date - 2, 'sprint_pl_test', 'time', 3.10, 's', 'timing_gate', true, now());
    if i = 1 then perform set_config('test.pl_ath_out', v_ath::text, true); end if;
  end loop;
end $$;

-- 1. Programme Lead at AAL1 DENIED
set local role authenticated;
select set_config('request.jwt.claim.sub', :'pl_lead', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$ begin
  begin
    perform public.system_outlook_command('executive_kpis');
    raise exception 'programme lead at AAL1 should be denied';
  exception when sqlstate 'PT403' then null; end;
end $$;

-- 2. Programme Lead at AAL2: enrolled scoping, >=10 suppression, AAL2-audited Talent ID, governance denials
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
do $$
declare
  v_big uuid := current_setting('test.pl_org_big')::uuid;
  v_sml uuid := current_setting('test.pl_org_small')::uuid;
  v_out uuid := current_setting('test.pl_org_out')::uuid;
  kpis jsonb;
  rank jsonb;
  r_big jsonb;
  r_sml jsonb;
  enr_orgs jsonb;
  quad jsonb;
  short jsonb;
  zprof jsonb;
  reps jsonb;
begin
  kpis := public.system_outlook_command('executive_kpis');
  -- 2 enrolled orgs, 16 athletes (11 + 5; excludes 12 from org_out!)
  assert (kpis->'kpis'->0->>'value')::int = 2;
  assert (kpis->'kpis'->1->>'value')::int = 16;

  -- Benchmark ranking: org_big (11) unsuppressed; org_small (5) SUPPRESSED; org_out ABSENT!
  rank := public.system_outlook_command('benchmark_ranking', jsonb_build_object(
    'protocol_id', 'sprint_pl_test', 'method_family', 'timing_gate'
  ));
  assert jsonb_array_length(rank->'rows') = 2;
  select elem into r_big from jsonb_array_elements(rank->'rows') elem where elem->>'group_id' = v_big::text;
  select elem into r_sml from jsonb_array_elements(rank->'rows') elem where elem->>'group_id' = v_sml::text;
  assert (r_big->>'suppressed')::boolean = false;
  assert (r_sml->>'suppressed')::boolean = true;
  assert r_sml->'value' = 'null'::jsonb;

  -- Enrolled organizations view
  enr_orgs := public.system_outlook_command('enrolled_organizations');
  assert jsonb_array_length(enr_orgs->'rows') = 2;
  assert (enr_orgs->'rows'->0->>'status') = 'on_track';

  -- Passing non-enrolled org_out DENIED (PT403)
  begin
    perform public.system_outlook_command('executive_kpis', jsonb_build_object('organization_id', v_out));
    raise exception 'programme lead should be denied non-enrolled org';
  exception when sqlstate 'PT403' then null; end;

  -- Athlete profile in non-enrolled org_out DENIED (PT403)
  begin
    perform public.system_outlook_command('athlete_zscore_profile', jsonb_build_object(
      'athlete_id', current_setting('test.pl_ath_out')::uuid
    ));
    raise exception 'programme lead should be denied non-enrolled athlete';
  exception when sqlstate 'PT403' then null; end;

  if to_regprocedure('ams_private.selected_programme(jsonb)') is not null then
    for i in 1..6 loop
      begin
        perform public.system_outlook_command(
          (array['talent_quadrant','talent_shortlist','athlete_zscore_profile'])[1+(i-1)%3],
          jsonb_build_object('protocol_id','sprint_pl_test','athlete_id',current_setting('test.pl_ath_big'),
                             'include_identities',i>3));
        raise exception 'individual view accepted';
      exception when sqlstate 'PT403' then null; end;
    end loop;
  else
  -- Historical AAL2-audited named Talent ID across enrolled orgs (16 athletes, zero from org_out)
  quad := public.system_outlook_command('talent_quadrant', jsonb_build_object(
    'protocol_id', 'sprint_pl_test', 'method_family', 'timing_gate', 'include_identities', true
  ));
  assert jsonb_array_length(quad->'points') = 16;
  assert not ((quad->'points'->0->>'display_name') like 'Athlete #%');

  short := public.system_outlook_command('talent_shortlist', jsonb_build_object(
    'protocol_id', 'sprint_pl_test', 'method_family', 'timing_gate', 'include_identities', true
  ));
  assert (short->>'total_count')::int = 16;

  zprof := public.system_outlook_command('athlete_zscore_profile', jsonb_build_object(
    'athlete_id', current_setting('test.pl_ath_big')::uuid, 'include_identities', true
  ));
  assert zprof->'athlete'->>'birth_quarter' = 'Q1';

  end if;

  -- Live programme reports listing works via both RPCs
  reps := public.programme_snapshot_command(jsonb_build_object('operation', 'list_cycles_and_snapshots'));
  assert reps ? 'cycles';

  -- Governance RPCs MUST deny Programme Lead (PT403)
  begin
    perform public.platform_user_command('list_users');
    raise exception 'programme lead should be denied platform_user_command';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.system_health_command('overview');
    raise exception 'programme lead should be denied system_health_command';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.audit_log_command('list_events');
    raise exception 'programme lead should be denied audit_log_command';
  exception when sqlstate 'PT403' then null; end;
end $$;

-- 3. Programme Lead with ZERO enrolled organizations gets clean empty results (zero leakage!)
select set_config('request.jwt.claim.sub', :'pl_empty', true);
do $$
declare
  ek jsonb;
  eo jsonb;
begin
  ek := public.system_outlook_command('executive_kpis');
  assert (ek->'kpis'->0->>'value')::int = 0;
  assert (ek->'kpis'->1->>'value')::int = 0;
  eo := public.system_outlook_command('enrolled_organizations');
  assert jsonb_array_length(eo->'rows') = 0;
end $$;

reset role;

-- Verify named Talent ID audit events were logged for pl_lead
select pg_temp.check_access((
  select count(*) from ams_private.audit_logs
   where actor_id = :'pl_lead' and event_type = 'named_talent_id_access'
) = case when to_regprocedure('ams_private.selected_programme(jsonb)') is null then 3 else 0 end);

rollback to savepoint programme_lead_outlook;
release savepoint programme_lead_outlook;
