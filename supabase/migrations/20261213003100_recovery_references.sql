-- Stage 7.3: Compatible pre-injury recovery reference selection, coach-confirmed
-- baseline revisions, override reason enforcement, and immutability across later
-- retests (P33, P34).

create table ams_private.recovery_references (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ams_private.organizations(id),
  episode_id uuid not null references ams_private.injury_episodes(id),
  athlete_id uuid not null references ams_private.athletes(id),
  protocol_code text not null check (btrim(protocol_code) <> ''),
  metric_code text not null check (btrim(metric_code) <> ''),
  method text not null check (btrim(method) <> ''),
  revision_number integer not null check (revision_number >= 1),
  is_current boolean not null default true,
  selected_type text not null check (selected_type in ('latest','best','median','manual_override','recovery_only')),
  confirmed_value numeric,
  recommended_type text not null check (recommended_type in ('latest','median','recovery_only')),
  recommended_value numeric,
  source_result_ids uuid[] not null default '{}',
  override_reason text,
  confirmed_by uuid not null references auth.users(id),
  confirmed_at timestamptz not null default clock_timestamp(),
  unique (episode_id, protocol_code, metric_code, method, revision_number),
  check ((selected_type = 'recovery_only' and confirmed_value is null)
         or (selected_type <> 'recovery_only' and confirmed_value is not null))
);

create unique index one_current_recovery_reference
  on ams_private.recovery_references (episode_id, protocol_code, metric_code, method)
  where is_current;

create function ams_private.protect_recovery_reference_history() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'reference_history_immutable' using errcode = 'PT409';
  end if;
  -- Only allow superseding is_current from true -> false; all other columns are immutable.
  if old.is_current = true and new.is_current = false
     and new.organization_id = old.organization_id
     and new.episode_id = old.episode_id
     and new.athlete_id = old.athlete_id
     and new.protocol_code = old.protocol_code
     and new.metric_code = old.metric_code
     and new.method = old.method
     and new.revision_number = old.revision_number
     and new.selected_type = old.selected_type
     and new.confirmed_value is not distinct from old.confirmed_value
     and new.recommended_type = old.recommended_type
     and new.recommended_value is not distinct from old.recommended_value
     and new.source_result_ids = old.source_result_ids
     and new.override_reason is not distinct from old.override_reason
     and new.confirmed_by = old.confirmed_by
     and new.confirmed_at = old.confirmed_at then
    return new;
  end if;
  raise exception 'reference_history_immutable' using errcode = 'PT409';
end $$;

create trigger lock_recovery_reference_history
  before update or delete on ams_private.recovery_references
  for each row execute function ams_private.protect_recovery_reference_history();

alter table ams_private.recovery_references enable row level security;
revoke all on ams_private.recovery_references from public, anon, authenticated, service_role;
revoke all on function ams_private.protect_recovery_reference_history() from public, anon, authenticated, service_role;

create function public.recovery_reference_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  v_ep_id uuid;
  v_proto text;
  v_metric text;
  v_method text;
  v_higher boolean;
  v_branch_id uuid;
  ep ams_private.injury_episodes;
  v_count integer;
  v_latest numeric;
  v_best numeric;
  v_median numeric;
  v_rec_type text;
  v_rec_val numeric;
  v_src_ids uuid[];
  v_sel_type text;
  v_conf_val numeric;
  v_override text;
  v_prev_rev integer;
  v_ref_id uuid;
  ts timestamptz := clock_timestamp();
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op in ('suggest_reference', 'confirm_reference', 'get_reference_history') then
    begin
      v_ep_id := (payload->>'episode_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_proto := nullif(btrim(coalesce(payload->>'protocol_code', '')), '');
    v_metric := nullif(btrim(coalesce(payload->>'metric_code', '')), '');
    v_method := nullif(btrim(coalesce(payload->>'method', '')), '');
    if v_ep_id is null or v_proto is null or v_metric is null or v_method is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    select * into ep from ams_private.injury_episodes where id = v_ep_id;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if not ams_private.assured(ep.organization_id) or not ams_private.can_view_enrolment(ep.enrolment_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    if op = 'get_reference_history' then
      return jsonb_build_object(
        'episode_id', ep.id,
        'protocol_code', v_proto,
        'metric_code', v_metric,
        'method', v_method,
        'current', (
          select jsonb_build_object(
            'reference_id', r.id,
            'revision_number', r.revision_number,
            'selected_type', r.selected_type,
            'confirmed_value', r.confirmed_value,
            'recommended_type', r.recommended_type,
            'recommended_value', r.recommended_value,
            'source_result_ids', r.source_result_ids,
            'override_reason', r.override_reason,
            'confirmed_at', r.confirmed_at
          )
          from ams_private.recovery_references r
          where r.episode_id = ep.id
            and r.protocol_code = v_proto
            and r.metric_code = v_metric
            and r.method = v_method
            and r.is_current
        ),
        'revisions', coalesce((
          select jsonb_agg(jsonb_build_object(
            'reference_id', r.id,
            'revision_number', r.revision_number,
            'is_current', r.is_current,
            'selected_type', r.selected_type,
            'confirmed_value', r.confirmed_value,
            'recommended_type', r.recommended_type,
            'recommended_value', r.recommended_value,
            'override_reason', r.override_reason,
            'confirmed_at', r.confirmed_at
          ) order by r.revision_number asc)
          from ams_private.recovery_references r
          where r.episode_id = ep.id
            and r.protocol_code = v_proto
            and r.metric_code = v_metric
            and r.method = v_method
        ), '[]'::jsonb)
      );
    end if;

    v_higher := coalesce((payload->>'higher_is_better')::boolean, false);

    -- Gather strictly pre-injury, verified, non-reversed, compatible results (P33).
    with eligible as (
      select id, measured_value, assessment_date, created_at,
             row_number() over (order by assessment_date desc, created_at desc, id desc) as rn
        from ams_private.performance_results
       where organization_id = ep.organization_id
         and athlete_id = ep.athlete_id
         and protocol_code = v_proto
         and metric_code = v_metric
         and method = v_method
         and verified
         and not is_reversed
         and assessment_date < ep.onset_date
    )
    select count(*),
           (select measured_value from eligible where rn = 1),
           case when v_higher then max(measured_value) else min(measured_value) end,
           case when count(*) >= 3 then (
             select round((percentile_cont(0.5) within group (order by measured_value))::numeric, 4)
               from eligible where rn <= 3
           ) else null end,
           coalesce(array_agg(id order by rn), '{}')
      into v_count, v_latest, v_best, v_median, v_src_ids
      from eligible;

    if v_count = 0 then
      v_rec_type := 'recovery_only';
      v_rec_val := null;
    elsif v_count < 3 then
      v_rec_type := 'latest';
      v_rec_val := v_latest;
    else
      v_rec_type := 'median';
      v_rec_val := v_median;
    end if;

    if op = 'suggest_reference' then
      return jsonb_build_object(
        'episode_id', ep.id,
        'eligible_count', v_count,
        'recommended_type', v_rec_type,
        'recommended_value', v_rec_val,
        'latest', v_latest,
        'best', v_best,
        'median', v_median,
        'source_result_ids', v_src_ids
      );
    end if;

    -- confirm_reference requires explicit confirm_recovery_baseline authority (P34).
    select eb.branch_id into v_branch_id
      from ams_private.enrolment_branches eb
      where eb.enrolment_id = ep.enrolment_id and eb.is_primary and eb.ends_at is null limit 1;
    if not ams_private.can_act(ep.organization_id, 'confirm_recovery_baseline', v_branch_id) then
      raise exception 'baseline_confirmation_authority_required' using errcode = 'PT403';
    end if;

    v_sel_type := coalesce(nullif(btrim(coalesce(payload->>'selected_type', '')), ''), v_rec_type);
    if v_sel_type not in ('latest','best','median','manual_override','recovery_only') then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    if v_sel_type = 'recovery_only' then
      v_conf_val := null;
    elsif v_sel_type = 'latest' then
      if v_count = 0 then raise exception 'no_compatible_pre_injury_results' using errcode = 'PT422'; end if;
      v_conf_val := v_latest;
    elsif v_sel_type = 'best' then
      if v_count = 0 then raise exception 'no_compatible_pre_injury_results' using errcode = 'PT422'; end if;
      v_conf_val := v_best;
    elsif v_sel_type = 'median' then
      if v_count < 3 then raise exception 'median_requires_three_results' using errcode = 'PT422'; end if;
      v_conf_val := v_median;
    elsif v_sel_type = 'manual_override' then
      if payload->>'manual_value' is null then
        raise exception 'validation_failed' using errcode = 'PT422';
      end if;
      v_conf_val := (payload->>'manual_value')::numeric;
    end if;

    v_override := nullif(btrim(coalesce(payload->>'override_reason', '')), '');
    if (v_sel_type <> v_rec_type or v_conf_val is distinct from v_rec_val) and v_override is null then
      raise exception 'override_reason_required' using errcode = 'PT422';
    end if;

    -- Lock episode to serialize revisions
    perform 1 from ams_private.injury_episodes where id = ep.id for update;

    select coalesce(max(revision_number), 0) into v_prev_rev
      from ams_private.recovery_references
      where episode_id = ep.id
        and protocol_code = v_proto
        and metric_code = v_metric
        and method = v_method;

    update ams_private.recovery_references
      set is_current = false
      where episode_id = ep.id
        and protocol_code = v_proto
        and metric_code = v_metric
        and method = v_method
        and is_current;

    insert into ams_private.recovery_references (
      organization_id, episode_id, athlete_id,
      protocol_code, metric_code, method,
      revision_number, is_current,
      selected_type, confirmed_value,
      recommended_type, recommended_value,
      source_result_ids, override_reason, confirmed_by, confirmed_at
    ) values (
      ep.organization_id, ep.id, ep.athlete_id,
      v_proto, v_metric, v_method,
      v_prev_rev + 1, true,
      v_sel_type, v_conf_val,
      v_rec_type, v_rec_val,
      v_src_ids, v_override, caller_id, ts
    ) returning id into v_ref_id;

    return jsonb_build_object(
      'reference_id', v_ref_id,
      'revision_number', v_prev_rev + 1,
      'selected_type', v_sel_type,
      'confirmed_value', v_conf_val,
      'recommended_type', v_rec_type,
      'recommended_value', v_rec_val,
      'override_reason', v_override
    );
  else
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;
end $$;

revoke all on function public.recovery_reference_command(jsonb) from public, anon;
grant execute on function public.recovery_reference_command(jsonb) to authenticated;
