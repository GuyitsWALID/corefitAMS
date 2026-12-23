# Frontend delivery

See [handoff](../../../TECHNICAL-HANDOFF.md). Section 10 is deferred to Phase 2. Retain evidence from the original workspace checkpoints.

## 1. Foundation and environment checks

[Acceptance checks](../verify-01-foundation/tasks.md)

- [x] 1.1 Check the responsive sidebar, phone drawer, keyboard focus and install assets. (P07, P78)
- [x] 1.2 Provide English and Amharic text and independent calendar preferences. (P50, P51)
- [x] 1.3 Separate public environment configuration and show safe setup errors. (P76)

## 2. Staff access integration

[Acceptance checks](../verify-02-access/tasks.md)

- [x] 2.1 Exercise all three sign-ins, authenticator enrollment, skip and reminder dismissal. (P52, P53, P54)
- [x] 2.2 Clear stale navigation, selections and results on workspace change. (P55, P80)
- [x] 2.3 Connect invitation status, resend, revoke and acceptance screens. (P67)
- [x] 2.4 Build notification preferences, summaries and browser push opt-in. (P40, P41)
- [x] 2.5 Show a distinct platform workspace only after an authorized response. (P52, P53)
- [x] 2.6 Capture recipient, role and permitted scope without exposing secret material. (P23, P67, P80)
- [x] 2.7 Refresh assignments after uncertain acceptance and show generic denial to wrong accounts. (P67)
- [x] 2.8 Show authorized delivery failures and distinguish them from expired invitations. (P40, P41, P67)

## 3. Organizations and staff

[Acceptance checks](../deliver-03-organizations/tasks.md)

- [x] 3.1 Build direct creation, public application and approval screens. (P09, P10)
- [x] 3.2 Offer resumable setup with Football selectable and other sports marked Coming soon. (P11, P58, P59)
- [x] 3.3 Edit branch, site and team assignments with scoped role defaults. (P14, P23, P45)
- [x] 3.4 Build widget picker, layout reset and preferred landing screen. (P56, P57)

## 4. Athlete registry and transfer

[Acceptance checks](../deliver-04-registry/tasks.md)

- [x] 4.1 Build three-part name, birth date, photo exception and private lookup forms. (P01, P15, P17)
- [x] 4.2 Display provisional status, local review and disputed identity escalation. (P12, P16, P18, P19)
- [x] 4.3 Record in-person or adult authorization by purpose and manage photo replacement. (P42, P43, P71)
- [x] 4.4 Show approval, reminders, disputed transfer and source-labelled history. (P13, P44, P46, P47, P69, P83)
- [x] 4.5 Map Excel and CSV columns, preview duplicates and retry corrected roster rows. (P60, P61, P62)
- [x] 4.6 Build historical result mapping, exception queues and full or partial reversal preview. (P63, P64, P65, P66)

## 5. Assessment library and scoring

[Acceptance checks](../deliver-05-protocols/tasks.md)

- [x] 5.1 Build research template filters, local duplication and publication preview. (P02, P24, P74)
- [x] 5.2 Render attempts, splits, bilateral fields and qualitative observations. (P03, P25, P26)
- [x] 5.3 Show validation reasons, outliers and permitted exception actions. (P73)
- [x] 5.4 Show optional and mandatory release notices with equipment and deadlines. (P75, P20)

## 6. Assessment events and offline capture

[Acceptance checks](../deliver-06-events/tasks.md)

- [x] 6.1 Create solo and team events, attendance and station assignment screens. (P08, P27)
- [x] 6.2 Prepare offline roster, display freshness and record concerns or deferrals. (P28, P78, P81)
- [x] 6.3 Offer same-run agreement or separate-run ordering only for ambiguous saves. (P82)
- [x] 6.4 Show confirmations, conflicts, late submissions and reasoned override. (P04, P29)

## 7. Development and recovery

[Acceptance checks](../deliver-07-development/tasks.md)

- [x] 7.1 Display source-labelled trends, feedback, objectives and retest dates. (P05, P30, P35)
- [x] 7.2 Show availability and permitted, conditional or restricted tests by assignment. (P31, P32, P34, P68)
- [x] 7.3 Offer latest, best and median pre-injury references with override reason. (P33)
- [x] 7.4 Display permitted peer filters and approved performance bands. (P36, P37)

## 8. Programme reports and release

[Acceptance checks](../deliver-08-reporting/tasks.md)

- [x] 8.1 Display district coverage, transfer flags and paired changes by window. (P06, P20, P21, P22, P84)
- [x] 8.2 Build six templates with preview, permitted sections and export actions. (P38, P39)
- [x] 8.3 Show insufficient sample and withheld totals consistently on every surface. (P72)
- [x] 8.4 Show Programme Lead review, release history and correction indicators. (P84)

## 9. Release readiness

[Acceptance checks](../verify-09-verification/tasks.md)

- [x] 9.1 Show deletion request status and permitted recovery actions. (P48, P49, P70)
- [x] 9.2 Test phone entry, assistive controls, both languages and interrupted sessions. (P07, P50, P51, P78)
- [x] 9.3 Check environment indicators, release smoke tests and error presentation. (P76, P77)

## 10. Later athlete experience

[Acceptance checks](../deliver-phase2-athlete/tasks.md)

- [x] 10.1 Build one read-only summary and a personal access request flow. (P79)

## 11. Simplified Programme Lead workflow

- [x] 11.1 Audit all role routes, stored examples, unconfirmed commands, charts and missing interfaces. Record baseline tests, concrete fixes and joint review handoff in [the frontend audit](programme-lead-audit.md).
- [x] 11.2 Replace Programme Lead runtime examples and simulated success with scoped reads and confirmed writes. Preserve reference data and isolated fixtures. Test loading, empty, denied, suppressed, error, retry and scope changes.
- [x] 11.3 Deliver Dashboard with next action, Assessment Library, Assessment Cycles, Organizations and Reports & Insights plus notifications/settings. Merge aggregate Outlook and remove Lead talent requests. Test authorized programme selection, blank or explicit template drafts, basics, instructions, measurement, scoring, validation, coach preview, approval, immutable publication and history.
- [x] 11.3.1 Route the five programme destinations and two account pages, guide all seven, show next action and unavailable cycle setup.
- [x] 11.3.2 Save and reopen blank or customized template definitions. Validate unique metrics, units, strict ranges, attempts and scoring. Preview coach instructions and observations.
- [x] 11.3.3 Require government evidence, preserve published history and create distinct drafts. Guard edits and publication with the last reviewed revision and check retry evidence.
- [x] 11.4 Configure participation, cohorts, dates, required and optional approved shared versions. Verify activation, duplicate handling, local-copy rejection, cross-programme denial and reload.
- [x] 11.5 Connect admin notices to authorized cycle details and coach events. Test version pinning, eligibility, attempts, offline reconciliation, finalization and unchanged coach permissions.
- [x] 11.6 Verify aggregate monitoring, exception counts, suppression, district attribution and authorized reports from finalized data. Assert no athlete identities or individual requests and verify release persistence.
- [x] 11.7 Run clean first sign-in through a genuine aggregate report with isolated synthetic records. Verify persistence across sessions, all role walkthroughs, English and Amharic, mobile at 375px, touch targets and regression coverage. Document provider-dependent checks separately.

## 12. Sprint 1 — Full Live-DB Wiring & Zero-Seed Purge (Org, Coach & Governance)

- [x] 12.1 Batch 1A: Remove all `sessionStorage`, seed arrays, and ignored `.then(() => {})` RPC calls from `athletes.tsx`, `consent.tsx`, `transfers.tsx`, `roster-import.tsx`, and `historical-import.tsx`; wire confirmed live Supabase RPC reads/writes with clean loading/empty/error/retry states.
- [x] 12.2 Batch 1B: Remove all `sessionStorage`, seed arrays, and ignored `.then(() => {})` RPC calls from `protocol-library.tsx`, `assessment-events.tsx`, `scoring-preview.tsx`, `validation-exceptions.tsx`, and `library-notices.tsx`; wire confirmed live Supabase RPC reads/writes.
- [x] 12.3 Batch 1C: Remove all seed arrays and ignored `.then(() => {})` RPC calls from `development-plan.tsx`, `recovery-availability.tsx`, `recovery-reference.tsx`, `peer-comparison.tsx`, `programme-reports.tsx`, `report-templates.tsx`, `reporting-privacy.tsx`, and `report-release.tsx`; wire confirmed live Supabase RPC reads/writes.
- [x] 12.4 Batch 1D: Remove all seed arrays and ignored `.then(() => {})` RPC calls from `identity-resolution.tsx`, `retention-deletion.tsx`, `release-readiness.tsx`, and `athlete-portal.tsx`; verify 0 ignored RPC handlers and 0 operational runtime seeds across `web/src/*.tsx`, plus full `npm run build`, `npm test` (`320–1280px`), `python checks/workspace.py`, and strict OpenSpec.

## 13. Sprint 2 — Real File Storage, Downloadable PDF/Excel Exports & True Offline PWA

- [x] 13.1 Wire real private Supabase Storage uploads & signed-URL previews for athlete photos, consent evidence, and temporary ID verification docs in `athletes.tsx`, `athlete-profile.tsx`, and `consent.tsx` (preserving photo-decline neutral avatars, pending photo replacement, and ID purge cleanup).
- [x] 13.2 Implement real downloadable binary `.pdf` and `.xlsx` report generation across `programme-records.tsx`, `report-templates.tsx`, and `programme-reports.tsx` enforcing identical `Insufficient sample` / `Withheld` suppression labels, release versions, and permission-filtered sections.
- [x] 13.3 Implement true trackside offline PWA persistence: add Service Worker (app-shell offline caching) and IndexedDB durable queue for `offline-capture.tsx` / `physical-attempts.tsx` so unsynced attempts and deferrals survive browser reloads, signal drops, and tab closures with idempotent sync replay on reconnect. Verify `npm run build`, `npm test` (`320–1280px`), and `openspec validate --all --strict`.

## 14. Sprint 3 — Auth Recovery, Error Boundary & Production Web Polish

- [ ] 14.1 Add "Forgot password?" request flow (`resetPasswordForEmail` with non-enumerating confirmation) and `PASSWORD_RECOVERY` "Set new password" screen (`updateUser`) in `web/src/access.tsx`.
- [ ] 14.2 Add production SPA routing & security headers (`web/vercel.json`, `web/public/_headers`), user-safe React `ErrorBoundary` (zero stack traces), and Playwright coverage in `web/test.mjs` (`320–1280px`). Verify `npm run build`, `npm test`, and `openspec validate --all --strict`.

## Evidence

- 1.1–1.3 npm ci, npm run build, npm test, python checks/workspace.py passed. Chrome covered keyboard focus restoration, phone drawer, desktop collapse, icon dimensions, missing config and Pagume 6 (2023-09-11) in four language/calendar combinations. Applied DESIGN.md Mobile delivery and Language and calendar preferences, MODULES.md Workspace and access, BACKEND.md Localization and dates. Scoped review checked private storage boundaries and picker range fallback. Preferences are tab-local per account. Provider isolation, account sync, device installation, full translation and later date forms remain integration work.

- 2.1, 2.2, 2.5 npm run build and npm test passed against intercepted password, Google PKCE, OTP, enrollment and returning TOTP challenge, skip, snooze, dismissal, account switch, expiry, focus revocation, Bole/Yeka and second organization fixtures. Applied DESIGN.md Staff authentication, Workspace layout and Staff permissions, MODULES.md 1 and 13, BACKEND.md Staff authentication. Scoped review checked stale async reads, deny-by-default and missing roles. Synthetic only. Live OAuth, MFA, revocation, reminder sync, recovery and privileged direct requests remain joint checks. Scope UUIDs substitute for unavailable names.

- 2.3, 2.6–2.8 and implement-frontend-workspace 2.2 npm run build, npm test and python checks/workspace.py passed. Intercepted staff-invitations matched all five JSON operations. Tested branch filtering, bounded transient retry with stable ID, denial, replay, uncertain acceptance refresh, delivery failure versus expiry, resend and revocation. Reviewed secrets, late response cancellation, same-assignment delegation and empty access. Applied DESIGN.md Guided setup and enrolment, MODULES.md 2 and BACKEND.md Invitation lifecycle. Manual private code entry until delivery link format is agreed. Provider calls, email delivery and system-admin provisioning remain unverified.

- 2.4 partial. npm run build and npm test passed. Chrome simulated granted and declined browser permission, locked essential notices, optional categories, daily and weekly choices and account isolation. Reviewed DESIGN.md Notification centre and BACKEND.md Notifications. Only account-specific tab preferences and explicit permission UI are implemented. Private notice tables supply no public preferences, history or subscription API. Summary delivery and actual push subscriptions are unverified. Leave unchecked until integrated.

- 2.4 continued. npm run build and npm test passed. Chrome verified typed notice fixtures, recipient, branch, assignment, action, channel and cancellation filtering, due dates, read status across access refresh, revoked links and daily/weekly previews. Scoped review checked stale access and fixture isolation. Production assets contain no synthetic notices. Read state is in memory and links open authorized workspace sections only. No public history, preference, subscription or delivery contract yet.

- 3.1 Reviewed 6289bd4 against P09 and P10. npm run build and npm test passed. Chrome tested the public form, pending confirmation, Programme Lead denial, System Administrator approval, direct creation and duplicate prevention. Synthetic tab-local records only. No provisioning endpoint, outgoing invitations or live grants.

- 3.2 npm run build and npm test passed. Chrome confirmed branch and site rename, finish later, reload, resume, Football selection and six disabled sports. Reviewed DESIGN.md Guided setup and enrolment against P11, P58 and P59. Account and organization scoped in this tab. Server persistence, cross-device resume and direct API denial require the Stage 3 contract.

- 3.3 npm run build and npm test passed. Chrome tested locked scope, four non-platform templates, two coaches at Bole and Yeka, team selection, individual registration permission, reset and revocation. Reviewed DESIGN.md Staff permissions and P23. Preview uses the current invitation manager grant and explicit delegable actions. The Stage 3 management matrix, profile history, branch movement and server writes remain integration work. Build flagged a 500.26 kB entry chunk.

- 3.4 npm run build and npm test passed (all 10 Playwright suites). Chrome verified per-organization dashboard widget visibility, reordering, full-width toggle, preferred scope, reporting period, preferred landing page across reload, saved-scope revocation clearing widgets without broadening access, and reset to role defaults. Reviewed DESIGN.md Dashboard widget library against P56 and P57. Preferences are device-local per account and organization until a server layout preference contract exists.

- 4.1 npm run build and npm test passed (all 11 Playwright suites). Chrome verified permission-gated Athletes screen, private AMS/QR code lookup (wrong-code generic denial and confirmed match without exposing external rosters), three-part name (given, father's, grandfather's), Gregorian/Ethiopian date of birth entry, possible-duplicate provisional continuation, and photo decline hiding upload controls with neutral avatar and documented alternative identity check. Reviewed DESIGN.md Guided setup and enrolment against P01, P15 and P17. Local tab-scoped preview; server identity resolution, document storage and cross-org lookup endpoints remain integration work.

- 4.2 npm run build and npm test passed (all 11 Playwright suites). Chrome verified provisional status display (Unverified, Pending review, Verified, Disputed separate from consent), pending provisional attempt recording and explanation that official results are unavailable until verified, local Organization Administrator merge preserving provisional attempts and promoting them to Official, disputed identity escalation with reason, and System Administrator resolution in Platform Identity Resolution. Reviewed DESIGN.md Guided setup and enrolment against P12, P16, P18 and P19. Local tab-scoped preview; server identity merge idempotency and cross-organization escalation APIs remain integration work.

- 4.3 npm run build and npm test passed (all 11 Playwright suites). Chrome verified under-18 restriction hiding adult self-consent, in-person confirmation by purpose with wording version and timestamp, independent withdrawal of Optional media use while remaining purposes stay active, photo replacement request keeping current photo active until reviewer confirmation, and withdrawing Identification photo hiding upload controls with neutral avatar. Reviewed DESIGN.md Consent and assent and Photo updates against P42, P43 and P71. Local tab-scoped preview; server consent ledger, evidence cleanup and photo storage remain integration work.

- 4.4 npm run build and npm test passed (all 11 Playwright suites). Chrome verified Transfer vs Add enrolment workflows, pending transfer hiding private results, supplementary sharing checkboxes defaulting unchecked, 24h and 48h reminders, 72h escalation to System Administrator review, Approved transfer showing January assessment verified in April under January with source label while excluding post-transfer April tests (P83) and separating incompatible methods, and Archived athletes listing. Reviewed DESIGN.md Guided setup and enrolment and History after transfer against P13, P44, P46, P47, P69 and P83. Local tab-scoped preview; server transfer state machine and history grant APIs remain integration work.

- 4.5 npm run build and npm test passed (all 11 Playwright suites). Chrome verified CSV/Excel column mapping, bulk branch/team defaults, mutually exclusive Ready / Possible match / Incomplete / Invalid grouping, importing ready rows without duplicating on retry, inline fixing of Incomplete and Invalid rows followed by re-import into the roster, and hiding unassigned duplicate candidates. Reviewed DESIGN.md Guided athlete import against P60, P61 and P62. Local tab-scoped preview; server file parsing, idempotent batch import and activation queue APIs remain integration work.

- 4.6 npm run build and npm test passed (all 11 Playwright suites). Chrome verified historical result mapping (athlete, original test, protocol, date, value, unit, method, equipment), Ready / Missing evidence / Suspected duplicate / Incompatible counts alongside distinct row total, Approve 2 ready rows keeping flagged rows out, separate evidence verification labels, partial reversal impact preview (affected vs unaffected counts), required reason routing to second reviewer while results stay active, second-reviewer approval and Import corrected results. Reviewed DESIGN.md Historical assessment import against P63, P64, P65 and P66. Local tab-scoped preview; server historical import ledger and 3000-row batch reversal endpoints remain integration work.

- 5.1 npm run build and npm test passed (all 12 Playwright suites). Chrome verified Protocol library category/equipment/eligibility filtering, unpublished shared drafts staying hidden, duplicating a shared template as a local draft without altering the shared original, explaining that local copies cannot satisfy required government tests, publication preview, read-only published versions, starting v2 draft and persistence across reload. Reviewed DESIGN.md Assessments and Assessment builder against P02, P24 and P74. Local tab-scoped preview; server protocol catalogue and versioning APIs remain integration work.

- 5.2 npm run build and npm test passed (all 12 Playwright suites). Chrome verified attempt-grouped splits (10m, 20m, read-only 10–20m flying split), bilateral left/right hop fields with read-only asymmetry showing Unavailable on missing input, Best overall winning attempt vs Independent best values with source attempt labels, and qualitative observations excluded from aggregate reports. Reviewed DESIGN.md Assessment builder against P03, P25 and P26. Local preview; server scoring engine and persistence remain integration work.

- 5.3 npm run build and npm test passed (all 12 Playwright suites). Chrome verified all six protocol validation outcomes (Valid, Requires review outlier, Valid but incompatible, Protocol deviation, Invalid, Incomplete) beside protocol version and required method, authorized outlier approval preserving original reading and decision history, and blocked overrides for wrong distance or wrong timing method. Reviewed DESIGN.md Assessments against P73. Local preview; server validation rule engine and audit ledger remain integration work.

- 5.4 npm run build and npm test passed (all 12 Playwright suites). Chrome verified Mandatory programme test vs Optional template release notices with equipment, eligibility, deadline, direct link to published version, blocking unpublished drafts from generating notices, and idempotent retry producing no duplicate notice. Reviewed DESIGN.md Assessments against P75 and P20. Local preview; server notice dispatch and subscription delivery remain integration work.

- 6.1 npm run build and npm test passed (all 13 Playwright suites). Chrome verified creating solo and multi-coach team events, shared attendance distinguishing Present · Deferred from Absent, and live station coach assignment with completion counts. Reviewed DESIGN.md Assessment events against P08 and P27. Local tab-scoped preview; server event scheduling and concurrent station persistence remain integration work.

- 6.2 npm run build and npm test passed (all 13 Playwright suites). Chrome verified Prepare for offline use, last server refresh and stale restriction warnings, offline deferral recording labeled Saved on this device with explicit notice that drafts stay invisible to the lead until synced, shared-device sign-out warning for pending changes, and sync relay across stations. Reviewed DESIGN.md Assessment events against P28, P78 and P81. Local preview; IndexedDB/service-worker queue and server sync endpoints remain integration work.

- 6.3 npm run build and npm test passed (all 13 Playwright suites). Chrome verified direct unambiguous saves showing no disambiguation prompt, concurrent device saves triggering Same run agreement vs Separate runs chronological ordering (even with equal times), and retrying the last submission with the same request ID producing no duplicate attempt. Reviewed DESIGN.md Assessment events against P82. Local preview; server attempt conflict detection and idempotent commit endpoints remain integration work.

- 6.4 npm run build and npm test passed (all 13 Playwright suites). Chrome verified distinguishing Synced from Confirmed stations, conflict resolution preserving unsaved draft input, Late submissions labeled Pending review until decided, reasoned override listing unconfirmed stations with a required reason, and two post-finalization reconnects keeping official results locked and unchanged. Reviewed DESIGN.md Assessment events against P04 and P29. Local preview; server event finalization lock and correction audit endpoints remain integration work.

- 7.1 npm run build and npm test passed (all 14 Playwright suites). Chrome verified Individual Development Plan strengths/coaching feedback, objectives with baseline, current, target, coach, review period and next retest date, independent objective review marking one goal Achieved while leaving other goals In progress, and source-labelled trends separating Comparable Electronic gate series from Handheld stopwatch (incompatible) series. Reviewed DESIGN.md Development and recovery against P05, P30 and P35. Local preview; server IDP persistence and historical trend APIs remain integration work.

- 7.2 npm run build and npm test passed (all 15 Playwright suites). Chrome verified roster availability (Available, Conditional, Restricted) without exposing private episode details in Station coach limited view, per-test Permitted/Conditional/Restricted permissions disabling restricted entry while keeping unaffected tests open, Injury-related nonparticipation separate from Absent, and permission-controlled Record authorized clearance (decision source, effective date, separate recorder) clearing Episode 1 while Episode 2 stays active. Reviewed DESIGN.md Development and recovery against P31, P32, P34 and P68. Local preview; server recovery episode privacy enforcement and clearance audit APIs remain integration work.

- 7.3 npm run build and npm test passed (all 16 Playwright suites). Chrome verified 0 through 3 valid comparable pre-injury results, automatic exclusion of incompatible imported Handheld stopwatch readings, Median of 3 shown as Recommended only when all 3 qualify and hidden when <3 qualify, required override reason when confirming an alternative reference while keeping Personal Best visible, and 0-valid fallback showing Pre-injury gap Unavailable with tracking from first authorized recovery assessment. Reviewed DESIGN.md Development and recovery against P33. Local preview; server recovery reference confirmation ledger remains integration work.

- 7.4 npm run build and npm test passed (all 17 Playwright suites). Chrome verified leading with the athlete's own result, unit, date, Personal Best, change and objective, permitted peer cohort filters (age group, position, scope), suppressing cohorts below 10 contributors with Insufficient sample (never zero, underlying count or talent score), displaying approved performance bands in text with reference population, date range and active band version, and preserving immutable historical band versions. Reviewed DESIGN.md Development and recovery against P36 and P37. Local preview; server cohort aggregation and band version catalogue APIs remain integration work.

- 8.1 npm run build and npm test passed (all 18 Playwright suites). Chrome verified Programme reports district coverage (eligible, completed, retest gaps), Bole-to-Yeka mid-cycle transfer counted in Yeka site participation while attributing Cycle 1 paired improvement to Bole baseline and counting once in citywide pairs (58 individual pairs), next-cycle reset in Cycle 2 starting fresh from Yeka baseline (62 individual pairs), citywide median computed from individual pairs, and aggregate quality checks concealing individual results. Reviewed DESIGN.md Programme Lead dashboard against P06, P20, P21, P22 and P84. Local preview; server reporting aggregation APIs remain integration work.

- 8.2 npm run build and npm test passed (all 19 Playwright suites). Chrome verified all six report templates (Individual athlete, Team performance, Assessment event, Recovery, Organization, Government programme), period and optional organization logo controls, locked mandatory sections on Government programme, removing Recovery access omitting recovery history from preview, chart sources, hidden cells and PDF/Excel exports, and withholding Recovery template preview when recovery access is removed. Reviewed DESIGN.md Report templates against P38 and P39. Local preview; server PDF/Excel rendering and permission-filtered export APIs remain integration work.

- 8.3 npm run build and npm test passed (all 20 Playwright suites). Chrome verified effective contributor minimum (10 default, stricter 12/15 options), 10 contributors shown at minimum 10 and suppressed at minimum 12, 9 contributors and 9 pairs consistently labeled Insufficient sample (never zero or underlying count), complementary district subtotal labeled Withheld, disabled overlapping cross-release filters, and identical Insufficient sample and Withheld labels across Preview, Tooltip, PDF and Excel surfaces. Reviewed DESIGN.md Report templates against P72. Local preview; server disclosure suppression and cross-release differencing guards remain integration work.

- 8.4 npm run build and npm test passed (all 21 Playwright suites). Chrome verified Programme Lead district review summary (contributing counts, valid pairs, methods, periods), immutable Release history preserving v1.0 (Original · Preserved), recording a source score correction displaying a Correction indicator, and issuing replacement release v1.1 (Replacement · Supersedes v1.0) without overwriting the original v1.0 record. Reviewed DESIGN.md Programme Lead dashboard against P84. Local preview; server release ledger and correction audit endpoints remain integration work.

- 9.1 npm run build and npm test passed (all 22 Playwright suites). Chrome verified category retention rules (assessment records, ID photos, non-deletable audit logs), Archive vs Anonymization vs Permanent deletion distinction, affected record preview, restoring a recoverable record before expiry with a required decision reason, blocking restoration after expiry or on irreversible records, and concealing deletion records and recovery actions under expired access rehearsal. Reviewed DESIGN.md Retention and deletion against P48, P49 and P70. Local preview; server retention scheduler and recovery audit APIs remain integration work.

- 9.2 npm run build and npm test passed (all 23 Playwright suites). Chrome verified 390x844 phone-width navigation drawer and station entry with <=2px horizontal overflow, saving attempts and recording offline deferrals during degraded connectivity with Saved on this device and post-reconnect sync relay, assistive landmarks (main, aria-current, role=status, accessible radio language switcher), and live English/Amharic switching. Reviewed DESIGN.md Mobile delivery and Language and calendar preferences against P07, P50, P51 and P78. Local preview; live multi-organization field soak under cellular packet loss remains integration work.

- 9.3 npm run build and npm test passed (all 24 Playwright suites). Chrome verified isolated Staging vs Production environment indicators, blocking release promotion when a smoke test fails with user-safe error reference ERR-REL-409 (no stack traces or secrets), re-running smoke tests to pass, rehearsing upgrade failure (ERR-UPG-503), and restoring an isolated pre-upgrade snapshot. Reviewed DESIGN.md Release readiness against P76 and P77. Local preview; live CI/CD promotion gates and database snapshot restoration remain integration work.

- 2.4 Wired `web/src/notifications.tsx` and `web/src/main.tsx` to `public.staff_notice_command(jsonb)` (`list_notices`, `mark_read`, `open_link`, `get_preferences`, `save_preferences`) introduced in `20261213004000_staff_notice_command.sql`. Verified via `npm run build`, `npm test` (43 intercepted `staff_notice_command` calls covering history, read state, revoked deep-link denial, mandatory non-opt-out checkbox, daily/weekly summaries, and denied/allowed push opt-in), `python checks/workspace.py`, and `openspec validate --all --strict`.

- 10.1 npm run build and npm test passed (all 25 Playwright suites). Chrome verified Phase 2 athlete personal access request flow showing 18th birthday without automatic access, strict household sibling isolation (Hanna Tadesse Girma isolated from Samuel Tadesse Girma), submitting and rejecting a request keeping the read-only summary locked, and completing a verified identity transition unlocking one strictly read-only summary excluding editing controls, staff notes and sibling data. Reviewed deliver-phase2-athlete against P79. Local preview; server athlete account transition and identity verification APIs remain integration work.

- 2.2, 4.1, 5.1 and 6.4 Performance Coach follow-up. npm run build and npm test passed with intercepted synthetic responses. Verified three navigation groups, seven pages, roster access without registration, hidden registration/import/transfer controls, read-only field guidance, hidden finalization without permission, and a 375px protocol layout. Full responsive suite passed at 320, 375, 430, 768 and 1280px. Reviewed permission and role gates. Provider authorization was outside this local check.

- 11.1 At 5f7096a, npm run build and npm test passed with intercepted synthetic responses, including coach scope, dual-role navigation and responsive checks at 320, 375, 430, 768 and 1280px. Reviewed 44 files with RPC, storage or empty-handler matches against migrations through 0046. The audit distinguishes simulated success from confirmed data. Provider persistence and checkpoints 2–7 remain unverified.

- 11.2 Verified against backend 8d14650. python checks/workspace.py passed disposable PostgreSQL isolation and workspace response checks. npm run build and npm test passed with synthetic intercepted RPC responses. Covered single/multiple/zero grants, online revalidation, delayed catalogue responses, empty/denied/PT422/suppressed/failed reads and retry, name lookup with no enrolled rows, aggregate-only navigation, explicit grant and removal receipts, rejected preference saves and confirmed preference reload. Coach regression checks and responsive checks at 320, 375, 430, 768 and 1280px passed. Reviewed the scoped diff for stale state, permissions and privacy. See [checkpoint 2 findings](programme-lead-audit.md) for contract and limitations. No hosted persistence or end-to-end release verified. Checkpoints 3 through 7 remain open.

- 11.3.1 through 11.3.3 Verified against f2faeeb and 6f89fd5. npm run build, npm test and python checks/workspace.py passed. Intercepted browser tests exercised the complete walkthrough, blank and on-demand template drafts, 375px form width, English and Amharic preview, invalid equal bounds, rejected saves, stale edit and approval, explicit reload and re-review, lost publication response and original evidence, published v1 with separate draft v2, page reload and existing coach restrictions. Responsive checks passed at 320, 375, 430, 768 and 1280px. PostgreSQL isolation ran separately. Reviewed the scoped diff and [checkpoint 3 interface notes](programme-lead-audit.md). Hosted persistence remains unverified. Cycle setup and privacy-reviewed release detail are unavailable pending later checkpoints.

- 11.4 Verified against backend contract `a98a02f` (`public.programme_cycle_command` in `20261213005000_assessment_cycles.sql`). `npm run build`, `npm test`, `python checks/workspace.py`, and `openspec validate --all --strict` (14/14) passed. Intercepted browser tests verified empty cycle state, 375px mobile width (`scrollWidth <= innerWidth`), inline ordered Baseline/Retest date validation, exclusion of draft/local protocols so only approved published shared versions can be pinned with Required/Optional flags, draft creation and revision-checked editing, `PT409 draft_changed` conflict banner preserving unsaved edits with explicit reload, lost activation response with idempotent `request_id` retry leaving a single locked active cycle, cross-programme `PT403` denial, reload persistence, and responsive checks across 320, 375, 430, 768, and 1280px. Hosted persistence, coach event pinning, and protected report releases remain pending checkpoints 5–7.

- 11.5 Verified against backend contract `7ae1820` (`20261213005100_cycle_delivery_measurement.sql`: `programme_cycle_command` `list_org_cycles`/`get_org_cycle`, `staff_notice_command` activation notices, and cycle-bound `assessment_event_command`/`event_finalization_command`). `npm run build`, `npm test`, `python checks/workspace.py`, and `openspec validate --all --strict` (14/14) passed. Intercepted browser tests verified Organization Administrator activation notice deep-link (`open_link`) into authorized Assessment Cycle Requirements (`web/src/org-cycles.tsx`) showing Baseline/Retest windows, eligible cohorts, pinned approved shared protocol versions (`v1`, `Required`), and government approval reference with 375px mobile width check and `PT403` non-participating/revoked denial; creating cycle-linked events (`cycle_id`, `cycle_window_id`, `event_date`) with pinned shared versions while blocking local copies from satisfying required cycle tests; enforcing athlete cohort eligibility, active consent, and participation restrictions during station attempt entry; idempotent retry reconciliation for attempts and offline deferrals; event finalization and audited result correction requests; unchanged Head Coach vs. Performance Coach permissions; and responsive layout checks across 320, 375, 430, 768, and 1280px. Protected aggregate monitoring and release flows remain pending checkpoints 6–7.

- 11.6 Verified against backend contract `db250c7` (`20261213005200_cycle_aggregate_reports.sql`: `public.cycle_report_command` `monitor_cycle`, `preview_release`, `approve_release`, `list_releases`, `get_release`). `npm run build`, `npm test`, `python checks/workspace.py`, and `openspec validate --all --strict` (14/14) passed. Intercepted browser tests verified zero sample data and genuine empty state (`status: 'empty'`) prior to finalized cycle measurements; live aggregate citywide/district monitoring, district transfer attribution notes, and aggregate exception counts (`missing_required_tests`, `incompatible_method_results`, `unfinalized_events`); consistent primary (`Insufficient sample`) and complementary (`Withheld`) suppression labels across Preview, Tooltip, PDF, and Excel surfaces plus stricter minimum contributor thresholds (`10`/`12`/`15`) without ever displaying zero or underlying suppressed counts; zero athlete identities rendered and zero individual talent RPC calls; authorized official release `v1.0` and replacement release `v1.1` superseding `v1.0` while preserving `v1.0` unchanged across page reload; and mobile responsiveness across 320, 375, 430, 768, and 1280px. Full clean first-sign-in acceptance suite remains pending checkpoint 7.

- 11.7 Completed full end-to-end acceptance suite in `web/test.mjs`. `npm run build`, `npm test`, `python checks/workspace.py` (including disposable PostgreSQL `programme_lead_acceptance.sql`), and `openspec validate --all --strict` (14/14) all passed. Verified clean first sign-in with zero seeded runtime records through a genuine released aggregate report: Programme Lead walkthrough + genuine empty states across Dashboard, Assessment Library, Assessment Cycles, and Reports & Insights; live English/Amharic switching; authoring and publishing an approved shared protocol (`MOYS-CP7-2026`, `v1`); configuring and atomically activating an Assessment Cycle; Organization Administrator activation notice deep-link into authorized Cycle Requirements; Head Coach cycle-bound event creation, eligible attempt capture, and event finalization; Performance Coach and Branch Manager walkthroughs and locked role boundaries (plus System Administrator walkthrough and strict Staff vs. Admin portal isolation + dual-role step-up); Programme Lead aggregate monitoring, `Insufficient sample` and `Withheld` suppression, zero athlete identities and zero individual talent RPCs, official release `v1.0` + replacement `v1.1` superseding `v1.0` with full reload persistence; and mobile responsiveness across 320px, 375px, 430px, 768px, and 1280px with `<=2px` overflow and `>=44px` touch targets. Provider-dependent live checks remaining outside local intercepted verification: live Supabase Auth OAuth/TOTP session claims across devices, live Resend/SMTP email delivery for queued activation notices, and hosted database persistence.

- 12.1 Sprint 1 Batch 1A verified against backend contract `15001ce` (`20261213005300_sprint1_batch1a_reads.sql`). Removed all `sessionStorage` operational persistence, hardcoded seed arrays, and ignored `.then(() => {})` RPC calls from `athletes.tsx`, `consent.tsx`, `transfers.tsx`, `roster-import.tsx`, `historical-import.tsx`, and `identity-resolution.tsx`. Wired confirmed live RPC reads/writes (`athlete_registry_command`, `identity_resolution_command`, `consent_evidence_command`, `transfer_command`, `roster_import_command`, `historical_import_command`) with clean loading, genuine empty states, explicit error/retry banners, CSV upload + optional user-triggered example template helpers, and zero `ams:(athletes|consent|transfers):` `sessionStorage` keys. `npm --prefix corefitAMS/web run build`, `npm --prefix corefitAMS/web test` (all Stages 1–10, Identity Resolution, Checkpoints 4–7, and `320–1280px` mobile checks), and `openspec validate --all --strict` (14/14) passed. Note: `python checks/workspace.py` was skipped at commit time due to Backend's parallel in-progress untracked Batch 1B SQL files in the shared worktree.

- 12.2 Sprint 1 Batch 1B verified against backend contract `a80ea22` (`20261213005400_sprint1_batch1b_reads.sql`). Removed all `sessionStorage` operational persistence, hardcoded seed arrays, and ignored `.then(() => {})` RPC calls from `protocol-library.tsx`, `assessment-events.tsx`, `scoring-preview.tsx`, `validation-exceptions.tsx`, and `library-notices.tsx`. Wired confirmed live RPC reads/writes (`protocol_library_command`, `assessment_event_command`, `assessment_scoring_command`, `protocol_validation_command`, `programme_window_command`) with clean loading, genuine empty states, explicit error/retry banners, preserved read-only field guidance for `branch_manager` and `performance_coach`, and zero `ams:(protocols|events):` `sessionStorage` keys. `npm --prefix corefitAMS/web run build`, `npm --prefix corefitAMS/web test` (all Stages 1–10, Identity Resolution, Checkpoints 4–7, and `320–1280px` mobile checks), and `openspec validate --all --strict` (14/14) passed. Note: `python checks/workspace.py` was skipped at commit time due to Backend's parallel in-progress untracked Batch 1C SQL files in the shared worktree.

- 12.3 & 12.4 Sprint 1 Batch 1C & 1D verified against backend contract `7b992c2` (`20261213005500_sprint1_batch1c_reads.sql`). Rewired `development-plan.tsx`, `recovery-availability.tsx`, `recovery-reference.tsx`, `peer-comparison.tsx`, `programme-reports.tsx`, `report-templates.tsx`, `reporting-privacy.tsx`, `report-release.tsx`, `retention-deletion.tsx`, `release-readiness.tsx`, and `athlete-portal.tsx` (`identity-resolution.tsx` completed in `12.1`) to confirmed live Supabase RPC reads/writes with clean loading, genuine empty states, explicit error/retry banners, restricted-detail concealment, `<10` `Insufficient sample` suppression, and strict Phase 2 sibling isolation. Full static audit across all `web/src/*.tsx` confirmed `0` ignored `.then(() => {})` RPC handlers and `0` operational runtime seeds. `npm --prefix corefitAMS/web run build`, `npm --prefix corefitAMS/web test` (all Stages 1–10, Identity Resolution, Checkpoints 4–7, and `320–1280px` mobile checks), `python checks/workspace.py`, and `openspec validate --all --strict` (14/14) all passed.

- 13.1–13.3 Sprint 2 verified: (13.1) Added `web/src/storage-media.ts` and wired private Supabase Storage uploads + short-lived signed-URL previews via `storage_media_command` + `api.storage` in `athletes.tsx`, `athlete-profile.tsx`, and `consent.tsx`, preserving photo-decline neutral avatars, pending photo replacement, client-side MIME/size validation, and temporary ID purge preview cleanup (`verify_and_purge_id`); (13.2) Added lazy code-split `web/src/report-download.ts` (`jspdf`, `jspdf-autotable`, `xlsx`) wired to `report-templates.tsx`, `programme-reports.tsx`, and `programme-records.tsx` producing real downloadable `.pdf` and `.xlsx` files enforcing exact `Insufficient sample` / `Withheld` suppression labels, release versions, and permission-filtered sections; (13.3) Added `web/public/sw.js` (app-shell cache with network-only pass-through for `/rest/v1/`, `/auth/v1/`, `/storage/v1/`, registered in `main.tsx`) and `web/src/offline-db.ts` (IndexedDB durable queues backing `offline-capture.tsx` and `physical-attempts.tsx`). Verified `npm --prefix corefitAMS/web run build`, `npm --prefix corefitAMS/web test` (including Sprint 2 Storage/PDF+Excel download/IndexedDB reload-persistence suite, Stages 1–10, Checkpoints 4–7, and `320–1280px` responsive checks), `python checks/workspace.py`, and `openspec validate --all --strict` (14/14).
