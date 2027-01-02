# Our Inventory

[Acceptance evidence](INVENTORY-CHECKLIST.md) · [Who can see what](FEATURE-PERMISSIONS.md#our-inventory-access-checks) · [Release procedure](docs/deployment.md)

## From a shopping list to a setup sheet

Use **Overview** shortcuts to open the shopping lists for **Items still needed** or **Items to receive**, unfinished recipes, packing, or outstanding returns with a date. An item can appear on both shopping lists if an order covers only part of the demand and hasn’t arrived yet.

In **Items** and **Shopping**, combine search with **Filter by**. Shopping defaults to open items. Choose a category or supplier to include covered items, or **Clear filters** to return to the default list. Expand **Details & history** for the quantity breakdown and acquisition records. In Shopping, **Print & export** uses the current results. Budget viewers can also open Budget there, and Budget editors can add an expense.

1. In **Items**, add a name. Enter only the quantity needed outside arrangements. Leave it at zero for components. Add a unit, backups, package size or photo when useful. Use **Categories** to reorder, rename or archive the fifteen starters and add your own.
2. In **Arrangements**, enter the ingredients for one copy. Choose a manual count, specific reception tables, or all reception tables with exceptions. For eight guest tables and a separate head table, exclude the head table from the common design and select it for its own design. **Why this quantity?** on each item traces the resulting demand.
3. In **Shopping**, record a separate acquisition for each order, loan, rental, batch made, owned stock or vendor confirmation. For similar orders, match the record number to **Details & history**. Numbers reflect the current list order and can change as records are added or archived. Choose **Receive units** and enter the cumulative total across deliveries. If the last units have arrived, choose **Receive all**, then **Save**. For a ten-pack, record ten pieces if the item unit is a piece. Use the same item for different suppliers and prices.
4. With Budget View, select an existing expense and enter just this line’s net cost. Use the remaining receipt amount for the last line if the receipt covers only these items. To record a new purchase, a Budget editor can use **Add expense** and then link it. The receipt remains in Budget.
5. In **Arrangements → Progress**, set the total actually assembled. A recipe with finished copies keeps its components locked. To change it, make another arrangement or unpack and explicitly reverse completion first. Progress reversals correct the allocation, including materials marked used up. Account for actual losses separately before reusing stock.
6. In **Packing & setup**, **Ready to pack** shows how much of the remaining quantity is free to pack now. Tasks with no free units appear under **Waiting on stock or assembly**. Pack any ready quantity loose or into a container. Update the container as it becomes ready, loaded and delivered. **Unpack** releases stock and preserves the line for packing again. Use **Setup sheets** to preview and print an individual table, matching tables, arrangement, room, event or the whole wedding. A printed copy needs no sign-in.
7. Under **Breakdown & returns**, check off tasks and print a collection list. Completing a task leaves stock unchanged. To reduce on-hand stock, release affected allocations and record the cumulative units returned on the acquisition. Update net cost for a refund and record any financial refund separately in Budget.

Use a separate manual arrangement for each simultaneous area. For example, a two-lantern welcome display and eight centerpieces can reference the same lantern stock. Two spares on the item bring demand to twelve. For the same two altar displays moving to the entrance, enter one destination, time, person and move instructions on the altar arrangement. The move adds no stock.

## Data model and boundaries

PostgreSQL owns one versioned row per category, item, arrangement, acquisition, container or packing line in `public.inventory_records`. Each has a UUID, wedding, kind, name, version, active flag and validated JSON fields. The diagram shows logical relationships. Only the wedding key is a physical foreign key on this table. The write command and integrity trigger validate embedded relationships, including across nested recipes. A recipe’s parts and table selections change together in one revision. This keeps a single Archive and audit path across record types at the cost of validating the active graph on writes.

```mermaid
erDiagram
    WEDDING ||--o{ INVENTORY_RECORD : owns
    WEDDING ||--o| INVENTORY_CHANGE : signals
    INVENTORY_RECORD ||--o| TARGET : item_or_arrangement
    TARGET ||--o| ITEM : may_be
    TARGET ||--o| ARRANGEMENT : may_be
    CATEGORY o|--o{ ITEM : groups
    VENDOR o|--o{ ITEM : supplies
    ITEM ||--o{ ACQUISITION : receives
    EXPENSE o|--o{ ACQUISITION : covers
    ARRANGEMENT ||--o{ COMPONENT : defines
    COMPONENT }o--|| TARGET : requires
    ARRANGEMENT }o--o{ RECEPTION_TABLE : selects_or_excludes
    TARGET ||--o{ PACKING : travels
    CONTAINER o|--o{ PACKING : holds
    TARGET ||--o| PRIVATE_PHOTO : references
```

A target is either an item or an arrangement. A component holds a target UUID, amount per copy and a flag for materials used up during assembly. Location, event, responsibility and a subsequent move are fields on the target. Seating owns table UUIDs and labels. Inventory uses neither guest assignments nor floor coordinates. A free-text supplier belongs to Inventory. A vendor reference is optional. Archived categories leave items visible. Inactive or missing optional references disappear from snapshots. Restoring the source can reconnect a retained reference. Saving a new selection replaces the old link.

### Integration interfaces

| Interface | Use |
| --- | --- |
| `budget_snapshot(w)` and `shared_planner_snapshot(w)` | Read the authorized `inventory` array. Absence means unavailable or no access. Never substitute an unsynchronized local list. |
| [inventoryPlan, validateInventory and receiptBalance](docs/inventory.js) | Pass a planner snapshot to derive demand, provenance, availability, outstanding work and money. Use the remaining expense amount excluding the edited line. Future features can consume these results without mounting the card. |
| `save_inventory(w, record_id, kind, expected, changes)` | Send a stable UUID, null expected version for a create or the current version for edits, and a patch. Omitted keys are retained. Null clears an optional field. Use absolute totals. An identical replay succeeds and a conflicting stale edit requires review. |
| `delete_record` and `manage_archive` | Use `inventory_records` as the source. Archive dependents first or unlink them. Restore parents first. Permanent deletion needs the reviewed impact, including private files. |
| [Setup scopes, print and CSV](docs/inventory-output.js) | Prepare outputs from an authorized plan. Setup uses an explicit field list. Shopping and packing use the existing spreadsheet escaping. The [controller](docs/inventory-controller.js) resolves private images and prints only the prepared section. |

The [migration](supabase/migrations/20261227000200_inventory.sql) checks membership and grants around a wedding lock. It validates same-wedding targets, active stock, financial caps and recipe cycles. Direct authenticated writes are revoked. Updates reuse the version guard and before/after audit. The existing owner and restricted paths use different projections. Inventory members see inventory notes, including typed supplier text. Only Budget viewers see costs and receipt links. Seating View adds table identities to the assigned quantities. Vendors View adds vendor references. No feature writes another feature implicitly.

Owners subscribe to `inventory_changes`, which contains just a wedding ID and revision. Scoped users use the existing filtered refresh. F06 batches changes over 150 ms, pauses hidden tabs and reconciles healthy owner sessions every 120 seconds or restricted/disconnected sessions every 20 seconds. There is no Inventory timer. Identical snapshots skip rendering. A change confined to Inventory leaves other sections mounted. The planner clears private view state and rechecks pending saves when access changes.

The private `inventory-photos` bucket accepts one current JPEG, PNG or WebP up to 5 MiB per item or arrangement. Upload to a fresh path under the wedding and target UUIDs before linking it. Read access follows the active linked path. Replaced and removed photos enter Archive cleanup. A successful upload with a failed link can leave an inaccessible object until the record is purged. Photos, helper instructions and downloaded files can contain anything the author puts in them. Review them before sharing.

## Calculation rules

| Figure | Calculation |
| --- | --- |
| Required | Standalone plus spares plus each parent’s required count times units per copy. Wishlist hides direct demand and spares. A recipe can still explicitly require the item. For table modes, active selected tables or active reception tables minus exclusions replace the standalone count. |
| Ordered, received, awaiting | Sum purchase quantities, sum purchase receipts and take the difference. A delivery is part of the order. Confirmed rentals and loans have their own total. |
| To receive | Sum acquisition quantities less units received across all methods. The shopping CSV includes this total in `to_receive`. The existing `awaiting` column counts outstanding purchases only. |
| Covered and available | Covered sums confirmed quantities across methods. Available sums receipts. Subtract damaged units still held and returns from each. Those two amounts together cannot exceed receipts. Still needed is the positive gap between required and covered. |
| Packages and surplus | Round the uncovered quantity up to whole packages. Surplus equals covered plus suggested units less required. For 24 candles in tens, three packs supply 30 and leave six. Without a pack size use the exact gap. |
| Allocated and free | Each finished parent reserves its components once, including used-up materials. Start from received usable units or finished subassemblies. Subtract all parent reservations and unreleased packing. Reject negative free stock, including on restore. |
| Ready to make | Take the smallest whole number of copies supported by each free component, capped at remaining copies. This is a per-recipe estimate. Shared parts are reserved only on completion or packing. |
| Still to pack | Direct demand including backups minus what is packed, floored at zero. Children inside a parent never generate separate packing tasks. The user can also pack loose supplies explicitly. |
| Money | Round each item’s total and remaining estimates to cents after applying package rounding and the entered unit price. Provided items have zero purchasing estimate. Missing prices contribute zero to totals. Actual is the sum of entered net acquisition line amounts. Expense totals never enter this sum. |

Item quantities use up to three decimals in an explicit unit. Assemblies and subassemblies are whole. Use a new item for another unit once referenced. No conversion is inferred. Parent-first traversal aggregates all branches before computing a child. Duplicate component entries and cycles are rejected. Reducing demand leaves actual acquisitions and completed work intact. A linked receipt’s line amounts cannot exceed a known agreement when saved or restored. Later Budget reductions flag the affected items for reconciliation. Unagreed expenses have no cap until an amount is set.

## Rollout and rollback

1. Follow [deployment approvals](docs/deployment.md). Review one coordinated PR, run the [local checks](docs/testing.md), verify the target’s migration history through `20261225182209`, confirm recovery readiness and identify the prior verified frontend. No hosted write is authorized by this document.
2. With separate database approval, apply [the enum extension](supabase/migrations/20261227000100_inventory_feature.sql) and **commit it separately** before [the domain migration](supabase/migrations/20261227000200_inventory.sql). The latter seeds categories for existing and future weddings, creates the bucket and revision publication entry and extends grants and snapshots. It does not enroll existing helpers.
3. Verify grants, snapshots and isolation with approved fictional records. With release approval publish the tested frontend using the repository procedure. A frontend against an older snapshot hides Inventory, omits its subscription and disables its invitation selector. A merge may itself publish the planner. Keep the staging placeholder until independent staging is approved.
4. Repeat the hosted checks in the [acceptance checklist](INVENTORY-CHECKLIST.md). Stop promotion on a permission, data integrity or synchronization failure.
5. For rollback, pause Inventory edits and invitations. Restore the prior verified frontend with release approval. Preserve rows, audit entries, grants and files. An older UI cannot administer the new grant and rolling back the UI leaves existing RPC access in place. For a security issue obtain urgent database approval to restrict affected access, including Storage and snapshots, then apply a reviewed corrective migration. Recheck other planner sections and authorized sessions. Avoid dropping enum labels, records or buckets.

## Deferred enhancements in priority order

1. Add orphan upload reconciliation and optional image resizing, followed by galleries for multi-step assembly.
2. Support more than one sequential move per definition and assign specific packed copies to tables. Today sheets list possible containers for a design. Add multiple manual destinations per record if the separate arrangement workflow proves cumbersome.
3. Measure very large nested plans before changing the per-wedding validation strategy. Consider batch editing and additional day-of, seating or vendor views using the same interfaces. AI, automated sourcing, billing, video and vendor consolidation remain outside this release.
