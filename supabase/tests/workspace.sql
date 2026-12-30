-- Empty local PostgreSQL only. Simulate the tiny subset of Supabase Auth needed here.
begin;
create role anon;
create role authenticated;
create role service_role;
create schema auth;
create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz);
create function auth.uid() returns uuid language sql stable
as $$ select current_setting('request.jwt.claim.sub',true)::uuid $$;
grant usage on schema auth to authenticated;
create table auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz);
create table auth.mfa_factors(user_id uuid,status text,factor_type text);
create function auth.jwt() returns jsonb language sql stable as $$
  select jsonb_build_object('session_id',auth.uid(),'exp',extract(epoch from now())::bigint+3600,
    'aal','aal1') || coalesce(nullif(current_setting('test.claims',true),''),'{}')::jsonb
$$;
\ir ../migrations/20261213000100_workspace_foundation.sql
\ir ../migrations/20261213000200_staff_scope.sql
\ir ../migrations/20261213000300_invitations.sql
\ir ../migrations/20261213000400_localized_content.sql

set search_path = ams_private, public;
insert into auth.users values (gen_random_uuid()) returning id as coach \gset
insert into auth.users values (gen_random_uuid()) returning id as other \gset
insert into organizations(name) values ('Academy') returning id as org \gset
insert into organizations(name) values ('Unrelated') returning id as outside \gset
insert into branches(organization_id,name) values (:'org','Bole') returning id as bole \gset
insert into branches(organization_id,name) values (:'org','Yeka') returning id as yeka \gset
insert into sites(organization_id,branch_id,name) values (:'org',:'yeka','Field') returning id as pitch \gset
insert into staff_assignments(user_id,organization_id,branch_id,site_id,role,actions)
values (:'coach',:'org',:'bole',null,'head_coach','{finalize}'),
       (:'coach',:'org',:'yeka',:'pitch','performance_coach','{entry}'),
       (:'other',:'outside',null,null,'organization_administrator','{}');
insert into staff_assignments(user_id,organization_id,role,starts_at,ends_at)
values (:'coach',:'outside','performance_coach',now()-interval '2 days',now()-interval '1 day'),
       (:'coach',:'outside','performance_coach',now()+interval '1 day',null);

do $$
begin
  begin
    update staff_assignments set branch_id = (select id from branches where name='Bole')
      where organization_id = (select id from organizations where name='Unrelated');
    raise exception 'cross-organization branch accepted';
  exception when foreign_key_violation then null; end;
  begin
    update staff_assignments set branch_id = (select id from branches where name='Bole') where site_id is not null;
    raise exception 'mismatched site accepted';
  exception when foreign_key_violation then null; end;
  assert not has_function_privilege('anon','public.get_workspace_context()','execute');
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub', :'coach', true);
do $$
declare payload jsonb := public.get_workspace_context()->'assignments';
begin
  assert (select count(*) from organizations) = 1;
  assert (select count(*) from staff_assignments) = 2;
  assert jsonb_array_length(payload) = 2;
  assert payload @> '[{"role":"head_coach","actions":["finalize"],"site_id":null,"team_id":null}]';
  assert payload @> '[{"role":"performance_coach","actions":["entry"]}]';
  assert not payload @> '[{"role":"performance_coach","actions":["finalize"]}]';
  begin
    update staff_assignments set actions = '{finalize}';
    raise exception 'permission escalation accepted';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
\ir scope.sql
update staff_assignments set revoked_at=now() where user_id=:'coach';
set local role authenticated;
select pg_temp.check_access(not can_act(:'org','finalize',:'bole'));
do $$ begin
  assert public.get_workspace_context() = '{"assignments":[]}'::jsonb;
  assert not exists (select 1 from organizations);
end $$;
reset role;
\ir foundation.sql
\ir invitations.sql
\ir ../migrations/20261213000500_session_assurance.sql
insert into auth.sessions(id,user_id) select id,id from auth.users;
\ir assurance.sql
\ir ../migrations/20261213000600_invitation_boundary.sql
\ir boundary.sql
\ir ../migrations/20261213000700_delivery.sql
\ir delivery.sql
\ir ../migrations/20261213000800_staff_notices.sql
\ir notices.sql
\ir ../migrations/20261213000900_delivery_worker_rpc.sql
savepoint worker_rpc;
select pg_temp.check_access(not has_function_privilege('anon','public.worker_claim_invitation_notice(integer)','execute'));
select pg_temp.check_access(not has_function_privilege('authenticated','public.worker_claim_invitation_notice(integer)','execute'));
select pg_temp.check_access(not has_function_privilege('authenticated','public.worker_finish_invitation_notice(uuid,text,boolean)','execute'));
select pg_temp.check_access(has_function_privilege('service_role','public.worker_claim_invitation_notice(integer)','execute'));
select pg_temp.check_access(has_function_privilege('service_role','public.worker_finish_invitation_notice(uuid,text,boolean)','execute'));
select set_config('request.jwt.claim.sub',:'other',true);
select public.staff_invitation_command(:'issue'::jsonb||jsonb_build_object('request_id',gen_random_uuid()))->>'invitation_id' as wjob \gset
set local role service_role;
select pg_temp.check_access((select count(*) from public.worker_claim_invitation_notice(60) where invitation_id=:'wjob' and kind='initial')=1);
select pg_temp.check_access((select count(*) from public.worker_claim_invitation_notice(60))=0);
select public.worker_finish_invitation_notice(:'wjob','initial',true);
reset role;
select pg_temp.check_access((select count(*) from ams_private.invitation_jobs where invitation_id=:'wjob' and kind='initial')=0);
select pg_temp.check_access((select count(*) from ams_private.invitation_jobs where invitation_id=:'wjob' and kind='reminder')=1);
rollback to worker_rpc;
\ir ../migrations/20261213001000_org_provisioning.sql
\ir organizations.sql
\ir ../migrations/20261213001100_org_setup_progress.sql
\ir setup_progress.sql
\ir ../migrations/20261213001200_branches_and_overrides.sql
\ir branches_overrides.sql
\ir ../migrations/20261213001300_workspace_preferences.sql
\ir workspace_preferences.sql
\ir ../migrations/20261213001400_stage3_review_fixes.sql
savepoint stage3_review;
-- Verify all Stage 3 private helper functions are revoked from web roles
select pg_temp.check_access(not has_function_privilege('authenticated', 'ams_private.provision_organization_core(uuid,text,text,text,text,text,text)', 'execute'));
select pg_temp.check_access(not has_function_privilege('authenticated', 'ams_private.is_org_admin(uuid)', 'execute'));
select pg_temp.check_access(not has_function_privilege('authenticated', 'ams_private.setup_snapshot(uuid)', 'execute'));
select pg_temp.check_access(not has_function_privilege('authenticated', 'ams_private.permitted_org_widgets(uuid)', 'execute'));
select pg_temp.check_access(not has_function_privilege('authenticated', 'ams_private.scope_permitted(uuid,uuid,uuid)', 'execute'));
-- Verify multi_sport_provider accepted and single 'issue' audit event logged on direct provisioning
insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'sys-rev@example.invalid', now()) returning id as sys_rev \gset
insert into auth.sessions(id, user_id) values (:'sys_rev', :'sys_rev');
insert into auth.mfa_factors(user_id, status, factor_type) values (:'sys_rev', 'verified', 'totp');
insert into ams_private.platform_assignments(user_id, role) values (:'sys_rev', 'system_administrator');
set local role authenticated;
select set_config('request.jwt.claim.sub', :'sys_rev', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
select public.organization_provisioning_command(jsonb_build_object(
  'operation', 'create_direct', 'request_id', gen_random_uuid(),
  'name', 'Multi-Sport Hub', 'org_type', 'multi_sport_provider', 'location', 'Addis Ababa',
  'contact_email', 'ms@example.invalid', 'primary_admin_name', 'MS Admin', 'primary_admin_email', 'ms-admin@example.invalid'
)) as ms_prov \gset
reset role;
select pg_temp.check_access((select count(*) from ams_private.invitation_events where invitation_id = (:'ms_prov'::jsonb->>'invitation_id')::uuid and event = 'issue') = 1);
select pg_temp.check_access((select 'register_athletes' = any(actions) from ams_private.invitations where id = (:'ms_prov'::jsonb->>'invitation_id')::uuid));
rollback to stage3_review;
\ir ../migrations/20261213001500_athlete_registry.sql
\ir athlete_registry.sql
\ir ../migrations/20261213001600_identity_resolution_merges.sql
\ir identity_merges.sql
\ir ../migrations/20261213001700_consent_evidence_lifecycle.sql
\ir consent_evidence.sql
\ir ../migrations/20261213001800_transfers_and_history_grants.sql
\ir transfers_history.sql
\ir ../migrations/20261213001900_guided_roster_import.sql
\ir roster_import.sql
\ir ../migrations/20261213002000_historical_imports_reversals.sql
\ir historical_imports.sql
\ir ../migrations/20261213002100_protocol_library.sql
\ir protocol_library.sql
\ir ../migrations/20261213002200_versioned_scoring.sql
\ir versioned_scoring.sql
\ir ../migrations/20261213002300_validation_eligibility.sql
\ir validation_eligibility.sql
\ir ../migrations/20261213002400_programme_windows_notices.sql
\ir programme_windows.sql
\ir ../migrations/20261213002500_assessment_events.sql
\ir assessment_events.sql
\ir ../migrations/20261213002600_offline_sync_eligibility.sql
\ir offline_sync.sql
\ir ../migrations/20261213002700_physical_attempt_captures.sql
\ir attempt_captures.sql
\ir ../migrations/20261213002800_finalization_corrections.sql
\ir finalization_corrections.sql
\ir ../migrations/20261213002900_development_plans.sql
\ir development_plans.sql
\ir ../migrations/20261213003000_recovery_episodes_clearance.sql
\ir recovery_clearance.sql
\ir ../migrations/20261213003100_recovery_references.sql
\ir recovery_references.sql
\ir ../migrations/20261213003200_standards_benchmarks.sql
\ir standards_benchmarks.sql
\ir ../migrations/20261213003300_programme_report_snapshots.sql
\ir programme_snapshots.sql
\ir ../migrations/20261213003400_report_templates_exports.sql
\ir report_exports.sql
\ir ../migrations/20261213003500_government_reporting_privacy.sql
\ir government_privacy.sql
\ir ../migrations/20261213003600_programme_report_releases.sql
\ir programme_releases.sql
\ir ../migrations/20261213003700_retention_cleanup_purge.sql
\ir retention_purge.sql
\ir ../migrations/20261213003800_operational_telemetry.sql
\ir operational_telemetry.sql
\ir ../migrations/20261213003900_athlete_access_bindings.sql
\ir athlete_access.sql
\ir ../migrations/20261213004000_staff_notice_command.sql
\ir staff_notice_command.sql
\ir ../migrations/20261213004100_athlete_profile_details.sql
\ir athlete_profile_details.sql
\ir ../migrations/20261213004200_governance_audit_and_health.sql
\ir ../migrations/20261213004300_system_outlook_analytics.sql
\ir analytics_governance_suite.sql
\ir ../migrations/20261213004400_programme_lead_outlook.sql
\ir programme_lead_outlook.sql
\ir ../migrations/20261213004500_branch_manager_outlook.sql
\ir branch_manager_outlook.sql
\ir ../migrations/20261213004600_head_coach_outlook.sql
\ir head_coach_outlook.sql
-- Exercise earlier callers against the replacement commands too.
\ir roster_import.sql
\ir protocol_library.sql
\ir finalization_corrections.sql
\ir report_exports.sql
\ir analytics_governance_suite.sql
\ir programme_lead_outlook.sql
\ir branch_manager_outlook.sql
\ir ../migrations/20261213004700_programme_access.sql
\set scoped_programmes true
\ir programme_lead_outlook.sql
\ir programme_windows.sql
\ir programme_releases.sql
\ir head_coach_outlook.sql
\ir branch_manager_outlook.sql
\ir analytics_governance_suite.sql
\ir report_exports.sql
\ir shared_upgrade.sql
\ir ../migrations/20261213004800_shared_protocol_authoring.sql
select set_config('test.copy_org',:'outside',true);
\ir ../migrations/20261213004900_shared_draft_revision.sql
\ir shared_authoring.sql
\ir ../migrations/20261213005000_assessment_cycles.sql
\ir assessment_cycles.sql
\ir ../migrations/20261213005100_cycle_delivery_measurement.sql
\ir cycle_delivery_measurement.sql
\ir ../migrations/20261213005200_cycle_aggregate_reports.sql
\ir cycle_aggregate_reports.sql
\ir programme_lead_acceptance.sql
\ir ../migrations/20261213005300_sprint1_batch1a_reads.sql
\ir sprint1_batch1a_reads.sql
\ir ../migrations/20261213005400_sprint1_batch1b_reads.sql
\ir sprint1_batch1b_reads.sql
\ir ../migrations/20261213005500_sprint1_batch1c_reads.sql
\ir sprint1_batch1c_reads.sql
\ir ../migrations/20261213005600_storage_buckets_and_policies.sql
\ir ../migrations/20261213005700_structured_export_payloads.sql
\ir sprint2_storage_exports.sql
\ir ../migrations/20261213005800_sprint3_workers.sql
\ir sprint3_workers.sql
\ir ../migrations/20261213005900_fix_deferred_trigger_definer.sql
\ir ../migrations/20261213006000_invite_onboarding.sql
\ir invite_onboarding.sql
\ir ../migrations/20261213006100_staff_role_management.sql
\ir staff_role_management.sql
\ir ../migrations/20261229000100_auth_helpers_mfa_and_admin_lock.sql
\ir auth_mfa_admin_lock.sql
\ir ../migrations/20261229000200_tenant_isolation_merges_results_recovery.sql
\ir tenant_isolation_regressions.sql
\ir ../migrations/20261229000300_event_scope_restrictions_finalization.sql
\ir event_safety_regressions.sql
\ir ../migrations/20261229000400_privacy_floor_id_evidence_and_purge.sql
\ir privacy_and_purge_regressions.sql
\ir ../migrations/20261229000500_rpc_contract_alignment.sql
\ir rpc_contract_alignment.sql
set local role authenticated;
select 'AMS_CONTRACT=' || public.get_workspace_context()::text;
reset role;
commit;
