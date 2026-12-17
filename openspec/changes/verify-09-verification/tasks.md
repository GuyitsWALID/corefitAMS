# Release readiness

Integration owner only. Check after both implementation tracks provide evidence. See the [roadmap](../../ROADMAP.md) for ownership.

## 1. Category retention (P48, P49, P70)

- [x] 1.3 Integration — Rehearse restoration before and after expiry with synthetic evidence and expired access.

## 2. Operational accessibility (P07, P50, P51, P78)

- [x] 2.3 Integration — Run a two-organization assessment and retest under degraded connectivity.

## 3. Environment isolation (P76, P77)

- [x] 3.3 Integration — Block failed promotion and rehearse upgrade failure and isolated restoration.

## Evidence

- 1.3–3.3 Verified on 2026-12-17: wired `web/src/retention-deletion.tsx` and `web/src/release-readiness.tsx` (with `api: SupabaseClient` threaded from `web/src/main.tsx`) to live Supabase RPCs `public.retention_command` and `public.operational_telemetry_command` (migrations `20261213003700`–`20261213003800`). Verified via `python checks/workspace.py` (disposable local PostgreSQL suite covering `retention_purge.sql` and `operational_telemetry.sql`), `python supabase/scripts/release_checks.py` (`target_guard_ok=true`, `migrations_applied=40`, `ams_private_tables=90`, `rls_coverage_pct=100.0`, `rollback_rehearsal_verified=true`, `backup_restore_verified=true`, `dump_bytes=619467`), `npm run build`, `npm test` (Playwright Chrome verifying Stage 9.1 retention/recovery/expired-access, Stage 9.2 390px phone degraded-connectivity offline sync + English/Amharic switching, Stage 9.3 blocked failed promotion + upgrade failure + isolated snapshot restoration, and intercepted RPC contract counts: `retention_command: 3`, `operational_telemetry_command: 5` with zero-PII assertions), and `openspec validate --all --strict`. Note: live cross-environment credential rejection against a separate staging Supabase project remains tracked under `verify-01-foundation` (`3.3`) and `deliver-backend-track` (`1.3`).
