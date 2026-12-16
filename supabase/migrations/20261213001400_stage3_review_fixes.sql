-- Stage 3 review hardening & fixes:
-- 1. Revoke execute on all Stage 3 ams_private helper/trigger functions from web roles.
-- 2. Add 'multi_sport_provider' to allowed org_type values (Decision Log / UI alignment).
-- 3. Remove duplicate manual 'issue' event insert in provision_organization_core
--    (already logged by the invitation_issued trigger) and grant template default actions.
-- 4. Make switch_primary_branch idempotent when the target branch is already primary.

-- 1. Defense-in-depth privilege revokes on private helpers & trigger functions
revoke all on function
  ams_private.provision_organization_core(uuid, text, text, text, text, text, text),
  ams_private.enforce_selectable_sport(),
  ams_private.is_org_admin(uuid),
  ams_private.setup_snapshot(uuid),
  ams_private.check_enrolment_primary_branch(),
  ams_private.check_enrolment_on_status(),
  ams_private.independent_approver(uuid, uuid),
  ams_private.permitted_org_widgets(uuid),
  ams_private.scope_permitted(uuid, uuid, uuid)
from public, anon, authenticated, service_role;

-- 2. Align org_type constraint with approved Decision Log (includes multi_sport_provider)
alter table ams_private.organizations
  drop constraint organizations_org_type_check,
  add constraint organizations_org_type_check
    check (org_type in ('academy','club','school','gym','federation','multi_sport_provider','other'));

alter table ams_private.organization_applications
  drop constraint organization_applications_org_type_check,
  add constraint organization_applications_org_type_check
    check (org_type in ('academy','club','school','gym','federation','multi_sport_provider','other'));

-- 3. Remove duplicate 'issue' audit event (trigger invitation_issued logs it) and use role_templates defaults
create or replace function ams_private.provision_organization_core(
  p_actor uuid,
  p_name text,
  p_org_type text,
  p_location text,
  p_contact_email text,
  p_admin_name text,
  p_admin_email text,
  out organization_id uuid,
  out branch_id uuid,
  out site_id uuid,
  out invitation_id uuid
) returns record
language plpgsql set search_path = '' as $$
declare
  link_secret uuid := gen_random_uuid();
  clean_email text := lower(btrim(p_admin_email));
  admin_defaults text[];
begin
  select t.default_actions into admin_defaults
    from ams_private.role_templates t
    where t.role = 'organization_administrator';
  if admin_defaults is null then
    admin_defaults := array['entry','finalize','register_athletes','manage_invitations'];
  end if;

  insert into ams_private.organizations (name, org_type, location, contact_email, primary_admin_name)
    values (btrim(p_name), p_org_type, btrim(p_location), lower(btrim(p_contact_email)), btrim(p_admin_name))
    returning id into organization_id;

  insert into ams_private.branches (organization_id, name)
    values (organization_id, 'Main branch')
    returning id into branch_id;

  insert into ams_private.sites (organization_id, branch_id, name)
    values (organization_id, branch_id, 'Main site')
    returning id into site_id;

  update ams_private.organizations
    set default_branch_id = branch_id,
        default_site_id = site_id
    where id = organization_id;

  -- invitation_issued trigger logs the single ('issue','ok') audit event automatically.
  insert into ams_private.invitations (
    inviter, organization_id, branch_id, site_id, team_id,
    role, actions, email, secret_hash, initial_admin
  ) values (
    p_actor, organization_id, null, null, null,
    'organization_administrator',
    admin_defaults,
    clean_email,
    sha256(uuid_send(link_secret)),
    true
  ) returning id into invitation_id;

  -- Inserting into delivery_material triggers initial + 72-hour reminder job queueing.
  insert into ams_private.delivery_material (invitation_id, secret)
    values (invitation_id, link_secret);
end $$;

revoke all on function ams_private.provision_organization_core(uuid, text, text, text, text, text, text)
  from public, anon, authenticated, service_role;

-- Update submit_organization_application & organization_provisioning_command to accept multi_sport_provider
create or replace function public.submit_organization_application(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  req_id uuid;
  body_hash bytea := sha256(convert_to(coalesce(payload::text, ''), 'UTF8'));
  app ams_private.organization_applications;
  v_name text := btrim(coalesce(payload->>'name', ''));
  v_type text := btrim(coalesce(payload->>'org_type', ''));
  v_loc text := btrim(coalesce(payload->>'location', ''));
  v_contact text := lower(btrim(coalesce(payload->>'contact_email', '')));
  v_admin_name text := btrim(coalesce(payload->>'primary_admin_name', ''));
  v_admin_email text := lower(btrim(coalesce(payload->>'primary_admin_email', '')));
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;
  begin
    req_id := (payload->>'request_id')::uuid;
  exception when invalid_text_representation then
    raise exception 'validation_failed' using errcode = 'PT422';
  end;
  if req_id is null or v_name = '' or v_loc = '' or v_contact = '' or v_admin_name = '' or v_admin_email = ''
     or v_type not in ('academy','club','school','gym','federation','multi_sport_provider','other')
     or position('@' in v_contact) < 2 or position('@' in v_admin_email) < 2 then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  select * into app from ams_private.organization_applications where request_id = req_id;
  if found then
    if app.fingerprint <> body_hash then
      raise exception 'conflict' using errcode = 'PT409';
    end if;
    return jsonb_build_object(
      'application_id', app.id,
      'decision', app.decision,
      'source', app.source
    );
  end if;

  insert into ams_private.organization_applications (
    request_id, fingerprint, name, org_type, location,
    contact_email, primary_admin_name, primary_admin_email, source, decision
  ) values (
    req_id, body_hash, v_name, v_type, v_loc,
    v_contact, v_admin_name, v_admin_email, 'application', 'pending'
  ) returning * into app;

  return jsonb_build_object(
    'application_id', app.id,
    'decision', app.decision,
    'source', app.source
  );
end $$;

create or replace function public.organization_provisioning_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  req_id uuid;
  app_id uuid;
  body_hash bytea := sha256(convert_to(coalesce(payload::text, ''), 'UTF8'));
  prior ams_private.provisioning_receipts;
  app ams_private.organization_applications;
  prov record;
  v_name text;
  v_type text;
  v_loc text;
  v_contact text;
  v_admin_name text;
  v_admin_email text;
begin
  perform ams_private.assured();
  if not exists (
    select 1 from ams_private.platform_assignments p
      where p.user_id = caller_id and p.role = 'system_administrator' and p.revoked_at is null
        and p.starts_at <= statement_timestamp()
        and (p.ends_at is null or p.ends_at > statement_timestamp())
  ) then
    raise exception 'forbidden' using errcode = 'PT403';
  end if;
  if not ams_private.assured(null, true) then
    raise exception 'mfa_required' using errcode = 'PT403';
  end if;
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'list_applications' then
    return jsonb_build_object('applications', coalesce((
      select jsonb_agg(jsonb_build_object(
        'application_id', a.id,
        'name', a.name,
        'org_type', a.org_type,
        'location', a.location,
        'contact_email', a.contact_email,
        'primary_admin_name', a.primary_admin_name,
        'primary_admin_email', a.primary_admin_email,
        'source', a.source,
        'decision', a.decision,
        'organization_id', a.organization_id,
        'branch_id', a.branch_id,
        'site_id', a.site_id,
        'invitation_id', a.invitation_id
      ) order by a.created_at desc, a.id desc)
      from ams_private.organization_applications a
    ), '[]'::jsonb));
  end if;

  begin
    req_id := (payload->>'request_id')::uuid;
  exception when invalid_text_representation then
    raise exception 'validation_failed' using errcode = 'PT422';
  end;
  if req_id is null then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'create_direct' then
    v_name := btrim(coalesce(payload->>'name', ''));
    v_type := btrim(coalesce(payload->>'org_type', ''));
    v_loc := btrim(coalesce(payload->>'location', ''));
    v_contact := lower(btrim(coalesce(payload->>'contact_email', '')));
    v_admin_name := btrim(coalesce(payload->>'primary_admin_name', ''));
    v_admin_email := lower(btrim(coalesce(payload->>'primary_admin_email', '')));
    if v_name = '' or v_loc = '' or v_contact = '' or v_admin_name = '' or v_admin_email = ''
       or v_type not in ('academy','club','school','gym','federation','multi_sport_provider','other')
       or position('@' in v_contact) < 2 or position('@' in v_admin_email) < 2 then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    select * into prior from ams_private.provisioning_receipts
      where caller = caller_id and request_id = req_id;
    if found then
      if prior.fingerprint <> body_hash then
        raise exception 'conflict' using errcode = 'PT409';
      end if;
      return jsonb_build_object(
        'application_id', prior.application_id,
        'organization_id', prior.organization_id,
        'branch_id', prior.branch_id,
        'site_id', prior.site_id,
        'invitation_id', prior.invitation_id,
        'decision', 'approved'
      );
    end if;

    select * into prov from ams_private.provision_organization_core(
      caller_id, v_name, v_type, v_loc, v_contact, v_admin_name, v_admin_email
    );

    insert into ams_private.organization_applications (
      request_id, fingerprint, name, org_type, location,
      contact_email, primary_admin_name, primary_admin_email,
      source, decision, decided_by, decided_at,
      organization_id, branch_id, site_id, invitation_id
    ) values (
      req_id, body_hash, v_name, v_type, v_loc,
      v_contact, v_admin_name, v_admin_email,
      'direct', 'approved', caller_id, statement_timestamp(),
      prov.organization_id, prov.branch_id, prov.site_id, prov.invitation_id
    ) returning * into app;

    insert into ams_private.provisioning_receipts (
      caller, request_id, fingerprint, application_id,
      organization_id, branch_id, site_id, invitation_id
    ) values (
      caller_id, req_id, body_hash, app.id,
      prov.organization_id, prov.branch_id, prov.site_id, prov.invitation_id
    );

    return jsonb_build_object(
      'application_id', app.id,
      'organization_id', prov.organization_id,
      'branch_id', prov.branch_id,
      'site_id', prov.site_id,
      'invitation_id', prov.invitation_id,
      'decision', 'approved'
    );

  elsif op = 'approve_application' then
    begin
      app_id := (payload->>'application_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if app_id is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    select * into app from ams_private.organization_applications where id = app_id for update;
    if not found then
      raise exception 'not_found' using errcode = 'PT404';
    end if;
    if app.decision = 'declined' then
      raise exception 'conflict' using errcode = 'PT409';
    end if;
    if app.decision = 'approved' then
      return jsonb_build_object(
        'application_id', app.id,
        'organization_id', app.organization_id,
        'branch_id', app.branch_id,
        'site_id', app.site_id,
        'invitation_id', app.invitation_id,
        'decision', 'approved'
      );
    end if;

    select * into prov from ams_private.provision_organization_core(
      caller_id, app.name, app.org_type, app.location,
      app.contact_email, app.primary_admin_name, app.primary_admin_email
    );

    update ams_private.organization_applications
      set decision = 'approved',
          decided_by = caller_id,
          decided_at = statement_timestamp(),
          organization_id = prov.organization_id,
          branch_id = prov.branch_id,
          site_id = prov.site_id,
          invitation_id = prov.invitation_id
      where id = app.id;

    insert into ams_private.provisioning_receipts (
      caller, request_id, fingerprint, application_id,
      organization_id, branch_id, site_id, invitation_id
    ) values (
      caller_id, req_id, body_hash, app.id,
      prov.organization_id, prov.branch_id, prov.site_id, prov.invitation_id
    ) on conflict (caller, request_id) do nothing;

    return jsonb_build_object(
      'application_id', app.id,
      'organization_id', prov.organization_id,
      'branch_id', prov.branch_id,
      'site_id', prov.site_id,
      'invitation_id', prov.invitation_id,
      'decision', 'approved'
    );

  elsif op = 'decline_application' then
    begin
      app_id := (payload->>'application_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if app_id is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    select * into app from ams_private.organization_applications where id = app_id for update;
    if not found then
      raise exception 'not_found' using errcode = 'PT404';
    end if;
    if app.decision = 'approved' then
      raise exception 'conflict' using errcode = 'PT409';
    end if;
    update ams_private.organization_applications
      set decision = 'declined',
          decision_reason = nullif(btrim(coalesce(payload->>'reason', '')), ''),
          decided_by = caller_id,
          decided_at = statement_timestamp()
      where id = app.id;
    return jsonb_build_object('application_id', app.id, 'decision', 'declined');
  end if;

  raise exception 'validation_failed' using errcode = 'PT422';
end $$;

-- 4. Make switch_primary_branch idempotent when already on target branch
create or replace function public.enrolment_branch_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  op text := payload->>'operation';
  org uuid;
  v_athlete uuid;
  v_enrolment uuid;
  v_branch uuid;
  enr ams_private.enrolments;
  ts timestamptz := clock_timestamp();
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'enrol' then
    begin
      org := (payload->>'organization_id')::uuid;
      v_athlete := (payload->>'athlete_ref')::uuid;
      v_branch := nullif(btrim(coalesce(payload->>'branch_id', '')), '')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if org is null or v_athlete is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if not ams_private.assured(org) then
      raise exception 'mfa_required' using errcode = 'PT403';
    end if;
    if v_branch is null then
      select o.default_branch_id into v_branch from ams_private.organizations o where o.id = org;
    end if;
    if v_branch is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if not ams_private.can_act(org, 'register_athletes', v_branch) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    insert into ams_private.enrolments (organization_id, athlete_ref, status, started_at)
      values (org, v_athlete, 'active', ts) returning id into v_enrolment;
    insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary, starts_at)
      values (org, v_enrolment, v_branch, true, ts);

    return jsonb_build_object(
      'enrolment_id', v_enrolment,
      'organization_id', org,
      'primary_branch_id', v_branch
    );

  elsif op in ('switch_primary_branch', 'add_additional_branch') then
    begin
      v_enrolment := (payload->>'enrolment_id')::uuid;
      v_branch := (payload->>'branch_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if v_enrolment is null or v_branch is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    select * into enr from ams_private.enrolments where id = v_enrolment for update;
    if not found or enr.status <> 'active' then
      raise exception 'not_found' using errcode = 'PT404';
    end if;
    if not ams_private.assured(enr.organization_id) then
      raise exception 'mfa_required' using errcode = 'PT403';
    end if;
    if not ams_private.is_org_admin(enr.organization_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    if not exists (select 1 from ams_private.branches b where b.id = v_branch and b.organization_id = enr.organization_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    if op = 'switch_primary_branch' then
      if exists (
        select 1 from ams_private.enrolment_branches eb
          where eb.enrolment_id = enr.id and eb.branch_id = v_branch and eb.is_primary and eb.ends_at is null
      ) then
        return jsonb_build_object('enrolment_id', enr.id, 'primary_branch_id', v_branch, 'unchanged', true);
      end if;
      update ams_private.enrolment_branches
        set ends_at = ts
        where enrolment_id = enr.id and is_primary and ends_at is null;
      update ams_private.enrolment_branches
        set ends_at = ts
        where enrolment_id = enr.id and branch_id = v_branch and not is_primary and ends_at is null;
      insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary, starts_at)
        values (enr.organization_id, enr.id, v_branch, true, ts);
      return jsonb_build_object(
        'enrolment_id', enr.id,
        'primary_branch_id', v_branch,
        'switched_at', ts
      );
    else
      if exists (select 1 from ams_private.enrolment_branches eb
                   where eb.enrolment_id = enr.id and eb.branch_id = v_branch and eb.ends_at is null) then
        return jsonb_build_object('enrolment_id', enr.id, 'branch_id', v_branch, 'is_primary', false);
      end if;
      insert into ams_private.enrolment_branches (organization_id, enrolment_id, branch_id, is_primary, starts_at)
        values (enr.organization_id, enr.id, v_branch, false, ts);
      return jsonb_build_object('enrolment_id', enr.id, 'branch_id', v_branch, 'is_primary', false);
    end if;
  end if;

  raise exception 'validation_failed' using errcode = 'PT422';
end $$;
