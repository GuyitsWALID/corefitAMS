-- Stage 6.1: Flexible solo/group assessment events, pinned published protocol versions,
-- shared attendance, station assignments, and per-record optimistic concurrency (P08, P27).

create table ams_private.assessment_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ams_private.organizations(id),
  branch_id uuid not null,
  site_id uuid,
  team_id uuid,
  title text not null check (btrim(title) <> ''),
  event_date date not null default (clock_timestamp() at time zone 'UTC')::date,
  mode text not null default 'solo' check (mode in ('solo','group')),
  lead_user_id uuid not null references auth.users(id),
  status text not null default 'open' check (status in ('draft','open','finalized')),
  finalized_by uuid references auth.users(id),
  finalized_at timestamptz,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default clock_timestamp(),
  foreign key (organization_id, branch_id) references ams_private.branches (organization_id, id),
  foreign key (organization_id, branch_id, site_id) references ams_private.sites (organization_id, branch_id, id),
  foreign key (organization_id, team_id) references ams_private.teams (organization_id, id)
);

create table ams_private.event_protocols (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references ams_private.assessment_events(id),
  protocol_version_id uuid not null references ams_private.protocol_versions(id),
  station_name text not null default 'Main',
  assigned_coach_id uuid references auth.users(id),
  station_revision integer not null default 1,
  station_confirmed boolean not null default false,
  confirmed_revision integer,
  confirmed_by uuid references auth.users(id),
  confirmed_at timestamptz,
  unique (event_id, protocol_version_id, station_name)
);

create table ams_private.event_roster (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references ams_private.assessment_events(id),
  organization_id uuid not null references ams_private.organizations(id),
  enrolment_id uuid not null references ams_private.enrolments(id),
  athlete_id uuid not null references ams_private.athletes(id),
  attendance text not null default 'unmarked' check (attendance in ('unmarked','present','absent')),
  attendance_revision integer not null default 1,
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default clock_timestamp(),
  unique (event_id, enrolment_id)
);

create table ams_private.event_entries (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references ams_private.assessment_events(id),
  event_protocol_id uuid not null references ams_private.event_protocols(id),
  enrolment_id uuid not null references ams_private.enrolments(id),
  athlete_id uuid not null references ams_private.athletes(id),
  entry_status text not null default 'pending' check (entry_status in ('pending','completed','deferred','invalid')),
  defer_reason text,
  readings jsonb not null default '{}'::jsonb,
  entry_revision integer not null default 1,
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default clock_timestamp(),
  unique (event_protocol_id, enrolment_id),
  check (entry_status not in ('deferred','invalid') or btrim(coalesce(defer_reason, '')) <> '')
);

alter table ams_private.assessment_events enable row level security;
alter table ams_private.event_protocols enable row level security;
alter table ams_private.event_roster enable row level security;
alter table ams_private.event_entries enable row level security;
revoke all on ams_private.assessment_events, ams_private.event_protocols,
  ams_private.event_roster, ams_private.event_entries
  from public, anon, authenticated, service_role;

create function public.assessment_event_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  org uuid;
  v_branch uuid;
  v_site uuid;
  v_team uuid;
  v_event_id uuid;
  v_ep_id uuid;
  v_ver_id uuid;
  v_coach_id uuid;
  v_enr_id uuid;
  v_ath_id uuid;
  v_mode text;
  v_att text;
  v_exp_rev integer;
  v_status text;
  v_reason text;
  ev ams_private.assessment_events;
  ep ams_private.event_protocols;
  er ams_private.event_roster;
  ee ams_private.event_entries;
  ts timestamptz := clock_timestamp();
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'create_event' then
    begin
      org := (payload->>'organization_id')::uuid;
      v_branch := nullif(btrim(coalesce(payload->>'branch_id', '')), '')::uuid;
      v_site := nullif(btrim(coalesce(payload->>'site_id', '')), '')::uuid;
      v_team := nullif(btrim(coalesce(payload->>'team_id', '')), '')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_mode := coalesce(nullif(btrim(coalesce(payload->>'mode', '')), ''), 'solo');
    if org is null or v_mode not in ('solo','group') or btrim(coalesce(payload->>'title', '')) = '' then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if v_branch is null then
      select default_branch_id into v_branch from ams_private.organizations where id = org;
    end if;
    if v_branch is null or not ams_private.assured(org)
       or not ams_private.can_act(org, 'entry', v_branch, v_site, v_team) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    insert into ams_private.assessment_events (
      organization_id, branch_id, site_id, team_id, title, event_date, mode, lead_user_id, status, created_by
    ) values (
      org, v_branch, v_site, v_team, btrim(payload->>'title'),
      coalesce((payload->>'event_date')::date, (ts at time zone 'UTC')::date),
      v_mode, caller_id, 'open', caller_id
    ) returning id into v_event_id;

    return jsonb_build_object('event_id', v_event_id, 'mode', v_mode, 'lead_user_id', caller_id, 'status', 'open');

  elsif op = 'pin_protocol' then
    begin
      v_event_id := (payload->>'event_id')::uuid;
      v_ver_id := (payload->>'protocol_version_id')::uuid;
      v_coach_id := nullif(btrim(coalesce(payload->>'assigned_coach_id', '')), '')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select * into ev from ams_private.assessment_events where id = v_event_id for update;
    if not found or ev.status = 'finalized' then raise exception 'conflict' using errcode = 'PT409'; end if;
    if not ams_private.assured(ev.organization_id) or ev.lead_user_id <> caller_id then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    -- Only published protocol versions can be pinned to an event (P02, P27).
    if not exists (select 1 from ams_private.protocol_versions pv where pv.id = v_ver_id and pv.status = 'published') then
      raise exception 'protocol_not_published' using errcode = 'PT422';
    end if;
    insert into ams_private.event_protocols (event_id, protocol_version_id, station_name, assigned_coach_id)
      values (
        v_event_id, v_ver_id,
        coalesce(nullif(btrim(coalesce(payload->>'station_name', '')), ''), 'Main'),
        coalesce(v_coach_id, case when ev.mode = 'solo' then ev.lead_user_id else null end)
      ) returning id into v_ep_id;
    return jsonb_build_object('event_protocol_id', v_ep_id, 'event_id', v_event_id, 'protocol_version_id', v_ver_id);

  elsif op = 'add_roster' then
    begin
      v_event_id := (payload->>'event_id')::uuid;
      v_enr_id := (payload->>'enrolment_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select * into ev from ams_private.assessment_events where id = v_event_id;
    if not found or ev.status = 'finalized' then raise exception 'conflict' using errcode = 'PT409'; end if;
    if not ams_private.assured(ev.organization_id) or not ams_private.can_act(ev.organization_id, 'entry', ev.branch_id, ev.site_id, ev.team_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    select athlete_id into v_ath_id from ams_private.enrolments
      where id = v_enr_id and organization_id = ev.organization_id and status = 'active';
    if not found then raise exception 'forbidden' using errcode = 'PT403'; end if;
    insert into ams_private.event_roster (event_id, organization_id, enrolment_id, athlete_id, updated_by)
      values (v_event_id, ev.organization_id, v_enr_id, v_ath_id, caller_id)
      on conflict (event_id, enrolment_id) do nothing;
    return jsonb_build_object('event_id', v_event_id, 'enrolment_id', v_enr_id, 'added', true);

  elsif op = 'set_attendance' then
    begin
      v_event_id := (payload->>'event_id')::uuid;
      v_enr_id := (payload->>'enrolment_id')::uuid;
      v_exp_rev := (payload->>'expected_revision')::integer;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_att := btrim(coalesce(payload->>'attendance', ''));
    if v_att not in ('present','absent') then raise exception 'validation_failed' using errcode = 'PT422'; end if;
    select * into ev from ams_private.assessment_events where id = v_event_id;
    if not found or ev.status = 'finalized' then raise exception 'conflict' using errcode = 'PT409'; end if;
    if not ams_private.assured(ev.organization_id) or not ams_private.can_act(ev.organization_id, 'entry', ev.branch_id, ev.site_id, ev.team_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    select * into er from ams_private.event_roster
      where event_id = v_event_id and enrolment_id = v_enr_id for update;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if v_exp_rev is not null and er.attendance_revision <> v_exp_rev then
      raise exception 'stale_revision' using errcode = 'PT409';
    end if;
    update ams_private.event_roster
      set attendance = v_att, attendance_revision = attendance_revision + 1, updated_by = caller_id, updated_at = ts
      where id = er.id
      returning * into er;
    return jsonb_build_object('enrolment_id', er.enrolment_id, 'attendance', er.attendance, 'revision', er.attendance_revision);

  elsif op = 'save_station_entry' then
    begin
      v_ep_id := (payload->>'event_protocol_id')::uuid;
      v_enr_id := (payload->>'enrolment_id')::uuid;
      v_exp_rev := nullif(btrim(coalesce(payload->>'expected_revision', '')), '')::integer;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_status := btrim(coalesce(payload->>'entry_status', 'completed'));
    v_reason := nullif(btrim(coalesce(payload->>'defer_reason', '')), '');
    if v_status not in ('completed','deferred','invalid')
       or (v_status in ('deferred','invalid') and v_reason is null) then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    select * into ep from ams_private.event_protocols where id = v_ep_id for update;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    select * into ev from ams_private.assessment_events where id = ep.event_id;
    if ev.status = 'finalized' then raise exception 'conflict' using errcode = 'PT409'; end if;
    if not ams_private.assured(ev.organization_id) or not ams_private.can_act(ev.organization_id, 'entry', ev.branch_id, ev.site_id, ev.team_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    -- P27: Reject edits from a coach not assigned to this station (event lead or assigned station coach only).
    if ev.mode = 'group' and ep.assigned_coach_id is distinct from caller_id and ev.lead_user_id <> caller_id then
      raise exception 'station_not_assigned' using errcode = 'PT403';
    end if;
    select * into er from ams_private.event_roster where event_id = ev.id and enrolment_id = v_enr_id;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;

    select * into ee from ams_private.event_entries
      where event_protocol_id = v_ep_id and enrolment_id = v_enr_id for update;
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
        ev.id, v_ep_id, v_enr_id, er.athlete_id,
        v_status, v_reason, coalesce(payload->'readings', '{}'::jsonb), 1, caller_id, ts
      ) returning * into ee;
    end if;

    -- Editing a station invalidates any prior station confirmation (P29).
    update ams_private.event_protocols
      set station_revision = station_revision + 1, station_confirmed = false
      where id = ep.id;

    return jsonb_build_object(
      'entry_id', ee.id, 'entry_status', ee.entry_status, 'entry_revision', ee.entry_revision
    );

  elsif op = 'get_event_progress' then
    begin
      v_event_id := (payload->>'event_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select * into ev from ams_private.assessment_events where id = v_event_id;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if not ams_private.assured(ev.organization_id) or not ams_private.scope_permitted(ev.organization_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    -- P08: present athletes who deferred a test still count toward attendance, NOT test completion.
    return jsonb_build_object(
      'event_id', ev.id,
      'status', ev.status,
      'present_count', (select count(*)::int from ams_private.event_roster where event_id = ev.id and attendance = 'present'),
      'absent_count', (select count(*)::int from ams_private.event_roster where event_id = ev.id and attendance = 'absent'),
      'completed_entries', (select count(*)::int from ams_private.event_entries where event_id = ev.id and entry_status = 'completed'),
      'deferred_entries', (select count(*)::int from ams_private.event_entries where event_id = ev.id and entry_status = 'deferred')
    );
  end if;

  raise exception 'validation_failed' using errcode = 'PT422';
end $$;

revoke all on function public.assessment_event_command(jsonb) from public, anon;
grant execute on function public.assessment_event_command(jsonb) to authenticated;
