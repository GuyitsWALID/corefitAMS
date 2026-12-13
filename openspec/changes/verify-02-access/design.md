## Context

Use the [roadmap](../../ROADMAP.md), [PRD](../../../CORE-FIT-PRD.md) and [delivery sequence](../../../CORE-FIT-BUILD-START.md#development-sequence). Scope this change to P23, P40, P41, P52, P53, P54, P55, P67, P80.

## Goals / Non-Goals

Verify staff access integration against approved requirements. Exclude live data and external delivery.

## Decisions

- Require platform second factor and revoke expired sessions across devices.
- Verify active scope and second factor before granting a workspace.
- Connect trusted sending, day-three reminders and atomic acceptance.
- Queue scoped notifications with retries, deduplication and cancellation.
- Define platform assignment discovery and verify authenticator assurance server-side.
- Bind invitation issuance and management to the server-verified issuer matrix.
- Wrap private acceptance behind a checked public boundary and provide request and response fixtures.
- Connect a trusted test sender and scheduler with one reminder per active link.

## Risks / Trade-offs

Confirm scoped access, interrupted operations and retry behavior before accepting the change. A staff member changes workspace while assignments change. Stale routes and cached content cannot reveal another branch.

## Verification

Review the evidence for every integration task before moving to the next stage.
