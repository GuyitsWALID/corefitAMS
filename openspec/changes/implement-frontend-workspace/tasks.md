## 1. Foundation

- [x] 1.1 Build the React shell and verify mobile navigation, an empty workspace and PWA assets.

## 2. Staff access

- [x] 2.1 Implement sign-in and session states against the agreed Supabase contract. Cover missing configuration and sign-out.
- [x] 2.2 Add invitation states, workspace selection and scoped navigation with P80 regression tests.

## Verification evidence

- 1.1 npm run build passed. Chrome with intercepted local assets verified the empty workspace, 360px drawer round trip without overflow, desktop sidebar and guide, and both manifest PNG dimensions. Scoped review and strict OpenSpec validation passed.

- 1.1 Follow-up after concurrent contract verification. python checks/workspace.py passed. Removed the generated TypeScript probe from tracking and ignored future probes.

- 2.1 npm run build and npm test passed in Chrome against intercepted fixtures for missing configuration, rejected password, email code without signup, global sign-out failure/retry and expiry. Scoped review covered stale loads and malformed scopes. Applied DESIGN.md Staff authentication and Relationship to Core Fit Gym Management, MODULES.md 1 and 13, BACKEND.md Staff authentication and Row-level security and database permissions. Only organization assignments are exposed. Enrolled TOTP challenge and Google redirects still need provider verification. Enrollment policy and platform assignments need backend contracts. Strict OpenSpec passed.

- 2.2 See deliver-frontend-track Stage 2 evidence for scoped navigation, invitation fixtures, P80 tests and provider limitations.
