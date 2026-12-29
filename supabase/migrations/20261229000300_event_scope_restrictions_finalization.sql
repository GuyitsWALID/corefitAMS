-- PR-3: Close cross-tenant protocol pinning, cross-branch roster addition,
-- site/team/inactive-org/empty-actions event leaks, online medical-restriction bypasses,
-- revoked station confirmation, promotion of restricted/provisional athletes on
-- event finalization, cross-branch/ended-enrolment corrections, Performance Coach
-- correction approval bypasses, and event/station finalization locking races (Findings 6 and 7).

create index if not exists event_entries_event_status_idx
  on ams_private.event_entries (event_id, entry_status);

create index if not exists event_roster_event_attendance_idx
  on ams_private.event_roster (event_id, attendance);

-- 1. Shared strict event visibility helper (active org, non-empty actions, strict branch/site/team containment).
create or replace function ams_private.can_view_event(p_event_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
      from ams_private.assessment_events e
      join ams_private.organizations o on o.id = e.organization_id
      join ams_private.staff_assignments sa on sa.organization_id = e.organization_id
     where e.id = p_event_id
       and o.active
       and sa.user_id = auth.uid()
       and cardinality(sa.actions) > 0
       and sa.revoked_at is null
       and sa.starts_at <= statement_timestamp()
       and (sa.ends_at is null or sa.ends_at > statement_timestamp())
       and (sa.branch_id is null or sa.branch_id = e.branch_id)
       and (sa.site_id is null or sa.site_id = e.site_id)
       and (sa.team_id is null or sa.team_id = e.team_id)
  )
$$;

revoke all on function ams_private.can_view_event(uuid)
  from public, anon, authenticated, service_role;

-- 2. Wrap public.assessment_event_command(jsonb) to enforce tenant/branch/site/team scope,
--    event-first lock ordering, live enrolment identity reconciliation, and medical restrictions.
alter function public.assessment_event_command(jsonb) rename to assessment_event_command_v0054;
alter function public.assessment_event_command_v0054(jsonb) set schema ams_private;
revoke all on function ams_private.assessment_event_command_v0054(jsonb)
  from public, anon, authenticated, service_role;

create function public.assessment_event_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  org uuid;
  v_branch uuid;
  v_status text;
  v_event_id uuid;
  v_ep_id uuid;
  v_ver_id uuid;
  v_enr_id uuid;
  v_live_ath_id uuid;
  v_entry_status text;
  v_proto_scope text;
  v_proto_org uuid;
  v_pv_status text;
  ev ams_private.assessment_events;
  ep ams_private.event_protocols;
  er ams_private.event_roster;
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'list_events' then
    begin
      org := (payload->>'organization_id')::uuid;
      v_branch := nullif(btrim(coalesce(payload->>'branch_id', '')), '')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_status := nullif(btrim(coalesce(payload->>'status', '')), '');
    if org is null or (v_status is not null and v_status not in ('draft','open','finalized')) then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if not ams_private.assured(org) or not ams_private.scope_permitted(org) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    return jsonb_build_object('events', coalesce((
      with caller_asgns as (
        select sa.branch_id, sa.site_id, sa.team_id
          from ams_private.staff_assignments sa
          join ams_private.organizations o on o.id = sa.organization_id
         where sa.user_id = caller_id
           and sa.organization_id = org
           and o.active
           and cardinality(sa.actions) > 0
           and sa.revoked_at is null
           and sa.starts_at <= statement_timestamp()
           and (sa.ends_at is null or sa.ends_at > statement_timestamp())
      )
      select jsonb_agg(jsonb_build_object(
        'event_id', e.id,
        'organization_id', e.organization_id,
        'branch_id', e.branch_id,
        'branch_name', b.name,
        'site_id', e.site_id,
        'team_id', e.team_id,
        'cycle_id', e.cycle_id,
        'cycle_window_id', e.cycle_window_id,
        'title', e.title,
        'event_date', e.event_date,
        'mode', e.mode,
        'lead_user_id', e.lead_user_id,
        'status', e.status,
        'finalized_at', e.finalized_at,
        'created_at', e.created_at,
        'stations_count', coalesce(st.cnt, 0),
        'roster_count', coalesce(rc.roster_count, 0),
        'present_count', coalesce(rc.present_count, 0),
        'completed_entries', coalesce(ec.completed_entries, 0),
        'deferred_entries', coalesce(ec.deferred_entries, 0)
      ) order by e.event_date desc, e.created_at desc, e.id desc)
        from ams_private.assessment_events e
        join ams_private.branches b on b.id = e.branch_id
        left join lateral (
          select count(*)::int as cnt
            from ams_private.event_protocols ep2
           where ep2.event_id = e.id
        ) st on true
        left join lateral (
          select count(*)::int as roster_count,
                 count(*) filter (where er2.attendance = 'present')::int as present_count
            from ams_private.event_roster er2
           where er2.event_id = e.id
        ) rc on true
        left join lateral (
          select count(*) filter (where ee2.entry_status = 'completed')::int as completed_entries,
                 count(*) filter (where ee2.entry_status = 'deferred')::int as deferred_entries
            from ams_private.event_entries ee2
           where ee2.event_id = e.id
        ) ec on true
       where e.organization_id = org
         and (v_branch is null or e.branch_id = v_branch)
         and (v_status is null or e.status = v_status)
         and exists (
           select 1 from caller_asgns ca
            where (ca.branch_id is null or ca.branch_id = e.branch_id)
              and (ca.site_id is null or ca.site_id = e.site_id)
              and (ca.team_id is null or ca.team_id = e.team_id)
         )
    ), '[]'::jsonb));

  elsif op = 'get_event' then
    begin
      v_event_id := (payload->>'event_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if v_event_id is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    select * into ev from ams_private.assessment_events where id = v_event_id;
    if not found then
      raise exception 'not_found' using errcode = 'PT404';
    end if;
    if not ams_private.assured(ev.organization_id) or not ams_private.can_view_event(ev.id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    return jsonb_build_object(
      'event_id', ev.id,
      'organization_id', ev.organization_id,
      'branch_id', ev.branch_id,
      'branch_name', (select b.name from ams_private.branches b where b.id = ev.branch_id),
      'site_id', ev.site_id,
      'team_id', ev.team_id,
      'cycle_id', ev.cycle_id,
      'cycle_window_id', ev.cycle_window_id,
      'title', ev.title,
      'event_date', ev.event_date,
      'mode', ev.mode,
      'lead_user_id', ev.lead_user_id,
      'status', ev.status,
      'finalized_at', ev.finalized_at,
      'stations', coalesce((
        select jsonb_agg(jsonb_build_object(
          'event_protocol_id', ep2.id,
          'protocol_version_id', ep2.protocol_version_id,
          'protocol_name_en', coalesce(pv.version_name_en, p.name_en),
          'protocol_name_am', coalesce(pv.version_name_am, p.name_am),
          'station_name', ep2.station_name,
          'assigned_coach_id', ep2.assigned_coach_id,
          'station_revision', ep2.station_revision,
          'station_confirmed', ep2.station_confirmed,
          'confirmed_revision', ep2.confirmed_revision
        ) order by ep2.station_name asc, ep2.id asc)
          from ams_private.event_protocols ep2
          join ams_private.protocol_versions pv on pv.id = ep2.protocol_version_id
          join ams_private.protocols p on p.id = pv.protocol_id
         where ep2.event_id = ev.id
      ), '[]'::jsonb),
      'roster', coalesce((
        select jsonb_agg(jsonb_build_object(
          'enrolment_id', er2.enrolment_id,
          'athlete_id', coalesce(enr.athlete_id, er2.athlete_id),
          'ams_number', a.ams_number,
          'given_name', a.given_name,
          'father_name', a.father_name,
          'attendance', er2.attendance,
          'attendance_revision', er2.attendance_revision
        ) order by a.given_name asc, a.father_name asc)
          from ams_private.event_roster er2
          left join ams_private.enrolments enr on enr.id = er2.enrolment_id
          join ams_private.athletes a on a.id = coalesce(enr.athlete_id, er2.athlete_id)
         where er2.event_id = ev.id
      ), '[]'::jsonb),
      'entries', coalesce((
        select jsonb_agg(jsonb_build_object(
          'entry_id', ee2.id,
          'event_protocol_id', ee2.event_protocol_id,
          'enrolment_id', ee2.enrolment_id,
          'athlete_id', coalesce(enr.athlete_id, ee2.athlete_id),
          'entry_status', ee2.entry_status,
          'defer_reason', ee2.defer_reason,
          'readings', ee2.readings,
          'entry_revision', ee2.entry_revision
        ) order by ee2.updated_at desc, ee2.id desc)
          from ams_private.event_entries ee2
          left join ams_private.enrolments enr on enr.id = ee2.enrolment_id
         where ee2.event_id = ev.id
      ), '[]'::jsonb)
    );

  elsif op = 'get_event_progress' then
    begin
      v_event_id := (payload->>'event_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select * into ev from ams_private.assessment_events where id = v_event_id;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if not ams_private.assured(ev.organization_id) or not ams_private.can_view_event(ev.id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

  elsif op = 'pin_protocol' then
    begin
      v_event_id := (payload->>'event_id')::uuid;
      v_ver_id := (payload->>'protocol_version_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select * into ev from ams_private.assessment_events where id = v_event_id for update;
    if not found or ev.status = 'finalized' then raise exception 'conflict' using errcode = 'PT409'; end if;
    if not ams_private.assured(ev.organization_id)
       or ev.lead_user_id <> caller_id
       or not ams_private.can_act(ev.organization_id, 'entry', ev.branch_id, ev.site_id, ev.team_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    select pv.status, p.scope, p.organization_id
      into v_pv_status, v_proto_scope, v_proto_org
      from ams_private.protocol_versions pv
      join ams_private.protocols p on p.id = pv.protocol_id
     where pv.id = v_ver_id;
    if not found or v_pv_status <> 'published' then
      raise exception 'protocol_not_published' using errcode = 'PT422';
    end if;
    if v_proto_scope <> 'shared' and v_proto_org is distinct from ev.organization_id then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

  elsif op = 'add_roster' then
    begin
      v_event_id := (payload->>'event_id')::uuid;
      v_enr_id := (payload->>'enrolment_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select * into ev from ams_private.assessment_events where id = v_event_id for share;
    if not found or ev.status = 'finalized' then raise exception 'conflict' using errcode = 'PT409'; end if;
    if not ams_private.assured(ev.organization_id)
       or not ams_private.can_act(ev.organization_id, 'entry', ev.branch_id, ev.site_id, ev.team_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if not ams_private.can_view_enrolment(v_enr_id)
       or not exists (
         select 1
           from ams_private.enrolment_branches eb
          where eb.enrolment_id = v_enr_id
            and eb.branch_id = ev.branch_id
            and eb.ends_at is null
       )
       or (ev.team_id is not null and not exists (
         select 1
           from ams_private.enrolment_teams et
          where et.enrolment_id = v_enr_id
            and et.team_id = ev.team_id
       )) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

  elsif op = 'set_attendance' then
    begin
      v_event_id := (payload->>'event_id')::uuid;
      v_enr_id := (payload->>'enrolment_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select * into ev from ams_private.assessment_events where id = v_event_id for share;
    if not found or ev.status = 'finalized' then raise exception 'conflict' using errcode = 'PT409'; end if;
    if not ams_private.assured(ev.organization_id)
       or not ams_private.can_act(ev.organization_id, 'entry', ev.branch_id, ev.site_id, ev.team_id)
       or not ams_private.can_view_enrolment(v_enr_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

  elsif op = 'save_station_entry' then
    begin
      v_ep_id := (payload->>'event_protocol_id')::uuid;
      v_enr_id := (payload->>'enrolment_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_entry_status := btrim(coalesce(payload->>'entry_status', 'completed'));

    -- Event-first lock hierarchy (event FOR SHARE -> station FOR UPDATE) prevents races with finalize_event (FOR UPDATE)
    -- while allowing concurrent saves on separate stations.
    select ev2.* into ev
      from ams_private.assessment_events ev2
     where ev2.id = (select ep2.event_id from ams_private.event_protocols ep2 where ep2.id = v_ep_id)
     for share;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    select * into ep from ams_private.event_protocols where id = v_ep_id for update;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if ev.status = 'finalized' then raise exception 'conflict' using errcode = 'PT409'; end if;

    if not ams_private.assured(ev.organization_id)
       or not ams_private.can_act(ev.organization_id, 'entry', ev.branch_id, ev.site_id, ev.team_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if ev.mode = 'group' and ep.assigned_coach_id is distinct from caller_id and ev.lead_user_id <> caller_id then
      raise exception 'station_not_assigned' using errcode = 'PT403';
    end if;
    select * into er from ams_private.event_roster where event_id = ev.id and enrolment_id = v_enr_id;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if not ams_private.can_view_enrolment(er.enrolment_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    -- Always check live enrolment athlete_id so post-merge identity changes cannot bypass restrictions.
    select e.athlete_id into v_live_ath_id
      from ams_private.enrolments e
     where e.id = er.enrolment_id and e.organization_id = ev.organization_id and e.status = 'active'
     for share;
    if not found then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if er.athlete_id is distinct from v_live_ath_id then
      update ams_private.event_roster set athlete_id = v_live_ath_id where id = er.id;
      update ams_private.event_entries set athlete_id = v_live_ath_id
       where event_id = ev.id and enrolment_id = er.enrolment_id;
    end if;

    if v_entry_status = 'completed'
       and ams_private.is_athlete_restricted(ev.organization_id, v_live_ath_id, ep.protocol_version_id) then
      raise exception 'athlete_restricted' using errcode = 'PT409';
    end if;
  end if;

  return ams_private.assessment_event_command_v0054(payload);
end $$;

-- 3. Harden public.event_finalization_command(jsonb):
--    - Event-first lock hierarchy on confirm_station and finalize_event
--    - Atomic single-snapshot classification of official vs provisional entries using live enrolment athlete_id
--    - Active-enrolment + org checks on request_correction and approve_correction (no finalize fallback)
create or replace function public.event_finalization_command(payload jsonb) returns jsonb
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
    -- Event-first lock hierarchy (event FOR SHARE -> station FOR UPDATE).
    select ev2.* into ev
      from ams_private.assessment_events ev2
     where ev2.id = (select ep2.event_id from ams_private.event_protocols ep2 where ep2.id = v_ep_id)
     for share;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    select * into ep from ams_private.event_protocols where id = v_ep_id for update;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if ev.status = 'finalized' then raise exception 'conflict' using errcode = 'PT409'; end if;
    if not ams_private.assured(ev.organization_id) then
      raise exception 'mfa_required' using errcode = 'PT403';
    end if;
    if (ep.assigned_coach_id is distinct from caller_id and ev.lead_user_id <> caller_id)
       or not ams_private.can_act(ev.organization_id, 'entry', ev.branch_id, ev.site_id, ev.team_id) then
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
    if payload ? 'override_unconfirmed'
       and jsonb_typeof(payload->'override_unconfirmed') not in ('boolean', 'null') then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    begin
      v_event_id := (payload->>'event_id')::uuid;
      req_id := (payload->>'request_id')::uuid;
      v_override := coalesce((payload->>'override_unconfirmed')::boolean, false);
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_reason := nullif(btrim(coalesce(payload->>'override_reason', '')), '');
    if v_event_id is null or req_id is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    -- Lock event exclusively, then all event stations in deterministic ID order.
    select * into ev from ams_private.assessment_events where id = v_event_id for update;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if not ams_private.assured(ev.organization_id) then
      raise exception 'mfa_required' using errcode = 'PT403';
    end if;
    if ev.lead_user_id <> caller_id
       or not ams_private.can_act(ev.organization_id, 'finalize', ev.branch_id, ev.site_id, ev.team_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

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

    perform 1 from ams_private.event_protocols p where p.event_id = ev.id order by p.id for update;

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
      if cardinality(v_outstanding) > 0 then
        if not v_override then
          raise exception 'stations_unconfirmed' using errcode = 'PT409';
        end if;
        if v_reason is null then
          raise exception 'override_reason_required' using errcode = 'PT422';
        end if;
      end if;
    end if;

    -- Lock participating enrolments and athletes in deterministic ID order so verification/merge
    -- cannot race mid-classification, and reconcile any stale cached athlete_id on event rows.
    perform 1
      from ams_private.enrolments e
     where e.id in (select distinct ee.enrolment_id from ams_private.event_entries ee where ee.event_id = ev.id)
     order by e.id
     for share;

    perform 1
      from ams_private.athletes a
     where a.id in (
       select distinct e.athlete_id
         from ams_private.event_entries ee
         join ams_private.enrolments e on e.id = ee.enrolment_id
        where ee.event_id = ev.id
     )
     order by a.id
     for share;

    -- Single atomic set-based snapshot: classify each eligible completed entry ONCE using live e.athlete_id,
    -- set-based consent, and set-based active restrictions; route verified to performance_results and
    -- provisional/unverified to provisional_attempts (P16, P31, P81).
    with latest_consent as (
      select distinct on (c.athlete_id)
             c.athlete_id,
             (c.status = 'granted' and (c.expires_at is null or c.expires_at > statement_timestamp())) as active
        from ams_private.consent_records c
       where c.organization_id = ev.organization_id
         and c.purpose = 'assessment'
       order by c.athlete_id, c.id desc
    ),
    cycle_reqs as (
      select cr.protocol_version_id
        from ams_private.assessment_cycle_requirements cr
       where ev.cycle_id is not null and cr.cycle_id = ev.cycle_id
    ),
    snap as (
      select
        e.athlete_id as live_athlete_id,
        ee.enrolment_id,
        coalesce(pr_proto.source_key, pr_proto.id::text) as protocol_code,
        pv.version_number::text as protocol_version,
        pv.id as protocol_version_id,
        pv.designated_metric as metric_code,
        (ee.readings->>pv.designated_metric)::numeric as measured_value,
        coalesce((select m->>'unit' from jsonb_array_elements(pv.metrics_schema) m where m->>'code' = pv.designated_metric limit 1), 'unit') as unit,
        pv.measurement_method as method,
        (
          pv.reporting_designated
          or (
            ev.cycle_id is not null
            and pr_proto.scope = 'shared'
            and pv.status = 'published'
            and pv.id in (select protocol_version_id from cycle_reqs)
          )
        ) as report_eligible,
        (not e.is_provisional and a.identity_status = 'verified') as is_official,
        coalesce(ee.updated_by, caller_id) as recorded_by
      from ams_private.event_entries ee
      join ams_private.event_protocols ep2 on ep2.id = ee.event_protocol_id
      join ams_private.protocol_versions pv on pv.id = ep2.protocol_version_id
      join ams_private.protocols pr_proto on pr_proto.id = pv.protocol_id
      join ams_private.enrolments e
        on e.id = ee.enrolment_id and e.organization_id = ev.organization_id and e.status = 'active'
      join ams_private.athletes a on a.id = e.athlete_id
      join latest_consent lc on lc.athlete_id = e.athlete_id and lc.active
      where ee.event_id = ev.id
        and ee.entry_status = 'completed'
        and (ee.readings ? pv.designated_metric)
        and not exists (
          select 1
            from ams_private.participation_restrictions r
           where r.organization_id = ev.organization_id
             and r.athlete_id = e.athlete_id
             and r.active
             and (
               r.scope_kind = 'all_assessments'
               or (r.scope_kind = 'category' and lower(r.target_code) = lower(pr_proto.category))
               or (r.scope_kind = 'protocol' and lower(r.target_code) = lower(coalesce(pr_proto.source_key, pr_proto.id::text)))
             )
             and not (
               lower(coalesce(pr_proto.source_key, pr_proto.id::text)) = any(
                 select lower(c) from unnest(r.conditional_protocols) as c
               )
             )
        )
    ),
    ins_official as (
      insert into ams_private.performance_results (
        organization_id, athlete_id, enrolment_id, assessment_date,
        protocol_code, protocol_version, protocol_version_id, cycle_id,
        metric_code, measured_value, unit, method,
        source_kind, verified, verified_at, report_eligible
      )
      select
        ev.organization_id, s.live_athlete_id, s.enrolment_id, ev.event_date,
        s.protocol_code, s.protocol_version, s.protocol_version_id, ev.cycle_id,
        s.metric_code, s.measured_value, s.unit, s.method,
        'event', true, ts, s.report_eligible
      from snap s
      where s.is_official
      returning id
    ),
    ins_provisional as (
      insert into ams_private.provisional_attempts (
        organization_id, enrolment_id, athlete_id, metric_code, measured_value, status, recorded_by, recorded_at
      )
      select
        ev.organization_id, s.enrolment_id, s.live_athlete_id,
        s.metric_code, s.measured_value, 'pending', s.recorded_by, ts
      from snap s
      where not s.is_official
      returning id
    )
    select count(*)::int into v_count from ins_official;

    update ams_private.assessment_events
       set status = 'finalized', finalized_by = caller_id, finalized_at = ts
     where id = ev.id;

    insert into ams_private.event_finalization_receipts (
      event_id, request_id, finalized_by, finalized_at,
      override_used, override_reason, outstanding_station_ids, official_results_count
    ) values (
      ev.id, req_id, caller_id, ts,
      (cardinality(v_outstanding) > 0),
      case when cardinality(v_outstanding) > 0 then v_reason else null end,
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
    select * into pr from ams_private.performance_results where id = v_res_id and verified and not is_reversed;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if not ams_private.assured(pr.organization_id) or not ams_private.can_view_enrolment(pr.enrolment_id) then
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
    if not ams_private.assured(corr.organization_id) or not ams_private.scope_permitted(corr.organization_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if not ams_private.independent_approver(corr.requested_by, caller_id) then
      raise exception 'self_approval_forbidden' using errcode = 'PT403';
    end if;
    -- Target enrolment must remain active in corr.organization_id; approver must be Org Admin or hold approve_corrections on primary branch.
    if not exists (
      select 1 from ams_private.enrolments e
       where e.id = pr.enrolment_id
         and e.organization_id = corr.organization_id
         and e.status = 'active'
    ) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if not (
      ams_private.is_org_admin(corr.organization_id)
      or exists (
        select 1 from ams_private.enrolment_branches eb
         where eb.enrolment_id = pr.enrolment_id
           and eb.is_primary
           and eb.ends_at is null
           and ams_private.can_act(corr.organization_id, 'approve_corrections', eb.branch_id)
      )
    ) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if corr.status = 'approved' then
      return jsonb_build_object(
        'correction_id', corr.id, 'status', 'approved', 'successor_result_id', corr.successor_result_id
      );
    end if;
    if corr.status <> 'pending_approval' then
      raise exception 'conflict' using errcode = 'PT409';
    end if;

    if pr.is_reversed then
      raise exception 'stale_revision' using errcode = 'PT409';
    end if;

    update ams_private.performance_results set is_reversed = true where id = pr.id;
    insert into ams_private.performance_results (
      organization_id, athlete_id, enrolment_id, assessment_date,
      protocol_code, protocol_version, protocol_version_id, cycle_id,
      metric_code, measured_value, unit, method, equipment,
      source_kind, verified, verified_at, report_eligible
    ) values (
      pr.organization_id, pr.athlete_id, pr.enrolment_id, pr.assessment_date,
      pr.protocol_code, pr.protocol_version, pr.protocol_version_id, pr.cycle_id,
      pr.metric_code, corr.new_value, pr.unit, pr.method, pr.equipment,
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

revoke all on function
  public.assessment_event_command(jsonb),
  public.event_finalization_command(jsonb)
  from public, anon, service_role;

grant execute on function
  public.assessment_event_command(jsonb),
  public.event_finalization_command(jsonb)
  to authenticated;
