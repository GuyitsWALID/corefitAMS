savepoint roster_import;

insert into auth.users(id, email, email_confirmed_at)
  values (gen_random_uuid(), 'coach-45@example.invalid', now()) returning id as c45 \gset
insert into auth.sessions(id, user_id) values (:'c45', :'c45');
insert into ams_private.organizations(name) values ('Club 45') returning id as org45 \gset
insert into ams_private.branches(organization_id, name) values (:'org45', 'Bole 45') returning id as bole45 \gset
insert into ams_private.branches(organization_id, name) values (:'org45', 'Yeka 45') returning id as yeka45 \gset
update ams_private.organizations set default_branch_id = :'bole45' where id = :'org45';
-- Coach is authorized ONLY at Bole 45 (NOT Yeka 45)
insert into ams_private.staff_assignments(user_id, organization_id, branch_id, role, actions)
  values (:'c45', :'org45', :'bole45', 'performance_coach', '{entry,register_athletes}');

set local role authenticated;
select set_config('request.jwt.claim.sub', :'c45', true);
select set_config('test.claims', '{"aal":"aal1"}', true);

-- 1. Stage mixed batch: 2 ready (English + Amharic), 1 within-file duplicate (possible_match),
--    1 incomplete (missing photo), 2 invalid (formula injection + unauthorized Yeka branch)
select public.roster_import_command(jsonb_build_object(
  'operation', 'stage_batch',
  'organization_id', :'org45',
  'request_id', gen_random_uuid(),
  'source_calendar', 'ethiopian',
  'rows', jsonb_build_array(
    jsonb_build_object('given_name','Bereket','father_name','Hailu','grandfather_name','Tsegaye','date_of_birth','2011-04-10','branch_id',:'bole45','photo_ref','photos/b1.jpg','consent_recorded',true),
    jsonb_build_object('given_name','አበበ','father_name','ከበደ','grandfather_name','ተስፋዬ','date_of_birth','2010-09-12','branch_id',:'bole45','photo_ref','photos/am1.jpg','consent_recorded',true),
    jsonb_build_object('given_name','Bereket','father_name','Hailu','grandfather_name','Tsegaye','date_of_birth','2011-04-10','branch_id',:'bole45','photo_ref','photos/b2.jpg','consent_recorded',true),
    jsonb_build_object('given_name','Mikiyas','father_name','Alemu','grandfather_name','Desta','date_of_birth','2011-07-01','branch_id',:'bole45','consent_recorded',true),
    jsonb_build_object('given_name','=CMD()','father_name','Bad','grandfather_name','Cell','date_of_birth','2011-01-01','branch_id',:'bole45','photo_ref','photos/x.jpg','consent_recorded',true),
    jsonb_build_object('given_name','Nahom','father_name','Girma','grandfather_name','Fikru','date_of_birth','2011-02-02','branch_id',:'yeka45','photo_ref','photos/n.jpg','consent_recorded',true)
  )
)) as staged \gset
select pg_temp.check_access((:'staged'::jsonb->'counts'->>'ready')::int = 2);
select pg_temp.check_access((:'staged'::jsonb->'counts'->>'possible_match')::int = 1);
select pg_temp.check_access((:'staged'::jsonb->'counts'->>'incomplete')::int = 1);
select pg_temp.check_access((:'staged'::jsonb->'counts'->>'invalid')::int = 2);
reset role;

-- Preview alone creates ZERO athletes (P60)
select pg_temp.check_access((select count(*) from ams_private.enrolments where organization_id = :'org45') = 0);

-- 2. Confirm only ready rows + idempotent retry returns prior receipt with zero duplicates (P61)
select gen_random_uuid() as creq \gset
set local role authenticated;
select public.roster_import_command(jsonb_build_object(
  'operation', 'confirm_ready_rows',
  'batch_id', (:'staged'::jsonb->>'batch_id'),
  'confirm_request_id', :'creq'
)) as conf1 \gset
select pg_temp.check_access((:'conf1'::jsonb->>'confirmed_count')::int = 2 and (:'conf1'::jsonb->>'replayed')::boolean = false);

select public.roster_import_command(jsonb_build_object(
  'operation', 'confirm_ready_rows',
  'batch_id', (:'staged'::jsonb->>'batch_id'),
  'confirm_request_id', :'creq'
)) as conf2 \gset
select pg_temp.check_access((:'conf2'::jsonb->>'confirmed_count')::int = 2 and (:'conf2'::jsonb->>'replayed')::boolean = true);
reset role;

-- Exactly 2 enrolments created, ZERO history_grants created by import (P62)
select pg_temp.check_access((select count(*) from ams_private.enrolments where organization_id = :'org45') = 2);
select pg_temp.check_access((select count(*) from ams_private.history_grants where receiving_organization_id = :'org45') = 0);

-- 3. Correct the incomplete row independently and confirm it (P61)
select id as inc_row from ams_private.roster_import_rows where batch_id = (:'staged'::jsonb->>'batch_id')::uuid and validation_status = 'incomplete' \gset
set local role authenticated;
select pg_temp.check_access((public.roster_import_command(jsonb_build_object(
  'operation', 'correct_row', 'row_id', :'inc_row', 'photo_ref', 'photos/mikiyas.jpg'
))->>'validation_status') = 'ready');
select pg_temp.check_access((public.roster_import_command(jsonb_build_object(
  'operation', 'confirm_ready_rows', 'batch_id', (:'staged'::jsonb->>'batch_id'), 'confirm_request_id', gen_random_uuid()
))->>'confirmed_count')::int = 1);
reset role;

select pg_temp.check_access((select count(*) from ams_private.enrolments where organization_id = :'org45') = 3);

rollback to roster_import;
