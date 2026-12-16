# Working on Our Big Day

Start a typed feature or fix branch from fetched origin/main in its own Git worktree. Keep unrelated edits intact. Run commands from that checkout. Node 22+ and Git suffice. There are no npm packages to install. Prefer Node 24 to match CI.

```powershell
git status -sb
# Optional in a new worktree only, choose a unique pair of ports
Copy-Item .env.example .env
node scripts/setup.mjs
node scripts/serve.mjs
```

Open the printed URLs. Use preview@example.invalid (owner) or partner@example.invalid (Vendor View) with any dummy password. Never enter real passwords or records. Refresh for frontend edits. Restart for server or fixture edits. Ctrl+C stops both demos.

| npm command | Direct equivalent if npm is missing |
|---|---|
| npm run setup | node scripts/setup.mjs |
| npm run dev | node scripts/serve.mjs |
| npm test | node --test tests/*.test.mjs |
| npm run check | node scripts/check.mjs |
| npm run seed-demo -- development | node scripts/seed-demo.mjs seed development |
| npm run reset-demo -- development | node scripts/seed-demo.mjs reset development |
| npm run smoke-test -- development | node scripts/smoke-test.mjs development |

Run smoke in a second terminal with the same PORT. See [environments](docs/environments.md), [checks](docs/testing.md) and [release gates](docs/deployment.md). Add regression coverage, review the diff and open a focused draft PR to main with results. **Merging currently publishes production.** Get explicit approval for merges, deployments, shared migrations, account changes, external mail, purchases and DNS changes.
