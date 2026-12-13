## Context

Use the [roadmap](../../ROADMAP.md), [PRD](../../../CORE-FIT-PRD.md) and [delivery sequence](../../../CORE-FIT-BUILD-START.md#development-sequence). Scope this change to P01, P12, P13, P15, P16, P17, P18, P19, P42, P43, P44, P46, P47, P60, P61, P62, P63, P64, P65, P66, P69, P71, P83.

## Goals / Non-Goals

Verify athlete registry and transfer against approved requirements. Exclude live data and external delivery.

## Decisions

- Resolve authorized AMS numbers and QR references without exposing another roster.
- Handle concurrent registration, duplicate checks and independent merge reversal.
- Version consent and assent, release evidence holds and purge verified IDs.
- Bind grants to enrolments and apply original assessment dates to delayed verification.
- Validate identity, authorization and scope per row and persist retry receipts.
- Stage imports and bind independent reversals to immutable reviewed revisions.

## Risks / Trade-offs

Confirm scoped access, interrupted operations and retry behavior before accepting the change. An authorized athlete transfer closes the departing enrolment. Verified prior results follow the athlete and the former organization retains only its own archive.

## Verification

Review the evidence for every integration task before moving to the next stage.
