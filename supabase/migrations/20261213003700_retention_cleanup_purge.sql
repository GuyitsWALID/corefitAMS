-- Stage 9.1: Category-specific retention policies, temporary export file removal,
-- verified ID evidence purge respecting legal holds, restorable-before-expiry
-- deletion queue, and permanent post-expiry purge (P48, P49, P70).

create table ams_private.retention_policies (
  category text primary key check (btrim(category) <> ''),
  retention_days integer not null check (retention_days >= 1),
  respects_hold boolean not null default true,
  description text not null check (btrim(description) <> ''),
  updated_at timestamptz not null default now()
);

insert into ams_private.retention_policies (category, retention_days, respects_hold, description) values
  ('verified_id_evidence', 30, true, 'Verified school/government ID files purged after verification grace period unless under hold'),
  ('temp_export_files',    1,  false, 'Temporary PDF/Excel report export manifests removed after 24h expiry'),
  ('expired_invitations',  30, false, 'Expired or revoked invitation artifacts cleaned up after 30 days'),
  ('sync_receipts',        90, false, 'Offline sync replay receipts retained for 90 days'),
  ('soft_deleted_records', 30, true, 'Soft-deleted operational records restorable during 30-day window, then permanently purged')
on conflict (category) do nothing;

create table ams_private.purge_queue (
  id uuid primary key default gen_random_uuid(),
  category text not null references ams_private.retention_policies(category),
  organization_id uuid references ams_private.organizations(id),
  target_table text not null check (btrim(target_table) <> ''),
  target_id uuid not null,
  hold_active boolean not null default false,
  hold_reason text,
  status text not null default 'pending' check (status in ('pending','restored','purged')),
  deleted_at timestamptz not null default clock_timestamp(),
  purge_after timestamptz not null,
  restored_by uuid references auth.users(id),
  restored_at timestamptz,
  purged_at timestamptz,
  created_by uuid not null references auth.users(id),
  check (not hold_active or nullif(btrim(coalesce(hold_reason, '')), '') is not null)
);

create table ams_private.purge_audit (
  id bigint generated always as identity primary key,
  as_of timestamptz not null,
  run_by uuid references auth.users(id),
  temp_exports_removed integer not null default 0,
  evidence_purged integer not null default 0,
  queue_items_purged integer not null default 0,
  queue_items_held integer not null default 0,
  occurred_at timestamptz not null default clock_timestamp()
);

alter table ams_private.retention_policies enable row level security;
alter table ams_private.purge_queue enable row level security;
alter table ams_private.purge_audit enable row level security;
revoke all on ams_private.retention_policies, ams_private.purge_queue, ams_private.purge_audit
  from public, anon, authenticated, service_role;

create function public.retention_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  v_org_id uuid;
  v_item_id uuid;
  v_target_id uuid;
  v_cat text;
  v_days integer;
  v_as_of timestamptz;
  v_temp_rm integer := 0;
  v_ev_purged integer := 0;
  v_q_purged integer := 0;
  v_q_held integer := 0;
  v_ev_days integer;
  item ams_private.purge_queue;
  ts timestamptz := clock_timestamp();
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'list_policies' then
    perform ams_private.assured();
    return jsonb_build_object('policies', coalesce((
      select jsonb_agg(jsonb_build_object(
        'category', p.category,
        'retention_days', p.retention_days,
        'respects_hold', p.respects_hold,
        'description', p.description
      ) order by p.category)
      from ams_private.retention_policies p
    ), '[]'::jsonb));

  elsif op = 'schedule_deletion' then
    begin
      v_org_id := nullif(btrim(coalesce(payload->>'organization_id', '')), '')::uuid;
      v_target_id := (payload->>'target_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_cat := coalesce(nullif(btrim(coalesce(payload->>'category', '')), ''), 'soft_deleted_records');
    select retention_days into v_days from ams_private.retention_policies where category = v_cat;
    if not found then raise exception 'validation_failed' using errcode = 'PT422'; end if;

    if not (ams_private.is_sysadmin_aal2() or (v_org_id is not null and ams_private.assured(v_org_id) and ams_private.is_org_admin(v_org_id))) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    insert into ams_private.purge_queue (
      category, organization_id, target_table, target_id,
      deleted_at, purge_after, created_by
    ) values (
      v_cat, v_org_id,
      btrim(coalesce(payload->>'target_table', 'unknown')),
      v_target_id,
      ts, ts + make_interval(days => v_days), caller_id
    ) returning id into v_item_id;

    return jsonb_build_object(
      'queue_id', v_item_id,
      'category', v_cat,
      'status', 'pending',
      'purge_after', ts + make_interval(days => v_days)
    );

  elsif op = 'set_legal_hold' then
    begin
      v_item_id := (payload->>'queue_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select * into item from ams_private.purge_queue where id = v_item_id for update;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if not (ams_private.is_sysadmin_aal2() or (item.organization_id is not null and ams_private.assured(item.organization_id) and ams_private.is_org_admin(item.organization_id))) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if item.status <> 'pending' then
      raise exception 'item_not_pending' using errcode = 'PT409';
    end if;

    update ams_private.purge_queue
       set hold_active = coalesce((payload->>'hold_active')::boolean, true),
           hold_reason = nullif(btrim(coalesce(payload->>'hold_reason', '')), '')
     where id = item.id;

    return jsonb_build_object('queue_id', item.id, 'hold_active', coalesce((payload->>'hold_active')::boolean, true));

  elsif op = 'restore_item' then
    begin
      v_item_id := (payload->>'queue_id')::uuid;
      v_as_of := coalesce(nullif(btrim(coalesce(payload->>'as_of', '')), '')::timestamptz, ts);
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select * into item from ams_private.purge_queue where id = v_item_id for update;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if not (ams_private.is_sysadmin_aal2() or (item.organization_id is not null and ams_private.assured(item.organization_id) and ams_private.is_org_admin(item.organization_id))) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if item.status = 'purged' or v_as_of >= item.purge_after then
      raise exception 'retention_window_expired' using errcode = 'PT410';
    end if;
    if item.status = 'restored' then
      return jsonb_build_object('queue_id', item.id, 'status', 'restored', 'already_restored', true);
    end if;

    update ams_private.purge_queue
       set status = 'restored', restored_by = caller_id, restored_at = v_as_of
     where id = item.id;

    return jsonb_build_object('queue_id', item.id, 'status', 'restored', 'restored_at', v_as_of);

  elsif op = 'run_cleanup' then
    if not ams_private.is_sysadmin_aal2() then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    begin
      v_as_of := coalesce(nullif(btrim(coalesce(payload->>'as_of', '')), '')::timestamptz, ts);
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;

    -- 1. Remove expired temporary export files/manifests (P48, P49)
    delete from ams_private.report_export_downloads
     where export_id in (select id from ams_private.report_exports where expires_at <= v_as_of);
    delete from ams_private.report_exports
     where expires_at <= v_as_of;
    get diagnostics v_temp_rm = row_count;

    -- 2. Purge verified school/government ID evidence past category retention unless under legal hold (P48, P70)
    select retention_days into v_ev_days from ams_private.retention_policies where category = 'verified_id_evidence';
    update ams_private.evidence_files
       set file_ref = null,
           purged_at = v_as_of
     where evidence_kind in ('school_id','government_id')
       and verification_status = 'verified'
       and not hold_active
       and purged_at is null
       and coalesce(verified_at, created_at) + make_interval(days => v_ev_days) <= v_as_of;
    get diagnostics v_ev_purged = row_count;

    -- 3. Permanently purge expired pending queue items unless held (P48, P70)
    select count(*) into v_q_held
      from ams_private.purge_queue
     where status = 'pending' and hold_active and purge_after <= v_as_of;

    update ams_private.purge_queue
       set status = 'purged', purged_at = v_as_of
     where status = 'pending'
       and not hold_active
       and purge_after <= v_as_of;
    get diagnostics v_q_purged = row_count;

    insert into ams_private.purge_audit (
      as_of, run_by, temp_exports_removed, evidence_purged, queue_items_purged, queue_items_held, occurred_at
    ) values (
      v_as_of, caller_id, v_temp_rm, v_ev_purged, v_q_purged, v_q_held, ts
    );

    return jsonb_build_object(
      'as_of', v_as_of,
      'temp_exports_removed', v_temp_rm,
      'evidence_purged', v_ev_purged,
      'queue_items_purged', v_q_purged,
      'queue_items_held', v_q_held
    );
  else
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;
end $$;

revoke all on function public.retention_command(jsonb) from public, anon;
grant execute on function public.retention_command(jsonb) to authenticated;
