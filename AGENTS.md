# Project requirements

## Shared planner data

Persist saved planning records and shared settings in the wedding’s backend. Saved changes must be available to the same member on another device and to both partners and other authorized members after synchronization. Browser storage may hold drafts, caches, and personal display preferences.

The reception floor plan is shared wedding data. Save table positions by wedding and table ID so every member with Seating View sees the same arrangement after switching views, refreshing, or signing in on another device. Moving a table requires Seating Edit. Both views use the same tables and guest assignments, with names governed by Guest list permissions. Zoom and pan are personal view preferences.

Verify shared persistence in a fresh browser session for the same member and in a separate signed-in session for another authorized member. Verify read and edit permissions for the affected data.

## Environment safety

Start with CONTRIBUTING.md and docs/environments.md. Use Node 22+ from the worktree root. Run node scripts/setup.mjs and node scripts/serve.mjs with automatic worktree ports. Use fictional accounts only. Run node --test tests/*.test.mjs and follow docs/testing.md. Never point local previews or SQL bootstrap at hosted data. Demo commands accept development only.

Treat legacy Pages and the apex as production. Merging main currently publishes docs. Follow docs/deployment.md and get explicit approval for merge, release, infrastructure, shared migrations, real email, DNS and paid actions. Keep secrets and exports out of Git and docs. Once Cloudflare Pages is connected, pushing staging triggers deployment and needs explicit authorization. Stage the planner only on a confirmed independent project with captured Auth email and no invitation sender.
