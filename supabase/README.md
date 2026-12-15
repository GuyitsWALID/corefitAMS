# Local workspace database

From the repository root, put PostgreSQL 18 tools on PATH and run `python supabase/tests/run.py`. It creates a disposable localhost cluster, stubs Auth, applies the migrations in order, commits synthetic fixtures for independent racing clients and discards the entire cluster. No environment file or Docker container is needed. With web dependencies installed, `python checks/workspace.py` also type-checks AMS_CONTRACT. Run `deno test --no-config --cached-only supabase/tests/endpoint_test.ts` for the HTTP adapter with an intercepted transport.

## Connected database and deferred staging (P76)

By owner decision, Docker-based local Supabase is skipped during the backend build. The linked `corefitAMS` Supabase project (`dmqzffoqxztgvtjeaygl`, `eu-west-1`) is recorded as the `production` target in `supabase/environments.json` and is the sole active cloud database while backend tasks are built and applied (`python supabase/scripts/target.py production --apply`, never seeded). Staging provisioning and cross-environment isolation verification (`supabase/tests/isolation.py`) are deferred until backend construction finishes, so Task 1.3 remains open until those checks run.

## Stage 2 boundaries

Keep ams_private outside exposed schemas. The shared examples in contracts/staff-access.json govern get_workspace_context, get_platform_context and POST staff-invitations. The Edge handler uses the runtime URL and anonymous API key, verifies the bearer with Auth and forwards the same bearer to public.staff_invitation_command. The RPC enforces the checks independently. No browser service key or caller-provided actor ID is used.

- Verify actual session IDs, expiry, TOTP AMR claims, factor enrollment, global sign-out and recovery with an approved Auth environment before release. A missing or deleted session fails closed. Organization MFA hides nonqualifying assignments. Platform discovery requires verified TOTP and AAL2 when roles exist.
- Protected commands must check can_act against server-resolved targets on every request and sync replay. A single active grant must cover the operation and all scopes. For staff invitations the same organization administrator grant must cover manage_invitations and all delegated actions. The local action vocabulary is entry, finalize and manage_invitations. A verified system administrator can invite an initial unscoped organization administrator. Provisioning and the full configurable action catalogue are later work.
- Receipt keys include caller, operation and request ID. Identical management retries read current authorized metadata. After uncertain acceptance reload context. A consumed link returns invitation_unavailable. Do not log request bodies, authorization headers, delivery material or provider responses.
- Invitations store only the token digest. The owner-only delivery_material table holds the bearer separately for initial delivery and the single reminder. Before deployment review protected storage, operational access and expiry cleanup. Never expose this table or the private legacy helpers. The trusted sender and Auth integration still require provider checks.

## Invitation delivery

The private queue schedules initial and 72-hour jobs on issuance. `supabase/functions/invitation-delivery` claims due notices via the service-role-only `worker_claim_invitation_notice` RPC (60-second row lease), sends via Resend using `Idempotency-Key: <invitation_id>:<kind>`, and finalizes via `worker_finish_invitation_notice`. Failures back off for up to five attempts. Polling removes expired material. Accept, revoke and replacement remove material and cancel queued jobs atomically. On `corefitAMS` (`dmqzffoqxztgvtjeaygl`), `pg_cron` (`corefit_invitation_delivery`, every 2 minutes) invokes the worker via `pg_net` using `delivery_worker_secret` from Supabase Vault. Update `INVITATION_FROM_EMAIL` and `APP_BASE_URL` secrets once a custom domain and production web URL are ready.

## Scoped staff notifications

Internal workflow producers insert staff_notices with the committed event, one occurrence ID per schedule, recipient and channel. Use ON CONFLICT DO NOTHING for retries. Cancel the previous occurrence on completion or rescheduling. A trusted worker takes and finishes one notice in a single transaction and uses its ID for provider deduplication. Missing optional preferences default to enabled, while push requires opt-in. Mandatory security and administrative notices bypass optional opt-out. The database stores opaque targets. Reauthorize each destination independently when opening a link. This queue has no public preferences API, external transport or summary renderer.
