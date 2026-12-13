# Core Fit Athlete Performance Platform

## Quick reference for the Addis Ababa pilot

Download current restrictions with the roster. Show last refresh and stale warnings. Confirm availability before testing, record new concerns offline and have the lead relay changes across stations. Defer when eligibility is uncertain. Recheck on sync.

One physical run produces one agreed result per metric. Coaches timing the same run agree before one records it. Separate runs are separate attempts in performance order, even if devices suggest the same number.

Use the original assessment date against the approved transfer cutoff. Include later verified pre-transfer results after checking active authorization. Reflect corrections and reversals. Exclude subsequent tests by the former organization from that grant.

Use actual test locations for participation and freeze the baseline district for paired progress in each cycle. Flag transfers. Count athletes once per citywide pair. Predefine a consistent selection rule across eligible submissions. Preserve eligibility inputs and released report versions. Issue corrections as new versions.

Agree contracts before each stage. Build frontend and backend in parallel and integrate and test each stage before advancing. Follow the [nine-stage sequence](CORE-FIT-BUILD-START.md#development-sequence).

Phase 1 delivers the full staff web platform and an installable coach progressive web app (PWA) from one responsive codebase. Coaches can also use the browser without installing anything. Phase 2 adds one read-only athlete experience. A parent or guardian uses it for a child. When ready, the athlete requests personal access to the existing profile. Access changes after authorization, never automatically on a birthday. There is no separate guardian portal. Native apps and advanced integrations are outside the first two phases.

Isolate development, staging and production from the first build. Give each its own database, authentication configuration, storage and credentials. Use synthetic data in development, synthetic or approved anonymized data in staging, and authorized live records in production only after hosting-region and data approvals. Automate migrations and pre-release tests. Control production releases, monitor errors, schedule backups and rehearse restoration and rollback.

Use the [module plan](MODULES.md) for pilot scope and the [backend design](BACKEND.md) for open decisions. The assessment options below are candidates for local review.

Every coach uses the same entry format and approved protocols for their assigned athletes. A trackable result can come from coach measurement at a district site or from equipment at a Core Fit gym. Each record retains its method. A gym-only metric can enrich the athlete's profile without adding a purchase requirement for every site.

| Source | Practice worth adopting |
| --- | --- |
| [Kitman Labs](research/Kitman-Labs.md) | Use configurable forms, role-based access, athlete histories and individual plans. Bring instrument imports into the same workflow when practical. |
| [Germany](research/Germany.md) | Publish exact layouts, scoring and fault rules for sprint and change-of-direction tests. Retain both attempts even when the best is reported. |
| [England](research/England.md) | Set common protocols and quality checks across sites. Use age, maturation and position context where suitable reference data exist. |
| [Spain](research/Spain.md) | Pair physical readings with coach observations, match context and individual training plans. |
| [Saudi Arabia](research/Saudi-Arabia.md) | Connect school, district and club pathways. Collect comparable coach assessments at regional sites. |
| [Qatar](research/Qatar.md) | Retest athletes over the season and connect results to a development review. Add specialist gym data to the athlete history. |
| [Belgium](research/Belgium.md) | Give late developers time and multiple opportunities to demonstrate progress. |

The [detailed protocol library](CORE-FIT-ASSESSMENT-RESEARCH.md) contains drill instructions, measurements, scoring and sources for physical tests, ball skills and game observation. These research examples are candidates for publication.

A published protocol is a locked version of a test with instructions, demonstrations, eligibility, equipment, setup, attempts, rest, units, validation, scoring, comparability and reporting rules. The Programme Lead publishes government-approved shared standards in the platform Assessment Library. Participating organizations receive them under Assessments > Protocol library. Authorized organization staff can publish local tests there. A local copy has its own identity and cannot replace a designated reporting test. Coaches see the selected version at the station. Changes require a new version.

Preconfigure the first-release assessment library from research as sourced drafts. The Programme Lead reviews and publishes templates. Government reporting requires separate designation under approved standards. Authorized organizations can adopt published templates or customize local copies. Introduce the library to Organization Administrators during onboarding and notify them of relevant publications and revisions. Link directly to the published version. Show what changed, required equipment, who it applies to and any deadline. Distinguish optional templates from required programme tests. Use the notification centre and email under existing preferences. Required programme notices remain mandatory. Never announce unpublished drafts.

Validate each result against the published protocol version selected for its event. Record actual equipment, method and conditions. Compare valid results only within compatible series. Preserve incompatible valid results with a separate baseline. Flag suspicious readings for authorized review and document any permitted exception. Keep material deviations out of standardized reports, invalid attempts out of calculations and incomplete results pending. Preserve earlier baselines. Distinguish observed change from meaningful improvement only when supported by reliability evidence.

## Organization and athlete records

Guided Excel (.xlsx) and CSV roster import is a first-release priority alongside individual registration. Download a template or map existing columns, validate rows, review possible duplicates, assign branches and teams, then confirm selected ready rows. Keep unresolved rows for correction. Complete identity checks, required consent and the photo or approved exception before full activation. Importing a row never authorizes a transfer or grants access to prior results.

Import historical assessments from Excel or CSV separately from roster registration in the first release. Match existing athletes, map tests and metrics, check dates and units, record known methods and equipment, and flag missing details. Require authorized review before acceptance. Preserve source history and label imported results. Accepted results appear in athlete history. Chart only compatible results. Require verification for personal bests and development plan references, plus compatibility for recovery baselines. Exclude imports from government reports and population benchmarks by default.

An authorized Organization Administrator or designated Head Coach can approve validated historical results in bulk within their scope. Review flagged rows individually. Record the approver, timestamp, original source and verification status for each decision. Batch approval alone leaves unverified measurements unverified.

Authorized staff can request reversal of a whole historical import or selected rows. Preview affected athlete histories, personal bests, recovery comparisons, reports and development plans. Require a reason and approval by a different authorized reviewer. Preserve originals and the audit trail, recalculate affected statistics, flag dependent records for review and allow a corrected import.

After essential organization details, administrator verification and invitation acceptance, open the dashboard with a default branch and site. A tailored checklist lets the administrator resume optional setup later. Football is the only selectable sport at launch. Show Basketball, Athletics, Volleyball, Swimming, General fitness and Other sports as disabled choices, each labeled “Coming soon”.

First-admin and staff invitations expire after seven days. Send one automatic reminder after three days if still pending. Resending invalidates the old link and starts a fresh seven-day invitation. Revocation takes effect immediately. Expired invitations require a fresh link. Show delivery failures to the inviting administrator and audit all activity. Acceptance adds the assignment to an existing account when available.

Keep one AMS identity. Show permitted personal and guardian details, then each authorized enrolment with organization, status, dates, primary and additional branches, teams, sports and assigned coaches. Show assignment history, assessments, performance, development plans and recovery according to the viewer's permissions.

Each active organization enrolment has exactly one primary branch and may have additional branches. Use the default branch automatically for a single-branch organization. Date assignment changes and preserve history. Count the athlete once under the primary branch for roster totals as of the reporting date. Record the actual branch and site for each assessment.

The receiving organization requests a transfer. Record the athlete's or guardian's applicable authorization before notifying the outgoing Organization Administrator. They can approve or dispute. The platform-wide response period defaults to 72 elapsed hours from notification of the outgoing administrator. Remind them at 24 and 48 hours while awaiting a response. Escalate disputes immediately and unanswered requests at the deadline to the System Administrator for a recorded decision. Silence never grants access. Audit each step.

When an enrolment ends, the former organization retains only records it created, subject to retention rules and restricted archive access. Inherited history access ends immediately. The former organization cannot see later results from other organizations. Preserve the universal identity and all other active enrolments.

Each independent gym or academy starts with one default branch and site. Teams can use multiple venues. Find an athlete through a restricted identity check with or without an AMS number, QR or optional ID evidence. Require separate fields for the athlete's given name, father's name and grandfather's name and date of birth. Require a profile photo by default and collect it only with permission. If declined, an Organization Administrator may approve a documented alternative identity check. School and age-appropriate government ID documents remain optional. A matching ID and photo can support an exception review. The AMS automates routine identity checks before issuing a number. Reuse a confirmed identity. Keep uncertain matches provisional without exposing another roster or automatically merging profiles. Existing administrators handle exceptions. No separate verification post is required.

A suspected duplicate gets a provisional enrolment without a second permanent AMS number. Staff may record provisional assessments only with valid consent and eligibility. Keep results pending until the case is linked to an existing identity or a new one is confirmed.

An approved enrolment or transfer automatically gives assigned receiving staff access to the athlete’s complete prior verified performance history throughout the active enrolment, subject to applicable consent and privacy requirements. Adding an enrolment keeps existing enrolments active. A transfer closes only the departing enrolment. Include finalized physical assessments, available raw measurements, calculated metrics and verified imports with source and method. Derive personal bests and trends from compatible results. Exclude private coaching notes, internal evaluations, administrative documents and identity evidence. Restricted injury or medical information requires separate authorization.

## Government partnership reporting

Organizations participating in the government partnership must administer one designated shared test per physical category to eligible athletes at agreed intervals. Coaches can add local tests. A different test in the same category cannot satisfy the reporting requirement. Show progress over time for each district and for Addis Ababa as a whole. Compare districts side by side using the same test, compatible method, eligibility rules and testing windows.

## Shared battery and gym assessments

| What coaches assess | Practical core option | Gym or specialist extension |
| --- | --- | --- |
| Acceleration and sprinting | One fixed distance on a measured straight lane, using a shared stopwatch protocol. The exact distance remains open. | Timing gates or validated video. Keep device and manual series distinct until equivalence is supported. |
| Lower-body power | Standing broad jump with a tape measure | Hands-on-hips CMJ with a measured jump-height method, and optional drop-jump reactivity |
| Change of direction | Approved modified 505 or cone slalom, with side and timing method recorded | Timing gates and a separate reactive cue test |
| Endurance | One chosen standardized field test for the eligible group, such as Yo-Yo IR1 with cones and audio | 30–15 IFT or another approved test with its own result series |
| Strength and muscular endurance | Standardized movement or bodyweight task; record correct reps or time and form | Qualified staff can assess maximal force with an isometric mid-thigh pull, or record a supervised load-and-repetition benchmark on a specific gym station. Keep exercise, resistance, equipment, range and rep rules constant. |
| Flexibility and mobility | Sit-and-reach or knee-to-wall, with the chosen protocol and result in centimetres | Joint-specific range-of-motion assessment when qualified staff and equipment are available |

Ball skills and game observations are optional extensions outside the shared fitness battery. Core Fit records attendance for test events in the pilot.

### Future monitoring research

A single fitness test cannot establish an athlete's durability. Attendance, training exposure and participation patterns can help a coach understand tolerance over time. A consistent 0–10 session rating of perceived exertion multiplied by minutes gives one device-free internal workload estimate. Record the actual rating, scale, response timing and duration alongside the product. Keep medical notes restricted. [Soccer monitoring review](https://pmc.ncbi.nlm.nih.gov/articles/PMC7967450/) · [Youth resistance-training consensus](https://doi.org/10.1136/bjsports-2013-092952)

## One coach entry format

| Always record | Test template supplies |
| --- | --- |
| Athlete, coach, date, site and session | Standard drill name, approved version, instructions, equipment and layout |
| Attempt number, status and why if incomplete or invalid | Required metrics, allowed units, validation, attempts, rest and foul rules |
| Raw values and collection method | Permitted input types and identifiers for split, side, target, speed stage or event |
| Equipment when used and material deviations | Scoring rule and comparable protocol versions or methods |
| Optional observation and next coaching action | Conditional fields, such as gate height, turn foot, passing faults or grounded landing |

Run an individual, group or team event with one coach or several. A solo coach can lead without setting up stations. For larger events, assign coaches to one or more stations. Share attendance once per athlete, validate and autosave entries, and show live completion. The assigned event lead reviews and finalizes the event. Coaches can enter each athlete's attempts, flag a fault or deferral, and review the computed result before saving the session. Core Fit can accept manual entry in every template where a valid manual method exists.

Prepare an assigned event online. Offline, coaches can view the downloaded roster and instructions and save attendance, measurements and observations as local drafts. Registration, protocol changes, transfers, organization reports and official finalization require a connection. Reconnect and check for conflicts. Each assigned station confirms completion after syncing. A solo coach confirms automatically during online final review after syncing. Outstanding stations block normal finalization. An authorized override requires a reason and an audit record. Late submissions require review before changing official results. Keep an approved paper station sheet as a fallback.

## Coaching follow-up

The first release includes Individual Development Plans (IDPs). Assigned coaches record strengths, areas for improvement and recommendations. Each athlete can have multiple objectives with a priority, assessment metric, baseline, target, responsible coach, review period, retest date and status. Review compatible retests against each objective. Detailed workouts, exercise libraries and daily schedules remain outside the first release.

## Consent and assent

The first release supports only two consent methods. Authorized staff record an approved in-person confirmation from the guardian or other authorized person, or record an eligible adult athlete's own decision. Track registration, assessment, identification photos, recovery data, cross-organization sharing and optional media use separately. Check each required purpose independently. Only an applicable, current grant satisfies a required consent check. Declining optional media use leaves unrelated permissions unchanged. Record any required athlete assent separately. Confirm permitted methods and eligibility with local legal and safeguarding reviewers before live use.

## Staff authentication

Staff choose email and password, Google or a one-time email code. One account can hold multiple assignments. Require an authenticator app as a second factor for System Administrators and Programme Leads. Organization Administrators can choose whether to enable 2FA. Offer occasional, dismissible setup guidance. Organizations can set requirements for other staff. Exclude SMS and phone sign-in. Use the verified invitation address. A different email cannot claim that invitation.

## Language and dates

Launch in English and Amharic. Let each staff member choose language and calendar independently of organization defaults. Support Ethiopian and Gregorian date entry and display. Localize assessment instructions, notifications and reports. Preserve names in multiple scripts. Add languages through translation resources. Switching the calendar changes how the same day appears.

## Retention and deletion

The System Administrator sets retention policies by data category. Organizations operate within platform limits. Preserve authorized long-term assessment history, restrict archived records and support deletion requests, anonymization where appropriate, scheduled reviews and audited deletion and restoration. Confirm exact periods through local legal and safeguarding review before production.

Preserve universal athlete identity, verified performance history and historical assessments long term where authorized. Archive enrolments on departure and restrict access to organization-owned records. Apply organization-specific limits to private notes, restricted retention to injury and recovery records, a separate photo policy, the shortest necessary retention for identity documents and a defined security period for audit logs. Automatically remove temporary import files after processing. Allow a controlled recovery period for eligible deleted records before permanent deletion. All categories remain subject to privacy requirements and approved deletion requests. See the [retention policy](CORE-FIT-PRD.md#retention-policy).

Keep the current profile photo only while authorized and needed for identification. Athletes may request an update as they grow. Require authorized identity confirmation before replacement. Delete the previous photo after approval unless an active investigation requires it. Remove held copies when that need ends. Delete optional school and government ID files after verification and any necessary review. Retain verification status, date and method, with decision history under the audit policy.

## Notifications

Launch with an in-app notification centre, email and optional browser push. Staff can configure optional alerts and daily or weekly summaries. Essential security and administrative notices remain mandatory without requiring push permission. Keep sensitive athlete details inside the authenticated AMS. Exclude SMS. Defer WhatsApp. Open a notification to review the task. Marking it read does not complete the task.

## Report templates

Choose an individual athlete, team performance, assessment event, recovery, organization or government programme template. Select a period and permitted sections. Preview on screen or export to PDF or Excel. Use consistent Core Fit branding with an optional organization logo. Government reports retain mandatory sections and disclosure controls.

Government performance reports start with a platform minimum of 10 distinct contributing athletes per statistic after filtering. Apply it to citywide, district, organization, age and gender breakdowns. The Programme Lead may raise the minimum for a report within platform limits. Show Insufficient sample below the threshold and prevent disclosure through totals or overlapping filters across dashboards, PDF and Excel. Internal coaching access and population benchmarking retain separate rules.

## Athlete evaluation

Show personal progress first. Enable peer comparisons only for authorized, sufficiently large, compatible cohorts. Show reference bands only after the Programme Lead publishes a validated, versioned standard for the relevant population. Keep raw values visible and avoid an overall talent ranking. Compare like methods and consider age and maturation context. External benchmarks require local validation.

## Performance recovery

Use existing organization roles and scoped assignments. Availability is visible to assigned staff. Restricted history and clearance recording are separate permissions. Recording clearance documents an authorized professional's decision. It never confers authority to issue clearance.

Track each injury episode separately with dated availability, restrictions, recovery objectives and authorized retests. Compare each metric with the athlete's own dated, compatible pre-injury reference. Show the gap in original units and progress across retests. Mark missing or incompatible comparisons unavailable. Only authorized staff record clearance decisions. Scores never grant clearance or lift restrictions. Clinical records, treatment plans and rehabilitation prescriptions remain outside the first release.

Restrict participation by assessment category or individual test. Block affected submissions and allow otherwise eligible tests. Require explicit authorization for conditional recovery tests. A review date prompts reassessment and never lifts a restriction. Require recorded authorized clearance to lift it. Preserve the full history and distinguish injury-related nonparticipation from absence and missing data. Organization Administrators and Head Coaches may manage restrictions when granted that permission within scope. Branch Managers see availability. Performance Coaches can report injuries and conduct permitted tests. Recording professional clearance requires a separate grant.

For each metric, show the latest valid pre-injury result, personal best and median of the three most recent valid comparable pre-injury assessments. Recommend the median when all three are available. An authorized coach confirms the reference for that episode and records a reason for choosing an alternative. Preserve the confirmed value and sources. Without comparable pre-injury results, show progress from the first authorized recovery assessment and label the pre-injury gap unavailable.

## How new tests enter the library

1. Authorized staff can start a local draft from supported fields or duplicate an accessible test. The copy has its own history and never inherits government reporting status. They supply instructions, source, equipment, eligible group and how it is scored. A simple local tracking drill can use an approved count, time, distance or rubric template.
2. The Core Fit Programme Lead publishes shared reporting standards after government approval. Staff with local publishing permission can publish academy-local tests. Coaches can enter both for assigned athletes and add observations alongside the scored result.
3. A change to distance, start, equipment method, metric or scoring creates a new version. Older results keep their original definition. An incomplete, deferred or invalid result never becomes a numerical zero.
4. The system calculates results from raw attempts using the rules supported by the published template. Coaches enter gym measurements manually for the pilot and record the actual method and equipment. Equipment data imports are a later capability.
   Best overall keeps the splits from one run. Independent best splits may come from different runs. Always calculate a segment time from the same run. The Programme Lead sets scoring for shared protocols. Authorized organization staff set scoring for local protocols. Publication locks the rules. Changes require a new version and earlier results retain their original rules.
   For example, enter left and right mobility readings separately. The system can calculate their absolute difference when both are valid. Add a movement observation alongside the readings. Only the designated numeric metric contributes to government reporting.
5. Progress charts use comparable versions by default and keep other series visible with their own labels. The lead can approve comparability with documented evidence. A coach can see who entered a result and what changed after review.

**Example.** A district coach enters 4.54 s for a manually timed 30 m sprint. A gym coach later records 4.28 s with gates. Both appear on the athlete's profile with the method label. The system requires a matching or approved comparable method before calculating a change.

**Example.** A coach proposes a 12 m shooting drill. The draft asks for shooting foot, called target, outcome and valid service. The approved version derives called-target hits from valid attempts and keeps the coach's note alongside the result.
