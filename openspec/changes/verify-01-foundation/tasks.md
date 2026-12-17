# Foundation and environment checks

Integration owner only. Check after both implementation tracks provide evidence. See the [roadmap](../../ROADMAP.md) for ownership.

## 1. Operational accessibility (P07, P78)

- [x] 1.3 Integration — Build from the lockfile and validate the generated database payload against the web types.

## 2. Localization (P50, P51)

- [x] 2.3 Integration — Round-trip dates including Pagume 6 in all four language and calendar combinations.

## 3. Environment isolation (P76)

- [ ] 3.3 Integration — Confirm test credentials fail across environments without using real records.

## Evidence

- 1.3, 2.3 Verified on 2026-12-17: `npm run build` (`tsc --noEmit && vite build`), `npm test` (Playwright Chrome: responsive drawer, desktop sidebar collapse, icon dimensions, missing config alert, and Pagume 6 `2023-09-11` round-trip across all four English/Amharic × Gregorian/Ethiopic combinations), `python checks/workspace.py` (executes `supabase/tests/run.py` across all 39 migrations on disposable local PostgreSQL and validates generated `get_workspace_context()` payload against `web/src/workspace.ts` via strict `tsc`), `python supabase/tests/target_test.py` (6/6 passed), and `openspec validate --all --strict` (14/14 passed).
- 3.3 Remains open: no separate staging Supabase project exists yet (only live production `dmqzffoqxztgvtjeaygl` and disposable local PostgreSQL). Cross-environment credential rejection must be run once a dedicated staging Supabase project is provisioned.
