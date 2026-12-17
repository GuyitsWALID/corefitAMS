# Programme reports and release

Integration owner only. Check after both implementation tracks provide evidence. See the [roadmap](../../ROADMAP.md) for ownership.

## 1. Citywide and district reports (P06, P20, P21, P22, P84)

- [x] 1.3 Integration — Verify Bole to Yeka attribution, next-cycle reset and city median from individual pairs.

## 2. Configurable report templates (P38, P39)

- [x] 2.3 Integration — Remove recovery access and inspect exports, chart sources and hidden cells for leaked data.

## 3. Government reporting privacy (P72)

- [x] 3.3 Integration — Exercise nine and ten contributors, nine pairs and overlapping filters across releases.

## 4. District comparisons (36C) (P84)

- [x] 4.3 Integration — Correct a source score and issue a new version while preserving the original.

## Evidence

- 1.3–4.3 Verified on 2026-12-17: wired `web/src/programme-reports.tsx`, `web/src/report-templates.tsx`, `web/src/reporting-privacy.tsx`, and `web/src/report-release.tsx` (with `api: SupabaseClient` threaded from `web/src/main.tsx`) to live Supabase RPCs `public.programme_snapshot_command`, `public.report_export_command`, `public.government_privacy_command`, and `public.programme_release_command` (migrations `20261213003300`–`20261213003600`). Verified via `python checks/workspace.py` (disposable local PostgreSQL suite covering `programme_snapshots.sql`, `report_exports.sql`, `government_privacy.sql`, and `programme_releases.sql`), `npm run build`, `npm test` (Playwright Chrome verifying all 4 Stage 8 flows and intercepted RPC contract counts: `programme_snapshot_command: 3`, `report_export_command: 5`, `government_privacy_command: 5`, `programme_release_command: 2`), and `openspec validate --all --strict`.
