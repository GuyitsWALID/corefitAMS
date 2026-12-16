-- Stage 9.2 SQL tests: operational telemetry PII rejection and AAL2 summary access (P07, P50, P51).
savepoint stage9_2;

select pg_temp.check_access(not has_function_privilege('anon', 'public.operational_telemetry_command(jsonb)', 'execute'));
select pg_temp.check_access(has_function_privilege('authenticated', 'public.operational_telemetry_command(jsonb)', 'execute'));

insert into auth.users (id, email, email_confirmed_at) values (gen_random_uuid(), 's92-sys@example.invalid', now()) returning id as s92_sys \gset
insert into auth.sessions (id, user_id) values (:'s92_sys', :'s92_sys');
insert into auth.mfa_factors (user_id, status, factor_type) values (:'s92_sys', 'verified', 'totp');
insert into ams_private.platform_assignments (user_id, role) values (:'s92_sys', 'system_administrator');

set local role authenticated;
select set_config('request.jwt.claim.sub', :'s92_sys', true);
select set_config('test.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', true);

do $$
declare
  rec jsonb;
  sum jsonb;
begin
  -- Reject PII fields in telemetry payload
  begin
    perform public.operational_telemetry_command(jsonb_build_object(
      'operation', 'record_metric',
      'metric_kind', 'station_write_latency_ms',
      'duration_ms', 12.5,
      'email', 'leak@example.invalid'
    ));
    raise exception 'PII in telemetry should be rejected';
  exception when sqlstate 'PT422' then null; end;

  rec := public.operational_telemetry_command(jsonb_build_object(
    'operation', 'record_metric',
    'metric_kind', 'station_write_latency_ms',
    'duration_ms', 18.4,
    'item_count', 20,
    'outcome', 'ok'
  ));
  assert rec->>'outcome' = 'ok';

  sum := public.operational_telemetry_command(jsonb_build_object(
    'operation', 'summarize_metrics',
    'metric_kind', 'station_write_latency_ms'
  ));
  assert (sum->'summaries'->0->>'samples')::int >= 1;
end $$;

reset role;
rollback to savepoint stage9_2;
release savepoint stage9_2;
