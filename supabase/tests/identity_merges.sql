savepoint identity_merges;

insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'adm1-42@example.invalid', now()) returning id as adm1_42 \gset
insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'adm2-42@example.invalid', now()) returning id as adm2_42 \gset
insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'sys-42@example.invalid', now()) returning id as sys42 \gset
insert into auth.sessions(id, user_id)
  values (:'adm1_42', :'adm1_42'), (:'adm2_42', :'adm2_42'), (:'sys42', :'sys42');
insert into auth.mfa_factors(user_id, status, factor_type) values (:'sys42', 'verified', 'totp');
insert into ams_private.platform_assignments(user_id, role) values (:'sys42', 'system_administrator');

insert into ams_private.organizations(name) values ('Club 42') returning id as org42 \gset
insert into ams_private.branches(organization_id, name) values (:'org42', 'Main 42') returning id as br42 \gset
update ams_private.organizations set default_branch_id = :'br42' where id = :'org42';
insert into ams_private.staff_assignments(user_id, organization_id, role, actions)
  values (:'adm1_42', :'org42', 'organization_administrator', '{entry,finalize,register_athletes,manage_invitations}'),
         (:'adm2_42', :'org42', 'organization_administrator', '{entry,finalize,register_athletes,manage_invitations}');

select set_config('test.org42', :'org42', true);

set local role authenticated;
select set_config('request.jwt.claim.sub', :'adm1_42', true);
select set_config('test.claims', '{"aal":"aal1"}', true);

-- 1. Routine automated verification + idempotent retry returns same AMS number (P18)
select gen_random_uuid() as r1 \gset
select public.identity_resolution_command(jsonb_build_object(
  'operation', 'register_with_dedup', 'organization_id', :'org42', 'request_id', :'r1',
  'given_name', 'Samuel', 'father_name', 'Bekele', 'grandfather_name', 'Girma',
  'date_of_birth', '2011-03-15', 'photo_ref', 'photos/sam1.jpg'
)) as a1 \gset
select pg_temp.check_access((:'a1'::jsonb->>'identity_status') = 'verified' and (:'a1'::jsonb->>'ams_number') like 'AMS-%');
select pg_temp.check_access(public.identity_resolution_command(jsonb_build_object(
  'operation', 'register_with_dedup', 'organization_id', :'org42', 'request_id', :'r1',
  'given_name', 'Samuel', 'father_name', 'Bekele', 'grandfather_name', 'Girma',
  'date_of_birth', '2011-03-15', 'photo_ref', 'photos/sam1.jpg'
)) = :'a1'::jsonb);

-- 2. Spelling variant triggers provisional enrolment with NO permanent AMS number (P12, P16)
select public.identity_resolution_command(jsonb_build_object(
  'operation', 'register_with_dedup', 'organization_id', :'org42', 'request_id', gen_random_uuid(),
  'given_name', 'Samual', 'father_name', 'Bekele', 'grandfather_name', 'Girma',
  'date_of_birth', '2011-03-15', 'photo_ref', 'photos/sam2.jpg'
)) as prov1 \gset
select pg_temp.check_access((:'prov1'::jsonb->>'identity_status') = 'pending_review' and (:'prov1'::jsonb->>'ams_number') is null);

-- Record provisional attempt, then link to existing confirmed identity -> attempt preserved once (P16)
select public.identity_resolution_command(jsonb_build_object(
  'operation', 'record_provisional_attempt',
  'enrolment_id', (:'prov1'::jsonb->>'enrolment_id'),
  'metric_code', 'sprint_20m', 'measured_value', 3.42
)) as att1 \gset
select public.identity_resolution_command(jsonb_build_object(
  'operation', 'resolve_link_existing',
  'case_id', (:'prov1'::jsonb->>'case_id'),
  'evidence_type', 'guardian_confirmation', 'reason', 'Confirmed same athlete'
)) as res_link \gset
select pg_temp.check_access((:'res_link'::jsonb->>'resolved_athlete_id') = (:'a1'::jsonb->>'athlete_id'));
select pg_temp.check_access((:'res_link'::jsonb->>'ams_number') = (:'a1'::jsonb->>'ams_number'));

-- 3. Same-name twin confirmed as distinct identity -> gets its own permanent AMS number (P16)
select public.identity_resolution_command(jsonb_build_object(
  'operation', 'register_with_dedup', 'organization_id', :'org42', 'request_id', gen_random_uuid(),
  'given_name', 'Samuel', 'father_name', 'Bekele', 'grandfather_name', 'Girma',
  'date_of_birth', '2011-03-15', 'photo_ref', 'photos/sam_twin.jpg'
)) as prov2 \gset
select public.identity_resolution_command(jsonb_build_object(
  'operation', 'resolve_confirm_new',
  'case_id', (:'prov2'::jsonb->>'case_id'),
  'evidence_type', 'in_person_check', 'reason', 'Distinct person'
)) as a2 \gset
select pg_temp.check_access((:'a2'::jsonb->>'ams_number') <> (:'a1'::jsonb->>'ams_number'));

-- 4. Missed duplicate: two-person independent merge and independent reversal (P19)
select public.identity_resolution_command(jsonb_build_object(
  'operation', 'request_merge', 'organization_id', :'org42',
  'source_athlete_id', (:'a2'::jsonb->>'resolved_athlete_id'),
  'target_athlete_id', (:'a1'::jsonb->>'athlete_id'),
  'reason', 'Suspected missed duplicate'
)) as m_req \gset
select set_config('test.merge_id', (:'m_req'::jsonb->>'merge_id'), true);

-- Self-approval MUST fail (P19)
do $$ begin
  perform public.identity_resolution_command(jsonb_build_object(
    'operation', 'approve_merge', 'merge_id', current_setting('test.merge_id', true)
  ));
  raise exception 'self-approval of merge allowed';
exception when sqlstate 'PT403' then null; end $$;

-- Second independent admin approves merge (idempotent on retry)
select set_config('request.jwt.claim.sub', :'adm2_42', true);
select pg_temp.check_access((public.identity_resolution_command(jsonb_build_object(
  'operation', 'approve_merge', 'merge_id', current_setting('test.merge_id', true)
))->>'status') = 'approved');
select pg_temp.check_access((public.identity_resolution_command(jsonb_build_object(
  'operation', 'approve_merge', 'merge_id', current_setting('test.merge_id', true)
))->>'status') = 'approved');

-- Request reversal (by adm2), reject self-approval by adm2, approve by adm1 -> restores original links!
select pg_temp.check_access((public.identity_resolution_command(jsonb_build_object(
  'operation', 'request_merge_reversal', 'merge_id', current_setting('test.merge_id', true),
  'reason', 'Actually twins'
))->>'status') = 'reversal_pending');
do $$ begin
  perform public.identity_resolution_command(jsonb_build_object(
    'operation', 'approve_merge_reversal', 'merge_id', current_setting('test.merge_id', true)
  ));
  raise exception 'self-approval of merge reversal allowed';
exception when sqlstate 'PT403' then null; end $$;

select set_config('request.jwt.claim.sub', :'adm1_42', true);
select pg_temp.check_access((public.identity_resolution_command(jsonb_build_object(
  'operation', 'approve_merge_reversal', 'merge_id', current_setting('test.merge_id', true)
))->>'status') = 'reversed');
reset role;

-- Verify original enrolment & attempt preserved after reversal
select pg_temp.check_access((select merged_into is null from ams_private.athletes where id = (:'a2'::jsonb->>'resolved_athlete_id')::uuid));
select pg_temp.check_access((select count(*) from ams_private.enrolments where athlete_id = (:'a2'::jsonb->>'resolved_athlete_id')::uuid) = 1);
select pg_temp.check_access((select count(*) from ams_private.provisional_attempts where athlete_id = (:'a1'::jsonb->>'athlete_id')::uuid and status = 'linked') = 1);

rollback to identity_merges;
