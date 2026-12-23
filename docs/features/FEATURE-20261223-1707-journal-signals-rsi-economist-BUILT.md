# Journal signals — RSI and The Economist

- **Status:** BUILT — 2026-12-23. In the working tree, uncommitted, not shipped.
- **Touch:** `lib/services/journalFields.ts`, `components/dashboard/TradeJournalForm.tsx`
  (comment), `scripts/test/journalFields.test.ts`, `scripts/test/overrides.ui.mjs`

## Goal

Two more checkmarks in the journal's **Signals** group: **RSI** and
**The Economist**.

## State

`SIGNALS` ends with `rsi` and `economist`; `LABELS` maps them to "RSI" and
"The Economist". Nothing else in the app changes: the column is unconstrained
text, the API, the storage and the CSV export all read the same list, and the
form renders whatever `SIGNALS` holds. No DB migration.

Verified on the final tree:

- Unit: red 6 of 67 with the source file stashed, green 365/365.
- Real app (`npm run test:ui:overrides`): red on the old source at the labels
  check; 85/85 on the new one. The suite's own screenshot shows three rows
  4 / 4 / 2 with "The Economist" on one line.
- `tsc --noEmit`, eslint on the changed files, and `next build`
  (20/20 static pages) all clean.

Two earlier runs of the same UI suite stumbled in old, late checks (a one-off
500 on one save, then a timing race) — both after every new check had passed.
Details and the regression table: `docs/worklogs/2026-12-23-1707-journal-signals-rsi-economist.md`.

## Decisions

- **Slugs `rsi` and `economist`.** They are what the database and the CSV
  export carry, so they are the permanent part. The label is only display.
- **Label "The Economist"**, as originally requested, with the article. The
  slug drops it — `economist`, not `the_economist`.
- **Appended after the eight**, not slotted among them. The list is also the
  order a selection is stored in; a suffix keeps every existing tag at its
  index, so no row written before 2026-12-23 re-serializes differently.
- **Four columns kept**, so the group is three rows: 4, 4, then `RSI |
  The Economist`. Five across would make two even rows but leaves "The
  Economist" — now the widest label — no room at the modal's widest, where it
  wraps (measured on a static replica built with the app's compiled
  stylesheet and Geist font, not in the running app). Four across, the real
  app shows it on one line with ~37px to spare, and
  `overrides.ui.mjs` now asserts that no signal label overflows or wraps.

## Breaking?

Non-breaking, additive. No API, schema, stored-data or config change. Existing
rows, callers and exports are unaffected; the only visible change is the two
extra boxes. The two tests that pinned the eight-item list are updated as part
of the change.

One property of these open vocabularies to keep in mind: adding a value is
forward-only. See `docs/JOURNAL-GOTCHAS.md`.

## How to test

- `npm test` — unit, no server. The `RSI and The Economist (2026-12-23)`
  block in `scripts/test/journalFields.test.ts`.
- `npm run dev`, then `npm run test:ui:overrides` — the real app: labels,
  three-row layout, nothing wrapping or overflowing, tick → row → reopen →
  untick → clear, API accept/refuse/read-back, and the CSV export.

## Follow-ups

- **One unexplained 500.** In the first UI run one journal save came back as
  Next's own error page, with `SyntaxError: Unexpected end of JSON input`
  logged before any app SQL. No unguarded `JSON.parse` exists on that path
  (route, body limit, auth guard, proxy — all read). Not reproduced in two
  later runs, not root-caused. See `docs/TESTING-GOTCHAS.md`.
- **A flaky old check.** "the journal survives a fresh load of the app"
  asserts before the overrides response has landed when the database is slow.
  Left as found.
