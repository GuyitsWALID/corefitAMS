-- The reviewed draft revision is independent of the published version number.
alter table ams_private.protocol_versions
  add column draft_revision integer not null default 1 check (draft_revision>0);

create or replace function public.protocol_library_command(payload jsonb) returns jsonb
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
      select jsonb_agg(item || case when item->>'scope'='shared'
        then jsonb_build_object('draft_revision',x.draft_revision) else '{}'::jsonb end
        || jsonb_build_object('name_en',coalesce(x.version_name_en,item->>'name_en'),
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
    -- FOR UPDATE above waits for concurrent writers before comparing the reviewed revision.
    -- Published retries return the original evidence even if the caller lost its response.
    if v.status='draft' and op in ('edit_draft','publish_version')
       and (payload->'expected_revision') is distinct from to_jsonb(v.draft_revision) then
      raise sqlstate 'PT409' using message='draft_changed';
    end if;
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
        instructions_en=d->>'instructions_en',instructions_am=d->>'instructions_am',reviewer_edited=true,draft_revision=v.draft_revision+1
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
    'draft_revision',v.draft_revision,'reviewer_edited',v.reviewer_edited);
exception when invalid_text_representation or check_violation or not_null_violation then
  raise sqlstate 'PT422' using message='validation_failed';
end $$;
revoke all on function public.protocol_library_command(jsonb) from public,anon,service_role;
grant execute on function public.protocol_library_command(jsonb) to authenticated;
