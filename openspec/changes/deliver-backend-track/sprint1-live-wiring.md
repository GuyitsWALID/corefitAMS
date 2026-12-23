# Sprint 1 Live Wiring — Backend RPC Contracts

## Batch 1A — Athletes, Identity, Consent, Transfers & Imports {#batch-1a}

Migration `supabase/migrations/20261213005300_sprint1_batch1a_reads.sql` adds/enriches live read operations across all 6 Stage 4 RPCs while preserving all existing write semantics and strict org/branch/role isolation. Every `list_*` operation returns clean `[]` on pristine empty tables.

### 1. `public.athlete_registry_command(payload jsonb)`
- `list_roster`: `{ operation: "list_roster", organization_id: uuid }`
  - Auth: `assured(org)` + `scope_permitted(org)` + `can_view_enrolment(e.id)` (works for `organization_administrator`, `branch_manager`, `head_coach`, `performance_coach` within active scope).
  - Returns: `{ athletes: [{ athlete_id, enrolment_id, ams_number, given_name, father_name, grandfather_name, date_of_birth, sex, identity_status, is_provisional, photo_ref, photo_exception_approved, primary_branch_id, primary_branch_name, assessment_consent_active }] }`.
- Write/lookup ops (unchanged): `register` (requires `register_athletes`), `resolve_reference` (`ams_number` or `qr_token`).

### 2. `public.identity_resolution_command(payload jsonb)`
- `list_cases`: `{ operation: "list_cases", organization_id?: uuid }`
  - Auth: Org Admin (requires `organization_id`) or System Administrator AAL2 (optional `organization_id`; omits org for platform-wide disputed/cross-org cases & merges). Non-admin/cross-org -> `PT403`.
  - Returns: `{ cases: [{ case_id, organization_id, organization_name, provisional_athlete_id, provisional_name, provisional_dob, enrolment_id, candidate_athlete_id, candidate_ams_number, candidate_name, cross_organization, status, resolved_athlete_id, evidence_type, decision_reason, decided_at, created_at }], merges: [{ merge_id, organization_id, organization_name, source_athlete_id, source_name, target_athlete_id, target_name, status, reason, requested_by, requested_at, approved_by, approved_at, reversal_reason, reversal_requested_at, reversal_approved_at }] }`.
- Write ops (unchanged): `register_with_dedup`, `record_provisional_attempt`, `dispute_case`, `resolve_link_existing`, `resolve_confirm_new`, `request_merge`, `approve_merge`, `request_merge_reversal`, `approve_merge_reversal`.

### 3. `public.consent_evidence_command(payload jsonb)`
- `list_consents` (alias `get_athlete_consents`): `{ operation: "list_consents", organization_id: uuid, athlete_id?: uuid }`
  - Auth: `assured(org)` + `scope_permitted(org)` + `can_view_enrolment` filtering per athlete.
  - Returns: `{ consents: [{ consent_id, organization_id, athlete_id, athlete_name, purpose, status, method, authorized_by_name, wording_version, decided_at, expires_at, reason }], photo_replacements: [{ replacement_id, organization_id, athlete_id, athlete_name, previous_file_id, proposed_file_ref, status, requested_at, reviewed_at, review_reason }], evidence_files: [{ evidence_id, organization_id, athlete_id, evidence_kind, file_ref, is_current, verification_status, hold_active, hold_basis, purged_at, created_at }] }`.
- Write ops (unchanged): `record_consent`, `check_consent`, `register_evidence`, `request_photo_replacement`, `approve_photo_replacement`, `reject_photo_replacement`, `place_evidence_hold`, `release_evidence_hold`, `verify_and_purge_id`.

### 4. `public.transfer_command(payload jsonb)`
- `list_transfers`: `{ operation: "list_transfers", organization_id?: uuid }`
  - Auth: Org Admin or Branch Manager (branch-scoped) with `organization_id`, or System Administrator AAL2 (platform-wide if `organization_id` omitted). Coaches/cross-org -> `PT403`.
  - Returns: `{ transfer_response_hours, transfers: [{ transfer_id, request_id, athlete_id, ams_number, athlete_name, from_organization_id, from_organization_name, to_organization_id, to_organization_name, to_branch_id, to_branch_name, kind, status, direction ("incoming"|"outgoing"|"platform"), notified_at, deadline_at, escalated_at, dispute_reason, decided_at }] }`.
- `list_archived_athletes`: `{ operation: "list_archived_athletes", organization_id: uuid }`
  - Auth: Org Admin (`PT403` otherwise).
  - Returns: `{ athletes: [{ enrolment_id, athlete_id, ams_number, given_name, father_name, grandfather_name, status, started_at, ended_at }] }`.
- Write/read ops (unchanged): `set_response_period`, `request_transfer`, `dispute_transfer`, `reject_transfer`, `approve_transfer`, `end_enrolment`, `get_authorized_history`.

### 5. `public.roster_import_command(payload jsonb)`
- `list_batches`: `{ operation: "list_batches", organization_id: uuid, batch_id?: uuid }`
  - Auth: Org Admin or `register_athletes` (`PT403` otherwise).
  - Returns: `{ batches: [{ batch_id, request_id, source_calendar, created_at, counts: { ready, possible_match, incomplete, invalid, confirmed }, rows: [{ row_id, row_number, given_name, father_name, grandfather_name, date_of_birth, branch_id, team_id, validation_status, validation_reason, athlete_id, enrolment_id }] }] }`.
- Write ops (unchanged): `stage_batch`, `confirm_ready_rows`, `correct_row`.

### 6. `public.historical_import_command(payload jsonb)`
- `list_batches`: `{ operation: "list_batches", organization_id: uuid, batch_id?: uuid }`
  - Auth: Org Admin or `finalize` (`PT403` otherwise).
  - Returns: `{ batches: [{ batch_id, request_id, source_label, source_calendar, created_at, counts: { ready, flagged, unmatched, invalid, accepted, reversed }, rows: [{ row_id, row_number, ams_number_input, athlete_id, assessment_date, original_test_label, protocol_code, metric_code, measured_value, unit, method, evidence_verified, validation_status, validation_reason, row_revision, result_id }] }], reversals: [{ reversal_id, request_id, reason, status, requested_by, requested_at, approved_by, approved_at, item_count }] }`.
- Write ops (unchanged): `stage_batch`, `approve_ready_rows`, `request_reversal`, `approve_reversal`.

---

## Batch 1B — Org Protocols, Events, Scoring, Validation & Notices {#batch-1b}

Migration `supabase/migrations/20261213005400_sprint1_batch1b_reads.sql` adds live `list_*`/`get_*` read operations to `assessment_event_command`, `assessment_scoring_command`, and `protocol_validation_command` while preserving all write semantics and verifying `protocol_library_command` & `programme_window_command` live reads.

### 1. `public.protocol_library_command(payload jsonb)`
- `list_catalogue`: `{ operation: "list_catalogue", organization_id: uuid }`
  - Auth: `assured(org)` + `scope_permitted(org)` (Org Admin, Branch Manager, Head Coach, Performance Coach).
  - Returns: `{ versions: [{ version_id, protocol_id, scope, organization_id, source_key, copied_from_version_id, category, name_en, name_am, version_number, status, scoring_rule, improvement_direction, designated_metric, reporting_designated, draft_revision? }] }`. Strictly hides `template` rows and unpublished shared drafts (`[]` when none published/local).
- Local write ops (unchanged): `create_local_draft`, `duplicate_shared_to_local`, `edit_draft`, `publish_version`, `new_version`.

### 2. `public.assessment_event_command(payload jsonb)`
- `list_events`: `{ operation: "list_events", organization_id: uuid, branch_id?: uuid, status?: "draft"|"open"|"finalized" }`
  - Auth: `assured(org)` + `scope_permitted(org)`; non-admin staff see only events matching their active branch/team assignment(s).
  - Returns: `{ events: [{ event_id, organization_id, branch_id, branch_name, site_id, team_id, cycle_id, cycle_window_id, title, event_date, mode, lead_user_id, status, finalized_at, created_at, stations_count, roster_count, present_count, completed_entries, deferred_entries }] }`.
- `get_event`: `{ operation: "get_event", event_id: uuid }`
  - Auth: `assured(org)` + active branch/team scope (`PT403` across sibling branches/orgs).
  - Returns: `{ event_id, organization_id, branch_id, branch_name, site_id, team_id, cycle_id, cycle_window_id, title, event_date, mode, lead_user_id, status, finalized_at, stations: [{ event_protocol_id, protocol_version_id, protocol_name_en, protocol_name_am, station_name, assigned_coach_id, station_revision, station_confirmed, confirmed_revision }], roster: [{ enrolment_id, athlete_id, ams_number, given_name, father_name, attendance, attendance_revision }], entries: [{ entry_id, event_protocol_id, enrolment_id, athlete_id, entry_status, defer_reason, readings, entry_revision }] }`.
- Write ops (unchanged): `create_event`, `pin_protocol`, `add_roster`, `set_attendance`, `save_station_entry`, `get_event_progress`.

### 3. `public.assessment_scoring_command(payload jsonb)`
- `list_sessions`: `{ operation: "list_sessions", organization_id: uuid, athlete_id?: uuid }`
  - Auth: `assured(org)` + `scope_permitted(org)` + `can_view_enrolment(s.enrolment_id)`.
  - Returns: `{ sessions: [{ session_id, organization_id, athlete_id, athlete_name, enrolment_id, protocol_version_id, protocol_name_en, scoring_rule, assessment_date, status, qualitative_observation, attempts_count, current_output: { output_id, revision, formula_version, scoring_rule, outputs, source_attempt_ids, computed_at } | null, created_at }] }`.
- `get_session`: `{ operation: "get_session", session_id: uuid }`
  - Auth: `assured(org)` + `can_view_enrolment(s.enrolment_id)`.
  - Returns: `{ session_id, organization_id, athlete_id, enrolment_id, protocol_version_id, assessment_date, status, qualitative_observation, attempts: [{ attempt_id, capture_id, display_ordinal, validity, invalid_reason, readings, recorded_at }], scored_outputs: [{ output_id, revision, is_current, formula_version, scoring_rule, outputs, source_attempt_ids, computed_at }] }`.
- Write/scoring ops (unchanged): `open_session`, `record_attempt`, `score_session`, `correct_attempt_and_rescore`.

### 4. `public.protocol_validation_command(payload jsonb)`
- `list_validations` / `list_exceptions`: `{ operation: "list_validations" | "list_exceptions", organization_id: uuid, only_exceptions?: boolean }`
  - Auth: `assured(org)` + `scope_permitted(org)` + `can_view_enrolment(s.enrolment_id)`.
  - Returns: `{ validations: [{ validation_id, session_id, organization_id, athlete_id, athlete_name, enrolment_id, protocol_version_id, protocol_name_en, actual_equipment, actual_method, conditions, material_deviation, deviation_reason, validity_status, method_compatible, comparability_series, reporting_eligible, exception_status, exception_reason, reviewed_at, evaluated_at }] }`.
- Write ops (unchanged): `evaluate_session`, `review_outlier_exception`.

### 5. `public.programme_window_command(payload jsonb)`
- `list_releases`: `{ operation: "list_releases", organization_id: uuid }`
  - Auth: `assured(org)` + `scope_permitted(org)`; filtered strictly to active `programme_participants` for `organization_id`.
  - Returns: `{ releases: [{ announcement_id, protocol_version_id, window_id, is_required, change_summary, required_equipment, applies_to, deadline_on, announced_at }] }` (`[]` when empty or non-participating).

---

## Batch 1C — Development, Recovery, Standards, Reporting, Retention, Telemetry & Phase 2 Access {#batch-1c}

Migration `supabase/migrations/20261213005500_sprint1_batch1c_reads.sql` adds live `list_*`/`get_*` read operations across all remaining Stage 7–10 RPCs while delegating all existing writes cleanly to `ams_private`.

### 1. `public.development_plan_command(payload jsonb)`
- `list_plans` / `get_plan`: `{ operation: "list_plans" | "get_plan", organization_id: uuid, athlete_id?: uuid, enrolment_id?: uuid }`
  - Auth: `assured(org)` + `scope_permitted(org)` + `can_view_enrolment(dp.enrolment_id)`.
  - Returns: `{ plans: [{ plan_id, organization_id, enrolment_id, athlete_id, athlete_name, strengths, improvement_areas, recommendations, updated_at, objectives: [{ objective_id, priority, protocol_code, metric_code, method, baseline_result_id, baseline_value, target_value, unit, responsible_coach_id, review_period, retest_date, status, reviews: [...] }] }] }`.
- Existing ops: `upsert_plan`, `create_objective`, `review_objective`, `get_athlete_progress`.

### 2. `public.recovery_command(payload jsonb)`
- `list_episodes`: `{ operation: "list_episodes", organization_id: uuid, athlete_id?: uuid }`
  - Auth: `assured(org)` + `scope_permitted(org)` + `can_view_enrolment(ep.enrolment_id)`. Conceals `body_area` and `restricted_details` (`null`) and masks `episode_label` unless caller is Org Admin or holds `view_restricted_recovery`.
  - Returns: `{ restricted_access: boolean, episodes: [{ episode_id, organization_id, enrolment_id, athlete_id, athlete_name, episode_label, body_area, restricted_details, onset_date, status, review_date, cleared_at, active_restrictions: [...], clearances: [...] }] }`.
- Existing ops: `create_episode`, `add_restriction`, `update_episode_review`, `record_clearance`, `get_availability`, `get_episode_details`, `compute_recovery_gap`.

### 3. `public.recovery_reference_command(payload jsonb)`
- `list_references`: `{ operation: "list_references", organization_id: uuid, athlete_id?: uuid }`
  - Auth: `assured(org)` + `scope_permitted(org)` + `can_view_enrolment(ep.enrolment_id)`.
  - Returns: `{ references: [{ reference_id, episode_id, athlete_id, athlete_name, protocol_code, metric_code, method, revision_number, is_current, recommended_type, recommended_value, selected_type, confirmed_value, source_result_ids, override_reason, confirmed_at }] }`.
- Existing ops: `suggest_reference`, `confirm_reference`, `get_reference_history`.

### 4. `public.benchmark_command(payload jsonb)`
- `list_band_versions`: `{ operation: "list_band_versions", protocol_code?: text }`
  - Auth: `assured()`.
  - Returns: `{ standards: [{ standard_id, protocol_code, metric_code, method, population_key, source_population, version_number, status, bands, published_at }] }`.
- Existing ops: `publish_standard`, `interpret_result`, `peer_comparison`.

### 5. `public.programme_snapshot_command(payload jsonb)`
- Existing live reads: `list_cycles_and_snapshots` & `get_snapshot` (Programme Lead AAL2, SysAdmin AAL2, and squad-scoped read-only Head Coach).

### 6. `public.report_export_command(payload jsonb)`
- `list_templates`: `{ operation: "list_templates", organization_id: uuid }` -> `{ recovery_access: boolean, templates: [{ template_id, organization_id, name, sections, formats, created_at }] }`.
- `list_exports`: `{ operation: "list_exports", organization_id: uuid }` -> `{ exports: [{ export_id, enrolment_id, branch_id, template_id, format, included_sections, omitted_sections, contains_recovery, generated_at, expires_at }] }` (filters out `contains_recovery` exports when caller lacks `view_restricted_recovery`).
- Existing ops: `save_template`, `generate_export`, `download_export`.

### 7. `public.government_privacy_command(payload jsonb)`
- `get_policy`: `{ operation: "get_policy" }` (AAL2 Programme Lead / SysAdmin) -> `{ minimum_threshold: 10, allowed_thresholds: [10, 12, 15], complementary_suppression: true, differencing_protection: true }`.
- Existing ops: `evaluate_snapshot_release`, `query_filtered_slice`.

### 8. `public.programme_release_command(payload jsonb)` & `public.cycle_report_command(payload jsonb)`
- Existing live reads: `list_releases`, `get_release`, `monitor_cycle`, `preview_release`, `approve_release`.

### 9. `public.retention_command(payload jsonb)`
- `list_policies`: `{ operation: "list_policies" }` -> `{ policies: [...] }`.
- `list_deletion_requests`: `{ operation: "list_deletion_requests", organization_id?: uuid }` (Org Admin requires `organization_id`; SysAdmin AAL2 optional for platform-wide) -> `{ requests: [{ queue_id, category, organization_id, target_table, target_id, hold_active, hold_reason, status, deleted_at, purge_after, restored_at, purged_at }] }`.
- Existing ops: `schedule_deletion`, `set_legal_hold`, `restore_item`, `run_cleanup`.

### 10. `public.operational_telemetry_command(payload jsonb)`
- `get_release_readiness`: `{ operation: "get_release_readiness" }` (SysAdmin AAL2) -> `{ rls_tables_total, rls_tables_enabled, rls_coverage_pct, telemetry_events_count, pii_free_enforced }`.
- Existing ops: `record_metric`, `summarize_metrics`.

### 11. `public.athlete_access_command(payload jsonb)`
- `get_access_status`: `{ operation: "get_access_status" }` (strictly caller-scoped sibling isolation) -> `{ bindings: [{ binding_id, organization_id, athlete_id, athlete_name, binding_role, verified_at }], requests: [{ request_id, organization_id, athlete_id, binding_role, status, created_at, decided_at }] }`.
- Existing ops: `request_binding`, `decide_request`, `revoke_binding`, `get_my_athlete_view`.
