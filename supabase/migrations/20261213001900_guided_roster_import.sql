-- Stage 4.5: Guided roster import staging, per-row identity/scope validation,
-- partial confirmation, independent correction, and retry receipts (P60, P61, P62).

create table ams_private.roster_import_batches (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ams_private.organizations(id),
  request_id uuid not null,
  source_calendar text not null default 'gregorian' check (source_calendar in ('gregorian','ethiopian')),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default clock_timestamp(),
  unique (organization_id, request_id)
);

create table ams_private.roster_import_rows (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references ams_private.roster_import_batches(id),
  organization_id uuid not null references ams_private.organizations(id),
  row_number integer not null,
  given_name text,
  father_name text,
  grandfather_name text,
  date_of_birth date,
  branch_id uuid,
  team_id uuid,
  sport_code text not null default 'football',
  photo_ref text,
  photo_exception boolean not null default false,
  consent_recorded boolean not null default false,
  validation_status text not null check (validation_status in ('ready','possible_match','incomplete','invalid','confirmed')),
  validation_reason text,
  athlete_id uuid references ams_private.athletes(id),
  enrolment_id uuid references ams_private.enrolments(id),
  unique (batch_id, row_number)
);

create table ams_private.roster_import_receipts (
  organization_id uuid not null references ams_private.organizations(id),
  batch_id uuid not null references ams_private.roster_import_batches(id),
  confirm_request_id uuid not null,
  confirmed_count integer not null,
  skipped_count integer not null,
  actor uuid not null references auth.users(id),
  confirmed_at timestamptz not null default clock_timestamp(),
  primary key (organization_id, batch_id, confirm_request_id)
);

alter table ams_private.roster_import_batches enable row level security;
alter table ams_private.roster_import_rows enable row level security;
alter table ams_private.roster_import_receipts enable row level security;
revoke all on ams_private.roster_import_batches, ams_private.roster_import_rows, ams_private.roster_import_receipts
  from public, anon, authenticated, service_role;

create function ams_private.is_formula_cell(val text) returns boolean
language sql immutable set search_path = '' as $$
  select val is not null and left(ltrim(val), 1) in ('=', '+', '-', '@')
$$;

create function ams_private.classify_roster_row(
  p_org uuid,
  p_batch uuid,
  p_row_num integer,
  p_given text,
  p_father text,
  p_grand text,
  p_dob date,
  p_branch uuid,
  p_team uuid,
  p_sport text,
  p_photo text,
  p_photo_exc boolean,
  p_consent boolean,
  out v_status text,
  out v_reason text
) returns record
language plpgsql stable set search_path = '' as $$
begin
  -- Reject spreadsheet formula injection in mapped text fields (P62 / BACKEND.md).
  if ams_private.is_formula_cell(p_given) or ams_private.is_formula_cell(p_father) or ams_private.is_formula_cell(p_grand) then
    v_status := 'invalid'; v_reason := 'formula_rejected'; return;
  end if;
  if btrim(coalesce(p_given, '')) = '' or btrim(coalesce(p_father, '')) = ''
     or btrim(coalesce(p_grand, '')) = '' or p_dob is null then
    v_status := 'invalid'; v_reason := 'missing_identity_fields'; return;
  end if;
  if lower(btrim(coalesce(p_sport, 'football'))) <> 'football' then
    v_status := 'invalid'; v_reason := 'sport_unavailable'; return;
  end if;
  if p_branch is null or not ams_private.can_act(p_org, 'register_athletes', p_branch, null, p_team) then
    v_status := 'invalid'; v_reason := 'unauthorized_scope'; return;
  end if;

  -- Check duplicate within the same staged batch OR against existing registry without exposing other rosters (P62).
  if exists (
    select 1 from ams_private.roster_import_rows r
      where r.batch_id = p_batch and r.row_number < p_row_num
        and r.date_of_birth = p_dob
        and lower(r.given_name) = lower(btrim(p_given))
        and lower(r.father_name) = lower(btrim(p_father))
        and lower(r.grandfather_name) = lower(btrim(p_grand))
  ) or exists (
    select 1 from ams_private.athletes a
      where a.merged_into is null
        and a.date_of_birth = p_dob
        and lower(a.given_name) = lower(btrim(p_given))
        and lower(a.father_name) = lower(btrim(p_father))
  ) then
    v_status := 'possible_match'; v_reason := 'possible_duplicate'; return;
  end if;

  -- Require consent and photo (or org-admin-approved exception) before activation (P62).
  if not coalesce(p_consent, false) or (nullif(btrim(coalesce(p_photo, '')), '') is null and not coalesce(p_photo_exc, false)) then
    v_status := 'incomplete'; v_reason := 'missing_consent_or_photo'; return;
  end if;
  if nullif(btrim(coalesce(p_photo, '')), '') is null and coalesce(p_photo_exc, false) and not ams_private.is_org_admin(p_org) then
    v_status := 'incomplete'; v_reason := 'photo_exception_requires_admin'; return;
  end if;

  v_status := 'ready'; v_reason := null;
end $$;

create function public.roster_import_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  org uuid;
  req_id uuid;
  v_batch_id uuid;
  v_row_id uuid;
  v_cal text;
  v_def_branch uuid;
  rec jsonb;
  idx integer := 0;
  v_given text;
  v_father text;
  v_grand text;
  v_dob date;
  v_branch uuid;
  v_team uuid;
  v_sport text;
  v_photo text;
  v_photo_exc boolean;
  v_consent boolean;
  cls record;
  prior ams_private.roster_import_receipts;
  r_row ams_private.roster_import_rows;
  v_athlete_id uuid;
  v_enrolment_id uuid;
  v_confirmed integer := 0;
  v_skipped integer := 0;
  ts timestamptz := clock_timestamp();
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'stage_batch' then
    begin
      org := (payload->>'organization_id')::uuid;
      req_id := (payload->>'request_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_cal := coalesce(nullif(btrim(coalesce(payload->>'source_calendar', '')), ''), 'gregorian');
    if org is null or req_id is null or v_cal not in ('gregorian','ethiopian')
       or payload->'rows' is null or jsonb_typeof(payload->'rows') <> 'array' then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if not ams_private.assured(org) or not ams_private.scope_permitted(org) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    select id into v_batch_id from ams_private.roster_import_batches
      where organization_id = org and request_id = req_id;
    if not found then
      insert into ams_private.roster_import_batches (organization_id, request_id, source_calendar, created_by)
        values (org, req_id, v_cal, caller_id)
        returning id into v_batch_id;

      select default_branch_id into v_def_branch from ams_private.organizations where id = org;

      for rec in select jsonb_array_elements(payload->'rows') loop
        idx := idx + 1;
        v_given := btrim(coalesce(rec->>'given_name', ''));
        v_father := btrim(coalesce(rec->>'father_name', ''));
        v_grand := btrim(coalesce(rec->>'grandfather_name', ''));
        v_sport := coalesce(nullif(btrim(coalesce(rec->>'sport_code', '')), ''), 'football');
        v_photo := nullif(btrim(coalesce(rec->>'photo_ref', '')), '');
        v_photo_exc := coalesce((rec->>'photo_exception')::boolean, false);
        v_consent := coalesce((rec->>'consent_recorded')::boolean, false);
        begin
          v_dob := nullif(btrim(coalesce(rec->>'date_of_birth', '')), '')::date;
        exception when invalid_text_representation then
          v_dob := null;
        end;
        begin
          v_branch := coalesce(nullif(btrim(coalesce(rec->>'branch_id', '')), '')::uuid, v_def_branch);
          v_team := nullif(btrim(coalesce(rec->>'team_id', '')), '')::uuid;
        exception when invalid_text_representation then
          v_branch := null; v_team := null;
        end;

        select * into cls from ams_private.classify_roster_row(
          org, v_batch_id, idx, v_given, v_father, v_grand, v_dob,
          v_branch, v_team, v_sport, v_photo, v_photo_exc, v_consent
        );

        insert into ams_private.roster_import_rows (
          batch_id, organization_id, row_number, given_name, father_name, grandfather_name,
          date_of_birth, branch_id, team_id, sport_code, photo_ref, photo_exception, consent_recorded,
          validation_status, validation_reason
        ) values (
          v_batch_id, org, idx, v_given, v_father, v_grand,
          v_dob, v_branch, v_team, v_sport, v_photo, v_photo_exc, v_consent,
          cls.v_status, cls.v_reason
        );
      end loop;
    end if;

    -- Preview/staging NEVER creates athletes or enrolments (P60).
    return jsonb_build_object(
      'batch_id', v_batch_id,
      'counts', jsonb_build_object(
        'ready', (select count(*)::int from ams_private.roster_import_rows where batch_id = v_batch_id and validation_status = 'ready'),
        'possible_match', (select count(*)::int from ams_private.roster_import_rows where batch_id = v_batch_id and validation_status = 'possible_match'),
        'incomplete', (select count(*)::int from ams_private.roster_import_rows where batch_id = v_batch_id and validation_status = 'incomplete'),
        'invalid', (select count(*)::int from ams_private.roster_import_rows where batch_id = v_batch_id and validation_status = 'invalid'),
        'confirmed', (select count(*)::int from ams_private.roster_import_rows where batch_id = v_batch_id and validation_status = 'confirmed')
      )
    );

  elsif op = 'confirm_ready_rows' then
    begin
      v_batch_id := (payload->>'batch_id')::uuid;
      req_id := (payload->>'confirm_request_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if v_batch_id is null or req_id is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    select organization_id into org from ams_private.roster_import_batches where id = v_batch_id for update;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if not ams_private.assured(org) or not ams_private.scope_permitted(org) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    -- Return prior receipt on retry without duplicating identities or enrolments (P61).
    select * into prior from ams_private.roster_import_receipts
      where organization_id = org and batch_id = v_batch_id and confirm_request_id = req_id;
    if found then
      return jsonb_build_object(
        'batch_id', v_batch_id,
        'confirmed_count', prior.confirmed_count,
        'skipped_count', prior.skipped_count,
        'replayed', true
      );
    end if;

    for r_row in
      select * from ams_private.roster_import_rows
        where batch_id = v_batch_id and validation_status = 'ready'
        order by row_number
        for update
    loop
      -- Recheck scope and identity at confirmation time (P62).
      if not ams_private.can_act(org, 'register_athletes', r_row.branch_id, null, r_row.team_id) then
        update ams_private.roster_import_rows
          set validation_status = 'invalid', validation_reason = 'unauthorized_scope'
          where id = r_row.id;
        v_skipped := v_skipped + 1;
        continue;
      end if;
      if exists (
        select 1 from ams_private.athletes a
          where a.merged_into is null and a.date_of_birth = r_row.date_of_birth
            and lower(a.given_name) = lower(r_row.given_name)
            and lower(a.father_name) = lower(r_row.father_name)
      ) then
        update ams_private.roster_import_rows
          set validation_status = 'possible_match', validation_reason = 'possible_duplicate'
          where id = r_row.id;
        v_skipped := v_skipped + 1;
        continue;
      end if;

      -- Importing a row NEVER creates a transfer or history_grant (P62).
      insert into ams_private.athletes (
        ams_number, qr_token_hash, given_name, father_name, grandfather_name,
        date_of_birth, identity_status, photo_ref,
        photo_exception_approved, photo_exception_reason, photo_exception_by, photo_exception_at
      ) values (
        ams_private.generate_ams_number(), sha256(uuid_send(gen_random_uuid())),
        r_row.given_name, r_row.father_name, r_row.grandfather_name,
        r_row.date_of_birth, 'verified', r_row.photo_ref,
        (r_row.photo_ref is null and r_row.photo_exception),
        case when r_row.photo_ref is null and r_row.photo_exception then 'Approved during roster import' else null end,
        case when r_row.photo_ref is null and r_row.photo_exception then caller_id else null end,
        case when r_row.photo_ref is null and r_row.photo_exception then ts else null end
      ) returning id into v_athlete_id;

      insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status, started_at)
        values (org, v_athlete_id, v_athlete_id, 'active', ts)
        returning id into v_enrolment_id;
      insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary, starts_at)
        values (org, v_enrolment_id, r_row.branch_id, true, ts);
      if r_row.team_id is not null then
        insert into ams_private.enrolment_teams (organization_id, enrolment_id, team_id)
          values (org, v_enrolment_id, r_row.team_id);
      end if;

      update ams_private.roster_import_rows
        set validation_status = 'confirmed', athlete_id = v_athlete_id, enrolment_id = v_enrolment_id
        where id = r_row.id;
      v_confirmed := v_confirmed + 1;
    end loop;

    insert into ams_private.roster_import_receipts (
      organization_id, batch_id, confirm_request_id, confirmed_count, skipped_count, actor, confirmed_at
    ) values (org, v_batch_id, req_id, v_confirmed, v_skipped, caller_id, ts);

    return jsonb_build_object(
      'batch_id', v_batch_id,
      'confirmed_count', v_confirmed,
      'skipped_count', v_skipped,
      'replayed', false
    );

  elsif op = 'correct_row' then
    begin
      v_row_id := (payload->>'row_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select * into r_row from ams_private.roster_import_rows where id = v_row_id for update;
    if not found or r_row.validation_status = 'confirmed' then
      raise exception 'not_found' using errcode = 'PT404';
    end if;
    if not ams_private.assured(r_row.organization_id) or not ams_private.scope_permitted(r_row.organization_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    v_photo := coalesce(nullif(btrim(coalesce(payload->>'photo_ref', '')), ''), r_row.photo_ref);
    v_consent := coalesce((payload->>'consent_recorded')::boolean, r_row.consent_recorded);
    select * into cls from ams_private.classify_roster_row(
      r_row.organization_id, r_row.batch_id, r_row.row_number,
      r_row.given_name, r_row.father_name, r_row.grandfather_name, r_row.date_of_birth,
      r_row.branch_id, r_row.team_id, r_row.sport_code, v_photo, r_row.photo_exception, v_consent
    );

    update ams_private.roster_import_rows
      set photo_ref = v_photo, consent_recorded = v_consent,
          validation_status = cls.v_status, validation_reason = cls.v_reason
      where id = r_row.id;

    return jsonb_build_object('row_id', r_row.id, 'validation_status', cls.v_status, 'validation_reason', cls.v_reason);
  end if;

  raise exception 'validation_failed' using errcode = 'PT422';
end $$;

revoke all on function
  ams_private.is_formula_cell(text),
  ams_private.classify_roster_row(uuid, uuid, integer, text, text, text, date, uuid, uuid, text, text, boolean, boolean)
from public, anon, authenticated, service_role;

revoke all on function public.roster_import_command(jsonb) from public, anon;
grant execute on function public.roster_import_command(jsonb) to authenticated;
