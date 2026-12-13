-- A queue row lives only as long as the protected delivery material. Deleting
-- it on accept, resend or revoke cancels both jobs in the same transaction.
create table ams_private.invitation_jobs (
  invitation_id uuid references ams_private.delivery_material on delete cascade,
  kind text check (kind in ('initial','reminder')),
  due_at timestamptz not null,
  failures integer not null default 0 check (failures between 0 and 5),
  primary key(invitation_id,kind)
);
create index invitation_due on ams_private.invitation_jobs(due_at) where failures<5;
alter table ams_private.invitation_jobs enable row level security;
revoke all on ams_private.invitation_jobs from public,anon,authenticated,service_role;

create function ams_private.schedule_invitation() returns trigger
language plpgsql set search_path='' as $$
begin
  insert into ams_private.invitation_jobs(invitation_id,kind,due_at)
    select i.id,k.kind,i.issued_at+k.delay from ams_private.invitations i
    cross join (values ('initial',interval '0'),('reminder',interval '72 hours')) k(kind,delay)
    where i.id=new.invitation_id;
  return new;
end $$;
create trigger queue_notices after insert on ams_private.delivery_material
  for each row execute function ams_private.schedule_invitation();
insert into ams_private.invitation_jobs(invitation_id,kind,due_at)
  select i.id,k.kind,i.issued_at+k.delay from ams_private.invitations i
  join ams_private.delivery_material m on m.invitation_id=i.id
  cross join (values ('initial',interval '0'),('reminder',interval '72 hours')) k(kind,delay)
  where i.state='pending' and not exists (select from ams_private.invitation_events e
    where e.invitation_id=i.id and e.event=k.kind and e.outcome='ok');

-- The owner worker uses one short transaction per send. Provider retries
-- must use the same (invitation_id,kind) key even if a response was lost.
create function ams_private.take_notice() returns table(
  invitation_id uuid, kind text, email text, secret uuid)
language plpgsql set search_path='' as $$
begin
  delete from ams_private.delivery_material m using ams_private.invitations i
    where m.invitation_id=i.id and (i.state<>'pending' or i.issued_at+interval '168 hours'<=clock_timestamp());
  return query
    select i.id,j.kind,i.email,m.secret from ams_private.invitation_jobs j
    join ams_private.invitations i on i.id=j.invitation_id
    join ams_private.delivery_material m on m.invitation_id=i.id
    join ams_private.organizations o on o.id=i.organization_id
    where j.failures<5 and j.due_at<=clock_timestamp() and i.state='pending' and o.active
      and i.issued_at+interval '168 hours'>clock_timestamp()
      and (j.kind='initial' or i.issued_at+interval '72 hours'<=clock_timestamp())
    order by j.due_at,i.id limit 1 for update of i,j skip locked;
end $$;

create function ams_private.finish_notice(target uuid, notice text, delivered boolean)
returns void language plpgsql set search_path='' as $$
begin
  if delivered then
    delete from ams_private.invitation_jobs where invitation_id=target and kind=notice;
  else
    update ams_private.invitation_jobs set failures=failures+1,
      due_at=clock_timestamp()+interval '1 minute' * (1<<failures)
      where invitation_id=target and kind=notice and failures<5;
  end if;
  if not found then return; end if;
  insert into ams_private.invitation_events(invitation_id,event,outcome)
    values(target,notice,case when delivered then 'ok' else 'failed' end);
  if not exists(select from ams_private.invitation_jobs where invitation_id=target) then
    delete from ams_private.delivery_material where invitation_id=target;
  end if;
end $$;
revoke all on function ams_private.schedule_invitation,ams_private.take_notice,ams_private.finish_notice
  from public,anon,authenticated,service_role;
drop function ams_private.next_delivery;
