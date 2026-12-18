-- Athlete Profile Upgrade: Tenant-scoped guardians, health/diet context,
-- initial physical baselines, non-PII profile audit log, and public RPC
-- public.athlete_profile_command(jsonb).

-- 1. Guardians per (organization_id, athlete_id)
create table ams_private.athlete_guardians (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ams_private.organizations(id),
  athlete_id uuid not null references ams_private.athletes(id),
  full_name text not null check (btrim(full_name) <> ''),
  relationship text not null check (relationship in ('mother','father','legal_guardian','other')),
  phone text not null check (btrim(phone) <> ''),
  email text,
  emergency_phone text,
  address text,
  is_primary boolean not null default false,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index one_primary_guardian_per_athlete
  on ams_private.athlete_guardians (organization_id, athlete_id)
  where is_primary;

create index athlete_guardians_org_ath_idx
  on ams_private.athlete_guardians (organization_id, athlete_id);

-- 2. Health, anthropometric & dietary context per (organization_id, athlete_id)
create table ams_private.athlete_health_context (
  organization_id uuid not null references ams_private.organizations(id),
  athlete_id uuid not null references ams_private.athletes(id),
  height_cm numeric(5,2) check (height_cm is null or (height_cm > 50 and height_cm < 260)),
  weight_kg numeric(5,2) check (weight_kg is null or (weight_kg > 15 and weight_kg < 200)),
  dominant_foot text check (dominant_foot is null or dominant_foot in ('right','left','both')),
  primary_position text,
  blood_group text check (blood_group is null or blood_group in ('A+','A-','B+','B-','AB+','AB-','O+','O-')),
  allergies text,
  medical_notes text,
  dietary_notes text,
  misc_notes text,
  updated_by uuid not null references auth.users(id),
  updated_at timestamptz not null default now(),
  primary key (organization_id, athlete_id)
);

-- 3. Initial baseline metrics preserving method, equipment, unit, and date
create table ams_private.athlete_initial_baselines (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ams_private.organizations(id),
  athlete_id uuid not null references ams_private.athletes(id),
  category text not null check (category in ('speed','power','agility','endurance','strength','mobility','anthropometry')),
  test_name text not null check (btrim(test_name) <> ''),
  metric_name text not null check (btrim(metric_name) <> ''),
  value numeric not null,
  unit text not null check (btrim(unit) <> ''),
  method text not null check (method in ('manual_stopwatch','timing_gate','tape_measure','force_plate','jump_mat','optical_sensor','other')),
  equipment text,
  assessed_date date not null,
  notes text,
  recorded_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create index athlete_initial_baselines_org_ath_idx
  on ams_private.athlete_initial_baselines (organization_id, athlete_id, assessed_date desc);

-- 4. Non-PII profile write audit log
create table ams_private.athlete_profile_audit (
  id bigint generated always as identity primary key,
  organization_id uuid not null references ams_private.organizations(id),
  athlete_id uuid not null references ams_private.athletes(id),
  operation text not null check (btrim(operation) <> ''),
  target_id uuid,
  actor uuid not null references auth.users(id),
  occurred_at timestamptz not null default clock_timestamp()
);

alter table ams_private.athlete_guardians enable row level security;
alter table ams_private.athlete_health_context enable row level security;
alter table ams_private.athlete_initial_baselines enable row level security;
alter table ams_private.athlete_profile_audit enable row level security;

revoke all on ams_private.athlete_guardians,
  ams_private.athlete_health_context,
  ams_private.athlete_initial_baselines,
  ams_private.athlete_profile_audit
  from public, anon, authenticated, service_role;

-- Internal helper: check whether caller holds a specific action in scope of an active enrolment.
create function ams_private.can_act_on_enrolment(p_enrolment_id uuid, p_action text) returns boolean
language sql stable set search_path = '' as $$
  select exists (
    select 1
      from ams_private.enrolments e
      join ams_private.organizations o on o.id = e.organization_id
      join ams_private.staff_assignments a on a.organization_id = e.organization_id
     where e.id = p_enrolment_id
       and e.status = 'active'
       and o.active
       and a.user_id = (select auth.uid())
       and a.revoked_at is null
       and a.starts_at <= statement_timestamp()
       and (a.ends_at is null or a.ends_at > statement_timestamp())
       and btrim(p_action) <> ''
       and p_action = any(a.actions)
       and (a.branch_id is null or exists (
         select 1 from ams_private.enrolment_branches eb
          where eb.enrolment_id = e.id and eb.branch_id = a.branch_id and eb.ends_at is null
       ))
       and (a.team_id is null or exists (
         select 1 from ams_private.enrolment_teams et
          where et.enrolment_id = e.id and et.team_id = a.team_id
       ))
  )
$$;
revoke all on function ams_private.can_act_on_enrolment(uuid, text)
  from public, anon, authenticated, service_role;

-- 5. Public RPC: public.athlete_profile_command(payload jsonb)
create function public.athlete_profile_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  v_org_id uuid;
  v_ath_id uuid;
  v_enr_id uuid;
  v_guardian_id uuid;
  v_baseline_id uuid;
  v_is_primary boolean;
  v_height numeric(5,2);
  v_weight numeric(5,2);
  v_val numeric;
  v_assessed_date date;
  g_row ams_private.athlete_guardians;
  hc_row ams_private.athlete_health_context;
  bl_row ams_private.athlete_initial_baselines;
  ts timestamptz := clock_timestamp();
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op not in (
    'get_profile',
    'upsert_guardian',
    'remove_guardian',
    'upsert_health_context',
    'record_initial_baseline',
    'remove_initial_baseline'
  ) then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  begin
    v_org_id := (payload->>'organization_id')::uuid;
    v_ath_id := nullif(btrim(coalesce(payload->>'athlete_id', '')), '')::uuid;
    v_guardian_id := nullif(btrim(coalesce(payload->>'guardian_id', payload->>'id', '')), '')::uuid;
    v_baseline_id := nullif(btrim(coalesce(payload->>'baseline_id', payload->>'id', '')), '')::uuid;
  exception when invalid_text_representation then
    raise exception 'validation_failed' using errcode = 'PT422';
  end;

  if v_org_id is null then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if not ams_private.assured(v_org_id) then
    raise exception 'mfa_required' using errcode = 'PT403';
  end if;

  -- Resolve athlete_id from target row for remove_* if omitted by caller
  if v_ath_id is null and op = 'remove_guardian' and v_guardian_id is not null then
    select athlete_id into v_ath_id
      from ams_private.athlete_guardians
     where id = v_guardian_id and organization_id = v_org_id;
    if not found then
      raise exception 'not_found' using errcode = 'PT404';
    end if;
  elsif v_ath_id is null and op = 'remove_initial_baseline' and v_baseline_id is not null then
    select athlete_id into v_ath_id
      from ams_private.athlete_initial_baselines
     where id = v_baseline_id and organization_id = v_org_id;
    if not found then
      raise exception 'not_found' using errcode = 'PT404';
    end if;
  end if;

  if v_ath_id is null then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  -- Strictly verify caller has an active scoped enrolment view for athlete_id in organization_id
  select e.id into v_enr_id
    from ams_private.enrolments e
   where e.organization_id = v_org_id
     and e.athlete_id = v_ath_id
     and e.status = 'active'
     and ams_private.can_view_enrolment(e.id)
   order by e.started_at desc
   limit 1;

  if v_enr_id is null then
    raise exception 'forbidden' using errcode = 'PT403';
  end if;

  if op = 'get_profile' then
    return jsonb_build_object(
      'athlete_id', v_ath_id,
      'guardians', coalesce((
        select jsonb_agg(to_jsonb(g) order by g.is_primary desc, g.created_at asc, g.id asc)
          from ams_private.athlete_guardians g
         where g.organization_id = v_org_id and g.athlete_id = v_ath_id
      ), '[]'::jsonb),
      'health_context', (
        select to_jsonb(hc)
          from ams_private.athlete_health_context hc
         where hc.organization_id = v_org_id and hc.athlete_id = v_ath_id
      ),
      'initial_baselines', coalesce((
        select jsonb_agg(to_jsonb(b) order by b.assessed_date desc, b.created_at desc, b.id desc)
          from ams_private.athlete_initial_baselines b
         where b.organization_id = v_org_id and b.athlete_id = v_ath_id
      ), '[]'::jsonb)
    );

  elsif op = 'upsert_guardian' then
    if not (ams_private.is_org_admin(v_org_id) or ams_private.can_act_on_enrolment(v_enr_id, 'register_athletes')) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    v_is_primary := coalesce((payload->>'is_primary')::boolean, false);

    -- Lock existing guardian rows for this athlete in this org so primary toggle is atomic
    perform 1
      from ams_private.athlete_guardians
     where organization_id = v_org_id and athlete_id = v_ath_id
     for update;

    if v_is_primary then
      update ams_private.athlete_guardians
         set is_primary = false,
             updated_at = ts
       where organization_id = v_org_id
         and athlete_id = v_ath_id
         and is_primary
         and (v_guardian_id is null or id <> v_guardian_id);
    end if;

    begin
      if v_guardian_id is not null then
        update ams_private.athlete_guardians
           set full_name = btrim(coalesce(payload->>'full_name', '')),
               relationship = btrim(coalesce(payload->>'relationship', '')),
               phone = btrim(coalesce(payload->>'phone', '')),
               email = nullif(btrim(coalesce(payload->>'email', '')), ''),
               emergency_phone = nullif(btrim(coalesce(payload->>'emergency_phone', '')), ''),
               address = nullif(btrim(coalesce(payload->>'address', '')), ''),
               is_primary = v_is_primary,
               updated_at = ts
         where id = v_guardian_id
           and organization_id = v_org_id
           and athlete_id = v_ath_id
        returning * into g_row;

        if not found then
          raise exception 'not_found' using errcode = 'PT404';
        end if;
      else
        insert into ams_private.athlete_guardians (
          organization_id, athlete_id, full_name, relationship, phone,
          email, emergency_phone, address, is_primary,
          created_by, created_at, updated_at
        ) values (
          v_org_id, v_ath_id,
          btrim(coalesce(payload->>'full_name', '')),
          btrim(coalesce(payload->>'relationship', '')),
          btrim(coalesce(payload->>'phone', '')),
          nullif(btrim(coalesce(payload->>'email', '')), ''),
          nullif(btrim(coalesce(payload->>'emergency_phone', '')), ''),
          nullif(btrim(coalesce(payload->>'address', '')), ''),
          v_is_primary,
          caller_id, ts, ts
        ) returning * into g_row;
      end if;
    exception when check_violation or not_null_violation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;

    insert into ams_private.athlete_profile_audit (organization_id, athlete_id, operation, target_id, actor, occurred_at)
      values (v_org_id, v_ath_id, 'upsert_guardian', g_row.id, caller_id, ts);

    return to_jsonb(g_row);

  elsif op = 'remove_guardian' then
    if not (ams_private.is_org_admin(v_org_id) or ams_private.can_act_on_enrolment(v_enr_id, 'register_athletes')) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if v_guardian_id is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    delete from ams_private.athlete_guardians
     where id = v_guardian_id
       and organization_id = v_org_id
       and athlete_id = v_ath_id;
    if not found then
      raise exception 'not_found' using errcode = 'PT404';
    end if;

    insert into ams_private.athlete_profile_audit (organization_id, athlete_id, operation, target_id, actor, occurred_at)
      values (v_org_id, v_ath_id, 'remove_guardian', v_guardian_id, caller_id, ts);

    return jsonb_build_object('deleted', true, 'guardian_id', v_guardian_id);

  elsif op = 'upsert_health_context' then
    if not (ams_private.is_org_admin(v_org_id) or ams_private.can_act_on_enrolment(v_enr_id, 'register_athletes')) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    begin
      v_height := nullif(btrim(coalesce(payload->>'height_cm', '')), '')::numeric(5,2);
      v_weight := nullif(btrim(coalesce(payload->>'weight_kg', '')), '')::numeric(5,2);
    exception when invalid_text_representation or numeric_value_out_of_range then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;

    begin
      insert into ams_private.athlete_health_context (
        organization_id, athlete_id,
        height_cm, weight_kg, dominant_foot, primary_position, blood_group,
        allergies, medical_notes, dietary_notes, misc_notes,
        updated_by, updated_at
      ) values (
        v_org_id, v_ath_id,
        v_height, v_weight,
        nullif(btrim(coalesce(payload->>'dominant_foot', '')), ''),
        nullif(btrim(coalesce(payload->>'primary_position', '')), ''),
        nullif(btrim(coalesce(payload->>'blood_group', '')), ''),
        nullif(btrim(coalesce(payload->>'allergies', '')), ''),
        nullif(btrim(coalesce(payload->>'medical_notes', '')), ''),
        nullif(btrim(coalesce(payload->>'dietary_notes', '')), ''),
        nullif(btrim(coalesce(payload->>'misc_notes', '')), ''),
        caller_id, ts
      )
      on conflict (organization_id, athlete_id) do update
        set height_cm = excluded.height_cm,
            weight_kg = excluded.weight_kg,
            dominant_foot = excluded.dominant_foot,
            primary_position = excluded.primary_position,
            blood_group = excluded.blood_group,
            allergies = excluded.allergies,
            medical_notes = excluded.medical_notes,
            dietary_notes = excluded.dietary_notes,
            misc_notes = excluded.misc_notes,
            updated_by = caller_id,
            updated_at = ts
      returning * into hc_row;
    exception when check_violation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;

    insert into ams_private.athlete_profile_audit (organization_id, athlete_id, operation, target_id, actor, occurred_at)
      values (v_org_id, v_ath_id, 'upsert_health_context', v_ath_id, caller_id, ts);

    return to_jsonb(hc_row);

  elsif op = 'record_initial_baseline' then
    if not (
      ams_private.is_org_admin(v_org_id)
      or ams_private.can_act_on_enrolment(v_enr_id, 'register_athletes')
      or ams_private.can_act_on_enrolment(v_enr_id, 'entry')
    ) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    begin
      v_val := (payload->>'value')::numeric;
      v_assessed_date := (payload->>'assessed_date')::date;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if v_val is null or v_assessed_date is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    begin
      insert into ams_private.athlete_initial_baselines (
        organization_id, athlete_id,
        category, test_name, metric_name, value, unit,
        method, equipment, assessed_date, notes,
        recorded_by, created_at
      ) values (
        v_org_id, v_ath_id,
        btrim(coalesce(payload->>'category', '')),
        btrim(coalesce(payload->>'test_name', '')),
        btrim(coalesce(payload->>'metric_name', '')),
        v_val,
        btrim(coalesce(payload->>'unit', '')),
        btrim(coalesce(payload->>'method', '')),
        nullif(btrim(coalesce(payload->>'equipment', '')), ''),
        v_assessed_date,
        nullif(btrim(coalesce(payload->>'notes', '')), ''),
        caller_id, ts
      ) returning * into bl_row;
    exception when check_violation or not_null_violation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;

    insert into ams_private.athlete_profile_audit (organization_id, athlete_id, operation, target_id, actor, occurred_at)
      values (v_org_id, v_ath_id, 'record_initial_baseline', bl_row.id, caller_id, ts);

    return to_jsonb(bl_row);

  elsif op = 'remove_initial_baseline' then
    if not (ams_private.is_org_admin(v_org_id) or ams_private.can_act_on_enrolment(v_enr_id, 'register_athletes')) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if v_baseline_id is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    delete from ams_private.athlete_initial_baselines
     where id = v_baseline_id
       and organization_id = v_org_id
       and athlete_id = v_ath_id;
    if not found then
      raise exception 'not_found' using errcode = 'PT404';
    end if;

    insert into ams_private.athlete_profile_audit (organization_id, athlete_id, operation, target_id, actor, occurred_at)
      values (v_org_id, v_ath_id, 'remove_initial_baseline', v_baseline_id, caller_id, ts);

    return jsonb_build_object('deleted', true, 'baseline_id', v_baseline_id);
  end if;

  raise exception 'validation_failed' using errcode = 'PT422';
end $$;

revoke all on function public.athlete_profile_command(jsonb) from public, anon;
grant execute on function public.athlete_profile_command(jsonb) to authenticated;
