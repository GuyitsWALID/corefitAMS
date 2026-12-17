# Athlete registry and transfer

Integration owner only. Check after both implementation tracks provide evidence. See the [roadmap](../../ROADMAP.md) for ownership.

## 1. Athlete registry, consent and access (P01, P15, P17)

- [x] 1.3 Integration — Try a wrong code, refused photo and cross-organization search.

## 2. Duplicate prevention (P12, P16, P18, P19)

- [x] 2.3 Integration — Exercise same-name athletes and a retried merge without losing provisional attempts.

## 3. Consent capture (P42, P43, P71)

- [x] 3.3 Integration — Withdraw one purpose and check denial, remaining purposes and evidence cleanup.

## 4. Coordinated transfer (P13, P44, P46, P47, P69, P83)

- [x] 4.3 Integration — Test reminders at 24 and 48 hours, escalation at 72 hours and January scores verified after transfer. Confirm all authorized prior results appear without selecting extras. Exclude later tests, private notes and identity evidence.

## 5. Guided roster import (P60, P61, P62)

- [x] 5.3 Integration — Repeat a partial upload and verify no duplicate enrolment or history grant.

## 6. Guided historical assessment imports (P63, P64, P65, P66)

- [x] 6.3 Integration — After stage 5 test 3000 rows, exclude unverified records from bests and reverse only 400 selected rows.

## Evidence

- 1.3–6.3 Verified on 2026-12-17: wired `web/src/athletes.tsx`, `web/src/identity-resolution.tsx`, `web/src/consent.tsx`, `web/src/transfers.tsx`, `web/src/roster-import.tsx`, and `web/src/historical-import.tsx` (with `api: SupabaseClient` threaded from `web/src/main.tsx`) to live Supabase RPCs `public.athlete_registry_command`, `public.identity_resolution_command`, `public.consent_evidence_command`, `public.transfer_command`, `public.roster_import_command`, and `public.historical_import_command` (migrations `20261213001500`–`20261213002000`). Verified via `python checks/workspace.py` (full disposable local PostgreSQL suite covering `athlete_registry.sql`, `identity_merges.sql`, `consent_evidence.sql`, `transfers_history.sql`, `roster_import.sql`, and `historical_imports.sql`), `npm run build`, `npm test` (Playwright Chrome verifying all 6 Stage 4 flows and intercepted RPC contract counts: `athlete_registry_command: 5`, `identity_resolution_command: 5`, `consent_evidence_command: 5`, `transfer_command: 5`, `roster_import_command: 6`, `historical_import_command: 3`), and `openspec validate --all --strict`.
