# 2026-12-03 14:52 — default period 3m → 1m

**Goal:** the period selector should open on `1m` instead of `3m`.

## What was done

- `lib/constants/periods.ts`: `DEFAULT_PERIOD` is now `{ kind: "preset", label: "1m" }`
  (30 days), with a comment naming everything that acts on it.
- New tests (there were none for the period before):
  - `scripts/test/periods.test.ts` — the default, its window, and that every
    preset, custom range and validation rule still behaves.
  - `scripts/test/periodStore.test.ts` — the store under `node --test`, with a
    fake `sessionStorage` installed before the module loads so the real
    rehydration runs.
  - `scripts/test/periodDefault.ui.mjs` (`npm run test:ui:period`) — the real
    app: default on every view, reload with a stored selection, Clear, phone width.
- Comments (and one check name) in 7 existing suites that called `3m` the
  default, plus the local `doc/ui-testing.md` and `doc/KNOWN-ISSUES.md`.
- New `docs/TESTING-GOTCHAS.md`.

## Decisions + why

- **One constant, not a per-view default.** Nine views read the same store
  (`usePeriodStore`), so there was nothing else to change.
- **No storage migration.** The store persists to sessionStorage per tab. A tab
  that never touched the selector has nothing stored and meets the new default
  on its next load; a tab that did store a selection keeps it until closed. A
  `version` bump to force `1m` would also wipe custom ranges for no gain.
- **Clear follows the default.** The custom-range Clear button calls
  `onChange(DEFAULT_PERIOD)`, so it now lands on `1m`. Left as is: "back to
  default" is what the button means.
- **`?? 90` fallbacks untouched.** `periodBounds` and `selectionDays` fall back
  to 90 days for a preset label they do not know. That path is unreachable
  through the store (`isValidSelection` gates rehydration) and is not "the
  default period".

## Breaking?

Non-breaking. No API, schema, stored data or config changes, and nothing in the
code depends on the old value beyond the period store and the Clear button.
What changes is the requested tweak: the default window is 30 days instead of
90 on every view that shows a selector.

First reported as "potentially breaking, behaviour only", by the letter of the
global rule (it counts "breaks … behavior"). The user pushed back — it is a
small UI tweak — and the label was wrong once the dependents were checked.

## Gotchas found

- **`/doc` is gitignored** (`.gitignore`: "local docs / working notes"). The
  testing gotchas added to `doc/ui-testing.md` on 2026-11-24 were therefore
  never in the repo. Durable ones now live in `docs/TESTING-GOTCHAS.md`.
- **A context-wide `pageerror` listener catches the test's own init script.**
  `addInitScript` runs on `about:blank`, where `localStorage` throws
  `SecurityError`. Guard it, or register the listener after sign-in.
- **sops exit 128 with `fido2-hmac … operation denied` means no tap arrived.**
  The first `npm run dev` of the session died that way.
- `pkill -f "next dev"` (used in the 2026-11-24 sessions) is the wrong way to
  stop this app's dev server — see `docs/TESTING-GOTCHAS.md`.

## Testing

- **Red/green, unit:** the new default-dependent tests fail on the old source
  (6 of 15) and pass on the new (15/15). Full suite 359/359, exit 0.
- **Red/green, UI:** `test:ui:period` with `lib/constants/periods.ts` stashed
  fails at its first check (`active="3m" rows=2`); restored, 23/23, exit 0.
- **Gates on the final tree:** `tsc --noEmit` exit 0; eslint exit 0 with four
  pre-existing unused-import warnings in three old suites (only comment lines
  changed there); `next build` exit 0 — compiled in 26.6s, 20/20 static pages.
- **Regression, real app, one vault unwrap for all eight** — the suites that
  seed futures trades or read dashboard rows:

  | Suite | Result |
  |---|---|
  | softDelete (`test:ui`) | 14 checks |
  | overrides | 76 checks |
  | journal | 26 checks |
  | staleSnapshot | 15 checks |
  | cleanup | 15 checks (its "default 3m period" check renamed) |
  | binanceCooldown | 6 passed, 0 failed |
  | okxStale | 8 passed, 0 failed |
  | navRefresh | 23 passed, 0 failed |

- **Visual:** the dashboard screenshot from the overrides run shows `1m` as the
  highlighted pill.
- **Cleanup, checked not assumed:** a read-only count after everything stopped
  found 0 synthetic users, 0 trades and 0 overrides in the `99000000xxxx` range.

Not covered: the viz **share** page in a browser (it needs a share token and
reads the store exactly as `/viz` does); browsers other than Playwright's
Chromium; the server-side `.integration.ts` suites (not re-run — only a comment
changed in `cooldown.integration.ts`); light theme.

## Outcome

**In the working tree, uncommitted.** Not shipped until deployed. Dev server
stopped with the path-matched pattern, port 3000 free, no stash left.
