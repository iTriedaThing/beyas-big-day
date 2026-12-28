# Our Inventory acceptance checklist

- [x] Review the brief, repository, release boundaries, merged changes, feature grants, F06, dependencies and local planner.
- [x] 1–4. Items and categories, mixed acquisition history, partial receipts, returns, package math, units and spare stock.
- [x] 5–6, 10. Reusable recipes, sources, standalone demand, assembly progress, consumption and allocation history.
- [x] 7–8. Manual locations, reception table sets, exclusions, dynamic counts and sequential relocation.
- [x] 9, 11–13. Shopping and filtering, packing, setup, breakdown, print and export.
- [x] 14–16. Budget, vendors, progressive and responsive UI, private picture controls and policies.
- [x] 17–18. Permissions, isolation, archive, audit, concurrent updates, retries, synchronization and migration compatibility. No AI or vendor consolidation.
- [x] Audit all fifteen scenarios below. Separate local evidence from hosted acceptance.
- [x] [Domain guide, ER diagram, release order, rollback and priorities](INVENTORY.md), build brief, permission matrix, print examples and screenshots.

## Fictional wedding results

The first demo contains eight round tables, a rectangular head table, two altar displays, staircase, welcome and memorial placements. See [the seed](scripts/inventory-demo.mjs), [scenario tests](tests/inventory-demo.test.mjs), [calculation tests](tests/inventory.test.mjs) and [database tests](tests/inventory-access.sql).

| Check | Observed result | Evidence |
| --- | --- | --- |
| 1 | Eight chargers, eight moss bases, eight cloches, eight lanterns, 16 strands, 48 stems, 24 mushrooms, 32 batteries | Scenario and calculation tests |
| 2 | Eight lanterns required across the common reception design | Scenario tests |
| 3 | Five usable lanterns before allocation, two free afterward | Two owned, three received on a four-unit order |
| 4 | One lantern awaiting delivery | Purchase total less delivery |
| 5 | Two more to purchase | Six covered, eight required |
| 6 | Three packs of twelve cover 32 with four left | Before and after acquiring the batteries |
| 7 | Three copies allocate 3, 3, 3, 3, 6, 18, 9 and 12 units in the order above. Five copies remain, two buildable | Scenario tests and browser overview |
| 8 | Three finished centerpieces travel in Padded crate A. No separate child packing demand | Scenario and [output tests](tests/inventory-output.test.mjs) |
| 9 | Two altar displays move to the reception entrance. Demand stays at two | Room sheet and calculation tests |
| 10 | A ninth reception table adds one centerpiece. The selected head table stays at one | Scenario tests |
| 11 | Two linen lines share an expense. A retried purchase leaves one line and the agreement unchanged | Scenario, SQL and [reconciliation tests](tests/inventory-integration.test.mjs) |
| 12 | Inventory View gives instructions without costs, expense links, named tables, guest data or edit controls | Browser, scoped SQL and rendering tests |
| 13 | Table 4 prints on one page with component checkboxes, crate, handler and instructions | Mobile preview, generated PDF and output tests |
| 14 | A fresh owner session and a separate authorized helper saw a new item. A helper’s partial receipt appeared for the owner after refresh | Local browser sessions using the shared demo server. Physical cross-device acceptance remains open |
| 15 | The second wedding has independent categories. Its owner cannot read the first snapshot, access its photo or modify its records | Separate fixtures, SQL identities and denied requests |

## Local verification

- Node 24 setup, static checks, 250 passing tests including 33 Inventory tests, and development smoke across both automatic ports.
- Full disposable PostgreSQL 16 suite including before/after history, restricted grants, version conflicts, membership removal, archive, restoration, purge and private Storage policies with stubs. Two independent PostgreSQL connections also competed for a single available item. Only one packing reservation committed.
- Browser checks at 1366 × 900, 768 × 1024 and 390 × 844. A fictional 2.5-unit item showed 1.5 received and one pending after the helper’s edit. The local demo resets on restart.
- Offline browser PDF rendering on US Letter produced a one-page Table 4 sheet, a one-page packing checklist and nine pages for the full setup. Recreate the HTML with `node scripts/inventory-examples.mjs` and print the files in `.local/inventory-examples` with browser headers and footers disabled. Screenshots and generated exports stay outside Git.

## Open release checks

- [ ] With separate approval, verify the ordered migration on a suitable independent hosted project, then repeat #14 using real Auth, a second device, a partner, a restricted helper and permission revocation. Confirm owner Realtime updates and scoped fallback in the foreground and after reconnecting.
- [ ] Exercise actual Storage upload, authenticated download, replacement, removal and cleanup, including denial after revocation or a wedding switch. Confirm unrelated weddings cannot access objects or subscription data.
- [ ] Check a physical phone keyboard, installed app, printer and long instructions with real reference images. Confirm the recipient’s paper copy is legible. Follow [release gates](docs/testing.md) before promotion.
