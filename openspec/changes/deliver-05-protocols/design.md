## Context

Use the [roadmap](../../ROADMAP.md), [PRD](../../../CORE-FIT-PRD.md) and [delivery sequence](../../../CORE-FIT-BUILD-START.md#development-sequence). Scope this change to P02, P03, P20, P24, P25, P26, P73, P74, P75.

## Goals / Non-Goals

Verify assessment library and scoring against approved requirements. Exclude live data and external delivery.

## Decisions

- Seed sourced drafts idempotently and lock published versions.
- Compute versioned metrics with source attempt references.
- Separate validity, comparability and standardized reporting eligibility.
- Assign designated tests to windows and notify participating administrators.

## Risks / Trade-offs

Confirm scoped access, interrupted operations and retry behavior before accepting the change. An organization duplicates a designated protocol. The local version cannot satisfy the shared reporting requirement.

## Verification

Review the evidence for every integration task before moving to the next stage.
