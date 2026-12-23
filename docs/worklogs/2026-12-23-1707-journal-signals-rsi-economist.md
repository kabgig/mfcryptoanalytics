# 2026-12-23 17:07 — journal signals: RSI and The Economist

**Goal:** add "RSI" and "The Economist" to the Signals checkmarks of the
trade journal.

Investigated first in the same session (`/ne`, no edits), then built on the
user's go-ahead: slugs ok, third row `RSI | Economist` ok, layout ok, "test
properly after implementation".

## What was done

- `lib/services/journalFields.ts`: `SIGNALS` gains `rsi` and `economist` at the
  end; `LABELS` gains `rsi: "RSI"` and `economist: "The Economist"`. Both need
  an explicit label — the title-case fallback would render "Rsi" and
  "Economist".
- `components/dashboard/TradeJournalForm.tsx`: the comment above the Signals
  group said "eight"; it now says ten and why the grid stayed at four columns.
- `scripts/test/journalFields.test.ts`: the pinned eight-item list is ten; six
  new tests (vocabulary position, labels, round-trip + strict API boundary,
  signals-only entry and clearing, stored selections unmoved, CSV).
- `scripts/test/overrides.ui.mjs`: 76 → 85 checks — labels list, three-row
  layout, a per-label "no overflow, no wrap" assertion in pixels, a tick → row
  → reopen → untick → clear block for the two tags, API refuse / read-back,
  and the CSV export carrying them after the old eight.
- New `docs/JOURNAL-GOTCHAS.md`; four entries added to `docs/TESTING-GOTCHAS.md`.

No DB migration: `trade_overrides.signals` is plain `text` with no CHECK
(`db/schema.sql:205`), validated only against the vocabulary module.

## Decisions + why

- **Slugs `rsi` / `economist`** — carried forever by the DB and the CSV.
- **Label kept as "The Economist"** (the original request) although the
  go-ahead note was written "RSI | Economist"; read as agreeing to the order.
  A label is display only, so dropping the article is a one-word change.
- **Appended, not inserted** — the list doubles as the storage order; a suffix
  keeps the eight at their indices, so nothing stored re-serializes.
- **Four columns, three rows** — see the feature doc.

## Breaking?

Non-breaking, additive. Nothing is removed and no guard, default or early
return changes. Dependents of the two touched constants and how each is held:
API accept/reject, storage order, tick → row → reopen, CSV export, labels,
grid layout, the other three list fields, legacy `poi`/`delta` rows,
clear-deletes-row, signals-only entry.

## Gotchas found

- **Adding a value is forward-only.** An unknown tag is dropped on read, and
  the next save of that row rewrites the column without it — so a rollback
  after launch, or a pre-deploy tab re-saving a trade, strips the new tags.
  Now in `docs/JOURNAL-GOTCHAS.md`.
- **The CSV export does not re-order a list.** My first CSV test asserted a
  canonical order the exporter never had; it writes what it is handed. It is
  also built in the browser from the page's in-memory overrides
  (`TradesTable.tsx`), so a UI export check has to tick through the form.
- **A "red" run that exits 127 never ran.** A command held in an unquoted
  shell variable is one word in zsh. Caught because 127 is not the test
  runner's exit code.
- **`system_profiler SPUSBDataType` prints nothing from the agent shell**, so
  its `grep -c yubi` is always 0. It produced a false "no YubiKey is plugged
  in"; `ioreg -p IOUSB` is the probe that works.
- **`test:futures-journal` cannot run standalone** — two-phase, needs
  `--seed` then `db:migrate`. My mistake to list it as a regression suite.
- **Late checks in `overrides.ui.mjs` race on a slow dev server** — see
  Testing. The last four are in `docs/TESTING-GOTCHAS.md`.

## Testing

- **Red/green, unit (proved):** with `lib/services/journalFields.ts` stashed,
  the final test file fails 6 of 67, each naming a new tag; restored, the
  full suite is 365/365, exit 0. The seventh new test is the regression guard
  and passes both ways, by design.
- **Red/green, UI (proved):** the same file stashed, `overrides.ui.mjs` fails
  at the labels check (`:437`) with exactly the old eight, 19 checks in;
  restored, all 12 new or updated checks pass — in each of three runs.
- **Full UI suite:** run 3 — **85/85, exit 0**, including the save before the
  export, the CSV cell `at_level|ask1_5|delta5|sweep|rsi|economist`, fresh-load
  persistence, isolation and both hygiene checks.
- **Runs 1 and 2 of that suite stumbled late**, both after every new check:
  - run 1: 74 checks, then `journal save returned 500` on the re-save before
    the export. Next's own HTML error page; the dev log shows
    `SyntaxError: Unexpected end of JSON input` with no session query before
    it. No unguarded `JSON.parse` on that path (route, `body-limit`, auth
    guard, `proxy.ts` — read). Not reproduced, not root-caused.
  - run 2: 71 checks, then the pre-existing "the journal survives a fresh
    load" read `data-filled="false"` — the overrides response landed after
    the assertion.
  - Neon round-trips were spiking to 1.2–2.6 s during these runs against a
    ~0.4 s baseline.
- **Regression, real app, one unwrap:**

  | Suite | Result |
  |---|---|
  | journal (`test:ui:journal`) | 26 checks, exit 0 |
  | staleSnapshot (`test:ui:stale`) | 15 checks, exit 0 |
  | softDelete (`test:ui`) | 14 checks, exit 0 |
  | security (`test:security`) | 45 checks, exit 0 |
  | futuresJournal (`test:futures-journal`) | 20 passed, 13 failed — see below |

  The 13 are the verify half of a two-phase migration suite run without its
  seed step: every one is a row that was never seeded. The 20 that passed
  include "the new signals are accepted, in vocabulary order" and "the retired
  delta tag is refused with 400". Not a failure of this change; verified by
  reading the suite, not by re-running it on the old source.
- **Gates on the final tree:** `tsc --noEmit` exit 0; eslint on the four
  changed files exit 0 with 2 warnings that are also on `HEAD` (`reloadApp`,
  `rowFor` unused in `overrides.ui.mjs`); `next build` exit 0 — compiled in
  42 s, 20/20 static pages.
- **Visual:** the suite's `o6-journal-signals.png` shows rows At level / ASK1.5
  / ASK5 / Delta 1.5, then Delta 5 / Diff channel / Diff crossing / Sweep, then
  RSI / The Economist — the last on one line, nothing overlapping.

Not covered: viewports other than the suite's 1600×1000 (at narrow widths
long labels wrap by design); browsers other than Playwright's Chromium; light
theme; the production build served (`next start`) — it was only built; the
five-column wrap, measured on a static replica rather than in the running
app; the live Neon schema (constraints read from `db/schema.sql` and the
migrations, not queried); the 500's root cause; `spotJournal` suites (their own
vocabulary, untouched).

## Cleanup

- A read-only count after runs 1–2 and the other suites found 0 synthetic
  users, 0 trades, 0 overrides and 0 fetch-log rows in the `99000000xxxx`
  range. Run 3 printed its own `teardown: synthetic user removed`; no fresh
  count was taken after it — that would have cost another tap round.
- Dev server stopped by its background task; port 3000 free; no `next dev`,
  `next-server` or `sops` wrapper left. No stash.

## Outcome

**Built and verified in the working tree, uncommitted.** Not shipped until
deployed. Feature doc:
`FEATURE-20261223-1707-journal-signals-rsi-economist-BUILT.md`.
