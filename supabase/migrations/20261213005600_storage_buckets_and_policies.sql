-- Sprint 2 (19.1): Private Supabase Storage buckets, org/branch-scoped object
-- policies, scoped media-path issuance (public.storage_media_command), and
-- storage purge queue integration for verified ID purge, approved photo
-- replacement, and investigation evidence holds.
--
-- Bare local PostgreSQL has no `storage` schema. Every storage.* statement is
-- guarded and executed dynamically, so this migration applies cleanly both to
-- disposable local clusters and to live Supabase.

-- 1. Bucket rules: single source of truth for buckets, MIME types, size limits
--    and the purposes each bucket may hold.
create table ams_private.storage_bucket_rules (
  bucket_id text primary key check (bucket_id in ('athlete-photos','consent-evidence','id-verification-temp')),
  allowed_mime_types text[] not null check (cardinality(allowed_mime_types) >= 1),
  file_size_limit bigint not null check (file_size_limit > 0),
  purposes text[] not null check (cardinality(purposes) >= 1),
  upload_window interval not null default interval '15 minutes'
);

insert into ams_private.storage_bucket_rules (bucket_id, allowed_mime_types, file_size_limit, purposes) values
  ('athlete-photos',       array['image/jpeg','image/png','image/webp'],                   5242880,  array['profile_photo','photo_replacement']),
  ('consent-evidence',     array['image/jpeg','image/png','image/webp','application/pdf'], 10485760, array['consent_form','assent_form']),
  ('id-verification-temp', array['image/jpeg','image/png','image/webp','application/pdf'], 10485760, array['school_id','government_id']);

-- 2. Media registry. Every object path is issued by the server and follows
--    <organization_id>/<athlete_id>/<purpose>/<uuid>.<ext>.
create table ams_private.storage_objects (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references ams_private.organizations(id),
  branch_id uuid references ams_private.branches(id),
  athlete_id uuid not null references ams_private.athletes(id),
  bucket_id text not null references ams_private.storage_bucket_rules(bucket_id),
  purpose text not null,
  object_path text not null,
  file_ref text generated always as (bucket_id || '/' || object_path) stored,
  mime_type text not null,
  declared_size_bytes bigint not null check (declared_size_bytes > 0),
  stored_size_bytes bigint check (stored_size_bytes is null or stored_size_bytes > 0),
  status text not null default 'pending' check (status in ('pending','confirmed','purge_queued','purged')),
  evidence_file_id uuid references ams_private.evidence_files(id),
  requested_by uuid not null references auth.users(id),
  requested_at timestamptz not null default clock_timestamp(),
  upload_expires_at timestamptz not null,
  confirmed_by uuid references auth.users(id),
  confirmed_at timestamptz,
  unique (bucket_id, object_path),
  unique (file_ref),
  check (object_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[a-z_]+/[0-9a-f-]{36}\.(jpg|png|webp|pdf)$'),
  check (split_part(object_path, '/', 1) = organization_id::text),
  check (split_part(object_path, '/', 2) = athlete_id::text),
  check (split_part(object_path, '/', 3) = purpose)
);

create index storage_objects_athlete_idx
  on ams_private.storage_objects (organization_id, athlete_id, requested_at desc);

-- 3. Storage purge queue consumed by the service-role purge worker.
create table ams_private.storage_purge_queue (
  id bigint generated always as identity primary key,
  storage_object_id uuid not null unique references ams_private.storage_objects(id),
  organization_id uuid not null references ams_private.organizations(id),
  bucket_id text not null,
  object_path text not null,
  reason text not null check (reason in ('verified_id_purge','photo_replaced','hold_released','manual')),
  status text not null default 'queued' check (status in ('queued','held','purged')),
  hold_reason text,
  queued_by uuid references auth.users(id),
  queued_at timestamptz not null default clock_timestamp(),
  purged_at timestamptz,
  check (status <> 'held' or nullif(btrim(coalesce(hold_reason, '')), '') is not null)
);

alter table ams_private.storage_bucket_rules enable row level security;
alter table ams_private.storage_objects enable row level security;
alter table ams_private.storage_purge_queue enable row level security;
revoke all on ams_private.storage_bucket_rules, ams_private.storage_objects, ams_private.storage_purge_queue
  from public, anon, authenticated, service_role;

-- 4. Helpers
create function ams_private.media_extension(p_mime text) returns text
language sql immutable set search_path = '' as $$
  select case lower(btrim(coalesce(p_mime, '')))
    when 'image/jpeg' then 'jpg'
    when 'image/png' then 'png'
    when 'image/webp' then 'webp'
    when 'application/pdf' then 'pdf'
  end
$$;

-- Org/branch/role check for a media action on one athlete. Never raises.
--   id-verification-temp : organization administrator only
--   profile_photo upload : organization administrator or register_athletes
--   everything else      : any active scoped assignment that can view the athlete's enrolment
create function ams_private.media_access_permitted(
  p_org uuid, p_athlete uuid, p_bucket text, p_purpose text, p_action text
) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_enr uuid;
  v_branch uuid;
begin
  if auth.uid() is null or p_org is null or p_athlete is null then
    return false;
  end if;
  begin
    if not ams_private.assured(p_org) then
      return false;
    end if;
  exception when others then
    return false;
  end;

  select e.id into v_enr
    from ams_private.enrolments e
   where e.organization_id = p_org and e.athlete_id = p_athlete and e.status = 'active'
   limit 1;
  if v_enr is null then
    return false;
  end if;

  if p_bucket = 'id-verification-temp' then
    return ams_private.is_org_admin(p_org);
  end if;

  if not ams_private.scope_permitted(p_org) or not ams_private.can_view_enrolment(v_enr) then
    return false;
  end if;

  if p_action = 'upload' and p_purpose = 'profile_photo' then
    select eb.branch_id into v_branch
      from ams_private.enrolment_branches eb
     where eb.enrolment_id = v_enr and eb.is_primary and eb.ends_at is null
     limit 1;
    return ams_private.is_org_admin(p_org)
        or ams_private.can_act(p_org, 'register_athletes', v_branch);
  end if;

  return true;
end $$;

-- Evaluated by the storage.objects policies for the three AMS buckets.
create function ams_private.storage_object_permitted(p_bucket text, p_name text, p_action text)
returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  obj ams_private.storage_objects;
begin
  if auth.uid() is null or p_bucket is null or p_name is null then
    return false;
  end if;
  select * into obj from ams_private.storage_objects
   where bucket_id = p_bucket and object_path = p_name;
  if not found then
    return false;
  end if;

  if p_action = 'insert' then
    return obj.status = 'pending'
       and obj.requested_by = auth.uid()
       and obj.upload_expires_at > statement_timestamp()
       and ams_private.media_access_permitted(obj.organization_id, obj.athlete_id, obj.bucket_id, obj.purpose, 'upload');
  elsif p_action = 'select' then
    if obj.status = 'pending' then
      return obj.requested_by = auth.uid()
         and ams_private.media_access_permitted(obj.organization_id, obj.athlete_id, obj.bucket_id, obj.purpose, 'upload');
    elsif obj.status = 'confirmed' then
      return ams_private.media_access_permitted(obj.organization_id, obj.athlete_id, obj.bucket_id, obj.purpose, 'read');
    elsif obj.status = 'purge_queued' then
      -- Objects retained under an investigation hold stay readable by org admins only.
      return ams_private.is_org_admin(obj.organization_id)
         and ams_private.media_access_permitted(obj.organization_id, obj.athlete_id, obj.bucket_id, obj.purpose, 'read')
         and exists (select 1 from ams_private.storage_purge_queue q
                      where q.storage_object_id = obj.id and q.status = 'held');
    end if;
    return false;
  elsif p_action = 'delete' then
    -- Users may only cancel their own unconfirmed upload; purges run via the service-role worker.
    return obj.status = 'pending' and obj.requested_by = auth.uid();
  end if;
  return false;
end $$;

-- Validate canonical storage references used by evidence and photo replacement rows.
create function ams_private.assert_media_reference(
  p_ref text, p_org uuid, p_athlete uuid, p_bucket text
) returns void
language plpgsql stable set search_path = '' as $$
begin
  if p_ref is null or p_ref !~ '^(athlete-photos|consent-evidence|id-verification-temp)/' then
    return;
  end if;
  if not exists (
    select 1 from ams_private.storage_objects so
     where so.file_ref = p_ref
       and so.organization_id = p_org
       and so.athlete_id = p_athlete
       and so.bucket_id = p_bucket
       and so.status = 'confirmed'
  ) then
    raise exception 'media_reference_invalid' using errcode = 'PT422';
  end if;
end $$;

-- 5. Integration triggers with the consent/evidence lifecycle (P71, P48, P70)
create function ams_private.guard_evidence_media() returns trigger
language plpgsql set search_path = '' as $$
begin
  perform ams_private.assert_media_reference(
    new.file_ref, new.organization_id, new.athlete_id,
    case when new.evidence_kind = 'profile_photo' then 'athlete-photos' else 'id-verification-temp' end
  );
  return new;
end $$;

create trigger guard_evidence_media
  before insert on ams_private.evidence_files
  for each row execute function ams_private.guard_evidence_media();

create function ams_private.link_evidence_media() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.file_ref is not null then
    update ams_private.storage_objects so
       set evidence_file_id = new.id
     where so.file_ref = new.file_ref
       and so.organization_id = new.organization_id
       and so.athlete_id = new.athlete_id;
  end if;
  return new;
end $$;

create trigger link_evidence_media
  after insert on ams_private.evidence_files
  for each row execute function ams_private.link_evidence_media();

create function ams_private.guard_photo_replacement_media() returns trigger
language plpgsql set search_path = '' as $$
begin
  perform ams_private.assert_media_reference(
    new.proposed_file_ref, new.organization_id, new.athlete_id, 'athlete-photos'
  );
  return new;
end $$;

create trigger guard_photo_replacement_media
  before insert on ams_private.photo_replacements
  for each row execute function ams_private.guard_photo_replacement_media();

-- Every evidence cleanup (approved photo replacement, verified ID purge, hold
-- release) queues the matching storage object for physical deletion. Objects
-- whose evidence is under an active investigation hold are queued as 'held'.
create function ams_private.queue_storage_purge_from_cleanup() returns trigger
language plpgsql set search_path = '' as $$
declare
  obj ams_private.storage_objects;
  ev ams_private.evidence_files;
begin
  select * into ev from ams_private.evidence_files where id = new.evidence_file_id;
  for obj in
    select so.* from ams_private.storage_objects so
     where (so.file_ref = new.file_ref or so.evidence_file_id = new.evidence_file_id)
       and so.organization_id = ev.organization_id
       and so.athlete_id = ev.athlete_id
       and so.status = 'confirmed'
     for update
  loop
    insert into ams_private.storage_purge_queue (
      storage_object_id, organization_id, bucket_id, object_path, reason, status, hold_reason, queued_by
    ) values (
      obj.id, obj.organization_id, obj.bucket_id, obj.object_path, new.reason,
      case when ev.hold_active then 'held' else 'queued' end,
      case when ev.hold_active then ev.hold_basis end,
      auth.uid()
    ) on conflict (storage_object_id) do nothing;
    update ams_private.storage_objects set status = 'purge_queued' where id = obj.id;
  end loop;
  return new;
end $$;

create trigger queue_storage_purge_from_cleanup
  after insert or update on ams_private.evidence_cleanup_queue
  for each row execute function ams_private.queue_storage_purge_from_cleanup();

-- Keep storage purge rows in step with investigation holds placed or released later.
create function ams_private.sync_storage_purge_hold() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.hold_active then
    update ams_private.storage_purge_queue q
       set status = 'held', hold_reason = new.hold_basis
      from ams_private.storage_objects so
     where so.id = q.storage_object_id and so.evidence_file_id = new.id and q.status = 'queued';
  else
    update ams_private.storage_purge_queue q
       set status = 'queued', hold_reason = null
      from ams_private.storage_objects so
     where so.id = q.storage_object_id and so.evidence_file_id = new.id and q.status = 'held';
  end if;
  return new;
end $$;

create trigger sync_storage_purge_hold
  after update of hold_active on ams_private.evidence_files
  for each row when (old.hold_active is distinct from new.hold_active)
  execute function ams_private.sync_storage_purge_hold();

-- 6. Public RPC
create function public.storage_media_command(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
  op text := payload->>'operation';
  org uuid;
  v_athlete uuid;
  v_obj_id uuid;
  v_bucket text;
  v_purpose text;
  v_mime text;
  v_size bigint;
  v_ext text;
  v_branch uuid;
  v_path text;
  v_reason text;
  v_is_admin boolean;
  v_exists boolean;
  v_stored_size bigint;
  v_stored_mime text;
  rule ams_private.storage_bucket_rules;
  obj ams_private.storage_objects;
  q ams_private.storage_purge_queue;
  ev ams_private.evidence_files;
  ts timestamptz := clock_timestamp();
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'validation_failed' using errcode = 'PT422';
  end if;

  if op = 'prepare_upload' then
    begin
      org := (payload->>'organization_id')::uuid;
      v_athlete := (payload->>'athlete_id')::uuid;
      v_size := (payload->>'size_bytes')::bigint;
    exception when invalid_text_representation or numeric_value_out_of_range then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    v_purpose := lower(btrim(coalesce(payload->>'purpose', '')));
    v_mime := lower(btrim(coalesce(payload->>'mime_type', '')));
    v_bucket := nullif(btrim(coalesce(payload->>'bucket', '')), '');
    if org is null or v_athlete is null or v_purpose = '' or v_mime = '' or v_size is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    select * into rule from ams_private.storage_bucket_rules r where v_purpose = any(r.purposes);
    if not found or (v_bucket is not null and v_bucket <> rule.bucket_id) then
      raise exception 'invalid_purpose' using errcode = 'PT422';
    end if;
    if not (v_mime = any(rule.allowed_mime_types)) then
      raise exception 'mime_type_not_allowed' using errcode = 'PT422';
    end if;
    if v_size <= 0 or v_size > rule.file_size_limit then
      raise exception 'file_too_large' using errcode = 'PT422';
    end if;

    if not ams_private.assured(org)
       or not ams_private.media_access_permitted(org, v_athlete, rule.bucket_id, v_purpose, 'upload') then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    select eb.branch_id into v_branch
      from ams_private.enrolments e
      join ams_private.enrolment_branches eb on eb.enrolment_id = e.id and eb.is_primary and eb.ends_at is null
     where e.organization_id = org and e.athlete_id = v_athlete and e.status = 'active'
     limit 1;

    v_obj_id := gen_random_uuid();
    v_ext := ams_private.media_extension(v_mime);
    v_path := org::text || '/' || v_athlete::text || '/' || v_purpose || '/' || v_obj_id::text || '.' || v_ext;

    insert into ams_private.storage_objects (
      id, organization_id, branch_id, athlete_id, bucket_id, purpose, object_path,
      mime_type, declared_size_bytes, requested_by, requested_at, upload_expires_at
    ) values (
      v_obj_id, org, v_branch, v_athlete, rule.bucket_id, v_purpose, v_path,
      v_mime, v_size, caller_id, ts, ts + rule.upload_window
    ) returning * into obj;

    return jsonb_build_object(
      'storage_object_id', obj.id,
      'bucket', obj.bucket_id,
      'object_path', obj.object_path,
      'file_ref', obj.file_ref,
      'purpose', obj.purpose,
      'mime_type', obj.mime_type,
      'max_size_bytes', rule.file_size_limit,
      'upload_expires_at', obj.upload_expires_at,
      'upsert', false,
      'status', obj.status
    );

  elsif op = 'confirm_upload' then
    begin
      v_obj_id := (payload->>'storage_object_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if v_obj_id is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    select * into obj from ams_private.storage_objects where id = v_obj_id for update;
    if not found then
      raise exception 'not_found' using errcode = 'PT404';
    end if;
    if not ams_private.assured(obj.organization_id)
       or (obj.requested_by <> caller_id and not ams_private.is_org_admin(obj.organization_id))
       or not ams_private.media_access_permitted(obj.organization_id, obj.athlete_id, obj.bucket_id, obj.purpose, 'upload') then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    select * into rule from ams_private.storage_bucket_rules where bucket_id = obj.bucket_id;

    if obj.status = 'confirmed' then
      return jsonb_build_object(
        'storage_object_id', obj.id, 'bucket', obj.bucket_id, 'object_path', obj.object_path,
        'file_ref', obj.file_ref, 'status', obj.status, 'stored_size_bytes', obj.stored_size_bytes,
        'already_confirmed', true
      );
    end if;
    if obj.status <> 'pending' then
      raise exception 'conflict' using errcode = 'PT409';
    end if;
    if obj.upload_expires_at <= ts then
      raise exception 'upload_window_expired' using errcode = 'PT410';
    end if;

    -- On Supabase, verify the uploaded object really exists and matches the issued constraints.
    if to_regclass('storage.objects') is not null then
      execute 'select true, nullif(o.metadata->>''size'', '''')::bigint, lower(o.metadata->>''mimetype'')
                 from storage.objects o where o.bucket_id = $1 and o.name = $2'
        into v_exists, v_stored_size, v_stored_mime
        using obj.bucket_id, obj.object_path;
      if v_exists is null then
        raise exception 'object_not_uploaded' using errcode = 'PT409';
      end if;
      if (v_stored_size is not null and (v_stored_size <= 0 or v_stored_size > rule.file_size_limit))
         or (v_stored_mime is not null and v_stored_mime <> obj.mime_type) then
        raise exception 'stored_object_mismatch' using errcode = 'PT422';
      end if;
    end if;

    update ams_private.storage_objects
       set status = 'confirmed',
           stored_size_bytes = coalesce(v_stored_size, declared_size_bytes),
           confirmed_by = caller_id,
           confirmed_at = ts
     where id = obj.id
     returning * into obj;

    return jsonb_build_object(
      'storage_object_id', obj.id, 'bucket', obj.bucket_id, 'object_path', obj.object_path,
      'file_ref', obj.file_ref, 'status', obj.status, 'stored_size_bytes', obj.stored_size_bytes,
      'already_confirmed', false
    );

  elsif op = 'list_athlete_media' then
    begin
      org := (payload->>'organization_id')::uuid;
      v_athlete := (payload->>'athlete_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if org is null or v_athlete is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    if not ams_private.assured(org)
       or not ams_private.media_access_permitted(org, v_athlete, null, null, 'read') then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;
    v_is_admin := ams_private.is_org_admin(org);

    return jsonb_build_object(
      'organization_id', org,
      'athlete_id', v_athlete,
      'media', coalesce((
        select jsonb_agg(jsonb_build_object(
          'storage_object_id', so.id,
          'bucket', so.bucket_id,
          'object_path', so.object_path,
          'file_ref', so.file_ref,
          'purpose', so.purpose,
          'mime_type', so.mime_type,
          'size_bytes', coalesce(so.stored_size_bytes, so.declared_size_bytes),
          'status', so.status,
          'evidence_file_id', so.evidence_file_id,
          'is_current', coalesce(ef.is_current, false),
          'hold_active', coalesce(ef.hold_active, false),
          'purge_status', pq.status,
          'purge_reason', pq.reason,
          'requested_at', so.requested_at,
          'confirmed_at', so.confirmed_at
        ) order by so.requested_at desc, so.id desc)
          from ams_private.storage_objects so
          left join ams_private.evidence_files ef on ef.id = so.evidence_file_id
          left join ams_private.storage_purge_queue pq on pq.storage_object_id = so.id
         where so.organization_id = org
           and so.athlete_id = v_athlete
           and so.status <> 'purged'
           and (so.status <> 'pending' or so.requested_by = caller_id)
           and (so.bucket_id <> 'id-verification-temp' or v_is_admin)
           and (so.status <> 'purge_queued' or (v_is_admin and pq.status = 'held'))
      ), '[]'::jsonb)
    );

  elsif op = 'queue_purge' then
    begin
      v_obj_id := (payload->>'storage_object_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'validation_failed' using errcode = 'PT422';
    end;
    if v_obj_id is null then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;
    select * into obj from ams_private.storage_objects where id = v_obj_id for update;
    if not found then
      raise exception 'not_found' using errcode = 'PT404';
    end if;
    if not ams_private.assured(obj.organization_id) or not ams_private.is_org_admin(obj.organization_id) then
      raise exception 'forbidden' using errcode = 'PT403';
    end if;

    if obj.status in ('purge_queued', 'purged') then
      select * into q from ams_private.storage_purge_queue where storage_object_id = obj.id;
      return jsonb_build_object(
        'queue_id', q.id, 'storage_object_id', obj.id, 'status', q.status,
        'reason', q.reason, 'already_queued', true
      );
    end if;

    if obj.evidence_file_id is not null then
      select * into ev from ams_private.evidence_files where id = obj.evidence_file_id;
      if ev.hold_active then
        raise exception 'investigation_hold_active' using errcode = 'PT409';
      end if;
      if ev.is_current and ev.file_ref = obj.file_ref then
        raise exception 'media_in_use' using errcode = 'PT409';
      end if;
    end if;

    v_reason := coalesce(nullif(btrim(coalesce(payload->>'reason', '')), ''), 'manual');
    if v_reason <> 'manual' then
      raise exception 'validation_failed' using errcode = 'PT422';
    end if;

    insert into ams_private.storage_purge_queue (
      storage_object_id, organization_id, bucket_id, object_path, reason, status, queued_by, queued_at
    ) values (
      obj.id, obj.organization_id, obj.bucket_id, obj.object_path, v_reason, 'queued', caller_id, ts
    ) returning * into q;
    update ams_private.storage_objects set status = 'purge_queued' where id = obj.id;

    return jsonb_build_object(
      'queue_id', q.id, 'storage_object_id', obj.id, 'status', q.status,
      'reason', q.reason, 'already_queued', false
    );
  end if;

  raise exception 'validation_failed' using errcode = 'PT422';
end $$;

revoke all on function
  ams_private.media_extension(text),
  ams_private.media_access_permitted(uuid, uuid, text, text, text),
  ams_private.storage_object_permitted(text, text, text),
  ams_private.assert_media_reference(text, uuid, uuid, text),
  ams_private.guard_evidence_media(),
  ams_private.link_evidence_media(),
  ams_private.guard_photo_replacement_media(),
  ams_private.queue_storage_purge_from_cleanup(),
  ams_private.sync_storage_purge_hold(),
  public.storage_media_command(jsonb)
  from public, anon, authenticated, service_role;
-- The object policy helper returns only a boolean for the signed-in caller.
grant execute on function ams_private.storage_object_permitted(text, text, text) to authenticated;
grant execute on function public.storage_media_command(jsonb) to authenticated;

-- 7. Supabase Storage buckets and object policies (skipped on bare PostgreSQL)
do $storage$
begin
  if exists (select 1 from information_schema.tables
              where table_schema = 'storage' and table_name = 'buckets') then
    execute $sql$
      insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
      select r.bucket_id, r.bucket_id, false, r.file_size_limit, r.allowed_mime_types
        from ams_private.storage_bucket_rules r
      on conflict (id) do update
        set public = false,
            file_size_limit = excluded.file_size_limit,
            allowed_mime_types = excluded.allowed_mime_types
    $sql$;
  end if;

  if exists (select 1 from information_schema.tables
              where table_schema = 'storage' and table_name = 'objects') then
    execute 'drop policy if exists ams_media_select on storage.objects';
    execute 'drop policy if exists ams_media_insert on storage.objects';
    execute 'drop policy if exists ams_media_delete on storage.objects';
    execute 'drop policy if exists ams_media_guard_select on storage.objects';
    execute 'drop policy if exists ams_media_guard_insert on storage.objects';
    execute 'drop policy if exists ams_media_guard_update on storage.objects';
    execute 'drop policy if exists ams_media_guard_delete on storage.objects';
    execute 'drop policy if exists ams_media_guard_anon on storage.objects';

    -- Permissive grants: only server-issued paths the caller is scoped to.
    execute $sql$
      create policy ams_media_select on storage.objects for select to authenticated
      using (bucket_id in ('athlete-photos','consent-evidence','id-verification-temp')
             and ams_private.storage_object_permitted(bucket_id, name, 'select'))
    $sql$;
    execute $sql$
      create policy ams_media_insert on storage.objects for insert to authenticated
      with check (bucket_id in ('athlete-photos','consent-evidence','id-verification-temp')
                  and ams_private.storage_object_permitted(bucket_id, name, 'insert'))
    $sql$;
    execute $sql$
      create policy ams_media_delete on storage.objects for delete to authenticated
      using (bucket_id in ('athlete-photos','consent-evidence','id-verification-temp')
             and ams_private.storage_object_permitted(bucket_id, name, 'delete'))
    $sql$;

    -- Restrictive guards: no other permissive policy can ever open the AMS buckets.
    execute $sql$
      create policy ams_media_guard_select on storage.objects as restrictive for select to authenticated
      using (bucket_id not in ('athlete-photos','consent-evidence','id-verification-temp')
             or ams_private.storage_object_permitted(bucket_id, name, 'select'))
    $sql$;
    execute $sql$
      create policy ams_media_guard_insert on storage.objects as restrictive for insert to authenticated
      with check (bucket_id not in ('athlete-photos','consent-evidence','id-verification-temp')
                  or ams_private.storage_object_permitted(bucket_id, name, 'insert'))
    $sql$;
    execute $sql$
      create policy ams_media_guard_update on storage.objects as restrictive for update to authenticated
      using (bucket_id not in ('athlete-photos','consent-evidence','id-verification-temp'))
      with check (bucket_id not in ('athlete-photos','consent-evidence','id-verification-temp'))
    $sql$;
    execute $sql$
      create policy ams_media_guard_delete on storage.objects as restrictive for delete to authenticated
      using (bucket_id not in ('athlete-photos','consent-evidence','id-verification-temp')
             or ams_private.storage_object_permitted(bucket_id, name, 'delete'))
    $sql$;
    execute $sql$
      create policy ams_media_guard_anon on storage.objects as restrictive for all to anon
      using (bucket_id not in ('athlete-photos','consent-evidence','id-verification-temp'))
      with check (bucket_id not in ('athlete-photos','consent-evidence','id-verification-temp'))
    $sql$;
  end if;
end $storage$;
