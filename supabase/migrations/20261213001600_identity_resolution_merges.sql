-- Stage 4.2: Concurrent registration idempotency, automated duplicate detection,
-- provisional enrolments & attempts, disputed escalation, and two-person independent
-- merge and merge reversal (P12, P16, P18, P19).

create table ams_private.registration_receipts (
  organization_id uuid not null references ams_private.organizations(id),
  request_id uuid not null,
  fingerprint bytea not null,
  athlete_id uuid not null references ams_private.athletes(id),
  enrolment_id uuid not null references ams_private.enrolments(id),
  case_id uuid,
  identity_status text not null,
  primary key (organization_id, request_id)
);

create table ams_private.identity_cases (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ams_private.organizations(id),
  provisional_athlete_id uuid not null references ams_private.athletes(id),
  enrolment_id uuid not null references ams_private.enrolments(id),
  candidate_athlete_id uuid references ams_private.athletes(id),
  cross_organization boolean not null default false,
  status text not null default 'pending_review'
    check (status in ('pending_review','disputed','linked_existing','confirmed_new')),
  resolved_athlete_id uuid references ams_private.athletes(id),
  evidence_type text,
  decision_reason text,
  decided_by uuid references auth.users(id),
  decided_at timestamptz,
  created_at timestamptz not null default now()
);

-- Provisional attempts held pending until identity resolution (excluded from official reports & transfers).
create table ams_private.provisional_attempts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ams_private.organizations(id),
  enrolment_id uuid not null references ams_private.enrolments(id),
  athlete_id uuid not null references ams_private.athletes(id),
  metric_code text not null check (btrim(metric_code) <> ''),
  measured_value numeric not null,
  status text not null default 'pending' check (status in ('pending','linked')),
  recorded_by uuid not null references auth.users(id),
  recorded_at timestamptz not null default now()
);

-- Two-person independent merge and independent reversal (P19).
create table ams_private.athlete_merges (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ams_private.organizations(id),
  source_athlete_id uuid not null references ams_private.athletes(id),
  target_athlete_id uuid not null references ams_private.athletes(id),
  status text not null default 'pending_approval'
    check (status in ('pending_approval','approved','reversal_pending','reversed')),
  reason text not null check (btrim(reason) <> ''),
  requested_by uuid not null references auth.users(id),
  requested_at timestamptz not null default now(),
  approved_by uuid references auth.users(id),
  approved_at timestamptz,
  reversal_reason text,
  reversal_requested_by uuid references auth.users(id),
  reversal_requested_at timestamptz,
  reversal_approved_by uuid references auth.users(id),
  reversal_approved_at timestamptz,
  check (source_athlete_id <> target_athlete_id),
  check (approved_by is null or approved_by <> requested_by),
  check (reversal_approved_by is null or reversal_approved_by <> reversal_requested_by)
);

-- Exact snapshot of every enrolment/attempt re-pointed during a merge so reversal restores links cleanly.
create table ams_private.athlete_merge_links (
  merge_id uuid not null references ams_private.athlete_merges(id),
  record_kind text not null check (record_kind in ('enrolment','attempt')),
  record_id uuid not null,
  original_athlete_id uuid not null references ams_private.athletes(id),
  primary key (merge_id, record_kind, record_id)
);

alter table ams_private.registration_receipts enable row level security;
alter table ams_private.identity_cases enable row level security;
alter table ams_private.provisional_attempts enable row level security;
alter table ams_private.athlete_merges enable row level security;
alter table ams_private.athlete_merge_links enable row level security;
revoke all on ams_private.registration_receipts, ams_private.identity_cases,
  ams_private.provisional_attempts, ams_private.athlete_merges, ams_private.athlete_merge_links
  from public, anon, authenticated, service_role;

create function ams_private.is_sysadmin_aal2() returns boolean
language sql stable set search_path = '' as $$
  select ams_private.assured(null, true) and exists (
    select 1 from ams_private.platform_assignments p
      where p.user_id = auth.uid()
        and p.role = 'system_administrator'
        and p.revoked_at is null
        and p.starts_at <= statement_timestamp()
        and (p.ends_at is null or p.ends_at > statement_timestamp())
  )
$$;

create function public.identity_resolution_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  org uuid;
  req_id uuid;
  body_hash bytea := sha256(convert_to(coalesce(payload::text, ''), 'UTF8'));
  prior ams_private.registration_receipts;
  v_branch uuid;
  v_team uuid;
  v_given text;
  v_father text;
  v_grand text;
  v_dob date;
  v_photo text;
  v_photo_exc boolean;
  v_photo_reason text;
  v_cand uuid;
  v_cross boolean := false;
  v_athlete_id uuid;
  v_enrolment_id uuid;
  v_case_id uuid;
  v_ams text;
  v_qr uuid;
  c_row ams_private.identity_cases;
  m_row ams_private.athlete_merges;
  v_source uuid;
  v_target uuid;
  v_merge_id uuid;
  v_reason text;
  v_evidence text;
  v_metric text;
  v_val numeric;
  v_attempt_id uuid;
  ts timestamptz := clock_timestamp();
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'register_with_dedup' then
    begin
      org := (payload->>'organization_id')::uuid;
      req_id := (payload->>'request_id')::uuid;
      v_dob := (payload->>'date_of_birth')::date;
      v_branch := nullif(btrim(coalesce(payload->>'branch_id', '')), '')::uuid;
      v_team := nullif(btrim(coalesce(payload->>'team_id', '')), '')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_given := btrim(coalesce(payload->>'given_name', ''));
    v_father := btrim(coalesce(payload->>'father_name', ''));
    v_grand := btrim(coalesce(payload->>'grandfather_name', ''));
    v_photo := nullif(btrim(coalesce(payload->>'photo_ref', '')), '');
    v_photo_exc := coalesce((payload->>'photo_exception')::boolean, false);
    v_photo_reason := nullif(btrim(coalesce(payload->>'photo_exception_reason', '')), '');

    if org is null or req_id is null or v_given = '' or v_father = '' or v_grand = '' or v_dob is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if not ams_private.assured(org) then
      raise exception 'mfa_required' using errcode = 'PT403';
    end if;
    if v_branch is null then
      select o.default_branch_id into v_branch from ams_private.organizations o where o.id = org;
    end if;
    if v_branch is null or not ams_private.can_act(org, 'register_athletes', v_branch, null, v_team) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if v_photo is null then
      if not v_photo_exc or v_photo_reason is null then
        raise exception 'photo_required' using errcode = 'PT422';
      end if;
      if not ams_private.is_org_admin(org) then
        raise exception 'forbidden' using errcode = 'PT403';
      end if;
    end if;

    -- Serialize concurrent registrations for the same identity key and check idempotency receipt.
    perform pg_advisory_xact_lock(hashtextextended(lower(v_father) || '|' || lower(v_grand) || '|' || v_dob::text, 0));
    select * into prior from ams_private.registration_receipts
      where organization_id = org and request_id = req_id;
    if found then
      if prior.fingerprint <> body_hash then
        raise exception 'conflict' using errcode = 'PT409';
      end if;
      select a.ams_number into v_ams from ams_private.athletes a where a.id = prior.athlete_id;
      return jsonb_build_object(
        'athlete_id', prior.athlete_id,
        'enrolment_id', prior.enrolment_id,
        'ams_number', v_ams,
        'identity_status', prior.identity_status,
        'case_id', prior.case_id
      );
    end if;

    -- Detect exact match or spelling variant (same DOB + at least 2 of 3 name components).
    select a.id into v_cand
      from ams_private.athletes a
      where a.merged_into is null
        and a.date_of_birth = v_dob
        and (
          (lower(a.given_name) = lower(v_given) and lower(a.father_name) = lower(v_father))
          or (lower(a.father_name) = lower(v_father) and lower(a.grandfather_name) = lower(v_grand))
          or (lower(a.given_name) = lower(v_given) and lower(a.grandfather_name) = lower(v_grand))
        )
      order by a.created_at
      limit 1;

    if v_cand is not null then
      v_cross := not exists (
        select 1 from ams_private.enrolments e
          where e.athlete_id = v_cand and e.organization_id = org and e.status = 'active'
      );
      -- Suspected duplicate -> provisional enrolment with NO permanent AMS number (P16, P18).
      insert into ams_private.athletes (
        ams_number, given_name, father_name, grandfather_name,
        date_of_birth, identity_status, photo_ref,
        photo_exception_approved, photo_exception_reason, photo_exception_by, photo_exception_at
      ) values (
        null, v_given, v_father, v_grand,
        v_dob, 'pending_review', v_photo,
        (v_photo is null and v_photo_exc),
        case when v_photo is null and v_photo_exc then v_photo_reason else null end,
        case when v_photo is null and v_photo_exc then caller_id else null end,
        case when v_photo is null and v_photo_exc then ts else null end
      ) returning id into v_athlete_id;

      insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status, is_provisional, started_at)
        values (org, v_athlete_id, v_athlete_id, 'active', true, ts)
        returning id into v_enrolment_id;
      insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary, starts_at)
        values (org, v_enrolment_id, v_branch, true, ts);
      if v_team is not null then
        insert into ams_private.enrolment_teams (organization_id, enrolment_id, team_id)
          values (org, v_enrolment_id, v_team);
      end if;

      insert into ams_private.identity_cases (
        organization_id, provisional_athlete_id, enrolment_id,
        candidate_athlete_id, cross_organization, status
      ) values (
        org, v_athlete_id, v_enrolment_id,
        v_cand, v_cross, 'pending_review'
      ) returning id into v_case_id;

      insert into ams_private.registration_receipts
        values (org, req_id, body_hash, v_athlete_id, v_enrolment_id, v_case_id, 'pending_review');

      -- Never reveal candidate name, photo or organization when cross-organization (P17).
      return jsonb_build_object(
        'athlete_id', v_athlete_id,
        'enrolment_id', v_enrolment_id,
        'ams_number', null,
        'identity_status', 'pending_review',
        'case_id', v_case_id
      );
    end if;

    -- Routine automated verification without manual queue (P18).
    v_ams := ams_private.generate_ams_number();
    v_qr := gen_random_uuid();
    insert into ams_private.athletes (
      ams_number, qr_token_hash, given_name, father_name, grandfather_name,
      date_of_birth, identity_status, photo_ref,
      photo_exception_approved, photo_exception_reason, photo_exception_by, photo_exception_at
    ) values (
      v_ams, sha256(uuid_send(v_qr)), v_given, v_father, v_grand,
      v_dob, 'verified', v_photo,
      (v_photo is null and v_photo_exc),
      case when v_photo is null and v_photo_exc then v_photo_reason else null end,
      case when v_photo is null and v_photo_exc then caller_id else null end,
      case when v_photo is null and v_photo_exc then ts else null end
    ) returning id into v_athlete_id;

    insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status, is_provisional, started_at)
      values (org, v_athlete_id, v_athlete_id, 'active', false, ts)
      returning id into v_enrolment_id;
    insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary, starts_at)
      values (org, v_enrolment_id, v_branch, true, ts);
    if v_team is not null then
      insert into ams_private.enrolment_teams (organization_id, enrolment_id, team_id)
        values (org, v_enrolment_id, v_team);
    end if;

    insert into ams_private.registration_receipts
      values (org, req_id, body_hash, v_athlete_id, v_enrolment_id, null, 'verified');

    return jsonb_build_object(
      'athlete_id', v_athlete_id,
      'enrolment_id', v_enrolment_id,
      'ams_number', v_ams,
      'identity_status', 'verified',
      'case_id', null
    );

  elsif op = 'record_provisional_attempt' then
    begin
      v_enrolment_id := (payload->>'enrolment_id')::uuid;
      v_val := (payload->>'measured_value')::numeric;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_metric := btrim(coalesce(payload->>'metric_code', ''));
    if v_enrolment_id is null or v_metric = '' or v_val is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    select e.organization_id, e.athlete_id into org, v_athlete_id
      from ams_private.enrolments e where e.id = v_enrolment_id and e.status = 'active';
    if not found then
      raise exception 'not_found' using errcode = 'PT404';
    end if;
    if not ams_private.assured(org) or not ams_private.can_view_enrolment(v_enrolment_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    insert into ams_private.provisional_attempts (organization_id, enrolment_id, athlete_id, metric_code, measured_value, status, recorded_by)
      values (org, v_enrolment_id, v_athlete_id, v_metric, v_val, 'pending', caller_id)
      returning id into v_attempt_id;
    return jsonb_build_object('attempt_id', v_attempt_id, 'status', 'pending');

  elsif op in ('resolve_link_existing', 'resolve_confirm_new', 'dispute_case') then
    begin
      v_case_id := (payload->>'case_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_reason := nullif(btrim(coalesce(payload->>'reason', '')), '');
    v_evidence := nullif(btrim(coalesce(payload->>'evidence_type', '')), '');
    if v_case_id is null or v_reason is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    select * into c_row from ams_private.identity_cases where id = v_case_id for update;
    if not found then
      raise exception 'not_found' using errcode = 'PT404';
    end if;

    -- Disputed cases require System Administrator (AAL2); local pending cases allow Org Admin or SysAdmin.
    if c_row.status = 'disputed' or c_row.cross_organization then
      if op = 'dispute_case' then
        if not (ams_private.is_org_admin(c_row.organization_id) or ams_private.is_sysadmin_aal2()) then
          raise exception 'forbidden' using errcode = 'PT403';
        end if;
      elsif not ams_private.is_sysadmin_aal2() then
        raise exception 'forbidden' using errcode = 'PT403';
      end if;
    else
      if not ams_private.assured(c_row.organization_id) or not ams_private.is_org_admin(c_row.organization_id) then
        raise exception 'forbidden' using errcode = 'PT403';
      end if;
    end if;

    -- Idempotent retry if already resolved.
    if c_row.status in ('linked_existing', 'confirmed_new') then
      select a.ams_number into v_ams from ams_private.athletes a where a.id = c_row.resolved_athlete_id;
      return jsonb_build_object(
        'case_id', c_row.id, 'status', c_row.status,
        'resolved_athlete_id', c_row.resolved_athlete_id, 'ams_number', v_ams
      );
    end if;

    if op = 'dispute_case' then
      update ams_private.identity_cases
        set status = 'disputed', decision_reason = v_reason, decided_by = caller_id, decided_at = ts
        where id = c_row.id;
      update ams_private.athletes set identity_status = 'disputed'
        where id = c_row.provisional_athlete_id;
      return jsonb_build_object('case_id', c_row.id, 'status', 'disputed');

    elsif op = 'resolve_link_existing' then
      if c_row.candidate_athlete_id is null then
        raise exception 'validation_failed' using errcode = 'PT422';
      end if;
      -- Reuse confirmed existing identity and preserve all provisional attempts once (P16).
      update ams_private.enrolments
        set athlete_id = c_row.candidate_athlete_id,
            athlete_ref = c_row.candidate_athlete_id,
            is_provisional = false
        where id = c_row.enrolment_id;
      update ams_private.provisional_attempts
        set athlete_id = c_row.candidate_athlete_id, status = 'linked'
        where enrolment_id = c_row.enrolment_id;
      update ams_private.athletes
        set merged_into = c_row.candidate_athlete_id
        where id = c_row.provisional_athlete_id;
      update ams_private.identity_cases
        set status = 'linked_existing',
            resolved_athlete_id = c_row.candidate_athlete_id,
            evidence_type = v_evidence,
            decision_reason = v_reason,
            decided_by = caller_id,
            decided_at = ts
        where id = c_row.id;
      select a.ams_number into v_ams from ams_private.athletes a where a.id = c_row.candidate_athlete_id;
      return jsonb_build_object(
        'case_id', c_row.id, 'status', 'linked_existing',
        'resolved_athlete_id', c_row.candidate_athlete_id, 'ams_number', v_ams
      );

    elsif op = 'resolve_confirm_new' then
      v_ams := ams_private.generate_ams_number();
      v_qr := gen_random_uuid();
      update ams_private.athletes
        set ams_number = v_ams,
            qr_token_hash = sha256(uuid_send(v_qr)),
            identity_status = 'verified'
        where id = c_row.provisional_athlete_id;
      update ams_private.enrolments set is_provisional = false where id = c_row.enrolment_id;
      update ams_private.provisional_attempts set status = 'linked' where enrolment_id = c_row.enrolment_id;
      update ams_private.identity_cases
        set status = 'confirmed_new',
            resolved_athlete_id = c_row.provisional_athlete_id,
            evidence_type = v_evidence,
            decision_reason = v_reason,
            decided_by = caller_id,
            decided_at = ts
        where id = c_row.id;
      return jsonb_build_object(
        'case_id', c_row.id, 'status', 'confirmed_new',
        'resolved_athlete_id', c_row.provisional_athlete_id, 'ams_number', v_ams
      );
    end if;

  elsif op = 'request_merge' then
    begin
      org := (payload->>'organization_id')::uuid;
      v_source := (payload->>'source_athlete_id')::uuid;
      v_target := (payload->>'target_athlete_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_reason := nullif(btrim(coalesce(payload->>'reason', '')), '');
    if org is null or v_source is null or v_target is null or v_source = v_target or v_reason is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if not ams_private.assured(org) or not ams_private.is_org_admin(org) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    insert into ams_private.athlete_merges (organization_id, source_athlete_id, target_athlete_id, reason, requested_by)
      values (org, v_source, v_target, v_reason, caller_id)
      returning id into v_merge_id;
    return jsonb_build_object('merge_id', v_merge_id, 'status', 'pending_approval');

  elsif op = 'approve_merge' then
    begin
      v_merge_id := (payload->>'merge_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select * into m_row from ams_private.athlete_merges where id = v_merge_id for update;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if not ams_private.assured(m_row.organization_id) or not ams_private.is_org_admin(m_row.organization_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    -- P19: reject self-approval.
    if not ams_private.independent_approver(m_row.requested_by, caller_id) then
      raise exception 'self_approval_forbidden' using errcode = 'PT403';
    end if;
    if m_row.status = 'approved' then
      return jsonb_build_object('merge_id', m_row.id, 'status', 'approved');
    end if;
    if m_row.status <> 'pending_approval' then
      raise exception 'conflict' using errcode = 'PT409';
    end if;

    -- Snapshot original record links before re-pointing so reversal is lossless (P19).
    insert into ams_private.athlete_merge_links (merge_id, record_kind, record_id, original_athlete_id)
      select m_row.id, 'enrolment', e.id, e.athlete_id
        from ams_private.enrolments e where e.athlete_id = m_row.source_athlete_id
      on conflict do nothing;
    insert into ams_private.athlete_merge_links (merge_id, record_kind, record_id, original_athlete_id)
      select m_row.id, 'attempt', p.id, p.athlete_id
        from ams_private.provisional_attempts p where p.athlete_id = m_row.source_athlete_id
      on conflict do nothing;

    update ams_private.enrolments set athlete_id = m_row.target_athlete_id, athlete_ref = m_row.target_athlete_id
      where athlete_id = m_row.source_athlete_id;
    update ams_private.provisional_attempts set athlete_id = m_row.target_athlete_id
      where athlete_id = m_row.source_athlete_id;
    update ams_private.athletes set merged_into = m_row.target_athlete_id
      where id = m_row.source_athlete_id;
    update ams_private.athlete_merges
      set status = 'approved', approved_by = caller_id, approved_at = ts
      where id = m_row.id;

    return jsonb_build_object('merge_id', m_row.id, 'status', 'approved');

  elsif op = 'request_merge_reversal' then
    begin
      v_merge_id := (payload->>'merge_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_reason := nullif(btrim(coalesce(payload->>'reason', '')), '');
    if v_merge_id is null or v_reason is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    select * into m_row from ams_private.athlete_merges where id = v_merge_id for update;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if not ams_private.assured(m_row.organization_id) or not ams_private.is_org_admin(m_row.organization_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if m_row.status <> 'approved' then
      raise exception 'conflict' using errcode = 'PT409';
    end if;
    update ams_private.athlete_merges
      set status = 'reversal_pending', reversal_reason = v_reason,
          reversal_requested_by = caller_id, reversal_requested_at = ts
      where id = m_row.id;
    return jsonb_build_object('merge_id', m_row.id, 'status', 'reversal_pending');

  elsif op = 'approve_merge_reversal' then
    begin
      v_merge_id := (payload->>'merge_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select * into m_row from ams_private.athlete_merges where id = v_merge_id for update;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if not ams_private.assured(m_row.organization_id) or not ams_private.is_org_admin(m_row.organization_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if not ams_private.independent_approver(m_row.reversal_requested_by, caller_id) then
      raise exception 'self_approval_forbidden' using errcode = 'PT403';
    end if;
    if m_row.status = 'reversed' then
      return jsonb_build_object('merge_id', m_row.id, 'status', 'reversed');
    end if;
    if m_row.status <> 'reversal_pending' then
      raise exception 'conflict' using errcode = 'PT409';
    end if;

    -- Restore original record links without losing any enrolments or attempts (P19).
    update ams_private.athletes set merged_into = null where id = m_row.source_athlete_id;
    update ams_private.enrolments e
      set athlete_id = l.original_athlete_id, athlete_ref = l.original_athlete_id
      from ams_private.athlete_merge_links l
      where l.merge_id = m_row.id and l.record_kind = 'enrolment' and e.id = l.record_id;
    update ams_private.provisional_attempts p
      set athlete_id = l.original_athlete_id
      from ams_private.athlete_merge_links l
      where l.merge_id = m_row.id and l.record_kind = 'attempt' and p.id = l.record_id;
    update ams_private.athlete_merges
      set status = 'reversed', reversal_approved_by = caller_id, reversal_approved_at = ts
      where id = m_row.id;

    return jsonb_build_object('merge_id', m_row.id, 'status', 'reversed');
  end if;

  raise exception 'validation_failed' using errcode = 'PT422';
end $$;

revoke all on function ams_private.is_sysadmin_aal2() from public, anon, authenticated, service_role;
revoke all on function public.identity_resolution_command(jsonb) from public, anon;
grant execute on function public.identity_resolution_command(jsonb) to authenticated;
