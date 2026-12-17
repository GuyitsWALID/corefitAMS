# Assessment events and offline capture

Integration owner only. Check after both implementation tracks provide evidence. See the [roadmap](../../ROADMAP.md) for ownership.

## 1. Test-event attendance (P08, P27)

- [x] 1.3 Integration — Record present but deferred separately from absent while stations save concurrently.

## 2. Limited offline entry (P28, P78, P81)

- [x] 2.3 Integration — Disconnect, change a restriction, relay it and verify shared-device sign-out isolation.

## 3. Physical attempts (34, revised) (P82)

- [x] 3.3 Integration — Record one agreed sprint and two distinct equal-time runs, then retry both devices.

## 4. Reliable finalization and corrections (P04, P29)

- [x] 4.3 Integration — Lose a response and reconnect after finalization twice without changing official results.

## Evidence

- 1.3–4.3 Verified on 2026-12-17: wired `web/src/assessment-events.tsx`, `web/src/offline-capture.tsx`, `web/src/physical-attempts.tsx`, and `web/src/event-finalization.tsx` (with `api: SupabaseClient` threaded from `web/src/main.tsx`) to live Supabase RPCs `public.assessment_event_command`, `public.offline_sync_command`, `public.attempt_capture_command`, and `public.event_finalization_command` (migrations `20261213002500`–`20261213002800`). Verified via `python checks/workspace.py` (full disposable local PostgreSQL suite covering `assessment_events.sql`, `offline_sync.sql`, `attempt_captures.sql`, and `finalization_corrections.sql`), `npm run build`, `npm test` (Playwright Chrome verifying all 4 Stage 6 flows and intercepted RPC contract counts: `assessment_event_command: 5`, `offline_sync_command: 3`, `attempt_capture_command: 5`, `event_finalization_command: 5`), and `openspec validate --all --strict`.
