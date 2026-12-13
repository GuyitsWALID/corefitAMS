## Why

Staff access integration must meet P23, P40, P41, P52, P53, P54, P55, P67, P80 before this stage can be accepted.

## What Changes

- Test declined optional setup, recovery and revoked sessions through the actual auth boundary.
- Confirm Bole finalization never grants Yeka finalization, including direct links.
- Check wrong account, expiry, duplicate acceptance, failed delivery and obsolete links.
- Verify mandatory notices survive opt-out and revoked recipients lose deep-link access.
- Attempt platform access before and after a challenge and after revocation.
- Attempt out-of-branch grants and check denied history access after issuer revocation.
- Race two independent clients accepting the same link and race acceptance against revoke.
- Simulate mail failure, replacement and retry without duplicate reminders or exposed secrets.

## Capabilities

### New Capabilities

- `02-access` — Staff access integration.

## Impact

Staff web application, scoped Supabase operations and the integration suite. Use synthetic fixtures for local verification.
