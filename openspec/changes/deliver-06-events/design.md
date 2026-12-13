## Context

Use the [roadmap](../../ROADMAP.md), [PRD](../../../CORE-FIT-PRD.md) and [delivery sequence](../../../CORE-FIT-BUILD-START.md#development-sequence). Scope this change to P04, P08, P27, P28, P29, P78, P81, P82.

## Goals / Non-Goals

Verify assessment events and offline capture against approved requirements. Exclude live data and external delivery.

## Decisions

- Pin protocol versions and enforce roster and event integrity.
- Revalidate assignment, consent and restrictions on sync with replay protection.
- Separate stable capture IDs from ordinals and preserve linked readings.
- Lock finalization, invalidate stale confirmations and audit independent corrections.

## Risks / Trade-offs

Confirm scoped access, interrupted operations and retry behavior before accepting the change. Two disconnected devices propose attempt two for distinct runs. Both physical runs survive in order and retries create no extra attempt.

## Verification

Review the evidence for every integration task before moving to the next stage.
