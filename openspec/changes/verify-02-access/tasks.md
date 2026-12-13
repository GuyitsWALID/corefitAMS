# Staff access integration

Record test commands, outcomes and commit references under Evidence. Keep unrelated changes out of this checkpoint.

## 1. Staff sign-in (P52, P53, P54)

- [ ] 1.1 Frontend — Exercise all three sign-ins, authenticator enrollment, skip and reminder dismissal.
- [ ] 1.2 Backend — Require platform second factor and revoke expired sessions across devices.
- [ ] 1.3 Integration — Test declined optional setup, recovery and revoked sessions through the actual auth boundary.

## 2. Role-specific workspaces (P55, P80)

- [ ] 2.1 Frontend — Clear stale navigation, selections and results on workspace change.
- [ ] 2.2 Backend — Verify active scope and second factor before granting a workspace.
- [ ] 2.3 Integration — Confirm Bole finalization never grants Yeka finalization, including direct links.

## 3. Managed invitations (P67)

- [ ] 3.1 Frontend — Connect invitation status, resend, revoke and acceptance screens.
- [ ] 3.2 Backend — Connect trusted sending, day-three reminders and atomic acceptance.
- [ ] 3.3 Integration — Check wrong account, expiry, duplicate acceptance, failed delivery and obsolete links.

## 4. Notification preferences (P40, P41)

- [ ] 4.1 Frontend — Build notification preferences, summaries and browser push opt-in.
- [ ] 4.2 Backend — Queue scoped notifications with retries, deduplication and cancellation.
- [ ] 4.3 Integration — Verify mandatory notices survive opt-out and revoked recipients lose deep-link access.

## 5. Staff sign-in (P52, P53)

- [ ] 5.1 Frontend — Show a distinct platform workspace only after an authorized response.
- [ ] 5.2 Backend — Define platform assignment discovery and verify authenticator assurance server-side.
- [ ] 5.3 Integration — Attempt platform access before and after a challenge and after revocation.

## 6. Configurable permissions (P23, P67, P80)

- [ ] 6.1 Frontend — Capture recipient, role and permitted scope without exposing secret material.
- [ ] 6.2 Backend — Bind invitation issuance and management to the server-verified issuer matrix.
- [ ] 6.3 Integration — Attempt out-of-branch grants and check denied history access after issuer revocation.

## 7. Managed invitations (P67)

- [ ] 7.1 Frontend — Refresh assignments after uncertain acceptance and show generic denial to wrong accounts.
- [ ] 7.2 Backend — Wrap private acceptance behind a checked public boundary and provide request and response fixtures.
- [ ] 7.3 Integration — Race two independent clients accepting the same link and race acceptance against revoke.

## 8. Notification preferences (P40, P41, P67)

- [ ] 8.1 Frontend — Show authorized delivery failures and distinguish them from expired invitations.
- [ ] 8.2 Backend — Connect a trusted test sender and scheduler with one reminder per active link.
- [ ] 8.3 Integration — Simulate mail failure, replacement and retry without duplicate reminders or exposed secrets.

## Evidence
