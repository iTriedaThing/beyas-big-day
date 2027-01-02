# Beya’s big day budgeting

Beya is Ben + Maya’s couple name. The individual partners are Ben and Maya.

Our Big Day is a private wedding planner. Beya’s Big Day is the original couple’s wedding. GitHub Pages serves the browser app from `docs/`. Supabase provides authentication, Postgres, row-level security, live updates, and private photo storage. The planner covers budgeting, vendors, guests and RSVPs, checklists, scheduling, inspiration, the day-of itinerary, menus, and seating. See the [build brief](wedding-planner-build-brief.md) and [beta enrollment runbook](BETA-ENROLLMENT-RUNBOOK.md).

## Public landing page

Run `node scripts/serve-marketing.mjs` to preview the independent public site. See [marketing review and release notes](MARKETING.md) for verified routes, assets, testing, closed beta status and deployment boundaries.

## Production hosting transition

[Operations and recovery](docs/production-operations.md) · [Release steps](docs/deployment.md) · [Validation](docs/testing.md)

Target `https://app.ourbigdayplanner.com/` on Cloudflare Pages Direct Upload. Activation requires approval and live acceptance. Keep the existing Supabase project. Hosted staging is a notice only and does not gate this release. Verify the old URL and Pages source after any visibility change. Treat main as publishing until verified otherwise. The original Pages instructions below apply only while it serves the planner.

## What ships

- [Our Inventory](INVENTORY.md) connects shopping, receipts, DIY arrangements, reception tables, packing, printable setup instructions and returns. It appears after both Inventory migrations. See the [acceptance checklist](INVENTORY-CHECKLIST.md).

- Shared wedding colors with a forest-green, eggplant, lilac, and sage theme for existing weddings, with original botanical SVG artwork, responsive cards, RSVP/progress charts, and a wedding countdown directly below the page subtitle on every section. No external fonts or new package dependencies.
- Household contacts and mailing addresses; separate save-the-date and invitation sent dates; individual guests and unnamed companions; partner-entered yes/no/pending replies; relationship tags, gifts, dietary flags, guest requests, and separate caterer confirmation. Counts are per person, mailing progress per household, and dietary counts include attending guests only. Guests can be attributed to Ben, Maya, or Together/unspecified. Confirmed deletion moves a household or individual guest into the wedding Archive when the archive migration is enabled. Active guests can be exported to CSV, including attribution.
- An editable shared checklist with 22 optional starter tasks, planning windows, completion progress, assignees, relative deadlines, fixed dates, and upcoming/overdue summaries. Starter imports deduplicate by wedding and template key. Calendar-month offsets clamp to the last valid day; final-month/week/day windows use explicit day offsets. Setting/changing the wedding date updates relative dates and the countdown, while fixed deadlines stay fixed.
- Email/password sign-in for administrator-provisioned accounts, email-link confirmation and password recovery, shared wedding settings, editable categories and item targets, planned expenses, and booked agreements.
- Vendor contacts and side-by-side package quotes, including fixed/per-guest prices, saved headcount, inclusions, ratings, and notes. Checklist notes, vendor notes, package inclusions and notes, and comparison answers preserve line breaks and blank lines. A preferred quote contributes once to forecast. Booking updates the existing expense; unused quotes stay available. Booked quotes are preserved; agreed-price changes require an amendment with history.
- Deposits, payments, refunds, dated installments, partial balances, overdue flags, vendor credits, separate payer/recorder attribution, category overages, and exact dollar tables.
- **Add expense → Purchase paid in full** records the agreed purchase and its payment in one database transaction. One save, no deposit workflow. Zero-cost purchases record an explicit zero agreement without a payment.
- Budget vs. paid bars (with Forecast comparison), net-payment breakdown, and separate expense/payment CSV downloads. Exports use integer cents and escape spreadsheet formulas in user-entered text.
- “Budgeted amount” replaces the user-facing expense “target” label; API/CSV `target_cents` remains backward compatible. Forecast is clickable across the whole card, and the chart retains its Paid/Forecast choice through polling and partner updates. Wedding settings use a time-zone dropdown, retaining saved aliases.
- Payment/refund edits update amounts, type, date, payer, notes, expense, and installment, with optimistic versions and private before/after history. Unbooking returns an agreement to planning, clears quote selections, keeps payments/history, and pauses installment reminders until rebooking.
- Confirmed deletion covers categories, vendors, expenses, quotes, installments, payment/refund records, households, guests, tasks, events, and picture attachments. Related deletion effects are explained before confirmation. With the archive migration, Delete hides the selected item and its dependent records. After the feature permissions rollout, Archive viewers see only entries from features they can view. Restore and permanent deletion also require permissions on the affected records.
- Vendors/venues have overall 1–5 ratings, displayed highest first independently of offer ratings, clickable website links, and private JPEG/PNG/WebP attachments up to 5 MB each. Below the rating, each card lists its upcoming tours from Schedule with the date, wedding-local time, and location.
- **DJ songs** on the checklist opens shared notes for song titles, artists and requests. The first save creates a “DJ songs” task in the 6–9 month window. The shortcut finds the first unarchived task with that title, including completed tasks. Renaming or archiving it leaves its notes there and frees the shortcut for a new list. Editors can save up to 4,000 characters. Viewers can read the task notes.
- **Schedule** combines tours, tastings, appointments, open dated tasks, and outstanding booked installments in one chronological agenda. Events have a local date, optional local time, location, vendor link, notes, and completion state. Editing a task/payment uses its original record.
- **Mood board** stores a public Pinterest board URL and displays Pinterest’s official board widget in a sandboxed frame. Planner sync keeps the preview in place while the board link stays the same. **Refresh board** reloads the preview on demand. Pinterest shows up to 50 Pins. Secret boards, blocked third-party content, or cookie/login requirements may prevent a preview. A direct link is available. See [Pinterest widget documentation](https://developers.pinterest.com/docs/web-features/widgets/).
- Version-filtered edits detect simultaneous changes. Payment UUIDs and unconfirmed save payloads survive reloads in the same tab. Owners receive Realtime changes and check for missed updates every 120 seconds while visible. Collaborators and owners with unconfirmed or interrupted connections check every 20 seconds. Returning to the planner, reconnecting and pressing **Refresh** also request current data.

### Wedding Archive

The Archive appears for wedding owners once the [archive migration](supabase/migrations/20261128152502_wedding_archive.sql) is installed. Members keep their usual Delete buttons and typed confirmations. Archiving changes only the selected item's `is_active`. Dependent items disappear from the active planner, totals, pickers, photos and exports. Restore brings back eligible items and respects independently archived children, newer seating assignments and other inactive parents. Resolve a reused name by renaming the active item before restoring. A comparison checklist owns its criteria, columns and answers. Removing a column or deselecting a dish remains an ordinary edit. The checklist's Archived filter opens the same owner-only task entries.

Permanent deletion previews the affected records, including separately archived descendants. The owner must type `DELETE` again. File cleanup uses the private Storage API and retries when an owner next opens the planner. Private edit history remains. Historical alpha deletions stay out of the Archive. Existing intentionally archived tasks, guests and households remain recoverable.

Supabase recorded the archive migration as version 20261128152502 on November 28, 2026. The rollout granted ownership to Ben and Maya on the existing alpha wedding. Hosted database-role checks verified Archive visibility for both owners and denial for the ordinary membership. This migration has already been applied to the hosted project.

**Existing wedding owners.** Membership is wedding-specific. New wedding founders receive ownership and direct partner provisioning names both owners explicitly. Invitations to an existing wedding create ordinary memberships. For the existing alpha wedding, the rollout operator must verify the wedding UUID and the two partners' Auth user UUIDs. Apply the following in the same reviewed rollout transaction as the migration, substituting those verified IDs. This grants ownership only to the two existing memberships.

```sql
do $$
declare
  w uuid := '<verified wedding UUID>';
  partners uuid[] := array['<first verified Auth UUID>','<second verified Auth UUID>']::uuid[];
  changed integer;
begin
  update public.wedding_members set is_owner=true where wedding_id=w and user_id=any(partners);
  get diagnostics changed = row_count;
  if changed<>2 then raise exception 'Expected two distinct existing partner memberships'; end if;
end $$;
```

**Adding deletable features.** Register the entity in `private.archive_types`, define its owned relationships in `private.archive_links` and install the corresponding active-row policies, foreign keys, and archive cleanup trigger in its migration. Extend the dependency view for the purge preview. Identify optional references and file cleanup explicitly. Use the existing versioned Delete RPC and confirmation UI. Add a local SQL regression for parent-only archive, restore, purge impact, and owner isolation. The archive suite also runs the migration against pre-existing alpha data.

The [vendor photo upload migration](supabase/migrations/20261128154300_fix_vendor_photo_upload.sql) lets Storage check a new upload before the planner saves its attachment record. The upload policy is limited to the vendor photo bucket and the upload operation. Gallery downloads still require an active attachment. Supabase recorded this migration on the hosted project as version 20261128154300 on November 28, 2026.

## Local development

The feature permissions release lets owners invite members with View, Edit, Delete or Manage on each planner card. Existing memberships become owners in their own weddings at cutover. See the [feature boundaries and access tests](FEATURE-PERMISSIONS.md) and the [hosted smoke test](BETA-ENROLLMENT-RUNBOOK.md#smoke-test-after-the-feature-permissions-rollout).

In **Weddings & invitations → Manage feature access**, changing a dropdown saves that feature’s permission immediately. The member picker shows the name and account email when available after the [member email migration](supabase/migrations/20261220174818_feature_access_member_email.sql). Wedding owners can select a collaborator and choose **Remove from wedding**. The collaborator loses all access to that wedding. Select the removed member and choose **Restore wedding access** to restore their previous grants. Planning records retain the member’s attribution. The member controls require the [wedding member access migration](supabase/migrations/20261218000000_wedding_member_access.sql).

The wedding member access migration from [PR #66](https://github.com/iTriedaThing/beyas-big-day/pull/66) was applied to production Supabase on December 18, 2026 (UTC). Production checks confirmed the active-membership default, the constraint that keeps owners active, the membership RPC grants, and restricted access to the previous snapshot function. The production history entry was reconciled from `20261218232230` to repository version `20261218000000` without replaying the migration. All 25 production migration versions and names matched the repository after reconciliation.

### Vendor and package comparisons

Use **Add note** on a vendor card to append tour observations, questions, or follow-ups. Use **Edit details** to revise an earlier note.

In **Vendors & quotes**, open a vendor’s **Packages** area and choose **Add package**. Save an offer as soon as you know its name. Add an optional quoted price, minimum spend, minimum guest count, and itemized inclusions and exclusions. Items may have their own notes, and extras may carry an optional price. For a per-guest quote, the estimate uses the saved guest count. Minimums and extras are shown alongside it and do not change the estimate or Forecast.

**Link Budget expense** connects a package to an existing expense. A package needs a price and, for per-guest pricing, a saved guest count before you can prefer or book it. Vendor Edit is enough for standalone packages; linking also needs Budget View, and choosing a preferred quote or booking it needs Budget Edit. Archiving a package or its vendor hides its comparison columns. A linked package follows the existing archive behavior of quotes when an expense is archived.

Supabase recorded the [vendor packages migration](supabase/migrations/20261213235806_vendor_packages.sql) on the hosted project on December 13, 2026, after the menu service style migration. It preserves existing quote IDs, inclusions, saved counts, comparison answers, and Budget references in place. The new controls appear after the snapshot advertises package support.

In **Vendors & quotes**, choose **Compare vendors**, or choose **Compare** on a vendor or **Compare package** on a quote. Open a shared checklist or start one from the venue or caterer template. **Custom** starts a blank checklist for another vendor category. Both wedding members can edit the same criteria, display order and must-have priorities.

Add vendor or package columns to compare offers from the same or different vendors. Use **Add criteria** to select several standards or create a reusable custom criterion. Use **Apply criteria to packages** on the Vendors & quotes page to select several packages at once. This links matching items without changing their answers and creates unanswered rows for new items. A custom criterion is reusable inside its wedding.

A saved package fact appears with its status, notes, and any add-on price. Existing comparison answers take precedence. Choose **Use package answer** to keep the underlying package facts live while recording a decision for the checklist. **Unknown** records an open question. **Use vendor answer** preserves the vendor-level inheritance. Removing a column keeps its answers available when it is added again. To delete a shared checklist, open it, choose **Delete**, and type **DELETE** to confirm.

Each column summarizes its must-haves. An included item initially counts as met. An extra fee or conditional offer stays **To decide** until the couple records their decision. **To ask** collects unanswered questions for a tour. **Differences** includes differences in terms, even when both options meet the criterion. Package prices use the quote’s saved basis and headcount. Use **Option actions** to edit an eligible quote or visit its expense to choose a preferred offer or record a booking.

The [comparison migration](supabase/migrations/20261125201731_vendor_comparison.sql) adds wedding-scoped checklists, criteria, selected columns and answers. Comparison controls appear when the database advertises `comparison_ready`. Supabase recorded this migration on the hosted Big Day project on November 25, 2026. The member snapshot, nonmember isolation, and published frontend assets were verified. Brochure import and Aisle Assist extraction are future work.

Supabase recorded the [reusable vendor criteria migration](supabase/migrations/20261213235818_reusable_vendor_criteria.sql) immediately after the vendor packages migration. It seeds the standard catalog and preserves existing rows and answers. Compare recognizes an unambiguous legacy label match. Adding the matching criterion explicitly saves its stable link and preserves the row’s priority and answers.

- `docs/vendor-comparison.js` defines starter questions, inheritance, counts and filters. `docs/comparison-view.js` renders the matrix. `docs/comparison-editor.js` connects edits to the planner’s existing forms and save path.
- Run `node --test tests/*.test.mjs` and `node scripts/check.mjs` for the frontend. Run `psql -X -d <fresh-disposable-local-database> -f tests/all.sql` for migration, access and consistency tests. The SQL bootstrap is for local test databases only.

### Aisle guided setup

Use **Ask Aisle** from the planner to start, resume, or review setup. Newly created weddings open at the wedding details step. Aisle uses the same wedding settings, vendors, schedule, and CSV import as the planner. It recognizes existing guests and a vendor with a next step or open scheduled visit. Setup progress is shared across wedding members and devices. After setup, Aisle suggests a next action based on the planner’s data.

The [Aisle migration](supabase/migrations/20261125044138_aisle_guided_setup.sql) adds setup progress to weddings and an optional next step to vendors. Existing weddings can open the guide when ready. Before the migration is applied, the app leaves the Aisle controls hidden. Supabase recorded the production rollout as version `20261125044138` on November 24, 2026.

### Make it yours

Open **Ask Aisle → Set wedding details** or **Wedding settings → Make it yours**. Owners can try eight palettes, pick individual colors, or enter six-digit hex values. The preview uses the wedding name and shows how the planner shades colors for contrast. **Skip for now** restores the saved pair and collapses the section. **Reset to Blue & Clay** previews the new-wedding default. **Save** applies the details and colors together. **Cancel** discards the draft.

Existing weddings keep their original colors, also available as Enchanted Forest. All members see the wedding’s saved colors after synchronization. Feature grants alone never confer settings access.

Hosted Supabase recorded the [wedding colors migration](supabase/migrations/20261215042444_wedding_colors.sql) as version `20261215042444` after reception seat positions. All existing weddings retained their original colors. Read-only checks verified owner and scoped member snapshots and outsider isolation. A frontend loaded before the migration hides the editor and omits both fields on save. See [local verification and screenshots](tests/evidence/wedding-colors/README.md).

### Where to make a change

- The `plannerSections` object in `docs/app.js` connects each section's navigation label, view, and primary action. The same file coordinates editors and snapshot updates. `docs/sync.js` schedules each wedding's reads and groups nearby triggers. `docs/api.js` monitors the Realtime channel.
- `docs/budget.js`, `docs/planner.js`, `docs/menu.js`, `docs/seating.js`, and `docs/itinerary.js` hold feature rules. Their corresponding tests in `tests/` exercise those rules with synthetic data.
- `docs/api.js` owns sessions, authenticated requests, live subscriptions, and pending saves. `supabase/migrations/` contains the corresponding database contracts in application order.
- `scripts/` contains the local preview servers and checks. `tests/fixture.js` supplies the in-memory wedding shared by the mock preview and the app wiring test.

### Refreshing an open planner

The browser compares each complete snapshot with the previous response for the open wedding. It keeps one serialized copy in memory and clears it when leaving the wedding. An identical response skips budget calculations and leaves the current controls in place unless the wedding-local date, pending-save status or signed-in email changed. Refresh still checks access, retries missing photos and continues pending archive cleanup. A different response order can cause an extra redraw.

During a reception drag or mouse pan, the planner accepts updated data and waits for the gesture to end before replacing the board. A changed floor revision blocks a stale move. Changes to feature permissions or loss of access take effect as soon as the response arrives.

### Visual seating

**09 · Seating chart** opens on the reception. On desktop, the unassigned guest list sits beside the tables in saved display order. Drag one guest to an open, numbered chair, or select the guest and click a chair. **Choose chair by number** works with a keyboard or touch and supports tables of any size. Use **Cancel selection** or Escape to stop choosing a chair. A full table has no open chairs even if one or more occupants have **Any seat** assignments.

Add circular, rectangular or square tables individually or in batches of up to 200. Use **Details & roster** to read the full guest list for a table, or to change its name, shape, capacity or position. Assigning or moving a household includes all active attending and pending guests, including unnamed companions. **Split household** moves one person. Guests can take any seat at their table or receive a specific number. Reception tables with 13 to 32 seats show a numbered grid. Tables over 32 seats and ceremony rows over 20 use a simplified diagram and keep exact assignments in the roster.

After the [seat positions migration](supabase/migrations/20261214000124_reception_seat_positions.sql), open **Details & roster → Edit table → Arrange seats**. New tables still start evenly spaced. Drag any numbered seat along the edge, or choose **Move seat** and use the clockwise or counterclockwise buttons. Choosing a number brings even a completely covered seat to the front. **Reset all seats** restores even spacing. Save to share the arrangement, or cancel to discard it. For a sweetheart table, use two seats and drag the second next to the first.

Moving a seat keeps its number and guest. Seating Edit can change positions and Seating View can see them. Positions follow the same fraction of the perimeter when changing shapes. Reducing capacity drops positions above the new count. Tables with 13–32 seats show the arrangement in details and retain the numbered grid on the board. Saving more than 32 seats clears custom positions.

Use the search field in **Unassigned guests** to filter the current seating plan by household, guest name, or side of the aisle. For side of the aisle, enter the inviting partner’s name, or search for **Together** to find guests without a specific attribution.

Open **Relationship** or **Reply** in the **Guest list** or **Unassigned guests** to check one or more options. A guest can match any checked option in a dropdown and must also match the other filters and search. Seating shows Attending and Awaiting reply because declined guests are ineligible. **Clear Selection** resets both dropdowns and, in the Guest list, sets **Reception table** back to **All tables**. Search and the **Show** filter retain their values.

Named assignments require Seating Edit and Guest list View. Members with Seating View can review the plan. Without Guest list View, they see aggregate occupancy.

In **Seating chart → Reception → Floor plan**, choose **Print floor plan** to print or save a PDF of the entire room at any zoom level. The numbered key includes full table names and assigned counts, including tables without seats. Guest names are omitted. Anyone with Seating View can print.

After the [shared reception floor plan migration](supabase/migrations/20261203131541_shared_reception_floor_plan.sql), switch between **Grid** and **Floor plan** in Reception. Drag a table card and release it to save its position. **Move table** shows the saved **From the left** and **From the top** values and lets you enter a position directly. Use the zoom controls, drag the floor background, or use the arrow keys with the room focused. **Fit room** shows the whole layout. Supabase recorded this migration on the hosted project on December 3, 2026.

The [room sizing and zero-seat tables migration](supabase/migrations/20261207231129_reception_room_expansion.sql) adds **Room size** controls to the floor plan. **More width** and **More depth** add space to the right or bottom. **Less width** and **Less depth** trim empty space from those edges. Each step is up to two table slots, and trimming stops at the outermost table or the minimum room size. The saved size is shared. Moving or removing a table keeps the current room size, and restoring a table makes room for its original position if needed. Supabase recorded the migration on `beyas-big-day` as version `20261207231129` on December 7, 2026.

Set **Seats per table** to **0** when adding or editing a reception table for a cake, gifts, or remembrance. It appears in both reception views and can be positioned like any other table. Move its guests to another table or unassign them before reducing an occupied table to zero. Ceremony rows still require at least one seat.

Members with Seating View share the same table positions across devices. Seating Edit allows table movement. Grid and Floor plan use the same numbered chairs, guest filters, and roster. Switching views keeps your zoom and pan. If a partner saves a newer layout while you are moving a table, refresh the plan and try the move again.

The ceremony can stay empty, include only reserved family rows, or cover the full guest list. Each row has its own capacity and can have a name and reserved designation. Each event has separate assignments. Declining or archiving a guest releases their places. Removing a row or table releases its occupants and keeps their invitations. The reception assignment also supplies the guest-list table filter and the caterer’s table label.

The [seating migration](supabase/migrations/20261123234251_visual_seating.sql) converts active guests’ existing caterer labels into named circular reception tables, initially sized to the number already assigned. Review shape and actual venue capacity after rollout. Each seating command checks membership and plan revision. A failed move preserves the prior assignments, and retrying a confirmed request cannot duplicate a batch. Supabase recorded the approved migration as version `20261123234251` on November 23, 2026. Both partner roles can load the seating snapshot, and the published seating assets match PR #12. The wedding had no existing table assignments to import.

For a fixture preview, run the mock server below. To exercise the [SQL regression suite](tests/seating-access.sql), start a disposable local PostgreSQL database with the existing Auth and Storage test stubs and migrations through the interactive menu. Run `psql -X -v ON_ERROR_STOP=1 -d <local-test-db> -f tests/seating-access.sql`. The suite seeds synthetic legacy labels, applies the seating migration inside a transaction and rolls back.

The `--planner-columns` property in `docs/styles.css` controls how many sections appear in each navigation row. The bottom-right arrow returns keyboard focus to the active planner section after the navigation has scrolled out of view.

### Interactive menu — prepared November 17, 2026

**08 · Our menu** adds courses, selectable dish/photo cards, vendor links/grouping, ratings, and fixed, shared per-person, confirmed-choice, or planned-quantity pricing. Active attending guests can receive a meal per course from the guest list or menu. The table-sorted caterer manifest keeps meal choices, dietary requests and caterer confirmation separate, with dish counts, missing-choice review, CSV export and print styles. One linked expense supplies the budget forecast without duplicating catering; booked agreements and payments remain unchanged. See [pricing rules, verification and rollout](MENU-VALIDATION.md).

The additive `20261117141256_interactive_menu_planning.sql` migration adds three membership-protected tables, the private `menu-photos` bucket, optional guest table labels and one catering expense link. It was **applied with explicit approval to `beyas-big-day` on November 17, 2026**, recorded as version `20261117141256`. The SQL filename matches hosted history. The menu frontend was merged in PR #9. See the [menu acceptance record](MENU-VALIDATION.md) for the hosted checks and outstanding two-account, photo, and print scenarios.

The [menu service style migration](supabase/migrations/20261213054923_menu_service_style.sql) was applied to beyas-big-day on December 13, 2026. Choose **Plated dinner** or **Buffet** at the top of **Our menu**. The choice is shared across the wedding and requires Menu Edit to change. Buffet presents courses as sections and defaults new sections to shared dishes. Existing sections keep their guest-choice settings, and individual choices remain available for sections that need them. Review saved choices and any per-choice dish pricing before turning off individual choices. Switching style preserves menu prices, estimates and linked agreements.

The buffet caterer report lists shared dishes once, with one row per attending guest for dietary requests, caterer confirmation and any individual choices. Use **Download caterer CSV** or **Print caterer report** in Our menu. The report requires Guest list View, and reception table names require Seating View.

### Our Day-of activity choices — database applied December 25, 2026

Production Supabase recorded the [itinerary choices migration](supabase/itinerary-choices.md) from [PR #79](https://github.com/iTriedaThing/beyas-big-day/pull/79) as `20261225182209_itinerary_choices`. It adds an optional custom track alongside a partner selection and allows multiple vendors per activity. The database is ready for the [PR #80 editor](https://github.com/iTriedaThing/beyas-big-day/pull/80). Do not rerun the SQL on production.

### Day-of itinerary — deployed November 14, 2026

The new **07 · Day-of itinerary** implements the original brief's wedding-day timeline as a separate section. Activities have start/optional end times, editable track labels (Ben, Maya, Together, or custom), location, notes, and an optional vendor link. The combined plan allows parallel activities and shared milestones, supports after-midnight starts/finishes, and follows the wedding date without changing saved clock times. A track filter and print layout provide combined or individual-track copies. Entries use membership RLS, Realtime, optimistic versions, and the existing confirmed deletion/audit workflow. No sample rows are inserted into the live wedding.

See [itinerary validation](ITINERARY-VALIDATION.md) for checks and rollout details. PR #6 is published, and the separately approved migration was applied to `beyas-big-day` as version `20261114202132`. The SQL file was renamed to match hosted history without changing its content; do not apply it again there. Both member-role snapshots enable `itinerary_ready`, the existing snapshot contract remains available, RLS and Realtime are enabled, outsider reads are isolated, and all 17 signed-out API checks pass. Existing record counts are unchanged; the live itinerary starts empty. Security advisors report only the preexisting disabled leaked-password-protection warning.

The existing Schedule remains the planning agenda and does not duplicate itinerary rows. Local validation includes 52 Node tests, static checks, the full SQL access chain and security advisors. Actual two-account browser delivery and print/PDF pagination remain separate checks. Future shared migrations and publication still require explicit approval.

### Beta guest import

Once the guest import migration is applied, open **03 · Guest list → Import guest CSV** and download the blank template. Fill one row per person. Use the same household label for people on one invitation and distinguish separate invitations with similar names. The required headers are `household` and `guest_name`. For an unnamed plus-one, leave the guest name empty and set `companion` to `yes`. Optional columns include RSVP, household email, phone and mailing address, and a person’s dietary notes. Leave unknown values blank. Save the file as comma-separated CSV UTF-8.

Review the household and guest counts before confirming. Validation identifies errors by line and field. Imports add new households only. Existing or archived household names and repeated named guests within one household require review. Each file supports 1,000 people and 1 MiB, with up to 50 people per invitation. The whole import commits together. A retried save reuses its receipt. For verification, run the Node tests and `tests/guest-import-access.sql` against a disposable local database after the migrations. See the [beta plan](wedding-planner-build-brief.md#invite-only-our-big-day-beta--november-24-2026).

### Run locally

Use Node 22+ from the repository root. No packages to install.

```powershell
node scripts/setup.mjs
node scripts/serve.mjs
```

On Windows you can double-click **Start Local Planner.cmd** to run both commands. The first wedding opens automatically. Choose **Open as owner** or customize **Restricted member permissions** and open as that member. Use **Switch demo wedding** for the second site. Close the launcher window to stop both. Both are isolated local demos. See [contributing](CONTRIBUTING.md), [environment selection](docs/environments.md), [testing](docs/testing.md) and [release and rollback](docs/deployment.md). The Pages instructions below describe the current live system until an approved cutover.

## Set up Supabase (administrative, review before applying)

1. Use a separate wedding-planner Supabase project. This repository is configured for **beyas-big-day** (`nennjenlgfkblsmpkzfr`, US East). The approved [migration](supabase/migrations/20261113132432_shared_budget.sql) was applied there on November 13, 2026. Do not apply it a second time to that project; these steps also describe setup for a fresh project.
2. For a fresh project, apply the migration once using your installed Supabase CLI’s migration workflow after reviewing its current `--help`, or a migration tool that records history. The file was created with CLI **v3.1.0**; its version now matches the history recorded by Supabase’s migration tool. Do not run `tests/bootstrap.sql` on Supabase: it is only a disposable plain-Postgres Auth/role stub.
3. For an administratively provisioned wedding, enable email/password sign-in, provision the partner accounts, and keep signup disabled. For invite-only beta enrollment, configure the signup hook and verified email flow using the [beta enrollment runbook](BETA-ENROLLMENT-RUNBOOK.md). Password recovery uses the default Supabase implicit email-link flow.
4. For manual provisioning on a fresh project, substitute the two Auth UUIDs in [provision.example.sql](supabase/provision.example.sql), review the names, currency and time zone, and run it once. It creates a wedding, two memberships and blank starter categories. Record the returned wedding UUID for access checks. Beta participants create their wedding by accepting an operator invitation.

   The configured `beyas-big-day` project already has the shared wedding, Ben and Maya’s memberships, and nine starter categories, provisioned on November 13, 2026. Do not run provisioning again there. Each partner must confirm their own email before signing in.
5. Keep [docs/config.js](docs/config.js) reserved for legacy production. Use [environment configuration](docs/environments.md) for staging. Only the project URL and `sb_publishable_…` key belong in the public repository. Never use a secret or service-role key. This frontend supports hosted `https://<ref>.supabase.co` projects; custom domains/self-hosted Auth require corresponding URL/CSP changes and verification.
6. Verify that `public` is exposed through the Data API. The migration explicitly grants only required table operations to `authenticated`, revokes anonymous and destructive access, and enables RLS on all nine tables. Its helper is in the non-exposed `private` schema; **do not expose that schema**. Ensure Realtime is enabled and that all nine tables are in the `supabase_realtime` publication (the migration adds them when that publication exists).
7. Run the project’s security advisors in Supabase before entering real data. Follow [the two-account verification guide](VERIFICATION.md).

### Guest list and checklist migration

The additive [guest/checklist migration](supabase/migrations/20261113203508_guests_and_checklist.sql) creates `invitations`, `guests`, and `tasks`, adds an optional planning headcount, and extends the existing snapshot/Realtime subscription data. It enables membership RLS, explicit grants, composite same-wedding references, and optimistic edit versions on every new table. `create_household` saves a household and all its initial guest seats in one transaction using stable client IDs for retries. No real guests, sample prices, or starter tasks are inserted automatically.

This migration was approved and applied to `beyas-big-day` on November 13, 2026; its filename matches the recorded hosted migration version. Do not apply it again there. For a fresh project, apply it after the base schema with explicit target approval. Then merge the frontend PR. If frontend publication happens first, the new pages show a preparation state while the existing budget continues to work. Planning headcount supplies the default for **new** per-person quotes; it never changes an existing quote or agreement automatically.

Email/password setup follows [Supabase Auth documentation](https://supabase.com/docs/guides/auth/passwords). Access controls follow [Supabase RLS guidance](https://supabase.com/docs/guides/database/postgres/row-level-security). The dependency-free client uses the documented [Realtime JSON protocol](https://supabase.com/docs/guides/realtime/protocol).

### Planner synchronization

The owner channel must acknowledge the requested tables and report a successful Postgres Changes subscription within 15 seconds. Each 25-second heartbeat needs a matching reply within 10 seconds. Channel failure restores 20-second polling and schedules reconnection after 5 seconds. A failed snapshot also keeps the next check on the shorter interval. Heartbeats never extend the snapshot deadline.

While visible, nearby change notifications, connected-owner saves and foreground events share a 150 ms window. Manual refresh bypasses the wait. A change that arrives after a read starts can require a follow-up read so a concurrent partner edit survives. Hidden pages pause polling and catch up when visible. The wedding picker has no active planner poll.

An undelivered change, including loss of owner access, can leave the previous view on screen until the next successful check. Allow up to 120 seconds plus request time for an otherwise healthy visible owner session. Offline, hidden or suspended browsers can stay stale longer. Use **Refresh** and wait for a successful update before exporting time-sensitive data. See [two-account checks](VERIFICATION.md#planner-synchronization).

## Couple-feedback migration (applied November 14, 2026)

The [feedback migration](supabase/migrations/20261114163318_couple_feedback.sql) follows the two existing migrations. It adds event/photo/history tables and membership policies, private `vendor-photos` Storage, guest attribution, vendor ratings, tombstones, audited edits, deletion cascades, and explicit unbooking. It changes the previous append-only payment behavior to editable records with immutable history. No existing wedding records are deleted by applying the migration.

This migration was approved and applied to `beyas-big-day` (`nennjenlgfkblsmpkzfr`) on November 14, 2026. Its filename matches the recorded hosted version; do not apply it again there. Post-rollout checks confirmed `feedback_ready=true` under both member roles, outsider isolation, unchanged existing record counts, membership RLS and restricted grants on all three new tables, event/photo Realtime publication, a private 5 MB image bucket, and all 16 signed-out API denials. Security advisors reported only the existing disabled leaked-password-protection warning, with no schema-policy warnings.

For a fresh project, apply it after the existing migrations only with target approval. The local suite used PostgreSQL 16.4 with test-only Auth/Storage stubs. Never run `tests/bootstrap.sql` or `tests/storage-bootstrap.sql` on Supabase. Actual hosted photo upload/download and real two-account browser synchronization remain acceptance checks; role-level reads are not proof of those behaviors. If a future frontend is published before its migration, `feedback_ready` prevents unsupported writes.

Private photos upload through authenticated Storage, then save metadata using the existing pending-save mechanism. An interrupted upload can leave an unreferenced private object; retry the attachment before adding another. Deleting an attachment removes its metadata from the gallery; retained objects are not a physical-erasure feature. Deleting the vendor denies access to its Storage paths. Picture URLs are local authenticated blobs and are revoked on sign-out. The main app does not load Pinterest scripts; the sandboxed preview cannot access its session storage.

## GitHub Pages

**Legacy configuration.** Never re-enable main publication after the redirect is in service.

The repository remote is [iTriedaThing/beyas-big-day](https://github.com/iTriedaThing/beyas-big-day). The release source is **main → /docs**, and the app URL is [Beya’s big day](https://itriedathing.github.io/beyas-big-day/). Continue normal development on feature branches; promotion to `main` publishes the Pages frontend and requires release authorization.

After reviewing the feature branch and authorizing its promotion to `main` and Pages publishing:

1. Start a meaningful typed branch from current `main`, commit verified units there, push related commits together, and open a PR into `main`. Do not commit or push implementation directly to `main`. Merge only with approval; merging into `main` triggers Pages publication. Do not publish private wedding data, exports, or credentials in Git.
2. Under **Settings → Pages → Deploy from a branch**, select **main → /docs**. All entry assets use relative paths; there is no SPA route rewrite or build action to configure.
3. Set Supabase’s production Site URL and allowed redirect URL to the exact Pages project URL, including repository path and trailing slash: `https://itriedathing.github.io/beyas-big-day/`. Email links return to this page. The app validates the returned session with Supabase before using it, immediately removes tokens from the URL, and shows a new-password form for recovery/invite links. Confirmation links restore a normal session. Expired, malformed, or unsupported PKCE-code links show an actionable error; use the default implicit-flow email templates. Consult [Supabase redirect configuration](https://supabase.com/docs/guides/auth/redirect-urls).
4. Open the published URL in a signed-out browser before signing in. Run the checks in [VERIFICATION.md](VERIFICATION.md) with test data before entering real prices or payments.

Routine completed units of work are committed and related commits are pushed together under the user’s standing Git workflow preference. No hosted migration, account provisioning, release promotion, or deployment is implied by a commit or push; those actions need separate authorization.

### Install on a phone

- **Android Chrome** opens the install action from its browser menu.
- **iPhone Safari** offers **Share → Add to Home Screen**. Turn on **Open as Web App** if shown and tap **Add**. iPhone Chrome also offers **Add to Home Screen** from Share.

Open **Our Big Day** from the home screen and sign in with your existing account. The planner uses its existing online connection.

## Data and calculation rules

- All money is integer cents, with strict decimal parsing. The release supports USD, CAD, GBP, EUR, AUD, and NZD (two decimal places). Each amount is limited to 1,000,000,000 cents. Currency changes are blocked once expenses exist; there is no currency conversion.
- Forecast uses the agreed price for a booked expense. For an unbooked expense linked to catering, it uses the menu estimate, including an unknown estimate. Other unbooked expenses use the preferred quote total or, failing that, the item target. Zero is an explicit amount. An unknown item makes the forecast incomplete. Category allocations sum their item targets.
- Paid is payments less refunds. Owed sums positive booked balances; credits are shown separately rather than hiding another vendor’s bill. A quote edit never changes a booked agreement.
- An installment is settled only by its linked transactions. Unallocated payments are flagged for reconciliation; they still reduce the expense balance. Refunds may reopen an installment. Scheduling does not create additional expenses or payments. The app shows the installment schedule alongside the agreement so discrepancies can be reconciled.
- After the feedback migration, payments/refunds are editable with optimistic version checks. Original recorder/creation attribution stays immutable; private `record_history` stores before/after rows and the editor. Deletion removes the record from totals and exports while retaining history. Unbooking/deleting a record only changes this planner: it does not cancel a vendor contract, refund money, or transfer funds. Before that migration, the original append-only payment rules still apply.
- Dates are calendar dates (`YYYY-MM-DD`), interpreted in the wedding’s IANA time zone. Transactions preserve the selected date, not a UTC timestamp converted on another phone. Audit timestamps use `timestamptz`.
- Database membership and composite foreign keys protect every relationship. Browser configuration is public; wedding records stay in Postgres behind RLS. Data snapshots use one database statement to avoid mixed totals during concurrent writes.
- Sessions and unconfirmed saves use **sessionStorage**, scoped to this browser tab and project/account. Reloading preserves them, but closing the tab may discard them. After a network failure, use **Retry pending save** in the same tab before entering that transaction again. There is no offline editing queue or cross-device unsaved draft recovery. Sign-in is required again in a new tab/browser session.

## Verification performed

- The maintainability review passed all 73 Node tests, including pending-save recovery, paused installment allocation, conflicting partner edits, photo eviction, and menu calculations. The app wiring test uses an in-memory DOM adapter. A separate Chrome fixture check exercised all nine sections and a checklist edit at 1280 × 900 and 390 × 844.
- `node scripts/check.mjs`: syntax, entry assets, and relative asset checks passed. There is no separate lint/typecheck/build toolchain configured.
- Migration applied successfully to isolated **PostgreSQL 16.4** with test-only Auth stubs. [tests/access.sql](tests/access.sql) passed: two-member reads, outsider isolation across every table, signed-out denial, administrative memberships, same-wedding/expense references, immutable ledger, actor checks, retry deduplication, atomic purchase rollback, version conflicts, preserved quotes, and amendment history.
- Supabase CLI v3.1.0 security advisors against that local test database: **No issues found**.
- Hosted `beyas-big-day` after the approved migration: all nine tables have RLS enabled, no anonymous SELECT or authenticated TRUNCATE grants, all nine tables are published to Realtime, and security advisors returned no issues. All ten signed-out Data API checks passed with database permission denials. The wedding and two memberships are provisioned; hosted RLS checks under each member’s database role see the same wedding, both members, and all nine categories, while an unrelated simulated user sees no records. Real two-account sign-in/sync verification remains outstanding.
- Browser fixture checks: sign-in form, deposit totals, single-entry paid-in-full purchase, vendor/quote display, no console warnings/errors, and phone-width document geometry. These are **mocked UI checks**, not proof of hosted Auth, email delivery, or Realtime. Complete the hosted checks separately.
- Recovery browser fixtures: email-link tokens disappear from the URL, recovery survives reload, mismatched passwords are rejected, a synthetic password update returns to sign-in, and reset requests show a generic success message. These checks use no real account credentials and send no email.
- Guest/checklist migration and [planner access suite](tests/planner-access.sql) passed in isolated Postgres: atomic household rollback/retries, individual seat counts, same-wedding links, restricted assignees, seed deduplication, version conflicts, member reads and outsider/signed-out denials. Local security advisors returned no issues.
- After the approved hosted planner migration, all three added tables have RLS enabled, anonymous reads and authenticated truncation are denied, all twelve tables are published to Realtime, and all 13 signed-out API checks passed. The new tables remain empty until the couple enters data or imports the starter checklist. Hosted advisors reported an Auth warning for disabled leaked-password protection; review [the password-security setting](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection) separately. No schema-policy warnings were reported.
- Desktop/390-pixel browser fixtures verified household creation, RSVP changes, search, multiple dietary flags, task completion and progress, repeated starter imports, and responsive layout with no horizontal page overflow or console errors. The fixture uses sample people and dates; none are copied into the live wedding.
- Feedback migration plus [feedback access tests](tests/feedback-access.sql) passed in a fresh disposable PostgreSQL database: audited payment edits, stale edits/deletions, recorder protection, unbooking, deletion cascades/retries, deleted-parent guards, household attribution, event isolation, private photo-path policies, and signed-out/outsider denial. Supabase CLI security advisors returned **No issues found** against that local database. Existing base/planner SQL tests were rerun at their original schema versions and passed before the feedback migration changed their contracts.
- The [feedback browser acceptance run](BROWSER-ACCEPTANCE.md) succeeded against the mock preview at `localhost`, covering all fourteen items with documented limits. It found and fixed clipped intermediate-width money cards, CSS overriding a hidden history button, a missing Pinterest JSONP origin in the isolated frame's CSP, and a decorative star intercepting Forecast clicks. Retests included a visibly rendered public Pinterest board, every deletion type, payment corrections/history, guest attribution CSV, picture validation/gallery/sign-out, schedule/ranking flows, polling retention, keyboard operation, and phone-width geometry. Actual hosted Storage and two-device sync, physical-phone behavior, external popup navigation, and delivery of the second Budget CSV remain outstanding.

### Run the complete database suite locally

Point `psql` at a **fresh, disposable local PostgreSQL database**. Use a local administrator account that can create test roles and schemas and enable function statistics. The suite installs Auth and Storage stubs, then runs the access tests at the migration versions they cover.

```sh
psql -X -d YOUR_DISPOSABLE_DATABASE -f tests/all.sql
```

The [snapshot regression](tests/snapshot-access.sql) compares the full planner response before and after the [snapshot optimization](supabase/migrations/20261124041840_materialize_budget_snapshot.sql). It verifies that each underlying snapshot and the menu estimate are computed once per refresh. Supabase recorded the approved rollout to `beyas-big-day` as version `20261124041840`. The full hosted snapshot checksum matched before and after rollout. Both partner roles could read the planner, the outsider role received no wedding data, and the signed-out role lacked snapshot execution privileges.

Run `node scripts/check-public-access.mjs staging` to verify that the configured hosted project's nine tables and budget-snapshot RPC deny signed-out Data API requests. This uses only the publishable key, writes no records, and does not replace the member/outsider checks in `VERIFICATION.md`.

After the planner migration is applied, add `--planner` to check all twelve tables and the snapshot RPC (13 signed-out access checks).

## Planner invitation email

**Send invitation** emails the private link. Use **Pending invitations → Show link → Copy link** to share it manually. See the [email rollout and test instructions](BETA-ENROLLMENT-RUNBOOK.md#planner-invitation-email) for provider setup and manual-only mode.
