savepoint programme_windows;

insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'pl-54@example.invalid', now()) returning id as pl54 \gset
insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'adm1-54@example.invalid', now()) returning id as adm1_54 \gset
insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'adm2-54@example.invalid', now()) returning id as adm2_54 \gset
insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'late-adm-54@example.invalid', now()) returning id as late_adm \gset
insert into auth.sessions(id, user_id)
  values (:'pl54', :'pl54'), (:'adm1_54', :'adm1_54'), (:'adm2_54', :'adm2_54'), (:'late_adm', :'late_adm');
insert into auth.mfa_factors(user_id, status, factor_type) values (:'pl54', 'verified', 'totp');

select gen_random_uuid() as prog54 \gset
\if :{?scoped_programmes}
insert into ams_private.programmes(id,name) values (:'prog54','Test programme');
\endif
insert into ams_private.platform_assignments(user_id, role, programme_id)
  values (:'pl54', 'programme_lead', :'prog54');

insert into ams_private.organizations(name) values ('Participating Org 54') returning id as org_p54 \gset
insert into ams_private.organizations(name) values ('Non-Participating Org 54') returning id as org_np54 \gset
insert into ams_private.branches(organization_id, name) values (:'org_p54', 'Main 54') returning id as br54 \gset
update ams_private.organizations set default_branch_id = :'br54' where id = :'org_p54';

insert into ams_private.staff_assignments(user_id, organization_id, role, actions)
  values (:'adm1_54', :'org_p54', 'organization_administrator', '{entry,finalize,register_athletes,manage_invitations}'),
         (:'adm2_54', :'org_np54', 'organization_administrator', '{entry,finalize,register_athletes,manage_invitations}');

select v.id as sp54 from ams_private.protocol_versions v
  join ams_private.protocols p on p.id = v.protocol_id where p.source_key = 'sprint_30m_splits' and v.version_number = 1 \gset
select v.id as cmj_draft from ams_private.protocol_versions v
  join ams_private.protocols p on p.id = v.protocol_id where p.source_key = 'cmj_jump' and v.version_number = 1 \gset
select set_config('test.cmj_draft', :'cmj_draft', true);

set local role authenticated;
select set_config('request.jwt.claim.sub', :'pl54', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);

-- 2. Publish & designate 30m Sprint, enroll Participating Org, create window, assign test, announce idempotently (P75)
select public.protocol_library_command(jsonb_build_object('operation','publish_version','version_id',:'sp54'));
select public.protocol_library_command(jsonb_build_object('operation','designate_for_reporting','version_id',:'sp54','designated',true));

select public.programme_window_command(jsonb_build_object(
  'operation','enroll_participant','programme_id',:'prog54','organization_id',:'org_p54'
));
select public.programme_window_command(jsonb_build_object(
  'operation','create_window','programme_id',:'prog54',
  'title','Q1 National Assessment Window','starts_on','2026-01-01','ends_on','2026-03-31'
))->>'window_id' as win54 \gset
select public.programme_window_command(jsonb_build_object(
  'operation','assign_designated_test','window_id',:'win54','protocol_version_id',:'sp54','is_required',true
));

select set_config('test.win54', :'win54', true);
-- 1. Unpublished draft CANNOT be announced (P75)
do $$ begin
  perform public.programme_window_command(jsonb_build_object(
    'operation', 'publish_announcement', 'occurrence_id', gen_random_uuid(),
    'window_id', current_setting('test.win54'), 'protocol_version_id', current_setting('test.cmj_draft', true), 'is_required', true
  ));
  raise exception 'draft announcement allowed';
exception when sqlstate 'PT422' then null; end $$;

select gen_random_uuid() as occ54 \gset
select public.programme_window_command(jsonb_build_object(
  'operation','publish_announcement','occurrence_id',:'occ54',
  'protocol_version_id',:'sp54','window_id',:'win54','is_required',true,
  'change_summary','Q1 30m Sprint required window'
)) as ann1 \gset
-- 1 participating admin * 2 channels (in_app, email) = 2 mandatory notices; non-participating org gets 0!
select pg_temp.check_access((:'ann1'::jsonb->>'notices_queued')::int = 2);
select pg_temp.check_access((:'ann1'::jsonb->>'category') = 'administrative');

\if :{?scoped_programmes}
select set_config('test.occ54', :'occ54', true);
select set_config('test.sp54', :'sp54', true);
do $$
declare another uuid;
begin
  another := (public.programme_window_command('{"operation":"create_window","title":"Other window",
    "starts_on":"2027-01-01","ends_on":"2027-01-05"}')->>'window_id')::uuid;
  begin
    perform public.programme_window_command(jsonb_build_object('operation','publish_announcement',
      'window_id',another,'occurrence_id',current_setting('test.occ54'),
      'protocol_version_id',current_setting('test.sp54')));
    raise exception 'reused occurrence across windows';
  exception when sqlstate 'PT403' then null; end;
end $$;
\endif
-- Retrying publication with same occurrence_id creates ZERO duplicate notices (P75)
select pg_temp.check_access((public.programme_window_command(jsonb_build_object(
  'operation','publish_announcement','occurrence_id',:'occ54',
  'protocol_version_id',:'sp54','window_id',:'win54','is_required',true,
  'change_summary','Q1 30m Sprint required window'
))->>'notices_queued')::int = 0);
reset role;

-- 3. New admin joining AFTER publication finds existing releases without receiving old alert backlog (P75)
insert into ams_private.staff_assignments(user_id, organization_id, role, actions)
  values (:'late_adm', :'org_p54', 'organization_administrator', '{entry,finalize,register_athletes,manage_invitations}');
select pg_temp.check_access(not exists(select 1 from ams_private.staff_notices where recipient = :'late_adm'));

set local role authenticated;
select set_config('request.jwt.claim.sub', :'late_adm', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
select pg_temp.check_access(jsonb_array_length(public.programme_window_command(jsonb_build_object(
  'operation','list_releases','organization_id',:'org_p54'
))->'releases') = 1);

\if :{?scoped_programmes}
select set_config('request.jwt.claim.sub', :'adm2_54', true);
select pg_temp.check_access(public.programme_window_command(jsonb_build_object(
  'operation','list_releases','organization_id',:'org_np54'
))->'releases'='[]'::jsonb);
select set_config('request.jwt.claim.sub', :'late_adm', true);
\endif

-- 4. P20: Local sprint copy CANNOT satisfy the designated programme window test; compliant designated sprint DOES!
select public.protocol_library_command(jsonb_build_object(
  'operation','duplicate_shared_to_local','organization_id',:'org_p54','source_version_id',:'sp54','name_en','Local 20m Sprint'
))->>'version_id' as local_v1 \gset
select public.protocol_library_command(jsonb_build_object('operation','publish_version','version_id',:'local_v1'));
reset role;

insert into ams_private.athletes(ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
  values ('AMS-PW54001', 'Elias', 'Mekonnen', 'Tola', '2010-03-03', 'verified', 'photos/e54.jpg')
  returning id as ath54 \gset
insert into ams_private.enrolments(organization_id, athlete_ref, athlete_id, status)
  values (:'org_p54', :'ath54', :'ath54', 'active') returning id as enr54 \gset
insert into ams_private.enrolment_branches(organization_id, enrolment_id, branch_id, is_primary)
  values (:'org_p54', :'enr54', :'br54', true);

set local role authenticated;
select set_config('request.jwt.claim.sub', :'late_adm', true);
select public.assessment_scoring_command(jsonb_build_object(
  'operation','open_session','enrolment_id',:'enr54','protocol_version_id',:'local_v1'
))->>'session_id' as s_local \gset
select public.assessment_scoring_command(jsonb_build_object(
  'operation','record_attempt','session_id',:'s_local','readings','{"split_10m_s":1.85,"split_30m_s":4.45}'::jsonb
));
select public.protocol_validation_command(jsonb_build_object('operation','evaluate_session','session_id',:'s_local'));
select pg_temp.check_access((public.programme_window_command(jsonb_build_object(
  'operation','check_window_completion','window_id',:'win54','session_id',:'s_local'
))->>'completes_designated_test')::boolean = false);

select public.assessment_scoring_command(jsonb_build_object(
  'operation','open_session','enrolment_id',:'enr54','protocol_version_id',:'sp54'
))->>'session_id' as s_desig \gset
select public.assessment_scoring_command(jsonb_build_object(
  'operation','record_attempt','session_id',:'s_desig','readings','{"split_10m_s":1.85,"split_30m_s":4.45}'::jsonb
));
select public.protocol_validation_command(jsonb_build_object('operation','evaluate_session','session_id',:'s_desig'));
select pg_temp.check_access((public.programme_window_command(jsonb_build_object(
  'operation','check_window_completion','window_id',:'win54','session_id',:'s_desig'
))->>'completes_designated_test')::boolean = true);
reset role;

rollback to programme_windows;
