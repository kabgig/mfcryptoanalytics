import test from "node:test"
import assert from "node:assert/strict"
import { DEFAULT_PERIOD } from "@/lib/constants/periods"
import type { PeriodSelection } from "@/lib/constants/periods"

/**
 * A stand-in for the browser's sessionStorage, installed before the store
 * module is first evaluated. `createJSONStorage(() => sessionStorage)` reads
 * the global once, at import, and silently drops persistence when it is
 * missing — so in a plain `node --test` process the store would never
 * rehydrate at all. With this in place the real persist middleware runs its
 * real rehydration against a real `mfca-period` entry.
 */
const entries = new Map<string, string>()
Object.defineProperty(globalThis, "sessionStorage", {
  value: {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => { entries.set(key, String(value)) },
    removeItem: (key: string) => { entries.delete(key) },
  },
  configurable: true,
  writable: true,
})

// Deliberately not a static import: the lines above have to run first.
const { usePeriodStore } = await import("@/lib/store/periodStore")

/** The key the store persists under — the same one the UI suites seed. */
const KEY = "mfca-period"
const ONE_MONTH: PeriodSelection = { kind: "preset", label: "1m" }
const THREE_MONTHS: PeriodSelection = { kind: "preset", label: "3m" }

const selection = () => usePeriodStore.getState().selection

/** What the tab's storage holds, decoded; undefined when nothing was written. */
function stored(): { state: { selection: unknown }; version: number } | undefined {
  const raw = entries.get(KEY)
  return raw ? (JSON.parse(raw) as { state: { selection: unknown }; version: number }) : undefined
}

/** Puts `sel` in the tab's storage and replays what a reload does with it. */
async function rehydrateFrom(sel: unknown) {
  entries.set(KEY, JSON.stringify({ state: { selection: sel }, version: 0 }))
  await usePeriodStore.persist.rehydrate()
}

test("a fresh tab opens on the one-month period", () => {
  // The store was created with nothing in storage, which is the state of a new
  // tab. 20261203: it used to open on 3m.
  assert.deepEqual(selection(), ONE_MONTH)
  // …and a tab that never touches the selector stores nothing. That is why a
  // tab opened before the default changed picks up the new one on its next
  // load, while a tab that *did* choose keeps its choice (see below).
  assert.equal(stored(), undefined, "nothing should be persisted before the first change")
})

test("a preset picked in this tab is written to the tab's storage", () => {
  usePeriodStore.getState().setSelection(THREE_MONTHS)
  assert.deepEqual(selection(), THREE_MONTHS)
  assert.deepEqual(stored(), { state: { selection: THREE_MONTHS }, version: 0 })
})

test("reset goes back to the default, and stores it", () => {
  usePeriodStore.getState().reset()
  assert.deepEqual(selection(), ONE_MONTH)
  assert.deepEqual(stored()?.state.selection, ONE_MONTH)
})

test("a valid selection the tab already stored survives a reload", async () => {
  // The other side of changing a default: 3m is what every tab used to open
  // on, and a tab that stored it — by default or by choice — must not be
  // flipped to the new default underneath the user.
  await rehydrateFrom(THREE_MONTHS)
  assert.deepEqual(selection(), THREE_MONTHS)
})

test("a stored custom range survives a reload too", async () => {
  const range: PeriodSelection = { kind: "custom", from: "2026-01-10", to: "2026-01-20" }
  await rehydrateFrom(range)
  assert.deepEqual(selection(), range)
})

test("a stored value that is not a valid selection falls back to the default", async () => {
  // A hand-edited entry, or a preset that has since been retired, must never
  // reach the filter helpers.
  await rehydrateFrom({ kind: "preset", label: "7x" })
  assert.deepEqual(selection(), DEFAULT_PERIOD)
  assert.deepEqual(selection(), ONE_MONTH)
})
