-- Stage 9.1 tests: category-specific retention policies, temporary export removal,
-- verified ID evidence purge respecting holds, restoration before expiry, and
-- permanent purge after expiry (P48, P49, P70).
savepoint stage9_1;

select pg_temp.check_access(not has_function_privilege('anon', 'public.retention_command(jsonb)', 'execute'));
select pg_temp.check_access(has_function_privilege('authenticated', 'public.retention_command(jsonb)', 'execute'));

insert into auth.users (id, email, email_confirmed_at) values
  (gen_random_uuid(), 's91-sys@example.invalid', now()),
  (gen_random_uuid(), 's91-adm@example.invalid', now());

select id as s91_sys from auth.users where email = 's91-sys@example.invalid' \gset
select id as s91_adm from auth.users where email = 's91-adm@example.invalid' \gset

insert into auth.sessions (id, user_id) values (:'s91_sys', :'s91_sys'), (:'s91_adm', :'s91_adm');
insert into auth.mfa_factors (user_id, status, factor_type) values (:'s91_sys', 'verified', 'totp');
insert into ams_private.platform_assignments (user_id, role) values (:'s91_sys', 'system_administrator');

insert into ams_private.organizations (name, org_type) values ('Retention Org', 'academy') returning id as s91_org \gset
insert into ams_private.branches (organization_id, name) values (:'s91_org', 'Main Ret') returning id as s91_br \gset
update ams_private.organizations set default_branch_id = :'s91_br' where id = :'s91_org';
insert into ams_private.staff_assignments (user_id, organization_id, role, actions)
  values (:'s91_adm', :'s91_org', 'organization_administrator', array['entry','finalize']);

insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
  values ('AMS-S91-1', 'Hana', 'T', 'B', date '2009-01-01', 'verified', 'photos/s91.jpg') returning id as s91_ath \gset
insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status)
  values (:'s91_org', :'s91_ath', :'s91_ath', 'active') returning id as s91_enr \gset
insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary)
  values (:'s91_org', :'s91_enr', :'s91_br', true);

-- Seed expired temp export + future non-expired temp export
insert into ams_private.report_exports
  (organization_id, enrolment_id, branch_id, format, included_sections, payload_manifest, generated_by, expires_at)
  values
    (:'s91_org', :'s91_enr', :'s91_br', 'pdf', array['profile'], '{}'::jsonb, :'s91_adm', now() - interval '2 days'),
    (:'s91_org', :'s91_enr', :'s91_br', 'xlsx', array['profile'], '{}'::jsonb, :'s91_adm', now() + interval '100 days');

-- Seed two verified government_id evidence files: one unheld, one under active legal hold
insert into ams_private.evidence_files
  (organization_id, athlete_id, evidence_kind, file_ref, is_current, verification_status, verified_by, verified_at, hold_active, hold_basis)
  values
    (:'s91_org', :'s91_ath', 'government_id', 'private/id_unheld.jpg', false, 'verified', :'s91_adm', now() - interval '1 day', false, null)
  returning id as ev_unheld \gset
insert into ams_private.evidence_files
  (organization_id, athlete_id, evidence_kind, file_ref, is_current, verification_status, verified_by, verified_at, hold_active, hold_basis, hold_placed_by, hold_placed_at)
  values
    (:'s91_org', :'s91_ath', 'government_id', 'private/id_held.jpg', false, 'verified', :'s91_adm', now() - interval '1 day', true, 'Age audit hold', :'s91_adm', now())
  returning id as ev_held \gset

-- Org admin schedules 3 deletions, places hold on 1, restores 1 before expiry
set local role authenticated;
select set_config('request.jwt.claim.sub', :'s91_adm', true);
select set_config('test.claims', '{"aal":"aal1"}', true);

select public.retention_command(jsonb_build_object(
  'operation', 'schedule_deletion', 'organization_id', :'s91_org',
  'category', 'soft_deleted_records', 'target_table', 'development_plans', 'target_id', gen_random_uuid()
))->>'queue_id' as q_restore \gset

select public.retention_command(jsonb_build_object(
  'operation', 'schedule_deletion', 'organization_id', :'s91_org',
  'category', 'soft_deleted_records', 'target_table', 'development_plans', 'target_id', gen_random_uuid()
))->>'queue_id' as q_purge \gset

select public.retention_command(jsonb_build_object(
  'operation', 'schedule_deletion', 'organization_id', :'s91_org',
  'category', 'soft_deleted_records', 'target_table', 'development_plans', 'target_id', gen_random_uuid()
))->>'queue_id' as q_held \gset

select set_config('test.q_restore', :'q_restore', true);
select set_config('test.q_purge', :'q_purge', true);
select set_config('test.q_held', :'q_held', true);

do $$
declare
  res jsonb;
begin
  perform public.retention_command(jsonb_build_object(
    'operation', 'set_legal_hold', 'queue_id', current_setting('test.q_held')::uuid,
    'hold_active', true, 'hold_reason', 'Pending compliance review'
  ));

  -- Restore before expiry succeeds
  res := public.retention_command(jsonb_build_object(
    'operation', 'restore_item', 'queue_id', current_setting('test.q_restore')::uuid
  ));
  assert res->>'status' = 'restored';

  -- Org admin cannot run_cleanup
  begin
    perform public.retention_command(jsonb_build_object('operation', 'run_cleanup'));
    raise exception 'org admin should not run_cleanup';
  exception when sqlstate 'PT403' then null; end;
end $$;

-- Sysadmin at AAL2 runs cleanup at now() + 40 days
select set_config('request.jwt.claim.sub', :'s91_sys', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
do $$
declare
  cln jsonb;
  future_ts timestamptz := now() + interval '40 days';
begin
  cln := public.retention_command(jsonb_build_object(
    'operation', 'run_cleanup',
    'as_of', future_ts
  ));
  assert (cln->>'temp_exports_removed')::int = 1;
  assert (cln->>'evidence_purged')::int = 1;
  assert (cln->>'queue_items_purged')::int = 1;
  assert (cln->>'queue_items_held')::int = 1;

  -- Attempting to restore permanently purged item after expiry fails (PT410)
  begin
    perform public.retention_command(jsonb_build_object(
      'operation', 'restore_item',
      'queue_id', current_setting('test.q_purge')::uuid,
      'as_of', future_ts
    ));
    raise exception 'restoring purged item should fail';
  exception when sqlstate 'PT410' then null; end;
end $$;

reset role;

-- Confirm unheld evidence file_ref is nulled/purged while held evidence stays intact, and non-expired export stays
select pg_temp.check_access((select file_ref is null and purged_at is not null from ams_private.evidence_files where id = :'ev_unheld'));
select pg_temp.check_access((select file_ref = 'private/id_held.jpg' and purged_at is null from ams_private.evidence_files where id = :'ev_held'));
select pg_temp.check_access((select count(*) from ams_private.report_exports where organization_id = :'s91_org') = 1);

rollback to savepoint stage9_1;
release savepoint stage9_1;
