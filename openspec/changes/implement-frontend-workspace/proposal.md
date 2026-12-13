## Why

Staff workspace interface is needed before organizations can onboard staff and assess athletes.

## What Changes

- Build the React shell and verify mobile navigation, an empty workspace and PWA assets.
- Implement sign-in and session states against the agreed Supabase contract. Cover missing configuration and sign-out.
- Add invitation states, workspace selection and scoped navigation with P80 regression tests.

## Capabilities

### New Capabilities

- `frontend-workspace` — Staff workspace interface

## Impact

Changes are scoped to web/ and this OpenSpec change. Integrate through get_workspace_context().
