# Organizations and staff

Integration owner only. Check after both implementation tracks provide evidence. See the [roadmap](../../ROADMAP.md) for ownership.

## 1. Organization enrollment and isolation (P09, P10)

- [x] 1.3 Integration — Replay an approval and verify isolation from a second organization.

## 2. Flexible organization setup (P11, P58, P59)

- [x] 2.3 Integration — Resume on another device without duplicating the default branch or site.

## 3. Internal branch movement (P14, P23, P45)

- [x] 3.3 Integration — Move branches without a transfer and reject unauthorized role escalation.

## 4. Personalized organization workspace (P56, P57)

- [x] 4.3 Integration — Revoke access and confirm hidden widgets and saved filters cannot expose athlete information.

## Evidence

- 1.3–4.3 Verified on 2026-12-17 after wiring Stage 3 frontend modules directly to live Supabase RPCs (`web/src/organizations.tsx` → `submit_organization_application`, `organization_provisioning_command`; `web/src/setup.tsx` → `organization_setup_command`; `web/src/staff.tsx` → `staff_permission_command`, `organization_setup_command`; `web/src/dashboard.tsx` → `workspace_preferences_command`; threaded `api: SupabaseClient` from `web/src/access.tsx` and `web/src/main.tsx`).
- `npm run build` (`tsc --noEmit && vite build`) and `npm test` (`tsc --noEmit && node test.mjs`) passed with intercepted live RPC contract assertions (`{"submit_organization_application":1,"organization_provisioning_command":5,"organization_setup_command":10,"staff_permission_command":6,"workspace_preferences_command":17}`).
- `python checks/workspace.py` (`supabase/tests/run.py` on disposable local PostgreSQL) passed all Stage 3 SQL integration checks (`20261213001000`–`20261213001400`): idempotent approval replay & cross-org isolation, resumable in-place default branch/site rename without duplication, internal primary-branch movement via `enrolment_branch_command` without transfer, bounded role-template escalation rejection, and revoked-scope `workspace_preferences_command` enforcement.
