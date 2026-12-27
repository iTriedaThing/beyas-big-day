# Part 2 · Website applications and private review

**Completed setup reference. Repeat hosted changes only with approval.** The primary login is represented by operator@example.invalid. Select the correct account in each dashboard.

**Setup only. Public requests stay closed.** This replaces the email-entry instructions in the earlier guide and PDF. Retire `Private-email-worker.txt`. There is no inbox importer, manual D1 entry or new database in this plan.

**After a separate launch** a couple answers one or both screening questions on www, adds an email address and consents. The website sends the form to the intake Worker. It saves one application in D1. The admin dashboard can read it immediately on refresh, even if email delivery fails. A scheduled job uses Resend to send the couple a receipt and notify the beta inbox. You decide whom to invite.

## 1 · Check the two existing Workers

Open [Cloudflare Workers & Pages](https://dash.cloudflare.com/). Use the existing account and record the currently active version of each Worker for rollback. Keep the deployable Worker files private. The links below describe them. Obtain the verified originals before any redeployment.

| Worker | Private package reference | Purpose |
|---|---|---|
| [ourbigday-beta-review](https://dash.cloudflare.com/) | [02A · Admin](Worker-reference.md#02a-admin) | Protected dashboard at admin |
| [ourbigday-beta-intake](https://dash.cloudflare.com/) | [02B · Website intake](Worker-reference.md#02b-website-intake) | Website submissions, scheduled mail and expiry |

Check **Settings → Bindings → Production** in each. Both must show **INTEREST → ourbigday-beta-requests**. Previews must have no D1 binding. Keep preview URLs off. Do not recreate the tables or paste either file into the marketing site.

## 2 · Move the existing private dashboard to admin

1. In **ourbigday-beta-review → Security** (or **Access**), verify **Protected by Access → All traffic → Cloudflare account members** on this Worker. The code separately requires **operator@example.invalid**. Stop if protection is missing or limited to previews. Do not enable account-wide Access or trust an entire email domain. [Worker-level Access coverage](https://developers.cloudflare.com/workers/configuration/cloudflare-access/)
2. Check whether **admin.ourbigdayplanner.com** already has a DNS record, route or application. If it is in use, stop and resolve that conflict without overwriting it. In the review Worker, choose **Domains → Add Domain** or **Settings → Domains & Routes → Add → Custom Domain**. Enter only `admin.ourbigdayplanner.com`. Cloudflare creates the [DNS record and certificate](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/). Leave www, app, the root domain and all mail records alone.
3. Wait for the domain to become active. In a signed-out private window, visit [admin](https://admin.ourbigdayplanner.com/) and [its data endpoint](https://admin.ourbigdayplanner.com/reviews). Both should require Cloudflare sign-in. Stop if either exposes the dashboard or data. The old Worker only accepts its workers.dev address, so signed-in access on admin can return 403 until step 4.
4. In the **review** Worker, choose **Edit code**, select the active latest version, replace the entire single module with **02A**, then **Deploy**. This changes the allowed address to admin. The old workers.dev dashboard will stop working with this version.
5. Sign in through Cloudflare as **operator@example.invalid** at [admin](https://admin.ourbigdayplanner.com/). Click **Refresh**. Confirm “List refreshed” and the expected queue. An empty queue is fine. A load error is not. Sign out and recheck both URLs privately. Once verified, disable the review Worker's workers.dev URL and bookmark admin. Keep its custom domain and Access on.

**If the move fails**, keep Access on. Restore the previous protected review version and its protected workers.dev address. Do not weaken the email or hostname check.

## 3 · Prepare the intake Worker with submissions and mail off

1. In **ourbigday-beta-intake → Domains**, confirm workers.dev and previews are off, with **no routes or custom domains**. Do not attach www to this Worker.
2. In **Settings → Variables and Secrets**, add or confirm two **Text** variables. Set `OPEN` to `no` and `MAIL` to `no`. Save. The previous email-only test mode does not apply.
3. In the **intake** Worker, select **Edit code → latest active version**. Replace the entire module with **02B** and deploy. Recheck the binding, both switches and absence of routes. The previous locked starter cannot run scheduled jobs.
4. In [Resend API Keys](https://resend.com/api-keys), reuse a dedicated beta key if you have one securely stored, or create a **Sending access** key restricted to **ourbigdayplanner.com**. In the intake Worker choose **Settings → Variables and Secrets → Add → Secret**. Name it `BETA_KEY`, paste the key there and save. Never put it in the website, review Worker, files or chat. Leave the planner’s invitation key and SMTP alone. [Cloudflare secrets](https://developers.cloudflare.com/workers/configuration/secrets/) · [Resend permissions](https://resend.com/docs/dashboard/api-keys/introduction)
5. Check [D1 → ourbigday-beta-requests → Console](https://dash.cloudflare.com/) with this read-only query before scheduling.

```sql
SELECT count(*) AS applications,
       count(CASE WHEN requested_at <= datetime('now','-89 days') THEN 1 END) AS due_for_deletion,
       (SELECT count(*) FROM mail_attempt) AS mail_attempts
FROM interest;
```

6. **Scheduling activates deletion even with both switches off.** Confirm the expected empty queue and agree to the retention policy first. If data is unexpected or deletion is not approved, skip scheduling. Otherwise, in the intake Worker's **Settings → Triggers → Cron Triggers**, add one [schedule](https://developers.cloudflare.com/workers/configuration/cron-triggers/) of `*/5 * * * *`. Allow up to 15 minutes for changes, then check scheduled events for success. This removes applications aged 89 days or more and 24-hour mail counters. Inbox messages, recovery copies and planner data have separate policies.

## 4 · Verify closure and stop

- The [live website](https://www.ourbigdayplanner.com/) still says invitation only. No form, new www route, DNS change to www or marketing release is needed today.
- Admin requires sign-in. The intake Worker has no public URL, `OPEN=no` and `MAIL=no`. No test email should arrive.
- Optional local rehearsal with Node 24 from the beta feature checkout: run `node beta-interest/review-local.mjs`. Open both printed local links. Submit fictional details and refresh the local queue. This uses temporary SQLite and sends nothing. Stop with Ctrl+C.

**Stop here.** Do not enable either switch or publish the form. The dashboard and mail preparation can be completed independently of opening applications.

## Separate release checklist · For later approval only

- **Abuse controls.** The supplied intake checks the exact origin and path, consent, a hidden spam field, answer length, email format and an 8 KiB body limit. It refuses requests without a [rate limit binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) named `THROTTLE`. Include that binding in the reviewed deployment configuration with an unused numeric namespace, limit 5, period 60 seconds. It is per Cloudflare location. Plan edge controls and a server-verified bot challenge if needed. The pilot limits intake to ten retained new rows per rolling day and mail to 20 attempts, including retries. Monitor the shared Resend quota.
- **Website integration.** Prepare a separate marketing change using the existing form, styles and script. Preserve the demos and sign-in. Permit same-origin form submission and use same-origin referrer policy in both page and headers. After approval, route only `https://www.ourbigdayplanner.com/beta-interest` to intake with a [Worker route](https://developers.cloudflare.com/workers/configuration/routing/routes/). Never use a www wildcard or move the whole hostname. The static marketing deployment does not deploy Workers.
- **Rehearse privately.** Test the integrated form with fictional data in an isolated environment, a separate test database and captured mail. Confirm one row after duplicate submission, both answers unchanged, two generic messages, no answers in either, and no invitation. Verify expiry, blocked requests, failed mail and access denial. Confirm privacy wording and monitoring. Review recent unsent records before any real mail test. Live sending can process every eligible website record from the previous 20 hours, regardless of review decision.
- **Release and rollback.** Obtain explicit approval before opening requests or sending real mail. If paused, restore `OPEN=no` and `MAIL=no`, remove the exact intake route and restore invitation-only marketing. Keep approved expiry cleanup running. Mail already accepted by Resend cannot be recalled.

## Daily use after launch

1. The reviewer notice arrives at **beta@ourbigdayplanner.com** from **requests@ourbigdayplanner.com**. The couple’s receipt comes from beta. Replies go to beta. Ordinary inbound messages do not create D1 records.
2. Open admin as **operator@example.invalid**. Refresh, read the application and approve, waitlist or decline. Approval sends nothing.
3. In the [planner](https://app.ourbigdayplanner.com/), sign in separately as the primary operator. Check **Pending invitations**. Choose **Invite someone → New beta wedding**, verify the applicant email and send once. The invitation comes from **invitations@ourbigdayplanner.com**. The backup planner login remains available.
4. Confirm the invitation in the planner, then select **Mark invited** on the existing application. Direct planner invitations still work independently and never create a D1 row.

**Maintenance note.** These are single-file dashboard packages based on local commit `ac6232f`. 02A pins admin and replaces the static closure badge with “Private review.” 02B limits scheduled messages to website consent version v2 and links the reviewer to admin. Before regenerating or switching to automated deployments, carry these changes into the source configuration. The earlier build script still targets workers.dev.
