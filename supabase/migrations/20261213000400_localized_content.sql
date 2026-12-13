-- A date is a civil day. Calendar conversion belongs at the input/display
-- boundary. Keep translation lookup independent of the protocol identifier.
create function ams_private.localized_content(protocol_id uuid, calendar_day date,
  translations jsonb, locale text) returns jsonb
language sql immutable strict set search_path=''
as $$
  select jsonb_build_object('protocol_id',protocol_id,'calendar_day',calendar_day,
    'instructions',coalesce(nullif(translations->>locale,''),translations->>'en'))
$$;
revoke all on function ams_private.localized_content from public,anon,authenticated,service_role;
