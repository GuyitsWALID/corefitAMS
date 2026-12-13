savepoint notices;
insert into notice_preferences(user_id,optional_enabled,push_enabled) values (:'other',false,false);
select id as grant_id from staff_assignments where organization_id=:'academy'
  and user_id=:'other' and role='organization_administrator' \gset
select gen_random_uuid() as occurrence,gen_random_uuid() as task \gset
insert into staff_notices(occurrence_id,recipient,channel,category,organization_id,assignment_id,
  branch_id,target_id,required_action,due_at)
select :'occurrence',:'other',ch,'administrative',:'academy',:'grant_id',:'branch',:'task','entry',now()
  from unnest(array['in_app','email','push','email']) ch on conflict do nothing;
select pg_temp.check_access((select count(*) from staff_notices)=3);
insert into staff_notices(occurrence_id,recipient,channel,category,organization_id,assignment_id,
  branch_id,target_id,required_action,due_at)
values(gen_random_uuid(),:'other','email','optional',:'academy',:'grant_id',:'branch',:'task','entry',now()),
      (gen_random_uuid(),:'other','email','security',:'academy',:'grant_id',:'absent',:'task','entry',now());
do $$
declare job staff_notices;
begin
  for i in 1..2 loop
    job := take_staff_notice();
    assert job.category='administrative' and job.channel in ('in_app','email');
    perform finish_staff_notice(job.id,job.channel='in_app');
  end loop;
  assert take_staff_notice() is null;
  assert (select count(*) from staff_notices where state='cancelled')=3;
  assert (select count(*) from staff_notices where state='pending' and failures=1)=1;
  update staff_notices set due_at=now() where state='pending';
  job := take_staff_notice();
  assert job.channel='email';
  perform finish_staff_notice(job.id,true);
  assert take_staff_notice() is null;
end $$;
set local role authenticated;
select pg_temp.check_access(not exists(select from staff_notices));
select set_config('request.jwt.claim.sub',:'other',true);
select pg_temp.check_access((select count(*) from staff_notices)=1);
update staff_notices set read_at=now();
select pg_temp.check_access((select read_at is not null from staff_notices));
select pg_temp.check_access(not has_function_privilege('authenticated','ams_private.take_staff_notice()','execute'));
reset role;
insert into staff_notices(occurrence_id,recipient,channel,category,organization_id,assignment_id,
  branch_id,target_id,required_action,due_at)
select gen_random_uuid(),:'other','email','security',:'academy',:'grant_id',:'branch',:'task','entry',now()
  from generate_series(1,2);
select cancel_staff_occurrence((select occurrence_id from staff_notices where state='pending' limit 1));
select pg_temp.check_access((select count(*) from staff_notices where state='pending')=1);
update staff_assignments set revoked_at=now() where id=:'grant_id';
select pg_temp.check_access(take_staff_notice() is null);
select pg_temp.check_access(not exists(select from staff_notices where state='pending'));
set local role authenticated;
select pg_temp.check_access(not exists(select from staff_notices));
select pg_temp.check_access(not can_act(:'academy','entry',:'branch'));
rollback to notices;
