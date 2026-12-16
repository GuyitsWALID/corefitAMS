savepoint versioned_scoring;

insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'pl-52@example.invalid', now()) returning id as pl52 \gset
insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'adm-52@example.invalid', now()) returning id as adm52 \gset
insert into auth.sessions(id, user_id) values (:'pl52', :'pl52'), (:'adm52', :'adm52');
insert into auth.mfa_factors(user_id, status, factor_type) values (:'pl52', 'verified', 'totp');
insert into ams_private.platform_assignments(user_id, role, programme_id)
  values (:'pl52', 'programme_lead', gen_random_uuid());

insert into ams_private.organizations(name) values ('Academy 52') returning id as org52 \gset
insert into ams_private.branches(organization_id, name) values (:'org52', 'Main 52') returning id as br52 \gset
update ams_private.organizations set default_branch_id = :'br52' where id = :'org52';
insert into ams_private.staff_assignments(user_id, organization_id, role, actions)
  values (:'adm52', :'org52', 'organization_administrator', '{entry,finalize,register_athletes,manage_invitations}');

insert into ams_private.athletes(ams_number, given_name, father_name, grandfather_name, date_of_birth, identity_status, photo_ref)
  values ('AMS-SC52001', 'Abel', 'Teka', 'Mamo', '2010-05-05', 'verified', 'photos/a52.jpg')
  returning id as ath52 \gset
insert into ams_private.enrolments(organization_id, athlete_ref, athlete_id, status)
  values (:'org52', :'ath52', :'ath52', 'active') returning id as enr52 \gset
insert into ams_private.enrolment_branches(organization_id, enrolment_id, branch_id, is_primary)
  values (:'org52', :'enr52', :'br52', true);

-- Publish 30m Sprint (best_overall v1 + independent_best v2) and Knee-to-Wall bilateral v1
select v.id as sp_v1 from ams_private.protocol_versions v
  join ams_private.protocols p on p.id = v.protocol_id where p.source_key = 'sprint_30m_splits' and v.version_number = 1 \gset
select v.id as ktw_v1 from ams_private.protocol_versions v
  join ams_private.protocols p on p.id = v.protocol_id where p.source_key = 'knee_to_wall_bilateral' and v.version_number = 1 \gset

set local role authenticated;
select set_config('request.jwt.claim.sub', :'pl52', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
select public.protocol_library_command(jsonb_build_object('operation','publish_version','version_id',:'sp_v1'));
select public.protocol_library_command(jsonb_build_object('operation','new_version','version_id',:'sp_v1','scoring_rule','independent_best'))->>'version_id' as sp_v2 \gset
select public.protocol_library_command(jsonb_build_object('operation','publish_version','version_id',:'sp_v2'));
select public.protocol_library_command(jsonb_build_object('operation','publish_version','version_id',:'ktw_v1'));

-- 1. P26 best_overall: (1.82, 4.58), (1.85, 4.45) + invalid faster (1.70, 4.10) -> (1.85, 4.45) + segment 2.60
select set_config('request.jwt.claim.sub', :'adm52', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
select public.assessment_scoring_command(jsonb_build_object(
  'operation','open_session','enrolment_id',:'enr52','protocol_version_id',:'sp_v1'
))->>'session_id' as s_best \gset
select public.assessment_scoring_command(jsonb_build_object(
  'operation','record_attempt','session_id',:'s_best','readings','{"split_10m_s":1.82,"split_30m_s":4.58}'::jsonb
))->>'attempt_id' as run1 \gset
select public.assessment_scoring_command(jsonb_build_object(
  'operation','record_attempt','session_id',:'s_best','readings','{"split_10m_s":1.85,"split_30m_s":4.45}'::jsonb
))->>'attempt_id' as run2 \gset
select public.assessment_scoring_command(jsonb_build_object(
  'operation','record_attempt','session_id',:'s_best','validity','invalid','invalid_reason','False start',
  'readings','{"split_10m_s":1.70,"split_30m_s":4.10}'::jsonb
));
select public.assessment_scoring_command(jsonb_build_object('operation','score_session','session_id',:'s_best')) as sc_best \gset
select pg_temp.check_access((:'sc_best'::jsonb->'outputs'->'split_10m_s'->>'value')::numeric = 1.85);
select pg_temp.check_access((:'sc_best'::jsonb->'outputs'->'split_30m_s'->>'value')::numeric = 4.45);
select pg_temp.check_access((:'sc_best'::jsonb->'outputs'->'segment_10_30m_s'->>'value')::numeric = 2.60);
select pg_temp.check_access((:'sc_best'::jsonb->'outputs'->'split_30m_s'->>'source_attempt_id') = :'run2');

-- 2. P26 independent_best (v2): same two runs -> (1.82 from run1, 4.45 from run2)
select public.assessment_scoring_command(jsonb_build_object(
  'operation','open_session','enrolment_id',:'enr52','protocol_version_id',:'sp_v2'
))->>'session_id' as s_ind \gset
select public.assessment_scoring_command(jsonb_build_object(
  'operation','record_attempt','session_id',:'s_ind','readings','{"split_10m_s":1.82,"split_30m_s":4.58}'::jsonb
))->>'attempt_id' as irun1 \gset
select public.assessment_scoring_command(jsonb_build_object(
  'operation','record_attempt','session_id',:'s_ind','readings','{"split_10m_s":1.85,"split_30m_s":4.45}'::jsonb
))->>'attempt_id' as irun2 \gset
select public.assessment_scoring_command(jsonb_build_object('operation','score_session','session_id',:'s_ind')) as sc_ind \gset
select pg_temp.check_access((:'sc_ind'::jsonb->'outputs'->'split_10m_s'->>'value')::numeric = 1.82);
select pg_temp.check_access((:'sc_ind'::jsonb->'outputs'->'split_10m_s'->>'source_attempt_id') = :'irun1');
select pg_temp.check_access((:'sc_ind'::jsonb->'outputs'->'split_30m_s'->>'value')::numeric = 4.45);
select pg_temp.check_access((:'sc_ind'::jsonb->'outputs'->'split_30m_s'->>'source_attempt_id') = :'irun2');

-- 3. P25 bilateral asymmetry: missing side -> unavailable; left=10/right=12 -> gap=2; corrected to 11/12 -> gap=1 (rev 1 intact!)
select public.assessment_scoring_command(jsonb_build_object(
  'operation','open_session','enrolment_id',:'enr52','protocol_version_id',:'ktw_v1',
  'qualitative_observation','Slight heel lift on left'
))->>'session_id' as s_ktw \gset
select public.assessment_scoring_command(jsonb_build_object(
  'operation','record_attempt','session_id',:'s_ktw','readings','{"left_cm":10}'::jsonb
))->>'attempt_id' as k_att \gset
select public.assessment_scoring_command(jsonb_build_object('operation','score_session','session_id',:'s_ktw')) as sc_inc \gset
select pg_temp.check_access((:'sc_inc'::jsonb->'outputs'->'left_cm'->>'value')::numeric = 10);
select pg_temp.check_access((:'sc_inc'::jsonb->'outputs'->'asymmetry_cm'->>'status') = 'unavailable');

select public.assessment_scoring_command(jsonb_build_object(
  'operation','correct_attempt_and_rescore','attempt_id',:'k_att','readings','{"left_cm":10,"right_cm":12}'::jsonb
)) as sc_r2 \gset
select pg_temp.check_access((:'sc_r2'::jsonb->'outputs'->'asymmetry_cm'->>'value')::numeric = 2);

select public.assessment_scoring_command(jsonb_build_object(
  'operation','correct_attempt_and_rescore','attempt_id',:'k_att','readings','{"left_cm":11,"right_cm":12}'::jsonb
)) as sc_r3 \gset
select pg_temp.check_access((:'sc_r3'::jsonb->'outputs'->'asymmetry_cm'->>'value')::numeric = 1);
select pg_temp.check_access((:'sc_r3'::jsonb->>'revision')::int = 3);
reset role;

-- Earlier revisions remain intact in scored_outputs!
select pg_temp.check_access((select count(*) from ams_private.scored_outputs where session_id = :'s_ktw') = 3);
select pg_temp.check_access((select (outputs->'asymmetry_cm'->>'value')::numeric = 2 from ams_private.scored_outputs where session_id = :'s_ktw' and revision = 2));

rollback to versioned_scoring;
