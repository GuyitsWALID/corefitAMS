-- Existing coach has branch-wide Bole finalization and one Yeka site for entry.
insert into teams(organization_id,name) values (:'org','A') returning id as squad \gset
insert into teams(organization_id,name) values (:'outside','B') returning id as foreign_team \gset
insert into sites(organization_id,branch_id,name) values (:'org',:'yeka','Gym') returning id as gym \gset
insert into staff_assignments(user_id,organization_id,role,branch_id,team_id,actions)
values (:'coach',:'org','performance_coach',:'yeka',:'squad','{entry}'),
       (:'coach',:'org','head_coach',:'bole',null,'{}');
update staff_assignments set actions='{finalize}' where user_id=:'coach' and organization_id=:'outside';

create function pg_temp.check_access(ok boolean) returns void language plpgsql
as $$ begin assert ok; end $$;
set local role authenticated;
select pg_temp.check_access(can_act(:'org','finalize',:'bole'));
select pg_temp.check_access(not can_act(:'org','finalize',:'yeka',:'pitch',:'squad'));
select pg_temp.check_access(not can_act(:'org','finalize',:'bole',:'pitch'));
select pg_temp.check_access(not can_act(:'org','finalize',:'bole',null,:'foreign_team'));
select pg_temp.check_access(not can_act(:'org','finalize'));
select pg_temp.check_access(can_act(:'org','entry',:'yeka',:'pitch'));
select pg_temp.check_access(can_act(:'org','entry',:'yeka',:'gym',:'squad'));
select pg_temp.check_access(not can_act(:'org','entry',:'yeka',:'gym'));
select pg_temp.check_access(not can_act(:'outside','finalize'));
select pg_temp.check_access(not can_act(:'org','entry',:'bole'));
reset role;
update organizations set active=false where id=:'org';
set local role authenticated;
select pg_temp.check_access(not can_act(:'org','finalize',:'bole'));
select pg_temp.check_access(public.get_workspace_context()='{"assignments":[]}'::jsonb);
reset role;
update organizations set active=true where id=:'org';
update staff_assignments set revoked_at=now() where site_id=:'pitch';
set local role authenticated;
select pg_temp.check_access(not can_act(:'org','entry',:'yeka',:'pitch'));
select pg_temp.check_access(can_act(:'org','entry',:'yeka',:'pitch',:'squad'));
reset role;
