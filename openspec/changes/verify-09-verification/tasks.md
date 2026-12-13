# Release readiness

Record test commands, outcomes and commit references under Evidence. Keep unrelated changes out of this checkpoint.

## 1. Category retention (P48, P49, P70)

- [ ] 1.1 Frontend — Show deletion request status and permitted recovery actions.
- [ ] 1.2 Backend — Schedule category-specific cleanup, temporary file removal and permanent purge.
- [ ] 1.3 Integration — Rehearse restoration before and after expiry with synthetic evidence and expired access.

## 2. Operational accessibility (P07, P50, P51, P78)

- [ ] 2.1 Frontend — Test phone entry, assistive controls, both languages and interrupted sessions.
- [ ] 2.2 Backend — Measure concurrent station writes and import load using operational identifiers only.
- [ ] 2.3 Integration — Run a two-organization assessment and retest under degraded connectivity.

## 3. Environment isolation (P76, P77)

- [ ] 3.1 Frontend — Check environment indicators, release smoke tests and error presentation.
- [ ] 3.2 Backend — Automate migrations, backup verification, monitoring and rollback checks.
- [ ] 3.3 Integration — Block failed promotion and rehearse upgrade failure and isolated restoration.

## Evidence
