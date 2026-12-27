# Our Big Day · Private application test after Section 4

**Completed successfully by the operator.** This is a historical procedure. The hostname is omitted. Use the operator’s actual private settings in place of all fictional addresses, IDs and tags. For an approved repeat, generate a fresh private package and match all inputs and queries to that package. Do not reuse the old ID, key or mail authorization.

**Goal** — Submit the website’s two-question form privately, see the answers in the real D1 queue, receive two real emails through Resend, and save an approval at [admin](https://admin.ourbigdayplanner.com/). Stop before inviting anyone.

Use the private [03A rehearsal package](Worker-reference.md#03a-temporary-rehearsal) once, on a **new temporary Worker only**. It serves the project form and script on a separate page. The intake and scheduled mail code come from 02B, with a fixed test ID, one allowed applicant address, one send attempt per message, and no expiry job. The test consumes two mail attempts from the daily allowance. No DNS, GitHub, planner or marketing changes are needed.

## 1 · Verify Section 4 and check for collisions

1. Open [www](https://www.ourbigdayplanner.com/) signed out. It should still say invitation only. Confirm **ourbigday-beta-intake** has no public URL, routes or previews and still has `OPEN=no` and `MAIL=no`. Leave those settings and any approved retention schedule alone.
2. Visit [admin](https://admin.ourbigdayplanner.com/) in a fresh private window. Expect a sign-in challenge. Sign in through Cloudflare as **operator@example.invalid**, select **All applications** and click **Refresh**. Expect “List refreshed.” Stop if access or loading fails.
3. Confirm you control both the test inbox (represented by **applicant@example.invalid**) and **beta@ourbigdayplanner.com**. Open the [D1 console for ourbigday-beta-requests](https://dash.cloudflare.com/). Run this read-only check.

```sql
SELECT
  (SELECT count(*) FROM interest WHERE lower(email)='applicant@example.invalid'
   OR id='obd-rehearsal-abcd1234' OR consent_version='rehearsal-v2-abcd1234') AS conflicts,
  (SELECT count(*) FROM interest WHERE requested_at>datetime('now','-24 hours')) AS applications_24h,
  (SELECT count(*) FROM mail_attempt WHERE at>datetime('now','-24 hours')) AS attempts_24h;
```

Proceed only with **0 conflicts**, fewer than 10 recent applications, at most 18 recent attempts and room for two sends in Resend. Leave any existing application alone. If this package has already sent mail, use a fresh test ID and package for another run.

## 2 · Put the private page behind sign-in

1. In [Cloudflare](https://dash.cloudflare.com/) → **Workers & Pages → Create application → Start with Hello World**, name the new Worker `ourbigday-beta-rehearsal`. If the name is taken, stop. Deploy just the empty starter with Access enabled. Attach no data or secrets yet.
2. On **this Worker only**, open **Access** or **Security → Manage Worker access**. Choose **All traffic → Cloudflare account members** and apply. Keep preview URLs off and the main workers.dev URL on. Skip account-wide settings, email-domain policies, routes and custom domains. [Cloudflare’s single-Worker instructions](https://developers.cloudflare.com/workers/configuration/cloudflare-access/)
3. Close all private windows, then open the private rehearsal URL in a fresh private window. You must get a sign-in challenge. If you see Hello World signed out, stop and fix Access. If the hostname differs, stop. The file requires the exact host configured in the private package.
4. In **ourbigday-beta-rehearsal → Edit code**, replace the whole starter module with the contents of **03A**. Deploy. Sign in as the primary operator at the rehearsal address and check that you see **Private rehearsal**. The file also checks the exact operator email on every request. Repeat the signed-out check before attaching D1.
5. In the rehearsal Worker’s **Settings → Variables and Secrets**, add **Text** `TEST_MAIL` = `no` and save. In **Bindings → Add binding → D1 database**, set the variable name to `INTEREST` and choose **ourbigday-beta-requests**. Bind production on this temporary Worker only. Leave previews unbound. Save and deploy. This grants the Worker read/write access to the real queue until cleanup. Leave the key and schedule absent for now.

## 3 · Submit and prove the answers were saved

1. At the private rehearsal URL, click **Request beta access**. Confirm the locked test address. Tick consent and try submitting both questions blank. Expect a prompt to answer one.
2. Enter **Sunday pancakes and a kitchen dance** and **A mini crossword at every place setting**. Click **Send our request**. Expect **Request received**. No email should arrive yet.
3. At [admin](https://admin.ourbigdayplanner.com/) click **Refresh**, search for the test address and open the **Needs review** entry. Check both answers and two pending mail statuses. In D1 run the following query. Keep it handy for steps 5 and 6.

```sql
SELECT id,email,ritual,detail,review_status,revision,attempts,
       notified,acknowledged,notified_id,acknowledged_id
FROM interest
WHERE id='obd-rehearsal-abcd1234'
  AND email='applicant@example.invalid'
  AND consent_version='rehearsal-v2-abcd1234';
```

Expect exactly **one row**, the original answers, `pending`, revision 0, attempts 0, both flags 0 and empty message IDs. Stop if anything differs.

4. Reload the private form, change the first answer to **Duplicate check**, tick consent and submit again. Refresh admin and rerun the query. Expect one row with the original pancakes answer. Close the form tab.

## 4 · Send the two real test emails

**This step sends real mail.** Continue only when ready. Check the Worker name before every save. Leave the Section 4 intake Worker alone.

1. In [Resend → API Keys](https://resend.com/api-keys) create `OBD rehearsal ABCD` with [Sending access](https://resend.com/docs/dashboard/api-keys/permissions) restricted to **ourbigdayplanner.com**. Use a separate key so you can revoke it afterward.
2. In **ourbigday-beta-rehearsal → Settings → Variables and Secrets** add a [Secret](https://developers.cloudflare.com/workers/configuration/secrets/) named `BETA_KEY`. Paste the key only there. Change the **Text** variable `TEST_MAIL` to `yes`. Save and deploy. This disables further test submissions.
3. On that same rehearsal Worker only, open **Settings → Triggers → Cron Triggers → Add**. Enter `*/5 * * * *` and save once. Allow [up to 15 minutes for propagation](https://developers.cloudflare.com/workers/configuration/cron-triggers/) plus the next five-minute tick. Complete this within 20 hours of the original submission.
4. Refresh admin and rerun step 3’s query. Allow the scheduled run to finish. Expect `attempts=1`, `notified=1`, `acknowledged=1` and two distinct IDs. One run attempts the pair. The rehearsal skips subsequent runs for this row, even after partial failure.

## 5 · Verify delivery and save an approval

1. In [Resend → Emails](https://resend.com/emails), match the two IDs and look for **Delivered** on the [event timelines](https://resend.com/changelog/email-events-timeline). Admin’s **accepted by Resend** confirms API acceptance. Check each inbox separately, including Spam.

| Inbox | Expected sender | Subject |
| --- | --- | --- |
| beta@ourbigdayplanner.com | requests@ourbigdayplanner.com | [TEST ABCD] A beta request is ready for review |
| applicant@example.invalid | beta@ourbigdayplanner.com | [TEST ABCD] We got your beta request! |

2. Neither email should contain the answers or an invitation. In the test mailbox click **Reply** and verify the destination is the beta inbox, then discard the draft. No third email is necessary.
3. Open the admin address in the reviewer notice. Sign in as the primary operator if prompted. Select **All applications**, **Refresh**, then select the test entry. Verify both mail statuses, choose **Approve → Confirm** and refresh again.
4. Expect **Approved** in admin and `review_status='approved'`, `revision=1` in D1. The message count stays at two. **Stop before Mark invited.** Approval records a decision. Only the separate planner invitation flow issues access, and a direct planner invite never creates a dashboard row.

## 6 · Remove the temporary access and record

1. On **ourbigday-beta-rehearsal** set `TEST_MAIL=no`, save, and remove its Cron trigger. Revoke only **OBD rehearsal ABCD** in Resend. Keep existing keys and schedules intact.
2. Disable the rehearsal Worker’s workers.dev address while Access is still on. Remove its D1 binding and delete only **ourbigday-beta-rehearsal**. Keep the D1 database, review Worker, intake Worker, and their Access and binding settings. If investigating a failure, keep the row until you finish.
3. Rerun step 3’s SELECT. Only if the one row is yours and you want to remove it, run this exact statement in the D1 console.

```sql
DELETE FROM interest
WHERE id='obd-rehearsal-abcd1234'
  AND email='applicant@example.invalid'
  AND consent_version='rehearsal-v2-abcd1234';
```

4. Rerun the SELECT for zero rows. Refresh admin and confirm the entry is gone. Leave the two mail counters alone. They stop counting after 24 hours. Mailbox copies remain separate. Verify [www](https://www.ourbigdayplanner.com/) still shows invitation only, admin still challenges signed-out visitors, and intake still has no public URL with both switches off.

## If a check fails

- **403 or sign-in loop** — Check the exact rehearsal hostname, the primary operator login and Worker-level All traffic policy. Keep Access enabled.
- **No saved row** — Check the production binding on the temporary Worker and `TEST_MAIL=no`. Verify the step 1 counts. Do not enter the record by hand.
- **Attempts still 0** — Check the temporary key name, switch, schedule events and row age. The production Worker deliberately skips the rehearsal tag.
- **Attempts 1 with a missing ID or email** — Check Resend activity before any retry. A send can succeed even if recording its ID fails. Disable rehearsal sending and revoke its key. Keep the row for diagnosis. Never reset flags or enable production mail to force delivery.

**What remains for launch** — This checks the form on a private page, live D1, real email and admin once you run it. It does not exercise the live marketing layout, www routing, production intake deployment or key, public rate limiting, bot controls, expiry or automatic retries. Keep the separate release checks in [Part 2](02-Website-to-D1.md) for those items.
