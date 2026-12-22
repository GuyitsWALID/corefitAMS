savepoint authoring;
select pg_temp.check_access(not has_function_privilege('authenticated','ams_private.scoped_protocol_library(jsonb)','execute'));
select pg_temp.check_access(not has_function_privilege('anon','public.protocol_library_command(jsonb)','execute'));
select pg_temp.check_access((select count(*) from ams_private.protocol_versions where status='template')=4);
insert into auth.users(id,email,email_confirmed_at) values (gen_random_uuid(),'review@example.invalid',now()) returning id as author \gset
insert into auth.sessions(id,user_id) values (:'author',:'author');
insert into auth.mfa_factors(user_id,status,factor_type) values (:'author','verified','totp');
insert into ams_private.programmes(name) values ('Review programme') returning id as author_prog \gset
insert into ams_private.platform_assignments(user_id,role,programme_id) values (:'author','programme_lead',:'author_prog');
select set_config('request.jwt.claim.sub',:'author',true);
select set_config('test.claims','{"aal":"aal1"}',true);
set local role authenticated;
do $$ begin
  perform public.protocol_library_command('{"operation":"list_templates"}');
  raise exception 'low assurance template access';
exception when sqlstate 'PT403' then null; end $$;
select set_config('test.claims','{"aal":"aal2","amr":[{"method":"totp"}]}',true);
do $$
declare
  templates jsonb;
  draft jsonb;
  created jsonb;
  d jsonb;
  ref jsonb;
  evidence jsonb := jsonb_build_object('approval_reference','TEST-48','approval_authority','Synthetic ministry',
    'approval_date',current_date);
  published jsonb;
  next_draft jsonb;
  bad jsonb;
begin
  assert public.protocol_library_command('{"operation":"list_catalogue"}')->'versions'='[]'::jsonb;
  assert (select (item->>'count')::int from jsonb_array_elements(
    public.system_outlook_command('executive_kpis')->'action_queue') item
    where item->>'type'='draft_protocols')=0;
  templates := public.protocol_library_command('{"operation":"list_templates"}')->'templates';
  assert jsonb_array_length(templates)=4;
  assert public.protocol_library_command('{"operation":"list_catalogue"}')->'versions'='[]'::jsonb;
  for d in select value from jsonb_array_elements(templates) loop
    draft := public.protocol_library_command(jsonb_build_object('operation','create_shared_draft','template_key',d->>'template_key'));
    assert draft->'definition'=d->'definition' and draft->>'status'='draft';
  end loop;
  d := templates->0->'definition' || '{"name_en":"Blank form","attempt_limit":4}'::jsonb;
  foreach bad in array array['{"metrics_schema":[]}'::jsonb,'{"attempt_limit":21}'::jsonb,
    '{"designated_metric":"missing"}'::jsonb,'{"scoring_rule":"formula"}'::jsonb,
    '{"metrics_schema":[{"code":"height_cm","unit":"cm","min":20,"max":10}]}'::jsonb] loop
    begin
      perform public.protocol_library_command(jsonb_build_object('operation','create_shared_draft','definition',d || bad));
      raise exception 'bad definition accepted';
    exception when sqlstate 'PT422' then null; end;
  end loop;
  created := public.protocol_library_command(jsonb_build_object('operation','create_shared_draft','definition',d));
  assert created->'definition'=d and created->>'template_key' is null;
  ref := jsonb_build_object('version_id',created->>'version_id');
  assert created->'draft_revision'='1'::jsonb;
  foreach bad in array array['{"operation":"edit_draft"}'::jsonb,
    '{"operation":"publish_version"}'::jsonb,'{"operation":"edit_draft","expected_revision":"1"}'::jsonb] loop
    begin
      perform public.protocol_library_command(ref || bad || evidence);
      raise exception 'missing or invalid revision accepted';
    exception when sqlstate 'PT409' then assert sqlerrm='draft_changed'; end;
  end loop;
  ref := ref || jsonb_build_object('expected_revision',created->'draft_revision');
  d := templates->3->'definition' || '{"name_en":"Edited name","eligibility":"U17"}'::jsonb;
  draft := public.protocol_library_command(ref || jsonb_build_object('operation','edit_draft','definition',d));
  assert draft->'draft_revision'='2'::jsonb;
  ref := ref || jsonb_build_object('expected_revision',draft->'draft_revision');
  assert public.protocol_library_command(ref || '{"operation":"get_version"}')->'definition'=d;
  begin
    perform public.protocol_library_command(ref || '{"operation":"new_version"}');
    raise exception 'revision before publication';
  exception when sqlstate 'PT409' then null; end;
  ref := ref || '{"operation":"publish_version"}';
  foreach bad in array array['{}'::jsonb,evidence || '{"approval_authority":" "}',
      evidence || jsonb_build_object('approval_date',current_date+1)] loop
    begin
      perform public.protocol_library_command(ref || bad);
      raise exception 'missing evidence accepted';
    exception when sqlstate 'PT422' then assert sqlerrm='approval_required'; end;
  end loop;
  published := public.protocol_library_command(ref || evidence);
  assert published @> evidence and published->>'status'='published' and published->'definition'=d;
  assert public.protocol_library_command((ref-'expected_revision') || '{"approval_reference":"changed"}')=published;
  begin
    perform public.protocol_library_command(ref || '{"operation":"edit_draft","purpose":"overwrite"}');
    raise exception 'edited publication';
  exception when sqlstate 'PT409' then null; end;
  next_draft := public.protocol_library_command(ref || '{"operation":"new_version"}');
  assert next_draft->'draft_revision'='1'::jsonb and next_draft->'definition'=d and next_draft->>'version_number'='2'
    and next_draft->>'approval_reference' is null and next_draft->>'status'='draft'
    and next_draft->>'reporting_designated'='false';
  perform public.protocol_library_command(jsonb_build_object('operation','edit_draft',
    'version_id',next_draft->>'version_id','expected_revision',next_draft->'draft_revision','definition',d || '{"name_en":"Revised"}'));
  assert public.protocol_library_command(ref || '{"operation":"get_version"}')=published;
  perform set_config('test.published',published->>'version_id',true);
  perform set_config('test.draft',next_draft->>'version_id',true);
end $$;
reset role;
do $$ begin
  update ams_private.protocol_versions set approval_reference='changed' where id=current_setting('test.published')::uuid;
  raise exception 'approval changed';
exception when sqlstate 'PT409' then null; end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub',:'other',true);
select set_config('test.claims','{"aal":"aal1"}',true);
do $$
declare op text; local_copy jsonb;
begin
  foreach op in array array['list_templates','create_shared_draft','edit_draft','publish_version','new_version','get_version'] loop
    begin
      perform public.protocol_library_command(jsonb_build_object('operation',op,'version_id',current_setting('test.draft')));
      raise exception 'unprivileged %',op;
    exception when sqlstate 'PT403' then null; end;
  end loop;
  assert jsonb_array_length(public.protocol_library_command('{"operation":"list_catalogue"}')->'versions')=1;
  local_copy := public.protocol_library_command(jsonb_build_object('operation','duplicate_shared_to_local',
    'organization_id',current_setting('test.copy_org'),'source_version_id',current_setting('test.published')));
  assert local_copy->>'reporting_designated'='false';
  perform set_config('test.local_copy',local_copy->>'version_id',true);
  perform public.protocol_library_command(jsonb_build_object('operation','publish_version','version_id',local_copy->>'version_id'));
  begin
    perform public.protocol_library_command(jsonb_build_object('operation','designate_for_reporting','version_id',local_copy->>'version_id'));
    raise exception 'designated local copy';
  exception when sqlstate 'PT403' then null; end;
end $$;
select set_config('request.jwt.claim.sub',:'author',true);
select set_config('test.claims','{"aal":"aal2","amr":[{"method":"totp"}]}',true);
do $$
declare win uuid;
begin
  win := (public.programme_window_command('{"operation":"create_window","title":"Test",
    "starts_on":"2027-01-01","ends_on":"2027-01-05"}')->>'window_id')::uuid;
  begin
    perform public.programme_window_command(jsonb_build_object('operation','assign_designated_test',
      'window_id',win,'protocol_version_id',current_setting('test.local_copy')));
    raise exception 'local copy accepted as shared requirement';
  exception when sqlstate 'PT422' then assert sqlerrm='version_not_designated'; end;
  perform public.protocol_library_command(jsonb_build_object('operation','designate_for_reporting',
    'version_id',current_setting('test.published')));
  assert public.programme_window_command(jsonb_build_object('operation','assign_designated_test',
    'window_id',win,'protocol_version_id',current_setting('test.published')))->>'assigned'='true';
end $$;
reset role;
update ams_private.platform_assignments set revoked_at=clock_timestamp() where user_id=:'author';
set local role authenticated;
do $$ begin
  perform public.protocol_library_command(jsonb_build_object('operation','get_version',
    'version_id',current_setting('test.draft')));
  raise exception 'revoked lead read a draft';
exception when sqlstate 'PT403' then null; end $$;
reset role;
rollback to authoring;
release savepoint authoring;
