-- Stage 5.2: Structured assessment sessions, typed attempts with invalid/incomplete/deferred
-- reasons, and server-side versioned scoring with source attempt references (P03, P25, P26).

create table ams_private.assessment_sessions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ams_private.organizations(id),
  athlete_id uuid not null references ams_private.athletes(id),
  enrolment_id uuid not null references ams_private.enrolments(id),
  protocol_version_id uuid not null references ams_private.protocol_versions(id),
  assessment_date date not null default (clock_timestamp() at time zone 'UTC')::date,
  qualitative_observation text,
  status text not null default 'open' check (status in ('open','scored')),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default clock_timestamp()
);

create table ams_private.assessment_attempts (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references ams_private.assessment_sessions(id),
  capture_id uuid not null,
  display_ordinal integer not null check (display_ordinal >= 1),
  validity text not null default 'valid' check (validity in ('valid','invalid','incomplete','deferred')),
  invalid_reason text,
  readings jsonb not null default '{}'::jsonb,
  recorded_by uuid not null references auth.users(id),
  recorded_at timestamptz not null default clock_timestamp(),
  unique (session_id, capture_id),
  check (validity = 'valid' or btrim(coalesce(invalid_reason, '')) <> '')
);

create table ams_private.scored_outputs (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references ams_private.assessment_sessions(id),
  protocol_version_id uuid not null references ams_private.protocol_versions(id),
  revision integer not null check (revision >= 1),
  is_current boolean not null default true,
  formula_version text not null,
  scoring_rule text not null,
  outputs jsonb not null default '{}'::jsonb,
  source_attempt_ids uuid[] not null default '{}',
  computed_at timestamptz not null default clock_timestamp(),
  unique (session_id, revision)
);

create unique index scored_outputs_one_current
  on ams_private.scored_outputs (session_id)
  where is_current;

alter table ams_private.assessment_sessions enable row level security;
alter table ams_private.assessment_attempts enable row level security;
alter table ams_private.scored_outputs enable row level security;
revoke all on ams_private.assessment_sessions, ams_private.assessment_attempts, ams_private.scored_outputs
  from public, anon, authenticated, service_role;

-- Pure server-side scoring computation pinned to session's protocol_version_id (P25, P26).
create function ams_private.compute_session_score(p_session_id uuid) returns ams_private.scored_outputs
language plpgsql set search_path = '' as $$
declare
  sess ams_private.assessment_sessions;
  ver ams_private.protocol_versions;
  v_rev integer;
  v_outputs jsonb := '{}'::jsonb;
  v_sources uuid[] := '{}';
  v_formula text;
  win ams_private.assessment_attempts;
  m_key text;
  m_val numeric;
  m_att uuid;
  left_val numeric;
  left_att uuid;
  right_val numeric;
  right_att uuid;
  s10 numeric;
  s30 numeric;
  res ams_private.scored_outputs;
begin
  select * into sess from ams_private.assessment_sessions where id = p_session_id for update;
  select * into ver from ams_private.protocol_versions where id = sess.protocol_version_id;
  v_formula := 'v' || ver.version_number || ':' || ver.scoring_rule;

  if ver.scoring_rule = 'best_overall' then
    -- Select ONE winning valid attempt by designated_metric; take all readings & same-attempt segment from it (P26).
    if ver.improvement_direction = 'lower_is_better' then
      select * into win from ams_private.assessment_attempts a
        where a.session_id = p_session_id and a.validity = 'valid'
          and (a.readings ? ver.designated_metric)
        order by (a.readings->>ver.designated_metric)::numeric asc, a.display_ordinal asc
        limit 1;
    else
      select * into win from ams_private.assessment_attempts a
        where a.session_id = p_session_id and a.validity = 'valid'
          and (a.readings ? ver.designated_metric)
        order by (a.readings->>ver.designated_metric)::numeric desc, a.display_ordinal asc
        limit 1;
    end if;

    if found then
      v_sources := array[win.id];
      for m_key, m_val in
        select key, value::numeric from jsonb_each_text(win.readings)
      loop
        v_outputs := v_outputs || jsonb_build_object(m_key, jsonb_build_object(
          'value', m_val, 'source_attempt_id', win.id
        ));
      end loop;
      -- Same-attempt segment calculation only (never mix splits across different attempts, P26).
      if (win.readings ? 'split_10m_s') and (win.readings ? 'split_30m_s') then
        s10 := (win.readings->>'split_10m_s')::numeric;
        s30 := (win.readings->>'split_30m_s')::numeric;
        v_outputs := v_outputs || jsonb_build_object('segment_10_30m_s', jsonb_build_object(
          'value', round(s30 - s10, 4), 'source_attempt_id', win.id, 'derived_from', array['split_10m_s','split_30m_s']
        ));
      end if;
    end if;

  elsif ver.scoring_rule = 'independent_best' then
    -- Independent best per metric, each retaining its own source_attempt_id (P26).
    for m_key in
      select distinct k from ams_private.assessment_attempts a, jsonb_object_keys(a.readings) as k
        where a.session_id = p_session_id and a.validity = 'valid'
        order by k
    loop
      if ver.improvement_direction = 'lower_is_better' then
        select a.id, (a.readings->>m_key)::numeric into m_att, m_val
          from ams_private.assessment_attempts a
          where a.session_id = p_session_id and a.validity = 'valid' and (a.readings ? m_key)
          order by (a.readings->>m_key)::numeric asc, a.display_ordinal asc limit 1;
      else
        select a.id, (a.readings->>m_key)::numeric into m_att, m_val
          from ams_private.assessment_attempts a
          where a.session_id = p_session_id and a.validity = 'valid' and (a.readings ? m_key)
          order by (a.readings->>m_key)::numeric desc, a.display_ordinal asc limit 1;
      end if;
      v_outputs := v_outputs || jsonb_build_object(m_key, jsonb_build_object(
        'value', m_val, 'source_attempt_id', m_att
      ));
      if not (m_att = any(v_sources)) then
        v_sources := array_append(v_sources, m_att);
      end if;
    end loop;

  elsif ver.scoring_rule = 'bilateral_asymmetry' then
    -- Retain available side even if opposite side is missing; leave difference unavailable when incomplete (P25).
    select a.id, (a.readings->>'left_cm')::numeric into left_att, left_val
      from ams_private.assessment_attempts a
      where a.session_id = p_session_id and a.validity = 'valid' and (a.readings ? 'left_cm')
      order by a.display_ordinal desc limit 1;
    select a.id, (a.readings->>'right_cm')::numeric into right_att, right_val
      from ams_private.assessment_attempts a
      where a.session_id = p_session_id and a.validity = 'valid' and (a.readings ? 'right_cm')
      order by a.display_ordinal desc limit 1;

    if left_val is not null then
      v_outputs := v_outputs || jsonb_build_object('left_cm', jsonb_build_object('value', left_val, 'source_attempt_id', left_att));
      v_sources := array_append(v_sources, left_att);
    end if;
    if right_val is not null then
      v_outputs := v_outputs || jsonb_build_object('right_cm', jsonb_build_object('value', right_val, 'source_attempt_id', right_att));
      if not (right_att = any(v_sources)) then v_sources := array_append(v_sources, right_att); end if;
    end if;
    if left_val is not null and right_val is not null then
      v_outputs := v_outputs || jsonb_build_object('asymmetry_cm', jsonb_build_object(
        'value', abs(left_val - right_val),
        'derived_from', array['left_cm','right_cm'],
        'source_attempt_ids', v_sources
      ));
    else
      v_outputs := v_outputs || jsonb_build_object('asymmetry_cm', jsonb_build_object(
        'value', null, 'status', 'unavailable'
      ));
    end if;

  elsif ver.scoring_rule in ('minimum','maximum','mean','sum','success_count') then
    select array_agg(a.id order by a.display_ordinal) into v_sources
      from ams_private.assessment_attempts a
      where a.session_id = p_session_id and a.validity = 'valid' and (a.readings ? ver.designated_metric);
    v_sources := coalesce(v_sources, '{}');
    if array_length(v_sources, 1) > 0 then
      if ver.scoring_rule = 'minimum' then
        select a.id, (a.readings->>ver.designated_metric)::numeric into m_att, m_val
          from ams_private.assessment_attempts a
          where a.id = any(v_sources) order by (a.readings->>ver.designated_metric)::numeric asc, a.display_ordinal asc limit 1;
        v_sources := array[m_att];
      elsif ver.scoring_rule = 'maximum' then
        select a.id, (a.readings->>ver.designated_metric)::numeric into m_att, m_val
          from ams_private.assessment_attempts a
          where a.id = any(v_sources) order by (a.readings->>ver.designated_metric)::numeric desc, a.display_ordinal asc limit 1;
        v_sources := array[m_att];
      elsif ver.scoring_rule = 'mean' then
        select round(avg((a.readings->>ver.designated_metric)::numeric), 4) into m_val
          from ams_private.assessment_attempts a where a.id = any(v_sources);
      elsif ver.scoring_rule = 'sum' then
        select sum((a.readings->>ver.designated_metric)::numeric) into m_val
          from ams_private.assessment_attempts a where a.id = any(v_sources);
      else
        select count(*)::numeric into m_val from ams_private.assessment_attempts a where a.id = any(v_sources);
      end if;
      v_outputs := jsonb_build_object(ver.designated_metric, jsonb_build_object(
        'value', m_val, 'source_attempt_ids', v_sources
      ));
    end if;
  end if;

  select coalesce(max(revision), 0) + 1 into v_rev
    from ams_private.scored_outputs where session_id = p_session_id;
  update ams_private.scored_outputs set is_current = false where session_id = p_session_id and is_current;

  insert into ams_private.scored_outputs (
    session_id, protocol_version_id, revision, is_current,
    formula_version, scoring_rule, outputs, source_attempt_ids
  ) values (
    p_session_id, ver.id, v_rev, true,
    v_formula, ver.scoring_rule, v_outputs, v_sources
  ) returning * into res;

  update ams_private.assessment_sessions set status = 'scored' where id = p_session_id;
  return res;
end $$;

create function public.assessment_scoring_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  org uuid;
  v_enr uuid;
  v_ath uuid;
  v_ver_id uuid;
  v_sess_id uuid;
  v_cap_id uuid;
  v_att_id uuid;
  v_ord integer;
  v_validity text;
  v_reason text;
  sess ams_private.assessment_sessions;
  ver ams_private.protocol_versions;
  scored ams_private.scored_outputs;
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'open_session' then
    begin
      v_enr := (payload->>'enrolment_id')::uuid;
      v_ver_id := (payload->>'protocol_version_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select organization_id, athlete_id into org, v_ath
      from ams_private.enrolments where id = v_enr and status = 'active';
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if not ams_private.assured(org) or not ams_private.can_view_enrolment(v_enr)
       or not ams_private.can_act(org, 'entry') then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    -- Only published protocol versions can be pinned to an assessment session (P02).
    select * into ver from ams_private.protocol_versions where id = v_ver_id and status = 'published';
    if not found then raise exception 'protocol_not_published' using errcode = 'PT422'; end if;

    insert into ams_private.assessment_sessions (
      organization_id, athlete_id, enrolment_id, protocol_version_id,
      assessment_date, qualitative_observation, created_by
    ) values (
      org, v_ath, v_enr, v_ver_id,
      coalesce((payload->>'assessment_date')::date, (clock_timestamp() at time zone 'UTC')::date),
      nullif(btrim(coalesce(payload->>'qualitative_observation', '')), ''),
      caller_id
    ) returning id into v_sess_id;

    return jsonb_build_object('session_id', v_sess_id, 'protocol_version_id', v_ver_id, 'status', 'open');

  elsif op = 'record_attempt' then
    begin
      v_sess_id := (payload->>'session_id')::uuid;
      v_cap_id := coalesce(nullif(btrim(coalesce(payload->>'capture_id', '')), '')::uuid, gen_random_uuid());
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_validity := coalesce(nullif(btrim(coalesce(payload->>'validity', '')), ''), 'valid');
    v_reason := nullif(btrim(coalesce(payload->>'invalid_reason', '')), '');
    select * into sess from ams_private.assessment_sessions where id = v_sess_id;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if not ams_private.assured(sess.organization_id) or not ams_private.can_view_enrolment(sess.enrolment_id)
       or not ams_private.can_act(sess.organization_id, 'entry') then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if v_validity not in ('valid','invalid','incomplete','deferred')
       or (v_validity <> 'valid' and v_reason is null) then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    select coalesce(max(display_ordinal), 0) + 1 into v_ord
      from ams_private.assessment_attempts where session_id = v_sess_id;

    insert into ams_private.assessment_attempts (
      session_id, capture_id, display_ordinal, validity, invalid_reason, readings, recorded_by
    ) values (
      v_sess_id, v_cap_id, coalesce((payload->>'display_ordinal')::integer, v_ord),
      v_validity, v_reason, coalesce(payload->'readings', '{}'::jsonb), caller_id
    )
    on conflict (session_id, capture_id) do update
      set readings = excluded.readings, validity = excluded.validity, invalid_reason = excluded.invalid_reason
    returning id into v_att_id;

    return jsonb_build_object('attempt_id', v_att_id, 'capture_id', v_cap_id, 'validity', v_validity);

  elsif op = 'score_session' then
    begin
      v_sess_id := (payload->>'session_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select * into sess from ams_private.assessment_sessions where id = v_sess_id;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if not ams_private.assured(sess.organization_id) or not ams_private.can_view_enrolment(sess.enrolment_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    scored := ams_private.compute_session_score(v_sess_id);
    return jsonb_build_object(
      'scored_output_id', scored.id,
      'revision', scored.revision,
      'formula_version', scored.formula_version,
      'scoring_rule', scored.scoring_rule,
      'outputs', scored.outputs,
      'source_attempt_ids', scored.source_attempt_ids
    );

  elsif op = 'correct_attempt_and_rescore' then
    begin
      v_att_id := (payload->>'attempt_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select s.* into sess from ams_private.assessment_sessions s
      join ams_private.assessment_attempts a on a.session_id = s.id
      where a.id = v_att_id;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if not ams_private.assured(sess.organization_id) or not ams_private.can_act(sess.organization_id, 'finalize') then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    update ams_private.assessment_attempts
      set readings = coalesce(payload->'readings', readings)
      where id = v_att_id;
    scored := ams_private.compute_session_score(sess.id);
    return jsonb_build_object(
      'scored_output_id', scored.id,
      'revision', scored.revision,
      'formula_version', scored.formula_version,
      'outputs', scored.outputs
    );
  end if;

  raise exception 'validation_failed' using errcode = 'PT422';
end $$;

revoke all on function ams_private.compute_session_score(uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.assessment_scoring_command(jsonb) from public, anon;
grant execute on function public.assessment_scoring_command(jsonb) to authenticated;
