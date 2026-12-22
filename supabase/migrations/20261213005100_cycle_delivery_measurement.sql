-- Checkpoint 5: Delivery & Measurement (15.1–15.2).
-- 1. Queue deduplicated mandatory ('administrative') staff_notices on atomic
--    cycle activation for active organization_administrator accounts of
--    participating organizations (in_app delivered immediately for recipient
--    inbox reads; email queued pending for separate delivery worker).
-- 2. Add authorized organization/staff read operations (list_org_cycles,
--    get_org_cycle) to public.programme_cycle_command, strictly scoped to
--    active cycles bound to the caller's organization without exposing other
--    participating organizations.
-- 3. Bind active cycle_id / cycle_window_id into assessment_events and carry
--    exact protocol_version_id + cycle_id into performance_results across
--    finalization and two-person independent corrections.

alter table ams_private.assessment_events
  add column if not exists cycle_id uuid references ams_private.assessment_cycles(id),
  add column if not exists cycle_window_id uuid references ams_private.programme_windows(id);

alter table ams_private.performance_results
  add column if not exists protocol_version_id uuid references ams_private.protocol_versions(id),
  add column if not exists cycle_id uuid references ams_private.assessment_cycles(id);

create index if not exists assessment_events_cycle_idx
  on ams_private.assessment_events (cycle_id) where cycle_id is not null;

create index if not exists performance_results_cycle_ver_idx
  on ams_private.performance_results (cycle_id, protocol_version_id) where cycle_id is not null;

-- Helper: serialize one active cycle strictly for one participating organization
-- (never leaks other participating organizations in the programme).
create function ams_private.org_cycle_payload(p_cycle_id uuid, p_org_id uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'cycle_id', c.id,
    'programme_id', c.programme_id,
    'programme_name', pr.name,
    'organization_id', p_org_id,
    'title', c.title,
    'sport_code', c.sport_code,
    'age_groups', to_jsonb(c.age_groups),
    'baseline_window', jsonb_build_object(
      'window_id', c.baseline_window_id,
      'starts_on', c.baseline_starts_on,
      'ends_on', c.baseline_ends_on
    ),
    'retest_window', jsonb_build_object(
      'window_id', c.retest_window_id,
      'starts_on', c.retest_starts_on,
      'ends_on', c.retest_ends_on
    ),
    'requirements', coalesce((
      select jsonb_agg(jsonb_build_object(
        'protocol_id', p.id,
        'protocol_version_id', v.id,
        'version_number', v.version_number,
        'name_en', coalesce(v.version_name_en, p.name_en),
        'name_am', coalesce(v.version_name_am, p.name_am),
        'category', coalesce(v.version_category, p.category),
        'is_required', cr.is_required,
        'approval_reference', v.approval_reference,
        'approval_authority', v.approval_authority,
        'approval_date', v.approval_date
      ) order by cr.is_required desc, coalesce(v.version_name_en, p.name_en) asc, v.version_number asc)
        from ams_private.assessment_cycle_requirements cr
        join ams_private.protocol_versions v on v.id = cr.protocol_version_id
        join ams_private.protocols p on p.id = v.protocol_id
       where cr.cycle_id = c.id
    ), '[]'::jsonb),
    'status', c.status,
    'activated_at', c.activated_at
  )
    from ams_private.assessment_cycles c
    join ams_private.programmes pr on pr.id = c.programme_id
   where c.id = p_cycle_id
$$;

revoke all on function ams_private.org_cycle_payload(uuid, uuid)
  from public, anon, authenticated, service_role;

-- 1. Extend public.programme_cycle_command:
--    - list_org_cycles & get_org_cycle for active organization staff
--    - queue deduplicated mandatory administrative notices on activate_cycle
create or replace function public.programme_cycle_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  v_is_sys boolean := ams_private.is_sysadmin_aal2();
  v_prog_id uuid;
  v_org_id uuid;
  v_cycle_id uuid;
  v_req_id uuid;
  v_title text;
  v_sport text;
  v_age_groups text[];
  v_b_start date;
  v_b_end date;
  v_r_start date;
  v_r_end date;
  v_orgs uuid[];
  v_reqs jsonb;
  v_bw_id uuid;
  v_rw_id uuid;
  v_bad_orgs integer;
  v_bad_reqs integer;
  v_org_cnt integer;
  v_req_cnt integer;
  v_notices_queued integer := 0;
  cyc ams_private.assessment_cycles;
  ts timestamptz := clock_timestamp();
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  -- Organization-scoped read operations (Org Admin, Branch Manager, Head Coach, Performance Coach)
  if op in ('list_org_cycles', 'get_org_cycle') then
    begin
      v_org_id := (payload->>'organization_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if v_org_id is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if not ams_private.assured(v_org_id) or not ams_private.scope_permitted(v_org_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    if op = 'list_org_cycles' then
      return jsonb_build_object(
        'organization_id', v_org_id,
        'cycles', coalesce((
          select jsonb_agg(ams_private.org_cycle_payload(c.id, v_org_id) order by c.activated_at desc, c.id desc)
            from ams_private.assessment_cycles c
            join ams_private.assessment_cycle_organizations co
              on co.cycle_id = c.id and co.organization_id = v_org_id
            join ams_private.programme_participants pp
              on pp.programme_id = c.programme_id and pp.organization_id = v_org_id and pp.active
           where c.status = 'active'
        ), '[]'::jsonb)
      );
    else
      begin
        v_cycle_id := (payload->>'cycle_id')::uuid;
      exception when invalid_text_representation then
        raise exception 'validation_failed' using errcode = 'PT422';
      end;
      if v_cycle_id is null then
        raise exception 'validation_failed' using errcode = 'PT422';
      end if;
      if not exists (
        select 1
          from ams_private.assessment_cycles c
          join ams_private.assessment_cycle_organizations co
            on co.cycle_id = c.id and co.organization_id = v_org_id
          join ams_private.programme_participants pp
            on pp.programme_id = c.programme_id and pp.organization_id = v_org_id and pp.active
         where c.id = v_cycle_id
           and c.status = 'active'
      ) then
        raise exception 'forbidden' using errcode = 'PT403';
      end if;
      return ams_private.org_cycle_payload(v_cycle_id, v_org_id);
    end if;
  end if;

  -- Programme-level operations strictly require active AAL2 Programme Lead or System Administrator
  if v_is_sys then
    begin
      v_prog_id := nullif(btrim(coalesce(payload->>'programme_id', '')), '')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if op in ('list_cycles', 'create_cycle_draft') then
      if v_prog_id is null or not exists (select 1 from ams_private.programmes where id = v_prog_id and active) then
        raise exception 'programme_selection_required' using errcode = 'PT422';
      end if;
    end if;
  else
    v_prog_id := ams_private.selected_programme(payload);
  end if;

  if op = 'list_cycles' then
    return jsonb_build_object(
      'programme_id', v_prog_id,
      'cycles', coalesce((
        select jsonb_agg(ams_private.cycle_payload(c.id) order by c.created_at desc, c.id desc)
          from ams_private.assessment_cycles c
         where c.programme_id = v_prog_id
      ), '[]'::jsonb)
    );

  elsif op = 'get_cycle' then
    begin
      v_cycle_id := (payload->>'cycle_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if v_cycle_id is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    select * into cyc from ams_private.assessment_cycles where id = v_cycle_id;
    if not found then
      if v_is_sys then
        raise exception 'not_found' using errcode = 'PT404';
      end if;
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if not v_is_sys and cyc.programme_id <> v_prog_id then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if v_is_sys and v_prog_id is not null and cyc.programme_id <> v_prog_id then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    return ams_private.cycle_payload(cyc.id);

  elsif op = 'create_cycle_draft' then
    v_title := nullif(btrim(coalesce(payload->>'title', '')), '');
    v_sport := nullif(btrim(coalesce(payload->>'sport_code', '')), '');
    if v_title is null or v_sport is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if not exists (
      select 1 from ams_private.sports_catalog sc
       where sc.code = v_sport and sc.selectable and sc.status = 'available'
    ) then
      raise exception 'sport_unavailable' using errcode = 'PT422';
    end if;

    v_age_groups := ams_private.parse_age_groups(payload->'age_groups');
    if jsonb_typeof(payload->'baseline_window') <> 'object'
       or jsonb_typeof(payload->'retest_window') <> 'object' then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    v_b_start := ams_private.parse_iso_date(payload->'baseline_window'->'starts_on');
    v_b_end := ams_private.parse_iso_date(payload->'baseline_window'->'ends_on');
    v_r_start := ams_private.parse_iso_date(payload->'retest_window'->'starts_on');
    v_r_end := ams_private.parse_iso_date(payload->'retest_window'->'ends_on');

    if v_b_end < v_b_start or v_r_end < v_r_start or v_r_start <= v_b_end then
      raise exception 'invalid_window_dates' using errcode = 'PT422';
    end if;

    v_orgs := ams_private.validate_cycle_orgs(v_prog_id, payload->'organization_ids');
    v_reqs := ams_private.validate_cycle_requirements(payload->'requirements');

    insert into ams_private.assessment_cycles (
      programme_id, title, sport_code, age_groups,
      baseline_starts_on, baseline_ends_on, retest_starts_on, retest_ends_on,
      status, draft_revision, created_by, created_at, updated_at
    ) values (
      v_prog_id, v_title, v_sport, v_age_groups,
      v_b_start, v_b_end, v_r_start, v_r_end,
      'draft', 1, caller_id, ts, ts
    ) returning id into v_cycle_id;

    if cardinality(v_orgs) > 0 then
      insert into ams_private.assessment_cycle_organizations (cycle_id, organization_id)
        select v_cycle_id, oid from unnest(v_orgs) as oid;
    end if;

    if jsonb_array_length(v_reqs) > 0 then
      insert into ams_private.assessment_cycle_requirements (cycle_id, protocol_version_id, is_required)
        select v_cycle_id, (r->>'protocol_version_id')::uuid, (r->>'is_required')::boolean
          from jsonb_array_elements(v_reqs) as r;
    end if;

    return ams_private.cycle_payload(v_cycle_id);

  elsif op = 'edit_cycle_draft' then
    begin
      v_cycle_id := (payload->>'cycle_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if v_cycle_id is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    select * into cyc from ams_private.assessment_cycles where id = v_cycle_id for update;
    if not found then
      if v_is_sys then raise exception 'not_found' using errcode = 'PT404'; end if;
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if not v_is_sys and cyc.programme_id <> v_prog_id then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if v_is_sys and v_prog_id is not null and cyc.programme_id <> v_prog_id then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if cyc.status <> 'draft' then
      raise exception 'cycle_already_active' using errcode = 'PT409';
    end if;
    if (payload->'expected_revision') is distinct from to_jsonb(cyc.draft_revision) then
      raise exception 'draft_changed' using errcode = 'PT409';
    end if;

    v_title := case when payload ? 'title' then nullif(btrim(coalesce(payload->>'title', '')), '') else cyc.title end;
    v_sport := case when payload ? 'sport_code' then nullif(btrim(coalesce(payload->>'sport_code', '')), '') else cyc.sport_code end;
    if v_title is null or v_sport is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if not exists (
      select 1 from ams_private.sports_catalog sc
       where sc.code = v_sport and sc.selectable and sc.status = 'available'
    ) then
      raise exception 'sport_unavailable' using errcode = 'PT422';
    end if;

    v_age_groups := case when payload ? 'age_groups' then ams_private.parse_age_groups(payload->'age_groups') else cyc.age_groups end;

    if payload ? 'baseline_window' then
      if jsonb_typeof(payload->'baseline_window') <> 'object' then
        raise exception 'validation_failed' using errcode = 'PT422';
      end if;
      v_b_start := ams_private.parse_iso_date(payload->'baseline_window'->'starts_on');
      v_b_end := ams_private.parse_iso_date(payload->'baseline_window'->'ends_on');
    else
      v_b_start := cyc.baseline_starts_on;
      v_b_end := cyc.baseline_ends_on;
    end if;

    if payload ? 'retest_window' then
      if jsonb_typeof(payload->'retest_window') <> 'object' then
        raise exception 'validation_failed' using errcode = 'PT422';
      end if;
      v_r_start := ams_private.parse_iso_date(payload->'retest_window'->'starts_on');
      v_r_end := ams_private.parse_iso_date(payload->'retest_window'->'ends_on');
    else
      v_r_start := cyc.retest_starts_on;
      v_r_end := cyc.retest_ends_on;
    end if;

    if v_b_end < v_b_start or v_r_end < v_r_start or v_r_start <= v_b_end then
      raise exception 'invalid_window_dates' using errcode = 'PT422';
    end if;

    if payload ? 'organization_ids' then
      v_orgs := ams_private.validate_cycle_orgs(cyc.programme_id, payload->'organization_ids');
      delete from ams_private.assessment_cycle_organizations where cycle_id = cyc.id;
      if cardinality(v_orgs) > 0 then
        insert into ams_private.assessment_cycle_organizations (cycle_id, organization_id)
          select cyc.id, oid from unnest(v_orgs) as oid;
      end if;
    end if;

    if payload ? 'requirements' then
      v_reqs := ams_private.validate_cycle_requirements(payload->'requirements');
      delete from ams_private.assessment_cycle_requirements where cycle_id = cyc.id;
      if jsonb_array_length(v_reqs) > 0 then
        insert into ams_private.assessment_cycle_requirements (cycle_id, protocol_version_id, is_required)
          select cyc.id, (r->>'protocol_version_id')::uuid, (r->>'is_required')::boolean
            from jsonb_array_elements(v_reqs) as r;
      end if;
    end if;

    update ams_private.assessment_cycles
       set title = v_title,
           sport_code = v_sport,
           age_groups = v_age_groups,
           baseline_starts_on = v_b_start,
           baseline_ends_on = v_b_end,
           retest_starts_on = v_r_start,
           retest_ends_on = v_r_end,
           draft_revision = cyc.draft_revision + 1,
           updated_at = ts
     where id = cyc.id;

    return ams_private.cycle_payload(cyc.id);

  elsif op = 'activate_cycle' then
    begin
      v_cycle_id := (payload->>'cycle_id')::uuid;
      v_req_id := nullif(btrim(coalesce(payload->>'request_id', '')), '')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if v_cycle_id is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    select * into cyc from ams_private.assessment_cycles where id = v_cycle_id for update;
    if not found then
      if v_is_sys then raise exception 'not_found' using errcode = 'PT404'; end if;
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if not v_is_sys and cyc.programme_id <> v_prog_id then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if v_is_sys and v_prog_id is not null and cyc.programme_id <> v_prog_id then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    -- Idempotent retry on already-active cycle (zero duplicate windows or notices)
    if cyc.status = 'active' then
      if (v_req_id is not null and cyc.activation_request_id = v_req_id)
         or (v_req_id is null and (payload->'expected_revision') is not distinct from to_jsonb(cyc.draft_revision)) then
        return ams_private.cycle_payload(cyc.id) || jsonb_build_object('notices_queued', 0);
      end if;
      raise exception 'cycle_already_active' using errcode = 'PT409';
    elsif cyc.status <> 'draft' then
      raise exception 'cycle_already_active' using errcode = 'PT409';
    end if;

    -- Optimistic concurrency check under row lock
    if (payload->'expected_revision') is distinct from to_jsonb(cyc.draft_revision) then
      raise exception 'draft_changed' using errcode = 'PT409';
    end if;

    if v_req_id is not null and exists (
      select 1 from ams_private.assessment_cycles other
       where other.activation_request_id = v_req_id and other.id <> cyc.id
    ) then
      raise exception 'request_id_conflict' using errcode = 'PT409';
    end if;

    -- Full pre-activation validation
    if not exists (
      select 1 from ams_private.sports_catalog sc
       where sc.code = cyc.sport_code and sc.selectable and sc.status = 'available'
    ) then
      raise exception 'sport_unavailable' using errcode = 'PT422';
    end if;

    if cyc.baseline_ends_on < cyc.baseline_starts_on
       or cyc.retest_ends_on < cyc.retest_starts_on
       or cyc.retest_starts_on <= cyc.baseline_ends_on then
      raise exception 'invalid_window_dates' using errcode = 'PT422';
    end if;

    select count(*)::int into v_org_cnt
      from ams_private.assessment_cycle_organizations co
     where co.cycle_id = cyc.id;
    if v_org_cnt = 0 then
      raise exception 'organizations_required' using errcode = 'PT422';
    end if;

    select count(*)::int into v_bad_orgs
      from ams_private.assessment_cycle_organizations co
     where co.cycle_id = cyc.id
       and not exists (
         select 1
           from ams_private.programme_participants pp
           join ams_private.organizations o on o.id = pp.organization_id and o.active
          where pp.programme_id = cyc.programme_id
            and pp.organization_id = co.organization_id
            and pp.active
       );
    if v_bad_orgs > 0 then
      raise exception 'organization_not_enrolled' using errcode = 'PT422';
    end if;

    select count(*)::int into v_req_cnt
      from ams_private.assessment_cycle_requirements cr
     where cr.cycle_id = cyc.id;
    if v_req_cnt = 0 then
      raise exception 'requirements_required' using errcode = 'PT422';
    end if;

    select count(*)::int into v_bad_reqs
      from ams_private.assessment_cycle_requirements cr
     where cr.cycle_id = cyc.id
       and not exists (
         select 1
           from ams_private.protocol_versions pv
           join ams_private.protocols p on p.id = pv.protocol_id
          where pv.id = cr.protocol_version_id
            and p.scope = 'shared'
            and pv.status = 'published'
            and pv.approval_reference is not null
            and pv.approval_authority is not null
            and pv.approval_date is not null
       );
    if v_bad_reqs > 0 then
      raise exception 'approved_shared_version_required' using errcode = 'PT422';
    end if;

    -- Atomically materialize Baseline and Retest programme_windows + pinned programme_window_tests
    insert into ams_private.programme_windows (
      programme_id, title, starts_on, ends_on, status, published_by, published_at, created_by
    ) values (
      cyc.programme_id, cyc.title || ' — Baseline', cyc.baseline_starts_on, cyc.baseline_ends_on,
      'published', caller_id, ts, caller_id
    ) returning id into v_bw_id;

    insert into ams_private.programme_windows (
      programme_id, title, starts_on, ends_on, status, published_by, published_at, created_by
    ) values (
      cyc.programme_id, cyc.title || ' — Retest', cyc.retest_starts_on, cyc.retest_ends_on,
      'published', caller_id, ts, caller_id
    ) returning id into v_rw_id;

    insert into ams_private.programme_window_tests (window_id, protocol_version_id, is_required)
      select v_bw_id, cr.protocol_version_id, cr.is_required
        from ams_private.assessment_cycle_requirements cr
       where cr.cycle_id = cyc.id;

    insert into ams_private.programme_window_tests (window_id, protocol_version_id, is_required)
      select v_rw_id, cr.protocol_version_id, cr.is_required
        from ams_private.assessment_cycle_requirements cr
       where cr.cycle_id = cyc.id;

    update ams_private.assessment_cycles
       set status = 'active',
           baseline_window_id = v_bw_id,
           retest_window_id = v_rw_id,
           activation_request_id = v_req_id,
           activated_by = caller_id,
           activated_at = ts,
           updated_at = ts
     where id = cyc.id;

    -- 15.1: Queue deduplicated mandatory ('administrative') staff_notices for active
    -- organization_administrator accounts of participating cycle organizations only.
    -- in_app is immediately delivered for inbox reads; email is queued pending for
    -- separate delivery worker verification.
    insert into ams_private.staff_notices (
      occurrence_id, recipient, channel, category,
      organization_id, assignment_id, target_id, required_action, due_at, state
    )
    select
      cyc.id, a.user_id, ch.channel, 'administrative',
      a.organization_id, a.id, cyc.id, 'manage_invitations', ts,
      case when ch.channel = 'in_app' then 'delivered' else 'pending' end
    from ams_private.assessment_cycle_organizations co
    join ams_private.programme_participants pp
      on pp.programme_id = cyc.programme_id and pp.organization_id = co.organization_id and pp.active
    join ams_private.organizations o on o.id = co.organization_id and o.active
    join ams_private.staff_assignments a on a.organization_id = co.organization_id
    cross join (values ('in_app'), ('email')) as ch(channel)
    where co.cycle_id = cyc.id
      and a.role = 'organization_administrator'
      and a.revoked_at is null
      and a.starts_at <= statement_timestamp()
      and (a.ends_at is null or a.ends_at > statement_timestamp())
      and 'manage_invitations' = any(a.actions)
    on conflict (occurrence_id, recipient, channel) do nothing;

    get diagnostics v_notices_queued = row_count;

    return ams_private.cycle_payload(cyc.id) || jsonb_build_object('notices_queued', v_notices_queued);
  end if;

  raise exception 'validation_failed' using errcode = 'PT422';
end $$;

revoke all on function public.programme_cycle_command(jsonb) from public, anon, service_role;
grant execute on function public.programme_cycle_command(jsonb) to authenticated;

-- 2. Extend public.assessment_event_command to bind optional active cycle_id,
--    enforce pinned cycle protocol versions (rejecting local copies / unpinned),
--    and enforce athlete cohort eligibility for cycle-bound events.
create or replace function public.assessment_event_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  org uuid;
  v_branch uuid;
  v_site uuid;
  v_team uuid;
  v_cycle_id uuid;
  v_cycle_win_id uuid;
  v_event_date date;
  v_event_id uuid;
  v_ep_id uuid;
  v_ver_id uuid;
  v_coach_id uuid;
  v_enr_id uuid;
  v_ath_id uuid;
  v_ath_dob date;
  v_mode text;
  v_att text;
  v_exp_rev integer;
  v_status text;
  v_reason text;
  ev ams_private.assessment_events;
  ep ams_private.event_protocols;
  er ams_private.event_roster;
  ee ams_private.event_entries;
  cyc ams_private.assessment_cycles;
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
      v_cycle_id := nullif(btrim(coalesce(payload->>'cycle_id', '')), '')::uuid;
      v_cycle_win_id := nullif(btrim(coalesce(payload->>'cycle_window_id', '')), '')::uuid;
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

    v_event_date := coalesce((payload->>'event_date')::date, (ts at time zone 'UTC')::date);

    if v_cycle_id is not null then
      select c.* into cyc
        from ams_private.assessment_cycles c
        join ams_private.assessment_cycle_organizations co
          on co.cycle_id = c.id and co.organization_id = org
        join ams_private.programme_participants pp
          on pp.programme_id = c.programme_id and pp.organization_id = org and pp.active
       where c.id = v_cycle_id
         and c.status = 'active';
      if not found then
        raise exception 'forbidden' using errcode = 'PT403';
      end if;

      if v_cycle_win_id is not null then
        if v_cycle_win_id = cyc.baseline_window_id then
          if v_event_date < cyc.baseline_starts_on or v_event_date > cyc.baseline_ends_on then
            raise exception 'event_date_outside_cycle_window' using errcode = 'PT422';
          end if;
        elsif v_cycle_win_id = cyc.retest_window_id then
          if v_event_date < cyc.retest_starts_on or v_event_date > cyc.retest_ends_on then
            raise exception 'event_date_outside_cycle_window' using errcode = 'PT422';
          end if;
        else
          raise exception 'validation_failed' using errcode = 'PT422';
        end if;
      else
        if v_event_date between cyc.baseline_starts_on and cyc.baseline_ends_on then
          v_cycle_win_id := cyc.baseline_window_id;
        elsif v_event_date between cyc.retest_starts_on and cyc.retest_ends_on then
          v_cycle_win_id := cyc.retest_window_id;
        else
          raise exception 'event_date_outside_cycle_window' using errcode = 'PT422';
        end if;
      end if;
    end if;

    insert into ams_private.assessment_events (
      organization_id, branch_id, site_id, team_id, cycle_id, cycle_window_id,
      title, event_date, mode, lead_user_id, status, created_by
    ) values (
      org, v_branch, v_site, v_team, v_cycle_id, v_cycle_win_id,
      btrim(payload->>'title'), v_event_date, v_mode, caller_id, 'open', caller_id
    ) returning id into v_event_id;

    return jsonb_build_object(
      'event_id', v_event_id, 'mode', v_mode, 'lead_user_id', caller_id, 'status', 'open',
      'cycle_id', v_cycle_id, 'cycle_window_id', v_cycle_win_id
    );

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
    if not exists (select 1 from ams_private.protocol_versions pv where pv.id = v_ver_id and pv.status = 'published') then
      raise exception 'protocol_not_published' using errcode = 'PT422';
    end if;
    -- For cycle-bound events, strictly require an exact pinned approved shared version from the cycle (rejects local copies)
    if ev.cycle_id is not null and not exists (
      select 1
        from ams_private.assessment_cycle_requirements cr
        join ams_private.protocol_versions pv on pv.id = cr.protocol_version_id
        join ams_private.protocols p on p.id = pv.protocol_id
       where cr.cycle_id = ev.cycle_id
         and cr.protocol_version_id = v_ver_id
         and p.scope = 'shared'
         and pv.status = 'published'
    ) then
      raise exception 'protocol_not_in_cycle' using errcode = 'PT422';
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
    select e.athlete_id, a.date_of_birth into v_ath_id, v_ath_dob
      from ams_private.enrolments e
      join ams_private.athletes a on a.id = e.athlete_id
     where e.id = v_enr_id and e.organization_id = ev.organization_id and e.status = 'active';
    if not found then raise exception 'forbidden' using errcode = 'PT403'; end if;

    if ev.cycle_id is not null then
      select * into cyc from ams_private.assessment_cycles where id = ev.cycle_id;
      if not (ams_private.age_band_of(v_ath_dob, ev.event_date) = any(cyc.age_groups)) then
        raise exception 'athlete_ineligible_for_cycle' using errcode = 'PT422';
      end if;
    end if;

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
    return jsonb_build_object(
      'event_id', ev.id,
      'cycle_id', ev.cycle_id,
      'cycle_window_id', ev.cycle_window_id,
      'status', ev.status,
      'present_count', (select count(*)::int from ams_private.event_roster where event_id = ev.id and attendance = 'present'),
      'absent_count', (select count(*)::int from ams_private.event_roster where event_id = ev.id and attendance = 'absent'),
      'completed_entries', (select count(*)::int from ams_private.event_entries where event_id = ev.id and entry_status = 'completed'),
      'deferred_entries', (select count(*)::int from ams_private.event_entries where event_id = ev.id and entry_status = 'deferred')
    );
  end if;

  raise exception 'validation_failed' using errcode = 'PT422';
end $$;

revoke all on function public.assessment_event_command(jsonb) from public, anon, service_role;
grant execute on function public.assessment_event_command(jsonb) to authenticated;

-- 3. Extend public.event_finalization_command to persist exact protocol_version_id
--    and cycle_id into performance_results (and preserve them on two-person corrections).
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

    insert into ams_private.performance_results (
      organization_id, athlete_id, enrolment_id, assessment_date,
      protocol_code, protocol_version, protocol_version_id, cycle_id,
      metric_code, measured_value, unit, method,
      source_kind, verified, verified_at, report_eligible
    )
    select
      ev.organization_id, ee.athlete_id, ee.enrolment_id, ev.event_date,
      coalesce(pr_proto.source_key, pr_proto.id::text),
      pv.version_number::text,
      pv.id,
      ev.cycle_id,
      pv.designated_metric,
      (ee.readings->>pv.designated_metric)::numeric,
      coalesce((select m->>'unit' from jsonb_array_elements(pv.metrics_schema) m where m->>'code' = pv.designated_metric limit 1), 'unit'),
      pv.measurement_method,
      'event', true, ts,
      (
        pv.reporting_designated
        or (
          ev.cycle_id is not null
          and pr_proto.scope = 'shared'
          and pv.status = 'published'
          and exists (
            select 1 from ams_private.assessment_cycle_requirements cr
             where cr.cycle_id = ev.cycle_id and cr.protocol_version_id = pv.id
          )
        )
      )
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

revoke all on function public.event_finalization_command(jsonb) from public, anon, service_role;
grant execute on function public.event_finalization_command(jsonb) to authenticated;
