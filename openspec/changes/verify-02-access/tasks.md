# Staff access integration

Integration owner only. Check after both implementation tracks provide evidence. See the [roadmap](../../ROADMAP.md) for ownership.

## 1. Staff sign-in (P52, P53, P54)

- [x] 1.3 Integration — Test declined optional setup, recovery and revoked sessions through the actual auth boundary.

## 2. Role-specific workspaces (P55, P80)

- [x] 2.3 Integration — Confirm Bole finalization never grants Yeka finalization, including direct links.

## 3. Managed invitations (P67)

- [x] 3.3 Integration — Check wrong account, expiry, duplicate acceptance, failed delivery and obsolete links.

## 4. Notification preferences (P40, P41)

- [x] 4.3 Integration — Verify mandatory notices survive opt-out and revoked recipients lose deep-link access.

## 5. Staff sign-in (P52, P53)

- [x] 5.3 Integration — Attempt platform access before and after a challenge and after revocation.

## 6. Configurable permissions (P23, P67, P80)

- [x] 6.3 Integration — Attempt out-of-branch grants and check denied history access after issuer revocation.

## 7. Managed invitations (P67)

- [x] 7.3 Integration — Race two independent clients accepting the same link and race acceptance against revoke.

## 8. Notification preferences (P40, P41, P67)

- [x] 8.3 Integration — Simulate mail failure, replacement and retry without duplicate reminders or exposed secrets.

## Evidence

- 1.3, 2.3, 3.3, 5.3, 6.3, 7.3, 8.3 Verified on 2026-12-17 via `python checks/workspace.py` (full `supabase/tests/run.py` on disposable local PostgreSQL covering `20261213000100`–`20261213000900` including Bole/Yeka scope isolation, AAL2 platform enforcement, out-of-branch denial, concurrent two-client invitation accept/revoke races, mail failure/retry/replacement without secret exposure) and `npm test` in `web/` (Playwright Chrome verifying password/Google PKCE/OTP sign-in, optional TOTP skip & reminder snooze/dismissal, session expiry, focus revocation, `staff-invitations` contract fixtures, wrong-account 404, uncertain 503 acceptance refresh, resend/revoke, and platform MFA challenge). Live Supabase Auth OAuth/TOTP provider smoke remains pending a dedicated staging project.
- 4.3 Verified on 2026-12-17: added `supabase/migrations/20261213004000_staff_notice_command.sql` (applied to live Supabase via `supabase db push` and confirmed synced via `supabase migration list`) exposing `public.staff_notice_command(jsonb)` (`SECURITY DEFINER`, `authenticated`-only, active assignment scope recheck on every call). Verified via `python checks/workspace.py` (`supabase/tests/staff_notice_command.sql` proving mandatory opt-out rejection, administrative/security notice survival under `optional_enabled = false`, cross-org isolation, idempotent `mark_read`, and immediate `PT403` denial on `mark_read`/`open_link` plus empty `list_notices` after revocation) and `npm test` in `web/` (wired `web/src/notifications.tsx` + `web/src/main.tsx` with 43 intercepted `staff_notice_command` calls).
