# Sprint 2 — Private File Storage & Suppression-Enforced Export Payloads

Backend contract for OpenSpec §19 (`19.1`–`19.2`), implemented in:
- `supabase/migrations/20261213005600_storage_buckets_and_policies.sql`
- `supabase/migrations/20261213005700_structured_export_payloads.sql`
- Verified by `supabase/tests/sprint2_storage_exports.sql` (wired into `supabase/tests/workspace.sql`).

---

## 1. Private Supabase Storage Buckets & Path Convention (`19.1`) {#storage-buckets}

Three **private** (`public = false`) Supabase Storage buckets are provisioned (with bare-Postgres `information_schema.tables` guards so local PostgreSQL test clusters run cleanly):

| Bucket ID | Allowed MIME Types | Max Size | Allowed `purpose` Values | Access Policy |
|---|---|---|---|---|
| `athlete-photos` | `image/jpeg`, `image/png`, `image/webp` | 5 MB (`5242880`) | `profile_photo`, `photo_replacement` | Read: active scoped staff who can view athlete's enrolment. Upload `profile_photo`: Org Admin or `register_athletes`. Upload `photo_replacement`: scoped staff. |
| `consent-evidence` | `image/jpeg`, `image/png`, `image/webp`, `application/pdf` | 10 MB (`10485760`) | `consent_form`, `assent_form` | Read/Upload: active scoped staff who can view athlete's enrolment. |
| `id-verification-temp` | `image/jpeg`, `image/png`, `image/webp`, `application/pdf` | 10 MB (`10485760`) | `school_id`, `government_id` | Read/Upload: **Organization Administrator only**. |

### Canonical Path Convention
Every upload path is server-issued via `public.storage_media_command` and enforced by both table `CHECK` constraints and `storage.objects` RLS policies (`ams_private.storage_object_permitted`):

```text
object_path = <organization_id>/<athlete_id>/<purpose>/<storage_object_id>.<ext>
file_ref    = <bucket_id>/<organization_id>/<athlete_id>/<purpose>/<storage_object_id>.<ext>
```

Allowed extensions derived strictly from validated MIME type: `jpg`, `png`, `webp`, `pdf`.

### RLS & Purge Lifecycle
- `storage.objects` enforces both permissive and `AS RESTRICTIVE` policies on the three AMS buckets:
  - `INSERT`: only the requesting user (`requested_by = auth.uid()`), while `status = 'pending'` and `upload_expires_at > statement_timestamp()`, and `media_access_permitted(..., 'upload')` is true.
  - `SELECT`: confirmed objects within caller's org/branch/role scope (`id-verification-temp` restricted to Org Admin); held `purge_queued` objects readable by Org Admin only.
  - `UPDATE`: denied for all `authenticated` users on AMS buckets.
  - `DELETE`: only the requester cancelling their own `pending` upload; confirmed objects are deleted asynchronously via `ams_private.storage_purge_queue` by the service-role purge worker.
  - `anon`: denied via restrictive policy.
- **Automatic Purge Queueing (`ams_private.storage_purge_queue`):**
  - `consent_evidence_command('verify_and_purge_id')` queues the verified ID object with `reason = 'verified_id_purge'` (or `status = 'held'` if an investigation hold is active on `evidence_files`).
  - `consent_evidence_command('approve_photo_replacement')` queues the superseded photo with `reason = 'photo_replaced'` (unless under investigation hold).
  - `consent_evidence_command('place_evidence_hold')` / `('release_evidence_hold')` automatically synchronizes `storage_purge_queue.status` between `'queued'` and `'held'`.
- **Evidence Reference Guard:** Passing a canonical `athlete-photos/...` or `id-verification-temp/...` `file_ref` to `consent_evidence_command('register_evidence' | 'request_photo_replacement')` requires that the object is `status = 'confirmed'` for the exact `(organization_id, athlete_id, bucket_id)`; unconfirmed or cross-org refs fail with `PT422 media_reference_invalid`.

---

## 2. `public.storage_media_command(payload jsonb)` {#storage-media-command}

### `prepare_upload`
Request:
```json
{
  "operation": "prepare_upload",
  "organization_id": "<uuid>",
  "athlete_id": "<uuid>",
  "purpose": "profile_photo | photo_replacement | consent_form | assent_form | school_id | government_id",
  "mime_type": "image/jpeg | image/png | image/webp | application/pdf",
  "size_bytes": 204800,
  "bucket": "athlete-photos (optional; validated against purpose if supplied)"
}
```
Response:
```json
{
  "storage_object_id": "<uuid>",
  "bucket": "athlete-photos",
  "object_path": "<org_id>/<athlete_id>/<purpose>/<storage_object_id>.jpg",
  "file_ref": "athlete-photos/<org_id>/<athlete_id>/<purpose>/<storage_object_id>.jpg",
  "purpose": "profile_photo",
  "mime_type": "image/jpeg",
  "max_size_bytes": 5242880,
  "upload_expires_at": "2026-12-23T12:15:00Z",
  "upsert": false,
  "status": "pending"
}
```
Errors: `PT422` (`validation_failed`, `invalid_purpose`, `mime_type_not_allowed`, `file_too_large`), `PT403` (`forbidden`).

### `confirm_upload`
Call immediately after `supabase.storage.from(bucket).upload(object_path, file, { upsert: false })` succeeds. On Supabase, verifies the uploaded object exists in `storage.objects` and matches the issued MIME type & size limit.

Request:
```json
{ "operation": "confirm_upload", "storage_object_id": "<uuid>" }
```
Response:
```json
{
  "storage_object_id": "<uuid>",
  "bucket": "athlete-photos",
  "object_path": "<org_id>/<athlete_id>/<purpose>/<storage_object_id>.jpg",
  "file_ref": "athlete-photos/...",
  "status": "confirmed",
  "stored_size_bytes": 204800,
  "already_confirmed": false
}
```
Errors: `PT404` (`not_found`), `PT403` (`forbidden`), `PT409` (`conflict`, `object_not_uploaded`), `PT410` (`upload_window_expired`), `PT422` (`stored_object_mismatch`).

### `list_athlete_media`
Request:
```json
{ "operation": "list_athlete_media", "organization_id": "<uuid>", "athlete_id": "<uuid>" }
```
Response:
```json
{
  "organization_id": "<uuid>",
  "athlete_id": "<uuid>",
  "media": [
    {
      "storage_object_id": "<uuid>",
      "bucket": "athlete-photos",
      "object_path": "...",
      "file_ref": "...",
      "purpose": "profile_photo",
      "mime_type": "image/jpeg",
      "size_bytes": 204800,
      "status": "confirmed",
      "evidence_file_id": "<uuid|null>",
      "is_current": true,
      "hold_active": false,
      "purge_status": null,
      "purge_reason": null,
      "requested_at": "...",
      "confirmed_at": "..."
    }
  ]
}
```
Non-admin staff never receive `id-verification-temp` entries or held `purge_queued` entries.

### `queue_purge` (Org Admin only)
Request:
```json
{ "operation": "queue_purge", "storage_object_id": "<uuid>", "reason": "manual" }
```
Response:
```json
{ "queue_id": 1, "storage_object_id": "<uuid>", "status": "queued", "reason": "manual", "already_queued": false }
```
Errors: `PT403` (`forbidden`), `PT404` (`not_found`), `PT409` (`investigation_hold_active`, `media_in_use`).

---

## 3. Suppression-Enforced Structured Export Payloads (`19.2`) {#structured-exports}

Both export operations return a uniform structured payload ready for binary PDF (`jsPDF` / `pdf-lib`) and Excel (`xlsx`) generation, and write an immutable `report_exported` row to `ams_private.audit_logs` (protected by `lock_audit_logs` trigger rejecting `UPDATE`/`DELETE`/`TRUNCATE` with `PT409 audit_log_immutable`).

### Exact Suppression Labels (Never Raw Counts or Zeros)
- **Primary suppression** (`n < minimum_contributors`): exact string **`"Insufficient sample"`**
- **Complementary suppression** (subtraction protection): exact string **`"Withheld"`**

### A. `public.report_export_command` — `export_report`
Request:
```json
{
  "operation": "export_report",
  "enrolment_id": "<uuid>",
  "template_id": "<uuid (optional)>",
  "sections": ["profile", "assessments", "benchmarks", "development_plan", "recovery_summary"],
  "format": "pdf | xlsx",
  "minimum_contributors": 10
}
```
Response:
```json
{
  "report_kind": "athlete_report",
  "export_id": "<uuid>",
  "format": "pdf",
  "mime_type": "application/pdf",
  "file_name": "athlete-report-AMS-0001.pdf",
  "title": "S2 Complete Template",
  "subtitle": "Hanna Bekele · S2 Club Alpha · S2 Bole",
  "generated_at": "2026-12-23T12:00:00Z",
  "expires_at": "2026-12-24T12:00:00Z",
  "release_version": null,
  "template_id": "<uuid|null>",
  "template_name": "S2 Complete Template",
  "methodology_note": "Includes only verified, non-reversed results...",
  "minimum_contributors": 10,
  "suppression_labels": { "primary": "Insufficient sample", "complementary": "Withheld" },
  "headers": ["Date", "Protocol", "Metric", "Method", "Value", "Unit"],
  "rows": [["2026-09-10", "sprint_30m_splits", "split_30m_s", "timing_gate", 4.45, "s"]],
  "tables": [
    { "key": "assessments", "title": "Assessment results", "headers": [...], "rows": [...] },
    { "key": "benchmarks", "title": "Peer comparison", "headers": ["Protocol","Metric","Method","Unit","Athlete latest","Peer cohort size","Peer median"], "rows": [[..., "Insufficient sample", "Insufficient sample"]] },
    { "key": "development_plan", "title": "Development plan", "headers": ["Field","Value"], "rows": [...] }
  ],
  "summary_metrics": [
    { "key": "ams_number", "label": "AMS number", "value": "AMS-0001", "unit": null },
    { "key": "assessments_recorded", "label": "Verified results", "value": 1, "unit": null }
  ],
  "included_sections": ["profile", "assessments", "benchmarks", "development_plan"],
  "omitted_sections": ["recovery_summary"],
  "contains_recovery": false
}
```
- When caller lacks `view_restricted_recovery`, `"recovery_summary"` is stripped into `omitted_sections`, absent from `tables`, and `contains_recovery = false`.

### B. `public.cycle_report_command` — `export_release` (AAL2 Programme Lead / SysAdmin)
Request (supply either `release_id`, or `cycle_id` + optional `protocol_version_id` to export the latest active release):
```json
{
  "operation": "export_release",
  "release_id": "<uuid (or omit and pass cycle_id)>",
  "cycle_id": "<uuid (optional if release_id provided)>",
  "format": "pdf | xlsx"
}
```
Response:
```json
{
  "report_kind": "cycle_release",
  "format": "xlsx",
  "mime_type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "file_name": "cycle-report-12345678-v1.0.xlsx",
  "title": "Programme Cycle Report: S2 Export Cycle",
  "subtitle": "30m Sprint Splits · split_30m_s (s) · Baseline 2026-09-01 to 2026-09-30 · Retest 2026-11-01 to 2026-11-30",
  "generated_at": "2026-12-23T12:00:00Z",
  "release_id": "<uuid>",
  "release_version": "v1.0",
  "release_number": 1,
  "release_status": "released",
  "supersedes_release_id": null,
  "replacement_reason": null,
  "approved_at": "2026-12-23T11:58:00Z",
  "approval_note": "S2 official v1.0 release",
  "has_post_release_corrections": false,
  "correction_notice": null,
  "programme_id": "<uuid>",
  "cycle_id": "<uuid>",
  "protocol_version_id": "<uuid>",
  "methodology_note": "Aggregates use only finalized, report-eligible results...",
  "minimum_contributors": 10,
  "suppression_labels": { "primary": "Insufficient sample", "complementary": "Withheld" },
  "headers": ["District","Eligible athletes","Baseline athletes","Baseline median","Paired athletes","Paired baseline median","Retest median","Median improvement","Mean improvement"],
  "rows": [
    ["Bole", 10, 10, 4.6, "Insufficient sample", "Insufficient sample", "Insufficient sample", "Insufficient sample", "Insufficient sample"],
    ["Kirkos", 12, 12, 4.5, 12, 4.5, 4.2, 0.3, 0.3],
    ["Yeka", 11, 11, 4.55, "Withheld", "Withheld", "Withheld", "Withheld", "Withheld"]
  ],
  "tables": [
    { "key": "districts", "title": "District coverage and paired change", "headers": [...], "rows": [...] },
    { "key": "organizations", "title": "Organization coverage", "headers": ["Organization","Status","Eligible athletes","Completed baseline","Paired athletes","Retest gap"], "rows": [...] }
  ],
  "summary_metrics": [
    { "key": "eligible", "label": "Eligible athletes", "value": 33, "unit": null },
    { "key": "completed", "label": "Completed baseline", "value": 33, "unit": null },
    { "key": "paired", "label": "Paired athletes", "value": 32, "unit": null }
  ],
  "omitted_sections": ["individual_athlete_records"]
}
```
- Rejects any `athlete_id` / `include_identities` parameters or cross-programme requests with `PT403`.
- Audit metadata written to `ams_private.audit_logs` (`event_type = 'report_exported'`): `format`, `template` (`'cycle_release'` or template name), `cycle_id` / `enrolment_id`, `release_id`, `release_version`, `minimum_contributors`, `actor_id`.
