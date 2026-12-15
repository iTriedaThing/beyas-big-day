# Wedding color acceptance · December 14, 2026

Local checks used synthetic weddings and separate Chrome browser contexts. A loopback test adapter supplied simulated Auth sessions and translated planner requests to PostgreSQL 16.4 under the authenticated role with each test account’s user ID. The browser exercised the app’s settings form, real database snapshots, grants, row policies and version-filtered updates. Realtime was stubbed. Member synchronization was checked with Refresh.

| Check | Result |
| --- | --- |
| Pre-migration database | Settings saved with no color controls or color columns. |
| New wedding | Blue & Clay appeared in the first Aisle settings form. All eight presets updated the preview without changing the page. Skip preserved the saved pair and saving advanced setup. |
| Revisit | Wedding settings saved Garden Romance. A second owner canceled a reset and kept Garden Romance. Invalid hex blocked saving. Custom hex and native picker input persisted together. |
| Members | A Guest list viewer saw the owner’s change after Refresh and had no settings control. A second owner’s edit reached the first owner after Refresh. SQL tests separately denied changes by a viewer and a Vendor manager. |
| Isolation | The wedding chooser and sign-out cleared overrides. An existing wedding showed the original palette. Signing back in and opening a fresh context restored custom colors. Reset saved Blue & Clay. |
| Layout and access | No horizontal overflow in the checked views at 320, 375, 768 and 1366 CSS pixels. Tab reached a visibly focused palette. Near-white and identical black pairs saved successfully. Aisle saved Coastal Elegance and retained it after reload and through Guests, Planning, Vendors, Seating, Menu and Budget. |

## Screenshots

[Guided mobile editor with keyboard focus](keyboard.png) · [Mobile preset preview](mobile-palette.png) · [Tablet member after refresh](tablet-member.png) · [Desktop custom editor](desktop.png) · [Saved planner](planner.png)

## Accessibility follow-up

Chrome at 375 and 1366 CSS pixels showed separate [black-on-black spending categories](spending-gaps.png) with clear gaps at the top and bottom. The ordered list starts at the top and follows the chart clockwise. Regression tests also cover very small shares, zero amounts, credits and a single paid category.

For both numbered SVG seats and large-table buttons, hover and the simulated drop-target state used dark text on the tinted background. Blue & Clay measured 8.91:1 from computed colors, up from 3.63:1. The contrast regression covers all eight palettes and identical black and white pairs. These focused checks used the in-memory fixture.

## Repeatable checks

- `node --test tests/*.test.mjs` passed all 159 tests. [Color tests](../../wedding-colors.test.mjs) include malformed values, theme removal and contrast checks for generated colors on representative surfaces.
- `node scripts/check.mjs` passed syntax and static asset checks.
- `psql -X -v ON_ERROR_STOP=1 -d YOUR_FRESH_DISPOSABLE_LOCAL_DATABASE -f tests/all.sql` passed the full SQL chain including [color access checks](../../wedding-colors-access.sql). Never run the bootstrap suite against a hosted project.

For a browser recheck, use the table above with two owners, a Guest list viewer and another wedding for the second owner. The screenshots use emulated viewports. The local harness dispatched picker input events and did not interact with an operating system picker dialog. Hosted Auth, PostgREST, Realtime delivery, physical devices, screen readers and non-Chromium browsers remain unverified.
