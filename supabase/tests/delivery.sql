savepoint delivery;
-- Only a local sink is allowed. Persist idempotency keys, never link secrets.
create temporary table sink(invitation_id uuid,kind text,primary key(invitation_id,kind));
create function pg_temp.tick(fail boolean default false) returns boolean language plpgsql as $$
declare mail record;
begin
  select * into mail from ams_private.take_notice();
  if not found then return false; end if;
  assert mail.email like '%@example.invalid';
  assert (select secret_hash=sha256(uuid_send(mail.secret)) from invitations where id=mail.invitation_id);
  if not fail then
    insert into sink values(mail.invitation_id,mail.kind) on conflict do nothing;
  end if;
  perform ams_private.finish_notice(mail.invitation_id,mail.kind,not fail);
  return true;
end $$;
select pg_temp.check_access(not has_function_privilege('authenticated','ams_private.take_notice()','execute'));
select pg_temp.check_access(not has_table_privilege('authenticated','ams_private.invitation_jobs','select'));
select set_config('request.jwt.claim.sub',:'other',true);
select public.staff_invitation_command(:'issue'::jsonb||jsonb_build_object('request_id',gen_random_uuid()))->>'invitation_id' as job \gset
select pg_temp.check_access((select count(*) from invitation_jobs where invitation_id=:'job')=2);
select pg_temp.check_access(pg_temp.tick(true));
select pg_temp.check_access(not pg_temp.tick());
select pg_temp.check_access(public.staff_invitation_command(:'listing')->'invitations'->0->>'delivery_status'='failed');
update invitation_jobs set due_at=now() where kind='initial';
select pg_temp.check_access(pg_temp.tick());
select pg_temp.check_access(not pg_temp.tick());
select pg_temp.check_access((select count(*) from sink)=1);
select pg_temp.check_access((select j.due_at=i.issued_at+interval '72 hours' from invitation_jobs j
  join invitations i on i.id=j.invitation_id where i.id=:'job'));
update invitation_jobs set due_at=now();
select pg_temp.check_access(not pg_temp.tick()); -- no early reminder even with a bad due date
update invitations set issued_at=now()-interval '72 hours' where id=:'job';
select pg_temp.check_access(pg_temp.tick());
select pg_temp.check_access(not pg_temp.tick());
select pg_temp.check_access((select count(*) from sink where kind='reminder')=1);
select pg_temp.check_access(not exists(select from delivery_material where invitation_id=:'job'));
select public.staff_invitation_command(:'issue'::jsonb||jsonb_build_object('request_id',gen_random_uuid()))->>'invitation_id' as old_job \gset
select public.staff_invitation_command(jsonb_build_object('operation','resend','request_id',gen_random_uuid(),
  'invitation_id',:'old_job'))->>'invitation_id' as fresh_job \gset
select pg_temp.check_access(not exists(select from invitation_jobs where invitation_id=:'old_job'));
select public.staff_invitation_command(jsonb_build_object('operation','revoke','request_id',gen_random_uuid(),
  'invitation_id',:'fresh_job'));
select pg_temp.check_access(not pg_temp.tick());
select public.staff_invitation_command(:'issue'::jsonb||jsonb_build_object('request_id',gen_random_uuid()))->>'invitation_id' as expired_job \gset
update invitations set issued_at=now()-interval '168 hours' where id=:'expired_job';
select pg_temp.check_access(not pg_temp.tick());
select pg_temp.check_access(not exists(select from invitation_jobs));
select pg_temp.check_access(not exists(select from delivery_material));
rollback to delivery;
