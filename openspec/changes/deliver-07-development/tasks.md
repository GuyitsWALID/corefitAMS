# Development and recovery

Integration owner only. Check after both implementation tracks provide evidence. See the [roadmap](../../ROADMAP.md) for ownership.

## 1. Athlete history and feedback (P05, P30, P35)

- [x] 1.3 Integration — Review one goal independently and verify incompatible methods have separate series.

## 2. Performance recovery (P31, P32, P34, P68)

- [x] 2.3 Integration — Clear one episode while another stays active and conceal private history.

## 3. Coach-confirmed recovery reference (P33)

- [x] 3.3 Integration — Test zero through three valid references and an incompatible imported result.

## 4. Peer comparison (P36, P37)

- [x] 4.3 Integration — Suppress insufficient cohorts and preserve historical band versions.

## Evidence

- 1.3–4.3 Verified on 2026-12-17: wired `web/src/development-plan.tsx`, `web/src/recovery-availability.tsx`, `web/src/recovery-reference.tsx`, and `web/src/peer-comparison.tsx` (with `api: SupabaseClient` threaded from `web/src/main.tsx`) to live Supabase RPCs `public.development_plan_command`, `public.recovery_command`, `public.recovery_reference_command`, and `public.benchmark_command` (migrations `20261213002900`–`20261213003200`). Verified via `python checks/workspace.py` (disposable local PostgreSQL suite covering `development_plans.sql`, `recovery_clearance.sql`, `recovery_references.sql`, and `standards_benchmarks.sql`), `npm run build`, `npm test` (Playwright Chrome verifying all 4 Stage 7 flows and intercepted RPC contract counts: `development_plan_command: 3`, `recovery_command: 5`, `recovery_reference_command: 4`, `benchmark_command: 5`), and `openspec validate --all --strict`.
