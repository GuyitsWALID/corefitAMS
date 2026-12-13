# Core Fit AMS backend design

Use the [decision log](CORE-FIT-DECISION-LOG.md) and [PRD acceptance checks](CORE-FIT-PRD.md#product-requirements-and-acceptance-checks) for approved behavior and the [build sequence](CORE-FIT-BUILD-START.md#development-sequence) for delivery order. This guide describes intended behavior. Check the current migrations and tested contracts before calling an API. Flag discrepancies before implementing the affected workflow.

The foundation exposes get_workspace_context() for active organization assignments. The private can_act predicate checks the action and target against one assignment. Use persisted targets for write authorization. The proposed schema below includes later stages. Private procedures require a checked entry point before frontend use.

## Architecture

Phase 1 delivers the full staff web platform and an installable coach progressive web app (PWA) from one responsive codebase. Coaches can also use the browser without installing anything. Keep staff authentication, permissions and sync receipts consistent in both modes. Phase 1 preserves the distinction between authentication accounts and universal athlete IDs without enabling participant logins.

**Phase 2 access.** Phase 2 adds one read-only athlete experience. A parent or guardian uses it for a child. When ready, the athlete requests personal access to the existing profile. Access changes after authorization, never automatically on a birthday. There is no separate guardian portal. Verify each person with their own credentials. Bind authority to a specific athlete, with basis, effective dates and revocation history. Recheck on each read. When granting a request, confirm the requester matches the athlete, end any expired guardian authority and retain the existing athlete record. Block access while authority is disputed. Expose only approved summary fields.

One React/TypeScript app serves every organization participating in the AMS. Core Fit Gym Management is a separate application under Core Fit and provides the visual reference. The AMS has its own assignments. A person's gym management title does not grant access to the AMS. Supabase Auth verifies staff identity. PostgreSQL stores organization assignments, athlete enrolments, protocols, events and results. It checks access on each request. The organization, branch, site and team selected in the interface tell the app what to display. The database checks whether the signed-in person is allowed to act there.

Reads use scoped database access. Operations that change several records together use a database command with one transaction. A server-side endpoint handles invitation delivery. The public application form uses a narrowly scoped submission endpoint. Programme Leads use an aggregate report command with fixed filters and programme or geographic scope.

```mermaid
flowchart LR
  Staff[Staff web app] --> Auth[Supabase Auth]
  Staff --> Read[Scoped reads]
  Staff --> Write[Checked database commands]
  Applicant[Organization applicant] --> Apply[Application submission]
  Apply --> DB[(PostgreSQL)]
  Read --> DB
  Write --> DB
  Write --> Invite[Server-side invitation delivery]
  Staff --> Report[Approved aggregate reports]
  Report --> DB
```

## Roles and day-to-day workflows

One application provides a platform workspace and organization workspaces. Staff switch between authorized workspaces without signing out. The active workspace, permissions and assignment scope determine the dashboard, navigation and available actions. Recheck permissions and any required second factor on entry and switching. Clear the previous workspace's visible records, filters and selections. Keep offline drafts bound to their original user, organization and event. Reject out-of-scope links and requests on the server.

Combine a person's assignments within one organization in a single workspace. Let them choose and rearrange permitted dashboard widgets and set a preferred landing page per organization. Keep other organizations and the platform separate. Key preferences by user and workspace, including a distinct platform workspace. Store approved widget IDs, visibility, order, supported sizes, preferred team and branch IDs, reporting period and landing page. Never store athlete results in layout preferences. Validate saved filters on every load. If a scope becomes unavailable, require a new selection instead of querying all teams. Reset restores the current role defaults for that workspace only. Recheck each widget query against current assignments. Deduplicate overlapping data by record ID. Ignore inaccessible preferences and fall back to the authorized dashboard when a landing page is no longer available.

Use one workspace per organization. Authorize each action only when one active assignment covers both the action and its target. Never combine privileges from one branch with reach in another. Enforce this on the server for direct requests and offline sync. Resolve scope from the target record. Recheck current permissions when queued edits arrive.

Each staff account may have multiple assignments. An assignment defines the job and its reach. For example, a person can be a coach at one site and an organization administrator elsewhere. Platform administration, organization operations, coaching, and reporting are distinct permissions.

| Role | What the person does | Access and handoff |
| --- | --- | --- |
| System Administrator | Manages the entire AMS, including organizations, staff access and Programme Lead assignments. Can perform all Programme Lead duties. | Full cross-organization access, including athlete records. Audit and independent approval rules still apply. |
| Organization administrator | Resolves local identity exceptions. Accepts the invitation, manages branches, sites, teams, staff and rosters within the organization. | Works within the assigned AMS organization. Branch, site and team assignments can limit coaching access. |
| Core Fit Programme Lead | Publishes the government-approved reporting test for each category, publishes windows, monitors coverage and approves documented comparability rules. | Sees approved aggregate reports in their assigned programme. Athlete detail requires a separate assignment. |
| Branch Manager (optional) | Coordinates sites, staff, rosters and events for assigned branches. | The Organization Administrator can cover these duties directly. |
| Head coach | Reviews assigned squads or correction requests according to their assignment. An assigned head coach can open athlete histories and manage coaching follow-up. | May approve finalized-result corrections within their scope if someone else requested the correction. |
| Performance coach | Selects a roster and test protocols, records event attendance and attempts, and reviews and finalizes when assigned as event lead. Opens a correction request when needed. | Reads and writes only for assigned athletes and events. Once an event is finalized, later changes use a recorded correction. |
| Athlete or guardian | Takes part in the assessment and receives feedback through authorized staff. | Staff record the required consent or assent status. Dedicated athlete or guardian accounts are outside the current launch design. |
| Organization applicant | Submits an organization application and waits for Core Fit's decision. | A request confers no staff access. An approved applicant follows the same first-admin invitation path. |

Local protocol publication and correction approval are assigned permissions. An assigned tester describes an event duty. Testing duties use the existing roles. Medical and scouting roles are future modules.

### Configurable permissions

The AMS provides six fixed role templates. Organization Administrators can enable or disable permitted actions on individual staff assignments within their organization. They cannot create roles, change platform permissions, expand access beyond the assignment or bypass independent approval. The platform maintains the defaults and the list of actions each organization role may change. Apply overrides only to the selected assignment. A single active assignment must cover both the requested action and its target. Enforce this on reads and writes, including direct requests. Recheck current grants on every request. Audit the actor, assignment, previous value, new value and time. Resetting an override restores the template default.

## Main write workflows

**Assessment builder.** Authorized staff can create a local draft from supported measurement types or copy an accessible protocol version. Give the copy its own test ID and retain the source version reference. Copy only configuration. Never copy results, permissions, publication state or reporting designations. Validate units, attempt limits, eligibility, scoring rule and improvement direction against the supported options on the server. Reject arbitrary formulas and incompatible combinations. Check local publishing permission and freeze each published version. Use the pinned definition to validate attempts and compute scores. Chart comparable results in the local test's own series. A local test cannot satisfy a designated shared test.

**Multiple outputs.** Validate each raw reading against the pinned metric definition. Compute derived metrics on the server from explicit inputs under an approved formula version. Missing or invalid prerequisites leave that calculation unavailable without discarding other valid readings. Recompute dependent values in the same successor revision after an approved correction. Keep previous inputs and outputs intact. Group histories by compatible metric, method, unit and qualifiers. Filter to the designated reporting metric before counting or pairing athletes. Qualitative observations follow coaching access rules and never enter government aggregates.

**Protocol scoring.** The Programme Lead sets scoring for shared protocols. Authorized organization staff set scoring for local protocols. Publication locks the rules. Changes require a new version and earlier results retain their original rules. Support the best overall attempt by a designated metric, independent best values, maximum, minimum, mean, sum, success count and separate left/right scores. Score valid attempts under the version pinned to the event. For best overall, select one attempt by the designated metric and take all associated readings from it. For independent scores, retain the contributing attempt IDs for each output. Calculate same-attempt metrics before aggregation. Never fill missing inputs from another attempt. Keep invalid attempts and reasons visible but exclude them from scoring. No valid attempts means no score.

**Protocol validation.** Validate each result against the published protocol version selected for its event. Record actual equipment, method and conditions. Compare valid results only within compatible series. Preserve incompatible valid results with a separate baseline. Flag suspicious readings for authorized review and document any permitted exception. Keep material deviations out of standardized reports, invalid attempts out of calculations and incomplete results pending. Preserve earlier baselines. Distinguish observed change from meaningful improvement only when supported by reliability evidence. Recheck the event’s pinned test version on sync and finalization. Store raw inputs and deviation reasons. Evaluate validity, comparison series and reporting eligibility independently. Hold suspicious results out of scoring pending review. Permit only exceptions allowed by that version, with reviewer, reason, time and outcome. A review cannot override method incompatibility or make a material deviation reportable. Apply existing correction controls after finalization.

**Preconfigured library.** Preconfigure the first-release assessment library from research as sourced drafts. The Programme Lead reviews and publishes templates. Government reporting requires separate designation under approved standards. Authorized organizations can adopt published templates or customize local copies. Introduce the library to Organization Administrators during onboarding and notify them of relevant publications and revisions. Import by stable source key and source revision using the existing test and version model. Retrying a load must preserve reviewer edits. Stage changed research as a new draft. Keep drafts outside organization search, event selection and announcements. Record the source version on local duplication and clear reporting designation. Never overwrite a local copy or scheduled event on publication.

**Organization onboarding.** Collect organization name, type, location, contacts and primary administrator. Defer optional setup until after acceptance. Create the organization, default branch and default site once and record a pending invite with its intended recipient, role, scope, expiry and audit history. Send the email through a trusted server path. If delivery fails, leave a retryable pending invite and show its delivery status. When the recipient signs in and accepts, verify their identity and the active invitation, then create the assignment and consume the invite in one transaction. Existing staff can accept an additional assignment without replacing their account. Application approval provisions through the same operation, with one linked organization per approved application.

**Invitation lifecycle.** First-admin and staff invitations expire after seven days. Send one automatic reminder after three days if still pending. Resending invalidates the old link and starts a fresh seven-day invitation. Revocation takes effect immediately. Expired invitations require a fresh link. Show delivery failures to the inviting administrator and audit all activity. Acceptance adds the assignment to an existing account when available. Schedule from issuance. Recheck pending status before reminder delivery and deduplicate retries by invitation ID. A reminder retains the initial expiry. Check expiry at acceptance even if the scheduled expiry job has not run. Serialize acceptance, replacement and revocation so a stale link cannot grant access. Track delivery failures separately from validity and log actions, actors, timestamps and outcomes without storing link secrets in the audit trail.

**Progressive setup.** After essential organization details, administrator verification and invitation acceptance, open the dashboard with a default branch and site. A tailored checklist lets the administrator resume optional setup later. Derive checklist completion from saved organization records. Apply the same sport catalogue to applications, direct creation and later settings changes. Return availability with each option and reject attempts to enable any sport except Football at launch. Organization type remains independent of sport.

### Historical assessment imports

#### Reversals

Authorized staff can request reversal of a whole historical import or selected rows. Preview affected athlete histories, personal bests, recovery comparisons, reports and development plans. Require a reason and approval by a different authorized reviewer. Preserve originals and the audit trail, recalculate affected statistics, flag dependent records for review and allow a corrected import. Bind the request to the exact accepted row revisions in the preview. Recheck scope and reject self-approval or stale selections before applying changes. Record requester, reviewer, reason, timestamps and row references. Mark selected rows reversed atomically and make retries idempotent. Exclude reversed revisions from current calculations. Preserve issued report versions and link corrected imports to the reversal.

#### Validation and acceptance

Check athlete matches, duplicate results, dates, units, valid ranges, protocol compatibility, missing methods and suspicious values before approval. An authorized Organization Administrator or designated Head Coach can approve validated historical results in bulk within their scope. Review flagged rows individually. Record the approver, timestamp, original source and verification status for each decision. Batch approval alone leaves unverified measurements unverified. At approval, recheck permissions, row scope and validation on the server. Accept only unchanged, ready rows from the reviewed selection. Return changed rows for review. Link each accepted row to its batch decision and make retries idempotent.

Import historical assessments from Excel or CSV separately from roster registration in the first release. Match existing athletes, map tests and metrics, check dates and units, record known methods and equipment, and flag missing details. Require authorized review before acceptance. Preserve source history and label imported results.

Stage the file by organization. Capture calendar, original test label, value, unit, assessment date, source row and optional method and equipment. Map only to athletes within the authorized roster. Leave ambiguous matches, invalid data and possible duplicates for resolution. Never infer a method or equivalence from the test name alone. Preserve unknowns explicitly. Recheck permissions at approval and record who reviewed each decision and when. Keep a separate verification status for the evidence supporting the result.

Accepted results appear in athlete history. Chart only compatible results. Require verification for personal bests and development plan references, plus compatibility for recovery baselines. Exclude imports from government reports and population benchmarks by default. Preserve origin through corrections and transfers. Filter on the server before aggregation or export. An accepted summary score does not create event attendance, raw attempts or completion of a required test. Equipment integrations remain separate.

### Guided roster import

Guided Excel (.xlsx) and CSV roster import is a first-release priority alongside individual registration. Download a template or map existing columns, validate rows, review possible duplicates, assign branches and teams, then confirm selected ready rows. Keep unresolved rows for correction.

Accept XLSX and UTF-8 CSV online. Treat cells as data and reject formulas in mapped fields. Preserve names and identifier strings. Require an explicit calendar and format for text dates, preview normalized birth dates and flag ambiguity. Validate three-part names, football-only scope, one primary branch and permitted additional branches, teams and groups. Check duplicates within the file and against the registry using restricted matching. Do not reveal another organization's records.

Separate file validation from athlete activation. Complete identity checks, required consent and the photo or approved exception before full activation. Importing a row never authorizes a transfer or grants access to prior results. A ready row may still need profile completion. An incomplete or invalid row stays in staging. A possible match follows the identity review process without a new permanent ID.

At confirmation recheck current scope and identity, then apply the individual registration rules. Persist each row outcome and registry links atomically. Return prior receipts on retry and revalidate corrected rows. Audit actor, batch, time and counts without logging raw personal data. Restrict staging and apply the approved retention policy.

**Athlete identity and enrolment.** Require separate fields for the athlete's given name, father's name and grandfather's name and date of birth. Require a profile photo by default and collect it only with permission. If declined, an Organization Administrator may approve a documented alternative identity check. School and age-appropriate government ID documents remain optional. Resolve the athlete privately using the AMS number, an optional QR or a restricted match review. Neither a name match nor possession of a code proves identity. Do not expose an athlete directory. Keep optional ID uploads disabled until access, review and deletion rules are approved. Audit duplicate resolution. Preserve record ownership, enrolments and corrections. An identity merge must never grant new access by itself.

**Provisional enrolment (Scenario C).** A suspected duplicate gets a provisional enrolment without a second permanent AMS number. Staff may record provisional assessments only with valid consent and eligibility. Keep results pending until the case is linked to an existing identity or a new one is confirmed. Identity status is unverified, pending review, verified or disputed. A possible match is a review signal. It never triggers an automatic merge. Staff can browse only their assigned athletes within the organization. Return a review status without identifying candidates or disclosing their organization. Exclude pending attempts from finalized results, reports and transfer history. An identity decision does not grant consent or approve a transfer.

**Identity review.** A photo exception never bypasses duplicate checks. Compare the three names and birth date against an existing verified roster, an established guardian contact or optional ID evidence. Record the basis, reason, approving administrator and timestamp. Reuse a confirmed identity. Keep uncertain cases provisional without issuing another permanent number. A photo alone never establishes a match. ID uploads remain optional. A matching ID and photo can support an exception review. Coaches may submit a provisional case and evidence. The AMS automates routine identity checks before issuing a number. Reuse a confirmed identity. Keep uncertain matches provisional without exposing another roster or automatically merging profiles. Existing administrators handle exceptions. No separate verification post is required. For exceptions, organization administrators review local evidence and the System Administrator handles cross-organization disputes. Without an ID, use the three names, birth date, a permitted photo if available and independent confirmation from the athlete or guardian. Keep disputed cases on hold. Record the decision, evidence type, reason, automated rule or human reviewer and time. Resolve in one transaction, rechecking concurrent registrations and existing roster entries. Link the correct identity or issue one new AMS number. Preserve attempts and return the same outcome on retry. Recheck consent and eligibility before normal finalization. A second authorized reviewer must approve a permanent merge or reversal. Audit both actions and preserve original identifiers, enrolments, results and access boundaries. Record the requester, approver, reason, timestamp and original record links for each action.

**Evidence cleanup.** Keep the current photo unchanged until authorized confirmation. On approval recheck identity and permission, switch the current reference and remove ordinary access to the old file atomically. Restrict any investigation hold to the required prior photo and record its basis and release. Queue deletion on replacement or hold release. Delete ID uploads when verification and required review finish. Retry cleanup safely without deleting the current photo. Keep verification metadata independently of file references and omit file contents from logs.

**Primary branch.** Each active organization enrolment has exactly one primary branch and may have additional branches. Use the default branch automatically for a single-branch organization. Date assignment changes and preserve history. Count the athlete once under the primary branch for roster totals as of the reporting date. Record the actual branch and site for each assessment. Enforce same-organization references. Switch the primary assignment atomically without overlapping effective dates or a gap during active enrolment. Keep government district attribution separate.

**Transfer authorization.** The receiving organization requests a transfer. Record the athlete's or guardian's applicable authorization before notifying the outgoing Organization Administrator. They can approve or dispute. The platform-wide response period defaults to 72 elapsed hours from notification of the outgoing administrator. Remind them at 24 and 48 hours while awaiting a response. Escalate disputes immediately and unanswered requests at the deadline to the System Administrator for a recorded decision. Silence never grants access. Audit each step. The System Administrator can configure the response period. Store the deadline on each notified request. Do not restart the clock on retries. Check pending status before each reminder and escalate at most once. Suppress reminders at or after the deadline. Pending or rejected requests leave existing access unchanged. At approval recheck identity, active assignments and sharing authorization. Platform escalation cannot override missing consent. Complete the transfer once in a transaction, creating or reusing a receiving enrolment with a primary branch, closing the departing enrolment and recording the grant and audit event.

**Transfer.** Moving between branches updates assignments without a sharing request. An approved enrolment or transfer automatically gives assigned receiving staff access to the athlete’s complete prior verified performance history throughout the active enrolment, subject to applicable consent and privacy requirements. Adding an enrolment keeps existing enrolments active. A transfer closes only the departing enrolment. Include finalized physical assessments, available raw measurements, calculated metrics and verified imports with source and method. Derive personal bests and trends from compatible results. Exclude private coaching notes, internal evaluations, administrative documents and identity evidence. Restricted injury or medical information requires separate authorization. The server derives the complete history and rejects outgoing administrator attempts to filter results. Accept selections only for authorized supplementary items such as development priorities and explicitly shareable feedback. Exclude private coach notes, identity evidence and later unrelated tests. Issue the history grant atomically with approved enrolment or transfer, using the cutoff against the original assessment date. Recheck consent and scope on reads and exports. A retry must reuse the grant. An additional enrolment requires no departing enrolment. Keep each result under its original organization and resolve its current approved revision.

Use the original assessment date against the approved transfer cutoff. Include later verified pre-transfer results after checking active authorization. Reflect corrections and reversals. Exclude subsequent tests by the former organization from that grant. Recheck eligibility when a historical result is verified or revised. Refresh derived comparisons without duplicating source records.

**End an enrolment.** When an enrolment ends, the former organization retains only records it created, subject to retention rules and restricted archive access. Inherited history access ends immediately. The former organization cannot see later results from other organizations. Preserve the universal identity and all other active enrolments. Bind each history grant to the receiving enrolment. In the same transaction that closes it, expire its incoming grants and audit the change. Check the enrolment and grant on reads and exports. Preserve source records and independent grants held by other active enrolments. A later re-enrolment does not reactivate expired grants.

**Test day.** Open a draft event, select published test versions, and add eligible athletes to the roster. Record attendance at the event, then enter assessments and raw attempts. Run an individual, group or team event with one coach or several. A solo coach can lead without setting up stations. For larger events, assign coaches to one or more stations. Share attendance once per athlete, validate and autosave entries, and show live completion. The assigned event lead reviews and finalizes the event. Check the expected revision of each attendance record or athlete/test assessment independently. Concurrent saves at different stations must succeed. Show conflicting edits to the same record without overwriting them. Refresh completion from confirmed saves. Require the lead to review again if entries changed after review. The command locks the event, rechecks the lead's assignment and finalization permission and applicable consent, validates attempt and roster states, computes results and writes the audit event together. An idempotency key returns the original receipt when the same finalization is retried.

**Limited offline entry.** Prepare an assigned event online. Offline, coaches can view the downloaded roster and instructions and save attendance, measurements and observations as local drafts. Registration, protocol changes, transfers, organization reports and official finalization require a connection. On reconnect, sync each change with a stable request ID and expected record revision. Recheck the signed-in user's assignment, event state, consent, eligibility and protocol rules. Retry without duplication. Flag stale edits for review and reject unauthorized writes. Never overwrite finalized results. Scope cached data and queued edits to the original account, organization and event. Exclude identity documents and unrelated histories. Shared progress and review use server-confirmed saves only. An offline device may hold unseen drafts.

Download current restrictions with the roster. Show last refresh and stale warnings. Confirm availability before testing, record new concerns offline and have the lead relay changes across stations. Defer when eligibility is uncertain. Recheck on sync. Keep new concerns scoped to the assigned athlete and event.

One physical run produces one agreed result per metric. Coaches timing the same run agree before one records it. Separate runs are separate attempts in performance order, even if devices suggest the same number. Use a stable capture ID across retries and a separate display ordinal. Never infer a duplicate from an ordinal, timestamp or measured value alone. If offline records collide, ask the coaches whether these were the same run or separate runs. For one run retain one agreed official value and the audit trail. For separate runs confirm their order and assign distinct ordinals transactionally. Preserve linked splits and apply protocol limits. Changes after finalization use the existing independent correction process.

**Station confirmation and override.** Each assigned station confirms completion after syncing. A solo coach confirms automatically during online final review after syncing. Outstanding stations block normal finalization. An authorized override requires a reason and an audit record. Late submissions require review before changing official results.

 Record station, actor, timestamp and reviewed revision. Invalidate confirmation on later edits. Recheck confirmations under the event lock. An override waives only the missing confirmations. Verify override permission, record the outstanding stations, actor, time and reason with the finalization receipt, and retain all access, consent and validation checks. Missing measurements remain missing.

**Late synchronization.** Recheck access before accepting a late upload. Use the original request ID to distinguish a retry of a previously saved edit from a new late submission. Route new late entries to review once, preserving their source and timing. Keep official results unchanged pending review. Apply independent correction approval for changes to finalized results. Record acceptance or rejection and preserve earlier revisions.

**Correction and retest.** A correction request records the reason, requester and previous revision. A different, authorized head coach or correction reviewer must approve it. Approval checks that the reviewed revision is still current, then creates a successor revision and updates the current result atomically. A retest creates a new assessment. Reporting pairs by athlete, shared protocol and compatible measurement method, then reads the current finalized revisions.

**Coaching follow-up.** The first release includes Individual Development Plans (IDPs). Assigned coaches record strengths, areas for improvement and recommendations. Each athlete can have multiple objectives with a priority, assessment metric, baseline, target, responsible coach, review period, retest date and status. Review compatible retests against each objective. Detailed workouts, exercise libraries and daily schedules remain outside the first release.

**Performance recovery.** Track each injury episode separately with dated availability, restrictions, recovery objectives and authorized retests. Compare each metric with the athlete's own dated, compatible pre-injury reference. Show the gap in original units and progress across retests. Mark missing or incompatible comparisons unavailable. Only authorized staff record clearance decisions. Scores never grant clearance or lift restrictions. Clinical records, treatment plans and rehabilitation prescriptions remain outside the first release. Check active restrictions before accepting affected assessments. Keep episode details out of aggregate reporting and ordinary result-sharing grants. Preserve the verified performance results under existing transfer rules.

Restrict participation by assessment category or individual test. Block affected submissions and allow otherwise eligible tests. Require explicit authorization for conditional recovery tests. A review date prompts reassessment and never lifts a restriction. Require recorded authorized clearance to lift it. Preserve the full history and distinguish injury-related nonparticipation from absence and missing data. Organization Administrators and Head Coaches may manage restrictions when granted that permission within scope. Branch Managers see availability. Performance Coaches can report injuries and conduct permitted tests. Recording professional clearance requires a separate grant.

Keep dated revisions with episode, category or test, effective time, review date, source and recorder. Check all applicable restrictions on entry, submission, sync and finalization. Limit conditional authorization to its specified recovery test and scope. Prevent edits from silently lifting restrictions. Clearing one episode leaves other applicable restrictions in force.

**Recovery reference selection.** For each metric, show the latest valid pre-injury result, personal best and median of the three most recent valid comparable pre-injury assessments. Recommend the median when all three are available. An authorized coach confirms the reference for that episode and records a reason for choosing an alternative. Preserve the confirmed value and sources. Filter authorized finalized assessments by athlete, metric, method and required qualifiers before ordering by measurement time. Use one result per assessment. Determine the best by improvement direction. With one or two results, show available choices without a three-result median. Without comparable pre-injury results, show progress from the first authorized recovery assessment and label the pre-injury gap unavailable.

### First-release recovery permissions

Use existing organization roles and scoped assignments. Availability is visible to assigned staff. Restricted history and clearance recording are separate permissions. Recording clearance documents an authorized professional's decision. It never confers authority to issue clearance.

| Action | Organization Administrator | Branch Manager | Head Coach | Performance Coach |
| --- | --- | --- | --- | --- |
| View availability | Default | Default | Default | Default |
| Record injury occurrence | Grant | Grant | Default | Default |
| View restricted recovery history | Grant | Off | Default | Grant |
| Confirm recovery baseline | Off | Off | Default | Grant |
| Create recovery objectives | Off | Off | Default | Default |
| Record recovery assessments | Off | Off | Default | Default |
| Manage participation restrictions | Grant | Off | Grant | Off |
| Record authorized clearance | Grant | Off | Grant | Grant |
| Manage recovery permissions | Default | Off | Off | Off |

Default means enabled within the assignment. Grant requires explicit authorization. Off means unavailable by default. Managing permissions alone does not reveal episode history. Audit changes and recheck permissions on each request.

## Athlete performance evaluation

Show personal progress first. Enable peer comparisons only for authorized, sufficiently large, compatible cohorts. Show reference bands only after the Programme Lead publishes a validated, versioned standard for the relevant population. Keep raw values visible and avoid an overall talent ranking.

Use current finalized scores and approved compatibility rules. Compute absolute change in original units and percentage change only with a meaningful nonzero baseline. Label improvement direction. Restrict peer summaries to approved filters and periods. Count distinct eligible athletes, enforce minimum sample and quality rules before disclosure, and expose no identifiable peers through the comparison. Keep benchmarking disabled until the release criteria are agreed.

Version reference bands separately from protocol definitions. Record metric, method, unit, population, source, sample size, cutoffs, direction, approval and effective dates. Retain the version used for a past interpretation. An approved reporting test alone does not authorize a reference band. A Programme Lead can publish standards without browsing individual athletes.

## Consent and assent

The first release supports only two consent methods. Authorized staff record an approved in-person confirmation from the guardian or other authorized person, or record an eligible adult athlete's own decision. Track registration, assessment, identification photos, recovery data, cross-organization sharing and optional media use separately. Check each required purpose independently. Only an applicable, current grant satisfies a required consent check. Declining optional media use leaves unrelated permissions unchanged. Record any required athlete assent separately. Confirm permitted methods and eligibility with local legal and safeguarding reviewers before live use.

Keep an append-only decision history for each athlete or provisional case, organization and purpose. Record pending, granted, declined, expired or withdrawn status, effective time, applicable expiry, consent wording version, method, authorizing person and capacity, and recording staff member. Preserve the original grant on withdrawal. Bind sharing authorization to its intended recipient and scope.

Allow only authorized staff to record decisions. Validate the method and eligibility on the server. Reject unsupported methods. Recheck current consent and any required assent on protected writes, offline sync, finalization and sharing. A cached grant cannot override withdrawal. Keep consent records and guardian information out of station downloads and transfer history. An authorized transfer still requires the applicable sharing permission.

## Staff authentication

### Stage 2 integration boundary

**Implemented locally.** See [database fixtures](supabase/README.md) and [web checks](web/README.md). The authenticated public RPC get_workspace_context() returns organization assignments only. The current migration stores explicit actions on staff_assignments. An empty array denies all actions. Role defaults and assignment_permissions in the proposed model describe future provisioning. Do not add grants on the client. The proposed staff_invitations corresponds to ams_private.invitations in the migration.

**Required before connecting the UI.** Only the workspace read has an agreed public RPC today. The following is a proposed integration contract to test with synthetic fixtures. Keep ams_private unexposed. Bind every request to the authenticated caller and resolve role, scope and assurance on the server.

| Operation | Authorized caller | Outcome and failure behavior |
| --- | --- | --- |
| Load organization workspaces | Active staff member | Return separate assignments. Empty means no organization access. Never infer a platform role. Recheck each action against a single assignment. |
| Enter platform workspace | System Administrator or Programme Lead with a verified second factor | Resolve platform permission separately. Reject missing assurance and preserve the Programme Lead aggregate-only boundary. |
| Invite initial administrator | System Administrator after provisioning | Bind the intended organization and recipient. Retry the same request without creating another organization or granting access. |
| Invite staff, resend, revoke or inspect status | Organization Administrator with current scope, or System Administrator for the initial invitation | Validate permitted role and actions against the target. Reject escalation. Invalidate superseded links atomically. Show delivery failures only to authorized issuers. |
| Accept invitation | Signed-in intended recipient with matching verified email and account when already bound | Submit the secret through a checked server path. Grant exactly once. For a lost response refresh the workspace. On denial reveal no account or roster information. Require applicable assurance before protected access. |

The organization administrator can skip optional authenticator enrollment. Apply configured policy to other staff. Challenge enrolled users before protected access. Authenticator enrollment, a distinct platform context, server assurance checks, the trusted invitation interface and the delivery scheduler still require implementation and integration tests. Keep raw secrets out of logs and client-visible status responses. Validate simultaneous acceptance, acceptance versus revocation, delivery retries, stale sessions and loss of issuer authority.

Use the [technical handoff](TECHNICAL-HANDOFF.md) and [versioned examples](contracts/staff-access.json) for target endpoint names and error payloads. Verify implementation before live wiring. Existing private SQL function names are internal implementation details.

Store optional setup reminder preferences per account, including next eligible prompt time and opt-out. Suppress repeat prompts across devices until eligible. Skip prompts after verification. Keep preferences independent of enforcement. Require the second factor for protected access once enabled. A user with a mandatory platform role cannot skip its verification by switching workspaces.

Staff choose email and password, Google or a one-time email code. One account can hold multiple assignments. Require an authenticator app as a second factor for System Administrators and Programme Leads. Organization Administrators can choose whether to enable 2FA. Offer occasional, dismissible setup guidance. Organizations can set requirements for other staff. Exclude SMS and phone sign-in. Use the verified invitation address. A different email cannot claim that invitation. Use the Supabase user ID for assignments. Never merge profiles by display name. Keep account provisioning separate from sign-in. Disable automatic signup on ordinary email code requests. Recheck active assignments and enforce the required assurance level on the server for the requested scope. An email login code is a first factor. Password recovery never removes a second factor. Require aal2 for protected operations. Support TOTP enrollment and verification, profile and photo updates, password setup and recovery, sign-in history, active sessions and global sign-out. See [identity linking](https://supabase.com/docs/guides/auth/auth-identity-linking), [email codes](https://supabase.com/docs/guides/auth/auth-email-passwordless) and [MFA](https://supabase.com/docs/guides/auth/auth-mfa).

## Localization and dates

Launch in English and Amharic. Let each staff member choose language and calendar independently of organization defaults. Support Ethiopian and Gregorian date entry and display. Localize assessment instructions, notifications and reports. Preserve names in multiple scripts. Add languages through translation resources. Use one Gregorian YYYY-MM-DD value for each calendar day in APIs and PostgreSQL DATE fields. Never convert a birth date or scheduled day through a device-local timestamp. Keep actual instants such as audit events and transfer deadlines separate. Switching language or calendar preserves the date, eligibility, reporting windows, measurements and scoring. Store locale and calendar as separate organization defaults and user overrides. Key protocol translations to the same version and retain stable codes for metrics and units. Pass explicit language and calendar choices to report and notification rendering. Keep the transfer deadline in elapsed hours.

## Retention and deletion

The System Administrator sets retention policies by data category. Organizations operate within platform limits. Preserve authorized long-term assessment history, restrict archived records and support deletion requests, anonymization where appropriate, scheduled reviews and audited deletion and restoration. Confirm exact periods through local legal and safeguarding review before production.

| Category | Retention approach |
| --- | --- |
| Universal athlete identity | Preserve long term for authorized continuity across enrolments. |
| Verified performance history | Preserve long term where authorized. Retention never extends expired access grants. |
| Historical assessment results | Preserve authorized history long term, including accepted imports. Preserve verification status and eligibility limits. |
| Organization enrolments | Archive on departure. End inherited access immediately and restrict the archive to organization-owned records. |
| Identification documents | Delete optional school and government ID files after verification and any necessary review. Keep verification status, date and method separately. Retain decision history under the audit policy. |
| Profile photographs | Keep the current photo only while authorized and needed for identification. Require authorized identity confirmation before replacement. Delete the previous photo on approval unless needed for an active investigation, then delete it when that need ends. |
| Injury and recovery records | Apply restricted retention and access. Review continued need periodically. |
| Private coaching notes | Apply organization settings within platform limits. |
| Consent records | Follow approved accountability requirements, including withdrawal history. |
| Audit logs | Protect audit events for the defined security retention period. |
| Temporary import files | Automatically delete roster and assessment uploads after processing. Preserve approved records and necessary provenance separately. |
| Deleted records | Restrict access during the approved recovery period, then permanently delete. Honor earlier mandatory deletion deadlines. |
| Offline data | Remove local copies after successful synchronization or approved expiry. Never mark an unsynced draft as submitted. |
| Anonymized statistics | Permit long-term programme analysis only where authorized and sufficiently anonymized. |

Version rules by category and scope. Keep the triggering event, review date, action and policy version. Evaluate requests against ownership and other active enrolments. Record the reviewer, decision, reason and outcome without copying removed evidence into logs. Make retries safe. Before reopening restored data, reapply deletion decisions and revoked access. Restoration applies only to recoverable records. Schedule cleanup when import processing ends. Retry failed cleanup without replaying the import. Exclude recoverable records from ordinary reads and exports. Enforce the recovery deadline on every restore request and purge expired records. Apply the [PRD retention policy](CORE-FIT-PRD.md#retention-policy) and approved deletion requests across categories.

## Notifications

Launch with an in-app notification centre, email and optional browser push. Staff can configure optional alerts and daily or weekly summaries. Essential security and administrative notices remain mandatory without requiring push permission. Keep sensitive athlete details inside the authenticated AMS. Exclude SMS. Defer WhatsApp.

Record pending notifications alongside committed workflow changes. Schedule reminders separately and cancel obsolete reminders when tasks are resolved or rescheduled. Deduplicate by event or reminder occurrence, recipient and channel. Retry failed deliveries independently without repeating the business action. Recheck current scope before delivery and when opening a link. Apply the same checks to summaries, escalations and history.

Route invitations through the existing trusted sender. Send applications to system administrators, transfers and duplicate cases to authorized administrators, and standards and deadlines to participating organization administrators. Assign event reminders to coaches, unfinished events to leads, retests and development reviews to responsible coaches, recovery reviews to authorized staff, corrections to independent reviewers and report reviews to Programme Leads.

On administrator activation, include the current library in onboarding without replaying old releases. On publication, enqueue one notice per affected administrator, version and channel. Combine template and programme announcements for the same release and honor the required delivery policy. Recheck audience before sending. Link directly to the published version. Show what changed, required equipment, who it applies to and any deadline. Distinguish optional templates from required programme tests. Use the notification centre and email under existing preferences. Required programme notices remain mandatory. Never announce unpublished drafts.

Keep notification history and read state per recipient. Store channel preferences separately from browser subscriptions. External messages use generic task prompts with authenticated links. Never include athlete identifiers, results, injury details or private notes. Summary emails do not distribute report attachments.

## Report generation

Choose an individual athlete, team performance, assessment event, recovery, organization or government programme template. Select a period and permitted sections. Preview on screen or export to PDF or Excel. Use consistent Core Fit branding with an optional organization logo. Government reports retain mandatory sections and disclosure controls.

Build the dashboard, PDF and Excel from the same authorized report data. Recheck the caller's current assignment, scope, period and section permissions on every generation and download. Reject unauthorized sections. Exclude restricted data before rendering, including hidden cells and chart sources. Suppress small groups consistently. Government outputs contain aggregates only, retain mandatory sections and require Programme Lead review before authorized release. Recovery history and coaching observations require their own permissions. A template choice never expands access.

Government performance reports start with a platform minimum of 10 distinct contributing athletes per statistic after filtering. Apply it to citywide, district, organization, age and gender breakdowns. The Programme Lead may raise the minimum for a report within platform limits. Show Insufficient sample below the threshold and prevent disclosure through totals or overlapping filters across dashboards, PDF and Excel. Internal coaching access and population benchmarking retain separate rules.

Use the higher of the platform floor and the report minimum. Reject attempts to lower the floor through a report setting. Count each athlete once per statistic after eligibility, compatibility and filter checks. For paired change, count distinct athletes with valid comparable pairs. Suppress values and revealing counts before returning data. Withhold additional cells or totals and restrict filter combinations when subtraction across permitted outputs could reconstruct a suppressed value. Apply the same checks to chart data and export sources.

## Government partnership reporting

Organizations participating in the government partnership must administer one designated shared test per physical category to eligible athletes at agreed intervals. Coaches can add local tests. A different test in the same category cannot satisfy the reporting requirement.

Core Fit appoints a qualified sports science or performance specialist as Programme Lead. Core Fit and the government partner agree on the assessment framework. The government approves the shared reporting standards and receives authorized aggregate reports. Core Fit runs the AMS. The Programme Lead publishes the approved tests, eligibility rules and baseline and retest windows for the assigned programme. Participating organizations automatically receive published standards. Coaches schedule and run their own events within the windows. The lead monitors completion, follows up on exceptions with organization administrators and reviews district and citywide aggregate reports before authorized release. The role cannot manage organization staff, browse athlete profiles, edit individual results or read private notes. Programme participation can be configured independently of organization ownership. The requirement applies to enrolled participants. Publish a versioned mapping from programme, reporting cycle and category to a single designated protocol version, metric and method. Preserve past mappings. Record exceptions without inventing scores.

Show progress over time for each district and for Addis Ababa as a whole. Compare districts side by side using the same test, compatible method, eligibility rules and testing windows. Select qualifying results before pairing. A local test or different distance cannot substitute for a missing designated result. Preserve method and version checks. Show observed change in original units alongside participation and pair coverage. Calculate the city median from individual paired changes, counting each athlete once per test and window pair. Averaging district medians would distort the city result.

Use actual test locations for participation and freeze the baseline district for paired progress in each cycle. Flag transfers. Count athletes once per citywide pair. Predefine a consistent selection rule across eligible submissions. Preserve eligibility inputs and released report versions. Issue corrections as new versions. Apply approved disclosure rules to each version. Freeze the selected result revisions, district, transfer flag, cohort counts and review record. Use the next cycle’s baseline for that cycle. The exact tests, cadence and selection tie-break need programme approval.

## Proposed PostgreSQL schema

These are logical SQL tables for review. The exact column types for domain values, naming, and grants are specified in migrations after the access decisions. Identifiers are UUIDs unless a stable code is used, and recorded times use `timestamptz`.

| Table | Important columns and keys | Relationship and invariant |
| --- | --- | --- |
| `programmes`, `districts` | `id`, `name` | Programme defines the reporting domain. District identifies geographic attribution. |
| `organizations`, `programme_memberships` | Organization ID, name, type, sports and state. Membership links programme to organization and optionally a site with effective dates. | Independent operators may participate in multiple programmes or none. Type guides onboarding. |
| `branches`, `sites`, `teams`, `team_sites` | Branch belongs to organization. Site belongs to branch and records location and district where known. Team belongs to organization. | Enforce same-organization references. Teams can use sites across branches. Provision exactly one initial branch and site per new organization. |
| `staff_profiles`, `staff_assignments` | Profile ID references `auth.users(id)`. Assignment has `user_id`, `role`, `scope_type`, typed scope references and effective dates. | Check role and scope together. Use real FKs and a check constraint for the allowed target combination. The database owns assignment state. |
| `assignment_permissions` | Assignment, action and enabled flag. Unique per assignment and action. | A missing override inherits the role default. Reject changes outside the permitted action list. |
| `organization_applications`, `staff_invitations` | Application state, contact, reviewer and optional unique approved organization reference. Invitation organization, role/scope, recipient, expiry, state and acceptance identity. | Application approval creates at most one organization. Invitation acceptance creates the intended assignment once. A pending record grants no access. |
| `athletes`, `athlete_enrolments`, `enrolment_assignments` | Permanent athlete ID, unique AMS number. Enrolment has organization, local ID and dates. Dated branch links distinguish primary and additional assignments. Site and team links have their own dates. | Simultaneous enrolments use one identity. Validate assignment scope against its organization. |
| `roster_imports`, `roster_import_rows` | Organization, actor, batch, column mapping, calendar, source row, validation status, issue codes and outcome reference. | Unique source row per batch. Commit each accepted row once. A preview cannot create a permanent athlete. |
| `assessment_imports`, `assessment_import_rows`, `historical_results` | Organization, source batch and row, original and mapped fields, athlete, reviewer, decision, verification and result revisions. | One accepted outcome per source row. Check repeat uploads against prior imports and existing event results. Preserve origin and original measurement date. |
| `provisional_enrolments` | Local case ID, organization, restricted intake details, consent reference, review state and optional resolved enrolment. | No permanent athlete ID until resolution. Keep provisional attendance and attempts linked to the same roster entry. |
| `identity_reviews`, `identity_evidence` | Restricted candidate references, review outcome, reviewer, optional private document reference and deletion deadline. | Record merge and reversal approvals and preserve prior identifiers. Keep documents out of roster views, logs and history grants. |
| `athlete_transfers`, `athlete_history_grants` | Athlete, departing enrolment for transfers only, receiving organization and resulting enrolment, request state, authorization, notification time, response deadline, dispute reason, decision actor and time, grant cutoff, effective and revocation dates. | Bind each grant to an approved receiving enrolment and applicable authorization. Require an active receiving assignment. Reference historical results across sources without changing ownership. No access while approval is unresolved. |
| `athlete_identity_details`, `consent_records` | Private details link to an athlete or pending case. Store the three names separately, birth date, nullable private photo reference, exception decision and identity status. Versioned consent and assent decisions follow the consent workflow. | Store identifiers and consent evidence separately from visible performance rows. Expose the minimum necessary fields to each role. |
| `tests`, `test_versions` | Test category and ownership scope. Version has `test_id`, `version_no`, rules, units, inputs and publication state. | Unique version number per test. Published definitions are immutable. A local version is visible in its own organization. |
| `reporting_test_requirements` | Programme, cycle, category, protocol version, metric, method and eligibility definition. | One published requirement per category per programme cycle. Preserve earlier cycles. |
| `test_windows`, `cohort_memberships` | Programme, period, eligible cohort and approved definition. | Preserve the report's eligibility inputs so membership changes cannot silently change past denominators. |
| `test_events`, `event_tests` | Event organization/branch/site, date, window, state, lead assignment and review revision. Each `event_tests` row pins a published version. | One event can run several tests and each configured version appears once per event. |
| `event_stations`, `station_assignments` | Optional event stations link configured tests to active staff assignments for that event. | Validate event, organization, athlete and station scope on every save. Station entry alone grants no finalization rights. |
| `event_roster_entries` | Event, attendance and exactly one of resolved enrolment or provisional case. Unique per event and athlete or pending case. | Attendance is recorded once. A present athlete can defer an individual test. An absent athlete cannot produce a valid event result. |
| `assessments`, `attempts` | Assessment references a roster entry and configured event test. Attempts have ordinal, valid/invalid state, method, side or split and measured data. | Roster and test must belong to the same event. Each roster/test combination has one assessment, with multiple attempts. |
| `protocol_metrics`, `attempt_readings` | Versioned metric key, unit, validation, direction where applicable and approved calculation rule. Raw reading references an attempt and metric with side or split when relevant. | Enforce the pinned protocol version. Preserve each input used in a finalized revision. |
| `result_metrics`, `assessment_observations` | Each numeric output references a result revision, metric, unit, source readings and formula version where calculated. Observations reference the assessment, optional attempt, author and scope. | Keep numeric results separate from qualitative text. Preserve the precise source of each score. |
| `result_revisions`, `correction_requests` | Assessment reference, revision, grouped metric outputs and correction reason. Requests track reviewer and outcome. | Preserve previous revisions. One current finalized revision per assessment. |
| `development_plans`, `development_objectives`, `objective_reviews` | Plan links athlete and organization. Each objective records priority, metric, baseline revision, target and unit, coach assignment, review period, retest date and status. Reviews record author, date, feedback and relevant retest revision. | Validate athlete, assignment, metric and method compatibility. Preserve prior reviews. Keep full plans private to assigned staff. Apply existing transfer rules only to explicitly selected shareable priorities or feedback. |
| `recovery_episodes`, `availability_events`, `recovery_references` | Athlete, organization, episode date, dated status and restrictions, decision source, recorder and effective time. Link objectives and per-metric references to the episode. Store selection method, value, unit, source revisions, coach, confirmation time and override reason. | Restrict reads and writes separately. Verify athlete identity on all sources. Only pre-injury references require measurements before onset. Keep recovery-only starting points separate. Preserve history. No score-driven clearance. |
| `coaching_notes`, `audit_events`, `command_receipts` | Note scope and author. Audit actor, action, target and timestamp. Receipt operation, caller/scope and key with request hash. | Notes have their own authorized visibility. Audit records append. Same request/key can replay safely. A changed payload with the same key returns a conflict. |

### Key relationships

```mermaid
erDiagram
  PROGRAMMES ||--o{ PROGRAMME_MEMBERSHIPS : includes
  ORGANIZATIONS ||--o{ PROGRAMME_MEMBERSHIPS : joins
  SITES o|--o{ PROGRAMME_MEMBERSHIPS : limits
  ORGANIZATIONS ||--|{ BRANCHES : operates
  BRANCHES ||--o{ SITES : contains
  TEAMS ||--o{ TEAM_SITES : uses
  SITES ||--o{ TEAM_SITES : hosts
  ORGANIZATIONS ||--o{ TEAMS : manages
  ORGANIZATIONS ||--o{ ATHLETE_ENROLMENTS : hosts
  ATHLETES ||--o{ ATHLETE_ENROLMENTS : has
  SITES ||--o{ TEST_EVENTS : hosts
  TEST_EVENTS ||--o{ EVENT_TESTS : configures
  TEST_EVENTS ||--o{ EVENT_STATIONS : groups
  EVENT_STATIONS ||--o{ STATION_ASSIGNMENTS : assigns
  STAFF_ASSIGNMENTS ||--o{ STATION_ASSIGNMENTS : authorizes
  TESTS ||--o{ TEST_VERSIONS : versions
  TEST_VERSIONS ||--o{ EVENT_TESTS : pins
  TEST_EVENTS ||--o{ EVENT_ROSTER_ENTRIES : includes
  ATHLETE_ENROLMENTS o|--o{ EVENT_ROSTER_ENTRIES : appears
  PROVISIONAL_ENROLMENTS o|--o{ EVENT_ROSTER_ENTRIES : pending
  EVENT_ROSTER_ENTRIES ||--o{ ASSESSMENTS : attempts
  EVENT_TESTS ||--o{ ASSESSMENTS : supplies
  ASSESSMENTS ||--o{ ATTEMPTS : records
  ASSESSMENTS ||--o{ RESULT_REVISIONS : produces
  TEST_VERSIONS ||--o{ PROTOCOL_METRICS : defines
  ATTEMPTS ||--o{ ATTEMPT_READINGS : captures
  PROTOCOL_METRICS ||--o{ ATTEMPT_READINGS : identifies
  RESULT_REVISIONS ||--o{ RESULT_METRICS : contains
  PROTOCOL_METRICS ||--o{ RESULT_METRICS : identifies
  ASSESSMENTS ||--o{ ASSESSMENT_OBSERVATIONS : records
```

For example, use composite foreign keys on assessments to prevent a roster entry from event A being linked to a test from event B. This SQL excerpt illustrates the relationship and assumes the parent tables have the matching unique keys. It is not a migration.

```sql
create table assessments (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null,
  roster_entry_id uuid not null,
  event_test_id uuid not null,
  unique (roster_entry_id, event_test_id),
  foreign key (event_id, roster_entry_id)
    references event_roster_entries (event_id, id),
  foreign key (event_id, event_test_id)
    references event_tests (event_id, id)
);
```

## Row-level security and database permissions

RLS is PostgreSQL's filter for which rows a caller can read or change. The user's identity comes from Supabase Auth and the effective permissions come from active staff assignments. A role name, selected workspace or organization ID sent by the browser grants nothing by itself. A membership revocation is effective on subsequent database requests because the checks read existing assignments. [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security)

| Data or operation | Rule |
| --- | --- |
| Organization, branch, site, team and staff directory | Scope reads to the caller's active assignment. Limit organization provisioning and staff role changes to authorized commands. Staff cannot grant authority above their own scope. |
| Athlete roster and history | Derive local access through permitted enrolment or event assignment. Archive access requires separate authorization and is limited to records created by that organization. Cross-organization history access requires an active receiving enrolment, its active history grant and a current assignment to the receiving athlete. The grant applies to all prior verified performance results covered by the approved enrolment or transfer and their interpretation fields. Coach notes keep their own scope. |
| Identity and consent | Keep base tables outside the exposed schema. Return limited data through checked operations for specifically authorized duties. RLS filters rows. Private columns need separate grants or projections. |
| Protocol versions | Permit shared published versions within the programme and local versions in the owning organization. Publishing and supersession are checked writes. |
| Events, attendance, attempts and results | Read within assigned scope. Check both the existing row and proposed state during any allowed direct update. Finalization and corrections use commands that enforce scope, state, membership, consent and cross-table consistency. |
| Applications and invitations | Anonymous users can submit an application through a restricted endpoint. Pending invites and applications are only visible to authorized reviewers or through controlled acceptance. |
| Programme reports | Return only approved aggregates from a checked report command. Apply permitted filters and minimum sample rules before returning rows. Programme Lead access alone grants no athlete rows. Government partners receive approved reports without a viewer account. |
| Audit and command receipts | Server operations append records. Authorized reviewers receive scoped audit views where needed. Receipts are scoped to the relevant caller and operation. |

Enable RLS on exposed tables, pair it with explicit table grants, and test `USING` and `WITH CHECK` where direct row updates are permitted. Use caller rights for functions by default. For a privileged function, pin the search path, explicitly qualify objects, check authorization in the function, and grant execute to the intended roles only. Keep privileged Supabase credentials on the server. Use the database rather than the UI as the authority for tenancy, lifecycle and finalization. [Supabase database functions](https://supabase.com/docs/guides/database/functions) · [Supabase Auth invitation](https://supabase.com/docs/reference/javascript/auth-admin-inviteuserbyemail)

## Environment isolation and delivery

Isolate development, staging and production from the first build. Give each its own database, authentication configuration, storage and credentials. Use synthetic data in development, synthetic or approved anonymized data in staging, and authorized live records in production only after hosting-region and data approvals. Automate migrations and pre-release tests. Control production releases, monitor errors, schedule backups and rehearse restoration and rollback. Configure environment-specific authentication issuers, redirect URLs, storage endpoints and notification destinations. Keep nonproduction messages within test recipients. Validate the intended target before running migrations or seed jobs. Block test seeds in production. Keep credentials outside version control.

Test both a clean install and an upgrade in automation. Promote the same tested revision and ordered migrations through staging. Define application rollback and a compatible database recovery path for each release. Check schema compatibility before reverting an application. After restore, reapply deletion and access decisions before reopening service. Keep production backups isolated from staging and development.

## Implementation order and open questions

Agree contracts before each stage. Build frontend and backend in parallel and integrate and test each stage before advancing. Follow the [nine-stage sequence](CORE-FIT-BUILD-START.md#development-sequence). The checks below describe integration scenarios.

1. Implement organizations, branches, sites, teams, staff profiles and scoped assignments. Add the admin-led invite flow and its authorization checks. Prove that first-admin acceptance and retries are safe.
2. Add organization applications on the same approval and provisioning workflow. Implement the roster and consent-state interfaces using the approved history scope in decisions 25 and 35.
3. Add protocol versions, events, attendance, attempts, finalization and correction revisions. Add retest history and scoped aggregate reporting.
4. Build the workflows and empty states before populating staging. Then test at least two organizations and two sites, including assignment revocation, cross-scope denial, pending invitations, correction history and aggregate disclosure.

| Decision to confirm | Draft recommendation |
| --- | --- |
| Archive retention | Set retention periods by record type, including archived records. |
| Identity evidence operations | Before live uploads, confirm access controls, review deadlines and investigation hold release procedures under P71. |
| Which aggregate outputs can be released? | Approved aggregates with restricted filters. Confirm reporting granularity and review the initial minimum of 10 before live reporting. |
| Who approves and records live youth-data permissions? | Name the responsible operator, define who may record or withdraw authorization, and settle data handling before live enrolment. |

Related documents are the [module plan](MODULES.md) and [design guide](DESIGN.md).
