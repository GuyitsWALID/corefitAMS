savepoint protocol_library;

insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'pl-51@example.invalid', now()) returning id as pl51 \gset
insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'adm-51@example.invalid', now()) returning id as adm51 \gset
insert into auth.sessions(id, user_id) values (:'pl51', :'pl51'), (:'adm51', :'adm51');
insert into auth.mfa_factors(user_id, status, factor_type) values (:'pl51', 'verified', 'totp');
insert into ams_private.platform_assignments(user_id, role, programme_id)
  values (:'pl51', 'programme_lead', gen_random_uuid());

insert into ams_private.organizations(name) values ('Academy 51') returning id as org51 \gset
insert into ams_private.branches(organization_id, name) values (:'org51', 'Main 51') returning id as br51 \gset
update ams_private.organizations set default_branch_id = :'br51' where id = :'org51';
insert into ams_private.staff_assignments(user_id, organization_id, role, actions)
  values (:'adm51', :'org51', 'organization_administrator', '{entry,finalize,register_athletes,manage_invitations}');

-- 1. Unpublished sourced drafts stay hidden from organizations (P74)
set local role authenticated;
select set_config('request.jwt.claim.sub', :'adm51', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
select pg_temp.check_access(jsonb_array_length(public.protocol_library_command(jsonb_build_object(
  'operation', 'list_catalogue', 'organization_id', :'org51'
))->'versions') = 0);

-- 2. Programme Lead (AAL2) sees seeded drafts, edits one, and re-running seed preserves reviewer edits (P74)
select set_config('request.jwt.claim.sub', :'pl51', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
select pg_temp.check_access(jsonb_array_length(public.protocol_library_command('{"operation":"list_catalogue"}'::jsonb)->'versions') >= 4);
reset role;

select v.id as sprint_v1 from ams_private.protocol_versions v
  join ams_private.protocols p on p.id = v.protocol_id
  where p.source_key = 'sprint_30m_splits' and v.version_number = 1 \gset
select set_config('test.sprint_v1', :'sprint_v1', true);

set local role authenticated;
select set_config('request.jwt.claim.sub', :'pl51', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
select pg_temp.check_access((public.protocol_library_command(jsonb_build_object(
  'operation', 'edit_draft', 'version_id', :'sprint_v1', 'purpose', 'Reviewed Ethiopia U17 sprint'
))->>'reviewer_edited')::boolean = true);
reset role;

-- Re-seed same source_revision: reviewer edit survives!
select ams_private.seed_research_draft(
  'sprint_30m_splits', '2026-research-r1', 'speed', '30m Sprint', '30 ሜ', 'Overwritten?',
  'Gates', 'timing_gate', 3, 'best_overall', 'lower_is_better', 'split_30m_s', '[]'::jsonb, 'En', 'Am'
);
select pg_temp.check_access((select purpose = 'Reviewed Ethiopia U17 sprint' from ams_private.protocol_versions where id = :'sprint_v1'));

-- 3. Publish shared v1 + designate for reporting; subsequent edits to published v1 MUST fail (P02, P74)
set local role authenticated;
select set_config('request.jwt.claim.sub', :'pl51', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);
select pg_temp.check_access((public.protocol_library_command(jsonb_build_object(
  'operation', 'publish_version', 'version_id', :'sprint_v1'
))->>'status') = 'published');
select pg_temp.check_access((public.protocol_library_command(jsonb_build_object(
  'operation', 'designate_for_reporting', 'version_id', :'sprint_v1', 'designated', true
))->>'reporting_designated')::boolean = true);

do $$ begin
  perform public.protocol_library_command(jsonb_build_object(
    'operation', 'edit_draft', 'version_id', current_setting('test.sprint_v1', true), 'scoring_rule', 'mean'
  ));
  raise exception 'published version mutated';
exception when sqlstate 'PT409' then null; end $$;

-- Creating v2 leaves published v1 intact
select pg_temp.check_access((public.protocol_library_command(jsonb_build_object(
  'operation', 'new_version', 'version_id', :'sprint_v1', 'scoring_rule', 'independent_best'
))->>'version_number')::int = 2);

-- 4. Org Admin duplicates published shared v1 -> retains provenance, clears reporting_designated (P24, P74)
select set_config('request.jwt.claim.sub', :'adm51', true);
select set_config('test.claims', '{"aal":"aal1"}', true);
select public.protocol_library_command(jsonb_build_object(
  'operation', 'duplicate_shared_to_local', 'organization_id', :'org51', 'source_version_id', :'sprint_v1'
)) as local_copy \gset
select pg_temp.check_access((:'local_copy'::jsonb->>'copied_from_version_id') = :'sprint_v1');
select pg_temp.check_access((:'local_copy'::jsonb->>'reporting_designated')::boolean = false);

-- Unsupported scoring rule rejected (P24)
do $$ begin
  perform public.protocol_library_command(jsonb_build_object(
    'operation', 'create_local_draft', 'organization_id', (select id from ams_private.organizations where name = 'Academy 51'),
    'name_en', 'Bad Test', 'scoring_rule', 'arbitrary_js_eval', 'improvement_direction', 'lower_is_better', 'designated_metric', 'x'
  ));
  raise exception 'unsupported rule accepted';
exception when sqlstate 'PT422' then null; end $$;
reset role;

rollback to protocol_library;
