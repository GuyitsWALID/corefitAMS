# Staff web app

Use Node 22.12+ and run `npm ci`, then `npm run dev`. Without configuration the app shows a setup message. Copy .env.example to .env.local for an authorized development project. Use only a public Supabase publishable key. Configure Google redirects to the app origin and use a token template for email codes.

Run `npm run build` and `npm test`. Tests require Chrome (or set BROWSER_CHANNEL to an installed Playwright channel). They bundle synthetic configuration without reading .env and intercept requests in memory. From the repository root run `python checks/workspace.py` for database contract verification.

Sessions use tab storage. Enrolled TOTP is checked before loading get_workspace_context(). The app rechecks both context RPCs on focus and on each workspace or assignment change. It lists the platform only for authorized aal2 sessions. Organization policy may hide assignments until staff use Set up authenticator. Optional reminder dismissal is browser-local per account, with a seven-day snooze. Cross-device settings and recovery need integration. The database must enforce assurance and scope on every operation.

Use Join workspace while signed in to enter the UUID from a private invitation. No URL format or pre-acceptance metadata lookup is agreed. The app sends the code only to the staff-invitations function and reloads assignments after uncertain acceptance. Select the issuing administrator assignment to manage invitations for that exact scope. The form offers only locally supported grants present on that assignment. Server checks are authoritative. Initial organization provisioning, real mail and scheduled delivery are separate.

Notification choices are a tab-local preview per account. Browser permission alone does not subscribe a device. The private notice queue has a single optional flag. Public settings, per-category preferences, authorized history, subscription registration and summary delivery need a shared contract. Keep private tables inaccessible from the browser.
