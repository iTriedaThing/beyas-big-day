# Part 4 · Prepare public beta requests

**Next task** — Prepare integration and testing while public requests stay closed. Provide short, step-by-step instructions. Use local checks and avoid browser control. Seek explicit approval for hosted changes, account changes, DNS, charges, real mail, publishing, merging or opening requests. Previous rehearsal approvals have expired.

## Start in the right checkout

This documentation branch was cut from `origin/main` at `d08f361`. The full beta implementation was developed separately on local branch `feat/beta-requests` at `ac6232fae058e080949bbe1185b2e70b40c47e19`. At handoff it had five commits outside main. Pulling the docs alone does not retrieve those commits.

1. From the original clone of `iTriedaThing/beyas-big-day`, locate the existing implementation. Leave other worktrees intact.

   ```sh
   git fetch origin main docs/beta-application-handoff
   git worktree list
   git branch --all --list '*beta*'
   git log --oneline origin/main..feat/beta-requests
   git show origin/docs/beta-application-handoff:beta-interest/docs/04-Public-beta-handoff.md
   ```

2. In the feature worktree, run `git status -sb`. Read AGENTS.md, CONTRIBUTING.md, MARKETING.md, beta-interest/README.md and the [Worker reference](Worker-reference.md). If the feature branch is missing, locate the original clone or obtain the implementation from its owner before changing anything. The small starter form and Worker on main are insufficient.
3. Reconcile the feature branch with current `origin/main` before further development. Preserve unrelated work and review both the marketing and Worker differences. Keep this PR documentation-only. Do not merge a PR to pick up these notes.

## What passed

- The primary operator can review and issue planner invitations using the same email with separate sign-ins. A backup planner operator was retained. See [Part 1](01-Operator.md).
- The [Part 2](02-Website-to-D1.md) design uses two Workers bound to the same private D1 database. Access and an exact identity check protect [admin](https://admin.ourbigdayplanner.com/).
- The operator reported successful [Part 3](03-Private-rehearsal.md) completion including duplicate protection, two real emails, a saved approval and cleanup. That temporary Worker used a separate host, key, consent tag and one-attempt schedule. Never install it on the live intake or dashboard.
- A read-only check of [www](https://www.ourbigdayplanner.com/) returned HTTP 200. Both Beta access links led to the invitation-only section and the FAQ said requests were closed. No live application was submitted. Reconfirm current settings before release.

## Remaining work

1. **Integrate the form locally.** Use the feature branch’s form.html, form.css and form.js. Update the invitation-only FAQ together with the section. Preserve demos, sign-in, responsive layout, keyboard access, reduced motion, consent and the one-or-both answer rule. Check native and scripted submissions, same-origin referrer policy and CSP in both HTML and headers.
2. **Reconcile the private packages.** Carry the 02A admin hostname and exact operator check, and the 02B consent filter and dashboard link into source. Check D1 bindings, disabled previews, restricted sending secret, approved cleanup schedule, daily caps and `THROTTLE`. Confirm the production intake still has no public route, `OPEN=no` and `MAIL=no`. Keep it closed.
3. **Validate in isolation.** Exercise an integrated preview with fictional data, disposable storage and captured mail. Cover abuse limits, duplicates, errors, scheduler retries, expiration, unauthorized requests, static packaging and the closed state. Recheck the privacy notice and provider retention. Follow repository testing instructions. Private rehearsal alone did not cover production wiring, public rate limits or retries.
4. **Prepare a release proposal.** Separate the static marketing change from Worker deployment. Plan only the exact HTTPS route `https://www.ourbigdayplanner.com/beta-interest`. Never route all of www. Do not change apex routing, planner auth, invitation sending or existing mail DNS. Check pending v2 requests from the last 20 hours before enabling mail. Any eligible decision status could receive mail.
5. **Stop for approval.** Present the backend, route, switch and marketing sequence, a controlled live verification plan and rollback. If later authorized, verify a single controlled request across D1, Resend and admin. Roll back by closing both switches, removing only that route and restoring the invitation-only marketing release. Preserve admin protection and approved expiry cleanup.

[Daily operations](Beta-operations.md) remain manual. Approval saves a decision. Only the planner issues access.
