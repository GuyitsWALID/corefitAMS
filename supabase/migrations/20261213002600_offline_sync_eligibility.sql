-- Stage 6.2: Offline event preparation bundle, participation restrictions & relay
-- concerns, replay-protected sync receipts, and server-side revalidation of
-- assignment, consent, restrictions, and late uploads (P28, P78, P81).

create table ams_private.participation_restrictions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ams_private.organizations(id),
  athlete_id uuid not null references ams_private.athletes(id),
  scope_kind text not null check (scope_kind in ('all_assessments','category','protocol')),
  target_code text,
  active boolean not null default true,
  reason text not null check (btrim(reason) <> ''),
  recorded_by uuid not null references auth.users(id),
  recorded_at timestamptz not null default clock_timestamp(),
  lifted_by uuid references auth.users(id),
  lifted_at timestamptz
);

create table ams_private.event_eligibility_concerns (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references ams_private.assessment_events(id),
  organization_id uuid not null references ams_private.organizations(id),
  athlete_id uuid not null references ams_private.athletes(id),
  concern text not null check (btrim(concern) <> ''),
  relayed_by_lead boolean not null default false,
  recorded_by uuid not null references auth.users(id),
  recorded_at timestamptz not null default clock_timestamp()
);

create table ams_private.sync_receipts (
  user_id uuid not null references auth.users(id),
  event_id uuid not null references ams_private.assessment_events(id),
  request_id uuid not null,
  fingerprint bytea not null,
  outcome text not null check (outcome in ('applied','routed_late_review')),
  target_id uuid,
  resulting_revision integer,
  synced_at timestamptz not null default clock_timestamp(),
  primary key (user_id, event_id, request_id)
);

-- Late offline uploads arriving after event finalization stay pending review and never overwrite official results (P28, P29).
create table ams_private.late_sync_reviews (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references ams_private.assessment_events(id),
  event_protocol_id uuid not null references ams_private.event_protocols(id),
  enrolment_id uuid not null references ams_private.enrolments(id),
  request_id uuid not null,
  submitted_by uuid not null references auth.users(id),
  payload jsonb not null,
  status text not null default 'pending_review' check (status in ('pending_review','accepted','rejected')),
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  review_reason text,
  submitted_at timestamptz not null default clock_timestamp(),
  unique (event_id, request_id)
);

alter table ams_private.participation_restrictions enable row level security;
alter table ams_private.event_eligibility_concerns enable row level security;
alter table ams_private.sync_receipts enable row level security;
alter table ams_private.late_sync_reviews enable row level security;
revoke all on ams_private.participation_restrictions, ams_private.event_eligibility_concerns,
  ams_private.sync_receipts, ams_private.late_sync_reviews
  from public, anon, authenticated, service_role;

create function ams_private.is_athlete_restricted(org uuid, p_athlete uuid, p_ver_id uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists (
    select 1
      from ams_private.participation_restrictions r
      join ams_private.protocol_versions pv on pv.id = p_ver_id
      join ams_private.protocols p on p.id = pv.protocol_id
      where r.organization_id = org
        and r.athlete_id = p_athlete
        and r.active
        and (
          r.scope_kind = 'all_assessments'
          or (r.scope_kind = 'category' and lower(r.target_code) = lower(p.category))
          or (r.scope_kind = 'protocol' and lower(r.target_code) = lower(coalesce(p.source_key, p.id::text)))
        )
  )
$$;

create function public.offline_sync_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  v_event_id uuid;
  v_ep_id uuid;
  v_enr_id uuid;
  v_ath_id uuid;
  req_id uuid;
  v_exp_rev integer;
  v_status text;
  v_reason text;
  body_hash bytea := sha256(convert_to(coalesce(payload::text, ''), 'UTF8'));
  ev ams_private.assessment_events;
  ep ams_private.event_protocols;
  er ams_private.event_roster;
  ee ams_private.event_entries;
  prior ams_private.sync_receipts;
  v_late_id uuid;
  v_concern_id uuid;
  ts timestamptz := clock_timestamp();
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'prepare_offline_bundle' then
    begin
      v_event_id := (payload->>'event_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select * into ev from ams_private.assessment_events where id = v_event_id;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if not ams_private.assured(ev.organization_id)
       or not ams_private.can_act(ev.organization_id, 'entry', ev.branch_id, ev.site_id, ev.team_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    -- Scoped roster + restrictions + instructions only; excludes identity docs and unrelated histories (P28, P81).
    return jsonb_build_object(
      'event_id', ev.id,
      'organization_id', ev.organization_id,
      'refreshed_at', ts,
      'roster', coalesce((
        select jsonb_agg(jsonb_build_object(
          'enrolment_id', r.enrolment_id,
          'athlete_id', r.athlete_id,
          'ams_number', a.ams_number,
          'given_name', a.given_name,
          'father_name', a.father_name,
          'attendance', r.attendance,
          'attendance_revision', r.attendance_revision,
          'assessment_consent_active', ams_private.has_active_consent(ev.organization_id, r.athlete_id, 'assessment'),
          'active_restrictions', coalesce((
            select jsonb_agg(jsonb_build_object('scope_kind', pr.scope_kind, 'target_code', pr.target_code, 'reason', pr.reason))
              from ams_private.participation_restrictions pr
              where pr.organization_id = ev.organization_id and pr.athlete_id = r.athlete_id and pr.active
          ), '[]'::jsonb)
        ) order by a.given_name, a.id)
        from ams_private.event_roster r
        join ams_private.athletes a on a.id = r.athlete_id
        where r.event_id = ev.id
      ), '[]'::jsonb),
      'stations', coalesce((
        select jsonb_agg(jsonb_build_object(
          'event_protocol_id', ep2.id,
          'station_name', ep2.station_name,
          'protocol_version_id', ep2.protocol_version_id,
          'instructions_en', pv.instructions_en,
          'instructions_am', pv.instructions_am
        ) order by ep2.station_name)
        from ams_private.event_protocols ep2
        join ams_private.protocol_versions pv on pv.id = ep2.protocol_version_id
        where ep2.event_id = ev.id
      ), '[]'::jsonb)
    );

  elsif op = 'record_concern' then
    begin
      v_event_id := (payload->>'event_id')::uuid;
      v_ath_id := (payload->>'athlete_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_reason := nullif(btrim(coalesce(payload->>'concern', '')), '');
    if v_event_id is null or v_ath_id is null or v_reason is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    select * into ev from ams_private.assessment_events where id = v_event_id;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if not ams_private.assured(ev.organization_id)
       or not ams_private.can_act(ev.organization_id, 'entry', ev.branch_id, ev.site_id, ev.team_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    insert into ams_private.event_eligibility_concerns (
      event_id, organization_id, athlete_id, concern, relayed_by_lead, recorded_by, recorded_at
    ) values (
      ev.id, ev.organization_id, v_ath_id, v_reason, (ev.lead_user_id = caller_id), caller_id, ts
    ) returning id into v_concern_id;
    return jsonb_build_object('concern_id', v_concern_id, 'relayed_by_lead', (ev.lead_user_id = caller_id));

  elsif op = 'sync_entry' then
    begin
      v_event_id := (payload->>'event_id')::uuid;
      v_ep_id := (payload->>'event_protocol_id')::uuid;
      v_enr_id := (payload->>'enrolment_id')::uuid;
      req_id := (payload->>'request_id')::uuid;
      v_exp_rev := nullif(btrim(coalesce(payload->>'expected_revision', '')), '')::integer;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_status := btrim(coalesce(payload->>'entry_status', 'completed'));
    v_reason := nullif(btrim(coalesce(payload->>'defer_reason', '')), '');
    if v_event_id is null or v_ep_id is null or v_enr_id is null or req_id is null
       or v_status not in ('completed','deferred','invalid')
       or (v_status in ('deferred','invalid') and v_reason is null) then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    select * into ev from ams_private.assessment_events where id = v_event_id for update;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;

    -- 1. Recheck live session & current staff assignment on EVERY sync (P28).
    if not ams_private.assured(ev.organization_id)
       or not ams_private.can_act(ev.organization_id, 'entry', ev.branch_id, ev.site_id, ev.team_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    select * into ep from ams_private.event_protocols where id = v_ep_id and event_id = ev.id for update;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if ev.mode = 'group' and ep.assigned_coach_id is distinct from caller_id and ev.lead_user_id <> caller_id then
      raise exception 'station_not_assigned' using errcode = 'PT403';
    end if;

    -- 2. Check replay receipt for lost-response retries (P28, P78).
    select * into prior from ams_private.sync_receipts
      where user_id = caller_id and event_id = ev.id and request_id = req_id;
    if found then
      if prior.fingerprint <> body_hash then
        raise exception 'conflict' using errcode = 'PT409';
      end if;
      return jsonb_build_object(
        'request_id', req_id, 'outcome', prior.outcome,
        'target_id', prior.target_id, 'revision', prior.resulting_revision, 'replayed', true
      );
    end if;

    select * into er from ams_private.event_roster where event_id = ev.id and enrolment_id = v_enr_id;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;

    -- 3. Recheck current active assessment consent (blocks entries when withdrawn while offline, P28, P43).
    if v_status = 'completed' and not ams_private.has_active_consent(ev.organization_id, er.athlete_id, 'assessment') then
      raise exception 'consent_withdrawn' using errcode = 'PT403';
    end if;

    -- 4. Recheck current active participation restrictions (blocks completed attempts, allows deferred, P81).
    if v_status = 'completed' and ams_private.is_athlete_restricted(ev.organization_id, er.athlete_id, ep.protocol_version_id) then
      raise exception 'athlete_restricted' using errcode = 'PT409';
    end if;

    -- 5. If event already finalized while offline, route to late_sync_reviews once without changing official results (P28, P29).
    if ev.status = 'finalized' then
      insert into ams_private.late_sync_reviews (
        event_id, event_protocol_id, enrolment_id, request_id, submitted_by, payload, submitted_at
      ) values (
        ev.id, ep.id, er.enrolment_id, req_id, caller_id, payload, ts
      ) on conflict (event_id, request_id) do nothing
      returning id into v_late_id;
      if v_late_id is null then
        select id into v_late_id from ams_private.late_sync_reviews
          where event_id = ev.id and request_id = req_id;
      end if;
      insert into ams_private.sync_receipts
        values (caller_id, ev.id, req_id, body_hash, 'routed_late_review', v_late_id, null, ts);
      return jsonb_build_object(
        'request_id', req_id, 'outcome', 'routed_late_review',
        'target_id', v_late_id, 'replayed', false
      );
    end if;

    -- 6. Apply entry with optimistic concurrency check.
    select * into ee from ams_private.event_entries
      where event_protocol_id = ep.id and enrolment_id = er.enrolment_id for update;
    if found then
      if v_exp_rev is not null and ee.entry_revision <> v_exp_rev then
        raise exception 'stale_revision' using errcode = 'PT409';
      end if;
      update ams_private.event_entries
        set entry_status = v_status, defer_reason = v_reason,
            readings = coalesce(payload->'readings', readings),
            entry_revision = entry_revision + 1, updated_by = caller_id, updated_at = ts
        where id = ee.id
        returning * into ee;
    else
      if v_exp_rev is not null and v_exp_rev <> 0 then
        raise exception 'stale_revision' using errcode = 'PT409';
      end if;
      insert into ams_private.event_entries (
        event_id, event_protocol_id, enrolment_id, athlete_id,
        entry_status, defer_reason, readings, entry_revision, updated_by, updated_at
      ) values (
        ev.id, ep.id, er.enrolment_id, er.athlete_id,
        v_status, v_reason, coalesce(payload->'readings', '{}'::jsonb), 1, caller_id, ts
      ) returning * into ee;
    end if;

    update ams_private.event_protocols
      set station_revision = station_revision + 1, station_confirmed = false
      where id = ep.id;

    insert into ams_private.sync_receipts
      values (caller_id, ev.id, req_id, body_hash, 'applied', ee.id, ee.entry_revision, ts);

    return jsonb_build_object(
      'request_id', req_id, 'outcome', 'applied',
      'target_id', ee.id, 'revision', ee.entry_revision, 'replayed', false
    );
  end if;

  raise exception 'validation_failed' using errcode = 'PT422';
end $$;

revoke all on function ams_private.is_athlete_restricted(uuid, uuid, uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.offline_sync_command(jsonb) from public, anon;
grant execute on function public.offline_sync_command(jsonb) to authenticated;
