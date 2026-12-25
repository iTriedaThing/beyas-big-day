# Day-of itinerary migration

[20261225182209_itinerary_choices.sql](migrations/20261225182209_itinerary_choices.sql) extends day-of activities. Apply in timestamp order after the member access and feature access email migrations, before enabling the new activity editor. The migration does not change Schedule or create activities.

## Production record

On December 25, 2026 (UTC), Supabase applied the SQL from [PR #79](https://github.com/iTriedaThing/beyas-big-day/pull/79) to `beyas-big-day` after `20261220174818_feature_access_member_email`. Supabase assigned version `20261225182209` to `itinerary_choices`. [PR #80](https://github.com/iTriedaThing/beyas-big-day/pull/80) renames the original file from version `20261225000000` to the recorded version without changing the SQL. These are the same migration. Do not apply it again on production.

Read-only checks confirmed that the activity count was unchanged and that existing rows had a null custom track and an empty list of extra vendors. Both new triggers were enabled, row-level security remained on, and a snapshot request for an unrelated wedding returned null. Authenticated users retained access to the current save and snapshot functions. Neither anonymous nor authenticated users had direct execution rights on the previous implementations.

## Data and compatibility

- Existing activities retain their primary `track` and `vendor_id`. No backfill is required.
- A partner name or `Together` remains the primary track. An optional `custom_track` adds a second label of 1 to 100 trimmed characters. A custom-only activity uses the primary track. Shared itinerary snapshots supply up to two active wedding owner display names as `itinerary_partners`.
- The first vendor stays in `vendor_id`. The remaining IDs go in `extra_vendor_ids`, a UUID array that defaults to empty. New links must be distinct, active, and in the same wedding. Archiving hides vendors from shared snapshots. Permanent removal clears their links without deleting activities.
- Shared edits require itinerary edit access and the current version. Including either vendor field also requires vendor view access. Omit both fields when vendor access is unavailable to preserve the existing links. Send a null primary ID and an empty array to clear all links.
- The existing public RPC names remain unchanged. Older saves without the new keys use the previous implementation. Time entry preferences remain in the browser.

## Validation and rollout

Run the full suite on a fresh, disposable PostgreSQL 16 cluster from the repository root. The test bootstrap creates roles and synthetic Auth and Storage objects. Never run it on a hosted database.

```sh
psql -X -h 127.0.0.1 -p LOCAL_PORT -U postgres -d planner_test -v ON_ERROR_STOP=1 -f tests/all.sql
```

[Itinerary tests](../tests/itinerary-choices.sql) run inside the member-access test transaction. They check owner and shared reads, read-only access, cross-wedding link rejection, hidden vendor fields and preservation of links after a restricted edit. The surrounding transaction rolls back.

CI does not apply this migration to a shared database. Obtain separate approval for a hosted migration. If the editor must be rolled back, revert the client first and retain the additive schema. Removing the columns would discard saved selections.
