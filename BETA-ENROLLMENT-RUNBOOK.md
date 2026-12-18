# Open beta enrollment

**During the domain move**, follow the [production checklist](docs/deployment.md) before issuing invitations. Confirm the live origin first. Pause sends during the switch. Historical setup instructions below refer to the original deployment. Do not re-provision, replay migrations or change the signup hook for a hostname change.

**Start here.** On November 24, 2026, both features were live on Pages and Supabase recorded [guest CSV import](supabase/migrations/20261125004151_guest_csv_import.sql) followed by [private wedding enrollment](supabase/migrations/20261125004206_private_wedding_enrollment.sql). The hosted project is `beyas-big-day` (`nennjenlgfkblsmpkzfr`). Its public Auth settings showed signups enabled, email/password enabled and email confirmation required. There were zero beta operators and zero planner invitations. The database hook rejected a missing invitation when called directly. Its connection to hosted Auth and real email delivery still need the checks below.

For a new Supabase project, follow [fresh-project provisioning](#fresh-project-provisioning) first.

1. **Close signup during setup.** In Supabase Authentication, switch off **Allow new users to sign up**. Existing members can still sign in. Under **Hooks → Before User Created**, select the Postgres function `public.before_beta_signup`, enable the hook and save. It checks the issued invitation, email address, expiration, and status. Keep the `private` schema outside the Data API’s exposed schemas. [Supabase hook guide](https://supabase.com/docs/guides/auth/auth-hooks/before-user-created-hook)
2. **Set up confirmation email.** Enable email/password sign-in and keep **Confirm email** on. Set the Site URL and allowed redirect to the deployed planner’s URL, including the trailing slash. For the legacy planner use `https://itriedathing.github.io/beyas-big-day/`. Configure custom SMTP for recipients outside the Supabase project team and keep the default implicit confirmation link in the signup template. [Supabase SMTP guide](https://supabase.com/docs/guides/auth/auth-smtp)
3. **Give yourself operator access.** In Authentication → Users, find your confirmed account by email. Substitute its UUID below and run this once in the project SQL Editor. Sign in to the planner and verify **Weddings & invitations → Invite someone → New beta wedding** appears.

   ```sql
   insert into private.beta_operators (user_id)
   select id from auth.users
   where id = '<verified-operator-uuid>'::uuid and email_confirmed_at is not null
   on conflict do nothing
   returning user_id;
   ```

   Confirm the returned UUID matches your account. Running the statement again for an existing operator returns no row.

4. **Rehearse with addresses you control.** With the hook active, switch signups on for the rehearsal. Verify signup without an invitation is rejected, then follow the [Aisle walkthrough](#rehearse-enrollment-and-aisle) to test a wrong email, real email confirmation, and a new wedding. If an invitation or email delivery check fails, switch signups off again.
5. **Open the pilot.** Confirm the support contact, post-wedding export and deletion options, recovery window and backup-expiry wording against the [pilot brief](wedding-planner-build-brief.md#invite-only-our-big-day-beta--november-24-2026). Verify the exit options you intend to offer with the test wedding. When ready, create a fresh **New beta wedding** link for the couple’s first participant and send it privately.

## Rehearse enrollment and Aisle

The Aisle frontend and migration went live on the hosted planner on November 24, 2026. Before issuing the test invite, sign in to Beya’s Big Day and check that **Ask Aisle** appears beside **Wedding settings**. You can leave the original guide closed and do the walkthrough in a new wedding. [Aisle migration](supabase/migrations/20261125044138_aisle_guided_setup.sql)

### Invite yourself as a new user

1. In your regular browser, sign in with your operator account. Open **Weddings & invitations → Invite someone**, choose **New beta wedding**, and enter an email address you control that has never registered for Our Big Day. Use a different address from your operator login. Click **Send invitation**.
2. Open **Start planning your Big Day.** in a different browser profile or on your phone while signed out. The invitation page offers **Sign in** above **Create your account**. In the signup form, try two different addresses you control, one unused and one with an existing account. For both, expect “Please use the email address that received this invitation.” The form should retain the entered email and allow a retry. In the Network panel, confirm neither mismatch calls Auth signup. Retry with the invited address and a password. The app should explain how to continue if a confirmation email arrives and offer sign-in or password reset for existing accounts.
3. Open the confirmation link in the test browser or phone. If your email app normally opens your regular browser, copy the link and paste it into the test browser. After confirmation, the planner should show **Create your private wedding**. Enter a display name, name the wedding **Aisle rehearsal**, choose a time zone, and click **Create wedding**. Expect Aisle to open at **Set wedding details**. Beya’s Big Day should be absent from the test account’s wedding list.
4. Paste the original planner invitation into the address bar of the signed-in planner tab. It should open the same wedding. Open the same link in a fresh tab, choose **Sign in**, and verify it opens the same wedding there too. Check **Weddings & invitations** if you want to confirm there is a single rehearsal wedding.

### Exercise the guide

1. Click **Set wedding details**. Check that the wedding name and time zone match enrollment. Set a test currency before adding any prices. Leave the wedding date, budget, and guest estimate blank, then save. Aisle should offer **Follow up with a vendor** and **Bring in your guest list**. Use **Review wedding settings** to verify your saved details.
2. Click **Pause setup**. Sign in as the test account on a second device, or sign out and back in. The planner should open with Aisle closed. Select **Ask Aisle → Resume setup**. You should return to the same two choices with your saved details intact.
3. For the vendor path, select **Add a vendor**. Enter **Rehearsal Florist** and enter **Ask for a quote** under **What will you do next?**. Save. Aisle should recognize the follow-up. Open **View vendors** and confirm the card shows your next step. Open **Ask Aisle** again and leave setup unfinished so you can test the CSV path in the same wedding.
4. Select **Import guest CSV → Download the blank CSV template**. Fill it with one fake household and two guests, using the same household name for both rows. Try `maybe` in one RSVP cell first. Upload the file and confirm the preview identifies the row and field and blocks import. Change it to `pending`, reload the file, verify the preview shows **2 guests across 1 household**, and click **Import guests**. Aisle should show **2 guests are in your planner**. Open **View guest list** and confirm there is one household with both guests.
5. Open **Ask Aisle** and click **Finish setup**. Expect **What to do next**, with **Budget** suggested if you completed both paths and have entered no expenses. Sign out and back in. Aisle should stay closed until you open **Ask Aisle**. Use **Review wedding settings** to add a date or guest estimate. Verify the vendor follow-up and guest list are still there, with no duplicates.
6. From the test wedding’s **Weddings & invitations** screen, invite a second address you control to **Aisle rehearsal**. After the feature permissions rollout, grant Vendors & quotes Edit and Guest list View. Open the link in a separate signed-out browser, verify the email, and join. Verify that the collaborator sees the vendors and guests and can update a vendor’s next step. Open **Ask Aisle** from the owner account. Neither test account should list Beya’s Big Day.

To test skipping on a clean start, invite a fresh address to a second test wedding. Save the details, then select **Skip this step and finish** before adding a vendor or guests. From the finished guide, follow its suggestion to **Vendors & quotes**, add a vendor with a **Next step** through the regular editor, and reopen **Ask Aisle**. The guide should recognize the follow-up and suggest the guest list.

## What to tell the couple

Open your private link, use the invited email address, and confirm it. If you already have an account, sign in. Enter your display name, wedding name and time zone. Aisle helps you finish your wedding details and choose your first task. Use **Ask Aisle** to resume or review the guide. To add your partner, open **Weddings & invitations**, select your wedding, and create a link for their email.

## Enrollment reference

### Fresh-project provisioning

Confirm the target Supabase project and obtain approval before applying migrations to a shared or production database. Keep signup disabled. Apply the files in `supabase/migrations/` in filename order using a migration workflow that records version history. The enrollment migration preserves existing weddings and memberships. Point the frontend at the chosen project and publish it before the rehearsal. Then use the opening checklist above to configure Auth and grant operator access. [Supabase setup in the README](README.md#set-up-supabase-administrative-review-before-applying)

### Invitations and membership

- **New weddings and collaborators.** An operator without a wedding lands directly on **Weddings & invitations**. The operator shares the invitation link privately, and Supabase sends the account confirmation email. After confirmation, a pending invitation is visible when the recipient signs in on another device. Accepting a new-wedding invitation creates the wedding and its owner membership together. After the feature permissions rollout, wedding owners choose explicit access levels on collaborator invitations and can change them under **Manage feature access**. Operator status alone grants no access to another couple’s data. Adding someone to the guest list grants no account access.
- **Pre-created accounts.** If an account can sign in but has neither a wedding nor a pending invitation, the beta operator sends **New beta wedding** to that account’s email address. The recipient can sign in with the existing account and select **Create wedding**. This gives the recipient access and opens the planner. Use **Invite someone** later to add a collaborator.
- **Links and retries.** Invitations expire after seven days. Reissuing an active invitation for the same email and wedding returns the existing link. **Revoke link** cancels a pending invitation, and you can create a fresh link after expiry or revocation. Reopening a link you already accepted returns you to the same wedding. To pause enrollment, turn off new signups and revoke outstanding links, including invitations for people who already have accounts.
- **Switching weddings and removing access.** Members of multiple weddings choose a wedding when signing in and can switch through **Weddings & invitations**. Removing an existing member requires administrative action.

### Smoke test after the feature permissions rollout

1. Open the smoke-test wedding as its owner. Choose **Weddings & invitations → Invite someone**. Use an alternate email that is still outside the wedding membership. Set **Guest list** and **Mood board** to **View** and leave the other cards at **No access**.
2. Open the link in a separate browser profile. Sign in with the invited email or create and confirm the account. Review the two grants and accept. Expect Guest list to open first, with full guest details and a Mood board card. Check that RSVP editing, replacing the board and sending invitations are unavailable.
3. As the owner, revoke Mood board access under **Manage feature access**. Refresh the invited account or wait for its next foreground poll. Confirm the board disappears and that reopening the original accepted link leaves its grant revoked.

The migration promotes existing memberships to owners in their own weddings and revokes outstanding legacy collaborator invitations. Reissue any of those links with explicit grants. Apply the migration and publish the matching frontend together after rollout approval. [Feature permissions](FEATURE-PERMISSIONS.md)

### Privacy verification

Use separate test weddings and accounts. From an account in a different wedding, confirm you cannot read or edit the rehearsal wedding or access its exports or private photos. With an account that belongs to both test weddings, switch weddings while a refresh is pending and confirm that records and exports only reflect the selected wedding. Sign out and confirm the planner clears. Use two hosted browser sessions to verify synchronization. [Hosted verification guide](VERIFICATION.md)

The local PostgreSQL suite covers the signup hook, invitation lifecycle, membership, and data boundaries. Run it on a fresh disposable database with `psql -X -v ON_ERROR_STOP=1 -d <test-db> -f tests/all.sql`. Test real Auth email delivery and Realtime against the configured hosted services.

### Invitation signup check rollout

Supabase recorded the migration as version `20261215044315` on the hosted Big Day project. The anonymous Data API returned `false` for unknown and malformed invitation IDs.

1. After rollout approval, apply [20261215044315_check_planner_signup.sql](supabase/migrations/20261215044315_check_planner_signup.sql) and verify the anonymous Data API RPC is available before publishing the frontend. Keep the `private` schema outside the Data API and retain the Before User Created hook and email confirmation settings. The browser stops before Auth if the RPC is missing, fails, or returns an unexpected response. Its error asks the recipient to retry.
2. Publish the frontend after the RPC is ready. In an approved rehearsal environment, repeat the two mismatch checks above, then submit the invited address and confirm the real email. Check sign-in and password reset guidance for a matching address that already has an account. Test expired, revoked and accepted links while signed out. These links should block registration. Sign in as the recipient and reopen the accepted link to verify it returns to the same wedding.
3. Verify the signup and acceptance boundaries with controlled accounts. Check that Auth still rejects a new signup that lacks a current matching invitation and that an unverified or wrong account cannot accept the link. Confirm a verified recipient can accept and that reopening or retrying acceptance does not create a duplicate wedding or restore revoked permissions.
4. Open a valid invitation with a different signed-in account, or use **Sign in** on the invitation screen to sign in with that account. Expect the account screen to show the unavailable-link warning once and remove the `invitation` query parameter while preserving other parameters and the page anchor. The account’s existing weddings and invitations remain available to select. Check that an unrelated single wedding or pending invitation stays unselected. Open an authorized wedding, return to **Weddings & invitations**, and refresh. The warning should stay gone. Repeat with an expired or revoked link.
5. Sign out and reopen the original email link in the same browser, then sign in with the invited address and continue. Repeat in a fresh browser session. If the access lookup fails temporarily, the browser should keep the link for **Try again**. A preview using legacy access can use **Refresh invitations** to retry when the lookup becomes available. Explicit sign-out clears the link even after an inconclusive lookup.

The anonymous preflight returns a boolean based on the invitation UUID and normalized email. It does not query accounts, return invitation details, change records, send email, or receive a password. Treat each UUID as sensitive until the link expires, is revoked, or is used. Someone who obtains a live UUID can test guesses for the invited address. Keep links private, revoke leaked links, and review request-volume controls for the RPC separately from Supabase Auth rate limits.

The direct public Auth signup response is a separate privacy risk. The rehearsal observed a hook rejection for an unused mismatched address and an obfuscated success response for a registered mismatched address. Supabase Auth looks up existing users before running the creation hook, so this change protects the app’s registration flow and leaves those provider responses as-is. The hook has no control over an existing user's response. Disabling public signup would also block the current invited signup path. Keep direct-provider privacy open and recheck it only in an approved environment with controlled accounts. [Supabase Auth signup implementation](https://github.com/supabase/auth/blob/master/internal/api/signup.go) · [Before User Created hook](https://supabase.com/docs/guides/auth/auth-hooks/before-user-created-hook)

## Planner invitation email

Edit the baseline wording in `supabase/functions/send-invitation/copy.js`. For a copy experiment, pass a variant as the third argument to `message(invite, id, variant)` in `mail.js`. The variant can override one field with `context => ({...invitationCopy(context), action: 'Get started'})`. Both formats use the same action and invitation URL.

Production enables email invitations in `docs/config.js`. Set `invitationEmail` to false during setup in a new environment. The email feature uses the existing invitation IDs and signup hook. A new recipient still needs the separate Supabase Auth confirmation email. Verify the custom SMTP settings in step 2 above.

### Rollout after approval

1. Verify a sending domain in Resend using the DNS records it provides. Disable click tracking for invitation links. Create a sending-only key restricted to the domain.
2. Apply `20261212214414_planner_invitation_email.sql` after the feature permissions migration. The migration adds private send history and two service-only RPCs. Existing invitations stay active.
3. In Supabase Edge Function secrets, set `RESEND_API_KEY` and `INVITATION_FROM` (a display name and verified sender address). The function also requires the hosted `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. Keep credentials out of browser config and Git.
4. Deploy `send-invitation` with JWT verification enabled. Check the deployed source supports `PLANNER_URL` before changing it. Set the exact live URL including trailing slash. It controls the allowed browser origin, logo and invitation link.
5. Set `invitationEmail` to true in `docs/config.js` and publish the frontend. Set it back to false to restore manual mode. To stop server-side sends, remove the provider key from the function secrets.

### Production domain acceptance

On the approved release set `PLANNER_URL=https://app.ourbigdayplanner.com/`. An unset value selects GitHub Pages in the transition version. Keep both exact Auth redirects through the outstanding link lifetime. Verify Confirm signup and Reset password use `{{ .ConfirmationURL }}`, no hardcoded legacy assets or link rewriting, and confirm SMTP separately. Invitations last seven days. Record the final legacy issue time and configured Auth expiry. New mail must link to the app, including `brand.svg`. Verify previously issued links in a clean session without copying tokens into evidence. Never use a real couple's wedding for rehearsals.

Use only approved fictional recipients and records. Record delivery versus spam placement separately under F05. If sending fails, pause retries, verify CORS, provider acceptance and the claimed attempt, then use the copy-link fallback from the correct origin if authorized.

### Verification

Use approved test addresses for a new wedding and a collaborator. Select **Send invitation**. Check that the email body omits permissions and the recipient address. The collaborator button uses the sender’s display name, for example **Join Alex’s Big Day**. Open it in a fresh browser and verify **Sign in** appears above **Create your account**. Check new account confirmation and sign-in for existing accounts. Confirm the access summary appears in the planner before joining. Verify the same pending status in a fresh session and as a second owner. Confirm a restricted member cannot send. Check that revocation invalidates the link.

**Last sent** records provider acceptance. Check Resend for delivery or bounces. Each invitation has a one-minute cooldown and each sender has ten attempts per rolling hour. Submitting the same active invitation again reuses its link. Use **Resend email** for an intentional repeat. If status is unknown, refresh after a minute and check the provider before retrying. **Show link → Copy link** remains available after a failure.

If the planner reports a missing sender or provider key, check the exact names `INVITATION_FROM` and `RESEND_API_KEY` in Edge Function secrets. After correcting the setting, use **Send email** on the pending invitation. If the provider accepted an email but the planner failed to record its status, check Resend before retrying.

Run `node --test tests/invitation-mail.test.mjs` for simulated delivery. The disposable PostgreSQL suite in `tests/all.sql` checks authorization, shared status, duplicate prevention and cooldown.
