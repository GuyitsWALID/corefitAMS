# AMS delivery roadmap

Run `openspec list` from the repository root for current task counts. Run `openspec validate --all --strict` before each checkpoint. These are planned work packages. Their presence does not authorize deployment or advance a stage.

## Existing foundation and staff checkpoints

- [Frontend](changes/implement-frontend-workspace/tasks.md) and [backend](changes/implement-backend-workspace/tasks.md) record independent commits and evidence. Retain their history.
- The stage 1 and 2 lists below track integration and outstanding acceptance criteria. A checked component alone does not close an integration check. Use its evidence where applicable.
- [Design](../DESIGN.md), [modules](../MODULES.md), [backend](../BACKEND.md), [PRD](../CORE-FIT-PRD.md), [decisions](../CORE-FIT-DECISION-LOG.md), [build sequence](../CORE-FIT-BUILD-START.md#development-sequence) and [research](../research/README.md) guide the work.

## Stage ownership

| Owner | Editable tasks | Initial checkpoints | Total |
| --- | --- | --- | --- |
| Frontend | [Frontend delivery](changes/deliver-frontend-track/tasks.md) | [Workspace](changes/implement-frontend-workspace/tasks.md) | 44 |
| Backend | [Backend delivery](changes/deliver-backend-track/tasks.md) | [Workspace](changes/implement-backend-workspace/tasks.md) | 44 |
| Main thread | Stage acceptance links below | Independent integration | 41 |

Each stage total includes both agent tracks and integration, excluding the six initial checkpoints. Match task 2.7 in each track to section 7 of stage 2. Section 10 is Phase 2 only. [Working rules](../AGENTS.md) and [technical handoff](../TECHNICAL-HANDOFF.md) apply.

| Stage | Integration | All tasks | PRD coverage |
| --- | --- | ---: | --- |
| 01-foundation | [Foundation and environment checks](changes/verify-01-foundation/tasks.md) | 9 | P07, P50, P51, P76, P78 |
| 02-access | [Staff access integration](changes/verify-02-access/tasks.md) | 24 | P23, P40, P41, P52, P53, P54, P55, P67, P80 |
| 03-organizations | [Organizations and staff](changes/deliver-03-organizations/tasks.md) | 12 | P09, P10, P11, P14, P23, P45, P56, P57, P58, P59 |
| 04-registry | [Athlete registry and transfer](changes/deliver-04-registry/tasks.md) | 18 | P01, P12, P13, P15, P16, P17, P18, P19, P42, P43, P44, P46, P47, P60, P61, P62, P63, P64, P65, P66, P69, P71, P83 |
| 05-protocols | [Assessment library and scoring](changes/deliver-05-protocols/tasks.md) | 12 | P02, P03, P20, P24, P25, P26, P73, P74, P75 |
| 06-events | [Assessment events and offline capture](changes/deliver-06-events/tasks.md) | 12 | P04, P08, P27, P28, P29, P78, P81, P82 |
| 07-development | [Development and recovery](changes/deliver-07-development/tasks.md) | 12 | P05, P30, P31, P32, P33, P34, P35, P36, P37, P68 |
| 08-reporting | [Programme reports and release](changes/deliver-08-reporting/tasks.md) | 12 | P06, P20, P21, P22, P38, P39, P72, P84 |
| 09-verification | [Release readiness](changes/verify-09-verification/tasks.md) | 9 | P07, P48, P49, P50, P51, P70, P76, P77, P78 |
| phase2-athlete | [Later athlete experience](changes/deliver-phase2-athlete/tasks.md) | 3 | P79 |
