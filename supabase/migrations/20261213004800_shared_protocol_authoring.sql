-- Keep the exact 0021 research definitions independent of any subsequent reviewer changes.
create function ams_private.research_templates()
returns table(template_key text,source_revision text,definition jsonb)
language sql immutable set search_path='' as $$
  values
    ('sprint_30m_splits','2026-research-r1', $definition${
  "category": "speed",
  "name_en": "30m Sprint (10m & 30m Splits)",
  "name_am": "30 ሜትር ሩጫ (10 ሜ እና 30 ሜ)",
  "purpose": "Linear acceleration and top speed over 30m with 10m split.",
  "apparatus": "Dual-beam timing gates",
  "measurement_method": "timing_gate",
  "scoring_rule": "best_overall",
  "improvement_direction": "lower_is_better",
  "designated_metric": "split_30m_s",
  "metrics_schema": [
    {
      "code": "split_10m_s",
      "unit": "s",
      "min": 1.2,
      "max": 3.5
    },
    {
      "code": "split_30m_s",
      "unit": "s",
      "min": 3.5,
      "max": 7.5
    }
  ],
  "instructions_en": "Standing start 0.5m behind start gate. Record 10m and 30m splits.",
  "instructions_am": "ከመጀመሪያው በር 0.5 ሜትር ጀርባ ቆመው ይጀምሩ። የ10 ሜ እና 30 ሜ ጊዜዎችን ይመዝግቡ።",
  "attempt_limit": 3,
  "eligibility": "All football squads"
}$definition$::jsonb),
    ('cmj_jump','2026-research-r1', $definition${
  "category": "power",
  "name_en": "Countermovement Jump (CMJ)",
  "name_am": "ካውንተርሙቭመንት ዝላይ (CMJ)",
  "purpose": "Lower-body explosive power.",
  "apparatus": "Jump mat or force plate",
  "measurement_method": "jump_mat",
  "scoring_rule": "maximum",
  "improvement_direction": "higher_is_better",
  "designated_metric": "height_cm",
  "metrics_schema": [
    {
      "code": "height_cm",
      "unit": "cm",
      "min": 10,
      "max": 90
    }
  ],
  "instructions_en": "Hands on hips throughout jump. Record jump height in cm.",
  "instructions_am": "በዝላይ ጊዜ እጆች በወገብ ላይ ይሁኑ። የዝላይ ከፍታን በሴንቲሜትር ይመዝግቡ።",
  "attempt_limit": 3,
  "eligibility": "All football squads"
}$definition$::jsonb),
    ('knee_to_wall_bilateral','2026-research-r1', $definition${
  "category": "mobility",
  "name_en": "Knee-to-Wall Dorsiflexion (Bilateral)",
  "name_am": "ጉልበት-ወደ-ግድግዳ ተለዋዋጭነት",
  "purpose": "Ankle dorsiflexion mobility and left/right asymmetry.",
  "apparatus": "Measuring tape against flat wall",
  "measurement_method": "tape_measure",
  "scoring_rule": "bilateral_asymmetry",
  "improvement_direction": "smaller_gap_is_better",
  "designated_metric": "asymmetry_cm",
  "metrics_schema": [
    {
      "code": "left_cm",
      "unit": "cm",
      "min": 0,
      "max": 30
    },
    {
      "code": "right_cm",
      "unit": "cm",
      "min": 0,
      "max": 30
    }
  ],
  "instructions_en": "Measure maximum toe-to-wall distance with heel flat for left and right sides.",
  "instructions_am": "ተረከዝ ሳይነሳ ከእግር ጣት እስከ ግድግዳ ያለውን ርቀት ለግራና ቀኝ ይለኩ።",
  "attempt_limit": 2,
  "eligibility": "All football squads"
}$definition$::jsonb),
    ('yo_yo_ir1','2026-research-r1', $definition${
  "category": "endurance",
  "name_en": "Yo-Yo Intermittent Recovery Level 1",
  "name_am": "ዮ-ዮ ኢንተርሚተንት ሪከቨሪ ደረጃ 1",
  "purpose": "Intermittent high-intensity aerobic capacity.",
  "apparatus": "20m + 5m recovery cones and audio cue",
  "measurement_method": "shuttle_audio",
  "scoring_rule": "maximum",
  "improvement_direction": "higher_is_better",
  "designated_metric": "distance_m",
  "metrics_schema": [
    {
      "code": "distance_m",
      "unit": "m",
      "min": 40,
      "max": 4000
    }
  ],
  "instructions_en": "Run 2x20m shuttles at audio pace with 10s active recovery until two misses.",
  "instructions_am": "በድምፅ ምልክት መሠረት 2x20 ሜትር ሩጫን ከ10 ሰከንድ እረፍት ጋር ይሩጡ።",
  "attempt_limit": 1,
  "eligibility": "All football squads"
}$definition$::jsonb)
$$;

alter table ams_private.protocol_versions
  drop constraint protocol_versions_status_check,
  add constraint protocol_versions_status_check check (status in ('template','draft','published','retired')),
  add column version_name_en text,
  add column version_name_am text,
  add column version_category text check (version_category in
    ('speed','power','endurance','agility','mobility','anthropometry','tactical')),
  add column template_key text,
  add column approval_reference text,
  add column approval_authority text,
  add column approval_date date;

create function ams_private.protocol_definition(v ams_private.protocol_versions,p ams_private.protocols)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object(
    'name_en',coalesce(v.version_name_en,p.name_en),'name_am',coalesce(v.version_name_am,p.name_am),
    'category',coalesce(v.version_category,p.category),'purpose',v.purpose,'eligibility',v.eligibility,
    'apparatus',v.apparatus,'measurement_method',v.measurement_method,'attempt_limit',v.attempt_limit,
    'scoring_rule',v.scoring_rule,'improvement_direction',v.improvement_direction,
    'designated_metric',v.designated_metric,'metrics_schema',v.metrics_schema,
    'instructions_en',v.instructions_en,'instructions_am',v.instructions_am)
$$;

-- Retain IDs. Even an unflagged edit or an existing dependency keeps a draft in the library.
update ams_private.protocol_versions v set status='template',template_key=t.template_key
from ams_private.protocols p join ams_private.research_templates() t on t.template_key=p.source_key
where p.id=v.protocol_id and p.scope='shared' and p.created_by is null and p.copied_from_version_id is null
  and v.source_revision=t.source_revision and v.version_number=1 and v.status='draft'
  and not v.reviewer_edited and not v.reporting_designated and v.published_at is null and v.published_by is null
  and ams_private.protocol_definition(v,p)=t.definition
  and not exists (select from ams_private.protocol_versions x where x.protocol_id=p.id and x.id<>v.id)
  and not exists (select from ams_private.protocols x where x.copied_from_version_id=v.id)
  and not exists (select from ams_private.assessment_sessions x where x.protocol_version_id=v.id)
  and not exists (select from ams_private.scored_outputs x where x.protocol_version_id=v.id)
  and not exists (select from ams_private.session_validations x where x.protocol_version_id=v.id)
  and not exists (select from ams_private.event_protocols x where x.protocol_version_id=v.id)
  and not exists (select from ams_private.programme_window_tests x where x.protocol_version_id=v.id)
  and not exists (select from ams_private.protocol_release_announcements x where x.protocol_version_id=v.id);

-- Keep legacy publications intact. Evidence belongs to a single version, never to its successor.
create function ams_private.guard_shared_publication() returns trigger
language plpgsql set search_path='' as $$
begin
  if tg_op='UPDATE' and old.status in ('template','published','retired') then
    if (to_jsonb(old)-'reporting_designated') is distinct from (to_jsonb(new)-'reporting_designated') then
      raise sqlstate 'PT409' using message='published_version_immutable';
    end if;
    return new;
  end if;
  if new.status='published' and exists (
    select from ams_private.protocols where id=new.protocol_id and scope='shared'
  ) and (nullif(btrim(new.approval_reference),'') is null or nullif(btrim(new.approval_authority),'') is null
    or new.approval_date is null or new.approval_date>current_date
    or new.published_by is null or new.published_at is null) then
    raise sqlstate 'PT422' using message='approval_required';
  end if;
  return new;
end $$;
create trigger shared_publication before insert or update on ams_private.protocol_versions
for each row execute function ams_private.guard_shared_publication();

create function ams_private.validate_shared_definition(d jsonb) returns void
language plpgsql immutable set search_path='' as $$
declare
  key text;
  metric jsonb;
  codes text[] := '{}';
begin
  if jsonb_typeof(d) is distinct from 'object' or jsonb_typeof(d->'attempt_limit') is distinct from 'number'
    or d->>'attempt_limit' !~ '^([1-9]|1[0-9]|20)$'
    or jsonb_typeof(d->'metrics_schema') is distinct from 'array' then
    raise sqlstate 'PT422' using message='validation_failed';
  end if;
  foreach key in array array['name_en','name_am','category','purpose','eligibility','apparatus',
    'measurement_method','scoring_rule','improvement_direction','designated_metric','instructions_en','instructions_am'] loop
    if jsonb_typeof(d->key) is distinct from 'string' or d->>key !~ '[^[:space:]]' then
      raise sqlstate 'PT422' using message='validation_failed';
    end if;
  end loop;
  for metric in select value from jsonb_array_elements(d->'metrics_schema') loop
    if jsonb_typeof(metric->'code') is distinct from 'string' or metric->>'code' !~ '^[a-z][a-z0-9_]*$'
      or metric->>'code'=any(codes) or jsonb_typeof(metric->'unit') is distinct from 'string'
      or metric->>'unit' !~ '[^[:space:]]'
      or (metric ? 'min' and jsonb_typeof(metric->'min')<>'number')
      or (metric ? 'max' and jsonb_typeof(metric->'max')<>'number')
      or (metric->'min') >= (metric->'max') then
      raise sqlstate 'PT422' using message='validation_failed';
    end if;
    codes := array_append(codes,metric->>'code');
  end loop;
  if d->>'scoring_rule'='bilateral_asymmetry' then
    if d->>'designated_metric'<>'asymmetry_cm' or cardinality(codes)<>2
      or not codes @> array['left_cm','right_cm']
      or exists (select from jsonb_array_elements(d->'metrics_schema') m where m->>'unit'<>'cm') then
      raise sqlstate 'PT422' using message='validation_failed';
    end if;
  elsif not (d->>'designated_metric'=any(codes)) then
    raise sqlstate 'PT422' using message='validation_failed';
  end if;
end $$;

-- Keep the existing local authorization, edit and publication path behind the checked RPC.
alter function public.protocol_library_command(jsonb) rename to scoped_protocol_library;
alter function public.scoped_protocol_library(jsonb) set schema ams_private;
revoke all on function ams_private.scoped_protocol_library(jsonb),ams_private.research_templates(),
  ams_private.protocol_definition(ams_private.protocol_versions,ams_private.protocols),
  ams_private.guard_shared_publication(),ams_private.validate_shared_definition(jsonb)
from public,anon,authenticated,service_role;

create function public.protocol_library_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  op text := payload->>'operation';
  v ams_private.protocol_versions;
  p ams_private.protocols;
  d jsonb := payload->'definition';
  template text := payload->>'template_key';
  revision text;
  version_no integer;
  result jsonb;
  approved date;
begin
  if op='list_catalogue' then
    result := ams_private.scoped_protocol_library(payload);
    return jsonb_build_object('versions',coalesce((
      select jsonb_agg(item || jsonb_build_object('name_en',coalesce(x.version_name_en,item->>'name_en'),
        'name_am',coalesce(x.version_name_am,item->>'name_am'),
        'category',coalesce(x.version_category,item->>'category')) order by pos)
      from jsonb_array_elements(result->'versions') with ordinality as r(item,pos)
      join ams_private.protocol_versions x on x.id=(item->>'version_id')::uuid
      where x.status<>'template'
    ),'[]'::jsonb));
  elsif op='duplicate_shared_to_local' then
    result := ams_private.scoped_protocol_library(payload);
    -- The original copier reads the parent names. A revision may have its own labels.
    update ams_private.protocols local_copy set
      category=coalesce(x.version_category,local_copy.category),
      name_en=case when nullif(btrim(payload->>'name_en'),'') is null
        then coalesce(x.version_name_en || ' (Local)',local_copy.name_en) else local_copy.name_en end,
      name_am=case when nullif(btrim(payload->>'name_am'),'') is null
        then coalesce(x.version_name_am,local_copy.name_am) else local_copy.name_am end
    from ams_private.protocol_versions x
    where local_copy.id=(result->>'protocol_id')::uuid and x.id=local_copy.copied_from_version_id;
    return result;
  elsif op in ('create_local_draft','designate_for_reporting') then
    return ams_private.scoped_protocol_library(payload);
  elsif op in ('edit_draft','publish_version','new_version') and exists (
    select from ams_private.protocol_versions x join ams_private.protocols parent on parent.id=x.protocol_id
    where x.id=(payload->>'version_id')::uuid and parent.scope='local'
  ) then
    return ams_private.scoped_protocol_library(payload);
  end if;

  if not ams_private.is_programme_lead_aal2() then raise sqlstate 'PT403' using message='forbidden'; end if;
  if op='list_templates' then
    return jsonb_build_object('templates',(select jsonb_agg(to_jsonb(t) order by t.template_key)
      from ams_private.research_templates() t));
  elsif op='create_shared_draft' then
    if template is not null then
      select t.source_revision,coalesce(d,t.definition) into revision,d
      from ams_private.research_templates() t where t.template_key=template;
      if not found then raise sqlstate 'PT404' using message='not_found'; end if;
    end if;
    perform ams_private.validate_shared_definition(d);
    insert into ams_private.protocols(scope,category,name_en,name_am,created_by)
    values ('shared',d->>'category',d->>'name_en',d->>'name_am',auth.uid()) returning * into p;
    version_no := 1;
  elsif op in ('get_version','edit_draft','publish_version','new_version') then
    select x.* into v from ams_private.protocol_versions x
      join ams_private.protocols parent on parent.id=x.protocol_id and parent.scope='shared'
      where x.id=(payload->>'version_id')::uuid and x.status<>'template' for update of x;
    if not found then raise sqlstate 'PT404' using message='not_found'; end if;
    select * into p from ams_private.protocols where id=v.protocol_id;
    if op='new_version' then
      if v.status<>'published' then raise sqlstate 'PT409' using message='published_version_required'; end if;
      perform from ams_private.protocols where id=p.id for update;
      select max(version_number)+1 into version_no from ams_private.protocol_versions where protocol_id=p.id;
      d := ams_private.protocol_definition(v,p);
      template := v.template_key;
      revision := v.source_revision;
    elsif op='edit_draft' then
      if v.status<>'draft' then raise sqlstate 'PT409' using message='published_version_immutable'; end if;
      d := coalesce(d,ams_private.protocol_definition(v,p) || (payload-'operation'-'version_id'));
      perform ams_private.validate_shared_definition(d);
      update ams_private.protocol_versions set
        version_name_en=d->>'name_en',version_name_am=d->>'name_am',version_category=d->>'category',
        purpose=d->>'purpose',eligibility=d->>'eligibility',apparatus=d->>'apparatus',
        measurement_method=d->>'measurement_method',attempt_limit=(d->>'attempt_limit')::integer,
        scoring_rule=d->>'scoring_rule',improvement_direction=d->>'improvement_direction',
        designated_metric=d->>'designated_metric',metrics_schema=d->'metrics_schema',
        instructions_en=d->>'instructions_en',instructions_am=d->>'instructions_am',reviewer_edited=true
      where id=v.id returning * into v;
    elsif op='publish_version' and v.status<>'published' then
      if v.status<>'draft' then raise sqlstate 'PT409' using message='published_version_immutable'; end if;
      perform ams_private.validate_shared_definition(ams_private.protocol_definition(v,p));
      if jsonb_typeof(payload->'approval_reference') is distinct from 'string'
        or jsonb_typeof(payload->'approval_authority') is distinct from 'string'
        or payload->>'approval_reference' !~ '[^[:space:]]' or payload->>'approval_authority' !~ '[^[:space:]]'
        or coalesce(payload->>'approval_date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
        raise sqlstate 'PT422' using message='approval_required';
      end if;
      begin
        approved := (payload->>'approval_date')::date;
      exception when datetime_field_overflow or invalid_datetime_format then
        raise sqlstate 'PT422' using message='approval_required';
      end;
      update ams_private.protocol_versions set status='published',published_by=auth.uid(),published_at=clock_timestamp(),
        approval_reference=btrim(payload->>'approval_reference'),approval_authority=btrim(payload->>'approval_authority'),
        approval_date=approved,version_name_en=coalesce(v.version_name_en,p.name_en),
        version_name_am=coalesce(v.version_name_am,p.name_am),version_category=coalesce(v.version_category,p.category)
      where id=v.id returning * into v;
    end if;
  else raise sqlstate 'PT422' using message='validation_failed';
  end if;

  if version_no is not null then
    insert into ams_private.protocol_versions(protocol_id,version_number,template_key,source_revision,
      version_name_en,version_name_am,version_category,purpose,eligibility,apparatus,measurement_method,
      attempt_limit,scoring_rule,improvement_direction,designated_metric,metrics_schema,instructions_en,instructions_am)
    values (p.id,version_no,template,revision,d->>'name_en',d->>'name_am',d->>'category',d->>'purpose',
      d->>'eligibility',d->>'apparatus',d->>'measurement_method',(d->>'attempt_limit')::integer,
      d->>'scoring_rule',d->>'improvement_direction',d->>'designated_metric',d->'metrics_schema',
      d->>'instructions_en',d->>'instructions_am') returning * into v;
  end if;
  return jsonb_build_object('protocol_id',p.id,'version_id',v.id,'version_number',v.version_number,
    'status',v.status,'scope',p.scope,'reporting_designated',v.reporting_designated,'template_key',v.template_key,
    'definition',ams_private.protocol_definition(v,p),'approval_reference',v.approval_reference,
    'approval_authority',v.approval_authority,'approval_date',v.approval_date,'published_at',v.published_at,
    'reviewer_edited',v.reviewer_edited);
exception when invalid_text_representation or check_violation or not_null_violation then
  raise sqlstate 'PT422' using message='validation_failed';
end $$;
revoke all on function public.protocol_library_command(jsonb) from public,anon,service_role;
grant execute on function public.protocol_library_command(jsonb) to authenticated;
