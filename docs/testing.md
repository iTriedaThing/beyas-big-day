# Validation

1. Run `node scripts/setup.mjs` (includes check) and `node --test tests/*.test.mjs`. Check covers script and browser syntax, relative assets/imports and production configuration. No bundler, type checker or separate lint tool is required.
2. Start `node scripts/serve.mjs`. Run `node scripts/smoke-test.mjs development` in another terminal. Check both weddings, edit a fictional vendor, reopen as owner in a fresh tab and verify the change as partner in another tab. Verify partner cannot edit, the other port is unchanged, then reset and refresh. Mock separation alone proves nothing about RLS.
3. Run `psql -X -h 127.0.0.1 -p YOUR_LOCAL_PORT -U postgres -d FRESH_DISPOSABLE_DB -v ON_ERROR_STOP=1 -f tests/all.sql` against an empty, isolated local PostgreSQL 16 instance. Use a fresh local cluster or CI. Bootstrap creates cluster roles, publication and Auth/Storage stubs. Never use hosted connections. Suites exercise permissions, enrollment and migration upgrades at different schema versions, some inside rolled-back transactions. Include new migrations in the suite. Also rehearse the complete ordered chain on an approved blank stage.
4. GitHub Actions runs validation on PRs to main or staging, pushes to staging and manual dispatch with disposable PostgreSQL, synthetic config, both packages and local smoke. No publishing or hosted keys. Require the validate job in main branch rules after its first successful run.

## Mobile keyboard acceptance

Use a physical phone on a fictional-data preview. Record the device, OS, browser and whether the planner is open in a tab or installed. Check both modes separately where available. Start with Guest list search, then try Seating and Menu search and text, number and multiline fields in editor dialogs.

- Open at the normal fit-to-screen scale. Tap a search field and confirm it and the caret stay visible above the keyboard without a scale change. Type, move the caret, then dismiss the keyboard and tap the same field again.
- In Seating, tap **Search unassigned guests** with the field low on the screen. Check that the whole field clears the iPhone keyboard toolbar on the first tap. With the caret still in the field, swipe up and down past it and check that the page follows the gesture without snapping back.
- Switch between fields with the keyboard open. In a long editor, scroll to a field near the bottom and confirm the field and caret are visible, including while typing multiple lines. Close the dialog and verify page scroll and opener focus return.
- Pinch zoom before focusing and while editing. Check that the app preserves your scale and lets you scroll away from a focused field. Repeat with larger system or browser text settings. Check desktop layout and reception dragging as regressions.

Emulation can check layout, selection and simulated viewport changes. It does not verify the system keyboard or installed-app behavior.

## Hosted acceptance

Run `node scripts/smoke-test.mjs staging` after upload. The explicit alternatives are legacy (current Pages) and production (apex after cutover). These check assets, configuration and anonymous database permission denials without account writes. For broader coverage run `node scripts/check-public-access.mjs staging --menu`. A 401 alone is insufficient. Expect Postgres 42501. Stop on unexpected results.

On isolated staging only, verify the mail sink first. Follow the beta enrollment runbook using synthetic addresses. Check the following with separate browser profiles and record commit, project, date and results privately.

- Reject missing, wrong-address, expired and revoked links. Issue two New beta wedding invitations. Confirm both via captured mail, create independent weddings and retry each link without duplicates. Open a password recovery link and verify session cleanup.
- Invite a collaborator by copied link. Verify existing-account join, fresh-account confirmation, restricted view, denied writes, permission grant and revocation. Confirm no Resend traffic. Check session persistence in a fresh sign-in and synchronization in a second authorized member's session.
- In Manage feature access, change a permission using its dropdown and verify the new level in both a fresh owner session and the collaborator’s session. Remove the collaborator as an owner. Confirm that refreshing an open planner clears it, a fresh sign-in omits the wedding, and earlier links cannot restore access. Restore the collaborator and verify their previous grants again. Confirm a delegated feature manager can still change permitted grants and cannot remove or restore membership.
- Confirm an outsider cannot read or change the other wedding via the API, exports, private photos or live updates. Switch weddings during refresh, then sign out. Check phone layout and new-user Aisle setup. See the repository's VERIFICATION.md and BETA-ENROLLMENT-RUNBOOK.md.
- Block promotion on failure. Production mail tests require separate permission and controlled recipients. Never seed or reset a hosted database.
