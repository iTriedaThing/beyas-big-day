# Part 1 · Review and invite with one operator login address

The primary operator has been verified in both tools. Retain the backup planner operator. The addresses here are fictional. Use the private record for verified identities. Any new role grant, real email or account change requires separate approval.

## A. Find or create the verified planner account

1. Open [Supabase Authentication → Users](https://supabase.com/dashboard) in **beyas-big-day**. Search for **operator@example.invalid**. A Cloudflare login or forwarding alias alone doesn't create a planner user.
2. If it is already confirmed, sign in to the [planner](https://app.ourbigdayplanner.com/) as the primary operator in a separate browser profile. Use the password reset option if necessary. Skip to B. If the user exists but is unconfirmed, complete verification first.
3. **Only if the primary user is missing**, use the backup planner operator **backup@example.invalid** in a separate profile. Open **Weddings & invitations → Invite someone**. Check pending invitations first. Select **New beta wedding** and send a single invitation to your own **operator@example.invalid** address. This sends real mail. Never select an existing wedding for this step.
4. Open the invitation in a signed-out browser profile. Create the planner account with the exact primary address, even if the message forwards to the backup operator. Open its email confirmation in that same profile. Sign in, then **stop before Create wedding**. A confirmed account is sufficient. If signup is blocked, leave signup controls and the invitation hook intact and resolve the verification problem first.
5. In the backup operator profile, under **Pending invitations**, use **Revoke link** on the unused setup invitation you just issued. Check the address and target. Do not revoke unrelated invitations. Verify the primary operator account still signs in. An empty wedding list is fine.
6. In Supabase **Authentication → Users**, confirm the primary operator address is verified. Copy its **User UID**. This is the planner identity, not a Cloudflare ID.

## B. Grant the planner role

1. Open [SQL Editor](https://supabase.com/dashboard) in **beyas-big-day**. Use a new private query as the project administrator.
2. Replace only `PASTE_VERIFIED_OPERATOR_UID` below with the copied UUID. Run once. This grants the ability to see and manage new-wedding invitations across the pilot. It does not grant membership of existing weddings.

```sql
insert into private.beta_operators (user_id)
select id
from auth.users
where id = 'PASTE_VERIFIED_OPERATOR_UID'::uuid
  and lower(email) = 'operator@example.invalid'
  and email_confirmed_at is not null
  and deleted_at is null
  and (banned_until is null or banned_until < now())
on conflict (user_id) do nothing
returning user_id;
```

3. Run this separate read-only check. A repeat grant can return zero rows if the role already exists.

```sql
select lower(u.email) as login,
       u.email_confirmed_at is not null as confirmed,
       b.user_id is not null as planner_operator
from auth.users u
left join private.beta_operators b on b.user_id = u.id
where lower(u.email) in ('operator@example.invalid','backup@example.invalid')
  and u.deleted_at is null
order by login;
```

4. The primary operator must show **true** in both columns. If absent or false, recheck the project, address, UID and confirmation. Keep the backup operator in place.
5. Sign out of the planner and back in as the primary operator. Open **Weddings & invitations** or **Your Big Days → Invite someone** if there is no wedding. Under **Invitation for**, confirm **New beta wedding** is selectable. No send is needed to check the menu. If an incoming invitation is visible, expand **Manage invitations you send**.
6. Open the [review dashboard](https://admin.ourbigdayplanner.com/) and authenticate through Cloudflare as the primary operator. Select **Refresh**. “No applications yet” is a successful empty result. Verify both tools work before moving on.

## C. Keep the backup operator

The backup operator retains planner invitation privileges. This role does not grant access to the review dashboard. Keep the Cloudflare allowlist limited to the primary operator.

## D. Daily use after verification

**Verified setup** — Use **operator@example.invalid** to review applications and to issue invitations. Sign in to the two tools separately. **backup@example.invalid** remains a backup planner operator.

### Direct invitation from the planner

1. In the [planner](https://app.ourbigdayplanner.com/), open **Weddings & invitations → Refresh invitations**. Check **Pending invitations** for the email before sending.
2. If you need a new invitation, choose **Invite someone → New beta wedding**. Verify the recipient and target, then select **Send invitation**. Check the result in the planner. Resolve any uncertain send status before retrying.
3. **You're done.** A direct invitation creates no application in Cloudflare. You can leave the dashboard empty. You do not need Part 2 or a manual **Mark invited** step for a direct invite.

### Invitation for an existing application

1. Open [admin.ourbigdayplanner.com](https://admin.ourbigdayplanner.com/). Refresh, filter by **Needs review** and select the request. Choose **Approve**, **Waitlist** or **Decline**. Approval does not send an invitation.
2. For an approved application, follow the planner steps above. Once the invitation is confirmed, reopen the same application and select **Mark invited**. This only updates the existing D1 record. It does not track acceptance. Revoke pending links in the planner.
3. The applicant verifies their email and creates their wedding using the seven-day link. They invite their partner to the same wedding and choose their permissions.

### Email and Part 2

The planner sends invitations from **invitations@ourbigdayplanner.com**. Use **beta@ourbigdayplanner.com** in Resend for beta correspondence. The primary operator login authorizes your actions.

[Part 2](02-Website-to-D1.md) keeps public applications closed. After a separately approved launch, the website will save applications directly in D1. The scheduled Worker handles acknowledgments, reviewer notifications and expiry. Ordinary inbound messages and direct planner invitations do not create applications.
