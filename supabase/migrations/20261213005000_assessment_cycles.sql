-- Checkpoint 4: Programme-scoped Assessment Cycles (14.1–14.2).
-- Separates reusable published/approved shared protocol versions from
-- programme-scoped cycle eligibility (sport, age groups, enrolled organizations),
-- ordered Baseline + Retest windows, pinned approved shared versions with
-- required/optional flags, row-locked optimistic concurrency, and atomic
-- idempotent activation.

create table ams_private.assessment_cycles (
  id uuid primary key default gen_random_uuid(),
  programme_id uuid not null references ams_private.programmes(id),
  title text not null check (btrim(title) <> ''),
  sport_code text not null references ams_private.sports_catalog(code),
  age_groups text[] not null check (
    cardinality(age_groups) > 0
    and age_groups <@ array['U13','U15','U17','U19','Senior']::text[]
  ),
  baseline_starts_on date not null,
  baseline_ends_on date not null,
  retest_starts_on date not null,
  retest_ends_on date not null,
  baseline_window_id uuid references ams_private.programme_windows(id),
  retest_window_id uuid references ams_private.programme_windows(id),
  status text not null default 'draft' check (status in ('draft','active','closed')),
  draft_revision integer not null default 1 check (draft_revision > 0),
  activation_request_id uuid unique,
  activated_by uuid references auth.users(id),
  activated_at timestamptz,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  check (baseline_ends_on >= baseline_starts_on),
  check (retest_ends_on >= retest_starts_on),
  check (retest_starts_on > baseline_ends_on)
);

create index assessment_cycles_programme_idx
  on ams_private.assessment_cycles (programme_id, created_at desc);

create table ams_private.assessment_cycle_organizations (
  cycle_id uuid not null references ams_private.assessment_cycles(id) on delete cascade,
  organization_id uuid not null references ams_private.organizations(id),
  primary key (cycle_id, organization_id)
);

create table ams_private.assessment_cycle_requirements (
  cycle_id uuid not null references ams_private.assessment_cycles(id) on delete cascade,
  protocol_version_id uuid not null references ams_private.protocol_versions(id),
  is_required boolean not null default true,
  primary key (cycle_id, protocol_version_id)
);

alter table ams_private.assessment_cycles enable row level security;
alter table ams_private.assessment_cycle_organizations enable row level security;
alter table ams_private.assessment_cycle_requirements enable row level security;

revoke all on ams_private.assessment_cycles,
  ams_private.assessment_cycle_organizations,
  ams_private.assessment_cycle_requirements
  from public, anon, authenticated, service_role;

-- Defense-in-depth: block child-table mutations once parent cycle is no longer draft.
create function ams_private.guard_active_cycle_children() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_cycle_id uuid := coalesce(new.cycle_id, old.cycle_id);
  v_status text;
begin
  select status into v_status from ams_private.assessment_cycles where id = v_cycle_id;
  if v_status is distinct from 'draft' then
    raise exception 'cycle_already_active' using errcode = 'PT409';
  end if;
  return coalesce(new, old);
end $$;

create trigger lock_active_cycle_organizations
  before insert or update or delete on ams_private.assessment_cycle_organizations
  for each row execute function ams_private.guard_active_cycle_children();

create trigger lock_active_cycle_requirements
  before insert or update or delete on ams_private.assessment_cycle_requirements
  for each row execute function ams_private.guard_active_cycle_children();

-- Helper: serialize one assessment cycle with its bound organizations and pinned requirements.
create function ams_private.cycle_payload(p_cycle_id uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'cycle_id', c.id,
    'programme_id', c.programme_id,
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
    'organizations', coalesce((
      select jsonb_agg(jsonb_build_object(
        'organization_id', o.id,
        'organization_name', o.name
      ) order by o.name asc, o.id asc)
        from ams_private.assessment_cycle_organizations co
        join ams_private.organizations o on o.id = co.organization_id
       where co.cycle_id = c.id
    ), '[]'::jsonb),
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
    'draft_revision', c.draft_revision,
    'activation_request_id', c.activation_request_id,
    'activated_at', c.activated_at,
    'created_at', c.created_at,
    'updated_at', c.updated_at
  )
    from ams_private.assessment_cycles c
   where c.id = p_cycle_id
$$;

-- Helper: validate ISO YYYY-MM-DD date string strictly.
create function ams_private.parse_iso_date(p_raw jsonb) returns date
language plpgsql immutable set search_path = '' as $$
declare
  v_str text;
  v_d date;
begin
  if p_raw is null or jsonb_typeof(p_raw) <> 'string' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;
  v_str := btrim(p_raw #>> '{}');
  if v_str !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;
  begin
    v_d := v_str::date;
  exception when datetime_field_overflow or invalid_datetime_format then
    raise exception 'validation_failed' using errcode = 'PT422';
  end;
  return v_d;
end $$;

-- Helper: validate age_groups jsonb array and normalize to deduplicated ordered text[].
create function ams_private.parse_age_groups(p_raw jsonb) returns text[]
language plpgsql immutable set search_path = '' as $$
declare
  v_arr text[];
  v_bad integer;
begin
  if p_raw is null or jsonb_typeof(p_raw) <> 'array' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;
  select count(*)::int into v_bad
    from jsonb_array_elements(p_raw) as e(val)
   where jsonb_typeof(e.val) <> 'string'
      or btrim(e.val #>> '{}') not in ('U13','U15','U17','U19','Senior');
  if v_bad > 0 then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;
  select coalesce(array_agg(d.g order by
    case d.g
      when 'U13' then 1
      when 'U15' then 2
      when 'U17' then 3
      when 'U19' then 4
      when 'Senior' then 5
    end
  ), '{}') into v_arr
    from (
      select distinct btrim(e.val #>> '{}') as g
        from jsonb_array_elements(p_raw) as e(val)
    ) d;
  if cardinality(v_arr) = 0 then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;
  return v_arr;
end $$;

-- Helper: validate organization_ids jsonb array against active programme_participants.
create function ams_private.validate_cycle_orgs(p_programme_id uuid, p_raw jsonb) returns uuid[]
language plpgsql stable set search_path = '' as $$
declare
  v_orgs uuid[] := '{}';
  v_elem jsonb;
  v_oid uuid;
begin
  if p_raw is null then
    return '{}';
  end if;
  if jsonb_typeof(p_raw) <> 'array' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;
  for v_elem in select * from jsonb_array_elements(p_raw) loop
    if jsonb_typeof(v_elem) <> 'string' then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    begin
      v_oid := btrim(v_elem #>> '{}')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if not exists (
      select 1
        from ams_private.programme_participants pp
        join ams_private.organizations o on o.id = pp.organization_id and o.active
       where pp.programme_id = p_programme_id
         and pp.organization_id = v_oid
         and pp.active
    ) then
      raise exception 'organization_not_enrolled' using errcode = 'PT422';
    end if;
    if not (v_oid = any(v_orgs)) then
      v_orgs := array_append(v_orgs, v_oid);
    end if;
  end loop;
  return v_orgs;
end $$;

-- Helper: validate requirements jsonb array against published, approved shared protocol versions.
create function ams_private.validate_cycle_requirements(p_raw jsonb) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  v_elem jsonb;
  v_vid uuid;
  v_req boolean;
  v_seen uuid[] := '{}';
  v_out jsonb := '[]'::jsonb;
begin
  if p_raw is null then
    return '[]'::jsonb;
  end if;
  if jsonb_typeof(p_raw) <> 'array' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;
  for v_elem in select * from jsonb_array_elements(p_raw) loop
    if jsonb_typeof(v_elem) <> 'object' then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if jsonb_typeof(v_elem->'protocol_version_id') <> 'string' then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    begin
      v_vid := btrim(v_elem->>'protocol_version_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if v_elem ? 'is_required' and jsonb_typeof(v_elem->'is_required') <> 'boolean' then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    v_req := coalesce((v_elem->>'is_required')::boolean, true);

    if v_vid = any(v_seen) then
      raise exception 'duplicate_requirement' using errcode = 'PT422';
    end if;

    -- Strictly require shared, published, and government-approved protocol version
    if not exists (
      select 1
        from ams_private.protocol_versions pv
        join ams_private.protocols p on p.id = pv.protocol_id
       where pv.id = v_vid
         and p.scope = 'shared'
         and pv.status = 'published'
         and pv.approval_reference is not null
         and pv.approval_authority is not null
         and pv.approval_date is not null
    ) then
      raise exception 'approved_shared_version_required' using errcode = 'PT422';
    end if;

    v_seen := array_append(v_seen, v_vid);
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'protocol_version_id', v_vid,
      'is_required', v_req
    ));
  end loop;
  return v_out;
end $$;

revoke all on function ams_private.guard_active_cycle_children(),
  ams_private.cycle_payload(uuid),
  ams_private.parse_iso_date(jsonb),
  ams_private.parse_age_groups(jsonb),
  ams_private.validate_cycle_orgs(uuid, jsonb),
  ams_private.validate_cycle_requirements(jsonb)
  from public, anon, authenticated, service_role;

-- Public RPC: public.programme_cycle_command(payload jsonb)
create function public.programme_cycle_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  v_is_sys boolean := ams_private.is_sysadmin_aal2();
  v_prog_id uuid;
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
  cyc ams_private.assessment_cycles;
  ts timestamptz := clock_timestamp();
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  -- Strictly require active AAL2 Programme Lead or System Administrator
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

    -- Idempotent retry on already-active cycle (same request_id, or matching revision when request_id omitted)
    if cyc.status = 'active' then
      if (v_req_id is not null and cyc.activation_request_id = v_req_id)
         or (v_req_id is null and (payload->'expected_revision') is not distinct from to_jsonb(cyc.draft_revision)) then
        return ams_private.cycle_payload(cyc.id);
      end if;
      raise exception 'cycle_already_active' using errcode = 'PT409';
    elsif cyc.status <> 'draft' then
      raise exception 'cycle_already_active' using errcode = 'PT409';
    end if;

    -- Optimistic concurrency check under row lock
    if (payload->'expected_revision') is distinct from to_jsonb(cyc.draft_revision) then
      raise exception 'draft_changed' using errcode = 'PT409';
    end if;

    -- Reject request_id already consumed by another cycle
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

    return ams_private.cycle_payload(cyc.id);
  end if;

  raise exception 'validation_failed' using errcode = 'PT422';
end $$;

revoke all on function public.programme_cycle_command(jsonb) from public, anon, service_role;
grant execute on function public.programme_cycle_command(jsonb) to authenticated;
