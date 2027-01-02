# Wedding feature permissions

Implementation plan for the eleven cards in the [planner feature list](docs/permissions.js). The first acceptance case is a relative invited to Big Day with **Guest list · View** and **Mood board · View**. She lands on Guest list, can read all guest-list fields and open the linked board, and sees only those two cards. She cannot change an RSVP, replace the board, or invite someone else.

## Ownership and delegation

Permissions belong to a membership in one wedding. A wedding owner has Manage on all eleven features and controls wedding settings, membership, invitations, ownership and the appointment of feature managers. Ben and Maya are co-owners of Big Day. Keep at least one owner when removing members or changing ownership, including concurrent changes.

Each non-owner has one level per feature. Missing grants mean **No access**. Each higher level includes the levels below it.

| Level | What it allows within that feature |
| --- | --- |
| No access | Omit the card and its data from the user’s planner. |
| View | Read all of the feature’s own information. Guest list includes contacts, mailing addresses, notes, dietary requests and gift status. Existing read-only exports and print views follow the same field rules as the screen. |
| Edit | Create and update records. In Guest list this includes adding households, importing guests and changing RSVPs. |
| Delete | Move supported records into the wedding Archive. Archive itself has the permanent-deletion rule below. |
| Manage | Grant, change or revoke View, Edit or Delete for existing members of this wedding on this feature. Only an owner can appoint or demote a manager, change an owner’s access, or invite or remove a member. |

The owner’s invitation form should start every feature at No access and show the selected grants before issuing the link. The recipient should see what they are accepting. Managers need only the member information required to assign access. A manager of multiple features still has authority only within the features they manage.

## Feature boundaries

The following mapping guides implementation. A record’s own fields are visible with View on its feature. When a screen embeds another feature’s records, labels, counts or financial totals, check View on that source as well. For a write, check the required level on every feature whose records the action changes. Perform those checks together before changing anything.

| Card | Own data and shared actions to check |
| --- | --- |
| Budget | Categories, expenses, agreements, payments and installments. Vendor and quote details used in comparisons or bookings also require Vendors & quotes access. |
| Vendors & quotes | Vendors, photos, quotes and comparison checklists. Showing a scheduled tour requires Schedule View. Booking a quote that changes an expense requires the applicable write permissions for both features. |
| Guest list | Households, guests, contact and RSVP details. Meal selections from Our menu and seat assignments from Seating chart require access to their respective features. |
| Our checklist | Tasks, completion and deadlines. The archived-task shortcut must enforce the same rules as opening Archive. |
| Schedule | Events, tours, tastings and appointments. Include dated tasks only with Our checklist View and payment reminders only with Budget View. Recording a payment from Schedule requires Budget Edit. |
| Mood board | The wedding’s Pinterest board URL and preview. Changing the board requires Mood board Edit. Provide a narrowly scoped write for the URL so an editor cannot change other wedding settings. |
| Day-of itinerary | Activities and tracks. Apply source permissions to linked records in both the screen and the printable itinerary. |
| Our menu | Service style, courses or buffet sections, dishes, menu photos and meal choices. Menu View shows the shared style and Menu Edit can change it. Named caterer reports require Guest list View, and table names require Seating View. Vendor and expense details require View on their source features. |
| Seating chart | Tables, rows and placements. Showing or selecting a named guest requires Guest list View. Placing a guest requires Seating chart Edit. |
| Our Inventory | Items, categories, photos, acquisitions, recipes, placements, packing, instructions and returns. Costs and links to other features follow the additional checks below. |
| Archive | Archived entries, restore actions and permanent deletion. Evaluate both Archive access and the features affected by an action. |

### Archive and dependent records

| Action | Required access |
| --- | --- |
| Move an active record to Archive | Delete on its source feature. An independent Archive grant is unnecessary for this action. |
| List an archived entry | Archive View and View on the entry’s source feature. Filter counts, labels and history by the same rule. |
| Restore | Archive Edit and at least Edit on every source feature whose records the restore changes or makes visible again. |
| Permanently delete | Archive Delete and Delete on every feature whose records the purge removes. Check permissions for other dependent changes as well. Show the permitted impact preview and retain explicit confirmation. |

For example, archiving a household can release seats. Check Guest list Delete and the applicable Seating chart permission for the affected placements before accepting the request. If an operation would hide, restore, unlink or destroy data beyond the actor’s grants, reject the entire action without revealing restricted record details. Recheck impact and permissions when the action executes. Independently archived children must stay archived when a parent is restored. Use the existing [Archive regression suite](tests/archive-access.sql) for these relationships.

## Budget inventory and access tests

| Budget surface | Ownership and access |
| --- | --- |
| Forecast, cap and category charts | Budget owns categories, targets, agreements and totals. Forecast can use a preferred vendor quote or linked menu estimate. When the source is hidden, leave that forecast incomplete. The cap is displayed in Budget and edited in owner-only Wedding settings. |
| At a glance | Guest list supplies RSVP totals. Our checklist supplies completion and the next task. Render each summary only with its source View grant. Omit the whole section when both sources are hidden. |
| Expense details and CSV | Budget owns expenses and amendment history. Vendors & quotes owns vendor contact details, package terms and quote identifiers. Hide those fields in the snapshot, screen and CSV without Vendors & quotes View. Selecting or booking a quote needs both Edit grants. |
| Next payment, installments and payment ledger | Budget owns amounts, balances, refunds and attribution. Include only the member names needed by the ledger or its editor. Schedule may show payment reminders with Budget View and offer recording with Budget Edit. |
| Linked catering expense | Our menu owns the menu link and estimate. A change to that link needs Menu Edit and Budget Edit. Budget may show its permitted estimate only with Menu View and any source data used in the estimate. |
| Delete, restore and permanent deletion | Budget Delete permits moving eligible records to Archive. Category and expense changes can affect quotes and a linked catering expense. The server checks those consequences before mutating records. Archive separately checks its own permission for restore, preview and purge. |

The database regression suite exercises Budget without a grant, Budget View with its source features hidden, Budget Edit, Budget Delete, and a cross-feature archive denial. The app fixture checks that the visible controls follow the same grants.

## Vendors & quotes inventory and access tests

| Surface or action | Source and permission to verify |
| --- | --- |
| Vendor cards and private photos | Vendors & quotes View covers contacts, websites, ratings, notes, vendor follow-ups, and photos of active vendors. Edit covers vendor changes and upload and attachment of photos. Delete archives eligible records. Private Storage enforces these permissions independently of the page. |
| Upcoming vendor tours and Schedule visit | The tour title, date, location and even the tour summary come from Schedule. Show them with Schedule View. Creating a visit for a known vendor requires Vendors & quotes View and Schedule Edit. |
| Menu dishes and View dishes | The count and the filtered destination come from Our menu. Show both with Menu View. In the other direction, the dish’s vendor identity and selector need Vendors & quotes View. |
| Booked expenses, balances and expense navigation | Expense titles, agreements, payments and balances come from Budget. Vendor-only viewers can see package pricing and terms. Hide the expense link, booking status and balances without Budget View. Linking a new quote to an expense requires Budget View and Vendors & quotes Edit. Setting a preferred quote or booking it requires both Edit grants. |
| Comparison checklists | Checklists, criteria, columns and answers belong to Vendors & quotes. View can open and filter a checklist. Edit can create a checklist, add or hide columns and update criteria and answers. A view-only shortcut into a comparison must leave the checklist unchanged. Delete permits archiving checklists and criteria. Budget links in comparison columns require Budget View. |
| Archive and permanent deletion | A vendor archive can hide quotes, budget expenses, visits, dishes and photos. Archive restore and purge check their own grant and all affected features. Purging can also clear a surviving itinerary’s vendor link or an expense’s preferred quote. Denied previews must omit all dependent labels and file paths. |
| Grant administration and revocation | Owners can appoint managers. Vendors & quotes Manage can delegate View, Edit or Delete for this card to existing members. Downgrades or revocations must take effect for saved forms, snapshot data and private photo requests. |

The default [SQL suite](tests/all.sql) runs [Vendors & quotes access tests](tests/vendor-permissions-access.sql). The default JavaScript suite checks vendor cards, comparison controls, linked navigation and revocation through the app fixture.

## Our Inventory access checks

| Action | Required permission |
| --- | --- |
| See Inventory, search, view an attached picture, print and export | Inventory View. This includes inventory notes and typed supplier names. Setup sheets omit notes, financial fields and supplier details. Keep sensitive details out of shared instructions and pictures. |
| Add or change records, receive stock, complete assemblies, upload, replace or remove photos, pack, unpack or check off returns | Inventory Edit. Changes to protected fields also require the source grants below. |
| See costs or an expense reference | Inventory View and Budget View. Entering an estimate, attributing a receipt line or changing the Inventory link requires Inventory Edit and Budget View. Creating an expense uses the separate Budget Edit workflow. |
| See a vendor reference or reception table names | Inventory View plus Vendors & quotes View or Seating chart View respectively. Changing the reference requires Inventory Edit and the same source View. Without Seating View, helpers receive the assigned quantity and setup instructions. Inventory never needs Guest list access. |
| Archive, restore or purge | Inventory Delete to archive. Apply the Archive matrix above to entries and queued file cleanup. Resolve dependent records before removing a parent. |
| Delegate access | Inventory Manage can assign lower levels to eligible members. Owners control appointments. Existing collaborators receive no automatic grant. |

With no Inventory grant, omit the section, records and files. Raw active rows and Realtime revisions are owner-only. Collaborators use a filtered planner snapshot. Revoking a grant invalidates the open editor and disallowed retries. Check [SQL authorization and isolation](tests/inventory-access.sql) and [planner integration](tests/inventory-integration.test.mjs). Repeat with real private object downloads only after approval.

## Implementation order

The invite form offers View, Edit, Delete and Manage for all eleven features after migration. Older environments mark Inventory unavailable. Archive checks the affected records before restore or permanent deletion. Schedule respects Checklist and Budget grants. Seating shows anonymous occupancy without Guest list View. Our menu requires Guest list View for named meals, and private dish and vendor photos follow the associated feature grant. Mood board Delete unlinks the board from the wedding planner.

Owners and eligible managers can update supported grants for existing members under **Weddings & invitations → Manage feature access**. The shared planner refreshes on focus and every 20 seconds while visible. The [scoped invitation and snapshot access suite](tests/feature-permissions-access.sql) covers these paths. Coordinate migration and frontend rollout because the existing collaborator invitation endpoint requires explicit grants once the migration is applied.

Pending saves are bound to the wedding and the grants needed to retry them. A scoped refresh removes unpermitted requests from this tab and clears editor contents and stale Archive previews after a grant change. Authorized retries keep their original request IDs.

The frontend uses the same cross-feature predicates when rendering controls and dispatching clicks. Add new cross-feature actions to both consumers through the same named predicate. Keep database authorization in place for direct requests and dependent records. [Frontend permission rules](docs/permissions.js)

1. **Establish ownership and grants.** Reuse the existing per-wedding `wedding_members.is_owner`. In one migration, promote every membership present at cutover to owner in its own wedding, covering Big Day and the smoke-test wedding. Run the backfill once. Future founders become owners, future collaborators receive only explicitly assigned grants, and accepting an invite again cannot promote an existing member. Preserve the existing separation between beta operator and wedding owner.
2. **Enforce permissions on the server before offering restricted invites.** Inventory tables, columns shared across cards, snapshots, database functions, history, private photo storage and live updates. Apply authorization to direct access as well as the planner snapshot. In particular, split access to fields co-located on the wedding row, including the Mood board URL and budget settings. Scope computed totals, Aisle suggestions, file paths, counts and impact previews at the source. Validate compound operations, including imports, bookings and archive cascades, in a transaction.
3. **Apply effective permissions throughout the planner.** Use the server’s grants for navigation, landing card, global actions, deep links, editors, searches, exports and print views. Keep a way back to the wedding selector if a member has zero grants. After a downgrade, revocation, sign-out or wedding switch, clear inaccessible data, photos and queued actions, refresh subscriptions and reauthorize pending saves. A request from an already open tab must use current permissions.
4. **Add management and invitation controls.** Let owners assign grants before inviting and update access after acceptance. Let feature managers change only eligible grants for existing members. Persist intended grants with the verified-email invitation and apply them atomically on acceptance. Preserve expiry, revocation and safe retries. Require owners to reissue pre-cutover pending collaborator links with explicit grants. Preserve founder invitations. Retire legacy invitation paths and copy that promise full access.
5. **Verify locally before rollout.** Extend the SQL permission tests and browser fixtures, update the enrollment runbook, and review the backfill on a disposable database. Shared database migration and deployment require separate approval.

## Acceptance checks

- Exercise all eleven features at each level. Verify both the screen and direct data access, including denied writes for viewers, filtered snapshots, private files, exports, live updates and empty states.
- Rehearse the relative’s invite on a fresh account. Guest contact information and the linked mood board are readable. The other nine cards, their data, mutation controls and invitation controls are inaccessible.
- Have a Guest list manager grant and revoke Guest list Edit for another existing member. Verify an owner alone can appoint managers, invite people or change ownership. Repeat with a user who owns a different wedding.
- Test Schedule with and without Budget or Our checklist access. Test linked meal and seating details with Guest list View alone. Verify restricted data never reaches the browser in responses, subscriptions or output files.
- Test Archive View, Edit and Delete independently with matching and missing source grants. Cover a mixed-feature cascade, a stale purge preview and a downgrade between preview and confirmation. A denied action leaves every affected record intact.
- Test migration with pre-existing owners and ordinary members across two weddings, pending founder and collaborator invitations, and a member added after cutover. Verify last-owner protection, expired and retried invites, and revocation while a second browser has a form open.
