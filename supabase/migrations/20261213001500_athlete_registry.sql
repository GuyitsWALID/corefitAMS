-- Stage 4.1: Universal athlete registry, three-part names, photo/exception policy,
-- scoped roster browsing, and private AMS number / QR resolution (P01, P15, P17).

create table ams_private.athletes (
  id uuid primary key default gen_random_uuid(),
  ams_number text unique check (ams_number is null or btrim(ams_number) <> ''),
  qr_token_hash bytea unique check (qr_token_hash is null or octet_length(qr_token_hash) = 32),
  given_name text not null check (btrim(given_name) <> ''),
  father_name text not null check (btrim(father_name) <> ''),
  grandfather_name text not null check (btrim(grandfather_name) <> ''),
  date_of_birth date not null,
  identity_status text not null default 'verified'
    check (identity_status in ('unverified','pending_review','verified','disputed')),
  photo_ref text check (photo_ref is null or btrim(photo_ref) <> ''),
  photo_exception_approved boolean not null default false,
  photo_exception_reason text,
  photo_exception_by uuid references auth.users(id),
  photo_exception_at timestamptz,
  merged_into uuid references ams_private.athletes(id),
  created_at timestamptz not null default now(),
  check (identity_status <> 'verified' or ams_number is not null),
  check (identity_status <> 'verified' or photo_ref is not null or photo_exception_approved),
  check (not photo_exception_approved or (btrim(coalesce(photo_exception_reason, '')) <> '' and photo_exception_by is not null))
);

create index athletes_name_dob_idx on ams_private.athletes (
  lower(given_name), lower(father_name), lower(grandfather_name), date_of_birth
);

alter table ams_private.enrolments
  add column athlete_id uuid references ams_private.athletes(id),
  add column is_provisional boolean not null default false;

create index enrolments_athlete_org_idx on ams_private.enrolments (athlete_id, organization_id)
  where status = 'active';

create table ams_private.enrolment_teams (
  organization_id uuid not null,
  enrolment_id uuid not null,
  team_id uuid not null,
  assigned_at timestamptz not null default now(),
  primary key (organization_id, enrolment_id, team_id),
  foreign key (organization_id, enrolment_id) references ams_private.enrolments (organization_id, id),
  foreign key (organization_id, team_id) references ams_private.teams (organization_id, id)
);

alter table ams_private.athletes enable row level security;
alter table ams_private.enrolment_teams enable row level security;
revoke all on ams_private.athletes, ams_private.enrolment_teams
  from public, anon, authenticated, service_role;

create function ams_private.generate_ams_number() returns text
language sql volatile set search_path = '' as $$
  select 'AMS-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10))
$$;

-- Scope check: true iff auth.uid() holds an active assignment in org covering this enrolment's branch & team.
create function ams_private.can_view_enrolment(p_enrolment_id uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists (
    select 1
      from ams_private.enrolments e
      join ams_private.organizations o on o.id = e.organization_id
      join ams_private.staff_assignments a on a.organization_id = e.organization_id
      where e.id = p_enrolment_id
        and e.status = 'active'
        and o.active
        and a.user_id = auth.uid()
        and a.revoked_at is null
        and a.starts_at <= statement_timestamp()
        and (a.ends_at is null or a.ends_at > statement_timestamp())
        and (a.branch_id is null or exists (
          select 1 from ams_private.enrolment_branches eb
            where eb.enrolment_id = e.id and eb.branch_id = a.branch_id and eb.ends_at is null
        ))
        and (a.team_id is null or exists (
          select 1 from ams_private.enrolment_teams et
            where et.enrolment_id = e.id and et.team_id = a.team_id
        ))
  )
$$;

create function public.athlete_registry_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  org uuid;
  v_branch uuid;
  v_team uuid;
  v_given text;
  v_father text;
  v_grand text;
  v_dob date;
  v_photo text;
  v_photo_exc boolean;
  v_photo_reason text;
  v_ams text;
  v_qr uuid;
  v_qr_hash bytea;
  v_athlete_id uuid;
  v_enrolment_id uuid;
  ath ams_private.athletes;
  enr ams_private.enrolments;
  ts timestamptz := clock_timestamp();
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;
  begin
    org := (payload->>'organization_id')::uuid;
  exception when invalid_text_representation then
    raise exception 'validation_failed' using errcode = 'PT422';
  end;
  if org is null then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;
  if not ams_private.assured(org) then
    raise exception 'mfa_required' using errcode = 'PT403';
  end if;

  if op = 'register' then
    v_given := btrim(coalesce(payload->>'given_name', ''));
    v_father := btrim(coalesce(payload->>'father_name', ''));
    v_grand := btrim(coalesce(payload->>'grandfather_name', ''));
    v_photo := nullif(btrim(coalesce(payload->>'photo_ref', '')), '');
    v_photo_exc := coalesce((payload->>'photo_exception')::boolean, false);
    v_photo_reason := nullif(btrim(coalesce(payload->>'photo_exception_reason', '')), '');
    begin
      v_dob := (payload->>'date_of_birth')::date;
      v_branch := nullif(btrim(coalesce(payload->>'branch_id', '')), '')::uuid;
      v_team := nullif(btrim(coalesce(payload->>'team_id', '')), '')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;

    -- P15: require all three name components and date of birth.
    if v_given = '' or v_father = '' or v_grand = '' or v_dob is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    if v_branch is null then
      select o.default_branch_id into v_branch from ams_private.organizations o where o.id = org;
    end if;
    if v_branch is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if not ams_private.can_act(org, 'register_athletes', v_branch, null, v_team) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    -- P15: require a profile photo OR an Organization Administrator-approved exception.
    if v_photo is null then
      if not v_photo_exc or v_photo_reason is null then
        raise exception 'photo_required' using errcode = 'PT422';
      end if;
      if not ams_private.is_org_admin(org) then
        raise exception 'forbidden' using errcode = 'PT403';
      end if;
    end if;

    v_ams := ams_private.generate_ams_number();
    v_qr := gen_random_uuid();
    v_qr_hash := sha256(uuid_send(v_qr));

    insert into ams_private.athletes (
      ams_number, qr_token_hash, given_name, father_name, grandfather_name,
      date_of_birth, identity_status, photo_ref,
      photo_exception_approved, photo_exception_reason, photo_exception_by, photo_exception_at
    ) values (
      v_ams, v_qr_hash, v_given, v_father, v_grand,
      v_dob, 'verified', v_photo,
      (v_photo is null and v_photo_exc),
      case when v_photo is null and v_photo_exc then v_photo_reason else null end,
      case when v_photo is null and v_photo_exc then caller_id else null end,
      case when v_photo is null and v_photo_exc then ts else null end
    ) returning id into v_athlete_id;

    insert into ams_private.enrolments (organization_id, athlete_ref, athlete_id, status, started_at)
      values (org, v_athlete_id, v_athlete_id, 'active', ts)
      returning id into v_enrolment_id;

    insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary, starts_at)
      values (org, v_enrolment_id, v_branch, true, ts);

    if v_team is not null then
      insert into ams_private.enrolment_teams (organization_id, enrolment_id, team_id)
        values (org, v_enrolment_id, v_team);
    end if;

    return jsonb_build_object(
      'athlete_id', v_athlete_id,
      'enrolment_id', v_enrolment_id,
      'ams_number', v_ams,
      'qr_token', v_qr,
      'identity_status', 'verified',
      'primary_branch_id', v_branch
    );

  elsif op = 'list_roster' then
    if not ams_private.scope_permitted(org) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    return jsonb_build_object('athletes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'athlete_id', a.id,
        'enrolment_id', e.id,
        'ams_number', a.ams_number,
        'given_name', a.given_name,
        'father_name', a.father_name,
        'grandfather_name', a.grandfather_name,
        'date_of_birth', a.date_of_birth,
        'identity_status', a.identity_status,
        'is_provisional', e.is_provisional,
        'photo_ref', a.photo_ref,
        'photo_exception_approved', a.photo_exception_approved
      ) order by a.given_name, a.father_name, a.id)
      from ams_private.enrolments e
      join ams_private.athletes a on a.id = e.athlete_id
      where e.organization_id = org
        and e.status = 'active'
        and ams_private.can_view_enrolment(e.id)
    ), '[]'::jsonb));

  elsif op = 'resolve_reference' then
    if not ams_private.scope_permitted(org) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    v_ams := nullif(btrim(coalesce(payload->>'ams_number', '')), '');
    begin
      v_qr := nullif(btrim(coalesce(payload->>'qr_token', '')), '')::uuid;
    exception when invalid_text_representation then
      -- Invalid QR syntax resolves safely as not_found without leaking format details.
      return jsonb_build_object('status', 'not_found');
    end;
    if v_ams is null and v_qr is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    if v_ams is not null then
      select * into ath from ams_private.athletes where upper(ams_number) = upper(v_ams);
    else
      select * into ath from ams_private.athletes where qr_token_hash = sha256(uuid_send(v_qr));
    end if;
    if not found then
      return jsonb_build_object('status', 'not_found');
    end if;

    -- Follow canonical merge pointer if merged.
    while ath.merged_into is not null loop
      select * into ath from ams_private.athletes where id = ath.merged_into;
    end loop;

    select * into enr from ams_private.enrolments e
      where e.organization_id = org
        and e.athlete_id = ath.id
        and e.status = 'active'
        and ams_private.can_view_enrolment(e.id)
      limit 1;

    if found then
      return jsonb_build_object(
        'status', 'authorized',
        'athlete_id', ath.id,
        'enrolment_id', enr.id,
        'ams_number', ath.ams_number,
        'given_name', ath.given_name,
        'father_name', ath.father_name,
        'grandfather_name', ath.grandfather_name,
        'date_of_birth', ath.date_of_birth,
        'identity_status', ath.identity_status,
        'photo_ref', ath.photo_ref
      );
    end if;

    -- P17: Athlete exists elsewhere or outside caller's scope. Never reveal name, photo, DOB or org.
    return jsonb_build_object('status', 'match_requires_review');
  end if;

  raise exception 'validation_failed' using errcode = 'PT422';
end $$;

revoke all on function
  ams_private.generate_ams_number(),
  ams_private.can_view_enrolment(uuid)
from public, anon, authenticated, service_role;

revoke all on function public.athlete_registry_command(jsonb) from public, anon;
grant execute on function public.athlete_registry_command(jsonb) to authenticated;
