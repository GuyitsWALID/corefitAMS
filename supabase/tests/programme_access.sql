-- Called inside programme_releases.sql after A has real cycles, pairs and releases.
insert into ams_private.programmes(name) values ('Second programme') returning id as second_prog \gset
insert into ams_private.platform_assignments(user_id,role,programme_id)
values (:'s84_adm','programme_lead',:'second_prog');
insert into auth.mfa_factors(user_id,status,factor_type) values (:'s84_adm','verified','totp');
select set_config('test.second_prog', :'second_prog', true);
select set_config('test.first_prog', :'s84_prog', true);
select set_config('test.first_window', :'w84_b', true);
select set_config('test.first_followup', :'w84_f', true);
select set_config('request.jwt.claim.sub', :'s84_adm', true);

select pg_temp.check_access(not exists (
  select from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='ams_private' and p.proname in ('programme_snapshot_command','programme_window_command',
    'platform_user_command','system_outlook_command','government_privacy_command','check_report_scope',
    'selected_programme','lead_programmes') and has_function_privilege('authenticated',p.oid,'execute')
));

set local role authenticated;
select set_config('test.claims','{"aal":"aal1"}',true);
do $$ begin
  perform public.get_platform_context();
  raise exception 'context without MFA';
exception when sqlstate 'PT403' then null; end $$;
select set_config('test.claims','{"aal":"aal2","amr":[{"method":"totp"}]}',true);

do $$
declare
  a uuid := current_setting('test.first_prog')::uuid;
  b uuid := current_setting('test.second_prog')::uuid;
  args jsonb := jsonb_build_object('programme_id',b,'window_id',current_setting('test.first_window'),
    'baseline_window_id',current_setting('test.first_window'),'followup_window_id',current_setting('test.first_followup'),
    'cycle_id',current_setting('test.c84_id'),'snapshot_id',current_setting('test.snap1_id'),
    'release_id',current_setting('test.rel1_id'),'organization_id',current_setting('test.s84_org'));
  op text;
  request jsonb;
begin
  assert public.get_platform_context()=jsonb_build_object('roles',jsonb_build_array(
    jsonb_build_object('role','programme_lead','programme_id',b)));
  assert public.programme_snapshot_command('{"operation":"list_cycles_and_snapshots"}')->'cycles'='[]'::jsonb;
  assert public.system_outlook_command('programme_reports')->'cycles'='[]'::jsonb;
  begin
    perform public.system_outlook_command('programme_reports',jsonb_build_object('programme_id',a));
    raise exception 'foreign reports';
  exception when sqlstate 'PT403' then null; end;
  foreach op in array array['create_window','enroll_participant','assign_designated_test','publish_announcement',
    'create_cycle','freeze_snapshot','get_snapshot','evaluate_snapshot_release','query_filtered_slice',
    'approve_release','get_release','list_releases'] loop
    request := args || jsonb_build_object('operation',op);
    begin
      case
        when op in ('create_window','enroll_participant') then
          perform public.programme_window_command(request || jsonb_build_object('programme_id',a,
            'title','Unauthorized','starts_on','2027-01-01','ends_on','2027-01-05'));
        when op in ('assign_designated_test','publish_announcement') then
          perform public.programme_window_command(request);
        when op in ('create_cycle','freeze_snapshot','get_snapshot') then
          perform public.programme_snapshot_command(request);
        when op in ('evaluate_snapshot_release','query_filtered_slice') then
          perform public.government_privacy_command(request);
        else perform public.programme_release_command(request);
      end case;
      raise exception 'foreign % accepted',op;
    exception when sqlstate 'PT403' then null; end;
  end loop;
end $$;
reset role;

-- Simulate reconnect with a newly issued session and the same user.
insert into auth.sessions(id,user_id) values (gen_random_uuid(),:'s84_adm') returning id as reconnect_id \gset
set local role authenticated;
select set_config('test.claims',jsonb_build_object('session_id',:'reconnect_id','aal','aal2',
  'amr','[{"method":"totp"}]'::jsonb)::text,true);
select pg_temp.check_access(public.get_platform_context()->'roles'->0->>'programme_id'=:'second_prog');
reset role;

-- Second grant on the same session. Explicit scope must win over resource IDs.
insert into ams_private.platform_assignments(user_id,role,programme_id)
values (:'s84_adm','programme_lead',:'s84_prog');
set local role authenticated;
do $$
declare
  a jsonb := jsonb_build_object('programme_id',current_setting('test.first_prog'));
  b jsonb := jsonb_build_object('programme_id',current_setting('test.second_prog'));
  rel jsonb := jsonb_build_object('operation','get_release','release_id',current_setting('test.rel1_id'));
begin
  assert jsonb_array_length(public.get_platform_context()->'roles')=2;
  begin
    perform public.system_outlook_command('executive_kpis');
    raise exception 'mixed programmes';
  exception when sqlstate 'PT422' then assert sqlerrm='programme_selection_required'; end;
  begin
    perform public.programme_release_command(rel);
    raise exception 'implicit release scope';
  exception when sqlstate 'PT422' then assert sqlerrm='programme_selection_required'; end;
  begin
    perform public.programme_release_command(rel || b);
    raise exception 'wrong selected programme';
  exception when sqlstate 'PT403' then null; end;
  assert public.programme_release_command(rel || a)->>'release_id'=current_setting('test.rel1_id');
  assert jsonb_array_length(public.system_outlook_command('programme_reports',a)->'cycles')=1;
  assert public.system_outlook_command('programme_reports',b)->'cycles'='[]'::jsonb;
end $$;
reset role;
update ams_private.platform_assignments set revoked_at=clock_timestamp()
where user_id=:'s84_adm' and programme_id=:'s84_prog';
set local role authenticated;
select pg_temp.check_access(jsonb_array_length(public.get_platform_context()->'roles')=1);
select pg_temp.check_access(public.system_outlook_command('programme_reports')->'cycles'='[]'::jsonb);
reset role;
update ams_private.programmes set active=false where id=:'second_prog';
set local role authenticated;
select pg_temp.check_access(public.get_platform_context()='{"roles":[]}'::jsonb);
do $$ begin
  perform public.programme_release_command(jsonb_build_object('operation','get_release',
    'programme_id',current_setting('test.first_prog'),'release_id',current_setting('test.rel1_id')));
  raise exception 'stale release access';
exception when sqlstate 'PT403' then null; end $$;
reset role;
