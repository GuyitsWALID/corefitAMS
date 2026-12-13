## Why

Staff workspace authorization is needed before organizations can onboard staff and assess athletes.

## What Changes

- Verify the migration, isolation tests and response contract in a disposable PostgreSQL cluster.
- Implement tested authorization checks for active staff and independent assignment scopes including revocation.
- Add tested invitation persistence and transactional acceptance following P67 with expiry, replay, resend and revocation.

## Capabilities

### New Capabilities

- `backend-workspace` — Staff workspace authorization

## Impact

Changes are scoped to supabase/ and this OpenSpec change. Integrate through get_workspace_context().
