-- Stage 3.1: Atomic organization provisioning and application approval (P09, P10).
-- Both admin-led creation and approved applications share provision_organization_core,
-- creating one organization, one default branch, one default site and one pending
-- first-admin invitation atomically. Pending applications grant zero workspace access.

alter table ams_private.organizations
  add column org_type text not null default 'academy'
    check (org_type in ('academy','club','school','gym','federation','other')),
  add column location text,
  add column contact_email text,
  add column primary_admin_name text,
  add column default_branch_id uuid,
  add column default_site_id uuid,
  add column created_at timestamptz not null default now();

alter table ams_private.organizations
  add constraint organizations_default_branch_fk
    foreign key (id, default_branch_id) references ams_private.branches (organization_id, id) deferrable initially deferred,
  add constraint organizations_default_site_fk
    foreign key (id, default_branch_id, default_site_id) references ams_private.sites (organization_id, branch_id, id) deferrable initially deferred;

create table ams_private.organization_applications (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null unique,
  fingerprint bytea not null,
  name text not null check (btrim(name) <> ''),
  org_type text not null check (org_type in ('academy','club','school','gym','federation','other')),
  location text not null check (btrim(location) <> ''),
  contact_email text not null check (btrim(contact_email) <> ''),
  primary_admin_name text not null check (btrim(primary_admin_name) <> ''),
  primary_admin_email text not null check (btrim(primary_admin_email) <> ''),
  source text not null check (source in ('application','direct')),
  decision text not null default 'pending' check (decision in ('pending','approved','declined')),
  decision_reason text,
  decided_by uuid references auth.users(id),
  decided_at timestamptz,
  organization_id uuid unique references ams_private.organizations(id),
  branch_id uuid references ams_private.branches(id),
  site_id uuid references ams_private.sites(id),
  invitation_id uuid unique references ams_private.invitations(id),
  created_at timestamptz not null default now(),
  check (
    (decision = 'approved' and organization_id is not null and branch_id is not null and site_id is not null and invitation_id is not null)
    or (decision <> 'approved' and organization_id is null and branch_id is null and site_id is null and invitation_id is null)
  )
);

create table ams_private.provisioning_receipts (
  caller uuid not null references auth.users(id),
  request_id uuid not null,
  fingerprint bytea not null,
  application_id uuid not null references ams_private.organization_applications(id),
  organization_id uuid not null references ams_private.organizations(id),
  branch_id uuid not null references ams_private.branches(id),
  site_id uuid not null references ams_private.sites(id),
  invitation_id uuid not null references ams_private.invitations(id),
  primary key (caller, request_id)
);

alter table ams_private.organization_applications enable row level security;
alter table ams_private.provisioning_receipts enable row level security;
revoke all on ams_private.organization_applications, ams_private.provisioning_receipts
  from public, anon, authenticated, service_role;

-- Shared atomic provisioning core used by both direct creation and application approval.
create function ams_private.provision_organization_core(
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
begin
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

  insert into ams_private.invitations (
    inviter, organization_id, branch_id, site_id, team_id,
    role, actions, email, secret_hash, initial_admin
  ) values (
    p_actor, organization_id, null, null, null,
    'organization_administrator',
    array['entry','finalize','manage_invitations'],
    clean_email,
    sha256(uuid_send(link_secret)),
    true
  ) returning id into invitation_id;

  -- Inserting into delivery_material triggers initial + 72-hour reminder job queueing.
  insert into ams_private.delivery_material (invitation_id, secret)
    values (invitation_id, link_secret);

  insert into ams_private.invitation_events (invitation_id, event, actor, outcome)
    values (invitation_id, 'issue', p_actor, 'ok');
end $$;

-- Narrowly scoped public application endpoint (grants zero workspace access).
create function public.submit_organization_application(payload jsonb) returns jsonb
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
     or v_type not in ('academy','club','school','gym','federation','other')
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

-- System-administrator-only provisioning command (requires active session + verified TOTP AAL2).
create function public.organization_provisioning_command(payload jsonb) returns jsonb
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
       or v_type not in ('academy','club','school','gym','federation','other')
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
    -- Idempotent approval replay: return existing provisioned entities without duplicates.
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

revoke all on function public.submit_organization_application(jsonb) from public;
grant execute on function public.submit_organization_application(jsonb) to anon, authenticated;

revoke all on function public.organization_provisioning_command(jsonb) from public, anon;
grant execute on function public.organization_provisioning_command(jsonb) to authenticated;
