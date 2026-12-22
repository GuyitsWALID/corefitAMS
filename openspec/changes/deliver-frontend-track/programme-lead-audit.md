# Programme Lead frontend audit

## Checkpoint 3 · Shared assessment authoring

Reviewed migrations 0048 and 0049 at 6f89fd5, PRD P02, P74 and P75 and the draft template inventory in CORE-FIT-ASSESSMENT-RESEARCH.md. The approved workflow keeps research opt-in. The earlier checkpoint records below describe prior limitations.

- main.tsx and walkthrough.tsx now lead from Dashboard to Assessment Library, Assessment Cycles, Organizations and Reports & Insights, with Notifications and Settings retained. executive-dashboard.tsx uses positive queue items for the next action, otherwise offering the shared library. Reports combine cycle metadata and aggregate comparisons. Cycle setup remains explicitly unavailable pending checkpoint 4.
- assessment-library.tsx calls protocol_library_command without organization or programme identifiers. list_catalogue supplies history by protocol and descending version. list_templates runs only on request. Blank and template starts are unsaved forms. Only Save draft sends create_shared_draft or edit_draft. The definition carries bilingual names and coach instructions, eligibility guidance, apparatus, method, attempt limit, metrics, units, optional numeric bounds, scoring rule, direction and designated metric. Observation guidance is part of both instruction fields because the contract has no separate observation schema. The library has no requirement switch.
- Coach preview is a local rendering of the entered definition. Approval is available only after a confirmed save. Publication requires authority, reference and date. Published content opens read-only. new_version creates a separate draft, preserving history. No direct publication from the template list. Existing organization and coach routes continue using the scoped ProtocolLibrary component.
- Confirmed get_version and mutation responses supply draft_revision. Both edit and publish send numeric expected_revision. A draft_changed conflict keeps form values visible, blocks resubmission and offers explicit reload. Reload returns to editing for a new review. A repeated publication uses the original stored evidence. Unknown failures show no success and advise checking history.
- Browser tests intercept requests and exercise user-visible behavior with synthetic in-memory server state. Database checks run separately against disposable PostgreSQL. This does not establish hosted persistence or real government verification. Unsaved form inputs are not persisted across navigation or access revalidation.

## Checkpoint 2 · Programme Lead integration

Checked against migration 0047 in 8d14650 and the response shapes documented in the backend audit. The original findings below describe the earlier baseline.

- access.tsx rechecks workspace and platform context on reconnect, focus and assignment switches. main.tsx derives distinct programme IDs from active grants. No grant removes the Lead workspace. Multiple grants require a selection before programme data loads. Scope changes remount the page and invalidate pending reads. The selector uses IDs because get_platform_context returns no names. Settings matches the chosen programme name from enrolled_organizations even with empty rows. No read creates a programme.
- executive-dashboard.tsx, system-outlook.tsx and enrolled-organizations.tsx send programme_id in p_payload. No Lead talent, reveal or individual profile operation is available. Organization metrics use branch_count, n_eligible, n_baseline, n_retested and last_assessment_at. These are aggregate activity metrics, not evidence of cycle compliance. Other roles keep their independent permissions.
- programme-records.tsx sends only list_catalogue for shared versions and sends programme_id in payload for list_cycles_and_snapshots. It displays cycle metadata only, ignoring nested metrics and release data. Empty, loading, denied, selection error, suppressed and failed reads have distinct states. No fabricated snapshot, draft, district, testing window or successful write is substituted.
- platform-ops.tsx routes Lead changes from Users to Programmes & Leads. Assignment and removal use explicit programme IDs, check returned identifiers, role and grant/revocation flags and reload. The administrator shortcuts that relied on a fake organization were removed. Platform retention requires an organization workspace pending a scoped platform interface.
- Notifications use returned preferences and read receipts. Failed preference writes keep the last confirmed values. Organization notice links require confirmed authorization and refreshed assignment coverage. Programme-specific history is unavailable pending a dedicated contract.
- Remaining dependencies include shared draft creation, activated cycles and notices, event receipts, and privacy-checked aggregate detail. Report previews, release controls and individual exports stay hidden for Leads. The other role-specific simulations in the checkpoint 1 inventory are outside this Lead integration and remain separate follow-up work.

## Checkpoint 1 · Original inventory

Checkpoint 1 · source baseline 5f7096a · local static review and synthetic browser tests only

The current UI cannot establish a genuine first sign-in → published standard → active cycle → finalized event → aggregate report. The first break is scope selection. Even with a single programme, sample versions and snapshot IDs can present activity without confirmed records. No production data was inspected or changed.

## Route and permission boundaries

Reviewed web/src/main.tsx:390–417, 503–565, 632–655 and 795–875 plus walkthrough.tsx. Paths below are relative to web/src. Numbers such as 24:193 identify supabase/migrations/20261213002400_*.sql and its line. Keep server authorization on every call.

| Workspace | Pages checked and boundary to preserve |
| --- | --- |
| System administrator | Dashboard, Outlook, organizations, programmes, transfers, identity cases, users, audit, retention, health and account. Keep platform administration separate from staff sign-in even for dual roles. |
| Programme Lead | Dashboard, Outlook including Talent ID, protocols, reports, enrolled organizations and account. First matching programme grant wins. Dashboard, Outlook and organizations get programmeId. Library and reports receive a platform target with a placeholder organization. Require a valid selected grant, handle none and multiple, and clear data on switch or revocation. |
| Organization administrator | Dashboard, Outlook, athletes, events, development, protocols, reports, staff/invitations, setup, audit, retention and account. Keep local copies separate from shared standards. |
| Branch manager | Dashboard, Branch Outlook, athletes, events, development, reference library, branch staff and account. Keep branch restrictions and both read-only views. |
| Head coach | Dashboard, Squad Outlook, athletes, events, development, library, assigned squad reports and account. Retain scoped pairs, registration and finalization checks. Never infer scope from row order. |
| Performance coach | Dashboard, athletes, events, development, field reference and account. Keep roster access, explicit write permissions, no reports or Outlook. |
| Shared entry | access.tsx, security.tsx, preferences.tsx, settings.tsx:98, main.tsx and notifications.tsx:22–95. Keep provider sign-in, MFA, assignment switch, zero-workspace join, settings join, language, theme and calendar. Preserve staff notice preferences. Check open_link result before routing (main.tsx:491) and revalidate assignment. |

## First sign-in to report

1. **Dashboard and organizations.** executive-dashboard.tsx:80–109 can display zero metrics after a failed read. enrolled-organizations.tsx:47 already requests programme scope. dashboard.tsx:69–182 has preference and widget calls with partial widget coverage. Verify returned values before displaying counts, trends, next action or reset success. Distinguish no grant, no enrolments, no finalized data, suppression and failed requests. Render analytics-charts.tsx only from validated series. system-outlook.tsx:113–177, 202–212, 302–311 offers talent, reveal and athlete profile requests alongside ranking, pairs and coverage. Remove individual requests and controls entirely for Leads, including blinded shortlists. Retain scoped aggregate operations from 46 and coach views. Test network absence as well as hidden controls.
2. **Library.** protocol-library.tsx:28, 93–95, 120–134 restores examples on missing, empty or invalid storage, excludes Lead authors and ignores catalogue results. Lines 162–236 use local state for duplication, creation, publication and new versions. Publication appears successful before acknowledgement. Compare 21:211–265, 314–357, 413 and wrapper 46:2022. Read catalogue versions, use server version_id for copy/version operations, save edits, then refresh after confirmed publication. Existing create_local_draft and private seed logic do not supply a public blank shared draft workflow. Agree a Lead-authorized shared create operation and approval metadata. Keep published versions immutable (21:74). CORE-FIT-ASSESSMENT-RESEARCH templates belong behind explicit draft selection. Preserve reference definitions, never promote templates automatically.
3. **Scoring and review.** scoring-preview.tsx:22–40 starts with attempts and sends scoring calls without a confirmed session. validation-exceptions.tsx:23,82–123 seeds exceptions and discards evaluation and review responses. Make preview local and clearly labeled. For real capture use open_session → record_attempt → score_session (22:243,273,308), then evaluate_session and authorized review (23). Require session and exception IDs, persist decisions and reload. Lead exception views require aggregate counts only.
4. **Cycles and notices.** library-notices.tsx:20,54–77 seeds releases, ignores reads and sends an announcement before local duplicate detection. 24:99–209 supports list_releases, check_window_completion, enroll_participant, create_window, assign_designated_test and publish_announcement. The latter expects occurrence_id and protocol_version_id with optional window_id. Organization and protocol labels cannot substitute. Bind authorized programme, enrolments, dates and required/optional flags to designated published shared versions. Agree a list/detail and activation contract linking windows to reporting cycles, idempotent notices and completion. Reject local copies and unapproved versions. No complete configuration or activation route exists.
5. **Events.** assessment-events.tsx:39–76 starts with a sample roster, lead and session selection. Lines 94–165 discard replies. Use returned create_event, pin_protocol, add_roster, set_attendance, save_station_entry and get_event_progress data where available (25). Require a real event list and cycle requirement link. offline-capture.tsx:36–70, physical-attempts.tsx:50–119 and event-finalization.tsx:47–93 simulate progress or reconnect. Keep pending entries separate from accepted attempts, reconcile receipts and conflicts before finalization and refetch completion (26–28, 46). Test revoked permissions, replay, duplicate submissions and solo receipts.
6. **Reports.** programme-reports.tsx:131–159 requests fixed snapshot IDs ending 101/102, falls back to sample districts or stale prior results and slices the first district for squad scope. Use list_cycles_and_snapshots then get_snapshot with real IDs and validated scope (46:1488–1953). Reset on change and handle empty arrays before selecting a district. Confirm programme authorization and aggregate response shape before enabling. report-templates.tsx:96–139 defaults to individual/recovery access. reporting-privacy.tsx:29–47 supplies local thresholds. report-release.tsx:18–89 invents history and ignores freeze and approval results. Enforce server suppression and release status (33–36, 46:2059), hide unauthorized template/export/release actions, and never treat a suppressed cell as zero. Verify finalized data, cohort denominators and historical district attribution against P72 and P84. The simplified workflow supersedes automatic provisioning in P74 and the previous Lead talent view.

## Contract handoff

Cross-check against ../deliver-backend-track/programme-lead-audit.md at the same baseline. Scope reads and writes by the referenced programme and active grant. An organization placeholder or platform role alone cannot establish that authorization. Use cycles[].snapshots[] for discovery. The freeze response includes city_metrics and district_metrics. Do not adapt raw get_snapshot rows into a public chart. Require an authorized, suppressed aggregate result with cycle, version, cohort, denominator and release status. Treat all-time Outlook totals separately from cycle completion. The current window completion check needs date, enrolment and cohort enforcement on the server. A client filter cannot supply these guarantees.

## Other surfaces and smallest corrections

- platform-ops.tsx:36–68,161–176,271–284,409–410,517, identity-resolution.tsx:24, organizations.tsx:117–195 and branch-staff.tsx:35 have server paths for programme assignments, escalation, users, audit, health, identity, provisioning and directory. Keep them and test denied reads separately from empty lists. invitations.tsx:19 uses the staff-invitations Edge Function. staff-invitations.tsx combines the tabs. staff.tsx:13,59–84 and setup.tsx:55–95 use defaults or cached records. Refetch authoritative templates, directory and setup before enabling writes.
- athletes.tsx:38–44,99 onward, consent.tsx:72–225 and transfers.tsx:21–28,89–113 mix local matches, status or history with unchecked commands. roster-import.tsx:20–96 and historical-import.tsx:24–34 include sample data or client IDs. Require returned matches, consent, import receipts and history. Preserve P83 attribution and athlete-profile.tsx:152–384 response checks. Keep coach reading separate from registration and transfers.
- development-plan.tsx:37–43, recovery-availability.tsx:30–64, recovery-reference.tsx:19–31 and peer-comparison.tsx:20–34 supply illustrative dates, objectives, episodes or peers. Keep explanatory reference material, remove synthetic athlete activity and render only authorized results. Show a missing integration explicitly.
- retention-deletion.tsx:29,72, release-readiness.tsx:31,43,151 and athlete-portal.tsx:23–64 include example requests or simulated transitions. Isolate rehearsals in tests and disable unconnected production actions. Never infer a deletion, deployment or identity decision from browser state.

## Verification boundary

web/test.mjs:115 disables environment files. Intercepted requests at 396–422 and 478–496 accept operation names and synthetic replies. Tests at 1532 and 1703 exercise dual-role navigation. These tests can pass even when writes are ignored. Require fresh-context reloads, failed writes with no success state, denied links, independent programmes, suppression, and absence of individual requests in later checkpoints. No provider persistence claim.

## Source inventory

Scanned web/src TypeScript and TSX for literal .rpc calls and matched each name to its last public function declaration in ordered migrations, including wrappers. Numbers after each function are frontend lines with nearby literal operation or p_action where present. Dynamic actions require following the caller. A declaration alone does not prove grants or payload compatibility. The 72 exact empty .then(() => {}) handlers are review leads. Storage lines include legitimate preferences and auth state. Neither count alone proves a defect.

| File | RPC (migration:line) and call sites | Empty handlers | Browser storage lines |
| --- | --- | ---: | --- |
| access.tsx | get_workspace_context (05:62) 267<br>get_platform_context (05:41) 267 | 0 | 18, 30, 36, 41, 46, 47, 69, 70, 71 |
| assessment-events.tsx | assessment_event_command (25:75) 94 get_event_progress, 121 create_event, 143 set_attendance, 165 save_station_entry | 4 | 69, 85 |
| athlete-portal.tsx | athlete_access_command (39:41) 23 request_binding, 39 decide_request, 55 decide_request, 64 get_my_athlete_view | 4 | — |
| athlete-profile.tsx | athlete_profile_command (41:121) 152 get_profile, 222 upsert_guardian, 269 remove_guardian, 309, 344 record_initial_baseline, 384 remove_initial_baseline | 0 | — |
| athletes.tsx | athlete_registry_command (15:83) 108 list_roster, 118 resolve_reference, 138 resolve_reference, 213 register<br>identity_resolution_command (16:99) 199 register_with_dedup, 250 record_provisional_attempt, 284, 321 dispute_case | 8 | 44, 99 |
| branch-staff.tsx | staff_permission_command (45:7) 35 list_assignments | 0 | — |
| consent.tsx | consent_evidence_command (17:90) 139 record_consent, 171 record_consent, 196 request_photo_replacement, 225 | 4 | 72, 102 |
| dashboard.tsx | workspace_preferences_command (13:82) 69 get_preferences, 121 query_widget, 154 save_preferences, 182 reset_preferences | 0 | 91, 147, 180 |
| development-plan.tsx | development_plan_command (29:58) 80 get_athlete_progress, 103 review_objective | 2 | — |
| enrolled-organizations.tsx | system_outlook_command (46:49) 47 enrolled_organizations | 0 | — |
| event-finalization.tsx | event_finalization_command (46:2076) 47 confirm_station, 59 review_late_sync, 83 finalize_event, 93 finalize_event | 4 | — |
| executive-dashboard.tsx | system_outlook_command (46:49) 80 executive_kpis | 0 | — |
| historical-import.tsx | historical_import_command (20:77) 57 approve_ready_rows, 80 request_reversal, 90 approve_reversal | 3 | — |
| identity-cases.ts | — | 0 | 25, 31 |
| identity-resolution.tsx | identity_resolution_command (16:99) 24 | 1 | — |
| layout.ts | — | 0 | 35 |
| library-notices.tsx | programme_window_command (24:73) 59 list_releases, 69 publish_announcement | 2 | — |
| main.tsx | staff_notice_command (40:10) 467, 483 mark_read, 491 open_link | 0 | — |
| notifications.tsx | staff_notice_command (40:10) 66 get_preferences, 95 save_preferences | 0 | 24, 81, 91 |
| offline-capture.tsx | offline_sync_command (26:85) 36 prepare_offline_bundle, 57 record_concern, 70 sync_entry | 3 | — |
| organizations.tsx | organization_provisioning_command (14:152) 117, 174 list_applications, 195<br>submit_organization_application (14:98) 118 | 0 | — |
| peer-comparison.tsx | benchmark_command (32:57) 46 peer_comparison, 62 interpret_result | 2 | — |
| physical-attempts.tsx | attempt_capture_command (27:44) 50 record_capture, 110 resolve_collision, 119 record_capture | 3 | — |
| platform-ops.tsx | platform_user_command (42:253) 36 list_programmes_and_leads, 53 assign_programme_lead, 68 remove_programme_lead, 271 list_users, 284<br>transfer_command (18:136) 161 list_escalations, 176<br>audit_log_command (42:509) 409 list_events, 410 summary_pulse<br>system_health_command (42:712) 517 overview | 0 | — |
| preferences.tsx | — | 0 | 9, 10, 13, 14 |
| programme-reports.tsx | programme_snapshot_command (46:1488) 139 get_snapshot | 0 | — |
| protocol-library.tsx | protocol_library_command (46:2022) 134 list_catalogue, 162 duplicate_shared_to_local, 195 create_local_draft, 215 publish_version, 236 new_version | 5 | 93, 125 |
| recovery-availability.tsx | recovery_command (30:99) 71, 132 record_clearance, 150 update_episode_review | 3 | — |
| recovery-reference.tsx | recovery_reference_command (31:68) 46 suggest_reference, 108 confirm_reference | 2 | — |
| release-readiness.tsx | operational_telemetry_command (38:30) 31 summarize_metrics, 43 record_metric | 2 | — |
| report-release.tsx | programme_release_command (36:80) 39 list_releases, 89 approve_release<br>programme_snapshot_command (46:1488) 59 freeze_snapshot | 3 | — |
| report-templates.tsx | report_export_command (46:2059) 107 save_template, 139 generate_export | 2 | — |
| reporting-privacy.tsx | government_privacy_command (35:21) 34 evaluate_snapshot_release, 47 query_filtered_slice | 2 | — |
| retention-deletion.tsx | retention_command (37:56) 78 list_policies, 105 restore_item | 2 | — |
| roster-import.tsx | roster_import_command (46:1995) 84 correct_row, 113 stage_batch, 116 confirm_ready_rows | 3 | — |
| scoring-preview.tsx | assessment_scoring_command (22:220) 30 score_session, 38 record_attempt | 2 | — |
| security.tsx | — | 0 | 76, 78 |
| settings.tsx | staff_permission_command (45:7) 98 list_assignments | 0 | — |
| setup.tsx | organization_setup_command (11:141) 92 get_setup, 114 | 0 | 55, 86 |
| staff.tsx | staff_permission_command (45:7) 80 list_templates, 200 set_actions, 243 reset_to_default, 264 revoke_assignment<br>organization_setup_command (11:141) 103 get_setup, 145 add_branch, 153 add_site, 159 add_team | 0 | 60, 122 |
| system-outlook.tsx | system_outlook_command (46:49) 113 benchmark_ranking, 114 paired_dumbbell, 115 coverage_funnel, 140 talent_quadrant, 141 talent_shortlist, 168 athlete_zscore_profile | 0 | — |
| transfers.tsx | transfer_command (18:136) 89 request_transfer, 106 approve_transfer, 109 get_authorized_history, 113 dispute_transfer | 4 | 28, 54 |
| validation-exceptions.tsx | protocol_validation_command (23:30) 88 evaluate_session, 123 review_outlier_exception | 2 | — |
| walkthrough.tsx | — | 0 | 1148, 1156 |
