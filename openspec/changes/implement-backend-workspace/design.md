## Context

Stages 1 and 2 of CORE-FIT-BUILD-START.md. Apply P52–55, P67 and P80. Preserve the other team's files.

## Goals / Non-Goals

Deliver staff workspace authorization. Defer athlete data and live deployments.

## Decisions

Use the Foundation contract in the build brief. Treat each assignment independently. Reject unauthorized access and test empty, revoked and overlapping scopes.

## Risks / Trade-offs

Local tests simulate authentication. Verify the live integration separately before deployment. Coordinate any new RPC signature before relying on it.

## Verification

Run the relevant build or disposable database tests and review the scoped diff. Run python checks/workspace.py at integration. Each checked task needs test evidence in this file or tasks.md and a local Git checkpoint.
