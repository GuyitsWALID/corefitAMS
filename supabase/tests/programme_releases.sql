-- Stage 8.4 tests: release approval with frozen inputs & privacy-evaluated payload,
-- immutability after source score corrections, mandatory replacement reason, and
-- replacement version superseding v1 while preserving v1 intact (P84).
savepoint stage8_4;

select pg_temp.check_access(not has_function_privilege('anon', 'public.programme_release_command(jsonb)', 'execute'));
select pg_temp.check_access(has_function_privilege('authenticated', 'public.programme_release_command(jsonb)', 'execute'));
select pg_temp.check_access(not has_function_privilege('authenticated', 'ams_private.protect_released_reports()', 'execute'));
select pg_temp.check_access(not has_function_privilege('authenticated', 'ams_private.protect_released_snapshots()', 'execute'));

insert into auth.users (id, email, email_confirmed_at) values
  (gen_random_uuid(), 's84-lead@example.invalid', now()),
  (gen_random_uuid(), 's84-adm@example.invalid', now());

select id as s84_lead from auth.users where email = 's84-lead@example.invalid' \gset
select id as s84_adm from auth.users where email = 's84-adm@example.invalid' \gset

insert into auth.sessions (id, user_id) values (:'s84_lead', :'s84_lead'), (:'s84_adm', :'s84_adm');
insert into auth.mfa_factors (user_id, status, factor_type) values (:'s84_lead', 'verified', 'totp');

select gen_random_uuid() as s84_prog \gset
\if :{?scoped_programmes}
insert into ams_private.programmes(id,name) values (:'s84_prog','Test programme');
\endif
insert into ams_private.platform_assignments (user_id, role, programme_id)
  values (:'s84_lead', 'programme_lead', :'s84_prog');

insert into ams_private.organizations (name, org_type) values ('Release Club', 'academy') returning id as s84_org \gset
insert into ams_private.branches (organization_id, name, district) values (:'s84_org', 'Bole Rel', 'Bole') returning id as b84 \gset
update ams_private.organizations set default_branch_id = :'b84' where id = :'s84_org';
insert into ams_private.programme_participants (programme_id, organization_id, active)
  values (:'s84_prog', :'s84_org', true);

insert into ams_private.programme_windows (programme_id, title, starts_on, ends_on, status, created_by)
  values (:'s84_prog', 'R Base', date '2026-01-01', date '2026-01-31', 'published', :'s84_lead') returning id as w84_b \gset
insert into ams_private.programme_windows (programme_id, title, starts_on, ends_on, status, created_by)
  values (:'s84_prog', 'R Foll', date '2026-03-01', date '2026-03-31', 'published', :'s84_lead') returning id as w84_f \gset

select set_config('test.s84_org', :'s84_org', true);
select set_config('test.s84_adm', :'s84_adm', true);
select set_config('test.b84', :'b84', true);

-- Seed 10 paired athletes with improvements 0.20s (first 6) and 0.30s (last 4) -> median = 0.20s
do $$
declare
  v_org uuid := current_setting('test.s84_org')::uuid;
  v_adm uuid := current_setting('test.s84_adm')::uuid;
  v_br uuid := current_setting('test.b84')::uuid;
  v_ath uuid;
  v_enr uuid;
  v_foll_id uuid;
  i integer;
begin
  for i in 1..10 loop
    insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
      values ('AMS-P84-' || i, 'R' || i, 'F', 'G', date '2009-06-01', 'verified', 'photos/r' || i || '.jpg') returning id into v_ath;
    insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status)
      values (v_org, v_ath, v_ath, 'active') returning id into v_enr;
    insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary, starts_at)
      values (v_org, v_enr, v_br, true, timestamptz '2026-01-01 00:00:00+00');
    insert into ams_private.consent_records (organization_id, athlete_id, purpose, status, method, authorized_by_name, wording_version, recorded_by)
      values (v_org, v_ath, 'assessment', 'granted', 'in_person_guardian', 'P', 'v1', v_adm);
    insert into ams_private.performance_results
      (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified, verified_at, report_eligible)
      values (v_org, v_ath, v_enr, date '2026-01-15', 'sprint_20m', 'time', 3.50, 's', 'timing_gate', true, now(), true);
    insert into ams_private.performance_results
      (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified, verified_at, report_eligible)
      values (v_org, v_ath, v_enr, date '2026-03-15', 'sprint_20m', 'time', case when i <= 6 then 3.30 else 3.20 end, 's', 'timing_gate', true, now(), true)
      returning id into v_foll_id;
    if i in (5, 6) then
      perform set_config('test.corr_ath_' || i, v_ath::text, true);
      perform set_config('test.corr_enr_' || i, v_enr::text, true);
      perform set_config('test.corr_res_' || i, v_foll_id::text, true);
    end if;
  end loop;
end $$;

set local role authenticated;
select set_config('request.jwt.claim.sub', :'s84_lead', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);

select public.programme_snapshot_command(jsonb_build_object(
  'operation', 'create_cycle',
  'programme_id', :'s84_prog',
  'cycle_label', '2026 Release Cycle',
  'baseline_window_id', :'w84_b',
  'followup_window_id', :'w84_f',
  'protocol_code', 'sprint_20m', 'metric_code', 'time', 'method', 'timing_gate'
))->>'cycle_id' as c84_id \gset

select public.programme_snapshot_command(jsonb_build_object(
  'operation', 'freeze_snapshot',
  'cycle_id', :'c84_id'
))->>'snapshot_id' as snap1_id \gset

select public.programme_release_command(jsonb_build_object(
  'operation', 'approve_release',
  'snapshot_id', :'snap1_id',
  'approval_note', 'Approved for initial Q1 city publication'
))->>'release_id' as rel1_id \gset

select set_config('test.c84_id', :'c84_id', true);
select set_config('test.snap1_id', :'snap1_id', true);
select set_config('test.rel1_id', :'rel1_id', true);

reset role;

-- Correct two source follow-up scores (athletes 5 and 6 corrected from 3.30 -> 3.20, shifting city median from 0.20 -> 0.30!)
update ams_private.performance_results
   set is_reversed = true
 where id in (current_setting('test.corr_res_5')::uuid, current_setting('test.corr_res_6')::uuid);

insert into ams_private.performance_results
  (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified, verified_at, report_eligible)
  values
    (:'s84_org', current_setting('test.corr_ath_5')::uuid, current_setting('test.corr_enr_5')::uuid, date '2026-03-15', 'sprint_20m', 'time', 3.20, 's', 'timing_gate', true, now(), true),
    (:'s84_org', current_setting('test.corr_ath_6')::uuid, current_setting('test.corr_enr_6')::uuid, date '2026-03-15', 'sprint_20m', 'time', 3.20, 's', 'timing_gate', true, now(), true);

-- Original release v1 & snapshot v1 cannot be mutated or deleted
do $$ begin
  begin
    delete from ams_private.programme_report_releases where id = current_setting('test.rel1_id')::uuid;
    raise exception 'deleting released report should fail';
  exception when sqlstate 'PT409' then null; end;

  begin
    update ams_private.programme_report_snapshots
       set city_metrics = '{}'::jsonb
     where id = current_setting('test.snap1_id')::uuid;
    raise exception 'mutating released snapshot should fail';
  exception when sqlstate 'PT409' then null; end;
end $$;

-- Freeze Snapshot v2 and issue Replacement Release v2 while preserving v1 intact (P84)
set local role authenticated;
select set_config('request.jwt.claim.sub', :'s84_lead', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);

do $$
declare
  s2 jsonb;
  r1_before jsonb;
  r2 jsonb;
  r1_after jsonb;
  lst jsonb;
  v_rel1 uuid := current_setting('test.rel1_id')::uuid;
begin
  -- Confirm v1 is completely unaffected by the source score correction
  r1_before := public.programme_release_command(jsonb_build_object('operation', 'get_release', 'release_id', v_rel1));
  assert (r1_before->'release_payload'->'city'->'paired'->>'median_improvement')::numeric = 0.2;

  s2 := public.programme_snapshot_command(jsonb_build_object(
    'operation', 'freeze_snapshot',
    'cycle_id', current_setting('test.c84_id')::uuid
  ));

  -- Replacement release WITHOUT replacement_reason must fail
  begin
    perform public.programme_release_command(jsonb_build_object(
      'operation', 'approve_release',
      'snapshot_id', (s2->>'snapshot_id')::uuid,
      'approval_note', 'Re-release'
    ));
    raise exception 'replacement release without reason should fail';
  exception when sqlstate 'PT422' then null; end;

  -- Replacement release WITH replacement_reason succeeds
  r2 := public.programme_release_command(jsonb_build_object(
    'operation', 'approve_release',
    'snapshot_id', (s2->>'snapshot_id')::uuid,
    'approval_note', 'Approved revised Q1 city publication',
    'replacement_reason', 'Two verified timing gate follow-up corrections approved post-v1'
  ));
  assert (r2->>'release_version')::int = 2;
  assert r2->>'status' = 'released';
  assert (r2->>'supersedes_release_id')::uuid = v_rel1;
  assert (r2->'release_payload'->'city'->'paired'->>'median_improvement')::numeric = 0.3;
  assert (r2->'frozen_inputs'->>'pairs_sha256') <> (r1_before->'frozen_inputs'->>'pairs_sha256');

  -- v1 is now superseded but its original frozen payload (0.20) is preserved intact!
  r1_after := public.programme_release_command(jsonb_build_object('operation', 'get_release', 'release_id', v_rel1));
  assert r1_after->>'status' = 'superseded';
  assert (r1_after->'release_payload'->'city'->'paired'->>'median_improvement')::numeric = 0.2;

  lst := public.programme_release_command(jsonb_build_object('operation', 'list_releases', 'cycle_id', current_setting('test.c84_id')::uuid));
  assert jsonb_array_length(lst->'releases') = 2;
end $$;

reset role;
\if :{?scoped_programmes}
\ir programme_access.sql
\endif
rollback to savepoint stage8_4;
release savepoint stage8_4;
