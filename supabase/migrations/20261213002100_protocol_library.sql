-- Stage 5.1: Research-based protocol library, idempotent sourced drafts,
-- immutable published versions, local duplication without inherited reporting
-- designation, and separate Programme Lead reporting designation (P02, P24, P74).

create table ams_private.protocols (
  id uuid primary key default gen_random_uuid(),
  scope text not null check (scope in ('shared','local')),
  organization_id uuid references ams_private.organizations(id),
  source_key text,
  copied_from_version_id uuid,
  category text not null check (category in ('speed','power','endurance','agility','mobility','anthropometry','tactical')),
  name_en text not null check (btrim(name_en) <> ''),
  name_am text not null check (btrim(name_am) <> ''),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  check ((scope = 'shared' and organization_id is null) or (scope = 'local' and organization_id is not null))
);

create unique index protocols_shared_source_key
  on ams_private.protocols (source_key)
  where scope = 'shared' and source_key is not null;

create table ams_private.protocol_versions (
  id uuid primary key default gen_random_uuid(),
  protocol_id uuid not null references ams_private.protocols(id),
  version_number integer not null check (version_number >= 1),
  status text not null default 'draft' check (status in ('draft','published','retired')),
  source_revision text,
  purpose text not null check (btrim(purpose) <> ''),
  eligibility text not null default 'All football squads',
  apparatus text not null check (btrim(apparatus) <> ''),
  measurement_method text not null check (btrim(measurement_method) <> ''),
  attempt_limit integer not null default 3 check (attempt_limit between 1 and 20),
  scoring_rule text not null check (scoring_rule in (
    'best_overall','independent_best','maximum','minimum','mean','sum','success_count','bilateral_asymmetry'
  )),
  improvement_direction text not null check (improvement_direction in (
    'lower_is_better','higher_is_better','smaller_gap_is_better'
  )),
  designated_metric text not null check (btrim(designated_metric) <> ''),
  metrics_schema jsonb not null default '[]'::jsonb,
  instructions_en text not null check (btrim(instructions_en) <> ''),
  instructions_am text not null check (btrim(instructions_am) <> ''),
  reporting_designated boolean not null default false,
  reviewer_edited boolean not null default false,
  published_by uuid references auth.users(id),
  published_at timestamptz,
  created_at timestamptz not null default now(),
  unique (protocol_id, version_number)
);

alter table ams_private.protocols
  add constraint protocols_copied_from_fk
    foreign key (copied_from_version_id) references ams_private.protocol_versions(id);

-- Enforce immutability of published versions and block reporting_designated on local or draft versions (P02, P74).
create function ams_private.guard_protocol_version() returns trigger
language plpgsql set search_path = '' as $$
declare
  p_scope text;
begin
  if tg_op = 'DELETE' then
    if old.status in ('published','retired') then
      raise exception 'published_version_immutable' using errcode = 'PT409';
    end if;
    return old;
  end if;

  select scope into p_scope from ams_private.protocols where id = new.protocol_id;
  if new.reporting_designated and (p_scope <> 'shared' or new.status <> 'published') then
    raise exception 'reporting_designation_forbidden' using errcode = 'PT403';
  end if;

  if tg_op = 'UPDATE' and old.status in ('published','retired') then
    if new.purpose is distinct from old.purpose
       or new.eligibility is distinct from old.eligibility
       or new.apparatus is distinct from old.apparatus
       or new.measurement_method is distinct from old.measurement_method
       or new.attempt_limit is distinct from old.attempt_limit
       or new.scoring_rule is distinct from old.scoring_rule
       or new.improvement_direction is distinct from old.improvement_direction
       or new.designated_metric is distinct from old.designated_metric
       or new.metrics_schema is distinct from old.metrics_schema
       or new.instructions_en is distinct from old.instructions_en
       or new.instructions_am is distinct from old.instructions_am
       or new.status = 'draft' then
      raise exception 'published_version_immutable' using errcode = 'PT409';
    end if;
  end if;

  return new;
end $$;

create trigger lock_published_protocol_version
  before update or delete on ams_private.protocol_versions
  for each row execute function ams_private.guard_protocol_version();

alter table ams_private.protocols enable row level security;
alter table ams_private.protocol_versions enable row level security;
revoke all on ams_private.protocols, ams_private.protocol_versions
  from public, anon, authenticated, service_role;

create function ams_private.is_programme_lead_aal2() returns boolean
language sql stable set search_path = '' as $$
  select ams_private.assured(null, true) and exists (
    select 1 from ams_private.platform_assignments p
      where p.user_id = auth.uid()
        and p.role in ('programme_lead','system_administrator')
        and p.revoked_at is null
        and p.starts_at <= statement_timestamp()
        and (p.ends_at is null or p.ends_at > statement_timestamp())
  )
$$;

-- Idempotent research draft seeder: preserves reviewer edits and stages changed revisions as new drafts (P74).
create function ams_private.seed_research_draft(
  p_source_key text,
  p_source_revision text,
  p_category text,
  p_name_en text,
  p_name_am text,
  p_purpose text,
  p_apparatus text,
  p_method text,
  p_attempt_limit integer,
  p_scoring_rule text,
  p_direction text,
  p_designated_metric text,
  p_metrics_schema jsonb,
  p_inst_en text,
  p_inst_am text
) returns uuid
language plpgsql set search_path = '' as $$
declare
  v_proto_id uuid;
  v_ver_id uuid;
  v_next_ver integer;
begin
  select id into v_proto_id from ams_private.protocols
    where scope = 'shared' and source_key = p_source_key;
  if not found then
    insert into ams_private.protocols (scope, source_key, category, name_en, name_am)
      values ('shared', p_source_key, p_category, p_name_en, p_name_am)
      returning id into v_proto_id;
  end if;

  -- If this exact source_revision was already staged (even if reviewer-edited or published), keep it untouched!
  select id into v_ver_id from ams_private.protocol_versions
    where protocol_id = v_proto_id and source_revision = p_source_revision
    limit 1;
  if found then
    return v_ver_id;
  end if;

  select coalesce(max(version_number), 0) + 1 into v_next_ver
    from ams_private.protocol_versions where protocol_id = v_proto_id;

  insert into ams_private.protocol_versions (
    protocol_id, version_number, status, source_revision,
    purpose, apparatus, measurement_method, attempt_limit,
    scoring_rule, improvement_direction, designated_metric,
    metrics_schema, instructions_en, instructions_am, reporting_designated
  ) values (
    v_proto_id, v_next_ver, 'draft', p_source_revision,
    p_purpose, p_apparatus, p_method, p_attempt_limit,
    p_scoring_rule, p_direction, p_designated_metric,
    p_metrics_schema, p_inst_en, p_inst_am, false
  ) returning id into v_ver_id;

  return v_ver_id;
end $$;

-- Seed core first-release research drafts idempotently (status = 'draft', never auto-published).
select ams_private.seed_research_draft(
  'sprint_30m_splits', '2026-research-r1', 'speed',
  '30m Sprint (10m & 30m Splits)', '30 ሜትር ሩጫ (10 ሜ እና 30 ሜ)',
  'Linear acceleration and top speed over 30m with 10m split.',
  'Dual-beam timing gates', 'timing_gate', 3, 'best_overall', 'lower_is_better', 'split_30m_s',
  '[{"code":"split_10m_s","unit":"s","min":1.2,"max":3.5},{"code":"split_30m_s","unit":"s","min":3.5,"max":7.5}]'::jsonb,
  'Standing start 0.5m behind start gate. Record 10m and 30m splits.',
  'ከመጀመሪያው በር 0.5 ሜትር ጀርባ ቆመው ይጀምሩ። የ10 ሜ እና 30 ሜ ጊዜዎችን ይመዝግቡ።'
);
select ams_private.seed_research_draft(
  'cmj_jump', '2026-research-r1', 'power',
  'Countermovement Jump (CMJ)', 'ካውንተርሙቭመንት ዝላይ (CMJ)',
  'Lower-body explosive power.',
  'Jump mat or force plate', 'jump_mat', 3, 'maximum', 'higher_is_better', 'height_cm',
  '[{"code":"height_cm","unit":"cm","min":10,"max":90}]'::jsonb,
  'Hands on hips throughout jump. Record jump height in cm.',
  'በዝላይ ጊዜ እጆች በወገብ ላይ ይሁኑ። የዝላይ ከፍታን በሴንቲሜትር ይመዝግቡ።'
);
select ams_private.seed_research_draft(
  'knee_to_wall_bilateral', '2026-research-r1', 'mobility',
  'Knee-to-Wall Dorsiflexion (Bilateral)', 'ጉልበት-ወደ-ግድግዳ ተለዋዋጭነት',
  'Ankle dorsiflexion mobility and left/right asymmetry.',
  'Measuring tape against flat wall', 'tape_measure', 2, 'bilateral_asymmetry', 'smaller_gap_is_better', 'asymmetry_cm',
  '[{"code":"left_cm","unit":"cm","min":0,"max":30},{"code":"right_cm","unit":"cm","min":0,"max":30}]'::jsonb,
  'Measure maximum toe-to-wall distance with heel flat for left and right sides.',
  'ተረከዝ ሳይነሳ ከእግር ጣት እስከ ግድግዳ ያለውን ርቀት ለግራና ቀኝ ይለኩ።'
);
select ams_private.seed_research_draft(
  'yo_yo_ir1', '2026-research-r1', 'endurance',
  'Yo-Yo Intermittent Recovery Level 1', 'ዮ-ዮ ኢንተርሚተንት ሪከቨሪ ደረጃ 1',
  'Intermittent high-intensity aerobic capacity.',
  '20m + 5m recovery cones and audio cue', 'shuttle_audio', 1, 'maximum', 'higher_is_better', 'distance_m',
  '[{"code":"distance_m","unit":"m","min":40,"max":4000}]'::jsonb,
  'Run 2x20m shuttles at audio pace with 10s active recovery until two misses.',
  'በድምፅ ምልክት መሠረት 2x20 ሜትር ሩጫን ከ10 ሰከንድ እረፍት ጋር ይሩጡ።'
);

create function public.protocol_library_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  org uuid;
  v_proto_id uuid;
  v_ver_id uuid;
  v_next_ver integer;
  p_row ams_private.protocols;
  v_row ams_private.protocol_versions;
  is_pl boolean := false;
  ts timestamptz := clock_timestamp();
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;
  perform ams_private.assured();
  is_pl := ams_private.is_programme_lead_aal2();

  if op = 'list_catalogue' then
    begin
      org := nullif(btrim(coalesce(payload->>'organization_id', '')), '')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if org is not null and (not ams_private.assured(org) or not ams_private.scope_permitted(org)) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    -- Unpublished shared drafts stay strictly hidden from organizations (P74).
    return jsonb_build_object('versions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'version_id', v.id,
        'protocol_id', p.id,
        'scope', p.scope,
        'organization_id', p.organization_id,
        'source_key', p.source_key,
        'copied_from_version_id', p.copied_from_version_id,
        'category', p.category,
        'name_en', p.name_en,
        'name_am', p.name_am,
        'version_number', v.version_number,
        'status', v.status,
        'scoring_rule', v.scoring_rule,
        'improvement_direction', v.improvement_direction,
        'designated_metric', v.designated_metric,
        'reporting_designated', v.reporting_designated
      ) order by p.scope, p.name_en, v.version_number)
      from ams_private.protocol_versions v
      join ams_private.protocols p on p.id = v.protocol_id
      where (p.scope = 'shared' and (v.status = 'published' or is_pl))
         or (org is not null and p.scope = 'local' and p.organization_id = org)
    ), '[]'::jsonb));

  elsif op = 'create_local_draft' then
    begin
      org := (payload->>'organization_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if org is null or not ams_private.assured(org)
       or not (ams_private.is_org_admin(org) or ams_private.can_act(org, 'finalize')) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    -- Reject unsupported scoring rules / arbitrary formulas (P24).
    if coalesce(payload->>'scoring_rule', '') not in (
      'best_overall','independent_best','maximum','minimum','mean','sum','success_count','bilateral_asymmetry'
    ) or coalesce(payload->>'improvement_direction', '') not in (
      'lower_is_better','higher_is_better','smaller_gap_is_better'
    ) then
      raise exception 'unsupported_rule' using errcode = 'PT422';
    end if;

    insert into ams_private.protocols (scope, organization_id, category, name_en, name_am, created_by)
      values (
        'local', org,
        btrim(coalesce(payload->>'category', 'speed')),
        btrim(coalesce(payload->>'name_en', '')),
        btrim(coalesce(payload->>'name_am', coalesce(payload->>'name_en', ''))),
        caller_id
      ) returning id into v_proto_id;

    insert into ams_private.protocol_versions (
      protocol_id, version_number, status, purpose, apparatus, measurement_method,
      attempt_limit, scoring_rule, improvement_direction, designated_metric,
      metrics_schema, instructions_en, instructions_am, reporting_designated
    ) values (
      v_proto_id, 1, 'draft',
      btrim(coalesce(payload->>'purpose', 'Local assessment')),
      btrim(coalesce(payload->>'apparatus', 'Stopwatch')),
      btrim(coalesce(payload->>'measurement_method', 'stopwatch')),
      coalesce((payload->>'attempt_limit')::integer, 3),
      payload->>'scoring_rule',
      payload->>'improvement_direction',
      btrim(coalesce(payload->>'designated_metric', '')),
      coalesce(payload->'metrics_schema', '[]'::jsonb),
      btrim(coalesce(payload->>'instructions_en', 'Follow local instructions.')),
      btrim(coalesce(payload->>'instructions_am', 'የድርጅቱን መመሪያ ይከተሉ።')),
      false
    ) returning id into v_ver_id;

    return jsonb_build_object('protocol_id', v_proto_id, 'version_id', v_ver_id, 'status', 'draft', 'reporting_designated', false);

  elsif op = 'duplicate_shared_to_local' then
    begin
      org := (payload->>'organization_id')::uuid;
      v_ver_id := (payload->>'source_version_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if org is null or not ams_private.assured(org)
       or not (ams_private.is_org_admin(org) or ams_private.can_act(org, 'finalize')) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    select v.* into v_row from ams_private.protocol_versions v
      join ams_private.protocols p on p.id = v.protocol_id
      where v.id = v_ver_id and p.scope = 'shared' and v.status = 'published';
    if not found then
      raise exception 'not_found' using errcode = 'PT404';
    end if;
    select * into p_row from ams_private.protocols where id = v_row.protocol_id;

    -- Retain provenance and clear reporting_designated on local copy (P24, P74).
    insert into ams_private.protocols (scope, organization_id, copied_from_version_id, category, name_en, name_am, created_by)
      values (
        'local', org, v_row.id, p_row.category,
        coalesce(nullif(btrim(coalesce(payload->>'name_en', '')), ''), p_row.name_en || ' (Local)'),
        coalesce(nullif(btrim(coalesce(payload->>'name_am', '')), ''), p_row.name_am),
        caller_id
      ) returning id into v_proto_id;

    insert into ams_private.protocol_versions (
      protocol_id, version_number, status, purpose, eligibility, apparatus, measurement_method,
      attempt_limit, scoring_rule, improvement_direction, designated_metric,
      metrics_schema, instructions_en, instructions_am, reporting_designated
    ) values (
      v_proto_id, 1, 'draft', v_row.purpose, v_row.eligibility, v_row.apparatus, v_row.measurement_method,
      v_row.attempt_limit, v_row.scoring_rule, v_row.improvement_direction, v_row.designated_metric,
      v_row.metrics_schema, v_row.instructions_en, v_row.instructions_am, false
    ) returning id into v_ver_id;

    return jsonb_build_object(
      'protocol_id', v_proto_id, 'version_id', v_ver_id,
      'copied_from_version_id', v_row.id, 'status', 'draft', 'reporting_designated', false
    );

  elsif op in ('edit_draft', 'publish_version', 'new_version', 'designate_for_reporting') then
    begin
      v_ver_id := (payload->>'version_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select * into v_row from ams_private.protocol_versions where id = v_ver_id for update;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    select * into p_row from ams_private.protocols where id = v_row.protocol_id;

    if p_row.scope = 'shared' then
      if not is_pl then raise exception 'forbidden' using errcode = 'PT403'; end if;
    else
      if not ams_private.assured(p_row.organization_id)
         or not (ams_private.is_org_admin(p_row.organization_id) or ams_private.can_act(p_row.organization_id, 'finalize')) then
        raise exception 'forbidden' using errcode = 'PT403';
      end if;
    end if;

    if op = 'edit_draft' then
      -- Trigger lock_published_protocol_version also enforces immutability on published versions (P02).
      update ams_private.protocol_versions
        set purpose = coalesce(nullif(btrim(coalesce(payload->>'purpose', '')), ''), purpose),
            apparatus = coalesce(nullif(btrim(coalesce(payload->>'apparatus', '')), ''), apparatus),
            attempt_limit = coalesce((payload->>'attempt_limit')::integer, attempt_limit),
            scoring_rule = coalesce(nullif(btrim(coalesce(payload->>'scoring_rule', '')), ''), scoring_rule),
            reviewer_edited = true
        where id = v_row.id;
      return jsonb_build_object('version_id', v_row.id, 'status', v_row.status, 'reviewer_edited', true);

    elsif op = 'publish_version' then
      if v_row.status = 'published' then
        return jsonb_build_object('version_id', v_row.id, 'status', 'published');
      end if;
      update ams_private.protocol_versions
        set status = 'published', published_by = caller_id, published_at = ts
        where id = v_row.id;
      return jsonb_build_object('version_id', v_row.id, 'status', 'published', 'published_at', ts);

    elsif op = 'new_version' then
      select coalesce(max(version_number), 0) + 1 into v_next_ver
        from ams_private.protocol_versions where protocol_id = p_row.id;
      insert into ams_private.protocol_versions (
        protocol_id, version_number, status, purpose, eligibility, apparatus, measurement_method,
        attempt_limit, scoring_rule, improvement_direction, designated_metric,
        metrics_schema, instructions_en, instructions_am, reporting_designated
      ) values (
        p_row.id, v_next_ver, 'draft', v_row.purpose, v_row.eligibility, v_row.apparatus, v_row.measurement_method,
        v_row.attempt_limit,
        coalesce(nullif(btrim(coalesce(payload->>'scoring_rule', '')), ''), v_row.scoring_rule),
        v_row.improvement_direction, v_row.designated_metric,
        v_row.metrics_schema, v_row.instructions_en, v_row.instructions_am, false
      ) returning id into v_ver_id;
      return jsonb_build_object('protocol_id', p_row.id, 'version_id', v_ver_id, 'version_number', v_next_ver, 'status', 'draft');

    elsif op = 'designate_for_reporting' then
      if not is_pl or p_row.scope <> 'shared' or v_row.status <> 'published' then
        raise exception 'reporting_designation_forbidden' using errcode = 'PT403';
      end if;
      update ams_private.protocol_versions
        set reporting_designated = coalesce((payload->>'designated')::boolean, true)
        where id = v_row.id;
      return jsonb_build_object('version_id', v_row.id, 'reporting_designated', coalesce((payload->>'designated')::boolean, true));
    end if;
  end if;

  raise exception 'validation_failed' using errcode = 'PT422';
end $$;

revoke all on function
  ams_private.guard_protocol_version(),
  ams_private.is_programme_lead_aal2(),
  ams_private.seed_research_draft(text, text, text, text, text, text, text, text, integer, text, text, text, jsonb, text, text)
from public, anon, authenticated, service_role;

revoke all on function public.protocol_library_command(jsonb) from public, anon;
grant execute on function public.protocol_library_command(jsonb) to authenticated;
