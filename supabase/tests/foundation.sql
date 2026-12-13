-- Compare the exact one-assignment fixture in addition to the existing
-- multi-scope and fully revoked responses.
savepoint fixture;
insert into organizations(id,name) values ('00000000-0000-4000-8000-000000000001','Example Academy');
insert into branches(id,organization_id,name) values
  ('00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001','Example branch');
insert into staff_assignments(id,user_id,organization_id,branch_id,role,actions) values
  ('00000000-0000-4000-8000-000000000003',:'coach','00000000-0000-4000-8000-000000000001',
   '00000000-0000-4000-8000-000000000002','performance_coach','{entry}');
set local role authenticated;
select pg_temp.check_access(public.get_workspace_context()=(:'contract'::jsonb->'get_workspace_context'));
reset role;
create temporary table sample_days(id uuid default gen_random_uuid(), day date, translations jsonb);
insert into sample_days(day,translations) values
  ('2023-09-11','{"en":"Run","am":"ሩጥ"}'), ('2023-09-12','{"en":"Rest"}');
do $$
declare zone text;
begin
  foreach zone in array array['Pacific/Kiritimati','America/Los_Angeles','Africa/Addis_Ababa'] loop
    perform set_config('TimeZone',zone,true);
    assert (select bool_and(localized_content(id,day,translations,'am') =
      jsonb_build_object('protocol_id',id,'calendar_day','2023-09-11','instructions','ሩጥ')
      and localized_content(id,day,translations,'en')->>'instructions'='Run')
      from sample_days where day='2023-09-11');
    assert (select localized_content(id,day,translations,'am')->>'instructions'='Rest'
      from sample_days where day='2023-09-12');
  end loop;
end $$;
rollback to fixture;
