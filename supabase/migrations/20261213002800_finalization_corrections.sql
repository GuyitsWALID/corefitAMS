-- Stage 6.4: Station confirmation & audited override, locked idempotent event
-- finalization, late-sync review decisions, and two-person independent
-- finalized-result corrections retaining earlier revisions (P04, P29).

create table ams_private.event_finalization_receipts (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null unique references ams_private.assessment_events(id),
  request_id uuid not null unique,
  finalized_by uuid not null references auth.users(id),
  finalized_at timestamptz not null default clock_timestamp(),
  override_used boolean not null default false,
  override_reason text,
  outstanding_station_ids uuid[] not null default '{}',
  official_results_count integer not null default 0,
  check (not override_used or btrim(coalesce(override_reason, '')) <> '')
);

create table ams_private.result_corrections (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ams_private.organizations(id),
  previous_result_id uuid not null references ams_private.performance_results(id),
  successor_result_id uuid unique references ams_private.performance_results(id),
  previous_value numeric not null,
  new_value numeric not null,
  reason text not null check (btrim(reason) <> ''),
  status text not null default 'pending_approval' check (status in ('pending_approval','approved','rejected')),
  requested_by uuid not null references auth.users(id),
  requested_at timestamptz not null default clock_timestamp(),
  approved_by uuid references auth.users(id),
  approved_at timestamptz,
  check (approved_by is null or approved_by <> requested_by)
);

alter table ams_private.event_finalization_receipts enable row level security;
alter table ams_private.result_corrections enable row level security;
revoke all on ams_private.event_finalization_receipts, ams_private.result_corrections
  from public, anon, authenticated, service_role;

create function public.event_finalization_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  v_event_id uuid;
  v_ep_id uuid;
  req_id uuid;
  v_override boolean;
  v_reason text;
  v_outstanding uuid[];
  v_res_id uuid;
  v_corr_id uuid;
  v_late_id uuid;
  v_new_val numeric;
  v_succ_id uuid;
  v_count integer := 0;
  ev ams_private.assessment_events;
  ep ams_private.event_protocols;
  rec ams_private.event_finalization_receipts;
  pr ams_private.performance_results;
  corr ams_private.result_corrections;
  lr ams_private.late_sync_reviews;
  ts timestamptz := clock_timestamp();
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'confirm_station' then
    begin
      v_ep_id := (payload->>'event_protocol_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select * into ep from ams_private.event_protocols where id = v_ep_id for update;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    select * into ev from ams_private.assessment_events where id = ep.event_id;
    if ev.status = 'finalized' then raise exception 'conflict' using errcode = 'PT409'; end if;
    if not ams_private.assured(ev.organization_id) then
      raise exception 'mfa_required' using errcode = 'PT403';
    end if;
    if ep.assigned_coach_id is distinct from caller_id and ev.lead_user_id <> caller_id then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    update ams_private.event_protocols
      set station_confirmed = true,
          confirmed_revision = station_revision,
          confirmed_by = caller_id,
          confirmed_at = ts
      where id = ep.id
      returning * into ep;

    return jsonb_build_object(
      'event_protocol_id', ep.id,
      'station_confirmed', true,
      'confirmed_revision', ep.confirmed_revision
    );

  elsif op = 'finalize_event' then
    begin
      v_event_id := (payload->>'event_id')::uuid;
      req_id := (payload->>'request_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_override := coalesce((payload->>'override_unconfirmed')::boolean, false);
    v_reason := nullif(btrim(coalesce(payload->>'override_reason', '')), '');
    if v_event_id is null or req_id is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    select * into ev from ams_private.assessment_events where id = v_event_id for update;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if not ams_private.assured(ev.organization_id) then
      raise exception 'mfa_required' using errcode = 'PT403';
    end if;
    -- Only the assigned event lead with finalize permission may finalize (P04, P27).
    if ev.lead_user_id <> caller_id
       or not ams_private.can_act(ev.organization_id, 'finalize', ev.branch_id, ev.site_id, ev.team_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    -- Idempotent retry returns the exact original submission receipt (P04).
    select * into rec from ams_private.event_finalization_receipts where event_id = ev.id;
    if found then
      if rec.request_id = req_id then
        return jsonb_build_object(
          'receipt_id', rec.id, 'event_id', rec.event_id, 'status', 'finalized',
          'override_used', rec.override_used, 'outstanding_station_ids', rec.outstanding_station_ids,
          'official_results_count', rec.official_results_count, 'replayed', true
        );
      end if;
      raise exception 'conflict' using errcode = 'PT409';
    end if;

    -- Check station confirmations under the event lock (P29).
    if ev.mode = 'solo' then
      update ams_private.event_protocols
        set station_confirmed = true, confirmed_revision = station_revision,
            confirmed_by = caller_id, confirmed_at = ts
        where event_id = ev.id;
      v_outstanding := '{}';
    else
      select coalesce(array_agg(p.id order by p.station_name), '{}') into v_outstanding
        from ams_private.event_protocols p
        where p.event_id = ev.id
          and not (p.station_confirmed and p.confirmed_revision = p.station_revision);
      if array_length(v_outstanding, 1) > 0 then
        if not v_override then
          raise exception 'stations_unconfirmed' using errcode = 'PT409';
        end if;
        if v_reason is null then
          raise exception 'override_reason_required' using errcode = 'PT422';
        end if;
      end if;
    end if;

    -- Promote valid completed entries with active assessment consent into official performance_results.
    insert into ams_private.performance_results (
      organization_id, athlete_id, enrolment_id, assessment_date,
      protocol_code, protocol_version, metric_code, measured_value, unit, method,
      source_kind, verified, verified_at, report_eligible
    )
    select
      ev.organization_id, ee.athlete_id, ee.enrolment_id, ev.event_date,
      coalesce(pr_proto.source_key, pr_proto.id::text),
      pv.version_number::text,
      pv.designated_metric,
      (ee.readings->>pv.designated_metric)::numeric,
      coalesce((select m->>'unit' from jsonb_array_elements(pv.metrics_schema) m where m->>'code' = pv.designated_metric limit 1), 'unit'),
      pv.measurement_method,
      'event', true, ts, pv.reporting_designated
    from ams_private.event_entries ee
    join ams_private.event_protocols ep2 on ep2.id = ee.event_protocol_id
    join ams_private.protocol_versions pv on pv.id = ep2.protocol_version_id
    join ams_private.protocols pr_proto on pr_proto.id = pv.protocol_id
    where ee.event_id = ev.id
      and ee.entry_status = 'completed'
      and (ee.readings ? pv.designated_metric)
      and ams_private.has_active_consent(ev.organization_id, ee.athlete_id, 'assessment');

    get diagnostics v_count = row_count;

    update ams_private.assessment_events
      set status = 'finalized', finalized_by = caller_id, finalized_at = ts
      where id = ev.id;

    insert into ams_private.event_finalization_receipts (
      event_id, request_id, finalized_by, finalized_at,
      override_used, override_reason, outstanding_station_ids, official_results_count
    ) values (
      ev.id, req_id, caller_id, ts,
      (array_length(v_outstanding, 1) > 0),
      case when array_length(v_outstanding, 1) > 0 then v_reason else null end,
      v_outstanding, v_count
    ) returning * into rec;

    return jsonb_build_object(
      'receipt_id', rec.id, 'event_id', rec.event_id, 'status', 'finalized',
      'override_used', rec.override_used, 'outstanding_station_ids', rec.outstanding_station_ids,
      'official_results_count', rec.official_results_count, 'replayed', false
    );

  elsif op = 'review_late_sync' then
    begin
      v_late_id := (payload->>'late_review_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_reason := nullif(btrim(coalesce(payload->>'reason', '')), '');
    select * into lr from ams_private.late_sync_reviews where id = v_late_id for update;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    select * into ev from ams_private.assessment_events where id = lr.event_id;
    if not ams_private.assured(ev.organization_id)
       or not ams_private.can_act(ev.organization_id, 'finalize', ev.branch_id, ev.site_id, ev.team_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if coalesce(payload->>'decision', '') not in ('accepted','rejected') or v_reason is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    update ams_private.late_sync_reviews
      set status = payload->>'decision', reviewed_by = caller_id, reviewed_at = ts, review_reason = v_reason
      where id = lr.id;
    return jsonb_build_object('late_review_id', lr.id, 'status', payload->>'decision');

  elsif op = 'request_correction' then
    begin
      v_res_id := (payload->>'result_id')::uuid;
      v_new_val := (payload->>'new_value')::numeric;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_reason := nullif(btrim(coalesce(payload->>'reason', '')), '');
    if v_res_id is null or v_new_val is null or v_reason is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    select * into pr from ams_private.performance_results where id = v_res_id and not is_reversed;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if not ams_private.assured(pr.organization_id) or not ams_private.scope_permitted(pr.organization_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    insert into ams_private.result_corrections (
      organization_id, previous_result_id, previous_value, new_value, reason, requested_by, requested_at
    ) values (
      pr.organization_id, pr.id, pr.measured_value, v_new_val, v_reason, caller_id, ts
    ) returning id into v_corr_id;
    return jsonb_build_object('correction_id', v_corr_id, 'status', 'pending_approval');

  elsif op = 'approve_correction' then
    begin
      v_corr_id := (payload->>'correction_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select * into corr from ams_private.result_corrections where id = v_corr_id for update;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    select * into pr from ams_private.performance_results where id = corr.previous_result_id for update;
    if not ams_private.assured(corr.organization_id)
       or not (ams_private.is_org_admin(corr.organization_id)
               or exists (
                 select 1 from ams_private.enrolment_branches eb
                   where eb.enrolment_id = pr.enrolment_id and eb.is_primary and eb.ends_at is null
                     and (ams_private.can_act(corr.organization_id, 'approve_corrections', eb.branch_id)
                          or ams_private.can_act(corr.organization_id, 'finalize', eb.branch_id))
               )) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    -- P04: Independent reviewer required (reject self-approval).
    if not ams_private.independent_approver(corr.requested_by, caller_id) then
      raise exception 'self_approval_forbidden' using errcode = 'PT403';
    end if;
    if corr.status = 'approved' then
      return jsonb_build_object(
        'correction_id', corr.id, 'status', 'approved', 'successor_result_id', corr.successor_result_id
      );
    end if;

    if pr.is_reversed then
      raise exception 'stale_revision' using errcode = 'PT409';
    end if;

    -- Retain earlier revision intact (marked reversed) and create successor revision atomically (P04).
    update ams_private.performance_results set is_reversed = true where id = pr.id;
    insert into ams_private.performance_results (
      organization_id, athlete_id, enrolment_id, assessment_date,
      protocol_code, protocol_version, metric_code, measured_value, unit, method, equipment,
      source_kind, verified, verified_at, report_eligible
    ) values (
      pr.organization_id, pr.athlete_id, pr.enrolment_id, pr.assessment_date,
      pr.protocol_code, pr.protocol_version, pr.metric_code, corr.new_value, pr.unit, pr.method, pr.equipment,
      pr.source_kind, pr.verified, ts, pr.report_eligible
    ) returning id into v_succ_id;

    update ams_private.result_corrections
      set status = 'approved', successor_result_id = v_succ_id, approved_by = caller_id, approved_at = ts
      where id = corr.id;

    return jsonb_build_object(
      'correction_id', corr.id, 'status', 'approved',
      'previous_result_id', pr.id, 'successor_result_id', v_succ_id
    );
  end if;

  raise exception 'validation_failed' using errcode = 'PT422';
end $$;

revoke all on function public.event_finalization_command(jsonb) from public, anon;
grant execute on function public.event_finalization_command(jsonb) to authenticated;
