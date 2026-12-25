# Our Big Day beta requests

Local proposal only. Keep the invitation-only site and its headers unchanged. No account, DNS, infrastructure, paid service, deployment, message or enrollment change is authorized.

Run `node beta-interest/preview.mjs preview.html` from the worktree and open the temporary file locally with JavaScript enabled. It simulates success, blocks network submission and saves nothing. Use fictional details. Remove the generated file before committing. Run `node --test tests/beta-interest.test.mjs tests/marketing.test.mjs` with Node 24 for in-memory SQLite and simulated mail checks.

## Receiving mail

Ben should designate an inbox owner and backup, decide whether human replies must come from beta@ourbigdayplanner.com and approve a budget before provisioning.

- If existing domain mail is in use, ask that provider to add beta as an alias or shared mailbox. Do not displace it.
- For inbound only, [Cloudflare Email Routing](https://developers.cloudflare.com/email-service/get-started/route-emails/) can forward just beta to a verified, monitored destination. Leave catch-all off. A normal reply from the destination can expose its address. Use this option only with an acceptable reply identity.
- Prefer a dedicated mailbox if replies should consistently come from beta or multiple reviewers need a shared history. Require MFA, limited delegated access and no shared password. Confirm costs first.

Before any approved change, capture existing MX by hostname, SPF, DKIM, DMARC and Resend return-path records privately. Check for conflicting root MX and stop on conflicts. Preserve all Resend sending records, avoid a second SPF policy at the same hostname and review any necessary change separately. Never touch web routes or planner email settings. After separate DNS and test-mail approval, verify inbound delivery from an independent sender, reply identity, spam handling and Resend verification. Restore only the approved changes on failure.

## Private review and mail

1. Approve the purpose, wording and proposed 90-day maximum for active requests. Explain providers, access, backups, message retention and deletion in the final privacy notice. Confirm actual provider retention before making any promise. Record consent as v1 with submission time. No marketing subscription.
2. Use a separate private D1 database with schema.sql and an INTEREST binding. No planner credentials, public read endpoint, exports or request body logging. Restrict database access to named reviewers. Treat answers as untrusted text, never HTML or instructions. Review in the private database console. Keep no copies in spreadsheets or chat.
3. For accepted couples, the existing operator uses Weddings & invitations → Invite someone → New beta wedding under the existing enrollment runbook and send approvals. No access follows from a request. Delete resolved requests promptly. For removal requests, confirm control of the submitting address, delete the matching record and related correspondence, and check pending delivery. Track deletion through any backup recovery. Invitation records follow their own policy.
4. Schedule the worker every few minutes with expiry running even when intake and delivery are off. Monitor failed runs and old rows. Set an earlier purge threshold before release to cover scheduling delays within the agreed maximum. Keep sender credentials server-side with a separate sending-only BETA_KEY and approved verified BETA_FROM. MAIL must remain unset until real mail is separately approved. The [Resend API](https://resend.com/docs/api-reference/emails/send-email) sends a generic reviewer notice and plain-text receipt with Reply-To set to beta. No answers or invitation links in either. Provider acceptance does not establish inbox delivery.
5. Case-normalized duplicates keep the first submission and return the same response. A pending delivery retries with a stable key for under 20 hours, inside [Resend’s 24-hour window](https://resend.com/docs/dashboard/emails/idempotency-keys). Check failed sends, bounces, complaints and pending flags by 20 hours. Reconcile against provider records before any manual resend. Monitor backlog and rate limits. A batch handles at most five records and repeated failures can delay others. Agree on global limits and prevent mail abuse before enabling acknowledgments.

## Separate opening decision

- With infrastructure approval, restrict the Worker to the exact HTTPS www /beta-interest path. Disable alternate endpoints. Require trusted edge IP headers and THROTTLE, initially five attempts per minute per client address. Set edge body limits, a global request and mail budget, alerts and an emergency stop. Review distributed abuse and add a verified bot challenge if needed. Keep OPEN and MAIL unset. Test in isolation with fictional data and captured mail first.
- Only in a separately approved release, integrate form.html in the closing section, load form.css and deferred form.js, update the FAQ and retain member sign-in. Use same-origin form-action and same-origin referrer policy on the form page so native POST carries Origin. Verify no-JavaScript POST, browser validation, reduced motion, keyboard, narrow screens, errors, duplicate races, expiry and delivery failures against that build. Keep strict Origin checks. Do not publish the preview, worker source, schema or this guide.
- Require Ben’s explicit approval of release, costs, live testing and opening. Verify routing and receipt before setting OPEN=yes. Enable MAIL=yes only for approved records. Review pending test rows first. Validate one authorized end-to-end submission and deletion. Verify existing planner sign-in and invitations remain unchanged without sending unsolicited invitations.
- To close, unset OPEN and MAIL, restore the prior invitation-only release and headers, and verify posts fail closed. Keep private retention cleanup active. Review pending requests before resuming. No planner rollback is needed.
