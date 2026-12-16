-- Stage 6.3: Stable capture IDs separated from display ordinals, linked split
-- preservation, equal-value distinct runs, and transactional offline collision
-- resolution (same run vs separate runs) (P82).

create table ams_private.event_attempt_captures (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references ams_private.assessment_events(id),
  event_protocol_id uuid not null references ams_private.event_protocols(id),
  enrolment_id uuid not null references ams_private.enrolments(id),
  capture_id uuid not null,
  suggested_ordinal integer not null check (suggested_ordinal >= 1),
  display_ordinal integer check (display_ordinal is null or display_ordinal >= 1),
  status text not null default 'official' check (status in ('official','collision_pending','superseded')),
  validity text not null default 'valid' check (validity in ('valid','invalid','incomplete','deferred')),
  invalid_reason text,
  readings jsonb not null default '{}'::jsonb,
  recorded_by uuid not null references auth.users(id),
  recorded_at timestamptz not null default clock_timestamp(),
  unique (event_protocol_id, enrolment_id, capture_id),
  check (validity = 'valid' or btrim(coalesce(invalid_reason, '')) <> '')
);

-- At most one official attempt per display_ordinal for a given athlete & protocol station.
create unique index one_official_ordinal_per_station_athlete
  on ams_private.event_attempt_captures (event_protocol_id, enrolment_id, display_ordinal)
  where status = 'official' and display_ordinal is not null;

create table ams_private.attempt_collision_audit (
  id bigint generated always as identity primary key,
  event_protocol_id uuid not null references ams_private.event_protocols(id),
  enrolment_id uuid not null references ams_private.enrolments(id),
  resolution text not null check (resolution in ('same_run','separate_runs')),
  capture_ids uuid[] not null,
  agreed_capture_id uuid,
  resolved_by uuid not null references auth.users(id),
  resolved_at timestamptz not null default clock_timestamp()
);

alter table ams_private.event_attempt_captures enable row level security;
alter table ams_private.attempt_collision_audit enable row level security;
revoke all on ams_private.event_attempt_captures, ams_private.attempt_collision_audit
  from public, anon, authenticated, service_role;

create function public.attempt_capture_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  v_ep_id uuid;
  v_enr_id uuid;
  v_cap_id uuid;
  v_sugg_ord integer;
  v_validity text;
  v_reason text;
  v_res text;
  v_winner uuid;
  v_loser uuid;
  v_limit integer;
  v_next_ord integer;
  ep ams_private.event_protocols;
  ev ams_private.assessment_events;
  cap ams_private.event_attempt_captures;
  c1 ams_private.event_attempt_captures;
  c2 ams_private.event_attempt_captures;
  ts timestamptz := clock_timestamp();
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'record_capture' then
    begin
      v_ep_id := (payload->>'event_protocol_id')::uuid;
      v_enr_id := (payload->>'enrolment_id')::uuid;
      v_cap_id := (payload->>'capture_id')::uuid;
      v_sugg_ord := coalesce((payload->>'suggested_ordinal')::integer, 1);
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_validity := coalesce(nullif(btrim(coalesce(payload->>'validity', '')), ''), 'valid');
    v_reason := nullif(btrim(coalesce(payload->>'invalid_reason', '')), '');
    if v_ep_id is null or v_enr_id is null or v_cap_id is null or v_sugg_ord < 1
       or v_validity not in ('valid','invalid','incomplete','deferred')
       or (v_validity <> 'valid' and v_reason is null) then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    select * into ep from ams_private.event_protocols where id = v_ep_id for update;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    select * into ev from ams_private.assessment_events where id = ep.event_id;
    if ev.status = 'finalized' then raise exception 'conflict' using errcode = 'PT409'; end if;
    if not ams_private.assured(ev.organization_id)
       or not ams_private.can_act(ev.organization_id, 'entry', ev.branch_id, ev.site_id, ev.team_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    -- Idempotent retry by stable capture_id: NEVER duplicate on retry (P82).
    select * into cap from ams_private.event_attempt_captures
      where event_protocol_id = v_ep_id and enrolment_id = v_enr_id and capture_id = v_cap_id;
    if found then
      return jsonb_build_object(
        'id', cap.id, 'capture_id', cap.capture_id, 'status', cap.status,
        'display_ordinal', cap.display_ordinal, 'readings', cap.readings, 'replayed', true
      );
    end if;

    -- Check if another distinct capture_id already holds this display_ordinal (offline collision, P82).
    -- Never infer a duplicate from measured value or timestamp alone!
    if exists (
      select 1 from ams_private.event_attempt_captures c
        where c.event_protocol_id = v_ep_id and c.enrolment_id = v_enr_id
          and c.status = 'official' and c.display_ordinal = v_sugg_ord
    ) then
      insert into ams_private.event_attempt_captures (
        event_id, event_protocol_id, enrolment_id, capture_id,
        suggested_ordinal, display_ordinal, status, validity, invalid_reason, readings, recorded_by, recorded_at
      ) values (
        ev.id, v_ep_id, v_enr_id, v_cap_id,
        v_sugg_ord, null, 'collision_pending', v_validity, v_reason,
        coalesce(payload->'readings', '{}'::jsonb), caller_id, ts
      ) returning * into cap;
    else
      -- Enforce protocol attempt_limit on official attempts.
      select attempt_limit into v_limit from ams_private.protocol_versions where id = ep.protocol_version_id;
      if (select count(*) from ams_private.event_attempt_captures c
            where c.event_protocol_id = v_ep_id and c.enrolment_id = v_enr_id and c.status = 'official') >= v_limit then
        raise exception 'attempt_limit_reached' using errcode = 'PT422';
      end if;

      insert into ams_private.event_attempt_captures (
        event_id, event_protocol_id, enrolment_id, capture_id,
        suggested_ordinal, display_ordinal, status, validity, invalid_reason, readings, recorded_by, recorded_at
      ) values (
        ev.id, v_ep_id, v_enr_id, v_cap_id,
        v_sugg_ord, v_sugg_ord, 'official', v_validity, v_reason,
        coalesce(payload->'readings', '{}'::jsonb), caller_id, ts
      ) returning * into cap;
    end if;

    return jsonb_build_object(
      'id', cap.id, 'capture_id', cap.capture_id, 'status', cap.status,
      'display_ordinal', cap.display_ordinal, 'readings', cap.readings, 'replayed', false
    );

  elsif op = 'resolve_collision' then
    begin
      v_ep_id := (payload->>'event_protocol_id')::uuid;
      v_enr_id := (payload->>'enrolment_id')::uuid;
      v_winner := (payload->>'winner_capture_id')::uuid;
      v_loser := (payload->>'other_capture_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_res := btrim(coalesce(payload->>'resolution', ''));
    if v_ep_id is null or v_enr_id is null or v_winner is null or v_loser is null
       or v_winner = v_loser or v_res not in ('same_run','separate_runs') then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    select * into ep from ams_private.event_protocols where id = v_ep_id for update;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    select * into ev from ams_private.assessment_events where id = ep.event_id;
    if ev.status = 'finalized' then raise exception 'conflict' using errcode = 'PT409'; end if;
    if not ams_private.assured(ev.organization_id)
       or not ams_private.can_act(ev.organization_id, 'entry', ev.branch_id, ev.site_id, ev.team_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    select * into c1 from ams_private.event_attempt_captures
      where event_protocol_id = v_ep_id and enrolment_id = v_enr_id and capture_id = v_winner for update;
    select * into c2 from ams_private.event_attempt_captures
      where event_protocol_id = v_ep_id and enrolment_id = v_enr_id and capture_id = v_loser for update;
    if c1.id is null or c2.id is null then
      raise exception 'not_found' using errcode = 'PT404';
    end if;

    if v_res = 'same_run' then
      -- Retain one agreed official capture (with all its linked splits); supersede the other (P82).
      update ams_private.event_attempt_captures
        set status = 'superseded', display_ordinal = null
        where id = c2.id;
      update ams_private.event_attempt_captures
        set status = 'official', display_ordinal = coalesce(display_ordinal, c1.suggested_ordinal)
        where id = c1.id
        returning * into c1;

      insert into ams_private.attempt_collision_audit (
        event_protocol_id, enrolment_id, resolution, capture_ids, agreed_capture_id, resolved_by, resolved_at
      ) values (v_ep_id, v_enr_id, 'same_run', array[v_winner, v_loser], v_winner, caller_id, ts);

      return jsonb_build_object('resolution', 'same_run', 'official_capture_id', c1.capture_id, 'display_ordinal', c1.display_ordinal);
    else
      -- Separate runs: assign distinct display_ordinals transactionally within protocol attempt_limit (P82).
      select attempt_limit into v_limit from ams_private.protocol_versions where id = ep.protocol_version_id;
      if (select count(*) from ams_private.event_attempt_captures c
            where c.event_protocol_id = v_ep_id and c.enrolment_id = v_enr_id and c.status = 'official') >= v_limit then
        raise exception 'attempt_limit_reached' using errcode = 'PT422';
      end if;
      select coalesce(max(display_ordinal), 0) + 1 into v_next_ord
        from ams_private.event_attempt_captures
        where event_protocol_id = v_ep_id and enrolment_id = v_enr_id and status = 'official';

      update ams_private.event_attempt_captures
        set status = 'official', display_ordinal = v_next_ord
        where id = c2.id
        returning * into c2;

      insert into ams_private.attempt_collision_audit (
        event_protocol_id, enrolment_id, resolution, capture_ids, agreed_capture_id, resolved_by, resolved_at
      ) values (v_ep_id, v_enr_id, 'separate_runs', array[v_winner, v_loser], null, caller_id, ts);

      return jsonb_build_object(
        'resolution', 'separate_runs',
        'first_ordinal', c1.display_ordinal,
        'second_ordinal', c2.display_ordinal
      );
    end if;
  end if;

  raise exception 'validation_failed' using errcode = 'PT422';
end $$;

revoke all on function public.attempt_capture_command(jsonb) from public, anon;
grant execute on function public.attempt_capture_command(jsonb) to authenticated;
