-- Stage 8.2 tests: configurable report templates, authorized PDF/Excel export manifests
-- with zero recovery/chart/hidden-cell leakage, and live download scope recheck (P38, P39).
savepoint stage8_2;

select pg_temp.check_access(not has_function_privilege('anon', 'public.report_export_command(jsonb)', 'execute'));
select pg_temp.check_access(has_function_privilege('authenticated', 'public.report_export_command(jsonb)', 'execute'));

insert into auth.users (id, email, email_confirmed_at) values
  (gen_random_uuid(), 'exp-adm@example.invalid', now()),
  (gen_random_uuid(), 'exp-coach@example.invalid', now()),
  (gen_random_uuid(), 'exp-out@example.invalid', now());

select id as exp_adm from auth.users where email = 'exp-adm@example.invalid' \gset
select id as exp_coach from auth.users where email = 'exp-coach@example.invalid' \gset
select id as exp_out from auth.users where email = 'exp-out@example.invalid' \gset

insert into auth.sessions (id, user_id) values
  (:'exp_adm', :'exp_adm'), (:'exp_coach', :'exp_coach'), (:'exp_out', :'exp_out');

insert into ams_private.organizations (name, org_type) values ('Export Club', 'academy') returning id as exp_org \gset
insert into ams_private.organizations (name, org_type) values ('Other Export Club', 'academy') returning id as exp_org2 \gset
insert into ams_private.branches (organization_id, name, district) values (:'exp_org', 'Bole Exp', 'Bole') returning id as exp_br \gset
update ams_private.organizations set default_branch_id = :'exp_br' where id = :'exp_org';

insert into ams_private.staff_assignments (user_id, organization_id, role, actions)
  values (:'exp_adm', :'exp_org', 'organization_administrator', array['entry','finalize','register_athletes','manage_invitations']);
insert into ams_private.staff_assignments (user_id, organization_id, branch_id, role, actions)
  values (:'exp_coach', :'exp_org', :'exp_br', 'head_coach', array['entry','finalize','view_restricted_recovery'])
  returning id as exp_coach_asgn \gset
insert into ams_private.staff_assignments (user_id, organization_id, role, actions)
  values (:'exp_out', :'exp_org2', 'organization_administrator', array['entry','finalize']);

insert into ams_private.athletes (ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
  values ('AMS-EXP82', 'Samuel', 'T', 'B', date '2009-06-10', 'verified', 'photos/exp82.jpg') returning id as exp_ath \gset
insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status)
  values (:'exp_org', :'exp_ath', :'exp_ath', 'active') returning id as exp_enr \gset
insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary)
  values (:'exp_org', :'exp_enr', :'exp_br', true);

insert into ams_private.performance_results
  (organization_id, athlete_id, enrolment_id, assessment_date, protocol_code, metric_code, measured_value, unit, method, verified, verified_at)
  values (:'exp_org', :'exp_ath', :'exp_enr', date '2026-06-01', 'sprint_20m', 'time', 3.30, 's', 'timing_gate', true, now());

insert into ams_private.injury_episodes
  (organization_id, enrolment_id, athlete_id, episode_label, body_area, restricted_details, onset_date, created_by)
  values (:'exp_org', :'exp_enr', :'exp_ath', 'Hamstring tear', 'hamstring', 'Confidential MRI grade 2 note', date '2026-05-01', :'exp_adm');

select set_config('test.exp_enr', :'exp_enr', true);
select set_config('test.claims', '{"aal":"aal1"}', true);

-- 1. Save template with recovery_summary; coach WITH recovery access generates & downloads PDF
set local role authenticated;
select set_config('request.jwt.claim.sub', :'exp_adm', true);
select public.report_export_command(jsonb_build_object(
  'operation', 'save_template',
  'organization_id', :'exp_org',
  'name', 'Full Athlete Packet',
  'sections', jsonb_build_array('profile', 'assessments', 'recovery_summary'),
  'formats', jsonb_build_array('pdf', 'xlsx')
))->>'template_id' as exp_tpl \gset
select set_config('test.exp_tpl', :'exp_tpl', true);

select set_config('request.jwt.claim.sub', :'exp_coach', true);
do $$
declare
  pdf_gen jsonb;
  pdf_dl jsonb;
begin
  pdf_gen := public.report_export_command(jsonb_build_object(
    'operation', 'generate_export',
    'enrolment_id', current_setting('test.exp_enr')::uuid,
    'template_id', current_setting('test.exp_tpl')::uuid,
    'format', 'pdf'
  ));
  assert (pdf_gen->>'contains_recovery')::boolean = true;
  assert pdf_gen->'payload_manifest'->>'mime_type' = 'application/pdf';
  assert pdf_gen::text like '%Confidential MRI%';
  perform set_config('test.pdf_exp_id', pdf_gen->>'export_id', true);

  pdf_dl := public.report_export_command(jsonb_build_object(
    'operation', 'download_export',
    'export_id', (pdf_gen->>'export_id')::uuid
  ));
  assert pdf_dl->>'format' = 'pdf';
end $$;

-- 2. Admin removes view_restricted_recovery -> downloading prior recovery PDF is DENIED!
select set_config('request.jwt.claim.sub', :'exp_adm', true);
select public.staff_permission_command(jsonb_build_object(
  'operation', 'reset_to_default',
  'assignment_id', :'exp_coach_asgn',
  'reason', 'Remove recovery access'
)) as _rm_rec \gset

select set_config('request.jwt.claim.sub', :'exp_coach', true);
do $$
declare
  xls_gen jsonb;
  xls_dl jsonb;
begin
  begin
    perform public.report_export_command(jsonb_build_object(
      'operation', 'download_export',
      'export_id', current_setting('test.pdf_exp_id')::uuid
    ));
    raise exception 'downloading recovery PDF after recovery access removal should fail';
  exception when sqlstate 'PT403' then null; end;

  -- Generating new Excel with same template strips recovery_summary cleanly (zero leakage in sections, chart_sources, hidden_cells)
  xls_gen := public.report_export_command(jsonb_build_object(
    'operation', 'generate_export',
    'enrolment_id', current_setting('test.exp_enr')::uuid,
    'template_id', current_setting('test.exp_tpl')::uuid,
    'format', 'xlsx'
  ));
  assert (xls_gen->>'contains_recovery')::boolean = false;
  assert xls_gen->'omitted_sections' @> '["recovery_summary"]'::jsonb;
  assert xls_gen->'payload_manifest'->>'mime_type' = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  assert not (xls_gen::text like '%Confidential MRI%');
  assert not (xls_gen::text like '%Hamstring%');
  assert jsonb_array_length(xls_gen->'payload_manifest'->'hidden_cells') = 0;
  perform set_config('test.xls_exp_id', xls_gen->>'export_id', true);

  xls_dl := public.report_export_command(jsonb_build_object(
    'operation', 'download_export',
    'export_id', (xls_gen->>'export_id')::uuid
  ));
  assert xls_dl->>'format' = 'xlsx';
end $$;

\if :{?scoped_programmes}
-- Organization admin in another org plus a lead grant for the exporting club.
reset role;
insert into ams_private.programmes(name) values ('Export scope') returning id as export_prog \gset
insert into ams_private.platform_assignments(user_id,role,programme_id)
values (:'exp_out','programme_lead',:'export_prog');
insert into ams_private.programme_participants(programme_id,organization_id,active)
values (:'export_prog',:'exp_org',true);
insert into auth.mfa_factors(user_id,status,factor_type) values (:'exp_out','verified','totp');
set local role authenticated;
select set_config('request.jwt.claim.sub', :'exp_out', true);
select set_config('test.claims','{"aal":"aal2","amr":[{"method":"totp"}]}',true);
do $$ begin
  assert jsonb_array_length(public.get_platform_context()->'roles')=1;
  perform public.report_export_command(jsonb_build_object('operation','generate_export',
    'enrolment_id',current_setting('test.exp_enr'),'format','pdf'));
  raise exception 'lead exported athlete';
exception when sqlstate 'PT403' then null; end $$;
\endif
-- 3. Outside org user denied download
select set_config('request.jwt.claim.sub', :'exp_out', true);
do $$ begin
  begin
    perform public.report_export_command(jsonb_build_object(
      'operation', 'download_export',
      'export_id', current_setting('test.xls_exp_id')::uuid
    ));
    raise exception 'outside org should be denied download';
  exception when sqlstate 'PT403' then null; end;
end $$;

select set_config('test.claims','{"aal":"aal1"}',true);
-- 4. Revoking coach assignment denies downloading even the non-recovery Excel export (P39)
select set_config('request.jwt.claim.sub', :'exp_adm', true);
select public.staff_permission_command(jsonb_build_object(
  'operation', 'revoke_assignment',
  'assignment_id', :'exp_coach_asgn'
)) as _rev_asgn \gset

select set_config('request.jwt.claim.sub', :'exp_coach', true);
do $$ begin
  begin
    perform public.report_export_command(jsonb_build_object(
      'operation', 'download_export',
      'export_id', current_setting('test.xls_exp_id')::uuid
    ));
    raise exception 'revoked coach should be denied download';
  exception when sqlstate 'PT403' then null; end;
end $$;

reset role;
rollback to savepoint stage8_2;
release savepoint stage8_2;
