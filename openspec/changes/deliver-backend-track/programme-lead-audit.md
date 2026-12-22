# Programme Lead workflow audit

## Checkpoint 6 — Aggregate Reports

Migration `20261213005200_cycle_aggregate_reports.sql` adds `ams_private.cycle_report_releases` (RLS-enabled, immutable via `lock_cycle_report_releases` trigger) and `public.cycle_report_command(payload jsonb)` for strictly aggregate-only, privacy-suppressed monitoring, previews, and audited versioned releases (`v1.0`, `v1.1`, ...).

Auth: Active AAL2 Programme Lead (`ams_private.selected_programme(payload)`) or System Administrator AAL2. Any request supplying `athlete_id` or `include_identities: true`, or targeting a foreign programme/cycle/release, raises `PT403 forbidden`.

| operation | payload fields beyond operation | result |
| --- | --- | --- |
| monitor_cycle | `cycle_id`, optional `protocol_version_id`, optional `minimum_contributors` (`10\|12\|15`, default `10`), optional `programme_id` | Live privacy-suppressed monitoring & coverage report (`status: "empty"\|"ready"`, `summary`, `exceptions`, `city_metrics`, `districts[]`, `organizations[]`, `latest_release`, `next_version_label`, `has_post_release_corrections`) |
| preview_release | `cycle_id`, `protocol_version_id`, optional `minimum_contributors`, optional `programme_id` | Exact privacy-suppressed release preview (same suppressed structure + `source_digest`, `next_version_label`, `has_post_release_corrections`) |
| approve_release | `cycle_id`, `protocol_version_id`, `approval_note`, optional `replacement_reason` (required when superseding), optional `minimum_contributors`, optional `programme_id` | Persisted immutable release (`release_id`, `version_label` `v1.0`/`v1.1`, `status: "released"`, `supersedes_release_id`, `replacement_reason`, `minimum_contributors`, `approval_note`, `approved_at`, `source_digest`, `has_post_release_corrections: false`, `release_payload`) + `cycle_report_released` audit log |
| list_releases | `cycle_id`, optional `protocol_version_id`, optional `programme_id` | `{ cycle_id, releases: [...] }` ordered by `release_number desc` with `has_post_release_corrections` |
| get_release | `release_id`, optional `programme_id` | Single immutable release with `release_payload` and live `has_post_release_corrections` flag |

Eligibility, attribution, and suppression guarantees:
- Includes only finalized, verified, non-reversed, `report_eligible = true`, non-`historical_import` results matching the cycle's exact pinned `protocol_version_id`, `designated_metric`, `measurement_method`, active `assessment` consent, and cycle window dates. Local copies, incompatible methods, historical imports, and unfinalized events are excluded and surfaced only as aggregate counts in `exceptions`.
- Mid-cycle transfer attribution: paired improvement is attributed to the athlete's primary district at baseline assessment date, while citywide pairs are deduplicated to 1 pair per athlete and citywide medians are computed directly over individual pairs.
- Primary suppression (`0 < n < minimum_contributors` -> `status: "insufficient_sample"`, `reason: "below_threshold"`, all numeric metrics `null`) and complementary suppression (`status: "withheld"`, `reason: "complementary_suppression"`, all numeric metrics `null`) are applied consistently across districts and organizations in monitoring, previews, and frozen releases.
- Errors: `PT403 forbidden`, `PT404 not_found` (SysAdmin), `PT409 released_report_immutable`, `PT422` (`programme_selection_required`, `protocol_not_in_cycle`, `cycle_not_active`, `replacement_reason_required`, `validation_failed`).

## Checkpoint 5 — Delivery & Measurement

Migration `20261213005100_cycle_delivery_measurement.sql` connects activated assessment cycles into organization notifications, scoped staff reads, coach assessment events, and version-linked official results.

### 1. Activation notices & organization/staff cycle reads (`public.programme_cycle_command`)
- `activate_cycle` atomically queues deduplicated mandatory (`category: 'administrative'`) `staff_notices` (`occurrence_id = cycle_id`, `target_id = cycle_id`, `required_action = 'manage_invitations'`) for active `organization_administrator` assignments of participating cycle organizations (`in_app` delivered immediately for `staff_notice_command('list_notices')`, `email` queued `pending` for separate delivery worker verification). Non-participating organizations receive zero notices. Response adds `notices_queued` (`0` on idempotent retry).
- `list_org_cycles`: payload `{ operation: 'list_org_cycles', organization_id }` -> `{ organization_id, cycles: [<org_cycle>] }`. Requires `ams_private.assured(organization_id)` and `ams_private.scope_permitted(organization_id)` (any active org staff role). Returns only `status = 'active'` cycles bound to `organization_id` with active `programme_participants` membership, omitting other participating organizations.
- `get_org_cycle`: payload `{ operation: 'get_org_cycle', organization_id, cycle_id }` -> `<org_cycle>` (`PT403 forbidden` if cross-org, non-participating, or not active).
- `<org_cycle>` keys: `cycle_id`, `programme_id`, `programme_name`, `organization_id`, `title`, `sport_code`, `age_groups`, `baseline_window` (`{window_id,starts_on,ends_on}`), `retest_window` (`{window_id,starts_on,ends_on}`), `requirements` (`[{protocol_id,protocol_version_id,version_number,name_en,name_am,category,is_required,approval_reference,approval_authority,approval_date}]`), `status`, `activated_at`.

### 2. Cycle-bound coach events & validated measurements
- `public.assessment_event_command`:
  - `create_event`: accepts optional `cycle_id` and `cycle_window_id`. When `cycle_id` is supplied, verifies `organization_id` participates in the active cycle (`PT403 forbidden` otherwise) and validates `event_date` falls within the baseline or retest window (`PT422 event_date_outside_cycle_window`), auto-resolving `cycle_window_id` if omitted. Response includes `cycle_id` and `cycle_window_id`.
  - `pin_protocol`: for cycle-bound events, strictly requires an exact pinned approved shared `protocol_version_id` from `assessment_cycle_requirements` (rejecting local copies and unpinned versions with `PT422 protocol_not_in_cycle`).
  - `add_roster`: for cycle-bound events, validates `ams_private.age_band_of(dob, event_date)` is in `assessment_cycles.age_groups` (`PT422 athlete_ineligible_for_cycle`).
  - `get_event_progress`: returns `cycle_id` and `cycle_window_id` alongside existing attendance/entry counts.
- `public.offline_sync_command('sync_entry')` and `public.attempt_capture_command('record_capture')` continue enforcing active `assessment` consent (`PT403 consent_withdrawn`), active `participation_restrictions` (`PT409 athlete_restricted`), and idempotent replay protection (`request_id` / `capture_id`).
- `public.event_finalization_command`:
  - `finalize_event` preserves existing finalization boundaries (Performance Coach denied `PT403` without `finalize` override; Head Coach / Org Admin permitted) and persists exact `protocol_version_id` and `cycle_id` onto `ams_private.performance_results` with `report_eligible = true` for pinned shared cycle requirements.
  - `approve_correction` preserves `protocol_version_id`, `cycle_id`, and `report_eligible` onto successor result revisions while enforcing two-person independent approval (`PT403 self_approval_forbidden`).

## Checkpoint 4 — Assessment Cycles

Migration `20261213005000_assessment_cycles.sql` adds `public.programme_cycle_command(payload jsonb)` backed by `ams_private.assessment_cycles`, `ams_private.assessment_cycle_organizations`, and `ams_private.assessment_cycle_requirements` (all RLS-enabled and revoked from web roles). Callers require an active Programme Lead grant for the target `programme_id` with AAL2 (resolved via `ams_private.selected_programme(payload)` — single grant implicit, multiple require explicit `programme_id`, foreign returns `PT403`) or System Administrator AAL2 with explicit `programme_id`.

| operation | payload fields beyond operation | result |
| --- | --- | --- |
| list_cycles | optional `programme_id` | `{programme_id, cycles: [<cycle>]}` (`cycles: []` when empty) |
| get_cycle | `cycle_id`, optional `programme_id` | `<cycle>` |
| create_cycle_draft | `title`, `sport_code`, `age_groups[]`, `baseline_window:{starts_on,ends_on}`, `retest_window:{starts_on,ends_on}`, optional `organization_ids[]`, optional `requirements:[{protocol_version_id,is_required?}]`, optional `programme_id` | `<cycle>` (`status:"draft"`, `draft_revision:1`) |
| edit_cycle_draft | `cycle_id`, `expected_revision`, optional `title`, `sport_code`, `age_groups[]`, `organization_ids[]`, `baseline_window`, `retest_window`, `requirements[]`, optional `programme_id` | updated `<cycle>` (`draft_revision` incremented) |
| activate_cycle | `cycle_id`, `expected_revision`, optional `request_id` (UUID), optional `programme_id` | active `<cycle>` with materialized `baseline_window.window_id` and `retest_window.window_id` |

`<cycle>` response keys: `cycle_id`, `programme_id`, `title`, `sport_code`, `age_groups` (deduplicated/ordered subset of `U13`, `U15`, `U17`, `U19`, `Senior`), `baseline_window` (`{window_id,starts_on,ends_on}`), `retest_window` (`{window_id,starts_on,ends_on}`), `organizations` (`[{organization_id,organization_name}]`), `requirements` (`[{protocol_id,protocol_version_id,version_number,name_en,name_am,category,is_required,approval_reference,approval_authority,approval_date}]`), `status` (`draft|active|closed`), `draft_revision`, `activation_request_id`, `activated_at`, `created_at`, `updated_at`.

Validation and error codes:
- `PT403 forbidden`: missing AAL2, non-lead role, or foreign programme/cycle.
- `PT404 not_found`: unknown `cycle_id` for System Administrator.
- `PT409 draft_changed`: missing, stale, or wrongly typed `expected_revision` under `FOR UPDATE` row lock on `edit_cycle_draft` or `activate_cycle`.
- `PT409 cycle_already_active`: editing an active/closed cycle or re-activating with a different `request_id`.
- `PT409 request_id_conflict`: `request_id` already used on a different cycle.
- `PT422`: `programme_selection_required`, `sport_unavailable` (must be selectable/available in `sports_catalog`), `invalid_window_dates` (requires `baseline.starts_on <= baseline.ends_on < retest.starts_on <= retest.ends_on`), `organization_not_enrolled` (must be active in `programme_participants` and `organizations`), `approved_shared_version_required` (strictly requires `scope='shared'`, `status='published'`, and non-null approval metadata; rejects drafts, templates, and local copies), `duplicate_requirement`, `organizations_required` / `requirements_required` on activation, or `validation_failed`.

Atomic activation creates two published `ams_private.programme_windows` rows (Baseline and Retest) and populates `ams_private.programme_window_tests` with the pinned `(protocol_version_id, is_required)` rows without queuing staff notices (deferred to Checkpoint 5 §15.1). Retrying `activate_cycle` with the same `request_id` (or matching `expected_revision` when `request_id` is omitted) returns the exact persisted active `<cycle>` receipt without creating duplicates.

## Checkpoint 3 shared authoring

Migration `20261213004800_shared_protocol_authoring.sql` extends `public.protocol_library_command(payload jsonb)`. Shared authors need an active Programme Lead or System Administrator grant with AAL2. The library is independent of cycle selection.

| operation | payload fields beyond operation | result |
| --- | --- | --- |
| list_catalogue | optional organization_id | versions[] with version-specific names and category, excluding templates |
| list_templates | none | templates[] with template_key, source_revision, definition |
| create_shared_draft | definition, template_key, or both for a customized template | draft version |
| get_version | version_id | shared version |
| edit_draft | version_id, expected_revision, definition | saved draft version |
| publish_version | version_id, expected_revision, approval_reference, approval_authority, approval_date | published version |
| new_version | published version_id | new draft without approval or reporting designation |

Version responses contain protocol_id, version_id, version_number, status, scope, reporting_designated, template_key, definition, approval_reference, approval_authority, approval_date, published_at and reviewer_edited. Approval and template fields can be null. Send both names (name_en, name_am), both instructions (instructions_en, instructions_am), category, purpose, eligibility, apparatus, measurement_method, attempt_limit (1–20), scoring_rule, improvement_direction, designated_metric and metrics_schema in definition. Each metric has a unique lowercase code, unit and optional numeric min and max with min below max. The designated code must be present except for derived asymmetry_cm using left_cm and right_cm in cm.

PT403 denies unauthorized access. PT404 indicates an unknown template or unavailable shared version. PT409 protects published versions and requires a publication to start a revision. PT422 indicates validation_failed or approval_required. Approval requires a reference, authority and ISO date no later than today. The database records the authenticated publisher and time. Retrying publication returns the existing evidence. The application does not independently verify government documents. Legacy publications remain intact without invented approval data. Cycle eligibility and activation are separate work for checkpoint 4.

Migration `20261213004900_shared_draft_revision.sql` adds numeric `draft_revision` to shared catalogue and version responses. It starts at 1 for each version and increments on each saved edit. Use the revision from the reviewed definition as `expected_revision`. Missing, stale or wrongly typed revisions on draft writes return PT409 draft_changed. Reload and review the current definition before resubmitting. A publication retry after success returns the original approval unchanged. Local protocols retain their previous interface.

## Checkpoint 2 interface changes

Migration `supabase/migrations/20261213004700_programme_access.sql` supersedes the access findings below. No row cleanup or fictional programme provisioning. Existing assignments without a matching active programme are retained and excluded from lead context. Reconcile those records with a real programme before expecting access.

- Refresh `get_platform_context()` on sign-in, reconnect and scope changes. It returns `{"roles":[{"role":"programme_lead","programme_id":"<uuid>"}]}` alongside any independent administrator role. No platform access returns `{"roles":[]}`. Platform roles require AAL2 with verified TOTP. Distinct programme IDs drive selection. One is implicit, multiple require an explicit `programme_id` even for direct resource lookups. Shared protocol catalogue and standards authority are independent of programme selection.
- Send `programme_id` in `p_payload` for `system_outlook_command` and in `payload` for lead window management, snapshots, privacy and releases. Missing selection with multiple grants returns PT422 programme_selection_required. Foreign resources return PT403 forbidden. Clear stale results before retrying. Missing MFA on platform context returns PT403 mfa_required. All three talent actions are denied for leads, including masked requests. Existing System Administrator authority remains independent and takes precedence on multi-role accounts. Athlete exports still require separate organization access, including at download.
- Aggregate response keys are unchanged. `enrolled_organizations` returns `{programmes:[{programme_id,name}],rows:[]}` for an empty assigned programme. `programme_reports` and `list_cycles_and_snapshots` return `{cycles:[{cycle_id,programme_id,cycle_label,protocol_code,metric_code,method,higher_is_better,status,snapshots:[{snapshot_id,version_number,status,frozen_at,city_metrics,district_metrics,release}]}]}` or `{cycles:[]}`. Window announcements by leads require an owned window and shared version. Reuse an occurrence only for the same window and version.
- System Administrator `platform_user_command` requires an explicit programme for lead grants and removals. Use `assign_programme_lead` with `{programme_id,user_id}` or `{programme_id,email}` matching one confirmed user. Success returns `{assignment_id,user_id,role,programme_id,granted:true}`. `remove_programme_lead` takes `{programme_id,user_id}` and returns `{user_id,role,programme_id,revoked:true}`. `list_programmes_and_leads` returns `{programmes:[{programme_id,name,description,active,enrolled_org_count,enrolled_organizations,leads:[{assignment_id,user_id,email,display_name}]}]}`. Both count fields are numeric. The generic role form must supply a programme for lead changes.

This checkpoint verifies authorization on disposable PostgreSQL. On-demand templates, activation, cycle-specific coverage and suppression of all aggregate previews remain pending. No hosted Auth, browser reconnect or provider delivery was exercised.

## Historical baseline

Checkpoint 1 at 5f7096a on main. Local inspection only. The simplified workflow supersedes automatic research provisioning in decision 29B / P74 and the earlier Programme Lead talent view. Apply TECHNICAL-HANDOFF.md and PRD P02, P20, P72, P75 and P84 with the new aggregate-only constraint. A published version defines how to measure. A cycle defines who participates, when and which versions are required.

## Observed on disposable PostgreSQL

- python checks/workspace.py passed, including the existing SQL and TypeScript contract checks. Existing tests cover the previous workflow, including named Programme Lead analytics. Passing them does not establish the new acceptance criteria.
- Separate transient probe using supabase/tests/run.py infrastructure, the synthetic Auth prelude of supabase/tests/workspace.sql and all 46 migrations in order, without seed or scenario fixtures. Organizations, programmes, auth.users, performance_results and programme_report_snapshots each had zero rows. sports_catalog had 7, role_templates 4 and retention_policies 5.
- Catalog privilege checks showed authenticated execute and no anonymous execute on protocol_library_command, programme_window_command, staff_notice_command, assessment_event_command, assessment_scoring_command, protocol_validation_command, attempt_capture_command, event_finalization_command, programme_snapshot_command, system_outlook_command, government_privacy_command and programme_release_command. Neither client role could execute worker_claim_invitation_notice or worker_finish_invitation_notice. Function grants alone do not establish row scope.
- With two synthetic programmes, verified TOTP, AAL2 and an active lead grant only for A, switch to authenticated and call protocol_library_command with {"operation":"list_catalogue"}. Four drafts returned. Operation create_shared_draft returned PT422 validation_failed.
- **Authorization failure** under the same session. programme_window_command with {"operation":"create_window","programme_id":"<B UUID>","title":"Synthetic","starts_on":"2027-01-01","ends_on":"2027-01-05"} returned draft for unassigned B. Require a denial and zero writes in a permanent regression test. Probe rolled back and cluster discarded. No provider delivery, hosted data or hosted configuration verified.

## Data provenance

Migration numbers below identify supabase/migrations/20261213NNNN00_*.sql by NNNN. All remaining findings are source inspection.

- 0011 sports, 0012 role templates, 0018 transfer timing and 0037 retention are legitimate configuration. Preserve these and existing grants. supabase/seed.sql supplies a synthetic local club, branch, site and team with fixed IDs ending a1 through d1, without Auth users. supabase/scripts/target.py guards remote seeding. Keep disposable scenarios in supabase/tests/workspace.sql isolated.
- 0021 protocol_library lines 173–210 automatically invoke seed_research_draft for sprint_30m_splits, cmj_jump, knee_to_wall_bilateral and yo_yo_ir1. Source 2026-research-r1, draft and undesignated. CORE-FIT-ASSESSMENT-RESEARCH.md, research/README.md and research/Kitman-Labs.md provide context without approval. Offer templates on demand. Preserve edited, published, referenced and uncertain records. No historical row can be classified as disposable from its label alone.
- 0042 governance_audit_and_health around line 382 allows platform_user_command assignment paths (assign_programme_lead / grant_platform_role) to choose the first active programme or create Addis Youth Football Programme when programme_id is absent. Require explicit selection and a genuine empty state.
- web/src/programme-reports.tsx lines 139–153 uses fixed snapshot IDs ending 101/102 and demo fallback expecting districts/rows. web/src/report-release.tsx lines 39–93 uses cycle 201 and snapshot 101. Consume returned IDs and distinguish empty, denied and failed responses. web/src/protocol-library.tsx lines 134–238 calls list_catalogue, duplicate_shared_to_local, create_local_draft, publish_version and new_version.

## Effective interfaces and minimal changes

Public commands below use JSON operation unless specified. 0046 head_coach_outlook supersedes 0043–0045 outlook and replaces snapshot logic. From line 1983 it moves earlier protocol_library_command, roster_import_command and report_export_command implementations behind private grants and public wrappers. Test the public entry points.

### Access and analytics

get_platform_context() supplies roles and programme_id. get_workspace_context() supplies assignments. The 0021 is_programme_lead_aal2() helper checks a platform role without matching the requested programme. Resolve programme ownership from each referenced window, cycle, snapshot or release and check the active assignment before reads and writes. Keep shared standard management separate from programme membership.

system_outlook_command(p_action,p_payload) scopes executive_kpis, benchmark_ranking, paired_dumbbell, coverage_funnel, enrolled_organizations and programme_reports via assignments and participants. Enrollment metrics are all-time. Add explicit cycle scope. Deny talent_quadrant, talent_shortlist and athlete_zscore_profile for Programme Leads even with include_identities false. Masked individual records still violate aggregate-only access. Preserve System Administrator, Organization Administrator, Branch Manager and Head Coach scopes and Performance Coach entry and finalization override boundaries.

### Authoring and scheduling

- 0021 protocol_library_command.list_catalogue(organization_id?) returns versions[] with partial editing fields. No shared blank/template creation operation. edit_draft(version_id,purpose,apparatus,attempt_limit,scoring_rule) edits limited fields. publish_version(version_id) publishes without approval evidence. new_version forks a draft. Return a complete editable definition and version_id, capture approval and prevent changes to published definitions.
- designate_for_reporting(version_id,designated) toggles global reporting_designated. Local duplication retains provenance and clears designation. 0032 benchmark_command.publish_standard is separate. Keep cycle obligations off the reusable definition.
- 0024 programme_window_command.enroll_participant(programme_id,organization_id) activates enrollment. create_window(programme_id,title,starts_on,ends_on) returns window_id and draft. assign_designated_test(window_id,protocol_version_id,is_required=true) upserts a published designated shared test and returns assigned. Missing cohort and cycle binding. check_window_completion(window_id,session_id) checks validated reporting eligibility and version but omits dates, enrollment and cohort. Add these predicates and reject local copies.
- publish_announcement(occurrence_id,protocol_version_id,window_id?,is_required=false,change_summary,required_equipment,applies_to,deadline_on) can publish a window without a matching requirement. Returns announcement_id, category and notices_queued. Derive content from activated requirements. Existing in-app/email queue deduplicates by occurrence, recipient and channel for active organization admins with manage_invitations. list_releases(organization_id) returns releases[] without participant filtering. Restrict by enrollment. 0040 staff_notice_command supports list_notices, mark_read, open_link, get_preferences and save_preferences.

### Measurement and publication

- 0025 assessment_event_command.create_event returns event_id. pin_protocol(event_id,protocol_version_id) returns event_protocol_id. add_roster and set_attendance precede save_station_entry(event_protocol_id,enrolment_id,readings,entry_status,expected_revision), returning entry_id and entry_revision. get_event_progress reads progress. 0026 offline_sync_command.sync_entry and 0027 attempt_capture_command.record_capture cover additional entry paths.
- 0022 assessment_scoring_command supports open_session, record_attempt, score_session and correct_attempt_and_rescore. 0023 protocol_validation_command supports evaluate_session and review_outlier_exception. In 0046 event_finalization_command.finalize_event(event_id,request_id) promotes completed consented readings to performance_results using designation for report_eligible. Text protocol_version lacks an exact pinned foreign key. Require a validated result linked to the requirement before counting it.
- 0046 around line 1757 programme_snapshot_command.create_cycle(programme_id,cycle_label,baseline_window_id,followup_window_id,protocol_code,metric_code,method,higher_is_better) returns cycle_id and open. Same-programme windows alone cannot define eligibility. freeze_snapshot(cycle_id) returns snapshot_id, paired_athletes, city_metrics and district_metrics. Consent, dates, eligibility, code, metric and method filters lack exact version and cohort binding. Derive direction from the approved version. list_cycles_and_snapshots delegates to programme_reports with cycles[].snapshots[]. get_snapshot(snapshot_id) exposes unsuppressed data.
- 0035 government_privacy_command.evaluate_snapshot_release(snapshot_id) returns city, districts and minimum_threshold. Check query_filtered_slice too. 0036 programme_release_command.approve_release(snapshot_id,approval_note,replacement_reason?) invokes privacy. Scope get_release and list_releases(cycle_id) as well. Apply suppression before every aggregate response, including previews, complementary groups and exports. Return a stable suppressed shape without individual identifiers.

## Existing regression suites

Under supabase/tests/ with .sql extension, use programme_lead_outlook, analytics_governance_suite, branch_manager_outlook and head_coach_outlook for role boundaries. Extend protocol_library, programme_windows and staff_notice_command for authoring and activation. Trace assessment_events, offline_sync, attempt_captures, versioned_scoring, validation_eligibility and finalization_corrections into programme_snapshots, government_privacy and programme_releases. Missing acceptance coverage includes clean first sign-in through genuine release, foreign resource IDs, loss of assignment, immutable version matching, late corrections and aggregate-only reads across every route. Checkpoints 2–7 remain open.
