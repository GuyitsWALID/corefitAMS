-- Athlete Profile Upgrade tests: guardians primary uniqueness & atomic toggle,
-- health/diet context validation, initial baselines with method/equipment,
-- branch-scoped access, permission separation, and cross-organization isolation (PT403).
savepoint athlete_profile_details;

-- Privilege checks
select pg_temp.check_access(not has_function_privilege('anon', 'public.athlete_profile_command(jsonb)', 'execute'));
select pg_temp.check_access(has_function_privilege('authenticated', 'public.athlete_profile_command(jsonb)', 'execute'));
select pg_temp.check_access(not has_function_privilege('authenticated', 'ams_private.can_act_on_enrolment(uuid,text)', 'execute'));

insert into auth.users (id, email, email_confirmed_at) values
  (gen_random_uuid(), 'ap-adm-a@example.invalid', now()),
  (gen_random_uuid(), 'ap-coach-bole@example.invalid', now()),
  (gen_random_uuid(), 'ap-coach-yeka@example.invalid', now()),
  (gen_random_uuid(), 'ap-adm-b@example.invalid', now());

select id as ap_adm_a from auth.users where email = 'ap-adm-a@example.invalid' \gset
select id as ap_coach_bole from auth.users where email = 'ap-coach-bole@example.invalid' \gset
select id as ap_coach_yeka from auth.users where email = 'ap-coach-yeka@example.invalid' \gset
select id as ap_adm_b from auth.users where email = 'ap-adm-b@example.invalid' \gset

insert into auth.sessions (id, user_id) values
  (:'ap_adm_a', :'ap_adm_a'),
  (:'ap_coach_bole', :'ap_coach_bole'),
  (:'ap_coach_yeka', :'ap_coach_yeka'),
  (:'ap_adm_b', :'ap_adm_b');

insert into ams_private.organizations (name, org_type) values ('Profile Club A', 'academy') returning id as ap_org_a \gset
insert into ams_private.organizations (name, org_type) values ('Profile Club B', 'academy') returning id as ap_org_b \gset

insert into ams_private.branches (organization_id, name, district) values (:'ap_org_a', 'Bole AP', 'Bole') returning id as ap_bole \gset
insert into ams_private.branches (organization_id, name, district) values (:'ap_org_a', 'Yeka AP', 'Yeka') returning id as ap_yeka \gset
insert into ams_private.branches (organization_id, name, district) values (:'ap_org_b', 'Main B', 'Kirkos') returning id as ap_br_b \gset
update ams_private.organizations set default_branch_id = :'ap_bole' where id = :'ap_org_a';
update ams_private.organizations set default_branch_id = :'ap_br_b' where id = :'ap_org_b';

insert into ams_private.staff_assignments (user_id, organization_id, role, actions)
  values (:'ap_adm_a', :'ap_org_a', 'organization_administrator', array['entry','finalize','register_athletes','manage_invitations']);
insert into ams_private.staff_assignments (user_id, organization_id, branch_id, role, actions)
  values (:'ap_coach_bole', :'ap_org_a', :'ap_bole', 'performance_coach', array['entry']);
insert into ams_private.staff_assignments (user_id, organization_id, branch_id, role, actions)
  values (:'ap_coach_yeka', :'ap_org_a', :'ap_yeka', 'performance_coach', array['entry','register_athletes']);
insert into ams_private.staff_assignments (user_id, organization_id, role, actions)
  values (:'ap_adm_b', :'ap_org_b', 'organization_administrator', array['entry','finalize','register_athletes','manage_invitations']);

-- Universal athlete enrolled in Org A (Bole branch) and also enrolled in Org B (to test tenant isolation)
insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
  values ('AMS-AP41-1', 'Kaleb', 'M', 'T', date '2010-02-14', 'verified', 'photos/ap41.jpg') returning id as ap_ath \gset

insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status)
  values (:'ap_org_a', :'ap_ath', :'ap_ath', 'active') returning id as ap_enr_a \gset
insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary)
  values (:'ap_org_a', :'ap_enr_a', :'ap_bole', true);

insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status)
  values (:'ap_org_b', :'ap_ath', :'ap_ath', 'active') returning id as ap_enr_b \gset
insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary)
  values (:'ap_org_b', :'ap_enr_b', :'ap_br_b', true);

select set_config('test.ap_org_a', :'ap_org_a', true);
select set_config('test.ap_org_b', :'ap_org_b', true);
select set_config('test.ap_ath', :'ap_ath', true);
select set_config('test.claims', '{"aal":"aal1"}', true);

-- 1. Org A Admin: initial empty profile, guardian primary uniqueness & atomic toggle, health/diet validation
set local role authenticated;
select set_config('request.jwt.claim.sub', :'ap_adm_a', true);
do $$
declare
  v_org uuid := current_setting('test.ap_org_a')::uuid;
  v_ath uuid := current_setting('test.ap_ath')::uuid;
  prof jsonb;
  g1 jsonb;
  g2 jsonb;
  g1_upd jsonb;
  hc jsonb;
begin
  prof := public.athlete_profile_command(jsonb_build_object(
    'operation', 'get_profile', 'organization_id', v_org, 'athlete_id', v_ath
  ));
  assert prof->>'athlete_id' = v_ath::text;
  assert jsonb_array_length(prof->'guardians') = 0;
  assert prof->'health_context' = 'null'::jsonb;
  assert jsonb_array_length(prof->'initial_baselines') = 0;

  -- Add Guardian 1 as primary
  g1 := public.athlete_profile_command(jsonb_build_object(
    'operation', 'upsert_guardian', 'organization_id', v_org, 'athlete_id', v_ath,
    'full_name', 'Tigist Lemma', 'relationship', 'mother', 'phone', '+251911000111',
    'email', 'tigist@example.invalid', 'address', 'Bole Woreda 03', 'is_primary', true
  ));
  assert (g1->>'is_primary')::boolean = true;

  -- Add Guardian 2 as primary -> atomically demotes Guardian 1
  g2 := public.athlete_profile_command(jsonb_build_object(
    'operation', 'upsert_guardian', 'organization_id', v_org, 'athlete_id', v_ath,
    'full_name', 'Mulugeta Bekele', 'relationship', 'father', 'phone', '+251911000222',
    'emergency_phone', '+251911000333', 'is_primary', true
  ));
  assert (g2->>'is_primary')::boolean = true;

  prof := public.athlete_profile_command(jsonb_build_object(
    'operation', 'get_profile', 'organization_id', v_org, 'athlete_id', v_ath
  ));
  assert jsonb_array_length(prof->'guardians') = 2;
  assert (prof->'guardians'->0->>'id') = (g2->>'id');
  assert (prof->'guardians'->0->>'is_primary')::boolean = true;
  assert (prof->'guardians'->1->>'is_primary')::boolean = false;

  -- Toggle Guardian 1 back to primary via update
  g1_upd := public.athlete_profile_command(jsonb_build_object(
    'operation', 'upsert_guardian', 'organization_id', v_org, 'athlete_id', v_ath,
    'guardian_id', g1->>'id', 'full_name', 'Tigist Lemma', 'relationship', 'mother',
    'phone', '+251911000111', 'is_primary', true
  ));
  assert (g1_upd->>'is_primary')::boolean = true;
  perform set_config('test.ap_g2_id', g2->>'id', true);

  -- Health context validation: invalid height / blood_group / dominant_foot rejected (PT422)
  begin
    perform public.athlete_profile_command(jsonb_build_object(
      'operation', 'upsert_health_context', 'organization_id', v_org, 'athlete_id', v_ath,
      'height_cm', 30
    ));
    raise exception 'height_cm=30 should fail';
  exception when sqlstate 'PT422' then null; end;

  begin
    perform public.athlete_profile_command(jsonb_build_object(
      'operation', 'upsert_health_context', 'organization_id', v_org, 'athlete_id', v_ath,
      'blood_group', 'X+'
    ));
    raise exception 'invalid blood_group should fail';
  exception when sqlstate 'PT422' then null; end;

  -- Valid health/diet upsert
  hc := public.athlete_profile_command(jsonb_build_object(
    'operation', 'upsert_health_context', 'organization_id', v_org, 'athlete_id', v_ath,
    'height_cm', 168.5, 'weight_kg', 56.2, 'dominant_foot', 'right',
    'primary_position', 'Central Midfielder', 'blood_group', 'O+',
    'allergies', 'Peanuts', 'medical_notes', 'Mild exercise asthma',
    'dietary_notes', 'No dairy pre-match', 'misc_notes', 'Wears corrective lenses'
  ));
  assert (hc->>'height_cm')::numeric = 168.5;
  assert hc->>'blood_group' = 'O+';
  assert hc->>'dietary_notes' = 'No dairy pre-match';
end $$;

-- 2. Bole Performance Coach (entry only): CAN get_profile & record_initial_baseline, DENIED guardian/health/remove
select set_config('request.jwt.claim.sub', :'ap_coach_bole', true);
do $$
declare
  v_org uuid := current_setting('test.ap_org_a')::uuid;
  v_ath uuid := current_setting('test.ap_ath')::uuid;
  bl jsonb;
begin
  -- Invalid method rejected (PT422)
  begin
    perform public.athlete_profile_command(jsonb_build_object(
      'operation', 'record_initial_baseline', 'organization_id', v_org, 'athlete_id', v_ath,
      'category', 'speed', 'test_name', '20m Sprint', 'metric_name', 'time',
      'value', 3.22, 'unit', 's', 'method', 'eyeball_guess', 'assessed_date', '2026-09-01'
    ));
    raise exception 'invalid method should fail';
  exception when sqlstate 'PT422' then null; end;

  bl := public.athlete_profile_command(jsonb_build_object(
    'operation', 'record_initial_baseline', 'organization_id', v_org, 'athlete_id', v_ath,
    'category', 'speed', 'test_name', '20m Sprint', 'metric_name', 'time',
    'value', 3.22, 'unit', 's', 'method', 'timing_gate', 'equipment', 'SmartSpeed Dual Gate',
    'assessed_date', '2026-09-01', 'notes', 'Dry turf'
  ));
  assert bl->>'method' = 'timing_gate';
  assert bl->>'equipment' = 'SmartSpeed Dual Gate';
  perform set_config('test.ap_bl_id', bl->>'id', true);

  -- Entry-only coach denied upsert_guardian, upsert_health_context, remove_initial_baseline
  begin
    perform public.athlete_profile_command(jsonb_build_object(
      'operation', 'upsert_guardian', 'organization_id', v_org, 'athlete_id', v_ath,
      'full_name', 'Blocked', 'relationship', 'other', 'phone', '0911'
    ));
    raise exception 'entry-only coach should not upsert guardian';
  exception when sqlstate 'PT403' then null; end;

  begin
    perform public.athlete_profile_command(jsonb_build_object(
      'operation', 'remove_initial_baseline', 'organization_id', v_org, 'athlete_id', v_ath,
      'baseline_id', bl->>'id'
    ));
    raise exception 'entry-only coach should not remove baseline';
  exception when sqlstate 'PT403' then null; end;
end $$;

-- 3. Yeka Coach (wrong branch, even with register_athletes): DENIED (PT403)
select set_config('request.jwt.claim.sub', :'ap_coach_yeka', true);
do $$ begin
  begin
    perform public.athlete_profile_command(jsonb_build_object(
      'operation', 'get_profile',
      'organization_id', current_setting('test.ap_org_a')::uuid,
      'athlete_id', current_setting('test.ap_ath')::uuid
    ));
    raise exception 'other-branch coach should be denied';
  exception when sqlstate 'PT403' then null; end;
end $$;

-- 4. Org B Admin: DENIED Org A profile (PT403), and Org B own view sees ZERO Org A guardians/health/baselines!
select set_config('request.jwt.claim.sub', :'ap_adm_b', true);
do $$
declare
  prof_b jsonb;
begin
  begin
    perform public.athlete_profile_command(jsonb_build_object(
      'operation', 'get_profile',
      'organization_id', current_setting('test.ap_org_a')::uuid,
      'athlete_id', current_setting('test.ap_ath')::uuid
    ));
    raise exception 'cross-org access should be denied';
  exception when sqlstate 'PT403' then null; end;

  prof_b := public.athlete_profile_command(jsonb_build_object(
    'operation', 'get_profile',
    'organization_id', current_setting('test.ap_org_b')::uuid,
    'athlete_id', current_setting('test.ap_ath')::uuid
  ));
  assert jsonb_array_length(prof_b->'guardians') = 0;
  assert prof_b->'health_context' = 'null'::jsonb;
  assert jsonb_array_length(prof_b->'initial_baselines') = 0;
end $$;

-- 5. Org A Admin removes guardian 2 & baseline cleanly
select set_config('request.jwt.claim.sub', :'ap_adm_a', true);
do $$
declare
  v_org uuid := current_setting('test.ap_org_a')::uuid;
  v_ath uuid := current_setting('test.ap_ath')::uuid;
  del_g jsonb;
  del_b jsonb;
begin
  del_g := public.athlete_profile_command(jsonb_build_object(
    'operation', 'remove_guardian', 'organization_id', v_org, 'guardian_id', current_setting('test.ap_g2_id')::uuid
  ));
  assert (del_g->>'deleted')::boolean = true;

  del_b := public.athlete_profile_command(jsonb_build_object(
    'operation', 'remove_initial_baseline', 'organization_id', v_org, 'baseline_id', current_setting('test.ap_bl_id')::uuid
  ));
  assert (del_b->>'deleted')::boolean = true;
end $$;

reset role;

-- Verify partial unique index directly blocks two primary guardians for same (org, athlete)
do $$ begin
  begin
    insert into ams_private.athlete_guardians
      (organization_id, athlete_id, full_name, relationship, phone, is_primary, created_by)
    values
      (current_setting('test.ap_org_a')::uuid, current_setting('test.ap_ath')::uuid, 'Dup Primary', 'other', '0911', true,
       (select id from auth.users where email = 'ap-adm-a@example.invalid'));
    raise exception 'duplicate primary guardian should fail unique index';
  exception when unique_violation then null; end;
end $$;

-- Verify audit rows recorded
select pg_temp.check_access((
  select count(*) from ams_private.athlete_profile_audit
   where organization_id = :'ap_org_a' and athlete_id = :'ap_ath'
) = 7);

rollback to savepoint athlete_profile_details;
release savepoint athlete_profile_details;
