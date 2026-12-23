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
