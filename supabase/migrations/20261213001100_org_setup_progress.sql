-- Stage 3.2: Flexible organization setup, progressive onboarding checklist,
-- and launch sport availability (P11, P58, P59).

create table ams_private.sports_catalog (
  code text primary key,
  name_en text not null,
  name_am text not null,
  selectable boolean not null default false,
  status text not null check (status in ('available','coming_soon')),
  sort_order integer not null
);

insert into ams_private.sports_catalog (code, name_en, name_am, selectable, status, sort_order) values
  ('football',        'Football',        'እግር ኳስ',             true,  'available',   1),
  ('basketball',      'Basketball',      'ቅርጫት ኳስ',            false, 'coming_soon', 2),
  ('athletics',       'Athletics',       'አትሌቲክስ',             false, 'coming_soon', 3),
  ('volleyball',      'Volleyball',      'መረብ ኳስ',             false, 'coming_soon', 4),
  ('swimming',        'Swimming',        'ዋና',                  false, 'coming_soon', 5),
  ('general_fitness', 'General fitness', 'አጠቃላይ የአካል ብቃት',    false, 'coming_soon', 6),
  ('other',           'Other sports',    'ሌሎች ስፖርቶች',          false, 'coming_soon', 7)
on conflict (code) do nothing;

create table ams_private.organization_sports (
  organization_id uuid not null references ams_private.organizations(id),
  sport_code text not null references ams_private.sports_catalog(code),
  enabled_at timestamptz not null default now(),
  primary key (organization_id, sport_code)
);

create function ams_private.enforce_selectable_sport() returns trigger
language plpgsql set search_path = '' as $$
begin
  if not exists (
    select 1 from ams_private.sports_catalog s
      where s.code = new.sport_code and s.selectable and s.status = 'available'
  ) then
    raise exception 'sport_unavailable' using errcode = 'PT422';
  end if;
  return new;
end $$;

create trigger check_selectable_sport
  before insert or update on ams_private.organization_sports
  for each row execute function ams_private.enforce_selectable_sport();

create table ams_private.organization_setup (
  organization_id uuid primary key references ams_private.organizations(id),
  location_confirmed boolean not null default false,
  individual_coaching boolean not null default false,
  team_coaching boolean not null default true,
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now()
);

alter table ams_private.sports_catalog enable row level security;
alter table ams_private.organization_sports enable row level security;
alter table ams_private.organization_setup enable row level security;
revoke all on ams_private.sports_catalog, ams_private.organization_sports, ams_private.organization_setup
  from public, anon, authenticated, service_role;

create function ams_private.is_org_admin(org uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists (
    select 1 from ams_private.staff_assignments a
    join ams_private.organizations o on o.id = a.organization_id
    where a.user_id = auth.uid()
      and a.organization_id = org
      and o.active
      and a.role = 'organization_administrator'
      and a.branch_id is null
      and a.site_id is null
      and a.team_id is null
      and a.revoked_at is null
      and a.starts_at <= statement_timestamp()
      and (a.ends_at is null or a.ends_at > statement_timestamp())
  )
$$;

create function ams_private.setup_snapshot(org uuid) returns jsonb
language sql stable set search_path = '' as $$
  with o as (
    select * from ams_private.organizations where id = org
  ),
  s as (
    select
      coalesce(st.location_confirmed, false) as location_confirmed,
      coalesce(st.individual_coaching, false) as individual_coaching,
      coalesce(st.team_coaching, true) as team_coaching
    from o left join ams_private.organization_setup st on st.organization_id = o.id
  ),
  counts as (
    select
      exists (select 1 from ams_private.organization_sports os where os.organization_id = org) as sport_configured,
      (select count(*)::int from ams_private.teams t where t.organization_id = org) as teams_count,
      (select count(*)::int from ams_private.branches b where b.organization_id = org) as branches_count,
      (select count(*)::int from ams_private.sites si where si.organization_id = org) as sites_count,
      (select count(*)::int from ams_private.invitations i where i.organization_id = org and not i.initial_admin) as staff_invitations_count
  )
  select jsonb_build_object(
    'organization_id', o.id,
    'name', o.name,
    'org_type', o.org_type,
    'location', o.location,
    'contact_email', o.contact_email,
    'default_branch_id', o.default_branch_id,
    'default_branch_name', (select b.name from ams_private.branches b where b.id = o.default_branch_id),
    'default_site_id', o.default_site_id,
    'default_site_name', (select si.name from ams_private.sites si where si.id = o.default_site_id),
    'preferences', jsonb_build_object(
      'location_confirmed', s.location_confirmed,
      'individual_coaching', s.individual_coaching,
      'team_coaching', s.team_coaching
    ),
    'sports', coalesce((
      select jsonb_agg(jsonb_build_object(
        'code', c.code,
        'name_en', c.name_en,
        'name_am', c.name_am,
        'selectable', c.selectable,
        'status', c.status,
        'enabled', exists (
          select 1 from ams_private.organization_sports os
            where os.organization_id = org and os.sport_code = c.code
        )
      ) order by c.sort_order)
      from ams_private.sports_catalog c
    ), '[]'::jsonb),
    'checklist', jsonb_build_object(
      'location_confirmed', s.location_confirmed,
      'sport_configured', counts.sport_configured,
      'teams_count', counts.teams_count,
      'branches_count', counts.branches_count,
      'sites_count', counts.sites_count,
      'staff_invitations_count', counts.staff_invitations_count,
      'essential_complete', (s.location_confirmed and counts.sport_configured)
    )
  )
  from o, s, counts
$$;

create function public.organization_setup_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  org uuid;
  org_row ams_private.organizations;
  v_branch text;
  v_site text;
  v_name text;
  v_branch_id uuid;
  v_new_id uuid;
  v_sport text;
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
  if not ams_private.is_org_admin(org) then
    raise exception 'forbidden' using errcode = 'PT403';
  end if;

  select * into org_row from ams_private.organizations where id = org for update;
  if not found or not org_row.active then
    raise exception 'forbidden' using errcode = 'PT403';
  end if;

  if op = 'get_setup' then
    return ams_private.setup_snapshot(org);

  elsif op = 'confirm_default_location' then
    v_branch := btrim(coalesce(payload->>'branch_name', ''));
    v_site := btrim(coalesce(payload->>'site_name', ''));
    if v_branch = '' or v_site = '' then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if org_row.default_branch_id is null or org_row.default_site_id is null then
      raise exception 'conflict' using errcode = 'PT409';
    end if;
    -- Rename existing default branch and site in place; never duplicate on resume.
    update ams_private.branches set name = v_branch
      where id = org_row.default_branch_id and organization_id = org;
    update ams_private.sites set name = v_site
      where id = org_row.default_site_id and organization_id = org;
    insert into ams_private.organization_setup (organization_id, location_confirmed, updated_by, updated_at)
      values (org, true, caller_id, statement_timestamp())
      on conflict (organization_id) do update
        set location_confirmed = true,
            updated_by = caller_id,
            updated_at = statement_timestamp();
    return ams_private.setup_snapshot(org);

  elsif op = 'set_sports' then
    if payload->'sports' is null or jsonb_typeof(payload->'sports') <> 'array' then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    delete from ams_private.organization_sports where organization_id = org;
    for v_sport in select jsonb_array_elements_text(payload->'sports') loop
      if not exists (
        select 1 from ams_private.sports_catalog c
          where c.code = v_sport and c.selectable and c.status = 'available'
      ) then
        raise exception 'sport_unavailable' using errcode = 'PT422';
      end if;
      insert into ams_private.organization_sports (organization_id, sport_code)
        values (org, v_sport)
        on conflict do nothing;
    end loop;
    return ams_private.setup_snapshot(org);

  elsif op = 'update_preferences' then
    insert into ams_private.organization_setup (
      organization_id, individual_coaching, team_coaching, updated_by, updated_at
    ) values (
      org,
      coalesce((payload->>'individual_coaching')::boolean, false),
      coalesce((payload->>'team_coaching')::boolean, true),
      caller_id,
      statement_timestamp()
    )
    on conflict (organization_id) do update
      set individual_coaching = coalesce((payload->>'individual_coaching')::boolean, ams_private.organization_setup.individual_coaching),
          team_coaching = coalesce((payload->>'team_coaching')::boolean, ams_private.organization_setup.team_coaching),
          updated_by = caller_id,
          updated_at = statement_timestamp();
    return ams_private.setup_snapshot(org);

  elsif op = 'add_branch' then
    v_name := btrim(coalesce(payload->>'name', ''));
    if v_name = '' then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    insert into ams_private.branches (organization_id, name)
      values (org, v_name) returning id into v_new_id;
    return jsonb_build_object('branch_id', v_new_id, 'name', v_name, 'setup', ams_private.setup_snapshot(org));

  elsif op = 'add_site' then
    v_name := btrim(coalesce(payload->>'name', ''));
    begin
      v_branch_id := (payload->>'branch_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if v_name = '' or v_branch_id is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if not exists (select 1 from ams_private.branches b where b.id = v_branch_id and b.organization_id = org) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    insert into ams_private.sites (organization_id, branch_id, name)
      values (org, v_branch_id, v_name) returning id into v_new_id;
    return jsonb_build_object('site_id', v_new_id, 'branch_id', v_branch_id, 'name', v_name, 'setup', ams_private.setup_snapshot(org));

  elsif op = 'add_team' then
    v_name := btrim(coalesce(payload->>'name', ''));
    if v_name = '' then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    insert into ams_private.teams (organization_id, name)
      values (org, v_name) returning id into v_new_id;
    return jsonb_build_object('team_id', v_new_id, 'name', v_name, 'setup', ams_private.setup_snapshot(org));
  end if;

  raise exception 'validation_failed' using errcode = 'PT422';
end $$;

revoke all on function public.organization_setup_command(jsonb) from public, anon;
grant execute on function public.organization_setup_command(jsonb) to authenticated;
