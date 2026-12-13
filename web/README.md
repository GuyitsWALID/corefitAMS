# Staff web app

Use Node 22.12+ and run `npm ci`, then `npm run dev`. Without configuration the app shows a setup message. Copy .env.example to .env.local for an authorized development project. Use only a public Supabase publishable key. Configure Google redirects to the app origin and use a token template for email codes.

Run `npm run build` and `npm test`. Tests require Chrome (or set BROWSER_CHANNEL to an installed Playwright channel). They bundle synthetic configuration without reading .env and intercept requests in memory. From the repository root run `python checks/workspace.py` for database contract verification.

Sessions use tab storage. Enrolled TOTP is checked before loading get_workspace_context(). The foundation contract only exposes organization assignments. Platform access, per-organization MFA requirements, first enrollment and account management need further integration. The database must enforce assurance and scope on every operation.
