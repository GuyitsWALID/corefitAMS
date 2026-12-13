## Context

Use the [roadmap](../../ROADMAP.md), [PRD](../../../CORE-FIT-PRD.md) and [delivery sequence](../../../CORE-FIT-BUILD-START.md#development-sequence). Scope this change to P07, P50, P51, P76, P78.

## Goals / Non-Goals

Verify foundation and environment checks against approved requirements. Exclude live data and external delivery.

## Decisions

- Verify workspace payloads for zero, one and multiple assignments.
- Keep calendar days stable in storage and return localized protocol content.
- Isolate auth, databases, storage, secrets and test notification targets.

## Risks / Trade-offs

Confirm scoped access, interrupted operations and retry behavior before accepting the change. A synthetic coach opens the workspace. Only active assignments appear and another organization remains inaccessible.

## Verification

Review the evidence for every integration task before moving to the next stage.
