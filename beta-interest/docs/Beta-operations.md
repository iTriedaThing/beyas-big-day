# Beta mail and daily operations

## Resend setup and checks

The operator verified receiving, replies and threading for **beta@ourbigdayplanner.com** in Resend. SPF, DKIM and DMARC passed on retest. Preserve the existing Cloudflare receiving MX, sending records and DMARC policy. Do not recreate the mailbox or add another inbound router.

1. In [Resend Domains](https://resend.com/domains), check receiving and sending verification. In [Inboxes](https://resend.com/inboxes), verify access to the beta mailbox. Recheck quota and leave room for planner and authentication traffic.
2. Use a separate domain-restricted sending key stored as the intake Worker secret `BETA_KEY`. Keep invitation and authentication credentials separate. Never paste credentials into chat, Git or client code.
3. For a separately approved mail check, use controlled inboxes and fictional data. Inspect delivery events, inbox placement, authentication, Reply-To and threading. Distinguish provider acceptance from final delivery. See [Part 3](03-Private-rehearsal.md) for the completed rehearsal.

## What creates an application

After launch, website submission saves both answers and the email to D1. A reviewer can refresh [admin](https://admin.ourbigdayplanner.com/) before either email arrives. Ordinary inbound email, approval and direct planner invitations do not create D1 applications.

| Message | From | Recipient |
| --- | --- | --- |
| Reviewer notification | requests@ourbigdayplanner.com | beta@ourbigdayplanner.com |
| Acknowledgment | beta@ourbigdayplanner.com | Applicant |
| Manual planner invitation | invitations@ourbigdayplanner.com | Approved recipient |

The two application emails omit answers. Replies go to the beta mailbox. Treat responses as untrusted text and keep them out of logs, exports and chat.

## Review and invite

1. Sign into admin as the primary operator. Refresh, filter by **Needs review**, open the application and review both answers. Approve, waitlist or decline. Confirm the saved status after refresh.
2. Approval sends nothing. For an approved applicant, sign into the [planner](https://app.ourbigdayplanner.com/) separately with the same identity. Check **Weddings & invitations → Pending invitations**. Resolve uncertain sends before trying again.
3. When authorized, choose **Invite someone → New beta wedding**. Verify the email and target. Confirm the invitation in the planner before selecting **Mark invited** on the existing D1 application. Track acceptance and revoke pending links in the planner. A direct invitation without an application needs no dashboard action.

## Delivery and retention

- The pilot caps new retained applications at ten per rolling day and mail attempts at twenty. The scheduled job selects up to five eligible v2 applications younger than 20 hours, with at most three attempts spaced at least 15 minutes apart. Review pending records before enabling mail, regardless of approval status.
- Check `notified`, `acknowledged`, their message IDs and [Resend activity](https://resend.com/emails). Missing IDs can reflect a storage failure after a successful send. Reconcile by recipient and time before any retry. Never clear counters to force delivery.
- Approved scheduled cleanup removes applications aged 89 days or more and mail counters aged 24 hours or more. Confirm the schedule is healthy. Provider recovery copies and mailbox messages have separate retention. Handle early deletion requests through the private mailbox, verify the exact record and obtain authorization before removing it.
- [Part 2](02-Website-to-D1.md) covers closing the intake, keeping approved retention active and rolling back the marketing release.
