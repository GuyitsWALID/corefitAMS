-- Reuse the shared issue/list/resend/revoke request bodies, substituting
-- actual server-generated identifiers in subsequent operations.
create function pg_temp.denied(body jsonb,reason text) returns void language plpgsql as $$
begin
  perform public.staff_invitation_command(body);
  raise exception 'expected %',reason;
exception when sqlstate 'PT403' or sqlstate 'PT404' or sqlstate 'PT409' or sqlstate 'PT422'
  then assert sqlerrm=reason,sqlerrm;
end $$;
select :'contract'::jsonb->'staff-invitations' as examples \gset
select :'examples'::jsonb->0->'request' as issue, :'examples'::jsonb->1->'request' as listing,
  :'examples'::jsonb->0->'request'->>'organization_id' as academy,
  :'examples'::jsonb->0->'request'->>'branch_id' as branch \gset
insert into organizations(id,name) values (:'academy','Example Academy');
insert into branches(id,organization_id,name) values (:'branch',:'academy','Example');
insert into branches(organization_id,name) values (:'academy','Unauthorized') returning id as absent \gset
insert into staff_assignments(user_id,organization_id,role,actions,branch_id)
values (:'other',:'academy','organization_administrator','{manage_invitations,entry}',:'branch'),
       (:'other',:'academy','head_coach','{finalize}',:'branch');
select set_config('request.jwt.claim.sub',:'other',true);
set local role authenticated;
select pg_temp.check_access(not has_table_privilege('ams_private.delivery_material','select'));
select pg_temp.check_access(not has_function_privilege('anon','public.staff_invitation_command(jsonb)','execute'));
select pg_temp.denied(:'issue'::jsonb||jsonb_build_object('branch_id',:'absent'),'forbidden');
select pg_temp.denied(:'issue'::jsonb||'{"branch_id":null}','forbidden');
select pg_temp.denied(:'issue'::jsonb||'{"actions":["finalize"]}','forbidden');
select pg_temp.denied(:'issue'::jsonb||'{"role":"system_administrator"}','forbidden');
select pg_temp.denied(:'issue'::jsonb||'{"actor":"fake"}','validation_failed');
select public.staff_invitation_command(:'issue') as issued \gset
select pg_temp.check_access((:'issued'::jsonb-'invitation_id'-'expires_at')=
  ((:'examples'::jsonb->0->'response')-'invitation_id'-'expires_at'));
select pg_temp.check_access(public.staff_invitation_command(:'issue')=:'issued'::jsonb);
reset role;
select secret as wrong_key from delivery_material where invitation_id=(:'issued'::jsonb->>'invitation_id')::uuid \gset
set local role authenticated;
select pg_temp.denied(jsonb_build_object('operation','accept','request_id',gen_random_uuid(),'secret',:'wrong_key'),'invitation_unavailable');
select pg_temp.denied(:'issue'::jsonb||'{"email":"changed@example.invalid"}','conflict');
select pg_temp.check_access(public.staff_invitation_command(:'listing')=
  jsonb_build_object('invitations',jsonb_build_array(:'issued'::jsonb)));
select (:'examples'::jsonb->2->'request')||jsonb_build_object('invitation_id',:'issued'::jsonb->'invitation_id') as resend \gset
select public.staff_invitation_command(:'resend') as replaced \gset
select pg_temp.check_access(public.staff_invitation_command(:'resend')=:'replaced'::jsonb);
select set_config('request.jwt.claim.sub',:'coach',true);
select pg_temp.denied(jsonb_build_object('operation','accept','request_id',gen_random_uuid(),'secret',:'wrong_key'),'invitation_unavailable');
select set_config('request.jwt.claim.sub',:'other',true);
select pg_temp.check_access(:'issued'::jsonb->'invitation_id'<>:'replaced'::jsonb->'invitation_id');
select (:'examples'::jsonb->3->'request')||jsonb_build_object('invitation_id',:'replaced'::jsonb->'invitation_id') as revoke \gset
select pg_temp.check_access((public.staff_invitation_command(:'revoke')-'invitation_id'-'expires_at')=
  ((:'examples'::jsonb->3->'response')-'invitation_id'-'expires_at'));
select pg_temp.check_access(public.staff_invitation_command(:'revoke')->>'state'='revoked');
reset role;
update staff_assignments set revoked_at=now() where organization_id=:'academy';
set local role authenticated;
select pg_temp.denied(:'issue','forbidden');
select pg_temp.denied(:'listing','forbidden');
select pg_temp.denied(:'resend','forbidden');
reset role;
update staff_assignments set revoked_at=null where organization_id=:'academy';
select set_config('request.jwt.claim.sub',:'coach',true);
set local role authenticated;
select pg_temp.denied(:'listing','forbidden');
select pg_temp.denied(:'revoke','invitation_unavailable');
select pg_temp.denied(:'examples'::jsonb->4->'request','invitation_unavailable');
reset role;
savepoint platform;
insert into organizations(name) values ('New') returning id as fresh \gset
select :'issue'::jsonb || jsonb_build_object('organization_id',:'fresh','branch_id',null,
  'email','new@example.invalid','role','organization_administrator') as first_admin \gset
insert into platform_assignments(user_id,role,programme_id) values (:'coach','programme_lead',gen_random_uuid());
insert into auth.mfa_factors values (:'coach','verified','totp');
set local test.claims='{"aal":"aal2","amr":[{"method":"totp"}]}';
select pg_temp.denied(:'first_admin','forbidden');
insert into platform_assignments(user_id,role) values (:'coach','system_administrator');
set local test.claims='{}';
select pg_temp.denied(:'first_admin','mfa_required');
set local test.claims='{"aal":"aal2","amr":[{"method":"totp"}]}';
set local role authenticated;
select pg_temp.check_access(public.staff_invitation_command(:'first_admin')->>'state'='pending');
select pg_temp.denied(:'first_admin'::jsonb||jsonb_build_object('request_id',gen_random_uuid()),'conflict');
rollback to platform;
