-- Stage 4.6: Guided historical assessment imports, batch approval without upgrading
-- unverified evidence, and full/partial independent reversals bound to immutable
-- reviewed revisions (P63, P64, P65, P66).

alter table ams_private.performance_results
  add column report_eligible boolean not null default false,
  add column equipment text;

create table ams_private.historical_import_batches (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ams_private.organizations(id),
  request_id uuid not null,
  source_label text not null check (btrim(source_label) <> ''),
  source_calendar text not null default 'gregorian' check (source_calendar in ('gregorian','ethiopian')),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default clock_timestamp(),
  unique (organization_id, request_id)
);

create table ams_private.historical_import_rows (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references ams_private.historical_import_batches(id),
  organization_id uuid not null references ams_private.organizations(id),
  row_number integer not null,
  ams_number_input text,
  athlete_id uuid references ams_private.athletes(id),
  enrolment_id uuid references ams_private.enrolments(id),
  assessment_date date,
  original_test_label text not null check (btrim(original_test_label) <> ''),
  protocol_code text,
  metric_code text,
  measured_value numeric,
  unit text,
  method text not null default 'unknown',
  equipment text,
  evidence_verified boolean not null default false,
  validation_status text not null
    check (validation_status in ('ready','flagged','unmatched','invalid','accepted','reversed')),
  validation_reason text,
  row_revision integer not null default 1,
  result_id uuid unique references ams_private.performance_results(id),
  approved_by uuid references auth.users(id),
  approved_at timestamptz,
  unique (batch_id, row_number)
);

create table ams_private.historical_reversals (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ams_private.organizations(id),
  request_id uuid not null unique,
  reason text not null check (btrim(reason) <> ''),
  status text not null default 'pending_approval' check (status in ('pending_approval','approved','rejected')),
  requested_by uuid not null references auth.users(id),
  requested_at timestamptz not null default clock_timestamp(),
  approved_by uuid references auth.users(id),
  approved_at timestamptz,
  check (approved_by is null or approved_by <> requested_by)
);

-- Binds each reversal to the exact immutable reviewed row_revision (P66).
create table ams_private.historical_reversal_items (
  reversal_id uuid not null references ams_private.historical_reversals(id),
  row_id uuid not null references ams_private.historical_import_rows(id),
  result_id uuid not null references ams_private.performance_results(id),
  reviewed_revision integer not null,
  primary key (reversal_id, row_id)
);

alter table ams_private.historical_import_batches enable row level security;
alter table ams_private.historical_import_rows enable row level security;
alter table ams_private.historical_reversals enable row level security;
alter table ams_private.historical_reversal_items enable row level security;
revoke all on ams_private.historical_import_batches, ams_private.historical_import_rows,
  ams_private.historical_reversals, ams_private.historical_reversal_items
  from public, anon, authenticated, service_role;

create function public.historical_import_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  org uuid;
  req_id uuid;
  v_batch_id uuid;
  v_rev_id uuid;
  v_source text;
  v_cal text;
  v_reason text;
  rec jsonb;
  idx integer := 0;
  v_ams text;
  v_ath uuid;
  v_enr uuid;
  v_date date;
  v_label text;
  v_proto text;
  v_metric text;
  v_val numeric;
  v_unit text;
  v_method text;
  v_equip text;
  v_ver boolean;
  v_status text;
  v_vreason text;
  r_row ams_private.historical_import_rows;
  rev ams_private.historical_reversals;
  v_res_id uuid;
  v_accepted integer := 0;
  v_pending_flagged integer := 0;
  v_selected_ids uuid[];
  v_affected_athletes integer;
  v_affected_verified integer;
  v_stale integer;
  ts timestamptz := clock_timestamp();
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'stage_batch' then
    begin
      org := (payload->>'organization_id')::uuid;
      req_id := (payload->>'request_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_source := btrim(coalesce(payload->>'source_label', ''));
    v_cal := coalesce(nullif(btrim(coalesce(payload->>'source_calendar', '')), ''), 'gregorian');
    if org is null or req_id is null or v_source = '' or v_cal not in ('gregorian','ethiopian')
       or payload->'rows' is null or jsonb_typeof(payload->'rows') <> 'array' then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if not ams_private.assured(org) or not ams_private.scope_permitted(org) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    select id into v_batch_id from ams_private.historical_import_batches
      where organization_id = org and request_id = req_id;
    if not found then
      insert into ams_private.historical_import_batches (organization_id, request_id, source_label, source_calendar, created_by)
        values (org, req_id, v_source, v_cal, caller_id)
        returning id into v_batch_id;

      for rec in select jsonb_array_elements(payload->'rows') loop
        idx := idx + 1;
        v_ams := nullif(btrim(coalesce(rec->>'ams_number', '')), '');
        v_label := coalesce(nullif(btrim(coalesce(rec->>'original_test_label', '')), ''), 'Unknown test');
        v_proto := nullif(btrim(coalesce(rec->>'protocol_code', '')), '');
        v_metric := nullif(btrim(coalesce(rec->>'metric_code', '')), '');
        v_unit := nullif(btrim(coalesce(rec->>'unit', '')), '');
        -- Preserve unknown method explicitly; never infer method from test name alone (P63, P64).
        v_method := coalesce(nullif(btrim(coalesce(rec->>'method', '')), ''), 'unknown');
        v_equip := nullif(btrim(coalesce(rec->>'equipment', '')), '');
        v_ver := coalesce((rec->>'evidence_verified')::boolean, false);
        v_ath := null; v_enr := null; v_status := 'ready'; v_vreason := null;
        begin
          v_date := nullif(btrim(coalesce(rec->>'assessment_date', '')), '')::date;
          v_val := (rec->>'measured_value')::numeric;
        exception when invalid_text_representation then
          v_date := null; v_val := null;
        end;

        if v_date is null or v_val is null or v_val <= 0 or v_proto is null or v_metric is null or v_unit is null then
          v_status := 'invalid'; v_vreason := 'invalid_date_value_or_unit';
        else
          -- Match strictly within caller's authorized roster in org (P63).
          select a.id, e.id into v_ath, v_enr
            from ams_private.athletes a
            join ams_private.enrolments e on e.athlete_id = a.id and e.organization_id = org and e.status = 'active'
            where upper(a.ams_number) = upper(coalesce(v_ams, ''))
              and ams_private.can_view_enrolment(e.id)
            limit 1;
          if v_ath is null then
            v_status := 'unmatched'; v_vreason := 'athlete_not_in_roster';
          elsif v_method = 'unknown' then
            v_status := 'flagged'; v_vreason := 'missing_method';
          elsif exists (
            select 1 from ams_private.performance_results pr
              where pr.organization_id = org and pr.athlete_id = v_ath
                and pr.protocol_code = v_proto and pr.metric_code = v_metric
                and pr.assessment_date = v_date and pr.measured_value = v_val
                and not pr.is_reversed
          ) then
            v_status := 'flagged'; v_vreason := 'possible_duplicate';
          end if;
        end if;

        insert into ams_private.historical_import_rows (
          batch_id, organization_id, row_number, ams_number_input, athlete_id, enrolment_id,
          assessment_date, original_test_label, protocol_code, metric_code, measured_value, unit,
          method, equipment, evidence_verified, validation_status, validation_reason
        ) values (
          v_batch_id, org, idx, v_ams, v_ath, v_enr,
          v_date, v_label, v_proto, v_metric, v_val, v_unit,
          v_method, v_equip, v_ver, v_status, v_vreason
        );
      end loop;
    end if;

    return jsonb_build_object(
      'batch_id', v_batch_id,
      'counts', jsonb_build_object(
        'ready', (select count(*)::int from ams_private.historical_import_rows where batch_id = v_batch_id and validation_status = 'ready'),
        'flagged', (select count(*)::int from ams_private.historical_import_rows where batch_id = v_batch_id and validation_status = 'flagged'),
        'unmatched', (select count(*)::int from ams_private.historical_import_rows where batch_id = v_batch_id and validation_status = 'unmatched'),
        'invalid', (select count(*)::int from ams_private.historical_import_rows where batch_id = v_batch_id and validation_status = 'invalid'),
        'accepted', (select count(*)::int from ams_private.historical_import_rows where batch_id = v_batch_id and validation_status = 'accepted')
      )
    );

  elsif op = 'approve_ready_rows' then
    begin
      v_batch_id := (payload->>'batch_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select organization_id into org from ams_private.historical_import_batches where id = v_batch_id for update;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if not ams_private.assured(org) then
      raise exception 'mfa_required' using errcode = 'PT403';
    end if;
    -- Authorized Organization Administrator or designated Head Coach (finalize) within scope (P65).
    if not (ams_private.is_org_admin(org) or ams_private.can_act(org, 'finalize')) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    for r_row in
      select * from ams_private.historical_import_rows
        where batch_id = v_batch_id and validation_status = 'ready'
        order by row_number
        for update
    loop
      if not ams_private.can_view_enrolment(r_row.enrolment_id) then
        continue;
      end if;
      -- P64 & P65: report_eligible stays FALSE; batch approval NEVER upgrades unverified evidence to verified.
      insert into ams_private.performance_results (
        organization_id, athlete_id, enrolment_id, assessment_date,
        protocol_code, metric_code, measured_value, unit, method, equipment,
        source_kind, verified, verified_at, report_eligible
      ) values (
        org, r_row.athlete_id, r_row.enrolment_id, r_row.assessment_date,
        r_row.protocol_code, r_row.metric_code, r_row.measured_value, r_row.unit, r_row.method, r_row.equipment,
        'historical_import', r_row.evidence_verified,
        case when r_row.evidence_verified then ts else null end,
        false
      ) returning id into v_res_id;

      update ams_private.historical_import_rows
        set validation_status = 'accepted', result_id = v_res_id,
            approved_by = caller_id, approved_at = ts
        where id = r_row.id;
      v_accepted := v_accepted + 1;
    end loop;

    select count(*)::int into v_pending_flagged
      from ams_private.historical_import_rows
      where batch_id = v_batch_id and validation_status in ('flagged','unmatched','invalid');

    return jsonb_build_object(
      'batch_id', v_batch_id,
      'accepted_count', v_accepted,
      'pending_non_ready_count', v_pending_flagged
    );

  elsif op = 'request_reversal' then
    begin
      org := (payload->>'organization_id')::uuid;
      req_id := (payload->>'request_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_reason := nullif(btrim(coalesce(payload->>'reason', '')), '');
    if org is null or req_id is null or v_reason is null
       or payload->'row_ids' is null or jsonb_typeof(payload->'row_ids') <> 'array' then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if not ams_private.assured(org) or not (ams_private.is_org_admin(org) or ams_private.can_act(org, 'finalize')) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    select array_agg(distinct (x)::uuid) into v_selected_ids
      from jsonb_array_elements_text(payload->'row_ids') as x;
    if v_selected_ids is null or array_length(v_selected_ids, 1) = 0 then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    -- Idempotent request check
    select * into rev from ams_private.historical_reversals where request_id = req_id;
    if not found then
      insert into ams_private.historical_reversals (organization_id, request_id, reason, requested_by)
        values (org, req_id, v_reason, caller_id)
        returning * into rev;

      -- Snapshot exact immutable reviewed row_revision for every selected accepted row (P66).
      insert into ams_private.historical_reversal_items (reversal_id, row_id, result_id, reviewed_revision)
        select rev.id, r.id, r.result_id, r.row_revision
          from ams_private.historical_import_rows r
          where r.organization_id = org
            and r.id = any(v_selected_ids)
            and r.validation_status = 'accepted'
            and r.result_id is not null;

      if not exists (select 1 from ams_private.historical_reversal_items where reversal_id = rev.id) then
        raise exception 'validation_failed' using errcode = 'PT422';
      end if;
    end if;

    select count(distinct r.athlete_id)::int,
           count(*) filter (where r.evidence_verified)::int
      into v_affected_athletes, v_affected_verified
      from ams_private.historical_reversal_items i
      join ams_private.historical_import_rows r on r.id = i.row_id
      where i.reversal_id = rev.id;

    return jsonb_build_object(
      'reversal_id', rev.id,
      'status', rev.status,
      'selected_rows', (select count(*)::int from ams_private.historical_reversal_items where reversal_id = rev.id),
      'affected_athletes', v_affected_athletes,
      'affected_verified_results', v_affected_verified
    );

  elsif op = 'approve_reversal' then
    begin
      v_rev_id := (payload->>'reversal_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select * into rev from ams_private.historical_reversals where id = v_rev_id for update;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if not ams_private.assured(rev.organization_id)
       or not (ams_private.is_org_admin(rev.organization_id) or ams_private.can_act(rev.organization_id, 'finalize')) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    -- P66: reject self-approval.
    if not ams_private.independent_approver(rev.requested_by, caller_id) then
      raise exception 'self_approval_forbidden' using errcode = 'PT403';
    end if;
    if rev.status = 'approved' then
      return jsonb_build_object(
        'reversal_id', rev.id, 'status', 'approved',
        'reversed_rows', (select count(*)::int from ams_private.historical_reversal_items where reversal_id = rev.id)
      );
    end if;
    if rev.status <> 'pending_approval' then
      raise exception 'conflict' using errcode = 'PT409';
    end if;

    -- Recheck that every selected row is still at its exact immutable reviewed revision (P66).
    select count(*) into v_stale
      from ams_private.historical_reversal_items i
      join ams_private.historical_import_rows r on r.id = i.row_id
      where i.reversal_id = rev.id
        and (r.validation_status <> 'accepted' or r.row_revision <> i.reviewed_revision);
    if v_stale > 0 then
      raise exception 'stale_selection' using errcode = 'PT409';
    end if;

    -- Mark ONLY the selected rows reversed atomically; preserve originals and unselected rows (P66).
    update ams_private.performance_results pr
      set is_reversed = true
      from ams_private.historical_reversal_items i
      where i.reversal_id = rev.id and pr.id = i.result_id;

    update ams_private.historical_import_rows r
      set validation_status = 'reversed', row_revision = r.row_revision + 1
      from ams_private.historical_reversal_items i
      where i.reversal_id = rev.id and r.id = i.row_id;

    update ams_private.historical_reversals
      set status = 'approved', approved_by = caller_id, approved_at = ts
      where id = rev.id;

    return jsonb_build_object(
      'reversal_id', rev.id,
      'status', 'approved',
      'reversed_rows', (select count(*)::int from ams_private.historical_reversal_items where reversal_id = rev.id)
    );
  end if;

  raise exception 'validation_failed' using errcode = 'PT422';
end $$;

revoke all on function public.historical_import_command(jsonb) from public, anon;
grant execute on function public.historical_import_command(jsonb) to authenticated;
