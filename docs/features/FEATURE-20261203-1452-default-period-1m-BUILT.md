# Default period — `1m`

- **Status:** BUILT (working tree, uncommitted) — 2026-12-03
- **Touch:** `lib/constants/periods.ts` (one constant), `package.json`
  (`test:ui:period`), three new test files, comments in seven existing suites

## Goal

Every view that shows a period selector opens on the last 30 days (`1m`)
instead of the last 90 (`3m`).

## State

Built and verified on 2026-12-03, uncommitted in the working tree:

- `npm test` 359/359; the default-dependent tests were shown red on the old
  source first.
- `npm run test:ui:period` 23/23 against the dev server, red on the old
  default first.
- The eight existing suites that read the dashboard under the default window:
  183 checks, all passing.
- `tsc --noEmit` clean, eslint no errors, `next build` exit 0.

Not shipped until deployed. Per-run detail is in the worklog
`docs/worklogs/2026-12-03-1452-default-period-1m.md`.

## How it works

`DEFAULT_PERIOD` is read in three places, and nowhere else:

1. `usePeriodStore` — its first state and its `reset()`
2. the same store's `onRehydrateStorage` — the fallback for a stored selection
   that is not valid
3. `PeriodSelector` — the custom-range **Clear** button

Nine views read the store: dashboard (`HomeView`), `/viz`, `/viz/share/[token]`,
and `/dpnl`, `/emon`, `/hmon`, `/lvs`, `/tmon`, `/wmon`. The filter itself is
client-side (`filterTradesBySelection`); the API returns everything.

## Decisions

- No migration of stored selections. The store persists to sessionStorage per
  tab and writes nothing until the user changes the selection, so an untouched
  tab gets the new default on its next load and a tab that chose keeps its
  choice until it is closed.
- Clear lands on the default, as before.
- The `?? 90` fallbacks in `periodBounds` / `selectionDays` are a different
  thing (unknown label) and were left alone.

## Breaking?

Non-breaking. Nothing changes in APIs, schema, stored data or config, and no
code depends on the old value beyond the period store and the selector's Clear
button. What visibly changes is the requested tweak: a fresh tab opens on 30
days instead of 90, so trades older than 30 days stay hidden until the period
is widened, and Clear lands on `1m`.

## How to test

- `npm test` — `periods.test.ts`, `periodStore.test.ts` (no server, no stick).
- `npm run dev`, then `npm run test:ui:period` — 23 checks against the real
  app with a synthetic user that tears itself down.

## Follow-ups

- Consider `aria-pressed` on the selector's preset buttons: the UI suite
  currently reads the active pill off a Tailwind class.
