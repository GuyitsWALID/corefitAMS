-- Programme Lead checkpoint 2. Re-read current grants on each request.
create function ams_private.lead_programmes() returns uuid[]
language sql stable set search_path='' as $$
  select coalesce(array_agg(distinct p.id),'{}')
  from ams_private.platform_assignments a
  join ams_private.programmes p on p.id=a.programme_id and p.active
  where a.user_id=auth.uid() and a.role='programme_lead'
    and a.revoked_at is null and a.starts_at<=statement_timestamp()
    and (a.ends_at is null or a.ends_at>statement_timestamp())
$$;

create or replace function public.get_platform_context() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare roles jsonb;
begin
  perform ams_private.assured();
  select jsonb_agg(jsonb_build_object('role',a.role,'programme_id',a.programme_id) order by a.id)
  into roles from ams_private.platform_assignments a
  where a.user_id=auth.uid() and a.revoked_at is null and a.starts_at<=statement_timestamp()
    and (a.ends_at is null or a.ends_at>statement_timestamp())
    and (a.role='system_administrator' or a.programme_id=any(ams_private.lead_programmes()));
  if roles is not null and not ams_private.assured(null,true) then
    raise sqlstate 'PT403' using message='mfa_required';
  end if;
  return jsonb_build_object('roles',coalesce(roles,'[]'::jsonb));
end $$;

create or replace function ams_private.is_programme_lead_aal2() returns boolean
language sql stable set search_path='' as $$
  select ams_private.is_sysadmin_aal2() or
    (ams_private.assured(null,true) and cardinality(ams_private.lead_programmes())>0)
$$;

create function ams_private.selected_programme(payload jsonb) returns uuid
language plpgsql stable set search_path='' as $$
declare
  ids uuid[] := ams_private.lead_programmes();
  selected uuid;
begin
  begin
    selected := nullif(btrim(payload->>'programme_id'),'')::uuid;
  exception when invalid_text_representation then raise sqlstate 'PT422' using message='validation_failed';
  end;
  if not ams_private.assured(null,true) or cardinality(ids)=0 then
    raise sqlstate 'PT403' using message='forbidden';
  end if;
  if selected is null then
    if cardinality(ids)>1 then
      raise sqlstate 'PT422' using message='programme_selection_required';
    end if;
    return ids[1];
  end if;
  if not selected=any(ids) then raise sqlstate 'PT403' using message='forbidden'; end if;
  return selected;
end $$;

-- Keep existing handlers unreachable through the Data API.
alter function public.platform_user_command(text,jsonb) set schema ams_private;
alter function public.system_outlook_command(text,jsonb) set schema ams_private;
alter function public.programme_window_command(jsonb) set schema ams_private;
alter function public.programme_snapshot_command(jsonb) set schema ams_private;
alter function public.government_privacy_command(jsonb) set schema ams_private;
revoke all on function ams_private.lead_programmes(),ams_private.selected_programme(jsonb),
  ams_private.platform_user_command(text,jsonb),ams_private.system_outlook_command(text,jsonb),
  ams_private.programme_window_command(jsonb),ams_private.programme_snapshot_command(jsonb),
  ams_private.government_privacy_command(jsonb) from public,anon,authenticated,service_role;

create function public.platform_user_command(p_action text,p_payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  target uuid;
  matching_users uuid[];
  result jsonb;
begin
  if not ams_private.is_sysadmin_aal2() then raise sqlstate 'PT403' using message='forbidden'; end if;
  if p_action in ('assign_programme_lead','remove_programme_lead') or
    (p_action in ('grant_platform_role','revoke_platform_role') and btrim(p_payload->>'role')='programme_lead') then
    target := nullif(btrim(p_payload->>'programme_id'),'')::uuid;
    if target is null or (p_action in ('assign_programme_lead','grant_platform_role')
      and not exists (select from ams_private.programmes where id=target and active)) then
      raise sqlstate 'PT422' using message='programme_selection_required';
    end if;
  end if;
  if p_action='assign_programme_lead' and p_payload->>'email' is not null then
    select array_agg(id) into matching_users from auth.users
    where email_confirmed_at is not null and lower(email)=lower(btrim(p_payload->>'email'))
      and btrim(email)<>'';
    if cardinality(matching_users) is distinct from 1 or
      (p_payload->>'user_id' is not null and (p_payload->>'user_id')::uuid<>matching_users[1]) then
      raise sqlstate 'PT422' using message='validation_failed';
    end if;
    p_payload := p_payload || jsonb_build_object('user_id',matching_users[1]);
  end if;
  result := ams_private.platform_user_command(p_action,p_payload);
  if p_action='list_programmes_and_leads' then
    -- Legacy orphan grants remain stored but should not create a selectable programme.
    return jsonb_build_object('programmes',coalesce((
      select jsonb_agg(item || jsonb_build_object('enrolled_organizations',item->'enrolled_org_count') order by ord)
      from jsonb_array_elements(result->'programmes') with ordinality as r(item,ord)
      join ams_private.programmes p on p.id=(item->>'programme_id')::uuid
    ),'[]'::jsonb));
  end if;
  return result;
exception when invalid_text_representation then raise sqlstate 'PT422' using message='validation_failed';
end $$;

create function public.system_outlook_command(p_action text,p_payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare selected uuid;
begin
  if not ams_private.is_sysadmin_aal2() and ams_private.is_programme_lead_aal2() then
    if p_action not in ('executive_kpis','benchmark_ranking','coverage_funnel','paired_dumbbell',
                         'enrolled_organizations','programme_reports') then
      raise sqlstate 'PT403' using message='forbidden';
    end if;
    selected := ams_private.selected_programme(p_payload);
    if p_payload->>'branch_id' is not null and not exists (
      select from ams_private.branches b join ams_private.programme_participants pp
        on pp.organization_id=b.organization_id and pp.active and pp.programme_id=selected
      where b.id=(p_payload->>'branch_id')::uuid
    ) then raise sqlstate 'PT403' using message='forbidden'; end if;
    p_payload := coalesce(p_payload,'{}') || jsonb_build_object('programme_id',selected);
  end if;
  return ams_private.system_outlook_command(p_action,p_payload);
exception when invalid_text_representation then raise sqlstate 'PT422' using message='validation_failed';
end $$;

create function public.programme_window_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  op text := payload->>'operation';
  win uuid := nullif(btrim(payload->>'window_id'),'')::uuid;
  selected uuid;
  result jsonb;
begin
  if op='list_releases' then
    result := ams_private.programme_window_command(payload);
    return jsonb_build_object('releases',coalesce((
      select jsonb_agg(item order by ord)
      from jsonb_array_elements(result->'releases') with ordinality as r(item,ord)
      where item->>'window_id' is null or exists (
        select from ams_private.programme_windows w join ams_private.programme_participants pp
          on pp.programme_id=w.programme_id and pp.active
        where w.id=(item->>'window_id')::uuid and pp.organization_id=(payload->>'organization_id')::uuid)
    ),'[]'::jsonb));
  elsif op='check_window_completion' then
    if not exists (
      select from ams_private.programme_windows w join ams_private.programme_participants pp
        on pp.programme_id=w.programme_id and pp.active
      join ams_private.assessment_sessions s on s.organization_id=pp.organization_id
      where w.id=win and s.id=(payload->>'session_id')::uuid
    ) then raise sqlstate 'PT403' using message='forbidden'; end if;
  elsif not ams_private.is_sysadmin_aal2() then
    selected := ams_private.selected_programme(payload);
    if op in ('assign_designated_test','publish_announcement') and not exists (
      select from ams_private.programme_windows where id=win and programme_id=selected
    ) then raise sqlstate 'PT403' using message='forbidden'; end if;
    if op='publish_announcement' and not exists (
      select from ams_private.protocol_versions v join ams_private.protocols p on p.id=v.protocol_id
      where v.id=(payload->>'protocol_version_id')::uuid and p.scope='shared'
    ) then raise sqlstate 'PT403' using message='forbidden'; end if;
    payload := payload || jsonb_build_object('programme_id',selected);
  end if;
  if op='publish_announcement' and exists (
    select from ams_private.protocol_release_announcements
    where occurrence_id=(payload->>'occurrence_id')::uuid
      and (window_id is distinct from win or protocol_version_id is distinct from (payload->>'protocol_version_id')::uuid)
  ) then raise sqlstate 'PT403' using message='forbidden'; end if;
  return ams_private.programme_window_command(payload);
exception when invalid_text_representation then raise sqlstate 'PT422' using message='validation_failed';
end $$;

-- Use the selected programme as a constraint on the actual resource, never as proof of ownership.
create function ams_private.check_report_scope(payload jsonb) returns uuid
language plpgsql stable set search_path='' as $$
declare
  selected uuid := ams_private.selected_programme(payload);
  op text := payload->>'operation';
  permitted boolean;
begin
  case
    when op='list_cycles_and_snapshots' then permitted := true;
    when op='create_cycle' then
      select exists (select from ams_private.programme_windows b, ams_private.programme_windows f
        where b.id=(payload->>'baseline_window_id')::uuid and f.id=(payload->>'followup_window_id')::uuid
          and b.programme_id=selected and f.programme_id=selected) into permitted;
    when op in ('freeze_snapshot','list_releases') then
      select exists (select from ams_private.programme_cycles
        where id=(payload->>'cycle_id')::uuid and programme_id=selected) into permitted;
    when op in ('get_snapshot','approve_release','evaluate_snapshot_release','query_filtered_slice') then
      select exists (select from ams_private.programme_report_snapshots s
        join ams_private.programme_cycles c on c.id=s.cycle_id and c.programme_id=selected
        where s.id=(payload->>'snapshot_id')::uuid and s.programme_id=selected) into permitted;
    when op='get_release' then
      select exists (select from ams_private.programme_report_releases
        where id=(payload->>'release_id')::uuid and programme_id=selected) into permitted;
    else raise sqlstate 'PT422' using message='validation_failed';
  end case;
  if not permitted then raise sqlstate 'PT403' using message='forbidden'; end if;
  return selected;
exception when invalid_text_representation then raise sqlstate 'PT422' using message='validation_failed';
end $$;
revoke all on function ams_private.check_report_scope(jsonb) from public,anon,authenticated,service_role;

create function public.programme_snapshot_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  -- Non-platform users retain the existing squad-only read path.
  if not ams_private.is_sysadmin_aal2() and ams_private.is_programme_lead_aal2() then
    payload := payload || jsonb_build_object('programme_id',ams_private.check_report_scope(payload));
  end if;
  return ams_private.programme_snapshot_command(payload);
end $$;

create function public.government_privacy_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if not ams_private.is_sysadmin_aal2() then perform ams_private.check_report_scope(payload); end if;
  return ams_private.government_privacy_command(payload);
end $$;

revoke all on function public.platform_user_command(text,jsonb),public.system_outlook_command(text,jsonb),
  public.programme_window_command(jsonb),public.programme_snapshot_command(jsonb),
  public.government_privacy_command(jsonb) from public,anon,service_role;
grant execute on function public.platform_user_command(text,jsonb),public.system_outlook_command(text,jsonb),
  public.programme_window_command(jsonb),public.programme_snapshot_command(jsonb),
  public.government_privacy_command(jsonb) to authenticated;

-- Carry the authorized snapshot programme through the nested privacy evaluation.

create or replace function public.programme_release_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  v_snap_id uuid;
  v_cycle_id uuid;
  v_rel_id uuid;
  v_note text;
  v_repl_reason text;
  v_prev_rel ams_private.programme_report_releases;
  v_next_ver integer := 1;
  v_release_payload jsonb;
  v_frozen_inputs jsonb;
  v_pairs_digest text;
  snap ams_private.programme_report_snapshots;
  rel ams_private.programme_report_releases;
  ts timestamptz := clock_timestamp();
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if not (ams_private.is_programme_lead_aal2() or ams_private.is_sysadmin_aal2()) then
    raise exception 'forbidden' using errcode = 'PT403';
  end if;

  if not ams_private.is_sysadmin_aal2() then perform ams_private.check_report_scope(payload); end if;

  if op = 'approve_release' then
    begin
      v_snap_id := (payload->>'snapshot_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_note := nullif(btrim(coalesce(payload->>'approval_note', '')), '');
    v_repl_reason := nullif(btrim(coalesce(payload->>'replacement_reason', '')), '');
    if v_snap_id is null or v_note is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    select * into snap from ams_private.programme_report_snapshots where id = v_snap_id for update;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;
    if snap.status <> 'draft' then
      raise exception 'snapshot_already_released' using errcode = 'PT409';
    end if;

    select * into v_prev_rel
      from ams_private.programme_report_releases
     where cycle_id = snap.cycle_id and status = 'released'
     for update;

    if found then
      if v_repl_reason is null then
        raise exception 'replacement_reason_required' using errcode = 'PT422';
      end if;
      v_next_ver := v_prev_rel.release_version + 1;
      update ams_private.programme_report_releases
         set status = 'superseded'
       where id = v_prev_rel.id;
      update ams_private.programme_report_snapshots
         set status = 'superseded'
       where id = v_prev_rel.snapshot_id;
    end if;

    -- Evaluate privacy-safe release payload (10-athlete floor + complementary suppression)
    v_release_payload := public.government_privacy_command(jsonb_build_object(
      'operation', 'evaluate_snapshot_release', 'programme_id', snap.programme_id,
      'snapshot_id', snap.id
    ));

    select encode(sha256(convert_to(coalesce(string_agg(
      athlete_id::text || ':' || baseline_result_id::text || ':' || followup_result_id::text,
      ',' order by athlete_id
    ), ''), 'UTF8')), 'hex')
      into v_pairs_digest
      from ams_private.programme_report_pairs
     where snapshot_id = snap.id;

    v_frozen_inputs := snap.input_summary || jsonb_build_object(
      'snapshot_id', snap.id,
      'snapshot_version', snap.version_number,
      'pairs_sha256', v_pairs_digest
    );

    update ams_private.programme_report_snapshots
       set status = 'released'
     where id = snap.id;

    insert into ams_private.programme_report_releases (
      programme_id, cycle_id, snapshot_id, release_version, status,
      supersedes_release_id, replacement_reason,
      approved_by, approved_at, approval_note,
      frozen_inputs, release_payload
    ) values (
      snap.programme_id, snap.cycle_id, snap.id, v_next_ver, 'released',
      v_prev_rel.id, v_repl_reason,
      caller_id, ts, v_note,
      v_frozen_inputs, v_release_payload
    ) returning id into v_rel_id;

    return jsonb_build_object(
      'release_id', v_rel_id,
      'release_version', v_next_ver,
      'status', 'released',
      'supersedes_release_id', v_prev_rel.id,
      'replacement_reason', v_repl_reason,
      'approved_at', ts,
      'frozen_inputs', v_frozen_inputs,
      'release_payload', v_release_payload
    );

  elsif op = 'get_release' then
    begin
      v_rel_id := (payload->>'release_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select * into rel from ams_private.programme_report_releases where id = v_rel_id;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;

    return jsonb_build_object(
      'release_id', rel.id,
      'cycle_id', rel.cycle_id,
      'snapshot_id', rel.snapshot_id,
      'release_version', rel.release_version,
      'status', rel.status,
      'supersedes_release_id', rel.supersedes_release_id,
      'replacement_reason', rel.replacement_reason,
      'approved_by', rel.approved_by,
      'approved_at', rel.approved_at,
      'approval_note', rel.approval_note,
      'frozen_inputs', rel.frozen_inputs,
      'release_payload', rel.release_payload
    );

  elsif op = 'list_releases' then
    begin
      v_cycle_id := (payload->>'cycle_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    return jsonb_build_object(
      'cycle_id', v_cycle_id,
      'releases', coalesce((
        select jsonb_agg(jsonb_build_object(
          'release_id', r.id,
          'snapshot_id', r.snapshot_id,
          'release_version', r.release_version,
          'status', r.status,
          'supersedes_release_id', r.supersedes_release_id,
          'replacement_reason', r.replacement_reason,
          'approved_at', r.approved_at,
          'pairs_sha256', r.frozen_inputs->>'pairs_sha256',
          'city_paired', r.release_payload->'city'->'paired'
        ) order by r.release_version asc)
        from ams_private.programme_report_releases r
        where r.cycle_id = v_cycle_id
      ), '[]'::jsonb)
    );
  else
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;
end $$;
