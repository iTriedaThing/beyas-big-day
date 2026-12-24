# Our Big Day public site

## Review

Run `node scripts/serve-marketing.mjs` from this checkout with Node 22+ and open http://127.0.0.1:4176/. Pass a free port as the first argument if needed. Stop with Ctrl+C. Restart for header changes. No build, account, environment variables or package installation. The server reads only public assets. Keep the separate planner demos on their automatic ports.

[The HTML](marketing/index.html) is the source of truth for customer copy. The browser loads local images, CSS and a deferred script. The feature selector progressively enhances ordinary links. With scripts disabled, all four articles remain readable, navigation stays expanded and the example gives both balances. FAQ disclosures use native details elements. Feature screenshots are static. Use the Try buttons for interactive examples. Test keyboard navigation, phone menu and Escape, venue selection, all links, reduced motion and JavaScript disabled before release.

## Interactive feature samples

In Features, choose a tab and use its **Try** button. The screenshot gives way to a small editor. Tabs share one fictional wedding until reset or reload. **View screenshot** keeps the sample intact. The separate two-venue illustration still shows its fixed comparison. No setup is required for the sample.

- Add up to three expenses to the two examples. Change the agreed price and amount paid to recalculate booked, paid and owed in USD.
- Add three guests to the three examples. Change a reply to update the ring and attendance counts. **Seat guests** opens the reception. Pending guests can be seated. Declining releases a chair.
- Try the garden table or add up to two more tables. Drag a name to a numbered chair or drop it on the table for the first free number. Alternatively select the guest, then a chair. Select the name in the roster to unseat them. Edit the table to change its shape, choose four, six or eight chairs, and drag a chair along the edge or use the numbered selector and arrow buttons. Save or cancel the draft.
- Insert three more activities into the sample wedding day. Changing the time reorders the list.

Only sample state in the current page is updated. No browser persistence, saves to a wedding, exports, external requests for data, invitations or sharing. Limits guide the demonstration. Any client-side code is inspectable and editable by the visitor. Real planner access remains subject to authentication, invitations and backend permissions.

The compact controls in `marketing/demo.js` and `marketing/demo-seating.js` wrap an in-memory model in `marketing/sample.js`. The checked-in `marketing/demo-core.js` includes selected standalone declarations from the planner itself. This covers money calculations, RSVP counts, chart rendering, guest eligibility, chair assignment and geometry, time validation and sorting. No application shell, credentials, API client or fixture server is shipped. If these declarations change, review them, run `node scripts/sync-demo-core.mjs` from the checkout root, inspect the generated diff and run the tests. Never hand-edit the generated module. Deployment still uses only the static marketing directory.

### Demo validation

- 210 Node tests passed, including six new checks for source consistency, sample limits and behavior. The two local fictional planner smoke tests passed.
- Tested the editors in Chrome from 320 to 1920 CSS pixels. Tested mouse and emulated touch drag, keyboard assignment, changing an RSVP after seating, invalid payments, edit cancellation, reset, reload, no browser storage, reduced motion and fallback if the module fails. Physical phone verification remains separate.
- Mobile Lighthouse on the revised local page scored 95 performance and 100 each for accessibility, best practices and SEO. LCP was 1.9 s, TBT 200 ms and CLS 0.075. These measurements supersede the initial design audit below. The audit measures the landing state. The interactive controls were exercised separately.

## Routing observed December 23, 2026

Public HTTPS checks from this workstation found the app root and production release JSON on Cloudflare at `https://app.ourbigdayplanner.com/` with commit `c41a082f07769ea61e2923dbbfdb15facc394022`. The legacy GitHub Pages path served the move page. Staging served a static notice. The apex and www did not resolve here. These are external observations, not a dashboard or authenticated check. Recheck DNS records, rules, project associations and certificates before action. The earlier proposed apex canonical in the environment notes is superseded for this project by **www**. Keep app and staging separate.

No sign-in, invitation, token or query forwarding on the marketing origin. All member links go to the fixed app root. Existing invitation recipients should use their original links. No Supabase client, Resend, third-party scripts or tracking. The marketing sitemap contains only the public root.

## Sources

- The brand, botanical line drawing and touch icon are copies of the project's `docs/brand.svg`, `docs/botanical.svg` and `docs/icon-192.png`. Georgia, system UI fonts, ink, plum and sage follow `docs/styles.css` and `docs/tokens.css`. The four navigation icons are original inline paths. Public styles do not read wedding settings.
- The dashboard, phone, payments, RSVP, seating and itinerary WebPs are cropped Chrome captures of the real planner at the revision above. Start the fictional demos, open Iris & Rowan as owner, and use the Budget, Guest list, Seating chart → Floor plan and Day-of itinerary views. For this shoot only, the local mock snapshot was populated in the capture session with a $20,000 cap, 90 guests (68 attending), extra tables and four additional expenses. The five amounts paid were $1,350 for food, $1,400 for the venue, $800 for photography, $400 for flowers and $550 for music. Capture at double density, excluding local banners and account controls. The phone frame and window bar are decorative. The venue illustration is a what-if calculation with a fixed deposit and one scheduled installment, separate from the screenshots. It does not move money or book vendors. No recording was found in the checkout or local Videos folder. The social JPEG comes from the finished hero.
- The built-in image generator created the decorative watercolor. Optimized files are [sprig.webp](marketing/images/sprig.webp) and [sprig-small.webp](marketing/images/sprig-small.webp). The generation prompt follows.

> Create one isolated high quality botanical watercolor illustration on a fully transparent background, portrait 2:3 composition. Premium modern fine-art wedding stationery. An airy asymmetrical spray of fine, gracefully arching olive branches with long pointed muted sage and silvery eucalyptus green leaves, a few softly drooping tiny delicate dusty lavender and pale mauve wildflower spikes and small pale ivory white cosmos blossoms with ochre-gold centers. The stems originate together at lower left, loosely fan up and out towards upper right with a few arching stems reaching right. Softly variegated transparent pigment, detailed hand-painted brush work, calm natural colors with some deep forest accents. Fine individual leaves, airy spaces between fine stems; natural sophisticated botanical study. Show complete sprig including all tips with narrow clear margin. Absolutely NO paper background, wash outside the leaves, shadow, ribbon, frame, text, logo, letters, other objects or surface.

## Enrollment is closed

Existing operator invitations, account creation hooks and authenticated feedback cannot serve as anonymous interest intake. No monitored public mailbox was confirmed. The site explains the current status and offers member sign-in. **Do not upload beta-interest/**. Its proposed form and server handler are unconnected. They collect only email, do not call the planner and do not send mail.

Opening enrollment requires separate approval of purpose, privacy copy, retention and deletion, operator access, abuse controls, infrastructure, cost and deployment. If approved for a separate Cloudflare Worker, limit the route to `https://www.ourbigdayplanner.com/beta-interest`, disable alternate public endpoints, bind an isolated [D1 database](https://developers.cloudflare.com/d1/worker-api/prepared-statements/) as INTEREST and an [approximate rate limiter](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) as THROTTLE (initial suggestion, 5 requests per minute per client address). Never bind production Supabase credentials. The proposed isolated schema has not been applied.

```sql
CREATE TABLE interest (
  email TEXT PRIMARY KEY NOT NULL,
  requested_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
```

Keep OPEN unset until approval. Check behavior with fictional addresses in an isolated harness, including concurrent duplicates, invalid input, honeypot, limits and storage failure. Require the edge to supply the real client IP. Avoid request body logging. Review limits and stronger bot controls before a campaign. With approval set OPEN to yes, allow only same-origin form posts in the public CSP, integrate [the form](beta-interest/form.html) into the closing section, update all enrollment wording and verify end to end. A successful insert or conflict is acknowledged identically. If unavailable, restore closed copy and CSP, unset OPEN, and preserve accepted records per the approved retention plan.

## Publication and rollback

The live site uses the separate Cloudflare Pages Direct Upload project `ourbigdayplanner-marketing`. The bare domain redirects to https://www.ourbigdayplanner.com/ with a 301. Routine releases require no DNS changes.

### One-time setup

In GitHub Settings > Environments, create `cloudflare-marketing`. Allow deployments only from the branch `main` and leave required reviewers off for automatic releases. Add the environment variable `CLOUDFLARE_ACCOUNT_ID` and the environment secret `MARKETING_CLOUDFLARE_API_TOKEN`. Use a dedicated token with Cloudflare Pages Edit on the owning account. This permission spans Pages projects in that account. Protect workflow changes through PR review and keep the planner's environment and credentials separate. Never put a token in the repository.

### Routine releases

- Review the PR and its validation before merging. A merge changing `marketing/**` authorizes automatic publication of that directory. The [marketing workflow](.github/workflows/cloudflare-marketing.yml) runs the marketing tests and syntax checks, verifies the current project production branch, uploads only the static site and checks the live homepage, files and 404 against the checkout. The first deployment needs the environment above.
- Marketing tests, tooling, this guide and the separate beta intake code alone do not publish the site. The workflow never deploys the beta Worker or configures email. A mixed change also starts the separately approved planner release. Planner approval does not delay marketing, so coordinate dependencies before merging.
- For a first run or retry, select Actions > Cloudflare Pages marketing > Run workflow > main. Check the deployment result and record the commit and deployment ID. A failed live check occurs after publication and does not undo the deployment. Check cache headers, interactive previews, sign-in links and mobile layout. Use new names for changed cached assets.
- For an authorized rollback, pause new releases, restore the previous successful production deployment in the marketing project's Pages dashboard, verify www and revert the affected source through a PR. A manual workflow run republishes current main. Do not redeploy the planner or change DNS to roll back marketing.

## Initial landing page validation on December 23, 2026

- Node 24 setup, checks and fictional smoke passed. 204 tests passed both serially and in the standard parallel rerun after a transient failure of the existing busy-port test under parallel load. Chrome verified a fictional vendor save, a fresh owner session, view-only partner, independent second wedding and reset. No local PostgreSQL executable was available. Leave the disposable SQL suite to PR validation.
- Reviewed full-page Chrome captures at 375, 390, 768, 1024, 1440 and 1920 CSS pixels. Document width matched every viewport. The browser checks exercised skip link, menu, Escape, feature switching and image decoding, both package balances, accordion, fixed sign-in destinations, backstop without JavaScript, smooth scrolling and reduced motion. No third-party requests. Emulation does not cover physical devices or other engines.
- Lighthouse 13.9.1 mobile on loopback with release headers scored 100 performance, 100 accessibility, 100 best practices and 100 SEO on the final standalone run. FCP 1.0 s, LCP 1.2 s, TBT 40 ms, CLS 0. Results vary with load. Earlier measurements during iteration ranged from 75 to 99 performance. Recheck the real HTTPS origin after approved release.
- Review screenshots, the local report and a silent 22-second scroll tour are supplied separately from the deployable folder. No hosted changes or acceptance tests were performed.
