-- Internal predicate for both direct and sync commands. Supply the target's
-- persisted scope, never a client-provided assertion about resource ownership.
create function ams_private.can_act(
  org uuid, operation text, branch uuid default null,
  site uuid default null, team uuid default null
) returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select from ams_private.staff_assignments a
    join ams_private.organizations o on o.id = a.organization_id
    where a.user_id = (select auth.uid()) and o.id = org and o.active
      and a.revoked_at is null and a.starts_at <= statement_timestamp()
      and (a.ends_at is null or a.ends_at > statement_timestamp())
      and btrim(operation) <> '' and operation = any(a.actions)
      and (a.branch_id is null or a.branch_id = branch)
      and (a.site_id is null or a.site_id = site)
      and (a.team_id is null or a.team_id = team)
      and (branch is null or exists (
        select from ams_private.branches b where b.organization_id = org and b.id = branch))
      and (site is null or exists (
        select from ams_private.sites s where s.branch_id = branch and s.id = site))
      and (team is null or exists (
        select from ams_private.teams t where t.organization_id = org and t.id = team))
  );
$$;
revoke all on function ams_private.can_act from public, anon, service_role;
grant execute on function ams_private.can_act to authenticated;
