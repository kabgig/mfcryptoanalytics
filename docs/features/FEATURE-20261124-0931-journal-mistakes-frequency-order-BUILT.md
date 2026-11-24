# Journal mistakes — frequency order + widened-risk tag

- **Status:** BUILT (working tree, uncommitted) — 2026-11-24
- **Touch:** `lib/services/journalFields.ts`, `components/dashboard/TradeJournalForm.tsx`
  (comment), `scripts/test/journalFields.test.ts`, `scripts/test/overrides.ui.mjs`

## Goal

1. New mistake tag: "Moved SL away from initial position (increased risk)"
   (`moved_sl_away_from_initial`), beside `moved_sl_away_from_be`.
2. The Mistakes checkbox list ordered by real frequency (live DB counts,
   2026-11-24), most common first, instead of curated groups.

## State

Built and verified: unit 344/344 (red/green proven via stash), typecheck +
lint clean, full overrides UI suite 76/76 against `npm run dev` + Neon,
vision check confirms "Chased price" renders first. No DB migration —
`mistake` is unconstrained text; adding/reordering tags needs no schema work.

## Decisions

- Order = descending live counts, ties keep previous relative order. Counts
  pinned in `journalFields.test.ts` so a later reorder is deliberate.
- Reordering is safe because nothing reads position: stored selections are
  re-serialized in vocabulary order on next save (one-time string rewrite for
  pre-reorder multi-tag rows — cosmetic).
- Semantic pairs broken by the sort ("did not wait", entry-context) lost their
  adjacency tests; BE pair and state pair survived and stay asserted.

## How to test

- `npm test` (unit, no server).
- `npm run dev` + `npm run test:ui:overrides` (76 checks; synthetic user,
  self-teardown).

## Follow-ups

- ~~Other UI suites may carry the same hardcoded-date time bomb~~ **Audited &
  resolved 2026-11-24:** `softDelete` / `journal` / `staleSnapshot` were broken
  on main, fixed with relative dates and re-run green (14/14, 26/26, 15/15).
  Spot suites are immune (SpotView has no period filter), `okxStale` already
  used relative dates. See the worklog and `doc/ui-testing.md`.
