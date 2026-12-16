# Core Fit AMS design

Use the [decision log](CORE-FIT-DECISION-LOG.md) and [PRD acceptance checks](CORE-FIT-PRD.md#product-requirements-and-acceptance-checks) for approved behavior and the [build sequence](CORE-FIT-BUILD-START.md#development-sequence) for delivery order. This guide describes intended behavior. Check the current migrations and tested contracts before calling an API. Flag discrepancies before implementing the affected workflow.

## Visual system and interaction craft

Core Fit AMS uses an Apple-inspired fluid interface direction built on Tailwind CSS, shadcn UI conventions, Lucide icons, and Motion springs. Every screen prioritizes immediate pointer-down response, spatial clarity, optical typography, and restrained neutral surfaces over decorative chrome.

| Element | AMS direction |
| --- | --- |
| Typography | `Geist Variable` with native system UI fallback (`-apple-system`, `SF Pro Text/Display`, `system-ui`), `font-optical-sizing: auto`, tabular numerals for counts/dates, and the bundled `Amhara` (`Amhara.otf`) typeface for Amharic (`:lang(am)`), toggleable from the header next to the theme switcher. Use size-specific tracking (tight negative tracking on large headings, neutral body, slightly positive uppercase eyebrows) and inverse leading. Scale spacing in `rem` so user text-size preferences work cleanly. |
| Color & themes | Support **System**, **Light**, and **Dark** themes via an accessible header theme switcher (`next-themes`). Light mode uses a neutral `#f5f5f7` canvas, pure white `#ffffff` grouped cards, `#1d1d1f` ink/primary actions, and `#0071e3` system focus/selection tint. Dark mode uses a **true black** `#000000` canvas, `#0e0e10` / `#161618` elevated surfaces, `#f5f5f7` ink/primary actions, `#0a84ff` focus/selection tint, and hairline `rgba(255, 255, 255, 0.09)` borders—never neon green surfaces or accents. |
| Materials & depth | Use translucent blurred chrome (`backdrop-filter: blur(20px) saturate(180%)`) for the sticky header so content scrolls beneath it cleanly. Separate structural regions (sidebar, grouped cards) with crisp hairline borders and soft shadows. Respect `prefers-reduced-transparency: reduce` and `prefers-contrast: more`. |
| Motion & feedback | Give immediate pointer-down press feedback (`scale(0.975)` on `:active`). Use critically damped, interruptible springs (`bounce: 0`, `duration: 0.35s`) for shared-layout indicators (active sidebar pill, theme switcher) and page transitions. Wrap motion in `<MotionConfig reducedMotion="user">` so `prefers-reduced-motion: reduce` falls back cleanly. |
| Navigation | Collapsible sidebar on desktop, sticky translucent header and slide-out drawer on phones. Give every navigation destination its own distinct Lucide icon. Put the active workspace/scope status pill and theme switcher in the header. Show links by assigned role and verify access on the server. |
| Page layouts | Standardize all multi-section pages on global primitives in `web/src/style.css` (never page-local CSS): `.page-head` (`1.5rem` bottom rhythm), `.split-layout` (1.3fr / 1fr with sticky right preview column on desktop), `.setup-step` elevated sub-cards (`1.25rem` spacing), `.org-grid` multi-column form grids (`margin-top: 0` on nested labels), `.row-card` grouped list rows, `.callout` inline-icon banners, `.segmented` spring tab controls, and `.actions` button bars where `.primary` and `.secondary` share identical vertical alignment (`margin-top: 0`). Enforce an explicit optical type scale: `h1` `1.875–2.25rem` (`680`), `h2` `1.25rem` (`620`), `h3` `1rem` (`600`), body `0.875rem` muted, labels `0.8125rem`. |
| Controls | Use Tailwind, shadcn (`components/ui`) and Lucide conventions. Provide labeled inputs, clear focus rings, segmented filters, status pills, and explicit feedback for saving, empty states and failures. |

## Mobile delivery

Phase 1 delivers the full staff web platform and an installable coach progressive web app (PWA) from one responsive codebase. Coaches can also use the browser without installing anything. Keep the path from assigned event to station, athlete, attempt and next athlete short. Keep athlete, test, units and save status visible. Offer installation without blocking browser access.

Phase 2 adds one read-only athlete experience. A parent or guardian uses it for a child. When ready, the athlete requests personal access to the existing profile. Access changes after authorization, never automatically on a birthday. There is no separate guardian portal. Show the athlete’s name, approved results, comparable trends, shared goals and next retest. Indicate when a guardian is viewing on behalf of the athlete. Keep private notes and restricted recovery details out.

## Workspace layout

One application provides a platform workspace and organization workspaces. Staff switch between authorized workspaces without signing out. The active workspace, permissions and assignment scope determine the dashboard, navigation and available actions. Show the current workspace and relevant branch or team in the header. A single assignment can open directly. Show the switcher when multiple workspaces are available.

Combine a person's assignments within one organization in a single workspace. Let them choose and rearrange permitted dashboard widgets and set a preferred landing page per organization. Keep other organizations and the platform separate. List the organization once in the switcher. Show each permitted navigation item once. Label widgets with the branch or team they cover. Offer **Customize dashboard** and **Reset to role defaults**.

### Dashboard widget library

Start each workspace with a ready-to-use dashboard based on current roles. Users can show, hide, reorder and resize approved widgets, choose preferred branches, teams, reporting period and landing page, and reset to current role defaults. Personalization never grants access.

| Widget | Primary content |
| --- | --- |
| Athlete overview | Active and newly enrolled athletes |
| Performance trends | Comparable results by metric and period |
| Assessment calendar | Upcoming assigned events |
| Pending tasks | Approvals, transfers and incomplete submissions |
| Development plans | Active objectives and overdue reviews |
| Recovery overview | Availability and separately authorized recovery details |
| Team comparison | Authorized squads with compatible measurements |
| Assessment coverage | Completed and required tests with denominators |
| Recent activity | Changes visible within the current assignment |
| Quick actions | Permitted shortcuts to registration, assessments and reports |

Support keyboard and touch controls for moving and resizing widgets. Preserve the saved order on phones and fit widgets to the available width. Show clear empty states before data arrives. If a preferred team or branch is no longer available, clear its results and ask for another selection.

| Workspace | Role | Example home task |
| --- | --- | --- |
| Platform | System Administrator | Review applications, invite administrators and resolve escalated transfers. |
| Platform | Programme Lead | Publish approved tests, monitor coverage and review district reports. No individual athlete browsing. |
| Organization | Organization Administrator | Manage branches, sites, staff invitations, permissions and transfers. |
| Organization | Branch Manager | Coordinate assigned sites and review incomplete events in the current branch. |
| Organization | Head Coach | Review assigned teams, development objectives and authorized correction requests. |
| Organization | Performance Coach | Resume an assigned station, enter attempts and confirm synchronization. |

Platform navigation covers Dashboard, Organizations, Applications, Programme Management, Assessment Library, Government Reports, Transfer Requests, Identity Resolution, Audit Logs and Platform Settings. Organization navigation covers Dashboard, Athletes, Teams and Groups, Assessments, Development Plans, Recovery, Reports, Branches and Sites, Staff and Settings. Show each destination and action only where permitted.

- **Home** shows the next task for the signed-in role. For example, an organization admin can finish setup and a coach can open an assessment in progress.
- **Organizations** lets system admins create organizations, send first-admin invites and review applications. Organization admins manage their own branches, sites, teams and staff assignments.
- **Athletes** opens an assigned roster and profile. Keep one AMS identity. Show permitted personal and guardian details, then each authorized enrolment with organization, status, dates, primary and additional branches, teams, sports and assigned coaches. Show assignment history, assessments, performance, development plans and recovery according to the viewer's permissions.
- **Assessments** contains the protocol library and test events. Take attendance once per event. On a phone, enter one test station at a time with protocol instructions and units next to the fields. Show missing entries and validation errors. Only the assigned lead with finalization permission can finalize.

A published protocol is a locked version of a test with instructions, demonstrations, eligibility, equipment, setup, attempts, rest, units, validation, scoring, comparability and reporting rules. The Programme Lead publishes government-approved shared standards in the platform Assessment Library. Participating organizations receive them under Assessments > Protocol library. Authorized organization staff can publish local tests there. A local copy has its own identity and cannot replace a designated reporting test. Coaches see the selected version at the station. Changes require a new version.

Add **Explore assessment library** to the Organization Administrator onboarding checklist. Show available tests by category, equipment and eligibility. Label each as **Optional template** or **Required for your programme** where applicable. Offer **View protocol**, **Use in event** and **Customize local copy** according to permissions. Explain that a local copy cannot satisfy a required test.

Link directly to the published version. Show what changed, required equipment, who it applies to and any deadline. Distinguish optional templates from required programme tests. Use the notification centre and email under existing preferences. Required programme notices remain mandatory. Never announce unpublished drafts. Example optional notice — “Standing broad jump is available in your assessment library. Review the setup and equipment before adding it to an event.”

At the station show the version, required method and scoring rule next to the actual readings. Explain valid, valid but incompatible, requires review, protocol deviation, invalid and incomplete outcomes. Show the affected comparison or reporting rule and next action. Offer authorized exception review only where permitted. Preserve the original reading and decision history.
- **Reports** shows eligible athletes, event attendance, valid completions and comparable baseline–retest pairs. Offer district trends, citywide trends and a side-by-side district comparison. Show units, method, windows and coverage with each result. Label withheld cells. Show the government-approved reporting standard for the selected cycle. Give the Core Fit Programme Lead a list of incomplete or incompatible submissions by organization. Mark required tests separately from optional tests on the coach roster.

## Historical assessment import

Offer **Import past results** separately from **Import roster**. Preview the athlete match, original test, mapped protocol and metric, date, value, unit, method and equipment. Show missing evidence and suspected duplicates by row. Let authorized reviewers accept, return or reject entries. Explain which uses are available separately from acceptance. Label imported points and show source details to authorized staff. Keep incompatible results in history outside the comparable trend.

Show counts for ready rows and each issue alongside the total number of distinct rows. Let an authorized Organization Administrator or designated Head Coach choose **Approve ready rows** with the exact count in scope. Keep flagged rows out of the selection and open each with its source value and reason. After approval, show accepted and pending counts. Display evidence verification separately from acceptance.

From import history, offer **Reverse entire import** and **Reverse selected rows** to authorized staff. Preview affected and unaffected counts, athlete histories, personal bests, recovery comparisons, reports and development plans. Collect a reason and send the request to a different authorized reviewer. Keep results active while pending. After approval show reversed rows, items needing review and **Import corrected results**.

## Guided athlete import

Offer **Add athlete** and **Import roster** from Athletes and the onboarding checklist. Provide Excel and CSV templates, or let staff map an existing file. Show sample values, date interpretation and any unmapped required columns before validation.

Show counts for **Ready**, **Possible match**, **Incomplete** and **Invalid**. Each row belongs to one group. Filter by group, identify the source row and field, explain corrections and allow bulk branch and team defaults with individual overrides. Hide unassigned candidates. Show a final selected count before confirmation and let staff cancel without changing the roster.

Separate imported profiles awaiting activation from active enrolments. Link outstanding photo, consent and identity steps to the profile. Let staff resume unresolved rows without repeating successful imports.

## Guided setup and enrolment

Collect the organization name, type, location, contacts and primary administrator. Invite the administrator after direct creation or application approval. After essential organization details, administrator verification and invitation acceptance, open the dashboard with a default branch and site. A tailored checklist lets the administrator resume optional setup later.

**Manage invitations.** System Administrators manage first-admin invitations. Organization Administrators manage their own staff invitations. Show recipient, role, scope, expiry, reminder and delivery status. Offer Pending, Accepted, Expired, Revoked and Failed delivery filters with activity history. Explain the automatic day-three reminder and seven-day expiry. Offer immediate revocation for pending invitations. Resend replaces the link and restarts the seven days. Offer a fresh invitation after expiry. Show existing users which assignment they will add.

**Sports and activities.** Football is the only selectable sport at launch. Show Basketball, Athletics, Volleyball, Swimming, General fitness and Other sports as disabled choices, each labeled “Coming soon”. Localize the status and expose it to screen readers. Keep unavailable options visible without blocking setup.

**Dashboard checklist.** Show completed steps and link remaining tasks to their setup screens. Offer logo upload, sports and activities, branch and site details, teams or individual athletes, staff invitations, recommended protocols, dashboard preferences, language and calendar, first athlete and first assessment. Show applicable programme requirements separately from optional setup. Skip irrelevant steps for single-site and individual workflows.

Require separate fields for the athlete's given name, father's name and grandfather's name and date of birth. Require a profile photo by default and collect it only with permission. If declined, an Organization Administrator may approve a documented alternative identity check. School and age-appropriate government ID documents remain optional. Let staff enter an AMS number, scan an optional QR or continue without either. Show the optional upload only after document handling is approved. Check for an existing identity before offering to create one. A confirmed match lets staff add an enrolment or follow the transfer process. Coaches can submit evidence. The AMS automates routine identity checks before issuing a number. Reuse a confirmed identity. Keep uncertain matches provisional without exposing another roster or automatically merging profiles. Existing administrators handle exceptions. No separate verification post is required. Show only the case outcome to staff outside the review. Show Unverified, Pending review, Verified or Disputed separately from consent. Offer **Continue provisionally** for a possible duplicate without revealing any candidate. Label provisional attempts as pending, explain why official results are unavailable and block entry if consent or eligibility is missing. Distinguish adding another enrolment from transferring. For an approved enrolment or transfer show complete prior verified results with source labels, keeping incompatible methods separate and private notes hidden.

**Photo updates.** Let staff record an athlete’s replacement request. Show the proposed photo only to authorized reviewers and retain the current photo until identity confirmation. Explain when a previous photo may be held for investigation. After ID review, show authorized staff the verification status, date and method without a document preview or download.

In the organization dashboard, **Move between branches** updates assignments without a sharing request. Both **Add enrolment** and **Transfer athlete** show prior verified performance history as automatically included on approval, subject to consent. Explain that adding an enrolment leaves other enrolments active. Preview source-labelled results, verified imports and compatible trends only after access is granted. For transfers, identify the departing enrolment. Give the outgoing administrator checkboxes only for supplementary items such as development priorities and feedback marked for sharing. Leave those unchecked by default. Never offer private coaching notes or identity evidence.

Move a closed enrolment to **Archived athletes** for authorized staff. Show the former organization’s own records, enrolment dates and historical branch assignments. Remove inherited results from charts, comparisons and exports. A branch move keeps the enrolment active.

Each active organization enrolment has exactly one primary branch and may have additional branches. Use the default branch automatically for a single-branch organization. Date assignment changes and preserve history. Count the athlete once under the primary branch for roster totals as of the reporting date. Record the actual branch and site for each assessment. Offer separate actions for adding an enrolment and transferring. Show the receiving organization, authorization status, outgoing response deadline, reminders, escalation and final outcome. Label escalation as awaiting System Administrator review. An outstanding request grants no preview of private results.

### History after transfer

Show the original assessment date, source and verification state. A January assessment verified in April after a March transfer appears under January when the receiving grant remains authorized. Refresh affected trends after corrections or reversals. Keep unrelated April tests at the former organization outside that grant (P83).

## Assessment events

Download current restrictions with the roster. Show last refresh and stale warnings. Confirm availability before testing, record new concerns offline and have the lead relay changes across stations. Defer when eligibility is uncertain. Recheck on sync.

One physical run produces one agreed result per metric. Coaches timing the same run agree before one records it. Separate runs are separate attempts in performance order, even if devices suggest the same number. Offer **Same run** and **Separate runs** only for ambiguous saves. Show source, time and value. Let coaches confirm the agreed result or chronological order before submission.

Choose an athlete, group or team. Let a solo coach proceed directly to entry. For a multi-coach event, select a lead and assign stations. Coaches can switch among their assigned stations. Show shared attendance, live completion by station and clear saving, saved and conflict states. Preserve unsaved input when a conflict occurs. The lead reviews the latest confirmed entries and outstanding exceptions before finalizing.

Offer **Prepare for offline use** while connected and confirm when the assigned roster and instructions are available. Show **Saved on this device**, **Syncing**, **Synced**, **Conflict** or **Rejected** per change. Show a pending count and the last server refresh. Never imply that local drafts are visible to the lead. Explain disabled online actions and warn before signing out with pending changes.

Show **Confirm station** after sync and conflict resolution. Distinguish synced from confirmed. The lead sees outstanding stations before finalizing. For a solo event, confirm automatically during online review once synced. Show the override only to authorized staff, list affected stations and require a reason. Label late entries **Pending review** until a decision is recorded.

## Assessment builder

Choose how valid attempts contribute to each score. For best overall, select the deciding metric and show the winning attempt. For independent best values, show the source attempt beside each value. Offer minimum, maximum, mean, sum, success count and separate side scores where compatible. Preview the score before publication. Published rules are read-only. Offer a new version for changes.

Let staff add multiple measurements, choose approved calculations and include qualitative observations. Group inputs by attempt and label sides or splits. Show calculated values as read-only with their units, source readings and an explanation when an input is missing. Give each numeric metric its own trend. Mark the designated reporting metric and keep observations out of aggregate reports.

Show shared and local tests in one library. Offer **Create local test** and **Duplicate as local draft** to authorized staff. Keep the shared original unchanged. Show the source and label copies as local, outside government reporting.

Configure the name, category, instructions, eligible groups, equipment, method, measurements, units, attempt limits, rest, validation, scoring and improvement direction. Offer only compatible scoring choices. Preview the generated station form and a sample result before publication. Show comparable progress in the test's original units. Editing a published definition starts a new version.

## Consent and assent

Show a separate status per purpose with the date, method and consent wording version. Explain which action is blocked and why. Separate identification photo permission from optional media use. If declined, hide the upload control, display a neutral avatar and show the exception review status. Show coaches only the status needed for their task. Limit consent and withdrawal history to authorized staff.

Use one short staff form with two choices, **In-person confirmation** and **Adult self-consent**. Offer self-consent only for eligible adults. Identify who gave the decision, capture the purposes and record the staff member and time automatically. Show how to record withdrawal. Neither option requires an athlete or guardian account.

## Staff authentication

### Stage 2 interface states

Follow the [server authorization boundary](BACKEND.md#stage-2-integration-boundary). Distinguish missing configuration, signed out, verification required, session expired, no organization assignment and an empty assigned workspace. Clear stale data before switching. A missing assignment never implies platform access. Show platform navigation only after a separate authorized response.

Present pending, accepted, revoked, expired and superseded invitations without revealing another account. Show a generic unavailable message to unauthorized recipients. After an interrupted acceptance, refresh assignments before retrying. Keep invitation creation, status management, reminders and first-time authenticator setup marked pending until their server integrations are verified. See [current web limitations](web/README.md).

For Organization Administrators without 2FA, occasionally show a nonblocking account security reminder. Offer **Set up now**, **Remind me later** and **Do not remind me again**. Explain how to open an authenticator app, scan the setup QR code and enter the generated code to confirm. Keep setup available in account settings after dismissal. Stop reminders after activation.

Staff choose email and password, Google or a one-time email code. One account can hold multiple assignments. Require an authenticator app as a second factor for System Administrators and Programme Leads. Organization Administrators can choose whether to enable 2FA. Offer occasional, dismissible setup guidance. Organizations can set requirements for other staff. Exclude SMS and phone sign-in. Use the verified invitation address. A different email cannot claim that invitation. Show each sign-in option as an alternative. Label email and authenticator codes distinctly. Guide first-time users through authenticator setup when required. Offer a workspace switcher, profile photo, preferences, password setup and recovery, sign-in history, active devices and sign-out everywhere.

## Language and calendar preferences

Launch in English and Amharic. Let each staff member choose language and calendar independently of organization defaults. Support Ethiopian and Gregorian date entry and display. Localize assessment instructions, notifications and reports. Preserve names in multiple scripts. Add languages through translation resources.

Use one date field with Gregorian and Ethiopian modes. Build Ethiopian entry on [Ethiopian Date Picker](https://github.com/GuyitsWALID/ethiopian-date-picker) (ethiopian-date-picker-react). Its controlled value and inclusive limits use Gregorian YYYY-MM-DD. Extend its Amharic month, weekday, navigation and accessible labels for English, including the year selector. Keep the selected day when switching modes. Label the calendar explicitly on forms, reports and notifications. Match AMS styling through the picker CSS variables.

Preserve keyboard and touch navigation. Test native popover and Ethiopic Intl support and provide a clearly labeled Gregorian alternative on unsupported browsers. Check Ethiopian years 1900 through 2099, the package's supported range. Never silently clamp dates outside the range. Keep the MIT copyright and license notice with any adapted source.

## Retention and deletion

Show the System Administrator category rules, scope, review dates and pending deletion requests. Show organizations only permitted settings and their own records. Distinguish archive, anonymization and permanent deletion. Preview affected records and capture the decision reason. Offer restoration only for recoverable records.

## Notification centre

Show unread counts, history, task links and due dates in the staff workspace. Let staff mark notices as read independently of completing tasks. Offer per-category delivery preferences, optional daily or weekly summaries and an explicit browser push opt-in. Explain locked essential notices. If access changes, hide restricted context and direct the user back to their workspace.

## Report templates

Choose an individual athlete, team performance, assessment event, recovery, organization or government programme template. Select a period and permitted sections. Preview on screen or export to PDF or Excel. Use consistent Core Fit branding with an optional organization logo. Government reports retain mandatory sections and disclosure controls.

Show the effective government reporting minimum to the Programme Lead. Start at 10 distinct contributors and allow stricter report settings within platform limits. Display **Insufficient sample** in place of a suppressed statistic, never zero or the underlying count. Mark additional protected totals as **Withheld**. Keep labels consistent in previews, tooltips, PDF and Excel. Disable filter combinations that would reveal protected values.

| Template | Main content |
| --- | --- |
| Individual athlete | Results, personal bests, progress and development objectives. Offer eligible peer comparisons, observations and recovery history only when permitted. |
| Team performance | Participation, comparable squad results and development priorities. |
| Assessment event | Attendance, completed tests, outstanding entries and results. Label pending entries separately. |
| Recovery | Authorized episode history, pre-injury references and progress by metric. |
| Organization | Branch comparisons, assessment coverage and trends. |
| Government programme | District and citywide change, counts, comparable pairs, coverage, methods and periods. |

Show the selected scope and dates in the preview. Lock mandatory sections. Explain withheld values. Keep private sections out of the preview and exports when access is missing. Use readable text labels alongside colors. PDF presents the report for reading. Excel presents the corresponding authorized values in labeled tables.

## Programme Lead dashboard

For P84, distinguish participation by actual site from improvement attributed to the baseline district. Flag transfers in aggregate, show the comparison cycle and count one citywide pair per athlete and test. A new cycle uses its own baseline. Display the release version and identify replacement reports without overwriting the original. Preserve suppression in every view.

1. **Assessment library.** Set the designated test per category, instructions, demonstrations, units, equipment, attempts, rest, eligibility, validation and scoring. Indicate government reporting status. Publish changes as new versions.
2. **Assessment periods.** Publish baseline and retest windows. Coaches schedule individual events.
3. **Completion.** Show eligible and completed counts, coverage and retest gaps by district. Open a district to see participating organizations and outstanding requirements.
4. **Quality checks.** Flag incompatible methods, missing tests and incomplete submissions. Direct follow-up to the responsible organization administrator without revealing individual results.
5. **Report review.** Compare districts and review citywide progress, contributing counts, valid pairs, coverage, methods and periods before authorized release. Government partners receive approved aggregates outside the AMS.

## Individual Development Plan

Open the plan from an assigned athlete's profile or finalized results. Capture strengths, areas for improvement and coaching recommendations. Show each objective with its original measurement and date, current comparable value, target, unit, assigned coach, status, review period and next retest. Let coaches open earlier reviews and record the outcome of a retest. Label incompatible measurements separately.

## Athlete evaluation

Lead with the athlete's own result, unit, date, personal best, change and objective. Show authorized recovery context separately. When eligible, add an aggregate peer comparison with its cohort, date range and contributing count. Label approved bands in text and show the reference population and version. Keep unavailable comparisons distinct from low performance. Never use a missing benchmark as a zero or a talent score.

## Recovery

Show availability on the assigned roster without exposing episode details. Label the permission-controlled action **Record authorized clearance** and capture the decision source and effective date. Show the recorder separately. Use the [recovery permission matrix](BACKEND.md#first-release-recovery-permissions).

Show authorized staff an episode timeline with onset date, availability changes, restrictions and recorded clearance. Link recovery objectives to the IDP. Keep earlier episodes accessible separately. Chart each metric against its dated reference with the first and latest retests, units and direction of change. Show unavailable comparisons with a reason. Avoid a combined recovery percentage. Never infer clearance from performance.

Show **Permitted**, **Restricted** or **Conditional** beside each test. Disable restricted entry and explain any required authorization without exposing private episode details. Keep unaffected tests available. Record **Injury-related nonparticipation** separately from absence or a missing result. Let authorized staff select categories or tests, set review dates and inspect prior decisions. Show overdue reviews without automatically enabling tests. Keep clearance recording separately permissioned.

For each metric, show the latest valid pre-injury result, personal best and median of the three most recent valid comparable pre-injury assessments. Recommend the median when all three are available. An authorized coach confirms the reference for that episode and records a reason for choosing an alternative. Preserve the confirmed value and sources. Show dates and units for the contributing results. Keep the personal best visible after confirmation. Hide the median when fewer than three results qualify. Without comparable pre-injury results, show progress from the first authorized recovery assessment and label the pre-injury gap unavailable.

## Staff permissions

Show the active branch and only the actions authorized for the selected record. Recompute available actions on branch or event change within the same organization workspace.

When inviting or editing staff, select a fixed role and scope. Show the default actions, let the Organization Administrator toggle allowed permissions and explain locked actions. Preview the affected branches and teams before saving. Offer a reset to role defaults. Changes affect only the selected assignment.

## First screens

1. **Sign in and accept an invite.** Use the Core Fit form style and show the organization linked to the invitation.
2. **Organizations list and create form.** Let the system admin see which organizations have received or accepted their first-admin invite.
3. **Organization settings.** Show staff, branches, sites and teams as straightforward sections with their own empty states and actions.

Review these screens against the gym application at desktop and phone widths before extending the layout to athlete and assessment pages. The visual direction is based on the gym application's source. Pixel-level review is still pending.
