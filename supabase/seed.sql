-- Synthetic development data only (P76). Loaded by `supabase db reset` on the local
-- stack. supabase/scripts/target.py refuses to push seeds to staging or production.
-- No Auth users or assignments are created here; invite synthetic staff through the
-- staff-invitations endpoint and read the mail in the local inbox.
insert into ams_private.organizations (id, name) values
  ('00000000-0000-4000-8000-0000000000a1', 'Synthetic Development Club')
on conflict (id) do nothing;

insert into ams_private.branches (id, organization_id, name) values
  ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000a1', 'Synthetic Main Branch')
on conflict (id) do nothing;

insert into ams_private.sites (id, organization_id, branch_id, name) values
  ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000a1',
   '00000000-0000-4000-8000-0000000000b1', 'Synthetic Training Ground')
on conflict (id) do nothing;

insert into ams_private.teams (id, organization_id, name) values
  ('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000a1', 'Synthetic U15')
on conflict (id) do nothing;
