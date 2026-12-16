-- Stage 8.4: Programme report release approval, frozen inputs & privacy-evaluated
-- payloads, and immutable replacement versions after source score corrections (P84).

create table ams_private.programme_report_releases (
  id uuid primary key default gen_random_uuid(),
  programme_id uuid not null,
  cycle_id uuid not null references ams_private.programme_cycles(id),
  snapshot_id uuid not null unique references ams_private.programme_report_snapshots(id),
  release_version integer not null check (release_version >= 1),
  status text not null default 'released' check (status in ('released','superseded')),
  supersedes_release_id uuid references ams_private.programme_report_releases(id),
  replacement_reason text,
  approved_by uuid not null references auth.users(id),
  approved_at timestamptz not null default clock_timestamp(),
  approval_note text not null check (btrim(approval_note) <> ''),
  frozen_inputs jsonb not null,
  release_payload jsonb not null,
  unique (cycle_id, release_version),
  check (supersedes_release_id is null or nullif(btrim(coalesce(replacement_reason, '')), '') is not null)
);

create unique index one_active_release_per_cycle
  on ams_private.programme_report_releases (cycle_id)
  where status = 'released';

create function ams_private.protect_released_reports() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'released_report_immutable' using errcode = 'PT409';
  end if;
  if old.status = 'released' and new.status = 'superseded'
     and new.programme_id = old.programme_id
     and new.cycle_id = old.cycle_id
     and new.snapshot_id = old.snapshot_id
     and new.release_version = old.release_version
     and new.supersedes_release_id is not distinct from old.supersedes_release_id
     and new.replacement_reason is not distinct from old.replacement_reason
     and new.approved_by = old.approved_by
     and new.approved_at = old.approved_at
     and new.approval_note = old.approval_note
     and new.frozen_inputs = old.frozen_inputs
     and new.release_payload = old.release_payload then
    return new;
  end if;
  raise exception 'released_report_immutable' using errcode = 'PT409';
end $$;

create trigger lock_released_reports
  before update or delete on ams_private.programme_report_releases
  for each row execute function ams_private.protect_released_reports();

create function ams_private.protect_released_snapshots() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' and old.status in ('released','superseded') then
    raise exception 'released_snapshot_immutable' using errcode = 'PT409';
  end if;
  if tg_op = 'UPDATE' and old.status in ('released','superseded') then
    if old.status = 'released' and new.status = 'superseded'
       and new.input_summary = old.input_summary
       and new.city_metrics = old.city_metrics
       and new.district_metrics = old.district_metrics then
      return new;
    end if;
    raise exception 'released_snapshot_immutable' using errcode = 'PT409';
  end if;
  return new;
end $$;

create trigger lock_released_snapshots
  before update or delete on ams_private.programme_report_snapshots
  for each row execute function ams_private.protect_released_snapshots();

alter table ams_private.programme_report_releases enable row level security;
revoke all on ams_private.programme_report_releases from public, anon, authenticated, service_role;
revoke all on function ams_private.protect_released_reports() from public, anon, authenticated, service_role;
revoke all on function ams_private.protect_released_snapshots() from public, anon, authenticated, service_role;

create function public.programme_release_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  v_snap_id uuid;
  v_cycle_id uuid;
  v_rel_id uuid;
  v_note text;
  v_repl_reason text;
  v_prev_rel ams_private.programme_report_releases;
  v_next_ver integer := 1;
  v_release_payload jsonb;
  v_frozen_inputs jsonb;
  v_pairs_digest text;
  snap ams_private.programme_report_snapshots;
  rel ams_private.programme_report_releases;
  ts timestamptz := clock_timestamp();
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if not (ams_private.is_programme_lead_aal2() or ams_private.is_sysadmin_aal2()) then
    raise exception 'forbidden' using errcode = 'PT403';
  end if;

  if op = 'approve_release' then
    begin
      v_snap_id := (payload->>'snapshot_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_note := nullif(btrim(coalesce(payload->>'approval_note', '')), '');
    v_repl_reason := nullif(btrim(coalesce(payload->>'replacement_reason', '')), '');
    if v_snap_id is null or v_note is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    select * into snap from ams_private.programme_report_snapshots where id = v_snap_id for update;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if snap.status <> 'draft' then
      raise exception 'snapshot_already_released' using errcode = 'PT409';
    end if;

    select * into v_prev_rel
      from ams_private.programme_report_releases
     where cycle_id = snap.cycle_id and status = 'released'
     for update;

    if found then
      if v_repl_reason is null then
        raise exception 'replacement_reason_required' using errcode = 'PT422';
      end if;
      v_next_ver := v_prev_rel.release_version + 1;
      update ams_private.programme_report_releases
         set status = 'superseded'
       where id = v_prev_rel.id;
      update ams_private.programme_report_snapshots
         set status = 'superseded'
       where id = v_prev_rel.snapshot_id;
    end if;

    -- Evaluate privacy-safe release payload (10-athlete floor + complementary suppression)
    v_release_payload := public.government_privacy_command(jsonb_build_object(
      'operation', 'evaluate_snapshot_release',
      'snapshot_id', snap.id
    ));

    select encode(sha256(convert_to(coalesce(string_agg(
      athlete_id::text || ':' || baseline_result_id::text || ':' || followup_result_id::text,
      ',' order by athlete_id
    ), ''), 'UTF8')), 'hex')
      into v_pairs_digest
      from ams_private.programme_report_pairs
     where snapshot_id = snap.id;

    v_frozen_inputs := snap.input_summary || jsonb_build_object(
      'snapshot_id', snap.id,
      'snapshot_version', snap.version_number,
      'pairs_sha256', v_pairs_digest
    );

    update ams_private.programme_report_snapshots
       set status = 'released'
     where id = snap.id;

    insert into ams_private.programme_report_releases (
      programme_id, cycle_id, snapshot_id, release_version, status,
      supersedes_release_id, replacement_reason,
      approved_by, approved_at, approval_note,
      frozen_inputs, release_payload
    ) values (
      snap.programme_id, snap.cycle_id, snap.id, v_next_ver, 'released',
      v_prev_rel.id, v_repl_reason,
      caller_id, ts, v_note,
      v_frozen_inputs, v_release_payload
    ) returning id into v_rel_id;

    return jsonb_build_object(
      'release_id', v_rel_id,
      'release_version', v_next_ver,
      'status', 'released',
      'supersedes_release_id', v_prev_rel.id,
      'replacement_reason', v_repl_reason,
      'approved_at', ts,
      'frozen_inputs', v_frozen_inputs,
      'release_payload', v_release_payload
    );

  elsif op = 'get_release' then
    begin
      v_rel_id := (payload->>'release_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select * into rel from ams_private.programme_report_releases where id = v_rel_id;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;

    return jsonb_build_object(
      'release_id', rel.id,
      'cycle_id', rel.cycle_id,
      'snapshot_id', rel.snapshot_id,
      'release_version', rel.release_version,
      'status', rel.status,
      'supersedes_release_id', rel.supersedes_release_id,
      'replacement_reason', rel.replacement_reason,
      'approved_by', rel.approved_by,
      'approved_at', rel.approved_at,
      'approval_note', rel.approval_note,
      'frozen_inputs', rel.frozen_inputs,
      'release_payload', rel.release_payload
    );

  elsif op = 'list_releases' then
    begin
      v_cycle_id := (payload->>'cycle_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    return jsonb_build_object(
      'cycle_id', v_cycle_id,
      'releases', coalesce((
        select jsonb_agg(jsonb_build_object(
          'release_id', r.id,
          'snapshot_id', r.snapshot_id,
          'release_version', r.release_version,
          'status', r.status,
          'supersedes_release_id', r.supersedes_release_id,
          'replacement_reason', r.replacement_reason,
          'approved_at', r.approved_at,
          'pairs_sha256', r.frozen_inputs->>'pairs_sha256',
          'city_paired', r.release_payload->'city'->'paired'
        ) order by r.release_version asc)
        from ams_private.programme_report_releases r
        where r.cycle_id = v_cycle_id
      ), '[]'::jsonb)
    );
  else
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;
end $$;

revoke all on function public.programme_release_command(jsonb) from public, anon;
grant execute on function public.programme_release_command(jsonb) to authenticated;
