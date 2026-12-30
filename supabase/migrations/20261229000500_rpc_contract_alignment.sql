-- PR-7: Align backend SQL RPC contracts with contracts/rpc-boundaries.json (Finding 12).
-- Covers:
--   1. staff_invitation_command('issue'): allow role_templates.allowed_actions (incl. register_athletes) & reject empty actions
--   2. storage_media_command('confirm_upload'): atomically attach initial profile_photo to athletes.photo_ref
--   3. roster_import_command: branch-scoped register_athletes across stage_batch (incl. empty-batch & caller/fingerprint/scope replay guards), list_batches, confirm_ready_rows, correct_row
--   4. transfer_command('list_escalations'): System Administrator AAL2 overdue/disputed transfer queue
--   5. event_finalization_command('review_late_sync'): fix ambiguous "payload" column reference (42702) & guard conflicting re-reviews
--   6. recovery_command('get_availability'): scoped org-level operational availability (episode-scoped restrictions, clinical fields redacted)
--   7. report_export_command('generate_export', 'list_exports', 'download_export'): scoped org-template exports persisting included_enrolment_ids & recovery_enrolment_ids for per-enrolment reauthorization, validated templates/sections, period filtering, and recovery omission

-- 1. staff_invitation_command: consult ams_private.role_templates.allowed_actions & reject empty actions.
create or replace function public.staff_invitation_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  request_key uuid;
  body_hash bytea := sha256(convert_to(payload::text, 'UTF8'));
  prior ams_private.invitation_receipts;
  invite ams_private.invitations;
  org uuid;
  link uuid;
  target uuid;
  platform_admin boolean;
  platform_ok boolean;
  v_allowed_actions text[];
  allowed_keys text[] := array['operation', 'request_id'];
begin
  if not ams_private.assured() then raise sqlstate 'PT403' using message = 'mfa_required'; end if;
  if op = 'issue' then
    allowed_keys := allowed_keys || array['organization_id', 'branch_id', 'site_id', 'team_id', 'role', 'email', 'actions'];
  elsif op = 'list' then allowed_keys := array_append(allowed_keys, 'organization_id');
  elsif op in ('revoke', 'resend') then allowed_keys := array_append(allowed_keys, 'invitation_id');
  elsif op = 'accept' then allowed_keys := array_append(allowed_keys, 'secret');
  else raise sqlstate 'PT422' using message = 'validation_failed';
  end if;
  if not (payload ?& allowed_keys) or payload - allowed_keys <> '{}'::jsonb
     or exists(select from jsonb_each(payload) f where f.key <> 'actions'
       and jsonb_typeof(f.value) <> 'string' and not (f.key in ('branch_id', 'site_id', 'team_id') and f.value = 'null')) then
    raise sqlstate 'PT422' using message = 'validation_failed';
  end if;
  request_key := (payload->>'request_id')::uuid;
  perform pg_advisory_xact_lock(hashtextextended(caller_id::text || op || request_key::text, 0));
  select * into prior from ams_private.invitation_receipts
    where caller = caller_id and operation = op and request_id = request_key;
  if prior.fingerprint <> body_hash then raise sqlstate 'PT409' using message = 'conflict'; end if;

  if op = 'accept' then
    link := (payload->>'secret')::uuid;
    select * into invite from ams_private.invitations where secret_hash = sha256(uuid_send(link)) for update;
    if not found or prior.caller is not null or invite.state <> 'pending'
       or invite.issued_at + interval '168 hours' <= clock_timestamp()
       or (invite.recipient is not null and invite.recipient <> caller_id)
       or not exists(select from ams_private.organizations where id = invite.organization_id and active)
       or not exists(select from auth.users u where u.id = caller_id and u.email_confirmed_at is not null
         and lower(btrim(u.email)) = lower(btrim(invite.email))) then
      raise sqlstate 'PT404' using message = 'invitation_unavailable';
    end if;
    if not ams_private.assured(invite.organization_id) then raise sqlstate 'PT403' using message = 'mfa_required'; end if;
    if not ams_private.accept_invitation(link) then raise sqlstate 'PT404' using message = 'invitation_unavailable'; end if;
    insert into ams_private.invitation_receipts values (caller_id, op, request_key, body_hash, invite.id);
    delete from ams_private.delivery_material where invitation_id = invite.id;
    return '{"accepted":true}';
  end if;

  if op in ('revoke', 'resend') then
    select * into invite from ams_private.invitations
      where id = (payload->>'invitation_id')::uuid and inviter = caller_id for update;
    if not found then raise sqlstate 'PT404' using message = 'invitation_unavailable'; end if;
    org := invite.organization_id;
  else
    org := (payload->>'organization_id')::uuid;
  end if;
  select exists(select from ams_private.platform_assignments p where p.user_id = caller_id
    and p.role = 'system_administrator' and p.revoked_at is null and p.starts_at <= statement_timestamp()
    and (p.ends_at is null or p.ends_at > statement_timestamp())) into platform_admin;
  platform_ok := platform_admin and ams_private.assured(null, true);
  if not ams_private.assured(org) or (platform_admin and not platform_ok) then
    raise sqlstate 'PT403' using message = 'mfa_required';
  end if;
  if not exists(select from ams_private.organizations where id = org and active) then
    raise sqlstate 'PT403' using message = 'forbidden';
  end if;
  if op = 'list' then
    if not platform_ok and not exists(select from ams_private.staff_assignments a
      where a.user_id = caller_id and a.organization_id = org and a.role = 'organization_administrator'
        and a.revoked_at is null and a.starts_at <= statement_timestamp()
        and (a.ends_at is null or a.ends_at > statement_timestamp()) and 'manage_invitations' = any(a.actions)) then
      raise sqlstate 'PT403' using message = 'forbidden';
    end if;
    insert into ams_private.invitation_receipts values (caller_id, op, request_key, body_hash, null)
      on conflict do nothing;
    return jsonb_build_object('invitations', coalesce((select jsonb_agg(ams_private.invite_metadata(i)
      order by i.issued_at desc, i.id) from ams_private.invitations i where i.organization_id = org
      and i.inviter = caller_id and (case when i.initial_admin then platform_ok else ams_private.issuer_covers(i) end)), '[]'));
  end if;

  if op = 'issue' then
    invite.organization_id := org;
    invite.branch_id := (payload->>'branch_id')::uuid;
    invite.site_id := (payload->>'site_id')::uuid;
    invite.team_id := (payload->>'team_id')::uuid;
    invite.email := lower(btrim(payload->>'email'));
    invite.role := payload->>'role';
    if invite.email !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'
      or length(invite.email) > 254 or jsonb_typeof(payload->'actions') <> 'array' then
      raise sqlstate 'PT422' using message = 'validation_failed';
    end if;
    invite.actions := array(select jsonb_array_elements_text(payload->'actions'));
    if coalesce(cardinality(invite.actions), 0) = 0 then
      raise sqlstate 'PT422' using message = 'validation_failed';
    end if;
    select rt.allowed_actions into v_allowed_actions
      from ams_private.role_templates rt
     where rt.role = invite.role;
    if not found
      or not (invite.actions <@ v_allowed_actions)
      or ('manage_invitations' = any(invite.actions) and invite.role <> 'organization_administrator') then
      raise sqlstate 'PT403' using message = 'forbidden';
    end if;
    invite.initial_admin := platform_ok and invite.role = 'organization_administrator'
      and invite.branch_id is null and invite.site_id is null and invite.team_id is null;
  end if;
  if not (case when invite.initial_admin then platform_ok else ams_private.issuer_covers(invite) end) then
    raise sqlstate 'PT403' using message = 'forbidden';
  end if;
  if prior.result_id is not null then
    target := prior.result_id;
  else
    link := gen_random_uuid();
    if invite.initial_admin and op <> 'revoke' then
      perform from ams_private.organizations where id = org for update;
      if exists(select from ams_private.staff_assignments where organization_id = org
        and role = 'organization_administrator' and revoked_at is null and (ends_at is null or ends_at > now()))
        or exists(select from ams_private.invitations where organization_id = org
          and initial_admin and state = 'pending' and id is distinct from invite.id
          and issued_at + interval '168 hours' > clock_timestamp()) then
        raise sqlstate 'PT409' using message = 'conflict';
      end if;
    end if;
    if op = 'issue' then
      select id into invite.recipient from auth.users where lower(email) = invite.email limit 1;
      insert into ams_private.invitations(secret_hash, inviter, email, recipient, organization_id, role,
        branch_id, site_id, team_id, actions, initial_admin)
      values (sha256(uuid_send(link)), caller_id, invite.email, invite.recipient, org, invite.role,
        invite.branch_id, invite.site_id, invite.team_id, invite.actions, invite.initial_admin)
      returning id into target;
    else
      target := ams_private.manage_invitation(invite.id, caller_id, op, sha256(uuid_send(link)));
      if target is null then raise sqlstate 'PT404' using message = 'invitation_unavailable'; end if;
      delete from ams_private.delivery_material where invitation_id = invite.id;
      if op = 'resend' then
        update ams_private.invitations set initial_admin = invite.initial_admin where id = target;
      end if;
    end if;
    if op <> 'revoke' then insert into ams_private.delivery_material values (target, link); end if;
    insert into ams_private.invitation_receipts values (caller_id, op, request_key, body_hash, target);
  end if;
  return (select ams_private.invite_metadata(i) from ams_private.invitations i where id = target);
exception when invalid_text_representation or check_violation or foreign_key_violation then
  raise sqlstate 'PT422' using message = 'validation_failed';
end $$;

revoke all on function public.staff_invitation_command(jsonb) from public, anon, service_role;
grant execute on function public.staff_invitation_command(jsonb) to authenticated;

-- 2. storage_media_command: atomically attach confirmed initial profile_photo to athletes.photo_ref
--    ONLY when photo_ref is null or 'pending-photo-upload' (preserving P71 replacement review for existing photos).
alter function public.storage_media_command(jsonb) rename to storage_media_command_v0056;
alter function public.storage_media_command_v0056(jsonb) set schema ams_private;
revoke all on function ams_private.storage_media_command_v0056(jsonb)
  from public, anon, authenticated, service_role;

create function public.storage_media_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_res jsonb;
  v_obj ams_private.storage_objects;
  v_cur_photo text;
  v_attached boolean := false;
begin
  v_res := ams_private.storage_media_command_v0056(payload);

  if payload->>'operation' = 'confirm_upload' and v_res->>'status' = 'confirmed' then
    select * into v_obj
      from ams_private.storage_objects
     where id = (v_res->>'storage_object_id')::uuid;

    if found and v_obj.purpose = 'profile_photo' and v_obj.athlete_id is not null then
      select a.photo_ref into v_cur_photo
        from ams_private.athletes a
       where a.id = v_obj.athlete_id
       for update;

      if v_cur_photo is null or v_cur_photo = 'pending-photo-upload' then
        update ams_private.athletes
           set photo_ref = v_obj.file_ref
         where id = v_obj.athlete_id;

        if not exists (
          select 1 from ams_private.evidence_files ef
           where ef.organization_id = v_obj.organization_id
             and ef.athlete_id = v_obj.athlete_id
             and ef.evidence_kind = 'profile_photo'
             and ef.file_ref = v_obj.file_ref
        ) then
          insert into ams_private.evidence_files (
            organization_id, athlete_id, evidence_kind, file_ref, is_current
          ) values (
            v_obj.organization_id, v_obj.athlete_id, 'profile_photo', v_obj.file_ref, true
          );
        end if;
        v_attached := true;
      elsif v_cur_photo = v_obj.file_ref then
        v_attached := true;
      end if;
    end if;

    v_res := v_res || jsonb_build_object('photo_attached', v_attached);
  end if;

  return v_res;
end $$;

revoke all on function public.storage_media_command(jsonb) from public, anon, service_role;
grant execute on function public.storage_media_command(jsonb) to authenticated;

-- 3. roster_import_command: authorize branch-scoped Branch Managers & Head Coaches holding register_athletes
--    strictly within their assigned branch across stage_batch, list_batches, confirm_ready_rows, and correct_row,
--    reject empty batches, and bind stage_batch retries to caller, fingerprint, and persisted scope.
alter table ams_private.roster_import_batches
  add column if not exists payload_fingerprint bytea;

create function ams_private.has_any_register_scope(p_org uuid) returns boolean
language sql stable set search_path = '' as $$
  select ams_private.is_org_admin(p_org)
    or exists (
      select 1
        from ams_private.staff_assignments a
        join ams_private.organizations o on o.id = a.organization_id and o.active
       where a.user_id = auth.uid()
         and a.organization_id = p_org
         and a.revoked_at is null
         and a.starts_at <= statement_timestamp()
         and (a.ends_at is null or a.ends_at > statement_timestamp())
         and cardinality(a.actions) > 0
         and 'register_athletes' = any(a.actions)
    )
$$;

revoke all on function ams_private.has_any_register_scope(uuid)
  from public, anon, authenticated, service_role;

alter function public.roster_import_command(jsonb) rename to roster_import_command_v0053;
alter function public.roster_import_command_v0053(jsonb) set schema ams_private;
revoke all on function ams_private.roster_import_command_v0053(jsonb)
  from public, anon, authenticated, service_role;

create function public.roster_import_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  org uuid;
  v_payload_org uuid;
  v_req_id uuid;
  v_batch_id uuid;
  v_row_id uuid;
  v_def_branch uuid;
  v_is_admin boolean := false;
  v_batch ams_private.roster_import_batches;
  v_row ams_private.roster_import_rows;
  v_new_branch uuid;
  v_new_team uuid;
  v_has_out_of_scope boolean := false;
  v_has_in_scope boolean := false;
  v_fp bytea;
  v_res jsonb;
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'stage_batch' then
    begin
      org := (payload->>'organization_id')::uuid;
      v_req_id := (payload->>'request_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if org is null or v_req_id is null
       or payload->'rows' is null or jsonb_typeof(payload->'rows') <> 'array'
       or jsonb_array_length(payload->'rows') = 0 then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if not ams_private.assured(org) or not ams_private.has_any_register_scope(org) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    v_is_admin := ams_private.is_org_admin(org);
    if not v_is_admin then
      select default_branch_id into v_def_branch from ams_private.organizations where id = org;
      begin
        select exists (
          select 1
            from jsonb_array_elements(payload->'rows') as r(item)
            cross join lateral (
              select
                coalesce(nullif(btrim(coalesce(r.item->>'branch_id', '')), '')::uuid, v_def_branch) as bid,
                nullif(btrim(coalesce(r.item->>'team_id', '')), '')::uuid as tid
            ) parsed
           where parsed.bid is null
              or not exists (select 1 from ams_private.branches b where b.id = parsed.bid and b.organization_id = org)
              or not ams_private.can_act(org, 'register_athletes', parsed.bid, null, parsed.tid)
        ) into v_has_out_of_scope;
      exception when invalid_text_representation then
        raise exception 'validation_failed' using errcode = 'PT422';
      end;
      if v_has_out_of_scope then
        raise exception 'forbidden' using errcode = 'PT403';
      end if;
    end if;

    v_fp := sha256(convert_to(
      jsonb_build_object(
        'source_calendar', coalesce(nullif(btrim(coalesce(payload->>'source_calendar', '')), ''), 'gregorian'),
        'rows', payload->'rows'
      )::text,
      'UTF8'
    ));

    -- Guard request_id replay: bind retries to caller, payload fingerprint, and persisted branch scope.
    select * into v_batch
      from ams_private.roster_import_batches
     where organization_id = org and request_id = v_req_id;
    if found then
      if v_batch.created_by <> caller_id
         or (v_batch.payload_fingerprint is not null and v_batch.payload_fingerprint <> v_fp) then
        raise exception 'conflict' using errcode = 'PT409';
      end if;
      if not v_is_admin and exists (
        select 1 from ams_private.roster_import_rows r
         where r.batch_id = v_batch.id
           and (r.branch_id is null or not ams_private.can_act(org, 'register_athletes', r.branch_id, null, r.team_id))
      ) then
        raise exception 'forbidden' using errcode = 'PT403';
      end if;
    end if;

    v_res := ams_private.roster_import_command(payload);
    update ams_private.roster_import_batches
       set payload_fingerprint = v_fp
     where id = (v_res->>'batch_id')::uuid
       and payload_fingerprint is null;
    return v_res;

  elsif op = 'list_batches' then
    begin
      org := (payload->>'organization_id')::uuid;
      v_batch_id := nullif(btrim(coalesce(payload->>'batch_id', '')), '')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if org is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if not ams_private.assured(org) or not ams_private.has_any_register_scope(org) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    v_is_admin := ams_private.is_org_admin(org);
    if v_is_admin then
      return ams_private.roster_import_command_v0053(payload);
    end if;

    return jsonb_build_object('batches', coalesce((
      with visible_rows as (
        select r.*
          from ams_private.roster_import_rows r
         where r.organization_id = org
           and (v_batch_id is null or r.batch_id = v_batch_id)
           and r.branch_id is not null
           and ams_private.can_act(org, 'register_athletes', r.branch_id, null, r.team_id)
      ),
      batch_agg as (
        select
          vr.batch_id,
          count(*) filter (where vr.validation_status = 'ready')::int as cnt_ready,
          count(*) filter (where vr.validation_status = 'possible_match')::int as cnt_possible,
          count(*) filter (where vr.validation_status = 'incomplete')::int as cnt_incomplete,
          count(*) filter (where vr.validation_status = 'invalid')::int as cnt_invalid,
          count(*) filter (where vr.validation_status = 'confirmed')::int as cnt_confirmed,
          jsonb_agg(jsonb_build_object(
            'row_id', vr.id,
            'row_number', vr.row_number,
            'given_name', vr.given_name,
            'father_name', vr.father_name,
            'grandfather_name', vr.grandfather_name,
            'date_of_birth', vr.date_of_birth,
            'branch_id', vr.branch_id,
            'team_id', vr.team_id,
            'validation_status', vr.validation_status,
            'validation_reason', vr.validation_reason,
            'athlete_id', vr.athlete_id,
            'enrolment_id', vr.enrolment_id
          ) order by vr.row_number asc) as rows_json
          from visible_rows vr
         group by vr.batch_id
      )
      select jsonb_agg(jsonb_build_object(
        'batch_id', b.id,
        'request_id', b.request_id,
        'source_calendar', b.source_calendar,
        'created_at', b.created_at,
        'counts', jsonb_build_object(
          'ready', ba.cnt_ready,
          'possible_match', ba.cnt_possible,
          'incomplete', ba.cnt_incomplete,
          'invalid', ba.cnt_invalid,
          'confirmed', ba.cnt_confirmed
        ),
        'rows', ba.rows_json
      ) order by b.created_at desc, b.id desc)
        from ams_private.roster_import_batches b
        join batch_agg ba on ba.batch_id = b.id
       where b.organization_id = org
    ), '[]'::jsonb));

  elsif op = 'confirm_ready_rows' then
    begin
      v_batch_id := (payload->>'batch_id')::uuid;
      v_payload_org := nullif(btrim(coalesce(payload->>'organization_id', '')), '')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if v_batch_id is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    select b.organization_id into org
      from ams_private.roster_import_batches b
     where b.id = v_batch_id;
    if not found then
      raise exception 'not_found' using errcode = 'PT404';
    end if;
    if v_payload_org is not null and v_payload_org <> org then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if not ams_private.assured(org) or not ams_private.has_any_register_scope(org) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    v_is_admin := ams_private.is_org_admin(org);
    if not v_is_admin then
      select
        exists (
          select 1 from ams_private.roster_import_rows r
           where r.batch_id = v_batch_id
             and (r.branch_id is null or not ams_private.can_act(org, 'register_athletes', r.branch_id, null, r.team_id))
        ),
        exists (
          select 1 from ams_private.roster_import_rows r
           where r.batch_id = v_batch_id
             and r.branch_id is not null
             and ams_private.can_act(org, 'register_athletes', r.branch_id, null, r.team_id)
        )
        into v_has_out_of_scope, v_has_in_scope;
      if v_has_out_of_scope or not v_has_in_scope then
        raise exception 'forbidden' using errcode = 'PT403';
      end if;
    end if;

    return ams_private.roster_import_command(payload);

  elsif op = 'correct_row' then
    begin
      v_row_id := (payload->>'row_id')::uuid;
      v_payload_org := nullif(btrim(coalesce(payload->>'organization_id', '')), '')::uuid;
      v_new_branch := nullif(btrim(coalesce(payload->>'branch_id', '')), '')::uuid;
      v_new_team := nullif(btrim(coalesce(payload->>'team_id', '')), '')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if v_row_id is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    select * into v_row from ams_private.roster_import_rows where id = v_row_id;
    if not found then
      raise exception 'not_found' using errcode = 'PT404';
    end if;
    org := v_row.organization_id;
    if v_payload_org is not null and v_payload_org <> org then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if not ams_private.assured(org) or not ams_private.has_any_register_scope(org) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if not ams_private.is_org_admin(org) then
      if v_row.branch_id is null or not ams_private.can_act(org, 'register_athletes', v_row.branch_id, null, v_row.team_id) then
        raise exception 'forbidden' using errcode = 'PT403';
      end if;
      if v_new_branch is not null and (
        not exists (select 1 from ams_private.branches b where b.id = v_new_branch and b.organization_id = org)
        or not ams_private.can_act(org, 'register_athletes', v_new_branch, null, coalesce(v_new_team, v_row.team_id))
      ) then
        raise exception 'forbidden' using errcode = 'PT403';
      end if;
    end if;

    return ams_private.roster_import_command(payload);
  end if;

  raise exception 'validation_failed' using errcode = 'PT422';
end $$;

revoke all on function public.roster_import_command(jsonb) from public, anon, service_role;
grant execute on function public.roster_import_command(jsonb) to authenticated;

-- 4. transfer_command: implement System Administrator AAL2 list_escalations for overdue (>72h) & disputed transfers.
alter function public.transfer_command(jsonb) rename to transfer_command_v0002;
alter function public.transfer_command_v0002(jsonb) set schema ams_private;
revoke all on function ams_private.transfer_command_v0002(jsonb)
  from public, anon, authenticated, service_role;

create function public.transfer_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  op text := payload->>'operation';
  ts timestamptz := clock_timestamp();
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'list_escalations' then
    if not ams_private.is_sysadmin_aal2() then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    return jsonb_build_object('escalations', coalesce((
      select jsonb_agg(jsonb_build_object(
        'transfer_id', tr.id,
        'athlete_id', tr.athlete_id,
        'athlete_label', a.given_name || ' ' || a.father_name || coalesce(' (' || a.ams_number || ')', ''),
        'from_organization_id', tr.from_organization_id,
        'from_org', coalesce(f_org.name, 'External'),
        'to_organization_id', tr.to_organization_id,
        'to_org', t_org.name,
        'kind', tr.kind,
        'status', tr.status,
        'state', case when tr.status = 'disputed' then 'disputed' else 'overdue_72h' end,
        'hours_pending', greatest(0, floor(extract(epoch from (ts - tr.notified_at)) / 3600)::int),
        'reason', tr.dispute_reason,
        'notified_at', tr.notified_at,
        'deadline_at', tr.deadline_at,
        'escalated_at', tr.escalated_at
      ) order by coalesce(tr.escalated_at, tr.deadline_at, tr.notified_at) asc, tr.id asc)
        from ams_private.transfer_requests tr
        join ams_private.athletes a on a.id = tr.athlete_id
        left join ams_private.organizations f_org on f_org.id = tr.from_organization_id
        join ams_private.organizations t_org on t_org.id = tr.to_organization_id
       where tr.status in ('escalated', 'disputed')
          or (tr.status = 'pending' and tr.deadline_at <= ts)
    ), '[]'::jsonb));
  end if;

  return ams_private.transfer_command_v0002(payload);
end $$;

revoke all on function public.transfer_command(jsonb) from public, anon, service_role;
grant execute on function public.transfer_command(jsonb) to authenticated;

-- 5. event_finalization_command: fix ambiguous "payload" column reference (42702) in review_late_sync
--    and guard against overwriting an already-decided late-sync review (PT409 conflict).
alter function public.event_finalization_command(jsonb) rename to event_finalization_command_v0003;
alter function public.event_finalization_command_v0003(jsonb) set schema ams_private;
revoke all on function ams_private.event_finalization_command_v0003(jsonb)
  from public, anon, authenticated, service_role;

create function public.event_finalization_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  v_late_id uuid;
  v_decision text;
  v_reason text;
  lr ams_private.late_sync_reviews;
  ev ams_private.assessment_events;
  ts timestamptz := clock_timestamp();
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'review_late_sync' then
    begin
      v_late_id := (payload->>'late_review_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_decision := coalesce(btrim(payload->>'decision'), '');
    v_reason := nullif(btrim(coalesce(payload->>'reason', '')), '');
    if v_late_id is null or v_decision not in ('accepted', 'rejected') or v_reason is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    select * into lr from ams_private.late_sync_reviews where id = v_late_id for update;
    if not found then raise exception 'not_found' using errcode = 'PT404'; end if;

    select * into ev from ams_private.assessment_events where id = lr.event_id for share;
    if not ams_private.assured(ev.organization_id)
       or not ams_private.can_act(ev.organization_id, 'finalize', ev.branch_id, ev.site_id, ev.team_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    if lr.status <> 'pending_review' then
      if lr.status = v_decision then
        return jsonb_build_object('late_review_id', lr.id, 'status', lr.status, 'replayed', true);
      end if;
      raise exception 'conflict' using errcode = 'PT409';
    end if;

    update ams_private.late_sync_reviews
       set status = v_decision,
           reviewed_by = caller_id,
           reviewed_at = ts,
           review_reason = v_reason
     where id = lr.id;

    return jsonb_build_object('late_review_id', lr.id, 'status', v_decision);
  end if;

  return ams_private.event_finalization_command_v0003(payload);
end $$;

revoke all on function public.event_finalization_command(jsonb) from public, anon, service_role;
grant execute on function public.event_finalization_command(jsonb) to authenticated;

-- 6. recovery_command: support scoped org-level operational get_availability summary when enrolment_id is omitted
--    (episode-linked restrictions scoped through their episode enrolment; athlete-wide restrictions preserved; clinical fields redacted).
alter function public.recovery_command(jsonb) rename to recovery_command_v0002;
alter function public.recovery_command_v0002(jsonb) set schema ams_private;
revoke all on function ams_private.recovery_command_v0002(jsonb)
  from public, anon, authenticated, service_role;

create function public.recovery_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  op text := payload->>'operation';
  org uuid;
  v_enr_raw text := nullif(btrim(coalesce(payload->>'enrolment_id', '')), '');
  v_roster jsonb;
  v_episodes jsonb;
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'get_availability' and v_enr_raw is null then
    begin
      org := (payload->>'organization_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if org is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if not ams_private.assured(org) or not ams_private.scope_permitted(org) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    with scoped_enrolments as (
      select e.id as enrolment_id, e.athlete_id, a.given_name, a.father_name
        from ams_private.enrolments e
        join ams_private.athletes a on a.id = e.athlete_id
       where e.organization_id = org
         and e.status = 'active'
         and ams_private.can_view_enrolment(e.id)
    ),
    enr_restrictions as (
      select
        se.enrolment_id,
        se.athlete_id,
        se.given_name || ' ' || se.father_name as athlete_name,
        count(pr.id)::int as active_cnt,
        count(pr.id) filter (where cardinality(pr.conditional_protocols) = 0)::int as full_block_cnt
        from scoped_enrolments se
        left join ams_private.participation_restrictions pr
          on pr.organization_id = org
         and pr.athlete_id = se.athlete_id
         and pr.active
         and (
           pr.episode_id is null
           or exists (
             select 1 from ams_private.injury_episodes ep_match
              where ep_match.id = pr.episode_id
                and ep_match.enrolment_id = se.enrolment_id
                and ep_match.organization_id = org
           )
         )
       group by se.enrolment_id, se.athlete_id, se.given_name, se.father_name
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'athlete_id', r.athlete_id,
      'enrolment_id', r.enrolment_id,
      'name', r.athlete_name,
      'availability', case
        when r.active_cnt = 0 then 'available'
        when r.full_block_cnt > 0 then 'restricted'
        else 'conditional'
      end,
      'active_restriction_count', r.active_cnt
    ) order by r.athlete_name asc, r.enrolment_id asc), '[]'::jsonb)
      into v_roster
      from enr_restrictions r;

    with scoped_enrolments as (
      select e.id as enrolment_id, e.athlete_id, a.given_name || ' ' || a.father_name as athlete_name
        from ams_private.enrolments e
        join ams_private.athletes a on a.id = e.athlete_id
       where e.organization_id = org
         and e.status = 'active'
         and ams_private.can_view_enrolment(e.id)
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'episode_id', ep.id,
      'enrolment_id', ep.enrolment_id,
      'athlete_id', ep.athlete_id,
      'athlete_name', se.athlete_name,
      'status', ep.status,
      'onset_date', ep.onset_date,
      'review_date', ep.review_date,
      'restrictions', coalesce((
        select jsonb_agg(jsonb_build_object(
          'scope_kind', pr.scope_kind,
          'target_code', pr.target_code,
          'conditional_protocols', pr.conditional_protocols,
          'review_date', pr.review_date
        ) order by pr.recorded_at, pr.id)
          from ams_private.participation_restrictions pr
         where pr.episode_id = ep.id and pr.active
      ), '[]'::jsonb)
    ) order by (ep.status = 'active') desc, ep.onset_date desc, ep.id desc), '[]'::jsonb)
      into v_episodes
      from ams_private.injury_episodes ep
      join scoped_enrolments se on se.enrolment_id = ep.enrolment_id
     where ep.organization_id = org;

    return jsonb_build_object(
      'organization_id', org,
      'restricted_access', false,
      'roster', v_roster,
      'episodes', v_episodes
    );
  end if;

  return ams_private.recovery_command_v0002(payload);
end $$;

revoke all on function public.recovery_command(jsonb) from public, anon, service_role;
grant execute on function public.recovery_command(jsonb) to authenticated;

-- 7. report_export_command: support scoped org-template generate_export with validated template/sections,
--    period date-range filtering, persisted included_enrolment_ids + recovery_enrolment_ids for per-enrolment
--    reauthorization on list_exports and download_export, and explicit omission of unauthorized recovery sections.
alter table ams_private.report_exports alter column enrolment_id drop not null;
alter table ams_private.report_exports alter column branch_id drop not null;
alter table ams_private.report_exports add column if not exists template_key text;
alter table ams_private.report_exports add column if not exists period_label text;
alter table ams_private.report_exports add column if not exists included_enrolment_ids uuid[] not null default '{}';
alter table ams_private.report_exports add column if not exists recovery_enrolment_ids uuid[] not null default '{}';

alter function public.report_export_command(jsonb) rename to report_export_command_v0002;
alter function public.report_export_command_v0002(jsonb) set schema ams_private;
revoke all on function ams_private.report_export_command_v0002(jsonb)
  from public, anon, authenticated, service_role;

create function public.report_export_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  org uuid;
  v_enr_raw text := nullif(btrim(coalesce(payload->>'enrolment_id', '')), '');
  v_tpl_key text;
  v_period text;
  v_fmt text;
  v_req_sections text[];
  v_inc_sections text[] := '{}';
  v_omit_sections text[] := '{}';
  v_sec text;
  v_is_rec_sec boolean;
  v_contains_rec boolean := false;
  v_scope_branch uuid;
  v_branch_cnt integer := 0;
  v_all_scoped_enrs uuid[] := '{}';
  v_rec_allowed_enrs uuid[] := '{}';
  v_included_enrs uuid[] := '{}';
  v_rec_included_enrs uuid[] := '{}';
  v_anchor_date date;
  v_start_date date;
  v_end_date date;
  v_want_assessments boolean := false;
  v_want_roster boolean := false;
  v_want_idp boolean := false;
  v_sections_json jsonb := '{}'::jsonb;
  v_headers jsonb := '["Athlete","AMS Number","Protocol","Metric","Measured Value","Unit","Date"]'::jsonb;
  v_rows jsonb := '[]'::jsonb;
  v_rec_rows jsonb := '[]'::jsonb;
  v_manifest jsonb;
  v_exp_id uuid;
  v_exp ams_private.report_exports;
  ts timestamptz := clock_timestamp();
  c_valid_templates constant text[] := array[
    'individual', 'team', 'event', 'recovery', 'organization', 'government', 'default'
  ];
  c_valid_sections constant text[] := array[
    'profile', 'assessments', 'development_plan', 'recovery_summary', 'benchmarks',
    'results', 'idp', 'peer', 'recovery_hist', 'participation', 'squad_results',
    'priorities', 'attendance', 'completed', 'episodes', 'references',
    'branches', 'trends', 'disclosure', 'pairs', 'methods'
  ];
  c_recovery_sections constant text[] := array[
    'recovery_summary', 'recovery_hist', 'episodes', 'references'
  ];
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'generate_export' and v_enr_raw is null then
    begin
      org := (payload->>'organization_id')::uuid;
      v_start_date := nullif(btrim(coalesce(payload->>'start_date', '')), '')::date;
      v_end_date := nullif(btrim(coalesce(payload->>'end_date', '')), '')::date;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_tpl_key := lower(nullif(btrim(coalesce(payload->>'template_key', '')), ''));
    v_period := coalesce(nullif(btrim(coalesce(payload->>'period', '')), ''), '30 days');
    v_fmt := lower(btrim(coalesce(payload->>'format', 'pdf')));
    if org is null or v_tpl_key is null
       or not (v_tpl_key = any(c_valid_templates))
       or v_fmt not in ('pdf', 'xlsx') then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if not ams_private.assured(org) or not ams_private.scope_permitted(org) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    -- Derive optional single-branch metadata cleanly without min(uuid).
    if not ams_private.is_org_admin(org) then
      select count(distinct a.branch_id), min(a.branch_id::text)::uuid
        into v_branch_cnt, v_scope_branch
        from ams_private.staff_assignments a
       where a.user_id = caller_id
         and a.organization_id = org
         and a.revoked_at is null
         and a.starts_at <= statement_timestamp()
         and (a.ends_at is null or a.ends_at > statement_timestamp())
         and cardinality(a.actions) > 0;
      if v_branch_cnt <> 1 then
        v_scope_branch := null;
      end if;
    end if;

    if payload ? 'sections' and jsonb_typeof(payload->'sections') <> 'array' then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    select coalesce(array_agg(distinct btrim(x)), '{}') into v_req_sections
      from jsonb_array_elements_text(coalesce(payload->'sections', '["assessments"]'::jsonb)) as x
     where btrim(x) <> '';
    if coalesce(array_length(v_req_sections, 1), 0) = 0 then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    -- Snapshot visible active enrolments and evaluate per-enrolment recovery authority via can_view_restricted_recovery(org, enrolment_id).
    select
      coalesce(array_agg(e.id order by e.id), '{}'),
      coalesce(array_agg(e.id order by e.id) filter (where ams_private.can_view_restricted_recovery(org, e.id)), '{}')
      into v_all_scoped_enrs, v_rec_allowed_enrs
      from ams_private.enrolments e
     where e.organization_id = org
       and e.status = 'active'
       and ams_private.can_view_enrolment(e.id);

    foreach v_sec in array v_req_sections loop
      if not (v_sec = any(c_valid_sections)) then
        raise exception 'validation_failed' using errcode = 'PT422';
      end if;
      v_is_rec_sec := (v_sec = any(c_recovery_sections));
      if v_is_rec_sec and cardinality(v_rec_allowed_enrs) = 0 then
        v_omit_sections := array_append(v_omit_sections, v_sec);
      else
        v_inc_sections := array_append(v_inc_sections, v_sec);
        if v_is_rec_sec then
          v_contains_rec := true;
        end if;
      end if;
    end loop;

    -- Resolve period window (explicit ISO dates or relative days anchored to latest org verified assessment date).
    if v_start_date is null then
      select coalesce(max(r.assessment_date), current_date)
        into v_anchor_date
        from ams_private.performance_results r
       where r.organization_id = org
         and r.enrolment_id = any(v_all_scoped_enrs)
         and r.verified and not r.is_reversed;
      if lower(v_period) in ('7 days', 'last 7 days') then
        v_start_date := v_anchor_date - 7;
      elsif lower(v_period) in ('30 days', 'last 30 days') then
        v_start_date := v_anchor_date - 30;
      elsif lower(v_period) in ('90 days', 'last 90 days') then
        v_start_date := v_anchor_date - 90;
      elsif lower(v_period) in ('year to date', 'ytd') then
        v_start_date := date_trunc('year', v_anchor_date)::date;
      elsif lower(v_period) in ('current season', '365 days', '1 year') then
        v_start_date := v_anchor_date - 365;
      end if;
    end if;

    v_want_assessments := v_inc_sections && array['assessments', 'results', 'squad_results', 'trends', 'completed', 'benchmarks', 'peer', 'pairs', 'methods', 'disclosure'];
    v_want_roster := v_inc_sections && array['profile', 'participation', 'attendance', 'branches'];
    v_want_idp := v_inc_sections && array['development_plan', 'idp', 'priorities'];

    -- Build ONLY requested authorized sections and collect exact exported enrolment IDs.
    if v_want_assessments then
      with scoped_results as (
        select
          e.id as enrolment_id,
          a.given_name || ' ' || a.father_name as athlete_name,
          coalesce(a.ams_number, 'Unassigned') as ams_number,
          r.protocol_code,
          r.metric_code,
          r.measured_value,
          r.unit,
          r.assessment_date
          from ams_private.enrolments e
          join ams_private.athletes a on a.id = e.athlete_id
          join ams_private.performance_results r
            on r.organization_id = org
           and r.enrolment_id = e.id
           and r.verified
           and not r.is_reversed
         where e.id = any(v_all_scoped_enrs)
           and (v_start_date is null or r.assessment_date >= v_start_date)
           and (v_end_date is null or r.assessment_date <= v_end_date)
         order by r.assessment_date desc, a.given_name asc, r.id desc
      )
      select
        coalesce(jsonb_agg(jsonb_build_array(
          sr.athlete_name, sr.ams_number, sr.protocol_code, sr.metric_code,
          sr.measured_value, sr.unit, sr.assessment_date
        )), '[]'::jsonb),
        coalesce(array_agg(distinct sr.enrolment_id), '{}')
        into v_rows, v_included_enrs
        from scoped_results sr;

      v_sections_json := v_sections_json || jsonb_build_object(
        'assessments', jsonb_build_object('headers', v_headers, 'rows', v_rows)
      );
    end if;

    if v_want_roster then
      with scoped_roster as (
        select
          e.id as enrolment_id,
          a.given_name || ' ' || a.father_name as athlete_name,
          coalesce(a.ams_number, 'Unassigned') as ams_number,
          coalesce(br.name, 'Main branch') as branch_name,
          e.status
          from ams_private.enrolments e
          join ams_private.athletes a on a.id = e.athlete_id
          left join ams_private.enrolment_branches eb
            on eb.enrolment_id = e.id and eb.is_primary and eb.ends_at is null
          left join ams_private.branches br on br.id = eb.branch_id
         where e.id = any(v_all_scoped_enrs)
         order by a.given_name asc, e.id asc
      )
      select
        coalesce(jsonb_agg(jsonb_build_array(
          sr.athlete_name, sr.ams_number, sr.branch_name, sr.status
        )), '[]'::jsonb),
        array(select distinct unnest(v_included_enrs || coalesce(array_agg(sr.enrolment_id), '{}')))
        into v_rec_rows, v_included_enrs
        from scoped_roster sr;

      v_sections_json := v_sections_json || jsonb_build_object(
        'roster', jsonb_build_object('headers', '["Athlete","AMS Number","Branch","Status"]'::jsonb, 'rows', v_rec_rows)
      );
      if jsonb_array_length(v_rows) = 0 then
        v_headers := '["Athlete","AMS Number","Branch","Status"]'::jsonb;
        v_rows := v_rec_rows;
      end if;
    end if;

    if v_want_idp then
      v_sections_json := v_sections_json || jsonb_build_object('development_plan', coalesce((
        select jsonb_agg(jsonb_build_object(
          'athlete_name', a.given_name || ' ' || a.father_name,
          'strengths', dp.strengths,
          'improvement_areas', dp.improvement_areas,
          'recommendations', dp.recommendations
        ) order by a.given_name asc, dp.enrolment_id asc)
          from ams_private.development_plans dp
          join ams_private.enrolments e on e.id = dp.enrolment_id
          join ams_private.athletes a on a.id = e.athlete_id
         where dp.enrolment_id = any(v_all_scoped_enrs)
      ), '[]'::jsonb));
      v_included_enrs := array(
        select distinct unnest(v_included_enrs || coalesce((
          select array_agg(dp.enrolment_id)
            from ams_private.development_plans dp
           where dp.enrolment_id = any(v_all_scoped_enrs)
        ), '{}'))
      );
    end if;

    if v_contains_rec then
      with scoped_rec as (
        select
          ep.enrolment_id,
          a.given_name || ' ' || a.father_name as athlete_name,
          ep.episode_label,
          ep.body_area,
          ep.onset_date,
          ep.status
          from ams_private.injury_episodes ep
          join ams_private.athletes a on a.id = ep.athlete_id
         where ep.organization_id = org
           and ep.enrolment_id = any(v_rec_allowed_enrs)
         order by ep.onset_date desc, ep.id desc
      )
      select
        coalesce(jsonb_agg(jsonb_build_object(
          'athlete_name', sr.athlete_name,
          'episode_label', sr.episode_label,
          'body_area', sr.body_area,
          'onset_date', sr.onset_date,
          'status', sr.status
        )), '[]'::jsonb),
        coalesce(array_agg(distinct sr.enrolment_id), '{}')
        into v_rec_rows, v_rec_included_enrs
        from scoped_rec sr;

      v_sections_json := v_sections_json || jsonb_build_object('recovery_summary', v_rec_rows);
      v_included_enrs := array(select distinct unnest(v_included_enrs || v_rec_included_enrs));
      if jsonb_array_length(v_rows) = 0 and jsonb_array_length(v_rec_rows) > 0 then
        v_headers := '["Athlete","Episode","Body Area","Onset Date","Status"]'::jsonb;
        select coalesce(jsonb_agg(jsonb_build_array(
          r->>'athlete_name', r->>'episode_label', r->>'body_area', r->>'onset_date', r->>'status'
        )), '[]'::jsonb) into v_rows from jsonb_array_elements(v_rec_rows) r;
      end if;
    end if;

    -- Fallback: when assessments requested but no results exist in period, preserve empty rows (never leak other sections).
    if cardinality(v_included_enrs) = 0 then
      v_included_enrs := v_all_scoped_enrs;
    end if;

    v_manifest := jsonb_build_object(
      'format', v_fmt,
      'mime_type', case when v_fmt = 'pdf' then 'application/pdf'
                        else 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' end,
      'template_key', v_tpl_key,
      'period', v_period,
      'included_sections', v_inc_sections,
      'omitted_sections', v_omit_sections,
      'headers', v_headers,
      'rows', v_rows,
      'sections', v_sections_json,
      'chart_sources', '[]'::jsonb,
      'hidden_cells', '[]'::jsonb
    );

    insert into ams_private.report_exports (
      organization_id, enrolment_id, branch_id, template_key, period_label, format,
      included_sections, omitted_sections, contains_recovery,
      included_enrolment_ids, recovery_enrolment_ids,
      payload_manifest, generated_by, generated_at
    ) values (
      org, null, v_scope_branch, v_tpl_key, v_period, v_fmt,
      v_inc_sections, v_omit_sections, v_contains_rec,
      v_included_enrs, v_rec_included_enrs,
      v_manifest, caller_id, ts
    ) returning id into v_exp_id;

    perform ams_private.log_audit_event(
      'report_exported', 'reporting', caller_id, org,
      'report_export', v_exp_id::text,
      'Generated scoped ' || upper(v_fmt) || ' report (' || v_tpl_key || ')',
      jsonb_build_object(
        'template_key', v_tpl_key,
        'period', v_period,
        'format', v_fmt,
        'contains_recovery', v_contains_rec,
        'row_count', jsonb_array_length(v_rows)
      )
    );

    return jsonb_build_object(
      'export_id', v_exp_id,
      'format', v_fmt,
      'template_key', v_tpl_key,
      'period', v_period,
      'included_sections', v_inc_sections,
      'omitted_sections', v_omit_sections,
      'contains_recovery', v_contains_rec,
      'headers', v_headers,
      'rows', v_rows,
      'payload_manifest', v_manifest
    );

  elsif op = 'list_exports' then
    begin
      org := (payload->>'organization_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if org is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if not ams_private.assured(org) or not ams_private.scope_permitted(org) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    return jsonb_build_object('exports', coalesce((
      select jsonb_agg(jsonb_build_object(
        'export_id', ex.id,
        'enrolment_id', ex.enrolment_id,
        'branch_id', ex.branch_id,
        'template_id', ex.template_id,
        'template_key', ex.template_key,
        'period', ex.period_label,
        'format', ex.format,
        'included_sections', ex.included_sections,
        'omitted_sections', ex.omitted_sections,
        'contains_recovery', ex.contains_recovery,
        'generated_at', ex.generated_at,
        'expires_at', ex.expires_at
      ) order by ex.generated_at desc, ex.id desc)
        from ams_private.report_exports ex
       where ex.organization_id = org
         and (
           (
             ex.enrolment_id is not null
             and ams_private.can_view_enrolment(ex.enrolment_id)
             and (not ex.contains_recovery or ams_private.can_act(org, 'view_restricted_recovery', ex.branch_id))
           )
           or (
             ex.enrolment_id is null
             -- Every included enrolment must remain viewable by the caller (prevents cross-team and post-partial-revocation leaks).
             and (
               (cardinality(ex.included_enrolment_ids) > 0
                and not exists (
                  select 1 from unnest(ex.included_enrolment_ids) as eid
                   where not ams_private.can_view_enrolment(eid)
                ))
               or (cardinality(ex.included_enrolment_ids) = 0
                   and (ams_private.is_org_admin(org) or ex.generated_by = caller_id))
             )
             and (
               not ex.contains_recovery
               or (
                 cardinality(ex.recovery_enrolment_ids) > 0
                 and not exists (
                   select 1 from unnest(ex.recovery_enrolment_ids) as rid
                    where not ams_private.can_view_restricted_recovery(org, rid)
                 )
               )
             )
           )
         )
    ), '[]'::jsonb));

  elsif op = 'download_export' then
    begin
      v_exp_id := (payload->>'export_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    select * into v_exp from ams_private.report_exports where id = v_exp_id;
    if found and v_exp.enrolment_id is null then
      if not ams_private.assured(v_exp.organization_id)
         or not ams_private.scope_permitted(v_exp.organization_id) then
        raise exception 'download_scope_revoked' using errcode = 'PT403';
      end if;
      -- Reauthorize EVERY included enrolment before returning stored manifest.
      if cardinality(v_exp.included_enrolment_ids) > 0 then
        if exists (
          select 1 from unnest(v_exp.included_enrolment_ids) as eid
           where not ams_private.can_view_enrolment(eid)
        ) then
          raise exception 'download_scope_revoked' using errcode = 'PT403';
        end if;
      elsif not (ams_private.is_org_admin(v_exp.organization_id) or v_exp.generated_by = caller_id) then
        raise exception 'download_scope_revoked' using errcode = 'PT403';
      end if;
      -- Reauthorize EVERY recovery enrolment via can_view_restricted_recovery(org, enrolment_id).
      if v_exp.contains_recovery then
        if cardinality(v_exp.recovery_enrolment_ids) = 0
           or exists (
             select 1 from unnest(v_exp.recovery_enrolment_ids) as rid
              where not ams_private.can_view_restricted_recovery(v_exp.organization_id, rid)
           ) then
          raise exception 'recovery_access_revoked' using errcode = 'PT403';
        end if;
      end if;
      if ts > v_exp.expires_at then
        raise exception 'export_expired' using errcode = 'PT410';
      end if;
      insert into ams_private.report_export_downloads (export_id, actor, outcome, occurred_at)
        values (v_exp.id, caller_id, 'allowed', ts);
      return jsonb_build_object(
        'export_id', v_exp.id,
        'format', v_exp.format,
        'included_sections', v_exp.included_sections,
        'payload_manifest', v_exp.payload_manifest
      );
    end if;
  end if;

  return ams_private.report_export_command_v0002(payload);
end $$;

revoke all on function public.report_export_command(jsonb) from public, anon, service_role;
grant execute on function public.report_export_command(jsonb) to authenticated;
