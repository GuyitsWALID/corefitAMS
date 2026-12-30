# Technical handoff

## Delivery boundary

[Stage order](CORE-FIT-BUILD-START.md#development-sequence) and [task ownership](openspec/ROADMAP.md) apply. The recovered shell and isolated migrations exist. Stage 2 integration remains open. Use [synthetic examples](contracts/staff-access.json) on both sides. A target below is an implementation agreement, not a deployed endpoint.

## Staff access contract

Use Supabase Auth for password, Google and one-time email code with sign-up disabled on the staff path. Do not accept a caller-supplied user ID as proof. Clear selected workspace and private state on sign-out, expiry, account change or revocation. Check authentication and assurance server-side on every protected call. A stricter workspace requires a fresh check. A missing session returns unauthenticated, a signed-in person without grants gets an empty collection. Never substitute an unrestricted query.

| Operation | Request | Response and behavior |
| --- | --- | --- |
| Existing public RPC get_workspace_context | No parameters | Preserve the assignments array and snake_case fields in web/src/workspace.ts. Return current organization assignments only. |
| Target public RPC get_platform_context | No parameters | Return roles containing role and programme_id. Only system_administrator can have null programme_id. Require platform MFA before exposing protected data. Return no roles for ordinary staff. |
| Target trusted function staff-invitations | POST JSON with operation and request_id. Use the examples for issue, list, resend, revoke and accept. | Verify the session and authority before calling private SQL. Management returns sanitized invitation metadata. List returns invitations scoped to the issuer. Accept returns accepted true once. Re-read assignments after lost responses. |

Use UUID identifiers, UTC instants for expiry and Gregorian date-only values for calendar days. Preserve null scope fields. Never use a browser service key. Do not expose ams_private or return raw secrets in management results. Scope request receipts by caller, operation and request_id. Repeat identical requests safely after rechecking access. A changed body with the same key returns conflict. Never store raw secrets in request logs or receipts.

## Authorization matrix

| Role or actor | Permitted operation | Required checks |
| --- | --- | --- |
| System Administrator | Provision organizations, invite initial admin, manage platform roles, perform programme duties | Verified platform assignment, authenticator second factor, audit and independent approval |
| Programme Lead | Publish approved shared standards and review aggregate reports | Authenticator second factor and assigned programme. No staff management or identifiable athlete rows under this role |
| Organization Administrator | Invite and manage staff, assign permitted actions | Current organization scope and manage_invitations for invitation operations. Prevent platform grants and delegation beyond authority. Optional MFA setup with dismissible reminders |
| Branch Manager | Coordinate assigned branch operations | Branch required. No cross-branch reach or implicit invitation rights |
| Head Coach | Manage assigned coaching work and approve eligible corrections | Explicit assignment and action, independent reviewer. Historical batch approval requires designation |
| Performance Coach | Enter attempts and attendance, finalize when designated | Assigned event, entry action and applicable restrictions. Finalization also requires event lead and finalize action |
| Invited recipient | Accept personal invitation | Verified email, bound identity when present, current token and active organization. No existing assignment required |
| Delivery worker | Send queued initial notices and eligible reminders | Trusted process only, no staff session impersonation. Deduplicate by invitation and kind |

For organization staff apply configured assurance and enrolled-factor checks. A request must match one active assignment covering action, organization, branch, site and team. Resolve targets from stored records. Empty actions mean deny. Check reviewer identity across roles. Apply the [recovery matrix](CORE-FIT-PRD.md#first-release-recovery-permissions) separately. The athlete and guardian experience has no staff permissions.

## Invitation lifecycle and errors

Use the [invitation migration notes](supabase/README.md). The server generates the secret, stores its digest and keeps delivery material private. Recheck pending state before the single reminder at 72 hours. Expire at 168 hours. Resend replaces the secret and restarts the window. Revocation immediately ends eligibility. Lock transitions and create the intended assignment once. A retry after uncertain acceptance must reload the workspace. Keep delivery failure separate from validity and cancel stale jobs. Test concurrent accept, accept versus revoke and a lost response.

For new function endpoints use the error object in the fixture. Normalize provider and RPC errors in the client. Use unauthenticated (401), mfa_required or forbidden (403), invitation_unavailable (generic 404 including mismatched account), conflict (409), validation_failed (422), rate_limited (429) and temporarily_unavailable (503). Retry only transient failures with bounded backoff and the original request ID. Return safe field names and a trace ID. Keep detailed causes in restricted diagnostics. Do not expose another roster, secret, stack trace or identity evidence.

## Storage and tests

Add ordered UTC timestamp migrations under supabase/migrations. Preserve applied migrations. Use UUID keys, tenant-scoped foreign keys, row-level policies and least privilege. Pin function search paths and check execute grants. Keep writes with audit and retry state transactional. Test clean install, upgrade and recovery on isolated disposable data. A mock auth schema cannot establish provider behavior.

- Frontend runs npm ci, npm run build and npm test in web/. Use intercepted synthetic sessions. Check phone and desktop navigation, keyboard focus, rejection, account changes, expiry and replay.
- Backend runs python supabase/tests/run.py from the root with PostgreSQL tools available. Include positive and negative scope checks and independent concurrent clients for invitation races.
- Integration runs python checks/workspace.py after dependencies are installed, then runs python checks/live_contracts.py against contracts/rpc-boundaries.json (and python checks/live_contracts.py --validate-schema for fast fixture checks), checks the shared examples against both adapters, and verifies actual provider behavior in an approved isolated environment before release. Run openspec validate --all --strict.
- Shared fixtures (contracts/staff-access.json and contracts/rpc-boundaries.json) are versioned. For incompatible changes agree a new revision and migration path before changing either side. Each subsequent stage requires its own request, response, denial and retry examples before implementation.
