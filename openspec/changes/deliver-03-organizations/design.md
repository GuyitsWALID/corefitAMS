## Context

Use the [roadmap](../../ROADMAP.md), [PRD](../../../CORE-FIT-PRD.md) and [delivery sequence](../../../CORE-FIT-BUILD-START.md#development-sequence). Scope this change to P09, P10, P11, P14, P23, P45, P56, P57, P58, P59.

## Goals / Non-Goals

Verify organizations and staff against approved requirements. Exclude live data and external delivery.

## Decisions

- Provision one organization and first-admin invitation atomically.
- Persist essential fields and progress independently of optional settings.
- Enforce one primary branch, team-site constraints and bounded overrides.
- Persist per-workspace preferences and recheck every widget query.

## Risks / Trade-offs

Confirm scoped access, interrupted operations and retry behavior before accepting the change. An approved academy repeats onboarding. One organization, default branch and site exist with one authorized primary administrator.

## Verification

Review the evidence for every integration task before moving to the next stage.
