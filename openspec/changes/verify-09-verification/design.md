## Context

Use the [roadmap](../../ROADMAP.md), [PRD](../../../CORE-FIT-PRD.md) and [delivery sequence](../../../CORE-FIT-BUILD-START.md#development-sequence). Scope this change to P07, P48, P49, P50, P51, P70, P76, P77, P78.

## Goals / Non-Goals

Verify release readiness against approved requirements. Exclude live data and external delivery.

## Decisions

- Schedule category-specific cleanup, temporary file removal and permanent purge.
- Measure concurrent station writes and import load using operational identifiers only.
- Automate migrations, backup verification, monitoring and rollback checks.

## Risks / Trade-offs

Confirm scoped access, interrupted operations and retry behavior before accepting the change. A restore rehearsal finishes. Completed deletions and revoked rights remain effective before reopening.

## Verification

Review the evidence for every integration task before moving to the next stage.
