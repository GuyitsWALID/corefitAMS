-- Internal organization notice queue. Producers supply an occurrence key
-- and a persisted target, never message text or a caller-provided URL.
create table ams_private.notice_preferences (
  user_id uuid primary key references auth.users,
  optional_enabled boolean not null default true,
  push_enabled boolean not null default false,
  summary text not null default 'none' check (summary in ('none','daily','weekly'))
);
alter table ams_private.staff_assignments add unique (organization_id,user_id,id);
create table ams_private.staff_notices (
  id uuid primary key default gen_random_uuid(),
  occurrence_id uuid not null,
  recipient uuid not null,
  channel text not null check (channel in ('in_app','email','push')),
  category text not null check (category in ('security','administrative','optional')),
  organization_id uuid not null,
  assignment_id uuid not null,
  branch_id uuid,
  site_id uuid,
  team_id uuid,
  target_id uuid not null,
  required_action text not null check (btrim(required_action)<>''),
  due_at timestamptz not null,
  state text not null default 'pending' check (state in ('pending','delivered','cancelled','failed')),
  failures integer not null default 0 check (failures between 0 and 5),
  read_at timestamptz,
  unique(occurrence_id,recipient,channel),
  foreign key (organization_id,recipient,assignment_id)
    references ams_private.staff_assignments(organization_id,user_id,id),
  foreign key (organization_id,branch_id) references ams_private.branches(organization_id,id),
  foreign key (organization_id,branch_id,site_id) references ams_private.sites(organization_id,branch_id,id),
  foreign key (organization_id,team_id) references ams_private.teams(organization_id,id),
  check (site_id is null or branch_id is not null)
);
create index pending_staff_notices on ams_private.staff_notices(due_at) where state='pending';
alter table ams_private.notice_preferences enable row level security;
alter table ams_private.staff_notices enable row level security;
revoke all on ams_private.notice_preferences,ams_private.staff_notices from public,anon,authenticated,service_role;

-- An opaque target ID is only a reference. Its handler must independently
-- reauthorize the stored resource on open, including from an old email.
create policy authorized_history on ams_private.staff_notices for select to authenticated using (
  recipient=(select auth.uid()) and state='delivered' and channel='in_app'
  and ams_private.can_act(organization_id,required_action,branch_id,site_id,team_id)
);
grant select on ams_private.staff_notices to authenticated;
create policy own_read_status on ams_private.staff_notices for update to authenticated
  using (recipient=(select auth.uid()) and channel='in_app' and state='delivered'
    and ams_private.can_act(organization_id,required_action,branch_id,site_id,team_id))
  with check (recipient=(select auth.uid()) and read_at is not null);
grant update(read_at) on ams_private.staff_notices to authenticated;

-- Same-transaction worker. Each job is bound to the original assignment.
-- Losing that assignment cancels pending work even if another grant exists.
create function ams_private.take_staff_notice() returns ams_private.staff_notices
language plpgsql set search_path='' as $$
declare job ams_private.staff_notices;
begin
  for job in select n.* from ams_private.staff_notices n
    where n.state='pending' and n.due_at<=clock_timestamp()
    order by n.due_at,n.id for update skip locked
  loop
    if exists (select from ams_private.staff_assignments a
      join ams_private.organizations o on o.id=a.organization_id
      left join ams_private.notice_preferences p on p.user_id=a.user_id
      where a.id=job.assignment_id and o.active and a.revoked_at is null
        and a.starts_at<=clock_timestamp() and (a.ends_at is null or a.ends_at>clock_timestamp())
        and job.required_action=any(a.actions)
        and (a.branch_id is null or a.branch_id=job.branch_id)
        and (a.site_id is null or a.site_id=job.site_id)
        and (a.team_id is null or a.team_id=job.team_id)
        and (job.category<>'optional' or coalesce(p.optional_enabled,true))
        and (job.channel<>'push' or p.push_enabled)
      for share of a,o) then
      return job;
    end if;
    update ams_private.staff_notices set state='cancelled' where id=job.id;
  end loop;
  return null;
end $$;

create function ams_private.finish_staff_notice(job uuid, success boolean) returns void
language sql set search_path='' as $$
  update ams_private.staff_notices set
    state=case when success then 'delivered' when failures=4 then 'failed' else 'pending' end,
    failures=case when success then failures else failures+1 end,
    due_at=case when success then due_at else clock_timestamp()+interval '1 minute'*(1<<failures) end
  where id=job and state='pending'
$$;
create function ams_private.cancel_staff_occurrence(occurrence uuid) returns void
language sql set search_path='' as $$
  update ams_private.staff_notices set state='cancelled'
  where occurrence_id=occurrence and state='pending'
$$;
revoke all on function ams_private.take_staff_notice,ams_private.finish_staff_notice,
  ams_private.cancel_staff_occurrence from public,anon,authenticated,service_role;
