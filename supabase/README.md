# Local workspace database

From the repository root, put PostgreSQL 18 tools on PATH and run `python supabase/tests/run.py`. It creates a disposable localhost database, stubs Auth, applies the migrations in order and rolls back synthetic fixtures. No environment file is needed. With web dependencies installed, `python checks/workspace.py` also type-checks the emitted AMS_CONTRACT.

## Stage 2 integration boundaries

Only `public.get_workspace_context()` has an agreed web contract. Keep ams_private outside exposed schemas. The SQL calls in tests/scope.sql and tests/invitations.sql are typed local fixtures. Agree on client RPCs, errors, platform permissions, second-factor enforcement and delivery infrastructure before connecting live services.

- Protected commands must check can_act against server-resolved targets on every request and sync replay. An empty action list grants nothing. Any single matching live grant suffices.
- An authorized server must validate the issuer's current role, scope and permitted actions before inserting an invitation or calling manage_invitation. These owner-only operations assume that check. Bind recipient to the existing Auth UUID when known. Use a fresh random UUID secret, store only sha256(uuid_send(secret)) in PostgreSQL and retain the link securely in the delivery system. Never pass a digest as a link. Expiry is derived from issuance plus 168 hours.
- Poll next_delivery separately for initial mail and reminders. Within one transaction use the returned ID to retrieve the protected link, send with an idempotency key per invitation and kind, insert an invitation_events outcome of ok or failed and commit. Use bounded timeouts and backoff. A null ID means no work. Reminder eligibility starts at 72 hours. delivery_history returns the issuer's outcomes. No external sender or scheduler runs here.
- Organization delivery history requires a current scoped manage_invitations grant in addition to issuer identity. This action is a local fixture pending the operation matrix. Platform reporting needs its own authorized path.
- Call accept_invitation with the authenticated recipient session and the secret. True means one assignment was created. False grants nothing, including on replay. Refresh workspace context after a lost response. Known invitation attempts are audited. Unknown secrets return false without logging secret material.
