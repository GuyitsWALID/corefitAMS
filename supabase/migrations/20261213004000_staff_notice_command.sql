-- Public RPC boundary for staff notification history, read receipts, deep-link
-- reauthorization, and notification preferences (OpenSpec 2.4 & 4.3, P40, P41).
-- Zero direct table exposure; active assignment scope is rechecked on every call;
-- mandatory (security / administrative) notices can never be opted out of.

alter table ams_private.notice_preferences
  add column if not exists optional_categories text[] not null default '{}'::text[]
  check (array_position(optional_categories, null) is null);

create or replace function public.staff_notice_command(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  caller_id uuid := auth.uid();
  op text;
  req_org uuid;
  req_assignment uuid;
  req_notice uuid;
  rec record;
  notices_json jsonb;
  unread_cnt integer;
  pref ams_private.notice_preferences;
  next_optional boolean;
  next_push boolean;
  next_summary text;
  next_categories text[];
  cat text;
  allowed_categories constant text[] := array[
    'Assessment reminders',
    'Development reviews',
    'Report updates'
  ];
begin
  if not ams_private.assured() then
    raise sqlstate 'PT403' using message = 'mfa_required';
  end if;

  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise sqlstate 'PT422' using message = 'validation_failed';
  end if;

  op := btrim(coalesce(payload->>'operation', ''));
  if op = '' then
    raise sqlstate 'PT422' using message = 'validation_failed';
  end if;

  if op = 'list_notices' then
    begin
      req_org := nullif(btrim(coalesce(payload->>'organization_id', '')), '')::uuid;
      req_assignment := nullif(btrim(coalesce(payload->>'assignment_id', '')), '')::uuid;
    exception when invalid_text_representation then
      raise sqlstate 'PT422' using message = 'validation_failed';
    end;

    select
      coalesce(jsonb_agg(
        jsonb_build_object(
          'id', n.id,
          'occurrence_id', n.occurrence_id,
          'recipient', n.recipient,
          'channel', n.channel,
          'category', n.category,
          'organization_id', n.organization_id,
          'assignment_id', n.assignment_id,
          'branch_id', n.branch_id,
          'site_id', n.site_id,
          'team_id', n.team_id,
          'target_id', n.target_id,
          'required_action', n.required_action,
          'due_at', n.due_at,
          'state', n.state,
          'read_at', n.read_at
        ) order by n.due_at desc, n.id desc
      ), '[]'::jsonb),
      count(*) filter (where n.read_at is null)
    into notices_json, unread_cnt
    from ams_private.staff_notices n
    join ams_private.staff_assignments a on a.id = n.assignment_id
    join ams_private.organizations o on o.id = a.organization_id
    where n.recipient = caller_id
      and n.channel = 'in_app'
      and n.state = 'delivered'
      and a.user_id = caller_id
      and o.active
      and a.revoked_at is null
      and a.starts_at <= statement_timestamp()
      and (a.ends_at is null or a.ends_at > statement_timestamp())
      and n.required_action = any(a.actions)
      and (a.branch_id is null or a.branch_id = n.branch_id)
      and (a.site_id is null or a.site_id = n.site_id)
      and (a.team_id is null or a.team_id = n.team_id)
      and ams_private.can_act(n.organization_id, n.required_action, n.branch_id, n.site_id, n.team_id)
      and (req_org is null or n.organization_id = req_org)
      and (req_assignment is null or n.assignment_id = req_assignment);

    return jsonb_build_object(
      'notices', notices_json,
      'unread_count', coalesce(unread_cnt, 0)
    );
  end if;

  if op = 'mark_read' then
    begin
      req_notice := nullif(btrim(coalesce(payload->>'notice_id', '')), '')::uuid;
    exception when invalid_text_representation then
      raise sqlstate 'PT422' using message = 'validation_failed';
    end;
    if req_notice is null then
      raise sqlstate 'PT422' using message = 'validation_failed';
    end if;

    update ams_private.staff_notices n
       set read_at = coalesce(n.read_at, statement_timestamp())
      from ams_private.staff_assignments a
      join ams_private.organizations o on o.id = a.organization_id
     where n.id = req_notice
       and n.recipient = caller_id
       and n.channel = 'in_app'
       and n.state = 'delivered'
       and a.id = n.assignment_id
       and a.user_id = caller_id
       and o.active
       and a.revoked_at is null
       and a.starts_at <= statement_timestamp()
       and (a.ends_at is null or a.ends_at > statement_timestamp())
       and n.required_action = any(a.actions)
       and (a.branch_id is null or a.branch_id = n.branch_id)
       and (a.site_id is null or a.site_id = n.site_id)
       and (a.team_id is null or a.team_id = n.team_id)
       and ams_private.can_act(n.organization_id, n.required_action, n.branch_id, n.site_id, n.team_id)
    returning n.id, n.read_at into rec;

    if not found then
      raise sqlstate 'PT403' using message = 'forbidden';
    end if;

    return jsonb_build_object(
      'notice_id', rec.id,
      'read_at', rec.read_at
    );
  end if;

  if op = 'open_link' then
    begin
      req_notice := nullif(btrim(coalesce(payload->>'notice_id', '')), '')::uuid;
    exception when invalid_text_representation then
      raise sqlstate 'PT422' using message = 'validation_failed';
    end;
    if req_notice is null then
      raise sqlstate 'PT422' using message = 'validation_failed';
    end if;

    select n.id, n.target_id, n.organization_id, n.assignment_id, n.branch_id, n.site_id, n.team_id,
           n.required_action, n.category
      into rec
      from ams_private.staff_notices n
      join ams_private.staff_assignments a on a.id = n.assignment_id
      join ams_private.organizations o on o.id = a.organization_id
     where n.id = req_notice
       and n.recipient = caller_id
       and n.state = 'delivered'
       and a.user_id = caller_id
       and o.active
       and a.revoked_at is null
       and a.starts_at <= statement_timestamp()
       and (a.ends_at is null or a.ends_at > statement_timestamp())
       and n.required_action = any(a.actions)
       and (a.branch_id is null or a.branch_id = n.branch_id)
       and (a.site_id is null or a.site_id = n.site_id)
       and (a.team_id is null or a.team_id = n.team_id)
       and ams_private.can_act(n.organization_id, n.required_action, n.branch_id, n.site_id, n.team_id);

    if not found then
      raise sqlstate 'PT403' using message = 'forbidden';
    end if;

    return jsonb_build_object(
      'authorized', true,
      'notice_id', rec.id,
      'target_id', rec.target_id,
      'organization_id', rec.organization_id,
      'assignment_id', rec.assignment_id,
      'branch_id', rec.branch_id,
      'site_id', rec.site_id,
      'team_id', rec.team_id,
      'required_action', rec.required_action,
      'category', rec.category
    );
  end if;

  if op = 'get_preferences' then
    select * into pref from ams_private.notice_preferences where user_id = caller_id;
    return jsonb_build_object(
      'mandatory_enabled', true,
      'optional_enabled', coalesce(pref.optional_enabled, true),
      'optional_categories', coalesce(to_jsonb(pref.optional_categories), '[]'::jsonb),
      'push_enabled', coalesce(pref.push_enabled, false),
      'summary', coalesce(pref.summary, 'none')
    );
  end if;

  if op = 'save_preferences' then
    if (payload ? 'mandatory_enabled' and (payload->>'mandatory_enabled') = 'false')
       or (payload ? 'security_enabled' and (payload->>'security_enabled') = 'false')
       or (payload ? 'administrative_enabled' and (payload->>'administrative_enabled') = 'false') then
      raise sqlstate 'PT422' using message = 'mandatory_notices_cannot_be_disabled';
    end if;

    select * into pref from ams_private.notice_preferences where user_id = caller_id;

    if payload ? 'optional_categories' then
      if jsonb_typeof(payload->'optional_categories') <> 'array' then
        raise sqlstate 'PT422' using message = 'validation_failed';
      end if;
      select coalesce(array_agg(v), '{}'::text[])
        into next_categories
        from jsonb_array_elements_text(payload->'optional_categories') as v;
      foreach cat in array next_categories loop
        if not (cat = any(allowed_categories)) then
          raise sqlstate 'PT422' using message = 'validation_failed';
        end if;
      end loop;
    else
      next_categories := coalesce(pref.optional_categories, '{}'::text[]);
    end if;

    if payload ? 'optional_enabled' then
      if jsonb_typeof(payload->'optional_enabled') <> 'boolean' then
        raise sqlstate 'PT422' using message = 'validation_failed';
      end if;
      next_optional := (payload->>'optional_enabled')::boolean;
    elsif payload ? 'optional_categories' then
      next_optional := coalesce(array_length(next_categories, 1), 0) > 0;
    else
      next_optional := coalesce(pref.optional_enabled, true);
    end if;

    if payload ? 'push_enabled' then
      if jsonb_typeof(payload->'push_enabled') <> 'boolean' then
        raise sqlstate 'PT422' using message = 'validation_failed';
      end if;
      next_push := (payload->>'push_enabled')::boolean;
    else
      next_push := coalesce(pref.push_enabled, false);
    end if;

    if payload ? 'summary' then
      next_summary := btrim(coalesce(payload->>'summary', ''));
      if next_summary not in ('none', 'daily', 'weekly') then
        raise sqlstate 'PT422' using message = 'validation_failed';
      end if;
    else
      next_summary := coalesce(pref.summary, 'none');
    end if;

    insert into ams_private.notice_preferences (
      user_id, optional_enabled, optional_categories, push_enabled, summary
    ) values (
      caller_id, next_optional, next_categories, next_push, next_summary
    )
    on conflict (user_id) do update
      set optional_enabled = excluded.optional_enabled,
          optional_categories = excluded.optional_categories,
          push_enabled = excluded.push_enabled,
          summary = excluded.summary
    returning * into pref;

    return jsonb_build_object(
      'mandatory_enabled', true,
      'optional_enabled', pref.optional_enabled,
      'optional_categories', to_jsonb(pref.optional_categories),
      'push_enabled', pref.push_enabled,
      'summary', pref.summary
    );
  end if;

  raise sqlstate 'PT422' using message = 'validation_failed';
end;
$$;

revoke all on function public.staff_notice_command(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.staff_notice_command(jsonb) to authenticated;
