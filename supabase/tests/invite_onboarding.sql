-- Invite onboarding preview RPC verification (20261213006000_invite_onboarding.sql)
savepoint invite_onboarding;

-- 1. Privilege hygiene: ONLY service_role may execute worker_preview_invitation
select pg_temp.check_access(not has_function_privilege('anon', 'public.worker_preview_invitation(uuid)', 'execute'));
select pg_temp.check_access(not has_function_privilege('authenticated', 'public.worker_preview_invitation(uuid)', 'execute'));
select pg_temp.check_access(has_function_privilege('service_role', 'public.worker_preview_invitation(uuid)', 'execute'));

-- Fixtures
insert into auth.users (id, email, email_confirmed_at) values
  (gen_random_uuid(), 'onb-inviter@example.invalid', now()),
  (gen_random_uuid(), 'onb-existing@example.invalid', now());
select id as onb_inviter from auth.users where email = 'onb-inviter@example.invalid' \gset

insert into ams_private.organizations (name, org_type) values ('Onboarding Academy', 'academy') returning id as onb_org \gset

select gen_random_uuid() as sec_new \gset
select gen_random_uuid() as sec_existing \gset
select gen_random_uuid() as sec_revoked \gset
select gen_random_uuid() as sec_expired \gset

insert into ams_private.invitations (
  secret_hash, inviter, email, organization_id, role, actions, state, issued_at
) values
  (sha256(uuid_send(:'sec_new'::uuid)), :'onb_inviter', 'brandnew@example.invalid', :'onb_org', 'organization_administrator', array['entry','finalize','register_athletes','manage_invitations'], 'pending', clock_timestamp()),
  (sha256(uuid_send(:'sec_existing'::uuid)), :'onb_inviter', 'ONB-EXISTING@example.invalid', :'onb_org', 'head_coach', array['entry','finalize'], 'pending', clock_timestamp()),
  (sha256(uuid_send(:'sec_revoked'::uuid)), :'onb_inviter', 'revoked@example.invalid', :'onb_org', 'head_coach', array['entry'], 'revoked', clock_timestamp()),
  (sha256(uuid_send(:'sec_expired'::uuid)), :'onb_inviter', 'expired@example.invalid', :'onb_org', 'head_coach', array['entry'], 'pending', clock_timestamp() - interval '169 hours');

select set_config('test.sec_new', :'sec_new', true);
select set_config('test.sec_existing', :'sec_existing', true);
select set_config('test.sec_revoked', :'sec_revoked', true);
select set_config('test.sec_expired', :'sec_expired', true);

-- 2. Verify service_role preview behavior
set local role service_role;
do $$
declare
  r record;
  cnt integer;
begin
  select * into r from public.worker_preview_invitation(current_setting('test.sec_new')::uuid);
  assert found;
  assert r.organization_name = 'Onboarding Academy';
  assert r.role = 'organization_administrator';
  assert r.invited_email = 'brandnew@example.invalid';
  assert r.account_exists = false;
  assert r.expires_at > clock_timestamp();

  select * into r from public.worker_preview_invitation(current_setting('test.sec_existing')::uuid);
  assert found;
  assert r.account_exists = true;

  select count(*) into cnt from public.worker_preview_invitation(current_setting('test.sec_revoked')::uuid);
  assert cnt = 0;

  select count(*) into cnt from public.worker_preview_invitation(current_setting('test.sec_expired')::uuid);
  assert cnt = 0;

  select count(*) into cnt from public.worker_preview_invitation(gen_random_uuid());
  assert cnt = 0;
end $$;
reset role;

rollback to invite_onboarding;
