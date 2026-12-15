-- Service-role RPC boundary for the scheduled invitation delivery worker (P67).
-- Keeps ams_private unexposed while giving the HTTP worker a short row lease so
-- concurrent invocations cannot double-send while a provider request is in flight.
alter table ams_private.invitation_jobs
  add column locked_until timestamptz;

create function public.worker_claim_invitation_notice(lease_seconds integer default 60)
returns table(
  invitation_id uuid,
  kind text,
  email text,
  secret uuid,
  organization_name text,
  role text,
  expires_at timestamptz
)
language plpgsql security definer set search_path = '' as $$
declare
  lease integer := greatest(10, least(coalesce(lease_seconds, 60), 300));
  claimed record;
begin
  delete from ams_private.delivery_material m using ams_private.invitations i
    where m.invitation_id = i.id
      and (i.state <> 'pending' or i.issued_at + interval '168 hours' <= clock_timestamp());

  select i.id as invitation_id, j.kind, i.email, m.secret, o.name as organization_name,
         i.role, i.issued_at + interval '168 hours' as expires_at
    into claimed
    from ams_private.invitation_jobs j
    join ams_private.invitations i on i.id = j.invitation_id
    join ams_private.delivery_material m on m.invitation_id = i.id
    join ams_private.organizations o on o.id = i.organization_id
    where j.failures < 5
      and j.due_at <= clock_timestamp()
      and (j.locked_until is null or j.locked_until <= clock_timestamp())
      and i.state = 'pending'
      and o.active
      and i.issued_at + interval '168 hours' > clock_timestamp()
      and (j.kind = 'initial' or i.issued_at + interval '72 hours' <= clock_timestamp())
    order by j.due_at, i.id
    limit 1
    for update of i, j skip locked;

  if not found then
    return;
  end if;

  update ams_private.invitation_jobs
    set locked_until = clock_timestamp() + make_interval(secs => lease)
    where ams_private.invitation_jobs.invitation_id = claimed.invitation_id
      and ams_private.invitation_jobs.kind = claimed.kind;

  return query select
    claimed.invitation_id,
    claimed.kind,
    claimed.email,
    claimed.secret,
    claimed.organization_name,
    claimed.role,
    claimed.expires_at;
end $$;

create function public.worker_finish_invitation_notice(
  target uuid,
  notice text,
  delivered boolean
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update ams_private.invitation_jobs
    set locked_until = null
    where invitation_id = target and kind = notice;
  perform ams_private.finish_notice(target, notice, delivered);
end $$;

revoke all on function public.worker_claim_invitation_notice(integer) from public, anon, authenticated;
revoke all on function public.worker_finish_invitation_notice(uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.worker_claim_invitation_notice(integer) to service_role;
grant execute on function public.worker_finish_invitation_notice(uuid, text, boolean) to service_role;
