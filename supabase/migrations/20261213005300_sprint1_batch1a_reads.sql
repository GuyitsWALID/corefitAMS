-- Sprint 1 Batch 1A (18.1): Live read operations for Athletes, Identity,
-- Consent/Evidence, Transfers/Archived Athletes, Roster Imports, and Historical Imports.
-- Wraps the existing Stage 4 commands cleanly without altering any write semantics
-- or exposing private schema functions to web roles.

-- Move unwrapped Stage 4 public handlers into ams_private so public wrappers delegate cleanly.
alter function public.athlete_registry_command(jsonb) set schema ams_private;
alter function public.identity_resolution_command(jsonb) set schema ams_private;
alter function public.consent_evidence_command(jsonb) set schema ams_private;
alter function public.transfer_command(jsonb) set schema ams_private;
alter function public.historical_import_command(jsonb) set schema ams_private;

revoke all on function
  ams_private.athlete_registry_command(jsonb),
  ams_private.identity_resolution_command(jsonb),
  ams_private.consent_evidence_command(jsonb),
  ams_private.transfer_command(jsonb),
  ams_private.historical_import_command(jsonb)
  from public, anon, authenticated, service_role;

-- 1. public.athlete_registry_command: enrich list_roster with branch/sex/consent summary
create function public.athlete_registry_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  op text := payload->>'operation';
  org uuid;
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'list_roster' then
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
        'sex', a.sex,
        'identity_status', a.identity_status,
        'is_provisional', e.is_provisional,
        'photo_ref', a.photo_ref,
        'photo_exception_approved', a.photo_exception_approved,
        'primary_branch_id', eb.branch_id,
        'primary_branch_name', b.name,
        'assessment_consent_active', ams_private.has_active_consent(org, a.id, 'assessment')
      ) order by a.given_name, a.father_name, a.id)
        from ams_private.enrolments e
        join ams_private.athletes a on a.id = e.athlete_id
        left join ams_private.enrolment_branches eb
          on eb.enrolment_id = e.id and eb.is_primary and eb.ends_at is null
        left join ams_private.branches b on b.id = eb.branch_id
       where e.organization_id = org
         and e.status = 'active'
         and ams_private.can_view_enrolment(e.id)
    ), '[]'::jsonb));
  end if;

  return ams_private.athlete_registry_command(payload);
end $$;

-- 2. public.identity_resolution_command: add list_cases (Org Admin & SysAdmin AAL2)
create function public.identity_resolution_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  op text := payload->>'operation';
  org uuid;
  v_is_sys boolean := ams_private.is_sysadmin_aal2();
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'list_cases' then
    begin
      org := nullif(btrim(coalesce(payload->>'organization_id', '')), '')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;

    if not v_is_sys then
      if org is null then
        raise exception 'validation_failed' using errcode = 'PT422';
      end if;
      if not ams_private.assured(org) or not ams_private.is_org_admin(org) then
        raise exception 'forbidden' using errcode = 'PT403';
      end if;
    end if;

    return jsonb_build_object(
      'cases', coalesce((
        select jsonb_agg(jsonb_build_object(
          'case_id', ic.id,
          'organization_id', ic.organization_id,
          'organization_name', o.name,
          'provisional_athlete_id', ic.provisional_athlete_id,
          'provisional_name', pa.given_name || ' ' || pa.father_name || ' ' || pa.grandfather_name,
          'provisional_dob', pa.date_of_birth,
          'enrolment_id', ic.enrolment_id,
          'candidate_athlete_id', ic.candidate_athlete_id,
          'candidate_ams_number', case when not ic.cross_organization or v_is_sys then ca.ams_number else null end,
          'candidate_name', case when not ic.cross_organization or v_is_sys then ca.given_name || ' ' || ca.father_name || ' ' || ca.grandfather_name else null end,
          'cross_organization', ic.cross_organization,
          'status', ic.status,
          'resolved_athlete_id', ic.resolved_athlete_id,
          'evidence_type', ic.evidence_type,
          'decision_reason', ic.decision_reason,
          'decided_at', ic.decided_at,
          'created_at', ic.created_at
        ) order by ic.created_at desc, ic.id desc)
          from ams_private.identity_cases ic
          join ams_private.organizations o on o.id = ic.organization_id
          join ams_private.athletes pa on pa.id = ic.provisional_athlete_id
          left join ams_private.athletes ca on ca.id = ic.candidate_athlete_id
         where (org is not null and ic.organization_id = org)
            or (org is null and v_is_sys and (ic.status = 'disputed' or ic.cross_organization or ic.status = 'pending_review'))
      ), '[]'::jsonb),
      'merges', coalesce((
        select jsonb_agg(jsonb_build_object(
          'merge_id', m.id,
          'organization_id', m.organization_id,
          'organization_name', o.name,
          'source_athlete_id', m.source_athlete_id,
          'source_name', sa.given_name || ' ' || sa.father_name,
          'target_athlete_id', m.target_athlete_id,
          'target_name', ta.given_name || ' ' || ta.father_name,
          'status', m.status,
          'reason', m.reason,
          'requested_by', m.requested_by,
          'requested_at', m.requested_at,
          'approved_by', m.approved_by,
          'approved_at', m.approved_at,
          'reversal_reason', m.reversal_reason,
          'reversal_requested_at', m.reversal_requested_at,
          'reversal_approved_at', m.reversal_approved_at
        ) order by m.requested_at desc, m.id desc)
          from ams_private.athlete_merges m
          join ams_private.organizations o on o.id = m.organization_id
          join ams_private.athletes sa on sa.id = m.source_athlete_id
          join ams_private.athletes ta on ta.id = m.target_athlete_id
         where (org is not null and m.organization_id = org)
            or (org is null and v_is_sys)
      ), '[]'::jsonb)
    );
  end if;

  return ams_private.identity_resolution_command(payload);
end $$;

-- 3. public.consent_evidence_command: add list_consents / get_athlete_consents
create function public.consent_evidence_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  op text := payload->>'operation';
  org uuid;
  v_ath_id uuid;
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op in ('list_consents', 'get_athlete_consents') then
    begin
      org := (payload->>'organization_id')::uuid;
      v_ath_id := nullif(btrim(coalesce(payload->>'athlete_id', '')), '')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if org is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if not ams_private.assured(org) or not ams_private.scope_permitted(org) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if v_ath_id is not null and not exists (
      select 1 from ams_private.enrolments e
       where e.organization_id = org and e.athlete_id = v_ath_id and e.status = 'active'
         and ams_private.can_view_enrolment(e.id)
    ) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    return jsonb_build_object(
      'consents', coalesce((
        select jsonb_agg(jsonb_build_object(
          'consent_id', c.id,
          'organization_id', c.organization_id,
          'athlete_id', c.athlete_id,
          'athlete_name', a.given_name || ' ' || a.father_name,
          'purpose', c.purpose,
          'status', c.status,
          'method', c.method,
          'authorized_by_name', c.authorized_by_name,
          'wording_version', c.wording_version,
          'decided_at', c.decided_at,
          'expires_at', c.expires_at,
          'reason', c.reason
        ) order by c.decided_at desc, c.id desc)
          from ams_private.consent_records c
          join ams_private.athletes a on a.id = c.athlete_id
         where c.organization_id = org
           and (v_ath_id is null or c.athlete_id = v_ath_id)
           and exists (
             select 1 from ams_private.enrolments e
              where e.organization_id = org and e.athlete_id = c.athlete_id
                and ams_private.can_view_enrolment(e.id)
           )
      ), '[]'::jsonb),
      'photo_replacements', coalesce((
        select jsonb_agg(jsonb_build_object(
          'replacement_id', pr.id,
          'organization_id', pr.organization_id,
          'athlete_id', pr.athlete_id,
          'athlete_name', a.given_name || ' ' || a.father_name,
          'previous_file_id', pr.previous_file_id,
          'proposed_file_ref', pr.proposed_file_ref,
          'status', pr.status,
          'requested_at', pr.requested_at,
          'reviewed_at', pr.reviewed_at,
          'review_reason', pr.review_reason
        ) order by pr.requested_at desc, pr.id desc)
          from ams_private.photo_replacements pr
          join ams_private.athletes a on a.id = pr.athlete_id
         where pr.organization_id = org
           and (v_ath_id is null or pr.athlete_id = v_ath_id)
           and exists (
             select 1 from ams_private.enrolments e
              where e.organization_id = org and e.athlete_id = pr.athlete_id
                and ams_private.can_view_enrolment(e.id)
           )
      ), '[]'::jsonb),
      'evidence_files', coalesce((
        select jsonb_agg(jsonb_build_object(
          'evidence_id', ef.id,
          'organization_id', ef.organization_id,
          'athlete_id', ef.athlete_id,
          'evidence_kind', ef.evidence_kind,
          'file_ref', ef.file_ref,
          'is_current', ef.is_current,
          'verification_status', ef.verification_status,
          'hold_active', ef.hold_active,
          'hold_basis', ef.hold_basis,
          'purged_at', ef.purged_at,
          'created_at', ef.created_at
        ) order by ef.created_at desc, ef.id desc)
          from ams_private.evidence_files ef
         where ef.organization_id = org
           and (v_ath_id is null or ef.athlete_id = v_ath_id)
           and exists (
             select 1 from ams_private.enrolments e
              where e.organization_id = org and e.athlete_id = ef.athlete_id
                and ams_private.can_view_enrolment(e.id)
           )
      ), '[]'::jsonb)
    );
  end if;

  return ams_private.consent_evidence_command(payload);
end $$;

-- 4. public.transfer_command: add list_transfers & list_archived_athletes
create function public.transfer_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  org uuid;
  v_is_sys boolean := ams_private.is_sysadmin_aal2();
  v_is_admin boolean := false;
  v_bm_branches uuid[];
  v_hours integer;
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'list_transfers' then
    begin
      org := nullif(btrim(coalesce(payload->>'organization_id', '')), '')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;

    if not v_is_sys then
      if org is null then
        raise exception 'validation_failed' using errcode = 'PT422';
      end if;
      if not ams_private.assured(org) then
        raise exception 'forbidden' using errcode = 'PT403';
      end if;
      if ams_private.is_org_admin(org) then
        v_is_admin := true;
      else
        select coalesce(array_agg(distinct sa.branch_id), '{}')
          into v_bm_branches
          from ams_private.staff_assignments sa
         where sa.user_id = caller_id
           and sa.organization_id = org
           and sa.role = 'branch_manager'
           and sa.branch_id is not null
           and sa.revoked_at is null
           and sa.starts_at <= statement_timestamp()
           and (sa.ends_at is null or sa.ends_at > statement_timestamp());
        if coalesce(array_length(v_bm_branches, 1), 0) = 0 then
          raise exception 'forbidden' using errcode = 'PT403';
        end if;
      end if;
    end if;

    select transfer_response_hours into v_hours from ams_private.platform_settings where id = 1;

    return jsonb_build_object(
      'transfer_response_hours', coalesce(v_hours, 72),
      'transfers', coalesce((
        select jsonb_agg(jsonb_build_object(
          'transfer_id', tr.id,
          'request_id', tr.request_id,
          'athlete_id', tr.athlete_id,
          'ams_number', a.ams_number,
          'athlete_name', a.given_name || ' ' || a.father_name,
          'from_organization_id', tr.from_organization_id,
          'from_organization_name', fo.name,
          'to_organization_id', tr.to_organization_id,
          'to_organization_name', to_o.name,
          'to_branch_id', tr.to_branch_id,
          'to_branch_name', tb.name,
          'kind', tr.kind,
          'status', tr.status,
          'direction', case
            when org is null then 'platform'
            when tr.to_organization_id = org then 'incoming'
            else 'outgoing'
          end,
          'notified_at', tr.notified_at,
          'deadline_at', tr.deadline_at,
          'escalated_at', tr.escalated_at,
          'dispute_reason', tr.dispute_reason,
          'decided_at', tr.decided_at
        ) order by tr.notified_at desc, tr.id desc)
          from ams_private.transfer_requests tr
          join ams_private.athletes a on a.id = tr.athlete_id
          left join ams_private.organizations fo on fo.id = tr.from_organization_id
          join ams_private.organizations to_o on to_o.id = tr.to_organization_id
          join ams_private.branches tb on tb.id = tr.to_branch_id
         where (org is null and v_is_sys)
            or (org is not null and (tr.from_organization_id = org or tr.to_organization_id = org)
                and (v_is_sys or v_is_admin
                     or tr.to_branch_id = any(v_bm_branches)
                     or exists (
                       select 1 from ams_private.enrolment_branches eb
                        where eb.enrolment_id = tr.from_enrolment_id and eb.branch_id = any(v_bm_branches)
                     )))
      ), '[]'::jsonb)
    );

  elsif op = 'list_archived_athletes' then
    begin
      org := (payload->>'organization_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if org is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if not ams_private.assured(org) or not ams_private.is_org_admin(org) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    return jsonb_build_object('athletes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'enrolment_id', e.id,
        'athlete_id', a.id,
        'ams_number', a.ams_number,
        'given_name', a.given_name,
        'father_name', a.father_name,
        'grandfather_name', a.grandfather_name,
        'status', e.status,
        'started_at', e.started_at,
        'ended_at', e.ended_at
      ) order by e.ended_at desc nulls last, a.given_name asc)
        from ams_private.enrolments e
        join ams_private.athletes a on a.id = e.athlete_id
       where e.organization_id = org
         and e.status <> 'active'
    ), '[]'::jsonb));
  end if;

  return ams_private.transfer_command(payload);
end $$;

-- 5. public.roster_import_command: add list_batches while preserving 004600 register_athletes guard
create or replace function public.roster_import_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  op text := payload->>'operation';
  org uuid;
  v_batch_id uuid;
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'list_batches' then
    begin
      org := (payload->>'organization_id')::uuid;
      v_batch_id := nullif(btrim(coalesce(payload->>'batch_id', '')), '')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if org is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if not ams_private.assured(org)
       or not (ams_private.is_org_admin(org) or ams_private.can_act(org, 'register_athletes')) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    return jsonb_build_object('batches', coalesce((
      select jsonb_agg(jsonb_build_object(
        'batch_id', b.id,
        'request_id', b.request_id,
        'source_calendar', b.source_calendar,
        'created_at', b.created_at,
        'counts', jsonb_build_object(
          'ready', (select count(*)::int from ams_private.roster_import_rows r where r.batch_id = b.id and r.validation_status = 'ready'),
          'possible_match', (select count(*)::int from ams_private.roster_import_rows r where r.batch_id = b.id and r.validation_status = 'possible_match'),
          'incomplete', (select count(*)::int from ams_private.roster_import_rows r where r.batch_id = b.id and r.validation_status = 'incomplete'),
          'invalid', (select count(*)::int from ams_private.roster_import_rows r where r.batch_id = b.id and r.validation_status = 'invalid'),
          'confirmed', (select count(*)::int from ams_private.roster_import_rows r where r.batch_id = b.id and r.validation_status = 'confirmed')
        ),
        'rows', coalesce((
          select jsonb_agg(jsonb_build_object(
            'row_id', r.id,
            'row_number', r.row_number,
            'given_name', r.given_name,
            'father_name', r.father_name,
            'grandfather_name', r.grandfather_name,
            'date_of_birth', r.date_of_birth,
            'branch_id', r.branch_id,
            'team_id', r.team_id,
            'validation_status', r.validation_status,
            'validation_reason', r.validation_reason,
            'athlete_id', r.athlete_id,
            'enrolment_id', r.enrolment_id
          ) order by r.row_number asc)
            from ams_private.roster_import_rows r
           where r.batch_id = b.id
        ), '[]'::jsonb)
      ) order by b.created_at desc, b.id desc)
        from ams_private.roster_import_batches b
       where b.organization_id = org
         and (v_batch_id is null or b.id = v_batch_id)
    ), '[]'::jsonb));
  end if;

  if op in ('stage_batch', 'confirm_ready_rows', 'correct_row') then
    begin
      org := (payload->>'organization_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if org is null or not ams_private.assured(org)
       or not (ams_private.is_org_admin(org) or ams_private.can_act(org, 'register_athletes')) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
  end if;

  return ams_private.roster_import_command(payload);
end $$;

-- 6. public.historical_import_command: add list_batches (including reversals)
create function public.historical_import_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  op text := payload->>'operation';
  org uuid;
  v_batch_id uuid;
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'list_batches' then
    begin
      org := (payload->>'organization_id')::uuid;
      v_batch_id := nullif(btrim(coalesce(payload->>'batch_id', '')), '')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if org is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if not ams_private.assured(org)
       or not (ams_private.is_org_admin(org) or ams_private.can_act(org, 'finalize')) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    return jsonb_build_object(
      'batches', coalesce((
        select jsonb_agg(jsonb_build_object(
          'batch_id', b.id,
          'request_id', b.request_id,
          'source_label', b.source_label,
          'source_calendar', b.source_calendar,
          'created_at', b.created_at,
          'counts', jsonb_build_object(
            'ready', (select count(*)::int from ams_private.historical_import_rows r where r.batch_id = b.id and r.validation_status = 'ready'),
            'flagged', (select count(*)::int from ams_private.historical_import_rows r where r.batch_id = b.id and r.validation_status = 'flagged'),
            'unmatched', (select count(*)::int from ams_private.historical_import_rows r where r.batch_id = b.id and r.validation_status = 'unmatched'),
            'invalid', (select count(*)::int from ams_private.historical_import_rows r where r.batch_id = b.id and r.validation_status = 'invalid'),
            'accepted', (select count(*)::int from ams_private.historical_import_rows r where r.batch_id = b.id and r.validation_status = 'accepted'),
            'reversed', (select count(*)::int from ams_private.historical_import_rows r where r.batch_id = b.id and r.validation_status = 'reversed')
          ),
          'rows', coalesce((
            select jsonb_agg(jsonb_build_object(
              'row_id', r.id,
              'row_number', r.row_number,
              'ams_number_input', r.ams_number_input,
              'athlete_id', r.athlete_id,
              'assessment_date', r.assessment_date,
              'original_test_label', r.original_test_label,
              'protocol_code', r.protocol_code,
              'metric_code', r.metric_code,
              'measured_value', r.measured_value,
              'unit', r.unit,
              'method', r.method,
              'evidence_verified', r.evidence_verified,
              'validation_status', r.validation_status,
              'validation_reason', r.validation_reason,
              'row_revision', r.row_revision,
              'result_id', r.result_id
            ) order by r.row_number asc)
              from ams_private.historical_import_rows r
             where r.batch_id = b.id
          ), '[]'::jsonb)
        ) order by b.created_at desc, b.id desc)
          from ams_private.historical_import_batches b
         where b.organization_id = org
           and (v_batch_id is null or b.id = v_batch_id)
      ), '[]'::jsonb),
      'reversals', coalesce((
        select jsonb_agg(jsonb_build_object(
          'reversal_id', rev.id,
          'request_id', rev.request_id,
          'reason', rev.reason,
          'status', rev.status,
          'requested_by', rev.requested_by,
          'requested_at', rev.requested_at,
          'approved_by', rev.approved_by,
          'approved_at', rev.approved_at,
          'item_count', (select count(*)::int from ams_private.historical_reversal_items i where i.reversal_id = rev.id)
        ) order by rev.requested_at desc, rev.id desc)
          from ams_private.historical_reversals rev
         where rev.organization_id = org
      ), '[]'::jsonb)
    );
  end if;

  return ams_private.historical_import_command(payload);
end $$;

revoke all on function
  public.athlete_registry_command(jsonb),
  public.identity_resolution_command(jsonb),
  public.consent_evidence_command(jsonb),
  public.transfer_command(jsonb),
  public.roster_import_command(jsonb),
  public.historical_import_command(jsonb)
  from public, anon, service_role;

grant execute on function
  public.athlete_registry_command(jsonb),
  public.identity_resolution_command(jsonb),
  public.consent_evidence_command(jsonb),
  public.transfer_command(jsonb),
  public.roster_import_command(jsonb),
  public.historical_import_command(jsonb)
  to authenticated;
