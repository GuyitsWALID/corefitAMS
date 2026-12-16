-- Stage 7.2: Episode-specific injury/recovery tracking, participation restrictions
-- with conditional recovery testing, strict clearance authority separation, and
-- restricted recovery detail concealment (P31, P32, P34, P68).

-- 1. Extend role_templates allowed_actions with recovery permissions.
-- No organization role receives record_clearance, view_restricted_recovery, or
-- confirm_recovery_baseline in default_actions (P34, P68).
update ams_private.role_templates
set allowed_actions = (
  select array_agg(distinct a order by a)
  from unnest(allowed_actions || array[
    'view_restricted_recovery',
    'confirm_recovery_baseline',
    'manage_restrictions',
    'record_clearance'
  ]) as a
)
where role in ('organization_administrator','head_coach','performance_coach');

update ams_private.role_templates
set allowed_actions = (
  select array_agg(distinct a order by a)
  from unnest(allowed_actions || array['manage_restrictions']) as a
)
where role = 'branch_manager';

-- 2. Distinct injury/recovery episodes per athlete (P31, P32, P68)
create table ams_private.injury_episodes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ams_private.organizations(id),
  enrolment_id uuid not null references ams_private.enrolments(id),
  athlete_id uuid not null references ams_private.athletes(id),
  episode_label text not null check (btrim(episode_label) <> ''),
  body_area text not null default '',
  restricted_details text not null default '',
  onset_date date not null,
  status text not null default 'active' check (status in ('active','cleared')),
  review_date date,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default clock_timestamp(),
  cleared_by uuid references auth.users(id),
  cleared_at timestamptz,
  unique (organization_id, id)
);

-- 3. Extend participation_restrictions with episode linkage, review date, and
-- explicit conditional recovery protocol authorizations (P31, P32, P34).
alter table ams_private.participation_restrictions
  add column if not exists episode_id uuid references ams_private.injury_episodes(id),
  add column if not exists review_date date,
  add column if not exists conditional_protocols text[] not null default '{}';

-- 4. Clearance audit records (P34)
create table ams_private.recovery_clearances (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ams_private.organizations(id),
  episode_id uuid not null references ams_private.injury_episodes(id),
  athlete_id uuid not null references ams_private.athletes(id),
  clearance_source text not null check (btrim(clearance_source) <> ''),
  effective_date date not null,
  notes text not null default '',
  recorded_by uuid not null references auth.users(id),
  recorded_at timestamptz not null default clock_timestamp()
);

alter table ams_private.injury_episodes enable row level security;
alter table ams_private.recovery_clearances enable row level security;
revoke all on ams_private.injury_episodes, ams_private.recovery_clearances
  from public, anon, authenticated, service_role;

-- Update is_athlete_restricted to respect explicit conditional_protocols per restriction
-- while keeping any other active restriction (including from another episode) enforced.
create or replace function ams_private.is_athlete_restricted(org uuid, p_athlete uuid, p_ver_id uuid) returns boolean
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
        and not (
          lower(coalesce(p.source_key, p.id::text)) = any(
            select lower(c) from unnest(r.conditional_protocols) as c
          )
        )
  )
$$;
revoke all on function ams_private.is_athlete_restricted(uuid, uuid, uuid)
  from public, anon, authenticated, service_role;

-- 5. Recovery and clearance command surface
create function public.recovery_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  v_enr_id uuid;
  v_org_id uuid;
  v_ath_id uuid;
  v_branch_id uuid;
  v_ep_id uuid;
  v_res_id uuid;
  v_ref_id uuid;
  v_clr_id uuid;
  v_lifted integer;
  v_rem_eps integer;
  v_rem_rests integer;
  v_higher boolean;
  v_ref_val numeric;
  v_ref_proto text;
  v_ref_metric text;
  v_ref_method text;
  v_diff numeric;
  v_cond text[];
  ep ams_private.injury_episodes;
  pr ams_private.performance_results;
  ref_pr ams_private.performance_results;
  ts timestamptz := clock_timestamp();
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'create_episode' then
    begin
      v_enr_id := (payload->>'enrolment_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select organization_id, athlete_id into v_org_id, v_ath_id
      from ams_private.enrolments where id = v_enr_id and status = 'active';
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    select eb.branch_id into v_branch_id
      from ams_private.enrolment_branches eb
      where eb.enrolment_id = v_enr_id and eb.is_primary and eb.ends_at is null limit 1;
    if not ams_private.assured(v_org_id)
       or not ams_private.can_view_enrolment(v_enr_id)
       or not (ams_private.is_org_admin(v_org_id) or ams_private.can_act(v_org_id, 'manage_restrictions', v_branch_id)) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    insert into ams_private.injury_episodes (
      organization_id, enrolment_id, athlete_id,
      episode_label, body_area, restricted_details, onset_date, review_date, created_by
    ) values (
      v_org_id, v_enr_id, v_ath_id,
      btrim(coalesce(payload->>'episode_label', '')),
      btrim(coalesce(payload->>'body_area', '')),
      btrim(coalesce(payload->>'restricted_details', '')),
      (payload->>'onset_date')::date,
      nullif(btrim(coalesce(payload->>'review_date', '')), '')::date,
      caller_id
    ) returning id into v_ep_id;

    return jsonb_build_object('episode_id', v_ep_id, 'status', 'active');

  elsif op = 'add_restriction' then
    begin
      v_ep_id := (payload->>'episode_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select * into ep from ams_private.injury_episodes where id = v_ep_id;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if ep.status <> 'active' then
      raise exception 'episode_already_cleared' using errcode = 'PT409';
    end if;
    select eb.branch_id into v_branch_id
      from ams_private.enrolment_branches eb
      where eb.enrolment_id = ep.enrolment_id and eb.is_primary and eb.ends_at is null limit 1;
    if not ams_private.assured(ep.organization_id)
       or not ams_private.can_view_enrolment(ep.enrolment_id)
       or not (ams_private.is_org_admin(ep.organization_id) or ams_private.can_act(ep.organization_id, 'manage_restrictions', v_branch_id)) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    select coalesce(array_agg(btrim(x)), '{}') into v_cond
      from jsonb_array_elements_text(coalesce(payload->'conditional_protocols', '[]'::jsonb)) as x
      where btrim(x) <> '';

    insert into ams_private.participation_restrictions (
      organization_id, athlete_id, episode_id, scope_kind, target_code,
      active, reason, review_date, conditional_protocols, recorded_by, recorded_at
    ) values (
      ep.organization_id, ep.athlete_id, ep.id,
      payload->>'scope_kind',
      nullif(btrim(coalesce(payload->>'target_code', '')), ''),
      true,
      btrim(coalesce(payload->>'reason', '')),
      nullif(btrim(coalesce(payload->>'review_date', '')), '')::date,
      v_cond,
      caller_id, ts
    ) returning id into v_res_id;

    return jsonb_build_object('restriction_id', v_res_id, 'episode_id', ep.id, 'active', true);

  elsif op = 'update_episode_review' then
    -- Updating review_date or category metadata NEVER lifts restrictions or grants clearance (P34).
    begin
      v_ep_id := (payload->>'episode_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select * into ep from ams_private.injury_episodes where id = v_ep_id;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if ep.status <> 'active' then
      raise exception 'episode_already_cleared' using errcode = 'PT409';
    end if;
    select eb.branch_id into v_branch_id
      from ams_private.enrolment_branches eb
      where eb.enrolment_id = ep.enrolment_id and eb.is_primary and eb.ends_at is null limit 1;
    if not ams_private.assured(ep.organization_id)
       or not ams_private.can_view_enrolment(ep.enrolment_id)
       or not (ams_private.is_org_admin(ep.organization_id) or ams_private.can_act(ep.organization_id, 'manage_restrictions', v_branch_id)) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    update ams_private.injury_episodes
      set review_date = coalesce(nullif(btrim(coalesce(payload->>'review_date', '')), '')::date, review_date),
          body_area = coalesce(nullif(btrim(coalesce(payload->>'body_area', '')), ''), body_area)
      where id = ep.id;

    update ams_private.participation_restrictions
      set review_date = coalesce(nullif(btrim(coalesce(payload->>'review_date', '')), '')::date, review_date)
      where episode_id = ep.id and active;

    select count(*) into v_rem_rests
      from ams_private.participation_restrictions
      where episode_id = ep.id and active;

    return jsonb_build_object(
      'episode_id', ep.id,
      'status', 'active',
      'active_restrictions', v_rem_rests,
      'clearance_granted', false
    );

  elsif op = 'record_clearance' then
    -- Separate clearance authority: requires explicit record_clearance grant (P34).
    begin
      v_ep_id := (payload->>'episode_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select * into ep from ams_private.injury_episodes where id = v_ep_id for update;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if ep.status = 'cleared' then
      raise exception 'episode_already_cleared' using errcode = 'PT409';
    end if;
    select eb.branch_id into v_branch_id
      from ams_private.enrolment_branches eb
      where eb.enrolment_id = ep.enrolment_id and eb.is_primary and eb.ends_at is null limit 1;
    if not ams_private.assured(ep.organization_id)
       or not ams_private.can_view_enrolment(ep.enrolment_id)
       or not ams_private.can_act(ep.organization_id, 'record_clearance', v_branch_id) then
      raise exception 'clearance_authority_required' using errcode = 'PT403';
    end if;
    if nullif(btrim(coalesce(payload->>'clearance_source', '')), '') is null
       or nullif(btrim(coalesce(payload->>'effective_date', '')), '') is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    insert into ams_private.recovery_clearances (
      organization_id, episode_id, athlete_id,
      clearance_source, effective_date, notes, recorded_by, recorded_at
    ) values (
      ep.organization_id, ep.id, ep.athlete_id,
      btrim(payload->>'clearance_source'),
      (payload->>'effective_date')::date,
      btrim(coalesce(payload->>'notes', '')),
      caller_id, ts
    ) returning id into v_clr_id;

    update ams_private.injury_episodes
      set status = 'cleared', cleared_by = caller_id, cleared_at = ts
      where id = ep.id;

    -- Lift ONLY restrictions linked to THIS episode; other active episodes stay restricted (P32).
    update ams_private.participation_restrictions
      set active = false, lifted_by = caller_id, lifted_at = ts
      where episode_id = ep.id and active;
    get diagnostics v_lifted = row_count;

    select count(*) into v_rem_eps
      from ams_private.injury_episodes
      where organization_id = ep.organization_id and athlete_id = ep.athlete_id and status = 'active';
    select count(*) into v_rem_rests
      from ams_private.participation_restrictions
      where organization_id = ep.organization_id and athlete_id = ep.athlete_id and active;

    return jsonb_build_object(
      'clearance_id', v_clr_id,
      'episode_id', ep.id,
      'status', 'cleared',
      'lifted_restrictions', v_lifted,
      'remaining_active_episodes', v_rem_eps,
      'remaining_active_restrictions', v_rem_rests
    );

  elsif op = 'get_availability' then
    -- Operational availability only: conceals restricted episode details (P68).
    begin
      v_enr_id := (payload->>'enrolment_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select organization_id, athlete_id into v_org_id, v_ath_id
      from ams_private.enrolments where id = v_enr_id;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if not ams_private.assured(v_org_id) or not ams_private.can_view_enrolment(v_enr_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    select count(*) into v_rem_rests
      from ams_private.participation_restrictions
      where organization_id = v_org_id and athlete_id = v_ath_id and active;

    return jsonb_build_object(
      'enrolment_id', v_enr_id,
      'availability_status', case when v_rem_rests > 0 then 'restricted' else 'available' end,
      'active_restriction_count', v_rem_rests,
      'restrictions', coalesce((
        select jsonb_agg(jsonb_build_object(
          'scope_kind', r.scope_kind,
          'target_code', r.target_code,
          'conditional_protocols', r.conditional_protocols,
          'review_date', r.review_date
        ) order by r.recorded_at, r.id)
        from ams_private.participation_restrictions r
        where r.organization_id = v_org_id and r.athlete_id = v_ath_id and r.active
      ), '[]'::jsonb)
    );

  elsif op = 'get_episode_details' then
    -- Restricted recovery details require view_restricted_recovery grant (P68).
    begin
      v_enr_id := (payload->>'enrolment_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select organization_id, athlete_id into v_org_id, v_ath_id
      from ams_private.enrolments where id = v_enr_id;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    select eb.branch_id into v_branch_id
      from ams_private.enrolment_branches eb
      where eb.enrolment_id = v_enr_id and eb.is_primary and eb.ends_at is null limit 1;
    if not ams_private.assured(v_org_id)
       or not ams_private.can_view_enrolment(v_enr_id)
       or not ams_private.can_act(v_org_id, 'view_restricted_recovery', v_branch_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    return jsonb_build_object(
      'enrolment_id', v_enr_id,
      'episodes', coalesce((
        select jsonb_agg(jsonb_build_object(
          'episode_id', e.id,
          'episode_label', e.episode_label,
          'body_area', e.body_area,
          'restricted_details', e.restricted_details,
          'onset_date', e.onset_date,
          'status', e.status,
          'review_date', e.review_date,
          'cleared_at', e.cleared_at,
          'restrictions', coalesce((
            select jsonb_agg(jsonb_build_object(
              'restriction_id', r.id,
              'scope_kind', r.scope_kind,
              'target_code', r.target_code,
              'active', r.active,
              'conditional_protocols', r.conditional_protocols,
              'review_date', r.review_date
            ) order by r.recorded_at, r.id)
            from ams_private.participation_restrictions r
            where r.episode_id = e.id
          ), '[]'::jsonb),
          'clearances', coalesce((
            select jsonb_agg(jsonb_build_object(
              'clearance_id', c.id,
              'clearance_source', c.clearance_source,
              'effective_date', c.effective_date,
              'recorded_at', c.recorded_at
            ) order by c.recorded_at, c.id)
            from ams_private.recovery_clearances c
            where c.episode_id = e.id
          ), '[]'::jsonb)
        ) order by e.onset_date desc, e.created_at desc)
        from ams_private.injury_episodes e
        where e.organization_id = v_org_id and e.enrolment_id = v_enr_id
      ), '[]'::jsonb)
    );

  elsif op = 'compute_recovery_gap' then
    -- Computes progress gap against a compatible reference; NEVER lifts restrictions (P31, P34).
    begin
      v_enr_id := (payload->>'enrolment_id')::uuid;
      v_res_id := (payload->>'result_id')::uuid;
      v_ref_id := nullif(btrim(coalesce(payload->>'reference_result_id', '')), '')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select organization_id, athlete_id into v_org_id, v_ath_id
      from ams_private.enrolments where id = v_enr_id;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if not ams_private.assured(v_org_id) or not ams_private.can_view_enrolment(v_enr_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    select * into pr from ams_private.performance_results
      where id = v_res_id and athlete_id = v_ath_id and verified and not is_reversed;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;

    v_higher := coalesce((payload->>'higher_is_better')::boolean, false);

    if v_ref_id is not null then
      select * into ref_pr from ams_private.performance_results
        where id = v_ref_id and athlete_id = v_ath_id and verified and not is_reversed;
      if found then
        v_ref_val := ref_pr.measured_value;
        v_ref_proto := ref_pr.protocol_code;
        v_ref_metric := ref_pr.metric_code;
        v_ref_method := ref_pr.method;
      end if;
    elsif payload ? 'reference_value' and payload->>'reference_value' is not null then
      v_ref_val := (payload->>'reference_value')::numeric;
      v_ref_proto := coalesce(payload->>'reference_protocol_code', pr.protocol_code);
      v_ref_metric := coalesce(payload->>'reference_metric_code', pr.metric_code);
      v_ref_method := coalesce(payload->>'reference_method', pr.method);
    end if;

    select count(*) into v_rem_rests
      from ams_private.participation_restrictions
      where organization_id = v_org_id and athlete_id = v_ath_id and active;

    if v_ref_val is null
       or v_ref_proto <> pr.protocol_code
       or v_ref_metric <> pr.metric_code
       or v_ref_method <> pr.method then
      return jsonb_build_object(
        'status', 'unavailable',
        'reason', 'missing_or_incompatible_reference',
        'measured_value', pr.measured_value,
        'gap', null,
        'clearance_granted', false,
        'active_restrictions', v_rem_rests
      );
    end if;

    v_diff := round(pr.measured_value - v_ref_val, 4);
    return jsonb_build_object(
      'status', 'available',
      'measured_value', pr.measured_value,
      'reference_value', v_ref_val,
      'signed_diff', v_diff,
      'abs_gap', abs(v_diff),
      'gap_direction', case
        when v_diff = 0 then 'at_reference'
        when not v_higher and v_diff > 0 then 'slower'
        when not v_higher and v_diff < 0 then 'faster'
        when v_higher and v_diff < 0 then 'shorter'
        else 'higher'
      end,
      'exceeds_reference', case
        when v_higher then pr.measured_value > v_ref_val
        else pr.measured_value < v_ref_val
      end,
      'clearance_granted', false,
      'active_restrictions', v_rem_rests
    );

  else
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;
end $$;

revoke all on function public.recovery_command(jsonb) from public, anon;
grant execute on function public.recovery_command(jsonb) to authenticated;
