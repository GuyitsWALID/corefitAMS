-- Live walkthrough onboarding fix: service-role-only invitation preview RPC
-- for invite-bound account creation and auto-accept via staff-invitations.
-- Hashes the link UUID secret identically to accept_invitation (sha256(uuid_send(secret)))
-- and never leaks why an unavailable invitation failed.

create function public.worker_preview_invitation(p_secret uuid)
returns table(
  organization_name text,
  role text,
  invited_email text,
  account_exists boolean,
  expires_at timestamptz
)
language sql stable security definer set search_path = '' as $$
  select
    o.name as organization_name,
    i.role,
    i.email as invited_email,
    exists (
      select 1
        from auth.users u
       where lower(btrim(coalesce(u.email, ''))) = lower(btrim(i.email))
    ) as account_exists,
    i.issued_at + interval '168 hours' as expires_at
  from ams_private.invitations i
  join ams_private.organizations o on o.id = i.organization_id
  where i.secret_hash = sha256(uuid_send(p_secret))
    and i.state = 'pending'
    and i.issued_at + interval '168 hours' > clock_timestamp()
    and o.active
  limit 1;
$$;

revoke all on function public.worker_preview_invitation(uuid)
  from public, anon, authenticated;
grant execute on function public.worker_preview_invitation(uuid)
  to service_role;
