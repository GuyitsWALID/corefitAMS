## 1. Foundation

- [x] 1.1 Verify the migration, isolation tests and response contract in a disposable PostgreSQL cluster.

## 2. Staff access

- [x] 2.1 Implement tested authorization checks for active staff and independent assignment scopes including revocation.
- [x] 2.2 Add tested invitation persistence and transactional acceptance following P67 with expiry, replay, resend and revocation.

## Verification evidence

- 1.1 Passed `python supabase/tests/run.py` on disposable PostgreSQL 18. Reviewed composite foreign keys, invoker access, tenant isolation, denied mutation and empty context after revocation. Synthetic output follows.

```text
AMS_CONTRACT={"assignments": [{"role": "performance_coach", "actions": ["entry"], "site_id": "adc27ba4-c4ef-46a2-ba17-a100f4503585", "team_id": null, "branch_id": "cd3004a1-e845-4fc3-857c-5a79fca5c244", "assignment_id": "55365e10-51ba-406f-90af-93488d88c2f4", "organization_id": "20bf8c21-a142-49fc-a484-f655e00e28bc", "organization_name": "Academy"}, {"role": "head_coach", "actions": ["finalize"], "site_id": null, "team_id": null, "branch_id": "32ae2d29-ee9b-4dc0-93ea-964dcba48d8d", "assignment_id": "c83e236c-c2fc-498c-a456-39a92135699c", "organization_id": "20bf8c21-a142-49fc-a484-f655e00e28bc", "organization_name": "Academy"}]}
```

- 2.1 Passed `python checks/workspace.py` before Stage 2 and `python supabase/tests/run.py` with scope checks. Reviewed caller identity, locked search path, execute grants, invalid targets, overlapping grants, inactive organizations and partial/full revocation. Bole finalization and Yeka entry pass independently. Yeka finalization fails. Future direct and sync commands must resolve persisted targets and call `ams_private.can_act` in their statement.

- 2.2 Passed `python supabase/tests/run.py` and `python checks/workspace.py`. Reviewed row locking, rollback on duplicate secret, grants, identity and audit fields. Tests cover verified email, wrong account, replay, expired and live replacement, revocation, scoped assignment, failed delivery retry, one reminder and delivery visibility after grant revocation. Locking was reviewed without a concurrent client load test.
- Read DESIGN.md “Guided setup and enrolment” and “Staff authentication” for recipient verification, renewal and status. Applied MODULES.md modules 1 and 2 and “Where development begins” to first-admin and additional staff fixtures. Applied BACKEND.md “Main write workflows” (Invitation lifecycle), “Staff authentication” and “Row-level security and database permissions” to transactional acceptance, digest-only storage, scoped history and restricted functions.
- Integration gaps follow the local-only boundary. The proposed staff_invitations table is named ams_private.invitations here. Expiry is derived. No agreed public invitation RPC, platform issuer policy, assurance matrix, scheduler or sender adapter exists in this change. See supabase/README.md for trusted issuer responsibilities, typed SQL fixtures and the provisional manage_invitations action. Confirm these before exposing commands.
