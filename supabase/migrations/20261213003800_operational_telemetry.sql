-- Stage 9.2: Operational telemetry table and command using operational identifiers
-- only (zero PII), supporting concurrent station write & import load measurement
-- and operational health checks (P07, P50, P51, P78).

create table ams_private.operational_metrics (
  id bigint generated always as identity primary key,
  metric_kind text not null check (metric_kind in (
    'station_write_latency_ms',
    'import_batch_latency_ms',
    'sync_replay_latency_ms',
    'backup_verification',
    'rollback_rehearsal',
    'health_check'
  )),
  organization_id uuid references ams_private.organizations(id),
  correlation_id uuid not null default gen_random_uuid(),
  duration_ms numeric not null check (duration_ms >= 0),
  item_count integer not null default 1 check (item_count >= 0),
  outcome text not null check (outcome in ('ok','degraded','failed')),
  recorded_by uuid references auth.users(id),
  recorded_at timestamptz not null default clock_timestamp()
);

create index operational_metrics_kind_idx
  on ams_private.operational_metrics (metric_kind, recorded_at desc);

alter table ams_private.operational_metrics enable row level security;
revoke all on ams_private.operational_metrics from public, anon, authenticated, service_role;

create function public.operational_telemetry_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  v_org_id uuid;
  v_corr_id uuid;
  v_kind text;
  v_dur numeric;
  v_cnt integer;
  v_out text;
  v_id bigint;
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  -- Reject any PII keys in operational telemetry payloads (P07, P50, P51)
  if payload ?| array['given_name','father_name','email','date_of_birth','phone','restricted_details','athlete_name'] then
    raise exception 'pii_not_permitted_in_telemetry' using errcode = 'PT422';
  end if;

  if op = 'record_metric' then
    begin
      v_org_id := nullif(btrim(coalesce(payload->>'organization_id', '')), '')::uuid;
      v_corr_id := coalesce(nullif(btrim(coalesce(payload->>'correlation_id', '')), '')::uuid, gen_random_uuid());
      v_dur := (payload->>'duration_ms')::numeric;
      v_cnt := coalesce((payload->>'item_count')::integer, 1);
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_kind := btrim(coalesce(payload->>'metric_kind', ''));
    v_out := coalesce(nullif(btrim(coalesce(payload->>'outcome', '')), ''), 'ok');

    if not (ams_private.is_sysadmin_aal2() or (v_org_id is not null and ams_private.assured(v_org_id) and ams_private.is_org_admin(v_org_id))) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    insert into ams_private.operational_metrics (
      metric_kind, organization_id, correlation_id, duration_ms, item_count, outcome, recorded_by
    ) values (
      v_kind, v_org_id, v_corr_id, v_dur, v_cnt, v_out, caller_id
    ) returning id into v_id;

    return jsonb_build_object(
      'metric_id', v_id,
      'metric_kind', v_kind,
      'correlation_id', v_corr_id,
      'outcome', v_out
    );

  elsif op = 'summarize_metrics' then
    if not ams_private.is_sysadmin_aal2() then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    v_kind := nullif(btrim(coalesce(payload->>'metric_kind', '')), '');

    return jsonb_build_object(
      'summaries', coalesce((
        select jsonb_agg(jsonb_build_object(
          'metric_kind', s.metric_kind,
          'samples', s.cnt,
          'p50_ms', s.p50,
          'p95_ms', s.p95,
          'max_ms', s.mx,
          'total_items', s.items,
          'failures', s.fails
        ) order by s.metric_kind)
        from (
          select metric_kind,
                 count(*)::int as cnt,
                 round((percentile_cont(0.50) within group (order by duration_ms))::numeric, 2) as p50,
                 round((percentile_cont(0.95) within group (order by duration_ms))::numeric, 2) as p95,
                 round(max(duration_ms)::numeric, 2) as mx,
                 sum(item_count)::int as items,
                 count(*) filter (where outcome = 'failed')::int as fails
            from ams_private.operational_metrics
           where v_kind is null or metric_kind = v_kind
           group by metric_kind
        ) s
      ), '[]'::jsonb)
    );
  else
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;
end $$;

revoke all on function public.operational_telemetry_command(jsonb) from public, anon;
grant execute on function public.operational_telemetry_command(jsonb) to authenticated;
