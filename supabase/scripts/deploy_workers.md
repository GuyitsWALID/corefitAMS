# Production Worker Rollout Runbook (Sprint 3 — §20.2)

This runbook deploys the scheduled production Edge Functions for **staff notice email delivery** (`notice-delivery`) and **private storage purge** (`storage-purge`), alongside the existing `invitation-delivery` worker, on the live Supabase project (`dmqzffoqxztgvtjeaygl`).

---

## 1. Prerequisites & Secrets

Ensure the following Edge Function secrets are configured on `dmqzffoqxztgvtjeaygl`:

```bash
# Required secrets (already set for invitation-delivery; update when switching to a verified custom domain)
supabase secrets set \
  RESEND_API_KEY="re_..." \
  INVITATION_FROM_EMAIL="CoreFit AMS <notifications@corefitams.et>" \
  APP_BASE_URL="https://ams.corefitams.et" \
  DELIVERY_WORKER_SECRET="<same-secret-stored-in-supabase-vault>"
```

### Resend Custom-Domain Switchover Checklist
1. Add and verify your sending domain (e.g., `corefitams.et`) in Resend (SPF, DKIM, and DMARC DNS records).
2. Update `INVITATION_FROM_EMAIL` from `onboarding@resend.dev` to your verified domain sender (e.g., `CoreFit AMS <notifications@corefitams.et>`).
3. Update `APP_BASE_URL` to the production frontend URL (`https://ams.corefitams.et`) so invitation and notice links point to production.
4. Keep `RESEND_API_KEY` scoped strictly to **Sending access** only.

### Supabase Vault Secret Synchronization
Verify `delivery_worker_secret` in `vault.decrypted_secrets` matches `DELIVERY_WORKER_SECRET`:

```sql
-- Rotate or create if missing (run in SQL editor as postgres)
select vault.create_secret('<same-secret-as-DELIVERY_WORKER_SECRET>', 'delivery_worker_secret', 'Shared secret for scheduled worker Edge Functions');
```

---

## 2. Apply Migration & Deploy Edge Functions

```bash
# 1. Push Sprint 3 worker RPC migration (20261213005800_sprint3_workers.sql)
supabase db push

# 2. Deploy notice-delivery and storage-purge Edge Functions (--no-verify-jwt because pg_cron authenticates via x-worker-secret)
supabase functions deploy notice-delivery --no-verify-jwt --use-api
supabase functions deploy storage-purge --no-verify-jwt --use-api
```

---

## 3. Schedule `pg_cron` + `pg_net` Jobs

Ensure `pg_cron` and `pg_net` extensions are enabled, then schedule both workers:

```sql
-- Staff notice email delivery: every 2 minutes
select cron.schedule(
  'corefit_notice_delivery',
  '*/2 * * * *',
  $$
  select net.http_post(
    url := 'https://dmqzffoqxztgvtjeaygl.supabase.co/functions/v1/notice-delivery',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-worker-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'delivery_worker_secret' limit 1)
    ),
    body := '{"limit": 20}'::jsonb
  );
  $$
);

-- Private storage purge worker: every 5 minutes
select cron.schedule(
  'corefit_storage_purge',
  '*/5 * * * *',
  $$
  select net.http_post(
    url := 'https://dmqzffoqxztgvtjeaygl.supabase.co/functions/v1/storage-purge',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-worker-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'delivery_worker_secret' limit 1)
    ),
    body := '{"limit": 20}'::jsonb
  );
  $$
);
```

---

## 4. Post-Deployment Smoke Verification

```bash
# 1. Unauthorized requests MUST return 401
curl -s -o /dev/null -w "%{http_code}\n" -X POST \
  "https://dmqzffoqxztgvtjeaygl.supabase.co/functions/v1/notice-delivery" \
  -H "x-worker-secret: wrong"
# Expect: 401

curl -s -o /dev/null -w "%{http_code}\n" -X POST \
  "https://dmqzffoqxztgvtjeaygl.supabase.co/functions/v1/storage-purge" \
  -H "x-worker-secret: wrong"
# Expect: 401

# 2. Authorized empty-queue smoke check MUST return 200 with zero errors
curl -s -X POST \
  "https://dmqzffoqxztgvtjeaygl.supabase.co/functions/v1/notice-delivery" \
  -H "Content-Type: application/json" \
  -H "x-worker-secret: $DELIVERY_WORKER_SECRET" \
  -d '{"limit": 5}'
# Expect: {"claimed":0,"sent":0,"failed":0}

curl -s -X POST \
  "https://dmqzffoqxztgvtjeaygl.supabase.co/functions/v1/storage-purge" \
  -H "Content-Type: application/json" \
  -H "x-worker-secret: $DELIVERY_WORKER_SECRET" \
  -d '{"limit": 5}'
# Expect: {"claimed":0,"purged":0,"failed":0}
```

### Confirm Active Cron Schedules
```sql
select jobid, jobname, schedule, active
  from cron.job
 where jobname in ('corefit_invitation_delivery', 'corefit_notice_delivery', 'corefit_storage_purge')
 order by jobname;
```
