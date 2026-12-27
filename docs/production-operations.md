# Our Big Day production operations

**Production is live on the app subdomain.** Keep [old links](deployment.md#preserve-old-links) working through the separate GitHub user site. Verify status before each step. [Dashboard instructions](deployment.md) · [Acceptance](testing.md) · [Local development](environments.md)

```text
ourbigdayplanner.com + www  → reserved for the landing page
legacy GitHub Pages path   → app.ourbigdayplanner.com (Cloudflare Pages)
                                │ HTTPS + WSS
                                └─ existing Supabase production
                                   ├─ Auth → custom SMTP
                                   ├─ Postgres / RLS / Realtime
                                   ├─ private Storage
                                   └─ send-invitation → Resend

staging.ourbigdayplanner.com → isolated Pages notice, no backend
```

Use the app subdomain for Auth callbacks and new shortcuts. It has a separate browser session from GitHub Pages. Keep the planner noindex. Browser code is public even with a private repository. Authorization stays in Supabase.

[Pages Direct Upload](https://developers.cloudflare.com/pages/get-started/direct-upload/) fits a small, prebuilt folder and keeps production independent of pushes. Git integration is useful for staging. Moving Direct Upload to Git integration requires a new project. Cloudflare recommends [Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/) for new sites. Revisit it for server routing or edge code. Pages already supports dashboard uploads, headers and rollback without a deploy token or runtime. No new server, database or paid plan.

## Pre-cutover baseline

The following observations describe the previous deployment for rollback. The production Site URL and invitation destination have since moved to `https://app.ourbigdayplanner.com/`. The operator confirmed sign-in, recovery, invitations, registration, collaboration, revocation, permission enforcement and cross-device sync on the new domain.

- Verified [Pages deployment](https://github.com/iTriedaThing/beyas-big-day/actions/runs/50413233121) at `ba476829cd856953be7c5b9e11a3c36a45597505`, main /docs, `https://itriedathing.github.io/beyas-big-day/`. The URL returned 404 during a visibility change. After re-enabling Pages, legacy smoke passed and the updated mobile assets matched this revision. Recheck Settings → Pages, actual deployment SHA and HTTPS before relying on it. Preserve a working release and Pages settings. Keep the legacy path free of other apps and third-party scripts.
- Supabase `beyas-big-day`, `nennjenlgfkblsmpkzfr`, us-east-1. The publishable key matched. After the separate member access rollout, all 25 hosted migration versions and names matched the repository through `20261218000000_wedding_member_access`. Do not replay any migration for this cutover. Both photo buckets were private. Recheck migration history before release.
- Email/password and signups enabled, automatic confirmation off. The operator confirmed both Site URL and allowed redirect were `https://itriedathing.github.io/beyas-big-day/`, the Before User Created hook used `public.before_beta_signup` and Resend showed Verified. Recheck before release. Record confirmation and reset templates, expiration and SMTP delivery status privately. Verify both exact callbacks in the [cutover sequence](deployment.md#production-cutover-after-explicit-approval). Keep secret values out of evidence.
- `send-invitation` v5 was active with JWT verification. Deployed source matched `c71609e` after line-ending normalization. It hardcodes GitHub Pages. OPTIONS allowed `https://itriedathing.github.io`. Record function versions and previous secret configuration securely. Switching PLANNER_URL alone on v5 has no effect.
- Cloudflare → DNS → Records → Import and Export → Export. Retain a private copy and separately note proxy status, redirect rules, certificates, nameservers and renewal. Public lookups found Cloudflare nameservers, no web addresses at apex, app or www, DKIM at `resend._domainkey` and MX plus SPF at `send`. No apex MX/TXT or `_dmarc` TXT observed. Reconcile with dashboard records including other labels before making changes. Preserve **all** MX, SPF, DKIM, DMARC, verification and return-path records. Confirm Resend → Domains → sending domain → Verified and tracking settings before and after. Leave F05 spam placement separate.

## Recovery before publication

Check Supabase → Database → [Backups](https://supabase.com/docs/guides/platform/backups) for last successful recovery point, retention and restore options. Record acceptable data loss and recovery time. The operator confirmed the Free project has no available restore point. Obtain a fresh encrypted off-site logical backup if coverage is absent, stale or untested. With separate approval, use the [Supabase backup and restore guide](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore) for roles, schema and data, verify coverage of Auth identities, grants, private schema and migration history, and validate recovery in an authorized isolated recovery environment. Never restore customer records into a demo. No database restore is part of this move.

### Manual backup checklist

1. Agree on an encrypted destination outside the repository, access and retention. Coordinate a quiet window and verify the production reference. Never paste credentials into chat, command history or logs. Avoid new keys or password resets.
2. The hosted database reported PostgreSQL 17. The local [pg_dump](https://www.postgresql.org/docs/17/app-pgdump.html) 16 cannot dump it. The provider's CLI procedure requires Docker, which was not detected on this workstation. Arrange a trusted compatible backup host first. Do not install a toolchain as part of the hosting release.
3. After export approval, follow the linked provider guide using an authenticated CLI in a fresh encrypted folder. CLI 3.1 supports `supabase db dump --remote=nennjenlgfkblsmpkzfr --role-only -f roles.sql`, then `supabase db dump --remote=nennjenlgfkblsmpkzfr -f schema.sql` and `supabase db dump --remote=nennjenlgfkblsmpkzfr --data-only --use-copy -x storage.buckets_vectors -x storage.vector_indexes -f data.sql`. Verify flags with --help. Stop on errors. Save the migration inventory separately. Preserve Auth configuration, SMTP, secrets and function version in the operator's secure records. Logical dumps alone do not recreate these settings.
4. Verify each file is nonempty and record SHA-256 checksums privately. Check schema coverage, identity mappings and restoration of access policies on the recovery target. Maintain an encrypted off-device copy. Record any exclusions. Do not count a planner CSV as a project backup.

Back up `vendor-photos` and `menu-photos` object bytes separately with private object paths and checksums. Database metadata alone cannot restore files. Verify counts and sample restores with restricted access. Store exports encrypted outside Git, docs and shared worktrees. Record custodian, location and date without credentials. Check for pending archive cleanup before opening any real owner session, since the app can retry file cleanup on load. Have the owner confirm existing data privately.

## Routine release

1. Feature worktree → `node scripts/setup.mjs` → `node scripts/serve.mjs`. Preview both fictional weddings. Run `node scripts/smoke-test.mjs development` from that checkout. Run `node --test tests/*.test.mjs` and [disposable SQL](testing.md), inspect changes, review PR validation and browser results. Obtain merge approval. Treat main as live until Pages is decoupled.
2. From the clean approved main SHA verify `git status -sb` and `git rev-parse HEAD`, rerun checks and `node scripts/package-site.mjs production`. Confirm app root, project ID and `release.json`. Inspect files including _headers, blank CSV and manifest. Add new runtime files explicitly to `scripts/site-assets.mjs`. Retain the approved folder separately. Never upload docs, .local, source maps, environment files, exports or credentials.
3. With release approval use Workers & Pages → ourbigdayplanner-app → Create deployment → Production → upload the printed folder → Save and Deploy. For the first upload follow [cutover](deployment.md). Record SHA, date, deployment ID, function version, schema version, operator, rollback target and results.
4. Compare `https://app.ourbigdayplanner.com/release.json` to HEAD, run `node scripts/smoke-test.mjs production --menu` from that revision and complete [acceptance](testing.md). Reopen existing tabs to load updated modules. No offline service worker. Sign in again on the new origin and reinstall shortcuts. Finish pending saves on the old site before moving. Do not transfer browser tokens or drafts.
5. Later schema changes require independent approval. Review ordered history and dry run, rehearse on empty disposable data, check RLS/grants and old clients, add compatible fields first, delay removals and confirm recovery. Restore [integrated staging](deployment.md#enable-the-staging-planner) only with independent capacity, captured SMTP, no sending function and synthetic data. A staging push deploys.

## Rollback with approval

Pause sends and enrollment on failures. Capture sanitized errors and release IDs. For a bad upload use [Deployments → previous successful production deployment → … → Rollback to this deployment](https://developers.cloudflare.com/pages/configuration/rollbacks/) or re-upload the retained compatible folder. Verify its SHA, smoke and access.

For first cutover failure, restore the known working legacy source and verify it **before** redirecting users back. If unavailable, keep the app hostname and repair or re-upload there. Never route to a 404. Restore recorded Site URL and allowlist, retaining safe exact callbacks for outstanding links while their destinations remain controlled. Switch PLANNER_URL to the exact legacy URL when reverting sends, verify CORS and if needed redeploy the saved v5 source with JWT verification. Verify sign-in, recovery, copied links and authorized mail. Reverse only changed redirect rules and web records against the export. Never release a hostname still trusted by Auth. Check certificates, DNS and Resend again. A data incident requires stopping writes and a separately approved isolated restore and reconciliation of database and objects.

## Costs and ownership

Expected incremental hosting cost at pilot volume is $0/month. [Pages static requests](https://developers.cloudflare.com/pages/functions/pricing/) are free. Check [Supabase](https://supabase.com/pricing) usage (currently Free, Pro from $25/month), [Resend limits](https://resend.com/docs/knowledge-base/account-quotas-and-limits) (Free 100/day, 3,000/month), Actions usage, backup storage and annual Cloudflare Registrar renewal in billing. Review monthly with certificate status, quota alerts, bounces, access and recovery drills. No spending authorized.
