## Context

Frontend work follows the [technical handoff](../../../TECHNICAL-HANDOFF.md).

## Goals / Non-Goals

Keep one editable list per owner and preserve stage dependencies. Integration remains independent.

## Decisions

Match the stage and group numbers in the roadmap. Update the relevant task and evidence in the same local commit as its implementation.

## Risks / Trade-offs

An isolated check can pass while integration fails. Require shared fixtures, scoped tests and a separate stage acceptance check.
