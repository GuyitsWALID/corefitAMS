-- Sprint 3 (20.1): Service-role-only worker RPCs for scheduled staff notice
-- email delivery and private storage object purging.
-- Mirrors 20261213000900_delivery_worker_rpc.sql: ams_private remains unexposed,
-- rows are leased with FOR UPDATE SKIP LOCKED, and transient errors apply
-- exponential retry backoff instead of failing permanently on the first attempt.

-- 1. Extend staff_notices and storage_purge_queue with lease & retry columns
alter table ams_private.staff_notices
  add column if not exists locked_until timestamptz,
  add column if not exists last_error text;

alter table ams_private.storage_purge_queue
  add column if not exists purge_id uuid not null default gen_random_uuid(),
  add column if not exists failures integer not null default 0 check (failures between 0 and 5),
  add column if not exists due_at timestamptz not null default clock_timestamp(),
  add column if not exists locked_until timestamptz,
  add column if not exists last_error text;

create unique index if not exists storage_purge_queue_purge_id_idx
  on ams_private.storage_purge_queue (purge_id);

alter table ams_private.storage_purge_queue
  drop constraint if exists storage_purge_queue_status_check;
alter table ams_private.storage_purge_queue
  add constraint storage_purge_queue_status_check
  check (status in ('queued','held','purged','failed'));

create index if not exists storage_purge_queue_due_idx
  on ams_private.storage_purge_queue (due_at) where status = 'queued';

-- 2. Staff notice email worker RPCs (service_role only)
create function public.worker_claim_staff_notice(p_limit integer default 20)
returns table(
  notice_id uuid,
  occurrence_id uuid,
  recipient_email text,
  category text,
  organization_id uuid,
  organization_name text,
  target_id uuid,
  required_action text,
  failures integer
)
language plpgsql security definer set search_path = '' as $$
declare
  v_limit integer := greatest(1, least(coalesce(p_limit, 20), 50));
  v_count integer := 0;
  ts timestamptz := clock_timestamp();
  job ams_private.staff_notices;
  v_email text;
  v_org_name text;
begin
  for job in
    select n.*
      from ams_private.staff_notices n
     where n.channel = 'email'
       and n.state = 'pending'
       and n.failures < 5
       and n.due_at <= ts
       and (n.locked_until is null or n.locked_until <= ts)
     order by n.due_at, n.id
     for update skip locked
  loop
    exit when v_count >= v_limit;

    select nullif(btrim(coalesce(u.email, '')), ''), o.name
      into v_email, v_org_name
      from ams_private.staff_assignments a
      join ams_private.organizations o on o.id = a.organization_id
      join auth.users u on u.id = a.user_id
      left join ams_private.notice_preferences p on p.user_id = a.user_id
     where a.id = job.assignment_id
       and o.active
       and a.revoked_at is null
       and a.starts_at <= ts
       and (a.ends_at is null or a.ends_at > ts)
       and job.required_action = any(a.actions)
       and (a.branch_id is null or a.branch_id = job.branch_id)
       and (a.site_id is null or a.site_id = job.site_id)
       and (a.team_id is null or a.team_id = job.team_id)
       and (job.category <> 'optional' or coalesce(p.optional_enabled, true))
     for share of a, o;

    if not found or v_email is null then
      update ams_private.staff_notices
         set state = 'cancelled', locked_until = null
       where id = job.id;
      continue;
    end if;

    update ams_private.staff_notices
       set locked_until = ts + interval '60 seconds'
     where id = job.id;

    v_count := v_count + 1;
    notice_id := job.id;
    occurrence_id := job.occurrence_id;
    recipient_email := v_email;
    category := job.category;
    organization_id := job.organization_id;
    organization_name := v_org_name;
    target_id := job.target_id;
    required_action := job.required_action;
    failures := job.failures;
    return next;
  end loop;
end $$;

create function public.worker_finish_staff_notice(
  p_notice_id uuid,
  p_status text,
  p_error text default null
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_status text := lower(btrim(coalesce(p_status, '')));
  v_err text := nullif(btrim(coalesce(p_error, '')), '');
  ts timestamptz := clock_timestamp();
begin
  if p_notice_id is null or v_status not in ('delivered', 'failed') then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if v_status = 'delivered' then
    update ams_private.staff_notices
       set state = 'delivered',
           locked_until = null,
           last_error = null
     where id = p_notice_id
       and state = 'pending';
  else
    update ams_private.staff_notices
       set state = case when failures >= 4 then 'failed' else 'pending' end,
           failures = failures + 1,
           due_at = ts + (interval '1 minute' * (1 << failures)),
           locked_until = null,
           last_error = v_err
     where id = p_notice_id
       and state = 'pending';
  end if;
end $$;

-- 3. Storage purge worker RPCs (service_role only)
create function public.worker_claim_storage_purge(p_limit integer default 20)
returns table(
  purge_id uuid,
  storage_object_id uuid,
  organization_id uuid,
  bucket_id text,
  object_path text,
  reason text,
  failures integer
)
language plpgsql security definer set search_path = '' as $$
declare
  v_limit integer := greatest(1, least(coalesce(p_limit, 20), 50));
  v_count integer := 0;
  ts timestamptz := clock_timestamp();
  rec record;
begin
  for rec in
    select q.id as queue_pk,
           q.purge_id,
           q.storage_object_id,
           q.organization_id,
           q.bucket_id,
           q.object_path,
           q.reason,
           q.failures,
           coalesce(ef.hold_active, false) as ev_hold_active,
           ef.hold_basis as ev_hold_basis
      from ams_private.storage_purge_queue q
      join ams_private.storage_objects so on so.id = q.storage_object_id
      left join ams_private.evidence_files ef on ef.id = so.evidence_file_id
     where q.status = 'queued'
       and q.failures < 5
       and q.due_at <= ts
       and (q.locked_until is null or q.locked_until <= ts)
     order by q.due_at, q.id
     for update of q skip locked
  loop
    exit when v_count >= v_limit;

    -- Respect any active investigation hold even if queued out-of-band.
    if rec.ev_hold_active then
      update ams_private.storage_purge_queue
         set status = 'held',
             hold_reason = coalesce(nullif(btrim(coalesce(rec.ev_hold_basis, '')), ''), 'investigation_hold'),
             locked_until = null
       where id = rec.queue_pk;
      continue;
    end if;

    update ams_private.storage_purge_queue
       set locked_until = ts + interval '60 seconds'
     where id = rec.queue_pk;

    v_count := v_count + 1;
    purge_id := rec.purge_id;
    storage_object_id := rec.storage_object_id;
    organization_id := rec.organization_id;
    bucket_id := rec.bucket_id;
    object_path := rec.object_path;
    reason := rec.reason;
    failures := rec.failures;
    return next;
  end loop;
end $$;

create function public.worker_finish_storage_purge(
  p_purge_id uuid,
  p_status text,
  p_error text default null
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_status text := lower(btrim(coalesce(p_status, '')));
  v_err text := nullif(btrim(coalesce(p_error, '')), '');
  ts timestamptz := clock_timestamp();
  q ams_private.storage_purge_queue;
begin
  if p_purge_id is null or v_status not in ('purged', 'completed', 'failed') then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  select * into q
    from ams_private.storage_purge_queue
   where purge_id = p_purge_id or storage_object_id = p_purge_id
   for update;
  if not found or q.status <> 'queued' then
    return;
  end if;

  if v_status in ('purged', 'completed') then
    update ams_private.storage_purge_queue
       set status = 'purged',
           purged_at = ts,
           locked_until = null,
           last_error = null
     where id = q.id;

    update ams_private.storage_objects
       set status = 'purged'
     where id = q.storage_object_id;

    perform ams_private.log_audit_event(
      'storage_object_purged', 'retention', null, q.organization_id,
      'storage_object', q.storage_object_id::text,
      'Purged private storage object from ' || q.bucket_id,
      jsonb_build_object(
        'purge_id', q.purge_id,
        'bucket_id', q.bucket_id,
        'reason', q.reason
      )
    );
  else
    update ams_private.storage_purge_queue
       set status = case when failures >= 4 then 'failed' else 'queued' end,
           failures = failures + 1,
           due_at = ts + (interval '1 minute' * (1 << failures)),
           locked_until = null,
           last_error = v_err
     where id = q.id;
  end if;
end $$;

revoke all on function
  public.worker_claim_staff_notice(integer),
  public.worker_finish_staff_notice(uuid, text, text),
  public.worker_claim_storage_purge(integer),
  public.worker_finish_storage_purge(uuid, text, text)
  from public, anon, authenticated;

grant execute on function
  public.worker_claim_staff_notice(integer),
  public.worker_finish_staff_notice(uuid, text, text),
  public.worker_claim_storage_purge(integer),
  public.worker_finish_storage_purge(uuid, text, text)
  to service_role;
