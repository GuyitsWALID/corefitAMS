-- Stage 3.4: Per-workspace personalization preferences and server-rechecked widget
-- queries (P56, P57). Preferences never grant access; every load and widget query
-- revalidates current assignments, scopes, and landing pages.

create table ams_private.workspace_preferences (
  user_id uuid not null references auth.users(id),
  workspace_key text not null check (btrim(workspace_key) <> ''),
  organization_id uuid references ams_private.organizations(id),
  widget_order text[] not null default '{}' check (array_position(widget_order, null) is null),
  hidden_widgets text[] not null default '{}' check (array_position(hidden_widgets, null) is null),
  wide_widgets text[] not null default '{}' check (array_position(wide_widgets, null) is null),
  preferred_branch_id uuid,
  preferred_team_id uuid,
  reporting_period text not null default '30 days' check (reporting_period in ('7 days','30 days','90 days')),
  landing_page text not null default 'dashboard' check (btrim(landing_page) <> ''),
  updated_at timestamptz not null default now(),
  primary key (user_id, workspace_key),
  check (
    (workspace_key = 'platform' and organization_id is null and preferred_branch_id is null and preferred_team_id is null)
    or (workspace_key <> 'platform' and organization_id is not null and workspace_key = organization_id::text)
  )
);

alter table ams_private.workspace_preferences enable row level security;
revoke all on ams_private.workspace_preferences from public, anon, authenticated, service_role;

-- Compute the union of permitted widgets for the signed-in user within one organization.
create function ams_private.permitted_org_widgets(org uuid) returns text[]
language sql stable set search_path = '' as $$
  with live as (
    select a.role, a.actions
      from ams_private.staff_assignments a
      join ams_private.organizations o on o.id = a.organization_id
      where a.user_id = auth.uid()
        and a.organization_id = org
        and o.active
        and a.revoked_at is null
        and a.starts_at <= statement_timestamp()
        and (a.ends_at is null or a.ends_at > statement_timestamp())
  ),
  base as (
    select 'calendar'::text as w from live where 'entry' = any(actions)
    union
    select 'coverage'::text from live where 'finalize' = any(actions)
    union
    select 'overview'::text from live where 'register_athletes' = any(actions)
    union
    select 'pending'::text from live where role = 'organization_administrator' and 'manage_invitations' = any(actions)
  ),
  full_set as (
    select w from base
    union
    select 'activity'::text where exists (select 1 from base)
    union
    select 'shortcuts'::text where exists (select 1 from base)
  )
  select coalesce(array_agg(w order by array_position(
    array['calendar','pending','coverage','overview','activity','shortcuts'], w
  )), '{}')
  from full_set
$$;

-- Check whether the signed-in user holds at least one active assignment in org covering a branch/team scope.
create function ams_private.scope_permitted(org uuid, target_branch uuid default null, target_team uuid default null)
returns boolean
language sql stable set search_path = '' as $$
  select exists (
    select 1 from ams_private.staff_assignments a
    join ams_private.organizations o on o.id = a.organization_id
    where a.user_id = auth.uid()
      and a.organization_id = org
      and o.active
      and a.revoked_at is null
      and a.starts_at <= statement_timestamp()
      and (a.ends_at is null or a.ends_at > statement_timestamp())
      and (target_branch is null or a.branch_id is null or a.branch_id = target_branch)
      and (target_team is null or a.team_id is null or a.team_id = target_team)
  )
$$;

-- Checked RPC for loading, saving, resetting preferences and rechecked widget queries (P56, P57).
create function public.workspace_preferences_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  ws_key text := btrim(coalesce(payload->>'workspace_key', ''));
  org uuid;
  is_platform boolean;
  permitted text[];
  pref ams_private.workspace_preferences;
  eff_order text[];
  eff_hidden text[];
  eff_wide text[];
  eff_branch uuid;
  eff_team uuid;
  eff_landing text;
  scope_required boolean := false;
  req_order text[];
  req_hidden text[];
  req_wide text[];
  req_branch uuid;
  req_team uuid;
  req_period text;
  req_landing text;
  req_widget text;
  required_action text;
  enrolment_count integer;
begin
  if payload is null or jsonb_typeof(payload) <> 'object' or ws_key = '' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  is_platform := (ws_key = 'platform');
  if is_platform then
    perform ams_private.assured();
    if not exists (
      select 1 from ams_private.platform_assignments p
        where p.user_id = caller_id and p.revoked_at is null
          and p.starts_at <= statement_timestamp()
          and (p.ends_at is null or p.ends_at > statement_timestamp())
    ) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if not ams_private.assured(null, true) then
      raise exception 'mfa_required' using errcode = 'PT403';
    end if;
    permitted := array['applications','programmes','activity','shortcuts'];
  else
    begin
      org := ws_key::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if not ams_private.assured(org) then
      raise exception 'mfa_required' using errcode = 'PT403';
    end if;
    permitted := ams_private.permitted_org_widgets(org);
    if array_length(permitted, 1) is null then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
  end if;

  if op = 'reset_preferences' then
    delete from ams_private.workspace_preferences
      where user_id = caller_id and workspace_key = ws_key;
    return jsonb_build_object(
      'workspace_key', ws_key,
      'permitted_widgets', permitted,
      'widget_order', permitted,
      'hidden_widgets', '[]'::jsonb,
      'wide_widgets', '[]'::jsonb,
      'preferred_branch_id', null,
      'preferred_team_id', null,
      'reporting_period', '30 days',
      'landing_page', 'dashboard',
      'scope_selection_required', false
    );

  elsif op = 'save_preferences' then
    select coalesce(array_agg(w), '{}') into req_order
      from jsonb_array_elements_text(coalesce(payload->'widget_order', '[]'::jsonb)) as w;
    select coalesce(array_agg(w), '{}') into req_hidden
      from jsonb_array_elements_text(coalesce(payload->'hidden_widgets', '[]'::jsonb)) as w;
    select coalesce(array_agg(w), '{}') into req_wide
      from jsonb_array_elements_text(coalesce(payload->'wide_widgets', '[]'::jsonb)) as w;

    if not (req_order <@ permitted and req_hidden <@ permitted and req_wide <@ permitted) then
      raise exception 'widget_not_permitted' using errcode = 'PT403';
    end if;

    req_period := coalesce(nullif(btrim(coalesce(payload->>'reporting_period', '')), ''), '30 days');
    if req_period not in ('7 days','30 days','90 days') then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    req_landing := coalesce(nullif(btrim(coalesce(payload->>'landing_page', '')), ''), 'dashboard');
    if req_landing <> 'dashboard' and not (req_landing = any(permitted)) then
      raise exception 'landing_not_permitted' using errcode = 'PT403';
    end if;

    if not is_platform then
      begin
        req_branch := nullif(btrim(coalesce(payload->>'preferred_branch_id', '')), '')::uuid;
        req_team := nullif(btrim(coalesce(payload->>'preferred_team_id', '')), '')::uuid;
      exception when invalid_text_representation then
        raise exception 'validation_failed' using errcode = 'PT422';
      end;
      if req_branch is not null and not exists (
        select 1 from ams_private.branches b where b.id = req_branch and b.organization_id = org
      ) then
        raise exception 'forbidden' using errcode = 'PT403';
      end if;
      if req_team is not null and not exists (
        select 1 from ams_private.teams t where t.id = req_team and t.organization_id = org
      ) then
        raise exception 'forbidden' using errcode = 'PT403';
      end if;
      if (req_branch is not null or req_team is not null)
         and not ams_private.scope_permitted(org, req_branch, req_team) then
        raise exception 'forbidden' using errcode = 'PT403';
      end if;
    end if;

    insert into ams_private.workspace_preferences (
      user_id, workspace_key, organization_id,
      widget_order, hidden_widgets, wide_widgets,
      preferred_branch_id, preferred_team_id,
      reporting_period, landing_page, updated_at
    ) values (
      caller_id, ws_key, org,
      case when array_length(req_order, 1) is null then permitted else req_order end,
      req_hidden, req_wide,
      req_branch, req_team,
      req_period, req_landing, statement_timestamp()
    )
    on conflict (user_id, workspace_key) do update
      set widget_order = excluded.widget_order,
          hidden_widgets = excluded.hidden_widgets,
          wide_widgets = excluded.wide_widgets,
          preferred_branch_id = excluded.preferred_branch_id,
          preferred_team_id = excluded.preferred_team_id,
          reporting_period = excluded.reporting_period,
          landing_page = excluded.landing_page,
          updated_at = statement_timestamp();
    -- Fall through to return the freshly validated snapshot.
    op := 'get_preferences';
  end if;

  if op = 'get_preferences' then
    select * into pref from ams_private.workspace_preferences
      where user_id = caller_id and workspace_key = ws_key;

    if not found then
      return jsonb_build_object(
        'workspace_key', ws_key,
        'permitted_widgets', permitted,
        'widget_order', permitted,
        'hidden_widgets', '[]'::jsonb,
        'wide_widgets', '[]'::jsonb,
        'preferred_branch_id', null,
        'preferred_team_id', null,
        'reporting_period', '30 days',
        'landing_page', 'dashboard',
        'scope_selection_required', false
      );
    end if;

    -- Filter persisted widget lists strictly to currently permitted widgets (P56, P57).
    select coalesce(array_agg(w order by ord), '{}') into eff_order
      from unnest(pref.widget_order) with ordinality as u(w, ord)
      where w = any(permitted);
    if array_length(eff_order, 1) is null then
      eff_order := permitted;
    end if;
    select coalesce(array_agg(w), '{}') into eff_hidden
      from unnest(pref.hidden_widgets) as w where w = any(permitted);
    select coalesce(array_agg(w), '{}') into eff_wide
      from unnest(pref.wide_widgets) as w where w = any(permitted);

    -- Fall back to dashboard if saved landing page is no longer authorized (P56).
    eff_landing := case
      when pref.landing_page = 'dashboard' or pref.landing_page = any(permitted) then pref.landing_page
      else 'dashboard'
    end;

    -- Validate saved scope filters; if revoked, require a new selection rather than expanding (P57).
    eff_branch := pref.preferred_branch_id;
    eff_team := pref.preferred_team_id;
    if not is_platform and (eff_branch is not null or eff_team is not null) then
      if not ams_private.scope_permitted(org, eff_branch, eff_team) then
        eff_branch := null;
        eff_team := null;
        scope_required := true;
      end if;
    end if;

    return jsonb_build_object(
      'workspace_key', ws_key,
      'permitted_widgets', permitted,
      'widget_order', eff_order,
      'hidden_widgets', eff_hidden,
      'wide_widgets', eff_wide,
      'preferred_branch_id', eff_branch,
      'preferred_team_id', eff_team,
      'reporting_period', pref.reporting_period,
      'landing_page', eff_landing,
      'scope_selection_required', scope_required
    );

  elsif op = 'query_widget' then
    req_widget := btrim(coalesce(payload->>'widget', ''));
    if not (req_widget = any(permitted)) then
      raise exception 'widget_not_permitted' using errcode = 'PT403';
    end if;
    if is_platform then
      return jsonb_build_object('workspace_key', ws_key, 'widget', req_widget, 'authorized', true);
    end if;

    -- Resolve explicit or persisted scope; NEVER silently expand a revoked scope (P57).
    select * into pref from ams_private.workspace_preferences
      where user_id = caller_id and workspace_key = ws_key;
    begin
      req_branch := coalesce(
        nullif(btrim(coalesce(payload->>'branch_id', '')), '')::uuid,
        pref.preferred_branch_id
      );
      req_team := coalesce(
        nullif(btrim(coalesce(payload->>'team_id', '')), '')::uuid,
        pref.preferred_team_id
      );
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;

    required_action := case req_widget
      when 'calendar' then 'entry'
      when 'coverage' then 'finalize'
      when 'overview' then 'register_athletes'
      when 'pending'  then 'manage_invitations'
      else null
    end;

    -- Recheck exact action + target scope against ONE active assignment (P56, P57).
    if required_action is not null then
      if not ams_private.can_act(org, required_action, req_branch, null, req_team) then
        raise exception 'scope_unavailable' using errcode = 'PT403';
      end if;
    elsif (req_branch is not null or req_team is not null)
       and not ams_private.scope_permitted(org, req_branch, req_team) then
      raise exception 'scope_unavailable' using errcode = 'PT403';
    end if;

    -- Deduplicated count of active enrolments in authorized scope (zero raw athlete data in preferences).
    select count(distinct e.id)::int into enrolment_count
      from ams_private.enrolments e
      join ams_private.enrolment_branches eb on eb.enrolment_id = e.id and eb.is_primary and eb.ends_at is null
      where e.organization_id = org
        and e.status = 'active'
        and (req_branch is null or eb.branch_id = req_branch)
        and exists (
          select 1 from ams_private.staff_assignments a
            where a.user_id = caller_id
              and a.organization_id = org
              and a.revoked_at is null
              and a.starts_at <= statement_timestamp()
              and (a.ends_at is null or a.ends_at > statement_timestamp())
              and (a.branch_id is null or a.branch_id = eb.branch_id)
        );

    return jsonb_build_object(
      'workspace_key', ws_key,
      'widget', req_widget,
      'branch_id', req_branch,
      'team_id', req_team,
      'active_enrolments', enrolment_count
    );
  end if;

  raise exception 'validation_failed' using errcode = 'PT422';
end $$;

revoke all on function public.workspace_preferences_command(jsonb) from public, anon;
grant execute on function public.workspace_preferences_command(jsonb) to authenticated;
