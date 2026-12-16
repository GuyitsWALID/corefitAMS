-- Stage 4.3: Append-only versioned consent/assent by purpose, photo replacement
-- workflow, investigation evidence holds, and verified ID purge (P42, P43, P71).

create table ams_private.consent_records (
  id bigint generated always as identity primary key,
  organization_id uuid not null references ams_private.organizations(id),
  athlete_id uuid not null references ams_private.athletes(id),
  purpose text not null check (purpose in (
    'registration','assessment','identification_photo','recovery_data','cross_org_sharing','optional_media'
  )),
  status text not null check (status in ('pending','granted','declined','expired','withdrawn')),
  method text not null check (method in ('in_person_guardian','adult_athlete_self')),
  authorized_by_name text not null check (btrim(authorized_by_name) <> ''),
  wording_version text not null check (btrim(wording_version) <> ''),
  recorded_by uuid not null references auth.users(id),
  decided_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz,
  reason text,
  check (expires_at is null or expires_at > decided_at)
);

create index consent_latest_idx on ams_private.consent_records (organization_id, athlete_id, purpose, id desc);

create table ams_private.evidence_files (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ams_private.organizations(id),
  athlete_id uuid not null references ams_private.athletes(id),
  evidence_kind text not null check (evidence_kind in ('profile_photo','school_id','government_id')),
  file_ref text check (file_ref is null or btrim(file_ref) <> ''),
  is_current boolean not null default false,
  verification_status text not null default 'pending' check (verification_status in ('pending','verified','rejected')),
  verification_method text,
  verified_by uuid references auth.users(id),
  verified_at timestamptz,
  hold_active boolean not null default false,
  hold_basis text,
  hold_placed_by uuid references auth.users(id),
  hold_placed_at timestamptz,
  hold_released_by uuid references auth.users(id),
  hold_released_at timestamptz,
  purged_at timestamptz,
  created_at timestamptz not null default now(),
  check (not hold_active or btrim(coalesce(hold_basis, '')) <> '')
);

create table ams_private.photo_replacements (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ams_private.organizations(id),
  athlete_id uuid not null references ams_private.athletes(id),
  previous_file_id uuid references ams_private.evidence_files(id),
  proposed_file_ref text not null check (btrim(proposed_file_ref) <> ''),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  requested_by uuid not null references auth.users(id),
  requested_at timestamptz not null default now(),
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  review_reason text
);

create table ams_private.evidence_cleanup_queue (
  id bigint generated always as identity primary key,
  evidence_file_id uuid not null unique references ams_private.evidence_files(id),
  file_ref text not null,
  reason text not null,
  status text not null default 'queued' check (status in ('queued','purged')),
  queued_at timestamptz not null default clock_timestamp(),
  purged_at timestamptz
);

alter table ams_private.consent_records enable row level security;
alter table ams_private.evidence_files enable row level security;
alter table ams_private.photo_replacements enable row level security;
alter table ams_private.evidence_cleanup_queue enable row level security;
revoke all on ams_private.consent_records, ams_private.evidence_files,
  ams_private.photo_replacements, ams_private.evidence_cleanup_queue
  from public, anon, authenticated, service_role;

-- Returns true iff the latest consent record for (org, athlete, purpose) is granted and not expired.
create function ams_private.has_active_consent(org uuid, p_athlete uuid, p_purpose text) returns boolean
language sql stable set search_path = '' as $$
  select coalesce((
    select (c.status = 'granted' and (c.expires_at is null or c.expires_at > statement_timestamp()))
      from ams_private.consent_records c
      where c.organization_id = org and c.athlete_id = p_athlete and c.purpose = p_purpose
      order by c.id desc
      limit 1
  ), false)
$$;

create function public.consent_evidence_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  org uuid;
  v_athlete uuid;
  v_purpose text;
  v_status text;
  v_method text;
  v_auth_name text;
  v_version text;
  v_expires timestamptz;
  v_reason text;
  v_consent_id bigint;
  v_file_id uuid;
  v_repl_id uuid;
  v_kind text;
  v_ref text;
  v_new_file_id uuid;
  repl ams_private.photo_replacements;
  ev ams_private.evidence_files;
  ts timestamptz := clock_timestamp();
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'record_consent' then
    begin
      org := (payload->>'organization_id')::uuid;
      v_athlete := (payload->>'athlete_id')::uuid;
      v_expires := nullif(btrim(coalesce(payload->>'expires_at', '')), '')::timestamptz;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_purpose := btrim(coalesce(payload->>'purpose', ''));
    v_status := btrim(coalesce(payload->>'status', ''));
    v_method := btrim(coalesce(payload->>'method', ''));
    v_auth_name := btrim(coalesce(payload->>'authorized_by_name', ''));
    v_version := btrim(coalesce(payload->>'wording_version', ''));
    v_reason := nullif(btrim(coalesce(payload->>'reason', '')), '');

    if org is null or v_athlete is null or v_auth_name = '' or v_version = ''
       or v_purpose not in ('registration','assessment','identification_photo','recovery_data','cross_org_sharing','optional_media')
       or v_status not in ('pending','granted','declined','expired','withdrawn')
       or v_method not in ('in_person_guardian','adult_athlete_self') then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if not ams_private.assured(org) or not ams_private.scope_permitted(org) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if not exists (
      select 1 from ams_private.enrolments e
        where e.organization_id = org and e.athlete_id = v_athlete and e.status = 'active'
          and ams_private.can_view_enrolment(e.id)
    ) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    insert into ams_private.consent_records (
      organization_id, athlete_id, purpose, status, method,
      authorized_by_name, wording_version, recorded_by, decided_at, expires_at, reason
    ) values (
      org, v_athlete, v_purpose, v_status, v_method,
      v_auth_name, v_version, caller_id, ts, v_expires, v_reason
    ) returning id into v_consent_id;

    return jsonb_build_object(
      'consent_id', v_consent_id,
      'purpose', v_purpose,
      'status', v_status,
      'assessment_allowed', ams_private.has_active_consent(org, v_athlete, 'assessment')
    );

  elsif op = 'check_consent' then
    begin
      org := (payload->>'organization_id')::uuid;
      v_athlete := (payload->>'athlete_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_purpose := btrim(coalesce(payload->>'purpose', 'assessment'));
    if not ams_private.assured(org) or not ams_private.scope_permitted(org) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    return jsonb_build_object(
      'purpose', v_purpose,
      'active', ams_private.has_active_consent(org, v_athlete, v_purpose),
      'history_count', (select count(*)::int from ams_private.consent_records c
                          where c.organization_id = org and c.athlete_id = v_athlete and c.purpose = v_purpose)
    );

  elsif op = 'register_evidence' then
    begin
      org := (payload->>'organization_id')::uuid;
      v_athlete := (payload->>'athlete_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_kind := btrim(coalesce(payload->>'evidence_kind', ''));
    v_ref := btrim(coalesce(payload->>'file_ref', ''));
    if org is null or v_athlete is null or v_ref = ''
       or v_kind not in ('profile_photo','school_id','government_id') then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if not ams_private.assured(org) or not ams_private.is_org_admin(org) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    insert into ams_private.evidence_files (organization_id, athlete_id, evidence_kind, file_ref, is_current)
      values (org, v_athlete, v_kind, v_ref, (v_kind = 'profile_photo'))
      returning id into v_file_id;
    return jsonb_build_object('evidence_file_id', v_file_id, 'evidence_kind', v_kind);

  elsif op = 'request_photo_replacement' then
    begin
      org := (payload->>'organization_id')::uuid;
      v_athlete := (payload->>'athlete_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_ref := btrim(coalesce(payload->>'proposed_file_ref', ''));
    if org is null or v_athlete is null or v_ref = '' then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if not ams_private.assured(org) or not ams_private.scope_permitted(org) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    select ef.id into v_file_id from ams_private.evidence_files ef
      where ef.organization_id = org and ef.athlete_id = v_athlete
        and ef.evidence_kind = 'profile_photo' and ef.is_current
      order by ef.created_at desc limit 1;
    -- Pending replacement leaves athletes.photo_ref unchanged (P71).
    insert into ams_private.photo_replacements (
      organization_id, athlete_id, previous_file_id, proposed_file_ref, requested_by
    ) values (
      org, v_athlete, v_file_id, v_ref, caller_id
    ) returning id into v_repl_id;
    return jsonb_build_object('replacement_id', v_repl_id, 'status', 'pending');

  elsif op in ('approve_photo_replacement', 'reject_photo_replacement') then
    begin
      v_repl_id := (payload->>'replacement_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select * into repl from ams_private.photo_replacements where id = v_repl_id for update;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if not ams_private.assured(repl.organization_id) or not ams_private.is_org_admin(repl.organization_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if repl.status <> 'pending' then
      raise exception 'conflict' using errcode = 'PT409';
    end if;

    if op = 'reject_photo_replacement' then
      update ams_private.photo_replacements
        set status = 'rejected', reviewed_by = caller_id, reviewed_at = ts,
            review_reason = nullif(btrim(coalesce(payload->>'reason', '')), '')
        where id = repl.id;
      return jsonb_build_object('replacement_id', repl.id, 'status', 'rejected');
    end if;

    -- Approve: switch current photo atomically; queue previous for deletion unless under hold (P71).
    insert into ams_private.evidence_files (
      organization_id, athlete_id, evidence_kind, file_ref, is_current, verification_status, verified_by, verified_at
    ) values (
      repl.organization_id, repl.athlete_id, 'profile_photo', repl.proposed_file_ref,
      true, 'verified', caller_id, ts
    ) returning id into v_new_file_id;

    update ams_private.athletes set photo_ref = repl.proposed_file_ref where id = repl.athlete_id;

    if repl.previous_file_id is not null then
      select * into ev from ams_private.evidence_files where id = repl.previous_file_id for update;
      update ams_private.evidence_files set is_current = false where id = ev.id;
      if not ev.hold_active and ev.file_ref is not null then
        insert into ams_private.evidence_cleanup_queue (evidence_file_id, file_ref, reason)
          values (ev.id, ev.file_ref, 'photo_replaced')
          on conflict (evidence_file_id) do nothing;
      end if;
    end if;

    update ams_private.photo_replacements
      set status = 'approved', reviewed_by = caller_id, reviewed_at = ts
      where id = repl.id;

    return jsonb_build_object('replacement_id', repl.id, 'status', 'approved', 'new_file_id', v_new_file_id);

  elsif op in ('place_evidence_hold', 'release_evidence_hold') then
    begin
      v_file_id := (payload->>'evidence_file_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select * into ev from ams_private.evidence_files where id = v_file_id for update;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if not ams_private.assured(ev.organization_id) or not ams_private.is_org_admin(ev.organization_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    if op = 'place_evidence_hold' then
      v_reason := btrim(coalesce(payload->>'basis', ''));
      if v_reason = '' then raise exception 'validation_failed' using errcode = 'PT422'; end if;
      update ams_private.evidence_files
        set hold_active = true, hold_basis = v_reason, hold_placed_by = caller_id, hold_placed_at = ts
        where id = ev.id;
      return jsonb_build_object('evidence_file_id', ev.id, 'hold_active', true);
    else
      update ams_private.evidence_files
        set hold_active = false, hold_released_by = caller_id, hold_released_at = ts
        where id = ev.id;
      -- If superseded photo or verified ID, queue cleanup on hold release (P71).
      if not ev.is_current and ev.file_ref is not null then
        insert into ams_private.evidence_cleanup_queue (evidence_file_id, file_ref, reason)
          values (ev.id, ev.file_ref, 'hold_released')
          on conflict (evidence_file_id) do nothing;
      end if;
      return jsonb_build_object('evidence_file_id', ev.id, 'hold_active', false);
    end if;

  elsif op = 'verify_and_purge_id' then
    begin
      v_file_id := (payload->>'evidence_file_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_method := btrim(coalesce(payload->>'verification_method', 'in_person_visual'));
    select * into ev from ams_private.evidence_files where id = v_file_id for update;
    if not found or ev.evidence_kind not in ('school_id','government_id') then
      raise exception 'not_found' using errcode = 'PT404';
    end if;
    if not ams_private.assured(ev.organization_id) or not ams_private.is_org_admin(ev.organization_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    -- Purge file_ref while retaining verification status, date, method, and audit metadata (P71).
    if ev.file_ref is not null then
      insert into ams_private.evidence_cleanup_queue (evidence_file_id, file_ref, reason, status, purged_at)
        values (ev.id, ev.file_ref, 'verified_id_purge', 'purged', ts)
        on conflict (evidence_file_id) do update set status = 'purged', purged_at = ts;
    end if;
    update ams_private.evidence_files
      set verification_status = 'verified',
          verification_method = v_method,
          verified_by = caller_id,
          verified_at = ts,
          file_ref = null,
          purged_at = ts
      where id = ev.id;
    return jsonb_build_object(
      'evidence_file_id', ev.id,
      'evidence_kind', ev.evidence_kind,
      'verification_status', 'verified',
      'verification_method', v_method,
      'purged', true
    );
  end if;

  raise exception 'validation_failed' using errcode = 'PT422';
end $$;

revoke all on function ams_private.has_active_consent(uuid, uuid, text)
  from public, anon, authenticated, service_role;
revoke all on function public.consent_evidence_command(jsonb) from public, anon;
grant execute on function public.consent_evidence_command(jsonb) to authenticated;
