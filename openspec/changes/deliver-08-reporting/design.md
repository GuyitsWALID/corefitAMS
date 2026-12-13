## Context

Use the [roadmap](../../ROADMAP.md), [PRD](../../../CORE-FIT-PRD.md) and [delivery sequence](../../../CORE-FIT-BUILD-START.md#development-sequence). Scope this change to P06, P20, P21, P22, P38, P39, P72, P84.

## Goals / Non-Goals

Verify programme reports and release against approved requirements. Exclude live data and external delivery.

## Decisions

- Freeze baseline district, eligibility inputs and selected revisions and deduplicate city pairs.
- Produce PDF and Excel from authorized data and recheck download scope.
- Apply the ten-athlete floor per statistic and suppress reconstructable totals.
- Record release approval, frozen inputs and replacement versions.

## Risks / Trade-offs

Confirm scoped access, interrupted operations and retry behavior before accepting the change. An athlete moves from Bole to Yeka between windows. Participation follows actual sites and paired progress stays in Bole for that cycle.

## Verification

Review the evidence for every integration task before moving to the next stage.
