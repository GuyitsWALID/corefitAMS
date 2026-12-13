# Core Fit AMS build brief

Workspace and planning review · 13 December 2026

## Where to start

This repository contains the product and research documents and the architecture diagram. Start with the [README](README.md), [design guide](DESIGN.md) and [module plan](MODULES.md). The [development sequence](#development-sequence) governs delivery. The first implementation slice below describes the end-to-end demonstration, not a separate build order.

Use the [decision log](CORE-FIT-DECISION-LOG.md) for confirmed product choices, the [PRD](CORE-FIT-PRD.md) for behavior and acceptance checks, and the [architecture](CORE-FIT-ARCHITECTURE.md) for the technical design. The [product review](CORE-FIT-PRODUCT-REVIEW.md) reconciles the Word proposal with these requirements. The [AMS benchmark](research/AMS-PRODUCT-BENCHMARK.md) and [assessment protocol library](CORE-FIT-ASSESSMENT-RESEARCH.md) are reference material. Published examples in the library are candidates for the Core Fit battery.

## Delivery scope

Phase 1 delivers the full staff web platform and an installable coach progressive web app (PWA) from one responsive codebase. Coaches can also use the browser without installing anything. For P78, rehearse one event in both modes on representative pilot phones. Test interruption, restart, insufficient storage, a dropped sync response, a shared device and a user switch. Verify visible save state and no duplicate submissions.

**After Phase 1.** Phase 2 adds one read-only athlete experience. A parent or guardian uses it for a child. When ready, the athlete requests personal access to the existing profile. Access changes after authorization, never automatically on a birthday. There is no separate guardian portal. For P79, test two siblings, revoked authority, transition to independent access and sign-out on a shared device. Native apps and advanced integrations are outside the first two phases.

## Development sequence

Agree request, response, error, authorization and retry examples before each stage. Integrate on shared synthetic fixtures. Run automated checks and review both sides before moving on.

| Stage | Frontend | Backend | Joint check |
| --- | --- | --- | --- |
| 1. Foundation | Responsive React shell and design tokens | Database foundation and migrations | Clean build, empty state, isolated tenants |
| 2. Authentication | Sign-in, invitations and workspace selection | Authentication, assignment permissions and isolation | Revocation and branch denial |
| 3. Organizations | Onboarding, branches, sites, staff | Provisioning and assignments | Retry without duplicate records |
| 4. Athlete registry | Profiles, enrolment and imports | Identity, duplicate review, consent and transfers | January test verified in April after March transfer appears once. An April test stays excluded. |
| 5. Assessment library | Builder and protocol library | Versions, validation and scoring | Locked protocol and local copy |
| 6. Events | Coach PWA, stations and attendance | Attempts, sync and finalization | Run P81 and P82 offline |
| 7. Development | Trends, objectives and recovery | Metrics, comparisons and restrictions | Compatible retest and new restriction |
| 8. Reporting | Dashboards and exports | Aggregation, disclosure and release versions | Bole baseline and Yeka retest count once for Bole progress and once citywide. Preserve issued report on correction. |
| 9. Verification | Mobile usability and end-to-end tests | Isolation, performance and recovery | Full two-organization rehearsal and restore |

### Foundation contract

The web app lives in web/ and database artifacts in supabase/. Stage 1 requires no live participant data. For stage 2, authenticated get_workspace_context() returns an assignments array. Each assignment supplies assignment_id, organization_id, organization_name, role, branch_id, site_id, team_id and actions. IDs are UUID strings, branch/site/team scopes may be null and actions are strings. An empty array grants no workspace. The server authorizes each operation against a single applicable assignment.

## First implementation slice

For P80, combine Bole finalization and Yeka entry on one account. Test both branches through navigation, direct requests and sync after permission revocation. Verify no cross-branch privilege transfer.

| Step | Deliverable | Demonstration |
| --- | --- | --- |
| 1. Scaffold | One responsive React/TypeScript application and a PostgreSQL/Supabase Auth backend. Put setup instructions, safe environment placeholders and migrations under version control as the implementation is created. | A developer can start the app and apply its schema to an empty development database from documented commands. |
| 2. Onboard and scope staff | System admin creates the organization, invites its first admin and records scoped staff assignments. An organization admin manages its own branches, sites, teams and roster. | An invite grants access only after acceptance. An organization admin can manage their own records and cannot enumerate or modify another organization's roster or results. |
| 3. Run a test event | Enroll synthetic athletes, publish one sample shared protocol and select it at a roster-based test event. Save attendance and attempts, then review, finalize and correct results. | A coach can record a present athlete who defers a test. An absent athlete has no result. Repeating finalization returns the same receipt, and a correction preserves its earlier revision. |
| 4. Retest and report | Create a second event, show the athlete's compatible history and return per-test coverage and paired change to the assigned Programme Lead. | Attendance, valid completions and valid pairs have separate counts. A timing-method change does not enter the default pair. The Programme Lead sees approved aggregates across both synthetic organizations. |
| 5. Exercise application onboarding | A representative submits an organization application. A system admin approves it and uses the same provisioning and invitation flow. | A pending request grants no organization access. Approving it twice cannot provision two organizations. Both onboarding paths are part of the first build, with admin-created onboarding implemented first. |

### Consent rehearsal

Use synthetic records to test both approved methods. Reject an unauthorized recorder, ineligible self-consent and unsupported methods. Test optional media refusal, separate identification photo permission, required assent, revocation during offline entry and transfer scope.

### Historical assessment rehearsal

In a separate batch of 3,000 accepted rows, preview 400 selected rows. Reject self-approval and confirm that a pending request changes no results. After independent approval, check that 2,600 remain active, affected statistics refresh and linked reports and plans are flagged. Verify the original values, reason, requester, reviewer and timestamps remain traceable. Retry without repeating the reversal. Reimport corrected rows through validation. Repeat with a whole batch.

Use 3,000 synthetic rows with 2,850 ready, 120 missing methods, 20 possible duplicates and 10 invalid measurements. Confirm that a designated Head Coach can approve only the 2,850 ready rows in scope. Check that all 150 exceptions remain available for individual review. Verify the audit details on each accepted row and unchanged verification status. Retry the approval without duplicating results. Deny approval after permission revocation.

Import synthetic legacy results twice. Include an unmatched athlete, duplicate rows, ambiguous dates, a unit mismatch, different sprint methods, a summary without attempts and one verified comparable result. Confirm that only reviewed entries reach history. Check per-use eligibility, source labels and retry safety. Verify no invented attendance, new athletes, extra government coverage or benchmark contributions.

### Roster import rehearsal

Exercise the 350-row fixture in P61 as both XLSX and UTF-8 CSV. Include a quoted comma, Amharic names, leading zeros in local IDs, ambiguous dates, a repeated athlete and a team from the wrong organization. Test cancellation before confirmation, permission revocation, interrupted confirmation, an identical retry and a corrected partial batch. Verify counts and absence of duplicate records.

### Onboarding rehearsal

Exercise both first-admin and staff invitations with a test clock. Verify one reminder at day three, no expiry extension and rejection at day seven. Resend and check that only the new link works for seven days. Revoke it and verify immediate rejection. Suppress reminders for accepted, replaced, expired and revoked links. Simulate delivery failure and check administrator visibility, retry and audit history. Confirm repeated acceptance creates only one assignment on an existing account.

Test direct invitations and approved applications. Accept an invitation, open the dashboard with incomplete optional setup, and resume on another device. Check that one default branch and site exist, Football is selectable and every other sport is labeled coming soon and cannot be enabled by a direct request.

### Authentication rehearsal

Use one invited staff identity across two organizations. Test all three sign-in choices, a mismatched Google account, mandatory authenticator verification, revoked assignments, email recovery and signing out on all devices. Verify an Organization Administrator can defer or decline setup, return via settings and enable it without repeated prompts.

### Localization rehearsal

Check English and Amharic with both calendars on mobile and desktop. Round-trip dates across Pagume and Ethiopian New Year, including offline saves on devices in different time zones. Verify translated instructions, screen reader labels, keyboard selection, report headings and Amharic font coverage in exports. Test browser support for native popovers and Ethiopic calendar formatting.

### Retention rehearsal

Use synthetic records and test-only expiry dates. Check independent category schedules, blocked organization overrides, deletion request review, offline cleanup, anonymization and restoration without reintroducing deleted records. Confirm production periods and responsible reviewers before launch.

Exercise [category-based retention](CORE-FIT-PRD.md#retention-policy) under P48, P49 and P70. Archive a departing enrolment without losing authorized history. Check separate schedules for coaching notes, recovery, photos, identity documents and security logs. Process roster and assessment uploads and verify automatic cleanup without losing audit references. Test authorized recovery before expiry, permanent deletion at expiry and an earlier mandatory deletion deadline.

For P71, use synthetic photos and optional school and government IDs. Exercise pending, rejected and approved replacements. Check that only the approved current photo appears on the profile. Verify investigation-only access to a held photo and cleanup on release. Complete a required review and confirm ID files are gone, retries are safe and verification status, date, method and audit events remain available without file contents.

### Notification rehearsal

Use synthetic staff and a test delivery service. Verify push refusal, selective email preferences, mandatory notices, read history, rescheduling, escalation and duplicate retries. Revoke a staff assignment before delivery and test both the queued digest and an old link. Inspect email subjects and push previews for sensitive details.

### Report rehearsal

For P72, check that 9 distinct contributors with repeated attempts remain suppressed and 10 qualify if all other checks pass. With 20 athletes but only 9 comparable pairs, withhold paired change. Raise a report minimum to 15 and test 14 and 15. Reject overrides below the platform floor. Try to reconstruct a hidden subgroup using totals and overlapping filters. Check API responses, dashboard tooltips, PDF, Excel and chart sources. Verify that authorized internal coaching views and benchmark rules remain independent.

Use synthetic records to preview all six templates. Compare PDF and Excel with the on-screen results. Test unauthorized sections, revoked access, a suppressed cohort and mandatory government sections. Verify the review step before release.

### Preconfigured library rehearsal

For P74 and P75, load the [draft inventory](CORE-FIT-ASSESSMENT-RESEARCH.md#draft-template-inventory) twice. Confirm no duplicates, visible drafts for reviewers only and no alerts before publication. Publish an optional template and a required standard. Check audience, wording, delivery preferences and version links. Retry delivery and verify one notice per recipient and channel. Publish a revision and confirm local edits and scheduled events keep their versions. Onboard another administrator and verify access to the current library without old alerts.

### Protocol validation rehearsal

For P73, publish a shared test and a local copy. Check that the shared version reaches participating organizations and the local copy stays scoped. Prepare an event, publish a revision and verify the original instructions and rules still apply offline and on sync. Test compatible readings, a changed timing method, an unusual valid result, a wrong distance, equipment failure and missing attempts. Verify scoring, review permissions, audit history, separate baselines and standardized report exclusions. Without reliability evidence show only observed change.

### Evaluation rehearsal

Verify personal progress without any published bands. Try a small cohort, a different timing method and an unauthorized district. Confirm suppression or exclusion, then test an approved group and two successive band versions. Keep the historical interpretation reproducible.

### Coaching rehearsal

Use synthetic injury episodes to test gap direction, missing references, restricted access and unchanged participation status after a performance improvement.

Create two IDP objectives with different targets and retest dates. Verify that the assigned coach can review one against a compatible retest without altering the other. Check that an incompatible method stays outside the comparison.

### Offline rehearsal

P81 and P82 — Disconnect a coach, introduce a restriction elsewhere, relay it through the lead and defer the test. Verify a new local concern survives reconnection. Have two coaches time one run and enter their agreed result once. Then record separate runs on disconnected devices that both propose attempt two. Reconcile to attempts two and three even if values match. Retry both and verify no fourth attempt. Repeat after finalization and verify late review.

Leave one station disconnected. Confirm that normal finalization is blocked and only a permitted override with a reason succeeds. Reconnect and retry the late upload. Verify one review item, unchanged official scores pending approval and a complete audit trail. Repeat with a solo coach to confirm automatic confirmation after sync.

Prepare the same event on two phones. Disconnect one, record attempts and verify local save feedback. On the other phone, change one shared entry. Reconnect and confirm that independent changes sync once, the conflicting edit remains visible for review and the lead sees updated server progress before online finalization. Repeat with a revoked assignment and verify that the next user cannot read cached athlete data.

### Verification fixture after implementation

Use a synthetic site and a shared sprint protocol to exercise the workflow. Three eligible athletes are on the baseline roster. Two attend, one finishes in 4.50 s and the other defers. The third is absent. At retest, the first athlete runs 4.35 s using the same method. The others produce their first valid results. Expect baseline attendance of two, one valid baseline result, three valid retest results and one compatible pair with an observed change of −0.15 s. Add a different-method result to the history and verify that the default pair stays the same. Use a separate, sufficiently large synthetic cohort to verify release of approved cross-organization aggregates.

## Environment and release checks

- [ ] At scaffold, isolate databases, authentication settings, file storage, secrets and delivery destinations for development, staging and production. Commit safe example settings only.
- [ ] For P76, verify cross-environment access fails using test accounts and harmless files. Route nonproduction messages to test recipients. Use synthetic development data and synthetic or approved anonymized staging data.
- [ ] For P77, automate clean and upgrade migrations, run tests in staging and demonstrate that a failed check blocks promotion. Rehearse application rollback and database recovery with synthetic records.
- [ ] Before admitting live data, approve hosting region and data handling, assign the release owner, verify monitoring and error alerts, schedule backups and test restoration against agreed recovery objectives. Check that deletions and access revocations survive recovery.

## Missing or unresolved

| Item | When it matters | What is needed |
| --- | --- | --- |
| Implementation checkout and local setup | At scaffold | Use the corefitAMS checkout. Add setup instructions to the README, a dependency lockfile, environment example, migration and seed conventions, and test commands alongside code. The planning documents already identify the proposed stack. |
| Role and write contracts | Before wiring access to assessment data | Convert the PRD role table into an operation-level matrix with positive and negative tests. Test the invitation lifecycle in P67, event finalization and correction permissions, and scoped access for reads, writes and reports. Capture API or database command contracts with the migrations. |
| Coach-facing screens | Before evaluating the test-day workflow | Design the admin invite, roster, event setup, station entry and review screens for a phone. Prove the draft, validation and correction states with coaches. The project has workflow descriptions and an architecture diagram. Screen layouts remain open. |
| Recovery settings | Before live use | Verify selection with zero, one, two and three or more comparable pre-injury results. Test the recovery permission matrix, including revocation, cross-branch denial and separate availability and history access. Test P68 with granted and ungranted staff, category and test restrictions, a conditional retest and a permitted test in the same session. Reject a restricted offline submission on sync. Verify review dates never clear restrictions and reports distinguish injury from absence and missing results. |
| Branch and site assignments | Before wiring permissions | Provision a default branch and site once. Exercise a team, staff member and athlete across two branches. Verify an unassigned staff member cannot open a restricted roster. |
| Athlete identity and transfers | Before registry implementation | Test concurrent registration, spelling variants, two people with the same name, required three-part names, consented photos and approved photo exceptions, no ID documents, provisional capture with consent, denied capture without consent, link and create outcomes, duplicate resolution retries, optional ID evidence, audited duplicate resolution and simultaneous enrolments. Verify P69 for approved parallel enrolment and transfer without duplicate reporting. Check pending access is denied, verified imports appear, unverified imports and private records stay hidden, and corrected source results update compatible trends. Close one enrolment and verify its inherited access ends while the athlete history and other grants remain intact. Test local resolution, cross-organization escalation, denied self-approval and approved merge reversal. Test reminders at 24 and 48 hours, escalation at 72 hours, immediate dispute escalation, early approval, rejection and retries. Confirm that escalation grants no access and stops reminders. Check a primary branch move preserves venue history and a second enrolment stays active. Test sequential transfers and a departure without transfer. Confirm inherited links and exports stop working while authorized local records remain available in the archive. |
| Published shared battery | Before live assessments | Choose approved protocols for the six physical qualities, including equipment, age eligibility, warm-up, scoring, repeatability and retest timing. Confirm the upper age limit and which cohorts will take each test. |
| Youth data and reporting approvals | Before live athlete records or stakeholder access | Confirm responsibility for data, consent and assent, access and transfer rules, hosting, retention and deletion, privacy and statistical review of the initial 10-athlete floor, and which aggregates can be released. Use synthetic records until these decisions are approved. |
| Opening and PPP handover | Before the first gym opens | Confirm opening window, staff and test-day owner, baseline and retest calendar, production setup and backup recovery. Agree the AMS measures the operator needs for PPP reporting and where the facility measures come from. |

Build the first-release workflows and empty states first, then populate staging with synthetic data and run a repeatable test-day demonstration across two organizations. Production readiness depends on AMS launch approvals. Track gym opening and PPP handover separately.
