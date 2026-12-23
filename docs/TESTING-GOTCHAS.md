# TESTING-GOTCHAS

What has to survive a clone. `/doc` is gitignored (".gitignore": "local docs /
working notes"), so the longer `doc/ui-testing.md` on this machine — including
what was added to it on 2026-11-24 — is not in the repo.

## Seed dates must be relative, and inside the default period

- Every view that shows a period selector opens on `DEFAULT_PERIOD`
  (`lib/constants/periods.ts`): `1m` = 30 days since 2026-12-03, `3m` = 90
  days before that.
- The window is applied on the client (`filterTradesBySelection`); the API
  returns every trade. A suite that seeds an older trade gets zero rows and
  dies at its first selector with "rows in DOM: 0".
- Seed with `const daysAgo = (n) => new Date(Date.now() - n * 86_400_000).toISOString()`
  and a small `n`. Never a calendar date: `overrides.ui.mjs` shipped with
  August dates and broke unnoticed on 2026-11-02.
- To show an older trade, set the period before the page loads, then reload:

  ```js
  await page.evaluate((sel) => sessionStorage.setItem(
    "mfca-period", JSON.stringify({ state: { selection: sel }, version: 0 })
  ), { kind: "preset", label: "2y" })
  await reloadApp(page)
  ```

## The period is stored per tab — a new default does not reach a tab that already chose

- `usePeriodStore` persists to **sessionStorage** under `mfca-period`, and
  writes nothing until the selection changes.
- On rehydrate a valid stored selection is kept, whatever it is; one that fails
  `isValidSelection` falls back to `DEFAULT_PERIOD`.
- So after changing the default: untouched tabs get the new one on their next
  load, tabs that stored a value keep it until closed. Do not bump the persist
  `version` to force it — that wipes custom ranges too.
- Covered by `scripts/test/periods.test.ts`, `scripts/test/periodStore.test.ts`
  and `npm run test:ui:period`. The store test installs a fake `sessionStorage`
  and then **dynamically** imports the store: `createJSONStorage` reads the
  global once at import and silently drops persistence when it is missing, so
  a static import would test a store that never rehydrates.

## Several UI suites on one vault unwrap

Each `npm run test:ui:*` unwraps the vault on its own — one YubiKey tap per
suite. Run them sequentially inside one unwrap instead:

```bash
sopsd exec-env secrets.env 'for t in softDelete overrides journal; do node scripts/test/$t.ui.mjs > /tmp/mfca-reg-$t.log 2>&1; echo "$t exit $?"; done'
```

Sequential only: every suite owns one synthetic user and tears it down in a
`finally`. Run it in the background if it will pass ten minutes.

## An unwrap that got no tap exits 128

`Failed to get the data key required to decrypt the SOPS file` …
`fido2-hmac plugin: failed to get assertion: operation denied`, exit code 128.
Nothing is wrong with the vault or the stick: nobody tapped. Fire the alert
again and re-run.

## Stop only this app's dev server

Never `pkill -f "next dev"`: it matches every project's server, and per the
local `doc/ui-testing.md` freedom-vision runs `next dev` on the same port by
default. Match the path:

```bash
pkill -f "mfcryptoanalytics.*next dev"
```

Checked on 2026-12-03 against a running server: the narrow pattern matches the
one `node …/mfcryptoanalytics/node_modules/.bin/next dev` process, while the
broad one also matches the `sops exec-env … next dev` wrapper in front of it —
and would match another project's server the same way.

## A "red" run that exits 127 never ran

A command held in a shell variable and run unquoted is **one word in zsh** —
it is not split into `node`, the flags and the file. `$UNIT` dies with
`command not found`, exit 127, and the log holds nothing.

Read next to a green run, that still looks like a red/green proof. It is not.
Before counting a red run, check that the exit code is the runner's (1 for
`node --test`, with `not ok` lines) and that the log names the failing tests.
Write the command out in full, or use `sh -c "$UNIT"`.

Found on 2026-12-23: the first "red" proof of the journal-signals tests exited
127 and was re-run before it was reported.

## `system_profiler` cannot tell you whether the stick is plugged in

`system_profiler SPUSBDataType` prints **zero lines** from an agent shell on
this Mac, so `… | grep -c yubi` is always `0`. That is not evidence the stick
is absent — on 2026-12-23 it produced a false "no YubiKey plugged in" while
the user had just plugged one in. Ask the user, or use ioreg:

```bash
ioreg -p IOUSB -w0 | grep -i -c -E "yubi|fido|u2f"
```

## `test:futures-journal` is a two-phase migration suite, not a regression run

`scripts/test/futuresJournal.integration.ts` verifies a migration against rows
its `--seed` phase wrote **before** `db:migrate`. Run the verify phase on its
own and 13 of its 33 checks fail on rows that were never seeded —
"Missing expected rejection" means the UPDATE matched nothing. Its 20 API
checks do pass standalone. Do not list it as a regression suite for an
unrelated change.

## Late checks in `overrides.ui.mjs` race on a slow dev server

Seen twice on 2026-12-23 with Neon round-trips spiking to 1.2–2.6 s (baseline
about 0.4 s), both **after every feature check had passed**:

- **"the journal survives a fresh load of the app"** reads `data-filled` as
  soon as the table rows render. The overrides response can land after the
  assertion → `'false' !== 'true'`. Not fixed; the check would need to wait
  for `/api/trades/overrides`.
- **One journal save returned 500** — Next's own HTML error page, with
  `SyntaxError: Unexpected end of JSON input` logged before any `[sql]` line.
  No unguarded `JSON.parse` exists on that path. Not reproduced in two later
  runs, not root-caused.

Before blaming the change, look at the `[sql] … (NNNms)` timings in the dev
log and re-run. Each re-run is one vault unwrap — two taps.
