-- Stage 8.1 tests: frozen baseline district attribution (Bole -> Yeka + Cycle 2 reset),
-- eligibility filtering, citywide 1-pair-per-athlete deduplication, and city median
-- computed directly from individual pairs (P06, P20, P21, P22, P84).
savepoint stage8_1;

select pg_temp.check_access(not has_function_privilege('anon', 'public.programme_snapshot_command(jsonb)', 'execute'));
select pg_temp.check_access(has_function_privilege('authenticated', 'public.programme_snapshot_command(jsonb)', 'execute'));
select pg_temp.check_access(not has_function_privilege('authenticated', 'ams_private.protect_frozen_report_pairs()', 'execute'));

insert into auth.users (id, email, email_confirmed_at) values
  (gen_random_uuid(), 's81-lead@example.invalid', now()),
  (gen_random_uuid(), 's81-adm@example.invalid', now());

select id as s81_lead from auth.users where email = 's81-lead@example.invalid' \gset
select id as s81_adm from auth.users where email = 's81-adm@example.invalid' \gset

insert into auth.sessions (id, user_id) values (:'s81_lead', :'s81_lead'), (:'s81_adm', :'s81_adm');
insert into auth.mfa_factors (user_id, status, factor_type) values (:'s81_lead', 'verified', 'totp');

select gen_random_uuid() as s81_prog \gset
insert into ams_private.platform_assignments (user_id, role, programme_id)
  values (:'s81_lead', 'programme_lead', :'s81_prog');

insert into ams_private.organizations (name, org_type) values ('City Club 1', 'academy') returning id as s81_org1 \gset
insert into ams_private.organizations (name, org_type) values ('City Club 2', 'academy') returning id as s81_org2 \gset
insert into ams_private.organizations (name, org_type) values ('Non-Part Club', 'academy') returning id as s81_org_np \gset

insert into ams_private.branches (organization_id, name, district) values (:'s81_org1', 'Bole Campus', 'Bole') returning id as br_bole \gset
insert into ams_private.branches (organization_id, name, district) values (:'s81_org1', 'Yeka Campus', 'Yeka') returning id as br_yeka \gset
insert into ams_private.branches (organization_id, name, district) values (:'s81_org2', 'Bole Annex', 'Bole') returning id as br_bole2 \gset
insert into ams_private.branches (organization_id, name, district) values (:'s81_org_np', 'Kirkos', 'Kirkos') returning id as br_np \gset
update ams_private.organizations set default_branch_id = :'br_bole' where id = :'s81_org1';
update ams_private.organizations set default_branch_id = :'br_bole2' where id = :'s81_org2';
update ams_private.organizations set default_branch_id = :'br_np' where id = :'s81_org_np';

insert into ams_private.staff_assignments (user_id, organization_id, role, actions)
  values (:'s81_adm', :'s81_org1', 'organization_administrator', array['entry','finalize']);

insert into ams_private.programme_participants (programme_id, organization_id, active)
  values (:'s81_prog', :'s81_org1', true), (:'s81_prog', :'s81_org2', true);

-- Windows for Cycle 1 (Jan & Mar 2026) and Cycle 2 (May & Jul 2026)
insert into ams_private.programme_windows (programme_id, title, starts_on, ends_on, status, created_by)
  values (:'s81_prog', 'C1 Base', date '2026-01-01', date '2026-01-31', 'published', :'s81_lead') returning id as w_c1_b \gset
insert into ams_private.programme_windows (programme_id, title, starts_on, ends_on, status, created_by)
  values (:'s81_prog', 'C1 Foll', date '2026-03-01', date '2026-03-31', 'published', :'s81_lead') returning id as w_c1_f \gset
insert into ams_private.programme_windows (programme_id, title, starts_on, ends_on, status, created_by)
  values (:'s81_prog', 'C2 Base', date '2026-05-01', date '2026-05-31', 'published', :'s81_lead') returning id as w_c2_b \gset
insert into ams_private.programme_windows (programme_id, title, starts_on, ends_on, status, created_by)
  values (:'s81_prog', 'C2 Foll', date '2026-07-01', date '2026-07-31', 'published', :'s81_lead') returning id as w_c2_f \gset

-- Athlete 1: Starts in Bole (Jan), moves to Yeka (Feb 15), follow-up in Mar, Cycle 2 in May/Jul.
-- Also enrolled in Org 2 to test citywide deduplication (must count ONCE!).
insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
  values ('AMS-S81-1', 'Abel', 'T', 'M', date '2009-01-10', 'verified', 'photos/s81-1.jpg') returning id as a1 \gset
insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status)
  values (:'s81_org1', :'a1', :'a1', 'active') returning id as e1 \gset
insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary, starts_at, ends_at)
  values (:'s81_org1', :'e1', :'br_bole', true, timestamptz '2026-01-01 08:00:00+00', timestamptz '2026-02-15 08:00:00+00'),
         (:'s81_org1', :'e1', :'br_yeka', true, timestamptz '2026-02-15 08:00:00+00', null);

-- Duplicate enrolment in Org 2 for Athlete 1
insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status)
  values (:'s81_org2', :'a1', :'a1', 'active') returning id as e1_dup \gset
insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary, starts_at)
  values (:'s81_org2', :'e1_dup', :'br_bole2', true, timestamptz '2026-01-01 08:00:00+00');

-- Consent granted for Athlete 1 in both orgs
insert into ams_private.consent_records (organization_id, athlete_id, purpose, status, method, authorized_by_name, wording_version, recorded_by)
  values (:'s81_org1', :'a1', 'assessment', 'granted', 'in_person_guardian', 'Parent 1', 'v1', :'s81_adm'),
         (:'s81_org2', :'a1', 'assessment', 'granted', 'in_person_guardian', 'Parent 1', 'v1', :'s81_adm');

-- Athlete 1 Cycle 1: 3.50 -> 3.40 (improvement = 0.10s) + duplicate result in Org 2
-- Athlete 1 Cycle 2: 3.40 -> 3.25 (improvement = 0.15s)
insert into ams_private.performance_results
  (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified, verified_at, report_eligible)
  values
    (:'s81_org1', :'a1', :'e1', date '2026-01-15', 'sprint_20m', 'time', 3.50, 's', 'timing_gate', true, now(), true),
    (:'s81_org2', :'a1', :'e1_dup', date '2026-01-14', 'sprint_20m', 'time', 3.55, 's', 'timing_gate', true, now(), true),
    (:'s81_org1', :'a1', :'e1', date '2026-03-15', 'sprint_20m', 'time', 3.40, 's', 'timing_gate', true, now(), true),
    (:'s81_org1', :'a1', :'e1', date '2026-05-15', 'sprint_20m', 'time', 3.40, 's', 'timing_gate', true, now(), true),
    (:'s81_org1', :'a1', :'e1', date '2026-07-15', 'sprint_20m', 'time', 3.25, 's', 'timing_gate', true, now(), true);

-- Athletes 2, 3, 4 in Yeka with Cycle 1 improvements 0.40, 0.50, 0.60
-- (Individual pairs: {0.10, 0.40, 0.50, 0.60} -> City median = 0.45, NOT mean of district medians 0.30!)
insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
  values ('AMS-S81-2', 'Bini', 'T', 'M', date '2009-02-10', 'verified', 'photos/s81-2.jpg') returning id as a2 \gset
insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
  values ('AMS-S81-3', 'Chala', 'T', 'M', date '2009-03-10', 'verified', 'photos/s81-3.jpg') returning id as a3 \gset
insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
  values ('AMS-S81-4', 'Dagi', 'T', 'M', date '2009-04-10', 'verified', 'photos/s81-4.jpg') returning id as a4 \gset
-- Athlete 5: no consent (must be excluded!)
insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
  values ('AMS-S81-5', 'Elias', 'T', 'M', date '2009-05-10', 'verified', 'photos/s81-5.jpg') returning id as a5 \gset

insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status) values (:'s81_org1', :'a2', :'a2', 'active') returning id as e2 \gset
insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status) values (:'s81_org1', :'a3', :'a3', 'active') returning id as e3 \gset
insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status) values (:'s81_org1', :'a4', :'a4', 'active') returning id as e4 \gset
insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status) values (:'s81_org1', :'a5', :'a5', 'active') returning id as e5 \gset

insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary, starts_at) values
  (:'s81_org1', :'e2', :'br_yeka', true, timestamptz '2026-01-01 08:00:00+00'),
  (:'s81_org1', :'e3', :'br_yeka', true, timestamptz '2026-01-01 08:00:00+00'),
  (:'s81_org1', :'e4', :'br_yeka', true, timestamptz '2026-01-01 08:00:00+00'),
  (:'s81_org1', :'e5', :'br_yeka', true, timestamptz '2026-01-01 08:00:00+00');

insert into ams_private.consent_records (organization_id, athlete_id, purpose, status, method, authorized_by_name, wording_version, recorded_by) values
  (:'s81_org1', :'a2', 'assessment', 'granted', 'in_person_guardian', 'P2', 'v1', :'s81_adm'),
  (:'s81_org1', :'a3', 'assessment', 'granted', 'in_person_guardian', 'P3', 'v1', :'s81_adm'),
  (:'s81_org1', :'a4', 'assessment', 'granted', 'in_person_guardian', 'P4', 'v1', :'s81_adm');

insert into ams_private.performance_results
  (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified, verified_at, report_eligible)
  values
    (:'s81_org1', :'a2', :'e2', date '2026-01-15', 'sprint_20m', 'time', 3.60, 's', 'timing_gate', true, now(), true),
    (:'s81_org1', :'a2', :'e2', date '2026-03-15', 'sprint_20m', 'time', 3.20, 's', 'timing_gate', true, now(), true),
    (:'s81_org1', :'a3', :'e3', date '2026-01-15', 'sprint_20m', 'time', 3.70, 's', 'timing_gate', true, now(), true),
    (:'s81_org1', :'a3', :'e3', date '2026-03-15', 'sprint_20m', 'time', 3.20, 's', 'timing_gate', true, now(), true),
    (:'s81_org1', :'a4', :'e4', date '2026-01-15', 'sprint_20m', 'time', 3.80, 's', 'timing_gate', true, now(), true),
    (:'s81_org1', :'a4', :'e4', date '2026-03-15', 'sprint_20m', 'time', 3.20, 's', 'timing_gate', true, now(), true),
    -- Athlete 5 without consent (excluded)
    (:'s81_org1', :'a5', :'e5', date '2026-01-15', 'sprint_20m', 'time', 4.00, 's', 'timing_gate', true, now(), true),
    (:'s81_org1', :'a5', :'e5', date '2026-03-15', 'sprint_20m', 'time', 3.00, 's', 'timing_gate', true, now(), true);

select set_config('test.s81_prog', :'s81_prog', true);
select set_config('test.w_c1_b', :'w_c1_b', true);
select set_config('test.w_c1_f', :'w_c1_f', true);
select set_config('test.w_c2_b', :'w_c2_b', true);
select set_config('test.w_c2_f', :'w_c2_f', true);

-- Org admin denied
set local role authenticated;
select set_config('request.jwt.claim.sub', :'s81_adm', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$ begin
  begin
    perform public.programme_snapshot_command(jsonb_build_object(
      'operation', 'create_cycle',
      'programme_id', current_setting('test.s81_prog')::uuid,
      'cycle_label', 'Unauthorized',
      'baseline_window_id', current_setting('test.w_c1_b')::uuid,
      'followup_window_id', current_setting('test.w_c1_f')::uuid,
      'protocol_code', 'sprint_20m', 'metric_code', 'time', 'method', 'timing_gate'
    ));
    raise exception 'org admin should be denied';
  exception when sqlstate 'PT403' then null; end;
end $$;

-- Programme Lead at AAL2 creates Cycle 1 and Cycle 2 and freezes both snapshots
select set_config('request.jwt.claim.sub', :'s81_lead', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);

select public.programme_snapshot_command(jsonb_build_object(
  'operation', 'create_cycle',
  'programme_id', :'s81_prog',
  'cycle_label', '2026 Cycle 1',
  'baseline_window_id', :'w_c1_b',
  'followup_window_id', :'w_c1_f',
  'protocol_code', 'sprint_20m', 'metric_code', 'time', 'method', 'timing_gate',
  'higher_is_better', false
))->>'cycle_id' as c1_id \gset

select public.programme_snapshot_command(jsonb_build_object(
  'operation', 'create_cycle',
  'programme_id', :'s81_prog',
  'cycle_label', '2026 Cycle 2',
  'baseline_window_id', :'w_c2_b',
  'followup_window_id', :'w_c2_f',
  'protocol_code', 'sprint_20m', 'metric_code', 'time', 'method', 'timing_gate',
  'higher_is_better', false
))->>'cycle_id' as c2_id \gset

select set_config('test.c1_id', :'c1_id', true);
select set_config('test.c2_id', :'c2_id', true);

do $$
declare
  s1 jsonb;
  s2 jsonb;
begin
  s1 := public.programme_snapshot_command(jsonb_build_object(
    'operation', 'freeze_snapshot',
    'cycle_id', current_setting('test.c1_id')::uuid
  ));
  -- 4 deduplicated pairs (Athlete 1 counted once despite dual enrolment; Athlete 5 excluded for missing consent)
  assert (s1->>'paired_athletes')::int = 4;
  -- City median computed directly from individual pairs {0.10, 0.40, 0.50, 0.60} = 0.45 (NOT mean of district medians 0.30!)
  assert (s1->'city_metrics'->>'median_improvement')::numeric = 0.45;
  -- District breakdown: Bole has 1 (Athlete 1 attributed to baseline district Bole despite moving to Yeka!), Yeka has 3
  assert s1->'district_metrics' @> '[{"district":"Bole","paired_athletes":1,"median_improvement":0.1}]'::jsonb;
  assert s1->'district_metrics' @> '[{"district":"Yeka","paired_athletes":3,"median_improvement":0.5}]'::jsonb;

  perform set_config('test.snap1_id', s1->>'snapshot_id', true);

  -- Cycle 2 resets Athlete 1 baseline district to Yeka!
  s2 := public.programme_snapshot_command(jsonb_build_object(
    'operation', 'freeze_snapshot',
    'cycle_id', current_setting('test.c2_id')::uuid
  ));
  assert (s2->>'paired_athletes')::int = 1;
  assert s2->'district_metrics' @> '[{"district":"Yeka","paired_athletes":1,"median_improvement":0.15}]'::jsonb;
end $$;

reset role;

-- Frozen pairs are immutable
do $$ begin
  begin
    delete from ams_private.programme_report_pairs where snapshot_id = current_setting('test.snap1_id')::uuid;
    raise exception 'deleting frozen pairs should fail';
  exception when sqlstate 'PT409' then null; end;
end $$;

rollback to savepoint stage8_1;
release savepoint stage8_1;
