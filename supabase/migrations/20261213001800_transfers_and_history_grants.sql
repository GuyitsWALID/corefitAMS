-- Stage 4.4: Coordinated transfers, configurable 72h response period with 24h/48h
-- reminders and escalation, enrolment-bound history grants, and P83 original-date
-- delayed verification history (P13, P44, P46, P47, P69, P83).

create table ams_private.platform_settings (
  id integer primary key default 1 check (id = 1),
  transfer_response_hours integer not null default 72 check (transfer_response_hours between 24 and 336),
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now()
);

insert into ams_private.platform_settings (id, transfer_response_hours) values (1, 72)
on conflict (id) do nothing;

create table ams_private.history_grants (
  id uuid primary key default gen_random_uuid(),
  athlete_id uuid not null references ams_private.athletes(id),
  receiving_organization_id uuid not null references ams_private.organizations(id),
  receiving_enrolment_id uuid not null unique references ams_private.enrolments(id),
  cutoff_at timestamptz not null,
  status text not null default 'active' check (status in ('active','expired')),
  granted_at timestamptz not null default clock_timestamp(),
  expired_at timestamptz
);

create table ams_private.transfer_requests (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null unique,
  athlete_id uuid not null references ams_private.athletes(id),
  from_organization_id uuid references ams_private.organizations(id),
  from_enrolment_id uuid references ams_private.enrolments(id),
  to_organization_id uuid not null references ams_private.organizations(id),
  to_branch_id uuid not null,
  kind text not null default 'transfer' check (kind in ('transfer','additional_enrolment')),
  status text not null default 'pending'
    check (status in ('pending','disputed','escalated','approved','rejected')),
  notified_at timestamptz not null default clock_timestamp(),
  deadline_at timestamptz not null,
  reminder_24_sent_at timestamptz,
  reminder_48_sent_at timestamptz,
  escalated_at timestamptz,
  dispute_reason text,
  supplementary_flags jsonb not null default '{}'::jsonb,
  receiving_enrolment_id uuid references ams_private.enrolments(id),
  history_grant_id uuid references ams_private.history_grants(id),
  requested_by uuid not null references auth.users(id),
  decided_by uuid references auth.users(id),
  decided_at timestamptz,
  foreign key (to_organization_id, to_branch_id) references ams_private.branches (organization_id, id),
  check (kind = 'additional_enrolment' or (from_organization_id is not null and from_enrolment_id is not null)),
  check (from_organization_id is distinct from to_organization_id)
);

create table ams_private.transfer_events (
  id bigint generated always as identity primary key,
  transfer_id uuid not null references ams_private.transfer_requests(id),
  event text not null check (event in ('requested','reminder_24h','reminder_48h','disputed','escalated','approved','rejected')),
  actor uuid references auth.users(id),
  detail text,
  occurred_at timestamptz not null default clock_timestamp()
);

-- Verified performance results table used for transfer history (P13, P69, P83) and extended in Stages 4.6 & 5/6.
create table ams_private.performance_results (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ams_private.organizations(id),
  athlete_id uuid not null references ams_private.athletes(id),
  enrolment_id uuid not null references ams_private.enrolments(id),
  assessment_date date not null,
  protocol_code text not null check (btrim(protocol_code) <> ''),
  protocol_version text not null default '1.0',
  metric_code text not null check (btrim(metric_code) <> ''),
  measured_value numeric not null,
  unit text not null check (btrim(unit) <> ''),
  method text not null default 'standard',
  source_kind text not null default 'event' check (source_kind in ('event','historical_import')),
  verified boolean not null default false,
  verified_at timestamptz,
  is_reversed boolean not null default false,
  private_note text,
  created_at timestamptz not null default now()
);

create index perf_results_athlete_date_idx on ams_private.performance_results (athlete_id, assessment_date)
  where verified and not is_reversed;

alter table ams_private.platform_settings enable row level security;
alter table ams_private.history_grants enable row level security;
alter table ams_private.transfer_requests enable row level security;
alter table ams_private.transfer_events enable row level security;
alter table ams_private.performance_results enable row level security;
revoke all on ams_private.platform_settings, ams_private.history_grants,
  ams_private.transfer_requests, ams_private.transfer_events, ams_private.performance_results
  from public, anon, authenticated, service_role;

-- Process due 24h/48h reminders and 72h (configurable) escalations without granting access on silence (P46).
create function ams_private.process_transfer_timers(now_ts timestamptz default clock_timestamp())
returns jsonb
language plpgsql set search_path = '' as $$
declare
  r24 integer := 0;
  r48 integer := 0;
  esc integer := 0;
  tr ams_private.transfer_requests;
begin
  for tr in
    select * from ams_private.transfer_requests
      where status = 'pending'
      for update skip locked
  loop
    if now_ts >= tr.deadline_at then
      update ams_private.transfer_requests
        set status = 'escalated', escalated_at = now_ts
        where id = tr.id;
      insert into ams_private.transfer_events (transfer_id, event, detail, occurred_at)
        values (tr.id, 'escalated', 'response_deadline_elapsed', now_ts);
      esc := esc + 1;
    else
      if tr.reminder_24_sent_at is null and now_ts >= tr.notified_at + interval '24 hours' then
        update ams_private.transfer_requests set reminder_24_sent_at = now_ts where id = tr.id;
        insert into ams_private.transfer_events (transfer_id, event, occurred_at)
          values (tr.id, 'reminder_24h', now_ts);
        r24 := r24 + 1;
      end if;
      if tr.reminder_48_sent_at is null and now_ts >= tr.notified_at + interval '48 hours' then
        update ams_private.transfer_requests set reminder_48_sent_at = now_ts where id = tr.id;
        insert into ams_private.transfer_events (transfer_id, event, occurred_at)
          values (tr.id, 'reminder_48h', now_ts);
        r48 := r48 + 1;
      end if;
    end if;
  end loop;
  return jsonb_build_object('reminders_24h', r24, 'reminders_48h', r48, 'escalated', esc);
end $$;

create function public.transfer_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  req_id uuid;
  v_athlete uuid;
  v_from_org uuid;
  v_from_enr uuid;
  v_to_org uuid;
  v_to_branch uuid;
  v_kind text;
  v_tr_id uuid;
  v_enr_id uuid;
  v_grant_id uuid;
  v_hours integer;
  v_reason text;
  v_now timestamptz;
  tr ams_private.transfer_requests;
  enr ams_private.enrolments;
  ts timestamptz := clock_timestamp();
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'set_response_period' then
    if not ams_private.is_sysadmin_aal2() then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    v_hours := (payload->>'hours')::integer;
    if v_hours is null or v_hours < 24 or v_hours > 336 then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    update ams_private.platform_settings
      set transfer_response_hours = v_hours, updated_by = caller_id, updated_at = ts
      where id = 1;
    return jsonb_build_object('transfer_response_hours', v_hours);

  elsif op = 'request_transfer' then
    begin
      req_id := (payload->>'request_id')::uuid;
      v_athlete := (payload->>'athlete_id')::uuid;
      v_to_org := (payload->>'to_organization_id')::uuid;
      v_to_branch := nullif(btrim(coalesce(payload->>'to_branch_id', '')), '')::uuid;
      v_from_enr := nullif(btrim(coalesce(payload->>'from_enrolment_id', '')), '')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_kind := coalesce(nullif(btrim(coalesce(payload->>'kind', '')), ''), 'transfer');
    if req_id is null or v_athlete is null or v_to_org is null
       or v_kind not in ('transfer','additional_enrolment') then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if not ams_private.assured(v_to_org) or not ams_private.is_org_admin(v_to_org) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    -- Idempotent retry never restarts the response clock (P44).
    select * into tr from ams_private.transfer_requests where request_id = req_id;
    if found then
      return jsonb_build_object(
        'transfer_id', tr.id, 'status', tr.status, 'deadline_at', tr.deadline_at,
        'receiving_enrolment_id', tr.receiving_enrolment_id, 'history_grant_id', tr.history_grant_id
      );
    end if;

    -- P44: Record applicable athlete/guardian cross_org_sharing consent BEFORE notifying outgoing admin.
    if not ams_private.has_active_consent(v_to_org, v_athlete, 'cross_org_sharing') then
      raise exception 'sharing_consent_required' using errcode = 'PT422';
    end if;

    if v_to_branch is null then
      select o.default_branch_id into v_to_branch from ams_private.organizations o where o.id = v_to_org;
    end if;
    if v_kind = 'transfer' then
      if v_from_enr is null then
        raise exception 'validation_failed' using errcode = 'PT422';
      end if;
      select e.organization_id into v_from_org
        from ams_private.enrolments e
        where e.id = v_from_enr and e.athlete_id = v_athlete and e.status = 'active';
      if not found then
        raise exception 'not_found' using errcode = 'PT404';
      end if;
    end if;

    select transfer_response_hours into v_hours from ams_private.platform_settings where id = 1;

    insert into ams_private.transfer_requests (
      request_id, athlete_id, from_organization_id, from_enrolment_id,
      to_organization_id, to_branch_id, kind, status, notified_at, deadline_at,
      supplementary_flags, requested_by
    ) values (
      req_id, v_athlete, v_from_org, v_from_enr,
      v_to_org, v_to_branch, v_kind, 'pending', ts, ts + make_interval(hours => v_hours),
      coalesce(payload->'supplementary_flags', '{}'::jsonb), caller_id
    ) returning * into tr;

    insert into ams_private.transfer_events (transfer_id, event, actor, occurred_at)
      values (tr.id, 'requested', caller_id, ts);

    return jsonb_build_object(
      'transfer_id', tr.id, 'status', tr.status, 'deadline_at', tr.deadline_at
    );

  elsif op in ('approve_transfer', 'reject_transfer', 'dispute_transfer') then
    begin
      v_tr_id := (payload->>'transfer_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select * into tr from ams_private.transfer_requests where id = v_tr_id for update;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;

    -- Outgoing org admin handles pending transfers; System Admin (AAL2) handles disputed/escalated or additional enrolments.
    if tr.status in ('disputed', 'escalated') or tr.kind = 'additional_enrolment' then
      if not ams_private.is_sysadmin_aal2() then
        raise exception 'forbidden' using errcode = 'PT403';
      end if;
    else
      if not ((ams_private.assured(tr.from_organization_id) and ams_private.is_org_admin(tr.from_organization_id))
              or ams_private.is_sysadmin_aal2()) then
        raise exception 'forbidden' using errcode = 'PT403';
      end if;
    end if;

    -- Idempotent replay on already approved transfer (P44).
    if op = 'approve_transfer' and tr.status = 'approved' then
      return jsonb_build_object(
        'transfer_id', tr.id, 'status', 'approved',
        'receiving_enrolment_id', tr.receiving_enrolment_id,
        'history_grant_id', tr.history_grant_id
      );
    end if;
    if tr.status in ('approved', 'rejected') then
      raise exception 'conflict' using errcode = 'PT409';
    end if;

    if op = 'dispute_transfer' then
      v_reason := btrim(coalesce(payload->>'reason', ''));
      if v_reason = '' then raise exception 'validation_failed' using errcode = 'PT422'; end if;
      update ams_private.transfer_requests
        set status = 'disputed', dispute_reason = v_reason, escalated_at = ts
        where id = tr.id;
      insert into ams_private.transfer_events (transfer_id, event, actor, detail, occurred_at)
        values (tr.id, 'disputed', caller_id, v_reason, ts);
      return jsonb_build_object('transfer_id', tr.id, 'status', 'disputed');

    elsif op = 'reject_transfer' then
      v_reason := nullif(btrim(coalesce(payload->>'reason', '')), '');
      update ams_private.transfer_requests
        set status = 'rejected', dispute_reason = coalesce(v_reason, dispute_reason),
            decided_by = caller_id, decided_at = ts
        where id = tr.id;
      insert into ams_private.transfer_events (transfer_id, event, actor, detail, occurred_at)
        values (tr.id, 'rejected', caller_id, v_reason, ts);
      return jsonb_build_object('transfer_id', tr.id, 'status', 'rejected');

    elsif op = 'approve_transfer' then
      -- Platform escalation can NEVER override missing consent (P44).
      if not ams_private.has_active_consent(tr.to_organization_id, tr.athlete_id, 'cross_org_sharing') then
        raise exception 'sharing_consent_required' using errcode = 'PT422';
      end if;

      -- Create or reuse active receiving enrolment + primary branch atomically.
      select e.id into v_enr_id from ams_private.enrolments e
        where e.organization_id = tr.to_organization_id and e.athlete_id = tr.athlete_id and e.status = 'active'
        limit 1;
      if v_enr_id is null then
        insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status, started_at)
          values (tr.to_organization_id, tr.athlete_id, tr.athlete_id, 'active', ts)
          returning id into v_enr_id;
        insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary, starts_at)
          values (tr.to_organization_id, v_enr_id, tr.to_branch_id, true, ts);
      end if;

      -- A transfer closes ONLY the departing enrolment; other active enrolments stay active (P13, P69).
      if tr.kind = 'transfer' and tr.from_enrolment_id is not null then
        update ams_private.enrolments
          set status = 'ended', ended_at = ts
          where id = tr.from_enrolment_id and status = 'active';
        update ams_private.history_grants
          set status = 'expired', expired_at = ts
          where receiving_enrolment_id = tr.from_enrolment_id and status = 'active';
      end if;

      -- Bind history grant to the receiving enrolment with cutoff = approval timestamp (P69, P83).
      insert into ams_private.history_grants (athlete_id, receiving_organization_id, receiving_enrolment_id, cutoff_at, status, granted_at)
        values (tr.athlete_id, tr.to_organization_id, v_enr_id, ts, 'active', ts)
        on conflict (receiving_enrolment_id) do update set receiving_enrolment_id = excluded.receiving_enrolment_id
        returning id into v_grant_id;

      update ams_private.transfer_requests
        set status = 'approved', decided_by = caller_id, decided_at = ts,
            receiving_enrolment_id = v_enr_id, history_grant_id = v_grant_id
        where id = tr.id;

      insert into ams_private.transfer_events (transfer_id, event, actor, occurred_at)
        values (tr.id, 'approved', caller_id, ts);

      return jsonb_build_object(
        'transfer_id', tr.id, 'status', 'approved',
        'receiving_enrolment_id', v_enr_id, 'history_grant_id', v_grant_id
      );
    end if;

  elsif op = 'end_enrolment' then
    begin
      v_enr_id := (payload->>'enrolment_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select * into enr from ams_private.enrolments where id = v_enr_id for update;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if not ams_private.assured(enr.organization_id) or not ams_private.is_org_admin(enr.organization_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    -- Close enrolment and expire its incoming history grants atomically (P47, P69).
    update ams_private.enrolments set status = 'ended', ended_at = ts
      where id = enr.id and status = 'active';
    update ams_private.history_grants set status = 'expired', expired_at = ts
      where receiving_enrolment_id = enr.id and status = 'active';
    return jsonb_build_object('enrolment_id', enr.id, 'status', 'ended');

  elsif op = 'get_authorized_history' then
    begin
      v_to_org := (payload->>'organization_id')::uuid;
      v_athlete := (payload->>'athlete_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if v_to_org is null or v_athlete is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if not ams_private.assured(v_to_org) or not ams_private.scope_permitted(v_to_org) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    -- P13, P69, P83: own org results + authorized prior verified results with original assessment_date <= grant cutoff.
    -- Excludes private_note, identity evidence, unverified/reversed results, and subsequent former-org tests.
    return jsonb_build_object('results', coalesce((
      select jsonb_agg(jsonb_build_object(
        'result_id', r.id,
        'source_organization_id', r.organization_id,
        'assessment_date', r.assessment_date,
        'protocol_code', r.protocol_code,
        'protocol_version', r.protocol_version,
        'metric_code', r.metric_code,
        'measured_value', r.measured_value,
        'unit', r.unit,
        'method', r.method,
        'source_kind', r.source_kind,
        'verified_at', r.verified_at
      ) order by r.assessment_date, r.id)
      from ams_private.performance_results r
      where r.athlete_id = v_athlete
        and r.verified
        and not r.is_reversed
        and (
          (r.organization_id = v_to_org and exists (
            select 1 from ams_private.enrolments e
              where e.id = r.enrolment_id and e.organization_id = v_to_org
          ))
          or exists (
            select 1
              from ams_private.history_grants g
              join ams_private.enrolments e on e.id = g.receiving_enrolment_id
              where g.athlete_id = v_athlete
                and g.receiving_organization_id = v_to_org
                and g.status = 'active'
                and e.status = 'active'
                and ams_private.can_view_enrolment(e.id)
                and ams_private.has_active_consent(v_to_org, v_athlete, 'cross_org_sharing')
                and r.assessment_date <= (g.cutoff_at at time zone 'UTC')::date
          )
        )
    ), '[]'::jsonb));
  end if;

  raise exception 'validation_failed' using errcode = 'PT422';
end $$;

revoke all on function ams_private.process_transfer_timers(timestamptz)
  from public, anon, authenticated, service_role;
revoke all on function public.transfer_command(jsonb) from public, anon;
grant execute on function public.transfer_command(jsonb) to authenticated;
