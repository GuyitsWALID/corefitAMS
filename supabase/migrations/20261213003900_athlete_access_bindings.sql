-- Stage 10.1: Phase 2 athlete/guardian person-to-athlete access bindings,
-- sibling isolation, explicit verification (no automatic birthday access),
-- and verified adult transition revoking obsolete guardian grants (P79).

create table ams_private.athlete_access_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ams_private.organizations(id),
  athlete_id uuid not null references ams_private.athletes(id),
  requester_user_id uuid not null references auth.users(id),
  binding_role text not null check (binding_role in ('guardian','adult_athlete')),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  verification_note text,
  decided_by uuid references auth.users(id),
  decided_at timestamptz,
  created_at timestamptz not null default clock_timestamp()
);

create table ams_private.athlete_access_bindings (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ams_private.organizations(id),
  athlete_id uuid not null references ams_private.athletes(id),
  user_id uuid not null references auth.users(id),
  binding_role text not null check (binding_role in ('guardian','adult_athlete')),
  request_id uuid references ams_private.athlete_access_requests(id),
  verified_by uuid not null references auth.users(id),
  verified_at timestamptz not null default clock_timestamp(),
  revoked_at timestamptz,
  revoked_by uuid references auth.users(id),
  revocation_reason text
);

create unique index one_active_athlete_binding_per_user
  on ams_private.athlete_access_bindings (organization_id, athlete_id, user_id)
  where revoked_at is null;

alter table ams_private.athlete_access_requests enable row level security;
alter table ams_private.athlete_access_bindings enable row level security;
revoke all on ams_private.athlete_access_requests, ams_private.athlete_access_bindings
  from public, anon, authenticated, service_role;

create function public.athlete_access_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  v_org_id uuid;
  v_ath_id uuid;
  v_req_id uuid;
  v_bind_id uuid;
  v_role text;
  v_decision text;
  v_note text;
  v_as_of date;
  v_dob date;
  v_revoked_guardians integer := 0;
  req ams_private.athlete_access_requests;
  bind ams_private.athlete_access_bindings;
  ts timestamptz := clock_timestamp();
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'request_binding' then
    if not ams_private.assured() then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    begin
      v_org_id := (payload->>'organization_id')::uuid;
      v_ath_id := (payload->>'athlete_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_role := btrim(coalesce(payload->>'binding_role', ''));
    if v_org_id is null or v_ath_id is null or v_role not in ('guardian','adult_athlete') then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if not exists (
      select 1 from ams_private.enrolments e
       where e.organization_id = v_org_id and e.athlete_id = v_ath_id and e.status = 'active'
    ) then
      raise exception 'not_found' using errcode = 'PT404';
    end if;

    insert into ams_private.athlete_access_requests (
      organization_id, athlete_id, requester_user_id, binding_role, status
    ) values (
      v_org_id, v_ath_id, caller_id, v_role, 'pending'
    ) returning id into v_req_id;

    return jsonb_build_object('request_id', v_req_id, 'status', 'pending');

  elsif op = 'decide_request' then
    begin
      v_req_id := (payload->>'request_id')::uuid;
      v_as_of := coalesce(nullif(btrim(coalesce(payload->>'as_of_date', '')), '')::date, (ts at time zone 'UTC')::date);
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_decision := btrim(coalesce(payload->>'decision', ''));
    v_note := nullif(btrim(coalesce(payload->>'verification_note', '')), '');
    if v_req_id is null or v_decision not in ('approved','rejected') or v_note is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    select * into req from ams_private.athlete_access_requests where id = v_req_id for update;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if not ams_private.assured(req.organization_id) or not ams_private.is_org_admin(req.organization_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if req.status <> 'pending' then
      raise exception 'request_already_decided' using errcode = 'PT409';
    end if;

    if v_decision = 'rejected' then
      update ams_private.athlete_access_requests
         set status = 'rejected', verification_note = v_note, decided_by = caller_id, decided_at = ts
       where id = req.id;
      return jsonb_build_object('request_id', req.id, 'status', 'rejected', 'binding_id', null);
    end if;

    -- Approved: if adult_athlete, verify age >= 18 and revoke obsolete guardian bindings (P79).
    if req.binding_role = 'adult_athlete' then
      select date_of_birth into v_dob from ams_private.athletes where id = req.athlete_id;
      if extract(year from age(v_as_of, v_dob))::int < 18 then
        raise exception 'athlete_not_adult' using errcode = 'PT422';
      end if;

      update ams_private.athlete_access_bindings
         set revoked_at = ts,
             revoked_by = caller_id,
             revocation_reason = 'adult_transition_verified'
       where organization_id = req.organization_id
         and athlete_id = req.athlete_id
         and binding_role = 'guardian'
         and revoked_at is null;
      get diagnostics v_revoked_guardians = row_count;
    end if;

    update ams_private.athlete_access_requests
       set status = 'approved', verification_note = v_note, decided_by = caller_id, decided_at = ts
     where id = req.id;

    insert into ams_private.athlete_access_bindings (
      organization_id, athlete_id, user_id, binding_role, request_id, verified_by, verified_at
    ) values (
      req.organization_id, req.athlete_id, req.requester_user_id, req.binding_role, req.id, caller_id, ts
    ) returning id into v_bind_id;

    return jsonb_build_object(
      'request_id', req.id,
      'status', 'approved',
      'binding_id', v_bind_id,
      'binding_role', req.binding_role,
      'revoked_guardian_bindings', v_revoked_guardians
    );

  elsif op = 'revoke_binding' then
    begin
      v_bind_id := (payload->>'binding_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select * into bind from ams_private.athlete_access_bindings where id = v_bind_id for update;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if not ams_private.assured(bind.organization_id) or not ams_private.is_org_admin(bind.organization_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    update ams_private.athlete_access_bindings
       set revoked_at = coalesce(revoked_at, ts),
           revoked_by = coalesce(revoked_by, caller_id),
           revocation_reason = coalesce(revocation_reason, nullif(btrim(coalesce(payload->>'reason', '')), ''), 'revoked_by_admin')
     where id = bind.id;

    return jsonb_build_object('binding_id', bind.id, 'revoked', true);

  elsif op = 'get_my_athlete_view' then
    if not ams_private.assured() then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    begin
      v_org_id := (payload->>'organization_id')::uuid;
      v_ath_id := (payload->>'athlete_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if v_org_id is null or v_ath_id is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    select * into bind
      from ams_private.athlete_access_bindings
     where organization_id = v_org_id
       and athlete_id = v_ath_id
       and user_id = caller_id
       and revoked_at is null;
    if not found then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    return jsonb_build_object(
      'binding_role', bind.binding_role,
      'athlete', (
        select jsonb_build_object(
          'athlete_id', a.id,
          'ams_number', a.ams_number,
          'given_name', a.given_name,
          'father_name', a.father_name,
          'date_of_birth', a.date_of_birth
        )
        from ams_private.athletes a where a.id = v_ath_id
      ),
      'results', coalesce((
        select jsonb_agg(jsonb_build_object(
          'assessment_date', r.assessment_date,
          'protocol_code', r.protocol_code,
          'metric_code', r.metric_code,
          'measured_value', r.measured_value,
          'unit', r.unit
        ) order by r.assessment_date desc, r.id desc)
        from ams_private.performance_results r
        where r.organization_id = v_org_id and r.athlete_id = v_ath_id
          and r.verified and not r.is_reversed
      ), '[]'::jsonb)
    );
  else
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;
end $$;

revoke all on function public.athlete_access_command(jsonb) from public, anon;
grant execute on function public.athlete_access_command(jsonb) to authenticated;
