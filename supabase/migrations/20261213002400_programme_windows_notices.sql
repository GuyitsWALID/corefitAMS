-- Stage 5.4: Programme assessment windows, designated test assignment,
-- idempotent scoped release announcements to participating administrators,
-- and P20 designated-test completion guard (P75, P20).

create table ams_private.programme_participants (
  programme_id uuid not null,
  organization_id uuid not null references ams_private.organizations(id),
  active boolean not null default true,
  enrolled_at timestamptz not null default now(),
  primary key (programme_id, organization_id)
);

create table ams_private.programme_windows (
  id uuid primary key default gen_random_uuid(),
  programme_id uuid not null,
  title text not null check (btrim(title) <> ''),
  starts_on date not null,
  ends_on date not null,
  status text not null default 'draft' check (status in ('draft','published')),
  published_by uuid references auth.users(id),
  published_at timestamptz,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  check (ends_on >= starts_on)
);

create table ams_private.programme_window_tests (
  window_id uuid not null references ams_private.programme_windows(id),
  protocol_version_id uuid not null references ams_private.protocol_versions(id),
  is_required boolean not null default true,
  primary key (window_id, protocol_version_id)
);

create table ams_private.protocol_release_announcements (
  id uuid primary key default gen_random_uuid(),
  occurrence_id uuid not null unique,
  protocol_version_id uuid not null references ams_private.protocol_versions(id),
  window_id uuid references ams_private.programme_windows(id),
  is_required boolean not null default false,
  change_summary text not null check (btrim(change_summary) <> ''),
  required_equipment text not null check (btrim(required_equipment) <> ''),
  applies_to text not null check (btrim(applies_to) <> ''),
  deadline_on date,
  announced_by uuid not null references auth.users(id),
  announced_at timestamptz not null default clock_timestamp()
);

alter table ams_private.programme_participants enable row level security;
alter table ams_private.programme_windows enable row level security;
alter table ams_private.programme_window_tests enable row level security;
alter table ams_private.protocol_release_announcements enable row level security;
revoke all on ams_private.programme_participants, ams_private.programme_windows,
  ams_private.programme_window_tests, ams_private.protocol_release_announcements
  from public, anon, authenticated, service_role;

-- P20: Only a reporting-eligible session matching a window's designated protocol version satisfies the window test.
create function ams_private.satisfies_window_test(p_window_id uuid, p_session_id uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists (
    select 1
      from ams_private.assessment_sessions s
      join ams_private.programme_window_tests wt
        on wt.window_id = p_window_id and wt.protocol_version_id = s.protocol_version_id
      join ams_private.protocol_versions pv on pv.id = s.protocol_version_id
      join ams_private.session_validations sv on sv.session_id = s.id
      where s.id = p_session_id
        and pv.status = 'published'
        and pv.reporting_designated
        and sv.reporting_eligible
  )
$$;

create function public.programme_window_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  v_prog_id uuid;
  v_org_id uuid;
  v_win_id uuid;
  v_ver_id uuid;
  v_occ_id uuid;
  v_sess_id uuid;
  v_ann_id uuid;
  v_is_req boolean;
  v_cat text;
  v_notices_queued integer := 0;
  ver ams_private.protocol_versions;
  proto ams_private.protocols;
  win ams_private.programme_windows;
  ann ams_private.protocol_release_announcements;
  ts timestamptz := clock_timestamp();
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;
  perform ams_private.assured();

  if op = 'list_releases' then
    -- New administrators can browse existing published releases without receiving a backlog of old alerts (P75).
    begin
      v_org_id := (payload->>'organization_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if v_org_id is null or not ams_private.assured(v_org_id) or not ams_private.scope_permitted(v_org_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    return jsonb_build_object('releases', coalesce((
      select jsonb_agg(jsonb_build_object(
        'announcement_id', a.id,
        'protocol_version_id', a.protocol_version_id,
        'window_id', a.window_id,
        'is_required', a.is_required,
        'change_summary', a.change_summary,
        'required_equipment', a.required_equipment,
        'applies_to', a.applies_to,
        'deadline_on', a.deadline_on,
        'announced_at', a.announced_at
      ) order by a.announced_at desc, a.id desc)
      from ams_private.protocol_release_announcements a
      join ams_private.protocol_versions pv on pv.id = a.protocol_version_id and pv.status = 'published'
    ), '[]'::jsonb));

  elsif op = 'check_window_completion' then
    begin
      v_win_id := (payload->>'window_id')::uuid;
      v_sess_id := (payload->>'session_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select organization_id into v_org_id from ams_private.assessment_sessions where id = v_sess_id;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if not ams_private.assured(v_org_id) or not ams_private.scope_permitted(v_org_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    return jsonb_build_object(
      'window_id', v_win_id,
      'session_id', v_sess_id,
      'completes_designated_test', ams_private.satisfies_window_test(v_win_id, v_sess_id)
    );
  end if;

  -- All window management & release announcements require Programme Lead / SysAdmin (AAL2).
  if not ams_private.is_programme_lead_aal2() then
    raise exception 'forbidden' using errcode = 'PT403';
  end if;

  if op = 'enroll_participant' then
    begin
      v_prog_id := (payload->>'programme_id')::uuid;
      v_org_id := (payload->>'organization_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    insert into ams_private.programme_participants (programme_id, organization_id, active)
      values (v_prog_id, v_org_id, true)
      on conflict (programme_id, organization_id) do update set active = true;
    return jsonb_build_object('programme_id', v_prog_id, 'organization_id', v_org_id, 'active', true);

  elsif op = 'create_window' then
    begin
      v_prog_id := (payload->>'programme_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    insert into ams_private.programme_windows (programme_id, title, starts_on, ends_on, status, created_by)
      values (
        v_prog_id, btrim(coalesce(payload->>'title', '')),
        (payload->>'starts_on')::date, (payload->>'ends_on')::date, 'draft', caller_id
      ) returning id into v_win_id;
    return jsonb_build_object('window_id', v_win_id, 'status', 'draft');

  elsif op = 'assign_designated_test' then
    begin
      v_win_id := (payload->>'window_id')::uuid;
      v_ver_id := (payload->>'protocol_version_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select v.* into ver from ams_private.protocol_versions v where v.id = v_ver_id;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    select * into proto from ams_private.protocols where id = ver.protocol_id;
    -- Only published, shared, reporting-designated versions can be assigned to a reporting window (P20, P74).
    if proto.scope <> 'shared' or ver.status <> 'published' or not ver.reporting_designated then
      raise exception 'version_not_designated' using errcode = 'PT422';
    end if;
    insert into ams_private.programme_window_tests (window_id, protocol_version_id, is_required)
      values (v_win_id, v_ver_id, coalesce((payload->>'is_required')::boolean, true))
      on conflict (window_id, protocol_version_id) do update set is_required = excluded.is_required;
    return jsonb_build_object('window_id', v_win_id, 'protocol_version_id', v_ver_id, 'assigned', true);

  elsif op = 'publish_announcement' then
    begin
      v_occ_id := (payload->>'occurrence_id')::uuid;
      v_ver_id := (payload->>'protocol_version_id')::uuid;
      v_win_id := nullif(btrim(coalesce(payload->>'window_id', '')), '')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if v_occ_id is null or v_ver_id is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    select * into ver from ams_private.protocol_versions where id = v_ver_id;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    -- P75: NEVER announce unpublished drafts!
    if ver.status <> 'published' then
      raise exception 'draft_cannot_be_announced' using errcode = 'PT422';
    end if;

    v_is_req := coalesce((payload->>'is_required')::boolean, false);
    if v_win_id is not null then
      select * into win from ams_private.programme_windows where id = v_win_id for update;
      if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
      update ams_private.programme_windows set status = 'published', published_by = caller_id, published_at = ts
        where id = win.id and status = 'draft';
    end if;

    -- Idempotent announcement record by occurrence_id (P75).
    select * into ann from ams_private.protocol_release_announcements where occurrence_id = v_occ_id;
    if not found then
      insert into ams_private.protocol_release_announcements (
        occurrence_id, protocol_version_id, window_id, is_required,
        change_summary, required_equipment, applies_to, deadline_on, announced_by, announced_at
      ) values (
        v_occ_id, v_ver_id, v_win_id, v_is_req,
        btrim(coalesce(payload->>'change_summary', 'Published protocol version')),
        btrim(coalesce(payload->>'required_equipment', ver.apparatus)),
        btrim(coalesce(payload->>'applies_to', ver.eligibility)),
        coalesce((payload->>'deadline_on')::date, win.ends_on),
        caller_id, ts
      ) returning * into ann;
    end if;

    -- Queue scoped notices (in_app + email) for active Organization Administrators of participating orgs only.
    -- Required programme tests use mandatory 'administrative' category; optional templates use 'optional' (P75).
    -- ON CONFLICT DO NOTHING guarantees idempotent retry with zero duplicate notices!
    v_cat := case when v_is_req then 'administrative' else 'optional' end;

    insert into ams_private.staff_notices (
      occurrence_id, recipient, channel, category,
      organization_id, assignment_id, target_id, required_action, due_at
    )
    select
      v_occ_id, a.user_id, ch.channel, v_cat,
      a.organization_id, a.id, v_ver_id, 'manage_invitations', ts
    from ams_private.staff_assignments a
    join ams_private.organizations o on o.id = a.organization_id and o.active
    cross join (values ('in_app'), ('email')) as ch(channel)
    where a.role = 'organization_administrator'
      and a.revoked_at is null
      and a.starts_at <= statement_timestamp()
      and (a.ends_at is null or a.ends_at > statement_timestamp())
      and 'manage_invitations' = any(a.actions)
      and (
        v_win_id is null
        or exists (
          select 1 from ams_private.programme_participants pp
            where pp.programme_id = win.programme_id and pp.organization_id = a.organization_id and pp.active
        )
      )
    on conflict (occurrence_id, recipient, channel) do nothing;

    get diagnostics v_notices_queued = row_count;

    return jsonb_build_object(
      'announcement_id', ann.id,
      'occurrence_id', v_occ_id,
      'category', v_cat,
      'notices_queued', v_notices_queued
    );
  end if;

  raise exception 'validation_failed' using errcode = 'PT422';
end $$;

revoke all on function ams_private.satisfies_window_test(uuid, uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.programme_window_command(jsonb) from public, anon;
grant execute on function public.programme_window_command(jsonb) to authenticated;
