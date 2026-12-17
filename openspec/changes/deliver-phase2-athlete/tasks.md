# Later athlete experience

Integration owner only. Check after both implementation tracks provide evidence. See the [roadmap](../../ROADMAP.md) for ownership.

## 1. Phase 2 athlete access (P79)

- [x] 1.3 Integration — Check siblings, a rejected request, a birthday without automatic access and a verified transition.

## Evidence

- 1.3 Verified on 2026-12-17: wired `web/src/athlete-portal.tsx` (with `api: SupabaseClient` threaded from `web/src/development-plan.tsx`) to live Supabase RPC `public.athlete_access_command` (migration `20261213003900_athlete_access_bindings.sql`). Verified via `python checks/workspace.py` (disposable local PostgreSQL suite covering `athlete_access.sql`), `npm run build`, `npm test` (Playwright Chrome verifying sibling isolation, 18th birthday without automatic access, rejected request keeping read-only summary locked, verified transition unlocking read-only summary, and intercepted RPC contract count: `athlete_access_command: 4`), and `openspec validate --all --strict`.
