savepoint historical_imports;

insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'adm1-46@example.invalid', now()) returning id as adm1_46 \gset
insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'adm2-46@example.invalid', now()) returning id as adm2_46 \gset
insert into auth.sessions(id, user_id) values (:'adm1_46', :'adm1_46'), (:'adm2_46', :'adm2_46');

insert into ams_private.organizations(name) values ('Club 46') returning id as org46 \gset
insert into ams_private.branches(organization_id, name) values (:'org46', 'Main 46') returning id as br46 \gset
update ams_private.organizations set default_branch_id = :'br46' where id = :'org46';
insert into ams_private.staff_assignments(user_id, organization_id, role, actions)
  values (:'adm1_46', :'org46', 'organization_administrator', '{entry,finalize,register_athletes,manage_invitations}'),
         (:'adm2_46', :'org46', 'organization_administrator', '{entry,finalize,register_athletes,manage_invitations}');

insert into ams_private.athletes(ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
  values ('AMS-HI46001', 'Biniyam', 'Tadesse', 'Alemu', '2010-04-04', 'verified', 'photos/b46.jpg')
  returning id as ath46 \gset
insert into ams_private.enrolments(organization_id, athlete_ref, athlete_id, status)
  values (:'org46', :'ath46', :'ath46', 'active') returning id as enr46 \gset
insert into ams_private.enrolment_branches(organization_id, enrolment_id, branch_id, is_primary)
  values (:'org46', :'enr46', :'br46', true);

set local role authenticated;
select set_config('request.jwt.claim.sub', :'adm1_46', true);
select set_config('test.claims', '{"aal":"aal1"}', true);

-- 1. Stage 5 rows: 2 ready (1 verified stopwatch, 1 unverified gate), 1 flagged (missing method),
--    1 unmatched AMS number, 1 invalid (negative value) (P63, P64, P65)
select public.historical_import_command(jsonb_build_object(
  'operation', 'stage_batch', 'organization_id', :'org46', 'request_id', gen_random_uuid(),
  'source_label', '2025 Academy Sheet', 'source_calendar', 'gregorian',
  'rows', jsonb_build_array(
    jsonb_build_object('ams_number','AMS-HI46001','assessment_date','2025-11-10','original_test_label','20m Sprint','protocol_code','sprint_20m','metric_code','time_s','measured_value',3.28,'unit','s','method','stopwatch','evidence_verified',true),
    jsonb_build_object('ams_number','AMS-HI46001','assessment_date','2025-11-15','original_test_label','20m Sprint Gate','protocol_code','sprint_20m','metric_code','time_s','measured_value',3.19,'unit','s','method','timing_gate','evidence_verified',false),
    jsonb_build_object('ams_number','AMS-HI46001','assessment_date','2025-11-20','original_test_label','20m Unknown','protocol_code','sprint_20m','metric_code','time_s','measured_value',3.35,'unit','s','evidence_verified',false),
    jsonb_build_object('ams_number','AMS-NOPE999','assessment_date','2025-11-21','original_test_label','20m Sprint','protocol_code','sprint_20m','metric_code','time_s','measured_value',3.40,'unit','s','method','stopwatch'),
    jsonb_build_object('ams_number','AMS-HI46001','assessment_date','2025-11-22','original_test_label','20m Bad','protocol_code','sprint_20m','metric_code','time_s','measured_value',-1.0,'unit','s','method','stopwatch')
  )
)) as st46 \gset
select pg_temp.check_access((:'st46'::jsonb->'counts'->>'ready')::int = 2);
select pg_temp.check_access((:'st46'::jsonb->'counts'->>'flagged')::int = 1);
select pg_temp.check_access((:'st46'::jsonb->'counts'->>'unmatched')::int = 1);
select pg_temp.check_access((:'st46'::jsonb->'counts'->>'invalid')::int = 1);

-- 2. Batch approve ONLY ready rows; flagged/unmatched/invalid stay pending; replay creates 0 duplicates (P65)
select public.historical_import_command(jsonb_build_object(
  'operation', 'approve_ready_rows', 'batch_id', (:'st46'::jsonb->>'batch_id')
)) as app46 \gset
select pg_temp.check_access((:'app46'::jsonb->>'accepted_count')::int = 2);
select pg_temp.check_access((:'app46'::jsonb->>'pending_non_ready_count')::int = 3);
select pg_temp.check_access((public.historical_import_command(jsonb_build_object(
  'operation', 'approve_ready_rows', 'batch_id', (:'st46'::jsonb->>'batch_id')
))->>'accepted_count')::int = 0);
reset role;

-- Verify batch approval preserved evidence_verified (1 true, 1 false) and report_eligible = false for all (P64, P65)
select pg_temp.check_access((select count(*) from ams_private.performance_results where organization_id = :'org46' and source_kind = 'historical_import' and report_eligible = false) = 2);
select pg_temp.check_access((select count(*) from ams_private.performance_results where organization_id = :'org46' and verified = true) = 1);
select pg_temp.check_access((select count(*) from ams_private.performance_results where organization_id = :'org46' and verified = false) = 1);

-- 3. Partial reversal of 1 of the 2 accepted rows with two-person independent approval (P66)
select id as row_to_rev from ams_private.historical_import_rows where batch_id = (:'st46'::jsonb->>'batch_id')::uuid and row_number = 1 \gset

set local role authenticated;
select set_config('request.jwt.claim.sub', :'adm1_46', true);
select public.historical_import_command(jsonb_build_object(
  'operation', 'request_reversal', 'organization_id', :'org46', 'request_id', gen_random_uuid(),
  'reason', 'Wrong stopwatch unit recorded', 'row_ids', jsonb_build_array(:'row_to_rev')
)) as rev_req \gset
select pg_temp.check_access((:'rev_req'::jsonb->>'selected_rows')::int = 1);
select set_config('test.rev_id', (:'rev_req'::jsonb->>'reversal_id'), true);

-- Self-approval MUST fail (P66)
do $$ begin
  perform public.historical_import_command(jsonb_build_object(
    'operation', 'approve_reversal', 'reversal_id', current_setting('test.rev_id', true)
  ));
  raise exception 'self-approval of historical reversal allowed';
exception when sqlstate 'PT403' then null; end $$;

-- Second independent reviewer approves reversal (idempotent on retry)
select set_config('request.jwt.claim.sub', :'adm2_46', true);
select pg_temp.check_access((public.historical_import_command(jsonb_build_object(
  'operation', 'approve_reversal', 'reversal_id', current_setting('test.rev_id', true)
))->>'reversed_rows')::int = 1);
select pg_temp.check_access((public.historical_import_command(jsonb_build_object(
  'operation', 'approve_reversal', 'reversal_id', current_setting('test.rev_id', true)
))->>'status') = 'approved');
reset role;

-- Exactly 1 row reversed (preserving original record) and the other accepted row remains untouched! (P66)
select pg_temp.check_access((select count(*) from ams_private.performance_results where organization_id = :'org46' and is_reversed = true) = 1);
select pg_temp.check_access((select count(*) from ams_private.performance_results where organization_id = :'org46' and is_reversed = false) = 1);

rollback to historical_imports;
