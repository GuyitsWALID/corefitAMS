-- Sprint 3 (20.1) SQL verification:
-- Verifies strict service_role-only grants, staff notice email claiming with
-- mandatory vs optional preferences, active lease protection, exponential
-- backoff, and storage purge claiming/finishing respecting investigation holds.
savepoint sprint3_workers;

-- 1. Privilege hygiene: ONLY service_role may execute worker RPCs
select pg_temp.check_access(not has_function_privilege('anon', 'public.worker_claim_staff_notice(integer)', 'execute'));
select pg_temp.check_access(not has_function_privilege('authenticated', 'public.worker_claim_staff_notice(integer)', 'execute'));
select pg_temp.check_access(has_function_privilege('service_role', 'public.worker_claim_staff_notice(integer)', 'execute'));

select pg_temp.check_access(not has_function_privilege('anon', 'public.worker_finish_staff_notice(uuid,text,text)', 'execute'));
select pg_temp.check_access(not has_function_privilege('authenticated', 'public.worker_finish_staff_notice(uuid,text,text)', 'execute'));
select pg_temp.check_access(has_function_privilege('service_role', 'public.worker_finish_staff_notice(uuid,text,text)', 'execute'));

select pg_temp.check_access(not has_function_privilege('anon', 'public.worker_claim_storage_purge(integer)', 'execute'));
select pg_temp.check_access(not has_function_privilege('authenticated', 'public.worker_claim_storage_purge(integer)', 'execute'));
select pg_temp.check_access(has_function_privilege('service_role', 'public.worker_claim_storage_purge(integer)', 'execute'));

select pg_temp.check_access(not has_function_privilege('anon', 'public.worker_finish_storage_purge(uuid,text,text)', 'execute'));
select pg_temp.check_access(not has_function_privilege('authenticated', 'public.worker_finish_storage_purge(uuid,text,text)', 'execute'));
select pg_temp.check_access(has_function_privilege('service_role', 'public.worker_finish_storage_purge(uuid,text,text)', 'execute'));

-- Fixtures
insert into auth.users (id, email, email_confirmed_at) values
  (gen_random_uuid(), 's3-adm@example.invalid', now());
select id as s3_adm from auth.users where email = 's3-adm@example.invalid' \gset
insert into auth.sessions (id, user_id) values (:'s3_adm', :'s3_adm');

insert into ams_private.organizations (name, org_type) values ('S3 Worker Club', 'academy') returning id as s3_org \gset
insert into ams_private.branches (organization_id, name, district) values (:'s3_org', 'S3 Bole', 'Bole') returning id as s3_br \gset
update ams_private.organizations set default_branch_id = :'s3_br' where id = :'s3_org';

insert into ams_private.staff_assignments (user_id, organization_id, role, actions)
  values (:'s3_adm', :'s3_org', 'organization_administrator', array['entry','finalize','register_athletes','manage_invitations'])
  returning id as s3_asgn \gset

-- Opt out of optional notices (mandatory administrative notices MUST still be claimed)
insert into ams_private.notice_preferences (user_id, optional_enabled, push_enabled, summary)
  values (:'s3_adm', false, false, 'none');

-- Queue one mandatory administrative email notice and one optional email notice
insert into ams_private.staff_notices (
  occurrence_id, recipient, channel, category, organization_id, assignment_id,
  target_id, required_action, due_at, state
) values (
  gen_random_uuid(), :'s3_adm', 'email', 'administrative', :'s3_org', :'s3_asgn',
  gen_random_uuid(), 'manage_invitations', clock_timestamp() - interval '1 minute', 'pending'
) returning id as s3_mandatory_notice \gset

insert into ams_private.staff_notices (
  occurrence_id, recipient, channel, category, organization_id, assignment_id,
  target_id, required_action, due_at, state
) values (
  gen_random_uuid(), :'s3_adm', 'email', 'optional', :'s3_org', :'s3_asgn',
  gen_random_uuid(), 'manage_invitations', clock_timestamp() - interval '1 minute', 'pending'
) returning id as s3_optional_notice \gset

select set_config('test.s3_org', :'s3_org', true);
select set_config('test.s3_br', :'s3_br', true);
select set_config('test.s3_mandatory_notice', :'s3_mandatory_notice', true);
select set_config('test.s3_optional_notice', :'s3_optional_notice', true);

-- 2. Exercise staff notice claim, lease protection, exponential backoff, and delivery as service_role
set local role service_role;
do $$
declare
  v_mand uuid := current_setting('test.s3_mandatory_notice')::uuid;
  v_rows jsonb;
  v_rows2 jsonb;
begin
  select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) into v_rows
    from public.worker_claim_staff_notice(10) r
   where r.organization_id = current_setting('test.s3_org')::uuid;
  assert jsonb_array_length(v_rows) = 1;
  assert (v_rows->0->>'notice_id')::uuid = v_mand;
  assert (v_rows->0->>'recipient_email') = 's3-adm@example.invalid';

  -- Concurrent claim while leased returns 0 rows for this org
  select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) into v_rows2
    from public.worker_claim_staff_notice(10) r
   where r.organization_id = current_setting('test.s3_org')::uuid;
  assert jsonb_array_length(v_rows2) = 0;

  -- First transient failure applies backoff (stays pending, failures = 1)
  perform public.worker_finish_staff_notice(v_mand, 'failed', 'resend_http_429');
end $$;
reset role;

-- Verify optional notice was cancelled and mandatory notice is pending with failures = 1 & future due_at
do $$
declare
  v_mand ams_private.staff_notices;
  v_opt ams_private.staff_notices;
begin
  select * into v_opt from ams_private.staff_notices where id = current_setting('test.s3_optional_notice')::uuid;
  assert v_opt.state = 'cancelled';

  select * into v_mand from ams_private.staff_notices where id = current_setting('test.s3_mandatory_notice')::uuid;
  assert v_mand.state = 'pending';
  assert v_mand.failures = 1;
  assert v_mand.locked_until is null;
  assert v_mand.last_error = 'resend_http_429';
  assert v_mand.due_at > clock_timestamp();

  -- Fast-forward due_at and mark delivered
  update ams_private.staff_notices set due_at = clock_timestamp() - interval '1 second' where id = v_mand.id;
end $$;

set local role service_role;
do $$
declare
  v_mand uuid := current_setting('test.s3_mandatory_notice')::uuid;
  v_cnt integer;
begin
  select count(*) into v_cnt from public.worker_claim_staff_notice(10) r where r.notice_id = v_mand;
  assert v_cnt = 1;
  perform public.worker_finish_staff_notice(v_mand, 'delivered', null);
end $$;
reset role;

do $$
begin
  assert exists (
    select 1 from ams_private.staff_notices
     where id = current_setting('test.s3_mandatory_notice')::uuid
       and state = 'delivered' and last_error is null and locked_until is null
  );
end $$;

-- 3. Exercise storage purge worker (queued vs held, lease, transient failure backoff, purged + audit)
set local role authenticated;
select set_config('request.jwt.claim.sub', :'s3_adm', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
do $$
declare
  v_org uuid := current_setting('test.s3_org')::uuid;
  v_br uuid := current_setting('test.s3_br')::uuid;
  v_ath jsonb;
  v_aid uuid;
  v_up1 jsonb;
  v_up2 jsonb;
  v_ev1 jsonb;
  v_ev2 jsonb;
begin
  v_ath := public.athlete_registry_command(jsonb_build_object(
    'operation', 'register', 'organization_id', v_org, 'branch_id', v_br,
    'given_name', 'Dawit', 'father_name', 'Mekonnen', 'grandfather_name', 'Girma',
    'date_of_birth', '2011-04-01', 'photo_ref', 'photos/dawit.jpg'
  ));
  v_aid := (v_ath->>'athlete_id')::uuid;

  -- Unheld school ID -> verify_and_purge_id -> queued for worker
  v_up1 := public.storage_media_command(jsonb_build_object(
    'operation', 'prepare_upload', 'organization_id', v_org, 'athlete_id', v_aid,
    'purpose', 'school_id', 'mime_type', 'application/pdf', 'size_bytes', 200000
  ));
  perform public.storage_media_command(jsonb_build_object(
    'operation', 'confirm_upload', 'storage_object_id', v_up1->>'storage_object_id'
  ));
  v_ev1 := public.consent_evidence_command(jsonb_build_object(
    'operation', 'register_evidence', 'organization_id', v_org, 'athlete_id', v_aid,
    'evidence_kind', 'school_id', 'file_ref', v_up1->>'file_ref'
  ));
  perform public.consent_evidence_command(jsonb_build_object(
    'operation', 'verify_and_purge_id', 'evidence_file_id', v_ev1->>'evidence_file_id'
  ));

  -- Held government ID -> verify_and_purge_id -> held (MUST NOT be claimed by worker)
  v_up2 := public.storage_media_command(jsonb_build_object(
    'operation', 'prepare_upload', 'organization_id', v_org, 'athlete_id', v_aid,
    'purpose', 'government_id', 'mime_type', 'application/pdf', 'size_bytes', 200000
  ));
  perform public.storage_media_command(jsonb_build_object(
    'operation', 'confirm_upload', 'storage_object_id', v_up2->>'storage_object_id'
  ));
  v_ev2 := public.consent_evidence_command(jsonb_build_object(
    'operation', 'register_evidence', 'organization_id', v_org, 'athlete_id', v_aid,
    'evidence_kind', 'government_id', 'file_ref', v_up2->>'file_ref'
  ));
  perform public.consent_evidence_command(jsonb_build_object(
    'operation', 'place_evidence_hold', 'evidence_file_id', v_ev2->>'evidence_file_id',
    'basis', 'Audit review hold'
  ));
  perform public.consent_evidence_command(jsonb_build_object(
    'operation', 'verify_and_purge_id', 'evidence_file_id', v_ev2->>'evidence_file_id'
  ));

  perform set_config('test.s3_obj1', v_up1->>'storage_object_id', true);
  perform set_config('test.s3_obj2', v_up2->>'storage_object_id', true);
end $$;
reset role;

set local role service_role;
do $$
declare
  v_org uuid := current_setting('test.s3_org')::uuid;
  v_obj1 uuid := current_setting('test.s3_obj1')::uuid;
  v_rows jsonb;
  v_rows2 jsonb;
  v_pid uuid;
begin
  select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) into v_rows
    from public.worker_claim_storage_purge(10) r
   where r.organization_id = v_org;
  assert jsonb_array_length(v_rows) = 1;
  assert (v_rows->0->>'storage_object_id')::uuid = v_obj1;
  assert (v_rows->0->>'bucket_id') = 'id-verification-temp';
  v_pid := (v_rows->0->>'purge_id')::uuid;
  perform set_config('test.s3_purge_id', v_pid::text, true);

  -- Leased row not double-claimed
  select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) into v_rows2
    from public.worker_claim_storage_purge(10) r
   where r.organization_id = v_org;
  assert jsonb_array_length(v_rows2) = 0;

  -- Transient failure applies backoff
  perform public.worker_finish_storage_purge(v_pid, 'failed', 'storage_http_500');
end $$;
reset role;

do $$
declare
  v_q ams_private.storage_purge_queue;
begin
  select * into v_q from ams_private.storage_purge_queue
   where purge_id = current_setting('test.s3_purge_id')::uuid;
  assert v_q.status = 'queued';
  assert v_q.failures = 1;
  assert v_q.locked_until is null;
  assert v_q.last_error = 'storage_http_500';
  assert v_q.due_at > clock_timestamp();

  update ams_private.storage_purge_queue set due_at = clock_timestamp() - interval '1 second' where id = v_q.id;
end $$;

set local role service_role;
do $$
declare
  v_pid uuid := current_setting('test.s3_purge_id')::uuid;
  v_cnt integer;
begin
  select count(*) into v_cnt from public.worker_claim_storage_purge(10) r where r.purge_id = v_pid;
  assert v_cnt = 1;
  perform public.worker_finish_storage_purge(v_pid, 'purged', null);
end $$;
reset role;

do $$
begin
  assert exists (
    select 1 from ams_private.storage_purge_queue
     where purge_id = current_setting('test.s3_purge_id')::uuid
       and status = 'purged' and purged_at is not null and last_error is null
  );
  assert exists (
    select 1 from ams_private.storage_objects
     where id = current_setting('test.s3_obj1')::uuid and status = 'purged'
  );
  assert exists (
    select 1 from ams_private.storage_purge_queue
     where storage_object_id = current_setting('test.s3_obj2')::uuid and status = 'held'
  );
  assert exists (
    select 1 from ams_private.audit_logs
     where event_type = 'storage_object_purged'
       and target_id = current_setting('test.s3_obj1')
  );
end $$;

rollback to sprint3_workers;
