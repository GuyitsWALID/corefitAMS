# Core Fit AMS agent instructions

Start in this repository. Check git status, the current branch and the latest checkpoint before editing. Preserve work left by other agents. Read the [technical handoff](TECHNICAL-HANDOFF.md) and [OpenSpec roadmap](openspec/ROADMAP.md).

## Required context

Use the [decision log](CORE-FIT-DECISION-LOG.md) and [PRD](CORE-FIT-PRD.md) for product decisions and acceptance criteria. Read [design](DESIGN.md), [module scope](MODULES.md), [backend](BACKEND.md), [architecture](CORE-FIT-ARCHITECTURE.md), [review](CORE-FIT-ARCHITECTURE-REVIEW.md), [delivery sequence](CORE-FIT-BUILD-START.md#development-sequence) and [research](research/README.md) for the relevant stage. Approved decisions supersede historical proposals. Confirm callable operations against migrations. Flag contradictions to the main thread before implementing the affected path. Do not turn draft research into a published protocol.

## Ownership

- Frontend writes web/ and the tasks and evidence under openspec/changes/implement-frontend-workspace/ and openspec/changes/deliver-frontend-track/.
- Backend writes supabase/ and the corresponding implement-backend-workspace/ and deliver-backend-track/ change folders.
- Main thread owns contracts/, checks/, shared documentation, stage acceptance tasks and cross-team decisions. The two oversight threads remain read-only in Plan Mode.
- Work in parallel within the approved stage. Before starting a new stage, agree the fixtures and have the main thread verify the joint checks. Phase 2 athlete access remains deferred. The user may pause either agent at any time.

## Checkpoint procedure

1. Run openspec list. Find the next authorized task and review earlier evidence. Resume partial work without resetting the checkout.
2. Use the installed gstack router and relevant engineering or review skill for the scoped change. Inspect permission failures, stale state, replay, privacy and regression coverage. Never expand publication or deployment permissions through a skill.
3. Run the checks in the handoff. Keep incomplete items unchecked. Write task ID, test commands, results and limitations under Evidence. Use only synthetic data and disposable local services. No credentials, private records, build output or generated probes in Git.
4. Run openspec validate --all --strict and git diff --check. Stage explicit owned paths, inspect the scoped diff and use git commit --only -m "checkpoint description" -- <owned paths> for each verified checkpoint, including its OpenSpec update. Report the SHA after committing. Never use broad staging, reset another agent's work or delete an index lock. Retry legitimate contention after checking status.
5. Report completed work, pending integration and the next task. No push, production access, deployment or live email without authorization. Do not mark a fixture-only test as live integration.
