# Working on Our Big Day

Start a typed feature or fix branch from fetched origin/main in its own Git worktree. Keep unrelated edits intact. Run commands from that checkout. Node 22+ and Git suffice. There are no npm packages to install. Prefer Node 24 to match CI.

```powershell
git status -sb
node scripts/setup.mjs
node scripts/serve.mjs
```

On Windows, double-click **Start Local Planner.cmd** in the worktree to run both commands. The server opens the first demo in your default browser. Use **Switch demo wedding** for the other. Choose **Open as owner** or expand **Restricted member permissions** and select access for each feature. Sign out to change roles. Never enter real passwords or records. Saved frontend edits reload both demos automatically. Restart for server or fixture edits. Ctrl+C stops both demos.

| npm command | Direct equivalent if npm is missing |
|---|---|
| npm run setup | node scripts/setup.mjs |
| npm run dev | node scripts/serve.mjs |
| npm test | node --test tests/*.test.mjs |
| npm run check | node scripts/check.mjs |
| npm run seed-demo -- development | node scripts/seed-demo.mjs seed development |
| npm run reset-demo -- development | node scripts/seed-demo.mjs reset development |
| npm run smoke-test -- development | node scripts/smoke-test.mjs development |

Run smoke in a second terminal in the same worktree. See [environments](docs/environments.md), [checks](docs/testing.md) and [release gates](docs/deployment.md). Add regression coverage, review the diff and open a focused draft PR to main with results. **Merging main currently publishes production.** Once connected, staging pushes deploy to Cloudflare. Only promote approved, validated commits to staging. See the release guide for the placeholder and integrated builds. Get explicit approval for merges, deployments, shared migrations, account changes, external mail, purchases and DNS changes.
