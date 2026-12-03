import test from "node:test"
import assert from "node:assert/strict"
import {
  DASHBOARD_PERIODS,
  DEFAULT_PERIOD,
  PERIODS,
  VIZ_PERIODS,
  filterTradesBySelection,
  isValidSelection,
  periodBounds,
  selectionDays,
  selectionLabel,
} from "@/lib/constants/periods"
import type { PeriodSelection } from "@/lib/constants/periods"
import type { Trade } from "@/types"

const DAY_MS = 86_400_000

/** A trade that closed `daysAgo` days ago; nothing else about it matters here. */
function closedDaysAgo(daysAgo: number): Trade {
  const ts = new Date(Date.now() - daysAgo * DAY_MS).toISOString()
  return {
    id: `t-${daysAgo}`, exchange: "OKX", ticker: "BTCUSDT", positionSize: 1,
    tp: null, sl: null, openTime: ts, closeTime: ts, pnl: 1,
  }
}

const ids = (trades: Trade[]) => trades.map((t) => t.id)

const THREE_MONTHS: PeriodSelection = { kind: "preset", label: "3m" }
const A_FORTNIGHT: PeriodSelection = { kind: "custom", from: "2026-01-10", to: "2026-01-20" }

// ------------------------------------------------------------- the default

test("the default period is the one-month preset", () => {
  // 20261203: it used to be 3m. Every view that shows a period selector opens
  // on this — dashboard, viz, viz-share and the six analytics pages — so it is
  // the window a user sees before touching anything.
  assert.deepEqual(DEFAULT_PERIOD, { kind: "preset", label: "1m" })
})

test("the default is offered on both surfaces that show a selector", () => {
  // A default missing from a variant's list would leave that page with nothing
  // highlighted: the selector would have to append it in order to render at all.
  assert.ok(DASHBOARD_PERIODS.some((p) => p.label === "1m"))
  assert.ok(VIZ_PERIODS.some((p) => p.label === "1m"))
  // …and it has to clear the guard the store rehydrates through.
  assert.ok(isValidSelection(DEFAULT_PERIOD))
})

test("the default window is the last thirty days", () => {
  assert.equal(selectionDays(DEFAULT_PERIOD), 30)
  const { start, end } = periodBounds(DEFAULT_PERIOD)
  assert.equal(end, Infinity, "a preset has no upper bound")
  const daysBack = (Date.now() - start) / DAY_MS
  assert.ok(daysBack >= 30 && daysBack < 30.01, `the window starts ${daysBack} days back`)
})

test("under the default a two-day-old trade shows and a 45-day-old one does not", () => {
  const trades = [closedDaysAgo(2), closedDaysAgo(45)]
  assert.deepEqual(ids(filterTradesBySelection(trades, DEFAULT_PERIOD)), ["t-2"])
})

// -------------------------------------------------- everything else holds

test("the three-month window is still one click away", () => {
  // It was the default until 20261203; nothing about the preset itself changed.
  assert.equal(selectionDays(THREE_MONTHS), 90)
  const { start, end } = periodBounds(THREE_MONTHS)
  assert.equal(end, Infinity)
  assert.ok((Date.now() - start) / DAY_MS >= 90)
  const trades = [closedDaysAgo(2), closedDaysAgo(45), closedDaysAgo(120)]
  assert.deepEqual(ids(filterTradesBySelection(trades, THREE_MONTHS)), ["t-2", "t-45"])
})

test("every preset still filters to its own length", () => {
  for (const { label, days } of PERIODS) {
    const sel: PeriodSelection = { kind: "preset", label }
    const inside = closedDaysAgo(Number.isFinite(days) ? days - 0.5 : 0.25)
    if (days === Infinity) {
      // "All" is a lower bound too — just one nothing can fall below.
      const tenYearsBack = closedDaysAgo(3650)
      assert.deepEqual(
        ids(filterTradesBySelection([tenYearsBack, inside], sel)),
        [tenYearsBack.id, inside.id], label
      )
      continue
    }
    const outside = closedDaysAgo(days + 0.5)
    assert.deepEqual(
      ids(filterTradesBySelection([outside, inside], sel)),
      [inside.id], label
    )
  }
})

test("a custom range is inclusive at both ends", () => {
  // Local midnight, read the same way periodBounds reads it.
  const firstMs = new Date(`${A_FORTNIGHT.from}T00:00:00.000`).getTime()
  const lastMs = new Date(`${A_FORTNIGHT.to}T23:59:59.999`).getTime()
  const at = (ms: number): Trade => ({
    ...closedDaysAgo(0), id: new Date(ms).toISOString(), closeTime: new Date(ms).toISOString(),
  })
  const before = at(firstMs - 1)
  const first = at(firstMs)
  const last = at(lastMs)
  const after = at(lastMs + 1)
  assert.deepEqual(
    ids(filterTradesBySelection([before, first, last, after], A_FORTNIGHT)),
    [first.id, last.id]
  )
  // And it still spans the days between its ends, both counted.
  assert.equal(selectionDays(A_FORTNIGHT), 11)
})

test("validation still refuses everything the rehydration guard exists for", () => {
  assert.ok(isValidSelection(DEFAULT_PERIOD))
  assert.ok(isValidSelection(THREE_MONTHS))
  assert.ok(isValidSelection(A_FORTNIGHT))
  assert.ok(isValidSelection({ kind: "preset", label: "All" }))
  for (const bad of [
    null, undefined, "1m", 7, [],
    { kind: "preset", label: "3mo" },                              // not a preset
    { kind: "preset", label: "1M" },                               // case-sensitive
    { kind: "preset" },                                            // no label
    { kind: "weekly", label: "1m" },                               // unknown kind
    { kind: "custom", from: "2026-01-20", to: "2026-01-10" },      // reversed
    { kind: "custom", from: "2026-13-01", to: "2026-01-10" },      // month 13
    { kind: "custom", from: "2026-1-1", to: "2026-03-01" },        // not zero-padded
    { kind: "custom", from: "2026-01-10" },                        // one end missing
  ]) {
    assert.equal(isValidSelection(bad), false, `${JSON.stringify(bad)} should be refused`)
  }
})

test("a selection reads as its preset, or as a date range", () => {
  assert.equal(selectionLabel(THREE_MONTHS), "3m")
  assert.equal(selectionLabel({ kind: "preset", label: "1m" }), "1m")
  assert.equal(selectionLabel(A_FORTNIGHT), "10 Jan – 20 Jan")
})
