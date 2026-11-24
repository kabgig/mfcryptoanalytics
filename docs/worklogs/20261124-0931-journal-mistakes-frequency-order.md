# 2026-11-24 09:31 — journal mistakes: new tag + frequency order

**Goal:** add the mistake "Moved SL away from initial position (increased risk)"
beside its break-even sibling, and reorder the mistake list by how often each
mistake actually happens in the user's data.

## What was done

- Counted mistake-tag frequency in prod (read-only psql through sopsd, 67 of 103
  override rows carry mistakes): `chased_price` 45, `rushed_no_setup` 28,
  `entered_against_liquidity` 17, `rr_below_1_8` 16, `over_2_losses_today` 10,
  `decided_while_tired` 7; three tags at 3, three at 2, three at 1.
- `lib/services/journalFields.ts`: `MISTAKES` reordered by that count
  (descending, ties keep prior order), new slug `moved_sl_away_from_initial`
  inserted right after `moved_sl_away_from_be`, label added.
- Tests updated to the new canonical order; new tests pin the full order and the
  new tag's adjacency + round-trip. `TradeJournalForm` comment fifteen→sixteen.
- `scripts/test/overrides.ui.mjs`: five stored-string expectations flipped to
  the new order, label count 15→16, new checks for the sibling pair (DOM
  adjacency + storage round-trip).

## Decisions + why

- No migration: `mistake` is unconstrained text by design (20260828000001);
  adding a tag is a one-line vocabulary change.
- Frequency order over curated grouping: the list's job is to stare the frequent
  mistakes in the face. Cost: the "did not wait" pair and the entry-context pair
  are no longer adjacent (their adjacency tests were rewritten); the state pair
  and the BE pair survived the sort by luck of the counts.
- One-time serialization shift: a re-saved pre-reorder multi-tag row rewrites
  its `|` string in the new order. Cosmetic, expected, tests updated.

## Gotchas found

- **`overrides.ui.mjs` was unrunnable on main before this session** — hardcoded
  August seed dates aged out of the dashboard's default rolling 90-day period on
  2026-11-02; died at the first selector with "rows in DOM: 0". Fixed with
  `daysAgo(n)` relative dates; promoted to `doc/ui-testing.md`.
- `trade_overrides` has no `deleted_at` (soft delete lives on trades) — first
  frequency query errored on it.
- `o3-journal-filled.png` is post-save (modal already closed); the modal shots
  are the `o6-*` series.

## Testing

- Red/green proven with stash: old source fails 5 change-tests, new source 344/344.
- `tsc --noEmit` clean, eslint clean on changed files.
- Real-app drive: `npm run dev` + `test:ui:overrides` → **76/76 checks**,
  including form → API → Neon → reopen round-trip of the new tag, DOM label
  order (vision check: "Chased price" first), CSV export, no quoting regressions.
- Docker: N/A — the Docker-Postgres gate validates migrations; this change
  ships none, and the app cannot run against Docker Postgres (Neon HTTP driver).

## Outcome

**Shipped to working tree (uncommitted by agreement).** Synthetic test data
tears down; dev server stopped; screenshots are gitignored.

## Follow-up (same day): audited every UI suite for the date time bomb

Audited all `scripts/test/*.mjs` + integration tests for hardcoded seed dates
that the dashboard's rolling 90-day default can hide:

- **Broken on main, fixed with `daysAgo(n)` and re-run green:**
  `softDelete.ui.mjs` (14/14), `journal.ui.mjs` (26/26),
  `staleSnapshot.ui.mjs` (15/15). All three had seeded August dates.
- **Safe by construction:** `spot.ui.mjs` / `spotJournal.ui.mjs` /
  `spotExport.ui.mjs` — SpotView renders entries with no period filter at all;
  `okxStale.ui.mjs` already computed dates from `Date.now()`;
  `passkeys/session/admin/cleanup` seed no trades.
- **Unaffected:** `.test.ts` unit and `.integration.ts` files — the period
  filter is client-side (`HomeView` → `filterTradesBySelection`); APIs return
  everything.
