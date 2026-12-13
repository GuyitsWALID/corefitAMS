# Staff access integration

Integration owner only. Check after both implementation tracks provide evidence. See the [roadmap](../../ROADMAP.md) for ownership.

## 1. Staff sign-in (P52, P53, P54)

- [ ] 1.3 Integration — Test declined optional setup, recovery and revoked sessions through the actual auth boundary.

## 2. Role-specific workspaces (P55, P80)

- [ ] 2.3 Integration — Confirm Bole finalization never grants Yeka finalization, including direct links.

## 3. Managed invitations (P67)

- [ ] 3.3 Integration — Check wrong account, expiry, duplicate acceptance, failed delivery and obsolete links.

## 4. Notification preferences (P40, P41)

- [ ] 4.3 Integration — Verify mandatory notices survive opt-out and revoked recipients lose deep-link access.

## 5. Staff sign-in (P52, P53)

- [ ] 5.3 Integration — Attempt platform access before and after a challenge and after revocation.

## 6. Configurable permissions (P23, P67, P80)

- [ ] 6.3 Integration — Attempt out-of-branch grants and check denied history access after issuer revocation.

## 7. Managed invitations (P67)

- [ ] 7.3 Integration — Race two independent clients accepting the same link and race acceptance against revoke.

## 8. Notification preferences (P40, P41, P67)

- [ ] 8.3 Integration — Simulate mail failure, replacement and retry without duplicate reminders or exposed secrets.

## Evidence
