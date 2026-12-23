# JOURNAL-GOTCHAS

The journal's four list fields — `signals`, `exitReason`, `mistake`, `emotion`
— are open vocabularies: plain `text` columns with no CHECK constraint,
validated only against `lib/services/journalFields.ts`, on the API, into the
DB and back out.

## Adding a value is forward-only — a rollback quietly loses it

Checked against the code on 2026-12-23, while adding `rsi` / `economist`:

- **On read** an unknown tag is dropped (`parseChoices` → `normalizeChoices`).
  A build that predates the value hides it, and a row carrying nothing else
  disappears from the dashboard although the database still has it
  (`rowsToOverridesMap` in `lib/db/tradeOverrides.ts`).
- **On the next save of that row it is gone for good.** `saveOverride` writes
  the whole row back from what it just read, so the column is rewritten
  without the tag — whichever field the save came for.
- **A browser tab opened before the deploy** runs the old vocabulary and does
  the same if it re-saves that trade. A reload fixes the tab.

So never roll back past a vocabulary addition once a row may hold the new
value. Roll forward instead: remove the option, or rename it with a data
migration, as `20260920000001` (`poi` → `at_level`) and `20260929000002`
(`delta` → `delta5`) did.

Covered by: unit `an unknown signal is dropped rather than stored`
(`scripts/test/journalFields.test.ts`); UI `an unknown tag beside them is
dropped on read, and only it` (`scripts/test/overrides.ui.mjs`).

## The CSV export does not re-order a list

`buildTradesCsv` writes a list exactly as it is handed. The order is canonical
only because everything that stores a selection normalizes it first. A test
asserting on an exported list has to pass it through `mergeOverride` or
`parseChoices` first. The export is also built in the browser from the page's
in-memory overrides (`components/dashboard/TradesTable.tsx`), so a UI test
must tick through the form to change what it exports.

## The grid is four columns for a reason

Each checkbox group is a four-column grid at the modal's widest. A label wider
than its column wraps (it is allowed to; it must never overflow). "The
Economist" is the widest signal label and has ~37px to spare there; a fifth
column would leave it none. `npm run test:ui:overrides` asserts that no signal
label overflows or wraps at 1600px.
