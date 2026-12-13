update auth.users set email='coach@example.invalid' where id=:'coach';
update auth.users set email='admin@example.invalid',email_confirmed_at=now() where id=:'other';
insert into staff_assignments(user_id,organization_id,role,actions)
values (:'other',:'org','organization_administrator','{manage_invitations}');
select gen_random_uuid() as first_key,gen_random_uuid() as old_key,
       gen_random_uuid() as new_key,gen_random_uuid() as revoked_key \gset
insert into invitations(secret_hash,inviter,email,organization_id,role,actions,issued_at)
values (sha256(uuid_send(:'first_key')),:'other','COACH@example.invalid',:'org',
        'organization_administrator','{}',now()-interval '73 hours') returning id as first_id \gset
select pg_temp.check_access(next_delivery('initial')=:'first_id');
insert into invitation_events(invitation_id,event,outcome) values (:'first_id','initial','failed');
select pg_temp.check_access(next_delivery('initial')=:'first_id');
insert into invitation_events(invitation_id,event,outcome) values (:'first_id','initial','ok');
select pg_temp.check_access(next_delivery('reminder')=:'first_id');
insert into invitation_events(invitation_id,event,outcome) values (:'first_id','reminder','ok');
select pg_temp.check_access(next_delivery('reminder') is null);
set local role authenticated;
select pg_temp.check_access(not has_table_privilege('ams_private.invitations','select'));
select pg_temp.check_access(not has_function_privilege('ams_private.manage_invitation(uuid,uuid,text,bytea)','execute'));
select pg_temp.check_access(not has_function_privilege('anon','ams_private.accept_invitation(uuid)','execute'));
select pg_temp.check_access(not exists(select from delivery_history()));
select pg_temp.check_access(not accept_invitation(:'first_key')); -- unverified
select set_config('request.jwt.claim.sub',:'other',true);
select pg_temp.check_access(exists(select from delivery_history() where outcome='failed'));
select pg_temp.check_access(not accept_invitation(:'first_key')); -- wrong address
reset role;
update staff_assignments set revoked_at=now() where user_id=:'other' and organization_id=:'org';
set local role authenticated;
select pg_temp.check_access(not exists(select from delivery_history()));
reset role;
insert into staff_assignments(user_id,organization_id,role,actions)
values (:'other',:'org','organization_administrator','{manage_invitations}');
update auth.users set email_confirmed_at=now() where id=:'coach';
select set_config('request.jwt.claim.sub',:'coach',true);
set local role authenticated;
select pg_temp.check_access(accept_invitation(:'first_key'));
select pg_temp.check_access(not accept_invitation(:'first_key'));
select pg_temp.check_access(not accept_invitation(gen_random_uuid()));
select pg_temp.check_access((select count(*) from staff_assignments)=1);
reset role;
select pg_temp.check_access(manage_invitation(:'first_id',:'other','revoke') is null);
insert into invitations(secret_hash,inviter,email,recipient,organization_id,role,branch_id,site_id,team_id,actions,issued_at)
values (sha256(uuid_send(:'old_key')),:'other','coach@example.invalid',:'coach',:'org',
        'performance_coach',:'yeka',:'pitch',:'squad','{entry}',now()-interval '168 hours')
returning id as old_id \gset
select pg_temp.check_access(not accept_invitation(:'old_key'));
select pg_temp.check_access(next_delivery('reminder') is null);
select pg_temp.check_access(manage_invitation(:'old_id',:'coach','revoke') is null);
do $$
declare pending invitations;
begin
  select * into strict pending from invitations where state='pending';
  begin
    perform manage_invitation(pending.id,pending.inviter,'resend',pending.secret_hash);
    raise exception 'reused secret';
  exception when unique_violation then null; end;
  assert (select state='pending' from invitations where id=pending.id);
end $$;
select manage_invitation(:'old_id',:'other','resend',sha256(uuid_send(:'new_key'))) as new_id \gset
select pg_temp.check_access((select state='superseded' from invitations where id=:'old_id'));
select pg_temp.check_access((select issued_at>=now() from invitations where id=:'new_id'));
select pg_temp.check_access(next_delivery('reminder') is null);
select pg_temp.check_access(not accept_invitation(:'old_key'));
set local role authenticated;
select pg_temp.check_access(accept_invitation(:'new_key'));
select pg_temp.check_access(not accept_invitation(:'new_key'));
select pg_temp.check_access(can_act(:'org','entry',:'yeka',:'pitch',:'squad'));
select pg_temp.check_access(not can_act(:'org','entry',:'yeka',:'pitch'));
select pg_temp.check_access((select count(*) from staff_assignments)=2);
reset role;
insert into invitations(secret_hash,inviter,email,organization_id,role,actions,issued_at)
values (sha256(uuid_send(:'revoked_key')),:'other','coach@example.invalid',:'org',
        'head_coach','{finalize}',now()-interval '4 days') returning id as revoked_id \gset
select gen_random_uuid() as last_key \gset
select manage_invitation(:'revoked_id',:'other','resend',sha256(uuid_send(:'last_key'))) as last_id \gset
select pg_temp.check_access(not accept_invitation(:'revoked_key'));
select pg_temp.check_access(manage_invitation(:'last_id',:'other','revoke')=:'last_id');
select pg_temp.check_access(not accept_invitation(:'last_key'));
select pg_temp.check_access(next_delivery('initial') is null);
select pg_temp.check_access(next_delivery('reminder') is null);
select pg_temp.check_access((select count(*) from invitation_events where event='accept' and outcome='ok')=2);
select pg_temp.check_access((select count(*) from invitation_events where event='issue')=5);
