# Private Worker packages

Keep the deployable files in the operator’s private workspace. These notes capture the differences needed to reconcile the feature source. Never upload Worker code, configuration or keys as marketing assets. The original packages were assembled from local commit `ac6232f`. Compare against the actual deployed versions before any replacement.

## 02A Admin

`02A-Admin-Worker.txt` belongs only to `ourbigday-beta-review`. The feature sources are operator-build.mjs, operator.mjs, review.mjs and the review HTML, CSS and JavaScript.

- The deployed design pins the origin to `https://admin.ourbigdayplanner.com`. The earlier generator targeted workers.dev. Preserve the “Private review” badge.
- Worker-level Cloudflare Access must protect all traffic. Check the exact primary operator email via the authenticated runtime identity on every request, including assets. Fail closed if missing. Never trust a client-supplied identity or an entire mail domain.
- Bind production `INTEREST` to `ourbigday-beta-requests`. Keep previews unbound. Changes require a valid status transition and matching revision. The dashboard neither sends invitations nor needs a Resend key.

## 02B Website intake

`02B-Website-Intake-Worker.txt` belongs only to `ourbigday-beta-intake`. Review intake.mjs, mail.mjs and worker.mjs together. Use schema.sql only with isolated test storage. Never bootstrap the existing hosted database.

- Preserve the exact www origin and POST path. Verify the `INTEREST` and `THROTTLE` bindings. Only validated, consented submissions enter D1. Duplicate email submissions preserve the first answers.
- The private package restricts scheduled mail selection to `consent_version='v2'`. Carry this filter into the source before rebuilding. The reviewer notice links to the admin origin. No applicant answers belong in mail.
- `OPEN` governs intake. `MAIL` governs scheduled delivery with the private `BETA_KEY`. Both stay set to `no` until a release is approved. A configured schedule still performs cleanup while mail is off.
- Verify [mail limits and diagnostics](Beta-operations.md) and [Part 2](02-Website-to-D1.md) before enabling either switch.

## 03A Temporary rehearsal

`03A-Private-Rehearsal-Worker.txt` served a private copy of the website form and script under an Access-protected host. It required the primary identity, a single fixed test recipient, a unique application ID and a dedicated consent tag. Its scheduled query targeted just that row. It allowed one delivery attempt per message and performed no retention deletion. `TEST_MAIL=no` permitted the controlled submission. Switching to `yes` stopped submissions and enabled the test pair.

This package is retired. Its isolated checks did not exercise the production rate limiter or mail retries. A repeat requires new identifiers, a new scoped key and fresh authorization. See [Part 3](03-Private-rehearsal.md).
