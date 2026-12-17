# Assessment library and scoring

Integration owner only. Check after both implementation tracks provide evidence. See the [roadmap](../../ROADMAP.md) for ownership.

## 1. Shared and academy-local protocol catalogue (P02, P24, P74)

- [x] 1.3 Integration — Reload the inventory and confirm unpublished templates stay hidden and local edits survive.

## 2. Structured assessment entry (P03, P25, P26)

- [x] 2.3 Integration — Compare best overall and independent splits and verify missing inputs remain unavailable.

## 3. Protocol validation and exceptions (P73)

- [x] 3.3 Integration — Review an outlier without overriding a wrong distance or timing method.

## 4. Library announcements (P75, P20)

- [x] 4.3 Integration — Retry publication and verify one scoped notice and no alerts for drafts.

## Evidence

- 1.3–4.3 Verified on 2026-12-17: wired `web/src/protocol-library.tsx`, `web/src/scoring-preview.tsx`, `web/src/validation-exceptions.tsx`, and `web/src/library-notices.tsx` (with `api: SupabaseClient` threaded from `web/src/main.tsx`) to live Supabase RPCs `public.protocol_library_command`, `public.assessment_scoring_command`, `public.protocol_validation_command`, and `public.programme_window_command` (migrations `20261213002100`–`20261213002400`). Verified via `python checks/workspace.py` (full disposable local PostgreSQL suite covering `protocol_library.sql`, `versioned_scoring.sql`, `validation_eligibility.sql`, and `programme_windows.sql`), `npm run build`, `npm test` (Playwright Chrome verifying all 4 Stage 5 flows and intercepted RPC contract counts: `protocol_library_command: 5`, `assessment_scoring_command: 2`, `protocol_validation_command: 2`, `programme_window_command: 2`), and `openspec validate --all --strict`.
