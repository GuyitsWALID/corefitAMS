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
