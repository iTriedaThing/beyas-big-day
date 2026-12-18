# Environment boundaries

| Target | Client | Data and mail |
|---|---|---|
| development | 127.0.0.1 on an automatic pair | Separate in-memory fixtures. No Supabase or email |
| staging (placeholder live) | staging.ourbigdayplanner.com | Static notice only. Defer integrated testing until independent capacity and captured mail exist |
| legacy (verify availability) | itriedathing.github.io/beyas-big-day/ | Existing production Supabase and Resend |
| production (pending approval) | app.ourbigdayplanner.com | Same production backend, new web origin |

Reserve the apex for marketing and www for its alias. Temporarily send both to the app with a 302 after acceptance. Keep sessions, local drafts and installed shortcuts separate by origin. See [operations](production-operations.md). Neither marketing nor staging is an Auth destination for production.

## Local worktrees

Double-click **Start Local Planner.cmd** on Windows or run `node scripts/setup.mjs` followed by `node scripts/serve.mjs`. The launcher looks for Node on PATH and falls back to the Codex desktop runtime. Both the launcher and Codex **Start Development** open Iris & Rowan in the default browser. **Switch demo wedding** opens Noor & Robin. Both URLs also print in the terminal. Use `node scripts/serve.mjs --no-open` for terminal-only startup. CI skips browser launch. Press Ctrl+C to stop both sites.

Each checkout prefers a stable pair based on its path. If either port is busy the server tries the next pair. The smoke action reads the last started pair from .local/dev-port and verifies the checkout. Run one server per checkout. To pin ports, set PORT in .env or the shell (shell wins). A busy pinned pair fails instead of moving.

Saving frontend assets in docs reloads both open demos automatically. Saved mock changes survive reload. Unsaved form edits may be lost. Restart after server or fixture edits. No cloud workspace, Docker or credentials needed.

Choose **Open as owner** or expand **Restricted member permissions**. Set each feature to No access, View, Edit, Delete or Manage, then choose **Open as restricted member**. The default is Vendors View only. **Clear all** tests a member without grants. Sign out to change roles. Your selections persist in that tab. Use a separate browser profile for simultaneous owner and member testing.

These shortcuts exist only on the local mock server. It simulates permissions and common edits, with a fictional recipient for Manage. Some workflows such as Archive lack fixture data. Verify actual authorization with the SQL tests. For regular form testing, use preview@example.invalid or partner@example.invalid and any fake password. Each server shares changes across tabs on its own port until restart. The mock recognizes the partner address and otherwise simulates the owner. It is unsuitable for access control tests. Use only on loopback.

`node scripts/seed-demo.mjs seed development` initializes an idempotent local generation marker. First use also seeds automatically. `node scripts/seed-demo.mjs reset development` rotates that marker. Both servers rebuild from the fixture on their next API request. Refresh all tabs, discarding unsaved edits and clearing local drafts if needed. The fixture includes two palettes, members, vendors, categories, quotes, paid/partial/unpaid installments in USD cents, menu, guests, itinerary and tasks. These commands have no hosted mode. To populate hosted staging, rehearse registration and enter fictional examples manually.

Use disposable PostgreSQL for migrations and permission checks. Local Supabase adds Docker, per-worktree service ports and changes to the hosted-only API validator, key handling and CSP. Its [Mailpit support](https://supabase.com/docs/guides/auth/testing-auth-flows) is useful if offline Auth testing becomes essential. A dedicated persistent hosted stage gives more representative Auth, Realtime and Storage tests without that maintenance. Avoid sharing production via a second schema or cloning customer data.

## Hosted settings

Copy .env.example to .env once. Set STAGING_SITE to the exact HTTPS project root with trailing slash, STAGING_REF to its 20-letter project ID and STAGING_PUBLISHABLE_KEY from that project's API Keys. Use `node scripts/setup.mjs staging` to validate. Confirm the project ID independently in the dashboard. Syntax checks block the known live project and key but cannot establish ownership of a different project. No backend credentials belong in this file. Never commit environment files, database URLs, tokens, exports or provider keys.

The checked-in config is for the legacy production path only. Packaging replaces it with an origin-checked public module and narrows network policy to one project. The development server always mocks. A staging URL is public even with noindex. Keep RLS, private buckets, invite gating and synthetic data mandatory. Use https://staging.ourbigdayplanner.com/ for integrated staging. The initial Cloudflare placeholder also works on pages.dev without database settings. See [Git deployment](deployment.md).

## Operating costs and ownership

Budget USD per month before usage, tax and domain renewal. Check dashboards before provisioning.

- Local Node and PostgreSQL add $0. Public GitHub repository with standard hosted runners (check included [Actions minutes](https://docs.github.com/en/billing/concepts/product-billing/github-actions) for private repositories) and [Cloudflare Pages Free](https://developers.cloudflare.com/pages/platform/limits/) should add $0 at pilot volume. Monitor Actions and Pages quotas.
- [Supabase billing](https://supabase.com/docs/guides/platform/billing-on-supabase) allows two free active projects across qualifying organizations. Two active projects were visible at audit, with plan and spare capacity unconfirmed. Never reuse or pause an unrelated project. Free projects can pause after inactivity. Wake and rehearse before demos. [Pro](https://supabase.com/pricing) starts at $25/month per organization, with project compute and overages. Budget about $10/month for another always-on Micro after compute credits are used. [Branching](https://supabase.com/docs/guides/platform/manage-your-usage/branching) requires paid capacity and starts around $0.01344/hour per Micro branch. Avoid for a stable demo.
- [Resend Free](https://resend.com/pricing) lists 3,000 emails/month and 100/day. Count Auth SMTP and invitations together when sharing a provider. A staging SMTP capture service may cost extra. Obtain approval before adding one.
- The operator reviews quotas, bounces, domain renewal, certificates, recovery coverage and access monthly. Check database and private file recovery separately before releases. Retain encrypted backups outside Git under restricted access.
