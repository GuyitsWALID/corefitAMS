# Core Fit AMS architecture and mobile review

13 December 2026 · Reviewed revision 3000bdb · Recommendations for discussion

## Decision summary

**Decision 31 update.** Phase 1 delivers the full staff web platform and an installable coach progressive web app (PWA) from one responsive codebase. Coaches can also use the browser without installing anything. Phase 2 adds one read-only athlete experience. A parent or guardian uses it for a child. When ready, the athlete requests personal access to the existing profile. Access changes after authorization, never automatically on a birthday. There is no separate guardian portal. Native apps and advanced integrations are outside the first two phases. The review below records the reasoning at revision 3000bdb. The [decision log](CORE-FIT-DECISION-LOG.md) governs delivery scope.

Keep the responsive React and TypeScript application, shared backend and isolated environments. Prioritize a phone-first coach workflow. Test installation as a progressive web app (PWA) on actual pilot phones. Start athlete access with a private, coach-reviewed progress summary. Test demand for a separate athlete and guardian experience before funding native apps.

The design supports a synthetic prototype. Settle assignment rules and offline behavior before treating the data-entry contract as final. Live operation still requires the [release checks](CORE-FIT-BUILD-START.md#environment-and-release-checks). This is a design review. The repository contains no application, migrations or executable application tests. The proposals below do not amend the approved 77 requirements.

## Findings in implementation order

**Follow-up.** Decisions 32–37 supersede the proposals below. See the [decision log](CORE-FIT-DECISION-LOG.md) and [development sequence](CORE-FIT-BUILD-START.md#development-sequence).

### 1. Keep permissions attached to their scope

**Decision 32C accepted.** Use one workspace per organization. Authorize each action only when one active assignment covers both the action and its target. Never combine privileges from one branch with reach in another. Enforce this on the server for direct requests and offline sync. The checks below remain implementation work.

[Backend workspace rules](BACKEND.md#roles-and-day-to-day-workflows) combine assignments in one organization. [P23 and the permission tables](CORE-FIT-PRD.md#product-requirements-and-acceptance-checks) establish configurable rights. The [build checklist](CORE-FIT-BUILD-START.md#missing-or-unresolved) explicitly leaves the operation matrix open.

**Before building protected actions**, document the role default, allowed override, target scope, separation of duties and audit event for each operation. Require one active assignment to cover both action and resource. Never combine a permission from one branch with reach from another. Compare independent reviewers by person, even when they switch roles. Decide how overlapping grants and disabled permissions interact on the same target.

**Acceptance test.** A Head Coach can finalize in Bole and enter attempts in Yeka. Open Yeka through a dashboard, direct link and queued save. Entry works, finalization fails. A second role cannot approve that person's own correction. A Programme Lead with coaching duties can see identifiable data only in the authorized coaching workspace.

### 2. Separate permission to conduct a test from permission to upload it

[Offline entry and restrictions](BACKEND.md#main-write-workflows) recheck eligibility on sync. [Device protection and draft recovery](CORE-FIT-ARCHITECTURE.md#access-and-operational-safeguards) are open. A restriction entered at 09:05 cannot reach a phone disconnected at 09:00. Rejecting the 09:10 measurement at noon cannot prevent the 09:10 test.

**Before field trials**, show the last eligibility check beside the station roster. Agree a freshness limit and an event-lead procedure to communicate changes across all stations, including paper fallback. If eligibility cannot be confirmed, defer the affected test. Show only the participation decision needed by the station. Keep clinical details off the phone. A native client faces the same disconnected interval.

**Device handoff.** Distinguish locking the device from signing out. Warn about pending work, offer sync or cancellation of sign-out, and explain any explicit discard. Honor sign-out cleanup. Specify what happens on forced expiry, storage failure and device loss. Never promise recovery of a draft that never reached the server.

### 3. Resolve two-device races before finalization

[P28 and P29](CORE-FIT-PRD.md#product-requirements-and-acceptance-checks) correctly separate local drafts, server receipts and late review. A second device can still have an unseen attempt when the other confirms the station. Request IDs prevent retries of the same operation. Two independently captured attempts have different IDs.

One physical run produces one agreed result per metric. Coaches timing the same run agree before one records it. Separate runs are separate attempts in performance order, even if devices suggest the same number. Use a stable capture ID across retries and a separate display ordinal. Never infer a duplicate from an ordinal, timestamp or measured value alone. If offline records collide, ask the coaches whether these were the same run or separate runs. For one run retain one agreed official value and the audit trail. For separate runs confirm their order and assign distinct ordinals transactionally. Preserve linked splits and apply protocol limits. Changes after finalization use the existing independent correction process.

    Prepared → Local draft → Sync → Server receipt → Station confirmation → Final review
                                ↘ Conflict or rejection → Visible resolution
                                ↘ Already finalized → Late review → Independent correction

**Acceptance test.** Two devices record different times for attempt two. One loses a response, retries, then confirms. Finalize with the other offline. Reconnect twice. Expect one official attempt, one late case, unchanged scoring and an auditable resolution.

### 4. Define the boundary of inherited history

[Decision 25](CORE-FIT-DECISION-LOG.md) preserves verified history. [Backend transfer rules](BACKEND.md#main-write-workflows) apply an approval cutoff and resolve current revisions. Specify how to handle a January test first verified in April after a March transfer.

Use the original assessment date against the approved transfer cutoff. Include later verified pre-transfer results after checking active authorization. Reflect corrections and reversals. Exclude subsequent tests by the former organization from that grant.

### 5. Make released reports reproducible

Use actual test locations for participation and freeze the baseline district for paired progress in each cycle. Flag transfers. Count athletes once per citywide pair. Predefine a consistent selection rule across eligible submissions. Preserve eligibility inputs and released report versions. Issue corrections as new versions.

**Before external release**, retain the reviewed report version, applicable thresholds, filters, approver and release record. Recheck access at download. Flag affected releases after a correction and issue an explicit replacement. An exported file cannot be recalled by changing a database permission.

**Disclosure test.** Two overlapping groups of 11 and 10 both pass the floor. Their counts and means could reveal the omitted person's result. Restrict combinations across releases and test dashboard, PDF, Excel, hidden cells and chart sources. Separately test 10 eligible athletes with only 9 comparable pairs. The paired statistic must stay hidden.

### 6. Align delivery documents and operating checks

- [Pilot scope](CORE-FIT-PRD.md#pilot-scope-and-outcomes) ties readiness to a gym opening. The [build brief](CORE-FIT-BUILD-START.md) separates it. Use the first participating football academy as the rehearsal context. Keep the opening as a separate milestone.
- The [architecture diagram](CORE-FIT-ARCHITECTURE.svg) shows reporting readers inside the app. The agreed government recipient gets approved aggregates without a login. Draw the release boundary explicitly in the next diagram revision.
- The [proposed schema](BACKEND.md#proposed-postgresql-schema) sketches core assessment records. Specify persistent ownership and transitions for queued notifications, station confirmations, late reviews, report releases and deletion jobs before those features ship. Include retries and recovery after interruption.
- Exercise the agreed 3,000-row historical import while coaches save at two stations. Measure roster opening, local-save acknowledgement, sync delay, duplicate attempts and report generation. Record counts and timings without names, photos or measurements. Agree performance targets from representative devices and connections. Rehearse upgrade failure and backup restore in isolation before launch.

## Mobile product recommendation

### Coaches first

The proposed flow is today's assignment → assigned station → athlete → attempt → next athlete. Keep the athlete name, test, unit, attempt number and save state visible together. Preserve a route to the next athlete without reopening the roster. The [existing interface plan](DESIGN.md#assessment-events) already covers preparation and sync. Keep the browser route fully usable without installation. Prioritize English and Amharic, both calendars, readable outdoor contrast and one-handed entry.

Run the same event in the browser and installed PWA on the actual Android and iPhone models available to pilot staff. Include a shared phone, interruption, low storage, browser restart, a long offline period and account change. Compare with the current paper process. Record entry time, wrong-athlete entries, missing drafts, duplicate results, re-entry and staff requests for help. Require no silent loss, false confirmation or cross-account exposure. If a supported phone cannot preserve a prepared event, disable offline preparation there until resolved.

**Case for native.** Revisit a dedicated coach client when repeatable field failures persist after web fixes, managed-device requirements demand it or an approved equipment integration needs capabilities unavailable on target phones. Compare a small native prototype against the same tasks before committing to two delivery channels.

### Athletes and guardians

The [current pilot](CORE-FIT-PRD.md#people-and-permissions) uses staff-mediated summaries. The athlete benefit is knowing what improved, what to work on next and when to return. Start with a coach showing a reviewed summary privately. Use only comparable results, original units, an agreed objective and a retest date. Keep private observations and restricted recovery information out.

**Phase 2 validation.** Follow one assessment and retest cycle. Test whether athletes and authorized guardians can find a goal, understand a result and identify the next retest in the same interface. Use the findings to refine that experience and assess later demand for native apps.

Before direct access, separate login identity from the universal athlete record. Verify athlete and guardian relationships, scope access per child, handle disputed or expired authority and transition to adult control. An AMS number, QR code or shared family phone cannot establish authority. Test two siblings, a revoked guardian, a transfer and a shared-device logout. Keep private details out of notification previews. Do not grant a staff role to a participant.

## Proposed handoff

1. Product and engineering agree on scoped operations and offline eligibility, handoff and expiry rules. Use the same privacy-safe fixtures and expected outcomes.
2. Backend specifies versioned commands, error outcomes, receipt replay and late review. Frontend builds the station and recovery states against those examples. Work can proceed in parallel after contract agreement.
3. Jointly rehearse two organizations, two devices, one athlete transfer, a restriction change and one paired retest. Verify tenant isolation, audit history, release suppression and restoration.
4. Keep native clients, athlete accounts and device integrations outside the current implementation approval. Review field evidence before expanding scope.
