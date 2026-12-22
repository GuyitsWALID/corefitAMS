# Backend delivery

See [handoff](../../../TECHNICAL-HANDOFF.md). Section 10 is deferred to Phase 2. Retain evidence from the original workspace checkpoints.

## 1. Foundation and environment checks

[Acceptance checks](../verify-01-foundation/tasks.md)

- [x] 1.1 Verify workspace payloads for zero, one and multiple assignments. (P07, P78)
- [x] 1.2 Keep calendar days stable in storage and return localized protocol content. (P50, P51)
- [ ] 1.3 Isolate auth, databases, storage, secrets and test notification targets. (P76)

## 2. Staff access integration

[Acceptance checks](../verify-02-access/tasks.md)

- [x] 2.1 Require platform second factor and revoke expired sessions across devices. (P52, P53, P54)
- [x] 2.2 Verify active scope and second factor before granting a workspace. (P55, P80)
- [x] 2.3 Connect trusted sending, day-three reminders and atomic acceptance. (P67)
- [x] 2.4 Queue scoped notifications with retries, deduplication and cancellation. (P40, P41)
- [x] 2.5 Define platform assignment discovery and verify authenticator assurance server-side. (P52, P53)
- [x] 2.6 Bind invitation issuance and management to the server-verified issuer matrix. (P23, P67, P80)
- [x] 2.7 Wrap private acceptance behind a checked public boundary and provide request and response fixtures. (P67)
- [x] 2.8 Connect a trusted test sender and scheduler with one reminder per active link. (P40, P41, P67)

## 3. Organizations and staff

[Acceptance checks](../deliver-03-organizations/tasks.md)

- [x] 3.1 Provision one organization and first-admin invitation atomically. (P09, P10)
- [x] 3.2 Persist essential fields and progress independently of optional settings. (P11, P58, P59)
- [x] 3.3 Enforce one primary branch, team-site constraints and bounded overrides. (P14, P23, P45)
- [x] 3.4 Persist per-workspace preferences and recheck every widget query. (P56, P57)

## 4. Athlete registry and transfer

[Acceptance checks](../deliver-04-registry/tasks.md)

- [x] 4.1 Resolve authorized AMS numbers and QR references without exposing another roster. (P01, P15, P17)
- [x] 4.2 Handle concurrent registration, duplicate checks and independent merge reversal. (P12, P16, P18, P19)
- [x] 4.3 Version consent and assent, release evidence holds and purge verified IDs. (P42, P43, P71)
- [x] 4.4 Bind grants to enrolments and apply original assessment dates to delayed verification. (P13, P44, P46, P47, P69, P83)
- [x] 4.5 Validate identity, authorization and scope per row and persist retry receipts. (P60, P61, P62)
- [x] 4.6 Stage imports and bind independent reversals to immutable reviewed revisions. (P63, P64, P65, P66)

## 5. Assessment library and scoring

[Acceptance checks](../deliver-05-protocols/tasks.md)

- [x] 5.1 Seed sourced drafts idempotently and lock published versions. (P02, P24, P74)
- [x] 5.2 Compute versioned metrics with source attempt references. (P03, P25, P26)
- [x] 5.3 Separate validity, comparability and standardized reporting eligibility. (P73)
- [x] 5.4 Assign designated tests to windows and notify participating administrators. (P75, P20)

## 6. Assessment events and offline capture

[Acceptance checks](../deliver-06-events/tasks.md)

- [x] 6.1 Pin protocol versions and enforce roster and event integrity. (P08, P27)
- [x] 6.2 Revalidate assignment, consent and restrictions on sync with replay protection. (P28, P78, P81)
- [x] 6.3 Separate stable capture IDs from ordinals and preserve linked readings. (P82)
- [x] 6.4 Lock finalization, invalidate stale confirmations and audit independent corrections. (P04, P29)

## 7. Development and recovery

[Acceptance checks](../deliver-07-development/tasks.md)

- [x] 7.1 Link each objective to its baseline revision, metric, coach and period. (P05, P30, P35)
- [x] 7.2 Enforce episode-specific restrictions and separate clearance authority. (P31, P32, P34, P68)
- [x] 7.3 Select compatible pre-injury results and preserve reference revisions. (P33)
- [x] 7.4 Version standards and enforce cohort quality and comparison scope. (P36, P37)

## 8. Programme reports and release

[Acceptance checks](../deliver-08-reporting/tasks.md)

- [x] 8.1 Freeze baseline district, eligibility inputs and selected revisions and deduplicate city pairs. (P06, P20, P21, P22, P84)
- [x] 8.2 Produce PDF and Excel from authorized data and recheck download scope. (P38, P39)
- [x] 8.3 Apply the ten-athlete floor per statistic and suppress reconstructable totals. (P72)
- [x] 8.4 Record release approval, frozen inputs and replacement versions. (P84)

## 9. Release readiness

[Acceptance checks](../verify-09-verification/tasks.md)

- [x] 9.1 Schedule category-specific cleanup, temporary file removal and permanent purge. (P48, P49, P70)
- [x] 9.2 Measure concurrent station writes and import load using operational identifiers only. (P07, P50, P51, P78)
- [x] 9.3 Automate migrations, backup verification, monitoring and rollback checks. (P76, P77)

## 10. Later athlete experience

[Acceptance checks](../deliver-phase2-athlete/tasks.md)

- [x] 10.1 Bind the authorized person to each athlete and revoke obsolete grants. (P79)

## 11. Programme Lead checkpoint 1 — audit

- [x] 11.1 Classify first-run data, research, fixtures and unknowns on a clean replay.
- [x] 11.2 Trace public wrappers, role checks, writes and response shapes through reporting.
- [x] 11.3 Run local checks, probe authorization and document gaps for joint review.

## 12. Checkpoint 2 — persistence and access

- [x] 12.1 Remove implicit programme creation and selection. Verify empty, single and multiple assignment states after reconnect.
- [x] 12.2 Require active AAL2 programme access on every resource path. Deny individual analytics to Programme Leads and regression-test the other five roles.

## 13. Checkpoint 3 — shared standards

- [x] 13.1 Support blank drafts and explicit template selection. Preserve existing work and verify draft round trips.
- [x] 13.2 Record government approval, lock published definitions and fork revisions. Exclude local copies from shared requirements.
- [x] 13.3 Bind shared edits and publication to the reviewed draft revision. Reject stale writes and preserve successful publication retries.

## 14. Checkpoint 4 — cycle configuration

- [x] 14.1 Bind eligible cohorts, enrolled organizations and baseline/retest windows to one authorized programme.
- [x] 14.2 Pin exact approved versions and required/optional flags. Validate dates and membership before atomic activation.

## 15. Checkpoint 5 — delivery and measurement

- [x] 15.1 Queue deduplicated notices for eligible admins on activation and restrict reads to recipients. Verify delivery separately.
- [x] 15.2 Carry requirements into coach events and validated measurements. Test offline retries, consent, corrections and finalization permissions.

## 16. Checkpoint 6 — aggregate reports

- [x] 16.1 Derive coverage and compatible pairs from eligible records and pinned versions. Verify attribution, exclusions and empty results.
- [x] 16.2 Apply primary and complementary suppression across reads and exports. Verify authorized, audited release and replacement.

## 17. Checkpoint 7 — acceptance

- [ ] 17.1 Replay clean sign-in through released aggregates using isolated fixtures and persisted IDs.
- [ ] 17.2 Test forged IDs, expired grants, cross-scope reads and writes, identity disclosure and small groups. Run full workspace and strict OpenSpec checks.

## Evidence

- 16.1–16.2 Migration `20261213005200_cycle_aggregate_reports.sql` adds immutable RLS-enabled `ams_private.cycle_report_releases` and strictly aggregate-only `public.cycle_report_command(jsonb)` (`monitor_cycle`, `preview_release`, `approve_release`, `list_releases`, `get_release`). Passed `python checks/workspace.py` on disposable PostgreSQL (`cycle_aggregate_reports.sql`, `races.py`, and TypeScript workspace contract). Verified genuine empty cycle state, exact pinned-version and method-compatible derivation, exclusion of incompatible methods/historical imports/unfinalized events with aggregate exception counts, mid-cycle Bole-to-Yeka baseline district attribution with 1-pair-per-athlete citywide deduplication, primary (`<10` and `<12`) and complementary suppression withholding reconstructable districts/organizations, `PT403` rejection of `athlete_id`/`include_identities`/cross-programme/non-lead calls, audited immutable `v1.0` release, post-release source correction flagging (`has_post_release_corrections`), and superseding `v1.1` replacement preserving `v1.0` intact. [Checkpoint 6 contract](programme-lead-audit.md#checkpoint-6-aggregate-reports). Checkpoint 7 remains open.

- 15.1–15.2 Migration `20261213005100_cycle_delivery_measurement.sql` queues deduplicated mandatory (`administrative`) `staff_notices` on `activate_cycle` (`in_app` delivered + `email` pending for separate worker delivery), adds scoped `list_org_cycles`/`get_org_cycle` to `public.programme_cycle_command`, binds `cycle_id`/`cycle_window_id` into `assessment_events` (enforcing window dates, exact pinned approved shared versions, and cohort eligibility), and persists `protocol_version_id` + `cycle_id` onto `performance_results` across finalization and two-person independent corrections. Passed `python checks/workspace.py` on disposable PostgreSQL (`cycle_delivery_measurement.sql`, `races.py`, and TypeScript workspace contract). Verified mandatory notice delivery despite optional opt-out, zero notices for non-participating orgs and retries, separate worker email delivery, cross-org `PT403`, local-copy `PT422 protocol_not_in_cycle`, out-of-cohort `PT422`, consent/restriction blocks, idempotent sync/capture retries, Performance Coach finalization denial, and lineage-preserving two-person corrections. [Checkpoint 5 contract](programme-lead-audit.md#checkpoint-5-delivery-measurement). Checkpoints 6–7 remain open.

- 14.1–14.2 Migration `20261213005000_assessment_cycles.sql` adds `ams_private.assessment_cycles`, `ams_private.assessment_cycle_organizations`, `ams_private.assessment_cycle_requirements` (all RLS-enabled, revoked from web roles, child-table guard triggers for active cycles) and `public.programme_cycle_command(jsonb)`. Passed `python checks/workspace.py` on disposable PostgreSQL (SQL suites, competing-client `races.py`, and TypeScript workspace contract). `assessment_cycles.sql` verifies privilege hygiene, genuine empty `list_cycles`, AAL1/non-lead/cross-programme `PT403`, multi-programme selection `PT422`, enrolled vs non-enrolled org rejection, sport/age-group/date ordering validation, rejection of drafts/templates/local copies, pinning of approved shared versions with required/optional flags, `draft_revision` increment and stale `PT409 draft_changed`, atomic activation materializing published Baseline + Retest `programme_windows` and `programme_window_tests` with zero notices queued, and idempotent retry by `request_id`. `races.py` (`exercise_cycle_race`) verified two competing PostgreSQL clients blocking on the `FOR UPDATE` cycle lock while a winning edit held it uncommitted, both returning `PT409 draft_changed` after commit with zero windows created. [Checkpoint 4 contract](programme-lead-audit.md#checkpoint-4-assessment-cycles). Checkpoints 5–7 remain open.

- 13.3 Migration 20261213004900 checks the numeric revision under the shared version row lock. Passed `python checks/workspace.py` including disposable PostgreSQL and the TypeScript workspace contract. In `races.py` both stale clients waited on locks until the winning editor committed. Edit and publish each returned PT409 draft_changed. The winning definition remained a draft at revision 2 with no approval or publication metadata. `shared_authoring.sql` covers missing and incorrectly typed revisions, edit increment, published retry, new version reset and unchanged local publication. Reviewed the RPC changes against 0048. Browser integration remains a joint check.

- 13.1–13.2 Passed `python checks/workspace.py` with disposable PostgreSQL and TypeScript workspace contract. Migration 20261213004800 keeps existing IDs and classifies only pristine, unreferenced research seeds as templates. `shared_upgrade.sql` exercises reviewer flags, unflagged edits and earlier publication before rolling back the upgrade fixture. `shared_authoring.sql` verifies clean catalogue and draft counts, all four templates, full draft retrieval and edits, metric validation, AAL2 and revoked access, immutable approval and version history, fresh revisions, and local copy rejection versus shared version acceptance in a window. Reviewed private grants and publication retry behavior. [Checkpoint 3 interface](programme-lead-audit.md#checkpoint-3-shared-authoring) records the frontend contract and remaining limits. Checkpoints 4–7 remain open.

- 12.1–12.2 Migration 20261213004700 and [checkpoint 2 interfaces](programme-lead-audit.md#checkpoint-2-interface-changes). Passed `python supabase/tests/run.py` and final `python checks/workspace.py` with disposable PostgreSQL, synthetic Auth and the TypeScript workspace contract. programme_access.sql verifies a fresh session, AAL2, zero/one/two grants, revocation, inactive programme, selected versus actual owner on windows, cycles, snapshots, privacy and releases, and private function grants. Replayed lead, branch, head/performance coach, governance, window, release and export tests including six named/masked denials, announcement replay, multi-role export denial and successful release replacement. Reviewed stale scope and implicit grant paths. Provider reconnect and hosted delivery remain untested. Checkpoints 3–7 remain open.

- 11.1–11.3 [Programme Lead audit](programme-lead-audit.md) records the clean replay, authenticated probes, workspace checks and interface gaps at 5f7096a. Joint review precedes checkpoint 2.

- 1.1–1.3 local checks. Passed `python supabase/tests/run.py` and `python checks/workspace.py` with zero, exact one (contracts/staff-access.json) and multiple grants. Tested PostgreSQL date storage around Pagume 6 and New Year in three time zones with English, Amharic and fallback content. Reviewed invoker access and removed inherited libpq overrides. Calendar conversion is a client/integration check. Owner decision (2026-12-15): skip Docker local stack, treat linked `corefitAMS` (`dmqzffoqxztgvtjeaygl`, `eu-west-1`) as the sole active `production` database (`supabase/environments.json`, `supabase/scripts/target.py`, `supabase/tests/target_test.py`) with seeds blocked, and defer staging + cross-environment isolation testing (`supabase/tests/isolation.py`) until backend build completes. 1.3 stays open until staging and isolation checks run.

- 2.1, 2.2, 2.5. Passed `python supabase/tests/run.py` and `python checks/workspace.py`. Upgraded populated foundation, verified role discovery against the programme fixture, restrictive organization policy, enrolled TOTP plus AAL2, invalid AMR, expiry, deleted session, revoked role and scoped denials. Reviewed grants and moved the generated payload to the upgraded schema. Local server checks use synthetic auth.sessions, auth.jwt() and auth.mfa_factors. 2.1 remains open for actual multi-device Auth invalidation and provider claim verification.

- 2.6–2.7. Passed `python supabase/tests/run.py`, `python checks/workspace.py` and `deno test --no-config --cached-only supabase/tests/endpoint_test.ts` (2 tests). Verified the five shared fixtures with intercepted HTTP and SQL tests. Reviewed session forwarding, restricted grants, scope, platform MFA, programme denial, conflicting receipt reuse, issuer revocation, stale links and sanitized errors. Two independent psql clients demonstrably waited on locks for accept vs accept and accept vs revoke. Exactly one transition won. Lost-response retries created no extra assignment. No live gateway or Auth provider used. See supabase/README.md for the limited action vocabulary, private delivery material and remaining provider checks.

- 2.3 and 2.8. Passed `python supabase/tests/run.py` and `python checks/workspace.py`. Local scheduler plus restricted example.invalid sink exercised queued initial mail, failure, delayed retry, successful delivery, early and duplicate reminder rejection, 72-hour eligibility, cancellation, expiry cleanup and acceptance races. Reviewed worker grants, locking and secret lifetime. 2.8 covers the test sender only. 2.3 remains open for an approved real sender and scheduled runtime.

- 2.4. Passed `python supabase/tests/run.py`, `python checks/workspace.py`, and `deno test --no-config --cached-only supabase/tests/endpoint_test.ts`. Reviewed BACKEND.md Notifications and P40–41. Tested internal organization queue deduplication by occurrence, recipient and channel, mandatory vs optional preferences, push opt-in, retry delay, cancellation, read state, isolation and revocation before delivery and history access. Opaque target links still require independent authorization by their destination. No public preference contract, digest renderer, browser push or mail provider was assumed.

- 1.3, 2.1, 2.3 live verification (`dmqzffoqxztgvtjeaygl`). Deployed `staff-invitations` Edge Function (`supabase functions deploy staff-invitations --use-api`) and passed `python supabase/tests/live_access_check.py` (25/25 checks, all temporary synthetic rows/users cleaned up). Verified live Auth settings (`email=true`, `phone=false`, `anonymous_users=false`, `mailer_autoconfirm=false`), foreign API key rejection, anonymous RPC denial, forged JWT denial, and private schema isolation. Closed 2.1 with real multi-device Auth sessions, real TOTP enrollment/challenge/verify to AAL2 (`mfa_required` at AAL1, `system_administrator` at AAL2), and real global sign-out immediately revoking both devices (401/401). Verified deployed `staff-invitations` issue, list, resend, wrong-account and superseded-link rejection, atomic accept, duplicate-accept rejection, revoke, and live `invitation_jobs` (`initial` + `reminder`) queueing and cancellation. 1.3 stays open for post-build staging + cross-environment isolation.

- 2.3 live delivery worker & scheduler (`dmqzffoqxztgvtjeaygl`). Added `20261213000900_delivery_worker_rpc.sql` (service-role-only `worker_claim_invitation_notice` with row lease and `worker_finish_invitation_notice`) and deployed `supabase/functions/invitation-delivery/index.ts` (Resend API with `Idempotency-Key: <invitation_id>:<kind>`, `x-worker-secret` auth). Passed `python supabase/tests/run.py`, `deno test --no-config --cached-only supabase/tests/endpoint_test.ts supabase/tests/delivery_worker_test.ts` (6/6), and `python checks/workspace.py`. Set `RESEND_API_KEY` (verified sending-only scope), `INVITATION_FROM_EMAIL`, `DELIVERY_WORKER_SECRET` (synced with Supabase Vault `delivery_worker_secret`), and `APP_BASE_URL` on `dmqzffoqxztgvtjeaygl`. Enabled `pg_cron` and `pg_net` and scheduled `corefit_invitation_delivery` (`*/2 * * * *`). Verified live worker rejects unauthorized callers (401), succeeds with Vault secret (200 `{"claimed":0,"sent":0,"failed":0}`), and RPC execute grants are restricted to `service_role` only. Note: while using `onboarding@resend.dev`, Resend only delivers to the Resend account owner's email until a custom domain is verified.

- 3.1. Added `20261213001000_org_provisioning.sql` and `supabase/tests/organizations.sql`. Passed `python supabase/tests/run.py`, `python checks/workspace.py`, and `openspec validate deliver-backend-track --strict`. Verified public application submission (`submit_organization_application`), system-administrator AAL2-gated provisioning (`organization_provisioning_command` for `create_direct`, `approve_application`, `decline_application`, `list_applications`), shared `provision_organization_core` creating one organization, default branch, default site and pending first-admin invitation atomically, idempotent replays with zero duplicates, conflict rejection on mismatched retries, zero access for pending applications and unaccepted invitations, and strict cross-organization isolation after both admins accept (P09, P10).

- 3.2. Added `20261213001100_org_setup_progress.sql` and `supabase/tests/setup_progress.sql`. Passed `python supabase/tests/run.py`, `python checks/workspace.py`, and `openspec validate deliver-backend-track --strict`. Verified derived onboarding checklist from saved organization rows, in-place default branch/site rename on repeated confirmation without duplication across resumes, independent optional coaching preferences, football-only launch enforcement via `sports_catalog` + trigger + RPC (`sport_unavailable` on direct API attempts for non-football sports while enabling football for both gyms and academies), and strict cross-organization and non-admin denial (P11, P58, P59).

- 3.3. Added `20261213001200_branches_and_overrides.sql` and `supabase/tests/branches_overrides.sql`. Passed `python supabase/tests/run.py`, `python checks/workspace.py`, and `openspec validate deliver-backend-track --strict`. Verified fixed `role_templates`, bounded action overrides (`staff_permission_command`) rejecting platform and out-of-template grants with `assignment_override_audit`, immediate effect of grant and reset on `can_act`, cross-branch `team_sites` with same-org branch/site enforcement, `enrolments` + `enrolment_branches` with `one_active_primary_branch` unique index and deferred zero-primary trigger, default branch auto-assignment, atomic internal primary-branch switch without transfer preserving dated history, and `independent_approver` guard (P14, P23, P45).

- 3.4. Added `20261213001300_workspace_preferences.sql` and `supabase/tests/workspace_preferences.sql`. Passed `python supabase/tests/run.py`, `python checks/workspace.py`, `deno test --no-config --cached-only supabase/tests/endpoint_test.ts supabase/tests/delivery_worker_test.ts` (6/6), and `openspec validate deliver-backend-track --strict`. Verified per-user/per-workspace (`organization_id` or `'platform'`) preference persistence without storing athlete data, combined-assignment org workspace without role switching (Bole manager + Yeka U16 coach), rejection of unpermitted widgets and cross-branch `coverage` queries, isolation from other users and workspaces, revocation stripping revoked widgets, falling back landing page to `dashboard`, setting `scope_selection_required` and failing closed on revoked preferred scope rather than expanding to all teams, and reset restoring only currently permitted defaults (P56, P57).

- Stage 3 review & live migration (`dmqzffoqxztgvtjeaygl`). Added `20261213001400_stage3_review_fixes.sql` to revoke `execute` on all Stage 3 `ams_private` helpers/triggers from web roles, add `multi_sport_provider` to `org_type` (Decision Log / UI alignment), remove the duplicate manual `'issue'` audit event in `provision_organization_core` (already logged by `invitation_issued` trigger) while using `role_templates` defaults (`register_athletes` included), and make `switch_primary_branch` idempotent on same-branch calls. Passed `python supabase/tests/run.py`, `python checks/workspace.py`, `python supabase/tests/target_test.py` (6/6), `deno test` (6/6), and `openspec validate deliver-backend-track --strict`. Applied migrations `20261213001000`–`20261213001400` to `corefitAMS`.

- 4.1. Added `20261213001500_athlete_registry.sql` and `supabase/tests/athlete_registry.sql`. Passed `python supabase/tests/run.py`, `python checks/workspace.py`, and `openspec validate deliver-backend-track --strict`. Verified three-part name + DOB + photo/org-admin-exception enforcement (`athlete_registry_command`), coach blocked from self-approving photo exceptions, branch/team-scoped `list_roster`, and private AMS number / hashed QR resolution returning full permitted details only within authorized roster and opaque `match_requires_review` (zero names, photos, DOB, or orgs) across branches or organizations (P01, P15, P17).

- 4.2. Added `20261213001600_identity_resolution_merges.sql` and `supabase/tests/identity_merges.sql`. Passed `python supabase/tests/run.py`, `python checks/workspace.py`, and `openspec validate deliver-backend-track --strict`. Verified advisory-locked concurrent registration + `registration_receipts` idempotency, automated routine verification, spelling-variant and same-name duplicate flagging into provisional enrolments with no permanent AMS number, provisional attempts preserved once upon `resolve_link_existing` or `resolve_confirm_new`, disputed escalation requiring System Administrator AAL2, and two-person independent merge and independent reversal (`athlete_merges` + `athlete_merge_links`) rejecting self-approval and restoring original links losslessly (P12, P16, P18, P19).

- 4.3. Added `20261213001700_consent_evidence_lifecycle.sql` and `supabase/tests/consent_evidence.sql`. Passed `python supabase/tests/run.py`, `python checks/workspace.py`, and `openspec validate deliver-backend-track --strict`. Verified append-only versioned `consent_records` per purpose (`in_person_guardian` and `adult_athlete_self` only), declining `optional_media` leaving `assessment` allowed, withdrawing `assessment` immediately blocking assessment while retaining history, pending/rejected photo replacements leaving `athletes.photo_ref` unchanged, approved replacement respecting active investigation holds and queueing deletion on hold release, and `verify_and_purge_id` clearing `file_ref` for both `school_id` and `government_id` while retaining verification metadata (P42, P43, P71).

- 4.4. Added `20261213001800_transfers_and_history_grants.sql` and `supabase/tests/transfers_history.sql`. Passed `python supabase/tests/run.py`, `python checks/workspace.py`, and `openspec validate deliver-backend-track --strict`. Verified configurable 72h `platform_settings.transfer_response_hours`, `cross_org_sharing` consent prerequisite before requesting or approving transfers, single 24h and 48h reminders and 72h escalation via `process_transfer_timers` (silence never grants access), AAL2 System Admin approval closing only the departing enrolment while keeping concurrent Org B active, idempotent approval replay, enrolment-bound `history_grants` exposing verified A and B history without private notes or post-transfer tests, P83 delayed verification applying original `assessment_date <= cutoff_at::date`, and `end_enrolment` expiring incoming grants immediately (P13, P44, P46, P47, P69, P83).

- 4.5. Added `20261213001900_guided_roster_import.sql` and `supabase/tests/roster_import.sql`. Passed `python supabase/tests/run.py`, `python checks/workspace.py`, and `openspec validate deliver-backend-track --strict`. Verified staged roster import (`roster_import_command`) supporting English and Amharic names and calendar metadata with zero athletes created during preview, per-row formula-injection rejection, unauthorized-branch rejection, within-file and registry duplicate flagging without exposing other rosters, incomplete row flagging for missing photo/consent, partial confirmation of ready rows only, persisted `roster_import_receipts` preventing duplicates on retry, zero `history_grants` created by imports, and independent row correction + revalidation (P60, P61, P62).

- 4.6. Added `20261213002000_historical_imports_reversals.sql` and `supabase/tests/historical_imports.sql`. Passed `python supabase/tests/run.py`, `python checks/workspace.py`, `python supabase/tests/target_test.py` (6/6), `deno test` (6/6), and `openspec validate deliver-backend-track --strict`. Verified staged historical assessment imports (`historical_import_command`) matching strictly within authorized roster, preserving unknown method without inference, rejecting invalid dates/values/units, batch approving ready rows only while leaving flagged/unmatched/invalid rows pending, preserving `evidence_verified` without upgrading unverified measurements, excluding imports from `report_eligible` by default, and two-person independent full/partial reversal bound to immutable `reviewed_revision` (rejecting self-approval and leaving unselected rows untouched) (P63, P64, P65, P66).

- 5.1. Added `20261213002100_protocol_library.sql` and `supabase/tests/protocol_library.sql`. Passed `python supabase/tests/run.py`, `python checks/workspace.py`, and `openspec validate deliver-backend-track --strict`. Verified idempotent research draft seeding (`seed_research_draft`) preserving reviewer edits, unpublished shared drafts hidden from organizations, immutable `guard_protocol_version` trigger rejecting edits/deletes on published versions and blocking `reporting_designated` on local/draft versions, `new_version` leaving published v1 intact, local duplication retaining `copied_from_version_id` provenance with cleared reporting designation, and rejection of unsupported scoring rules (P02, P24, P74).

- 5.2. Added `20261213002200_versioned_scoring.sql` and `supabase/tests/versioned_scoring.sql`. Passed `python supabase/tests/run.py`, `python checks/workspace.py`, and `openspec validate deliver-backend-track --strict`. Verified pinned published protocol sessions (`assessment_sessions`, `assessment_attempts`, `scored_outputs`), invalid/incomplete/deferred attempt reasons excluding faster invalid runs from scoring, `best_overall` returning `(1.85, 4.45)` + same-attempt `2.60` segment traced to run 2, `independent_best` returning `(1.82 from run 1, 4.45 from run 2)`, and `bilateral_asymmetry` leaving missing-side differences unavailable, computing `2 cm` for `(10, 12)` and `1 cm` after correction to `(11, 12)` while preserving prior scored revisions intact (P03, P25, P26).

- 5.3. Added `20261213002300_validation_eligibility.sql` and `supabase/tests/validation_eligibility.sql`. Passed `python supabase/tests/run.py`, `python checks/workspace.py`, and `openspec validate deliver-backend-track --strict`. Verified independent evaluation of `validity_status`, `method_compatible`, `comparability_series`, and `reporting_eligible` (`session_validations` + `protocol_validation_command`), out-of-range readings flagged as `suspicious_pending`, incompatible methods isolated into separate comparability series, and `review_outlier_exception` approving plausible outliers without ever overriding method incompatibility or material-deviation reporting exclusions (P73).

- 5.4. Added `20261213002400_programme_windows_notices.sql` and `supabase/tests/programme_windows.sql`. Passed `python supabase/tests/run.py`, `python checks/workspace.py`, `python supabase/tests/target_test.py` (6/6), `deno test` (6/6), and `openspec validate deliver-backend-track --strict`. Verified Programme Lead AAL2 window creation and designated-test assignment (`programme_window_command`), draft announcement rejection, idempotent scoped `staff_notices` delivery (`administrative` mandatory for required windows, `optional` for optional templates, zero notices for non-participating organizations or retries), new administrators reading `list_releases` without receiving an old alert backlog, and P20 `satisfies_window_test` rejecting local sprint copies while accepting compliant designated sessions (P75, P20).

- 6.1. Added `20261213002500_assessment_events.sql` and `supabase/tests/assessment_events.sql`. Passed `python supabase/tests/run.py`, `python checks/workspace.py`, and `openspec validate deliver-backend-track --strict`. Verified solo/group `assessment_events` with pinned published `protocol_versions`, shared `event_roster` attendance (`present` vs `absent`, counting present-but-deferred athletes toward attendance without counting toward test completion), station assignment enforcement rejecting unassigned coaches, independent per-station optimistic concurrency rejecting stale revisions while allowing concurrent station saves, and invalidating station confirmation on new edits (P08, P27).

- 6.2. Added `20261213002600_offline_sync_eligibility.sql` and `supabase/tests/offline_sync.sql`. Passed `python supabase/tests/run.py`, `python checks/workspace.py`, and `openspec validate deliver-backend-track --strict`. Verified scoped `prepare_offline_bundle` (roster, consent, active restrictions, instructions, `refreshed_at`), `sync_receipts` replay protection returning exact prior receipts on retry without duplicating writes, server-side revalidation rejecting revoked staff assignments, withdrawn `assessment` consent, and active `participation_restrictions` (while permitting `deferred` entries), and routing post-finalization syncs once to `late_sync_reviews` (P28, P78, P81).

- 6.3. Added `20261213002700_physical_attempt_captures.sql` and `supabase/tests/attempt_captures.sql`. Passed `python supabase/tests/run.py`, `python checks/workspace.py`, and `openspec validate deliver-backend-track --strict`. Verified stable `capture_id` separated from `display_ordinal` (`event_attempt_captures`), idempotent retry by `capture_id` with zero duplicates, linked splits preserved per capture, distinct equal-time runs colliding on `suggested_ordinal` flagged as `collision_pending`, transactional `resolve_collision` supporting both `separate_runs` (distinct ordinals within `attempt_limit`) and `same_run` (single agreed official capture + superseded duplicate), and `attempt_collision_audit` (P82).

- 6.4. Added `20261213002800_finalization_corrections.sql` and `supabase/tests/finalization_corrections.sql`. Passed `python supabase/tests/run.py`, `python checks/workspace.py`, `python supabase/tests/target_test.py` (6/6), `deno test` (6/6), and `openspec validate deliver-backend-track --strict`. Verified `confirm_station`, locked `finalize_event` rejecting station-only coaches, unconfirmed group stations without override, and blank override reasons, audited permitted override recording outstanding stations + idempotent `event_finalization_receipts` on retry, repeated late reconnects creating one `late_sync_reviews` row without altering official results, and two-person independent `result_corrections` (resolving target branch scope from `enrolment_branches`) rejecting self-approval and preserving earlier revisions intact (P04, P29).

- 7.1. Added `20261213002900_development_plans.sql` and `supabase/tests/development_plans.sql`. Passed `python supabase/tests/run.py`, `python checks/workspace.py`, and `openspec validate deliver-backend-track --strict`. Verified `development_plans`, multi-objective `development_objectives` linked to verified `performance_results` baselines, append-only `objective_reviews` rejecting incompatible measurement methods (timing_gate vs stopwatch), safe `null` percent change for missing/zero baselines, comparable progress series separated by `(protocol_code, metric_code, method)` without requiring benchmarks, and unassigned coach denial (P05, P30, P35).

- 7.2. Added `20261213003000_recovery_episodes_clearance.sql` and `supabase/tests/recovery_clearance.sql`. Passed `python supabase/tests/run.py`, `python checks/workspace.py`, and `openspec validate deliver-backend-track --strict`. Verified no `role_templates` default includes `record_clearance`, distinct `injury_episodes` with episode-linked `participation_restrictions` and conditional recovery protocols (`submax_jog` allowed while `sprint_20m` blocked and `handgrip_test` unaffected), operational `get_availability` concealing restricted episode details from Branch Manager and Performance Coach without `view_restricted_recovery`, recovery gap math (`3.85s`/`3.35s` vs `3.20s` -> `0.65s`/`0.15s` slower, `198cm` vs `210cm` -> `12cm` shorter, incompatible method -> `unavailable`), exceeding reference and `update_episode_review` never lifting restrictions, explicit `record_clearance` authority required for `recovery_clearances`, and clearing one episode lifting only its restrictions while leaving a second active episode restricted (P31, P32, P34, P68).

- 7.3. Added `20261213003100_recovery_references.sql` and `supabase/tests/recovery_references.sql`. Passed `python supabase/tests/run.py`, `python checks/workspace.py`, and `openspec validate deliver-backend-track --strict`. Verified `recovery_references` with immutability trigger (`protect_recovery_reference_history`), strictly pre-injury compatible filtering excluding incompatible methods (`hand_timed`), post-injury results, and reversed rows, exact P33 selection across 0 (`recovery_only`), 1–2 (`latest`, median omitted), and 4 results (`3.45, 3.32, 3.20, 3.28` -> `latest 3.28`, `best 3.20`, `median 3.28` of 3 most recent), explicit `confirm_recovery_baseline` authority with immediate revocation effect, mandatory `override_reason` when deviating from recommendation, preserved revision history, and confirmed reference remaining unchanged after later retests (P33, P34).

- 7.4. Added `20261213003200_standards_benchmarks.sql` and `supabase/tests/standards_benchmarks.sql`. Passed `python supabase/tests/run.py`, `python checks/workspace.py`, `python supabase/tests/target_test.py` (6/6), `deno test` (6/6), and `openspec validate deliver-backend-track --strict`. Verified versioned `reference_standards` with immutability trigger (`protect_published_standards`) gated to Programme Lead / System Administrator AAL2, `interpret_result` returning versioned band + `source_population` alongside raw measurement without overall talent ranking, preserving historical v1 band interpretations after v2 is published, withholding bands (`withheld`) for unvalidated populations or incompatible methods, and `peer_comparison` enforcing single-organization scope, compatible methods, age-at-testing filters, and the 10-athlete suppression floor without exposing individual athlete rows (P36, P37).

- 8.1. Added `20261213003300_programme_report_snapshots.sql` and `supabase/tests/programme_snapshots.sql`. Passed `python supabase/tests/run.py`, `python checks/workspace.py`, and `openspec validate deliver-backend-track --strict`. Verified `programme_cycles`, `programme_report_snapshots`, and immutable `programme_report_pairs` (`protect_frozen_report_pairs`), Bole-to-Yeka mid-cycle movement keeping Cycle 1 attributed to baseline district Bole and resetting Cycle 2 to Yeka, citywide 1-pair-per-athlete deduplication across dual enrolments, exclusion of athletes lacking active `assessment` consent or participating orgs, and citywide median improvement (`0.45`) computed directly from individual pairs rather than averaging district medians (P06, P20, P21, P22, P84).

- 8.2. Added `20261213003400_report_templates_exports.sql` and `supabase/tests/report_exports.sql`. Passed `python supabase/tests/run.py`, `python checks/workspace.py`, and `openspec validate deliver-backend-track --strict`. Verified `report_templates`, `report_exports`, and `report_export_downloads`, PDF and Excel (`xlsx`) manifest generation including only authorized sections, stripping `recovery_summary` into `omitted_sections` with zero recovery leakage in sections, `chart_sources`, or `hidden_cells` when recovery access is absent, denying download of a previously generated recovery PDF immediately after `view_restricted_recovery` is removed, and denying download of non-recovery exports after staff assignment revocation or cross-org access (P38, P39).

- 8.3. Added `20261213003500_government_reporting_privacy.sql` and `supabase/tests/government_privacy.sql`. Passed `python supabase/tests/run.py`, `python checks/workspace.py`, and `openspec validate deliver-backend-track --strict`. Verified per-statistic 10-athlete floor (`Bole` 10 baseline published while 9 paired primary-suppressed with `below_threshold`), automatic complementary suppression of the smallest remaining unsuppressed district (`Yeka` 11 paired -> `complementary_suppression`) so suppressed districts cannot be reconstructed from city totals, and `gov_report_query_log` overlapping-filter differencing protection suppressing a 10-athlete slice that differed by 2 athletes from an earlier 12-athlete slice (`overlapping_filter_differencing`) while permitting exact repeat queries (P72).

- 8.4. Added `20261213003600_programme_report_releases.sql` and `supabase/tests/programme_releases.sql`. Passed `python supabase/tests/run.py`, `python checks/workspace.py`, `python supabase/tests/target_test.py` (6/6), `deno test` (6/6), and `openspec validate deliver-backend-track --strict`. Verified `programme_report_releases` with immutability triggers (`protect_released_reports`, `protect_released_snapshots`), AAL2 `approve_release` freezing `frozen_inputs` (`pairs_sha256`) and privacy-evaluated `release_payload`, preserving v1 (`0.20` median improvement) unchanged after source score corrections, requiring a non-blank `replacement_reason` to supersede v1, and issuing v2 (`0.30` median improvement) linked via `supersedes_release_id` while transitioning v1 to `superseded` with its original payload intact (P84).

- 9.1. Added `20261213003700_retention_cleanup_purge.sql` and `supabase/tests/retention_purge.sql`. Passed `python supabase/tests/run.py`, `python checks/workspace.py`, and `openspec validate deliver-backend-track --strict`. Verified category-specific `retention_policies` (`verified_id_evidence`, `temp_export_files`, `expired_invitations`, `sync_receipts`, `soft_deleted_records`), `purge_queue` restoration before expiry and rejection (`PT410`) after permanent purge, Sysadmin AAL2 `run_cleanup` removing expired temporary `report_exports`, purging unheld verified ID `evidence_files` while preserving held evidence and held queue items, and logging non-PII counts in `purge_audit` (P48, P49, P70).

- 9.2. Added `20261213003800_operational_telemetry.sql`, `supabase/tests/operational_telemetry.sql`, and `supabase/tests/load_benchmark.py`. Passed `python supabase/tests/load_benchmark.py`, `python supabase/tests/run.py`, `python checks/workspace.py`, and `openspec validate deliver-backend-track --strict`. Verified `operational_metrics` rejecting PII keys (`PT422`) and recording operational UUIDs/latencies only, 100-row 2-org batch import (`202.17 ms`), and 40 concurrent 2-org station `sync_entry` calls across 8 parallel workers with exact replay retries producing 20 deduplicated entries and 20 receipts (`p50=415.01 ms`, `p95=550.40 ms`, `max=612.93 ms` including `psql` spawn overhead) with strict 2-org isolation (P07, P50, P51, P78).

- 9.3. Added `supabase/scripts/release_checks.py`. Passed `python supabase/scripts/release_checks.py` (`target_guard_ok=true`, `migrations_applied=38`, `ams_private_tables=88`, `rls_coverage_pct=100.0`, `rollback_rehearsal_verified=true`, `backup_restore_verified=true`, `dump_bytes=595293`) and `openspec validate deliver-backend-track --strict`. Verified automated target-guard promotion checks, atomic rollback leaving schema and sentinel rows intact after a failing upgrade, and isolated `pg_dump` backup + restore onto a second fresh cluster with matching 100% RLS coverage (P76, P77).

- 10.1. Added `20261213003900_athlete_access_bindings.sql` and `supabase/tests/athlete_access.sql`. Passed `python supabase/tests/run.py`, `python checks/workspace.py`, `python supabase/scripts/release_checks.py` (`migrations_applied=39`, `ams_private_tables=90`, `rls_coverage_pct=100.0`), `deno test` (6/6), and `openspec validate deliver-backend-track --strict`. Verified `athlete_access_requests` and `athlete_access_bindings` enforcing per-athlete sibling isolation, rejected requests granting zero access, turning 18 granting no automatic adult access, rejecting under-18 adult transition (`PT422`), and verified adult transition creating the `adult_athlete` binding while immediately revoking obsolete `guardian` bindings for the adult athlete without affecting younger sibling bindings (P79).

- Coach access follow-up (2.2, 4.1, 5.1, 6.4, 8.1). Migration 20261213004600. Passed python supabase/tests/run.py and python checks/workspace.py on disposable PostgreSQL, including replay of earlier role, roster, catalogue, report and event suites. Checked independent branch/team grants, both sides of frozen pairs, squad counts, audited Talent ID, coach profile reads, denied mutations, and a designated lead finalizing only with explicit permission. Fixed empty station receipts. python supabase/scripts/release_checks.py applied 46 migrations with RLS on 96/96 private tables and verified rollback and backup restore. Frontend still needs real snapshot IDs and district_metrics mapping.
