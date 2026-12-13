## 1. Foundation

- [x] 1.1 Build the React shell and verify mobile navigation, an empty workspace and PWA assets.

## 2. Staff access

- [ ] 2.1 Implement sign-in and session states against the agreed Supabase contract. Cover missing configuration and sign-out.
- [ ] 2.2 Add invitation states, workspace selection and scoped navigation with P80 regression tests.

## Verification evidence

- 1.1 npm run build passed. Chrome with intercepted local assets verified the empty workspace, 360px drawer round trip without overflow, desktop sidebar and guide, and both manifest PNG dimensions. Scoped review and strict OpenSpec validation passed.

- 1.1 Follow-up after concurrent contract verification. python checks/workspace.py passed. Removed the generated TypeScript probe from tracking and ignored future probes.
