/**
 * Headless UI test for the period selector's default.
 *
 * Every view that shows a period selector — the dashboard, the viz page and
 * the six analytics pages — reads one shared selection from `usePeriodStore`,
 * which opens on `DEFAULT_PERIOD` in `lib/constants/periods.ts` (`1m`, 30 days,
 * since 20261203; `3m` before that). The same constant is where an invalid
 * stored selection falls back to and where the selector's Clear button lands.
 *
 * The table is the oracle. Two trades are seeded, one closed two days ago and
 * one 45 days ago: the second sits inside 3m and outside 1m, so the row count
 * says which window is open without reading a single class name.
 *
 * SAFETY: every read and write is scoped to TEST_TELEGRAM_ID, a synthetic user
 * created and removed by this script. Teardown runs in a finally block.
 *
 *   npm run dev              # in another terminal
 *   npm run test:ui:period
 */
import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { neon } from "@neondatabase/serverless"
import { signIn, signInBrowser } from "./helpers/session.mjs"
import { gotoApp, reloadApp } from "./helpers/nav.mjs"

const require = createRequire(import.meta.url)
const { chromium } = require(
  process.env.PLAYWRIGHT_PATH ??
    "/Users/kabgig/.nvm/versions/node/v22.22.0/lib/node_modules/playwright"
)

const BASE = process.env.TEST_BASE_URL ?? "http://localhost:3000"
// …009: distinct from every other UI script, each of which tears down its own
// user and would take this one's rows with it through the FK cascade.
const TEST_TELEGRAM_ID = "990000000009"
const EXCHANGE = "OKX"
/** The key `usePeriodStore` persists under — in sessionStorage, so per tab. */
const PERIOD_KEY = "mfca-period"

const sql = neon(process.env.DATABASE_URL)

const DAY_MS = 86_400_000
const daysAgo = (n) => new Date(Date.now() - n * DAY_MS).toISOString()
/** A local-time calendar date `n` days back, in the form the date inputs take. */
const isoDaysAgo = (n) => {
  const d = new Date(Date.now() - n * DAY_MS)
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
}

// pd-old is inside 3m (90 days) and outside 1m (30).
const TRADES = [
  { id: "pd-fresh", exchange: EXCHANGE, ticker: "BTCUSDT", positionSize: 1, tp: null, sl: null, pnl: 100,
    openTime: daysAgo(3), closeTime: daysAgo(2) },
  { id: "pd-old", exchange: EXCHANGE, ticker: "SOLUSDT", positionSize: 2, tp: null, sl: null, pnl: -50,
    openTime: daysAgo(46), closeTime: daysAgo(45) },
]

/** Every view that reads the shared selection, other than the viz share page,
 *  which needs a share token and reads the store exactly as `/viz` does. */
const VIEWS = ["/", "/viz", "/dpnl", "/emon", "/hmon", "/lvs", "/tmon", "/wmon"]

const PRESETS = new Set(["1d", "1w", "2w", "1m", "3m", "6m", "1y", "2y", "All"])

let passed = 0
/** Runs one check; a failure names the check before it stops the script. */
async function check(name, fn) {
  try {
    await fn()
  } catch (err) {
    console.log(`  ✗ ${name}`)
    throw err
  }
  passed++
  console.log(`  ✓ ${name}`)
}

let cookie = ""
const post = (path, body) =>
  fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", cookie },
    body: JSON.stringify(body),
  }).then((r) => r.json())

async function teardown() {
  const tid = BigInt(TEST_TELEGRAM_ID)
  await sql`DELETE FROM public.trade_overrides   WHERE telegram_id = ${tid}`
  await sql`DELETE FROM public.trade_notes       WHERE telegram_id = ${tid}`
  await sql`DELETE FROM public.cached_trades     WHERE telegram_id = ${tid}`
  await sql`DELETE FROM public.exchange_fetch_log WHERE telegram_id = ${tid}`
  await sql`DELETE FROM public.user_sessions
              WHERE user_id IN (SELECT id FROM public.users WHERE telegram_id = ${tid})`
  await sql`DELETE FROM public.users             WHERE telegram_id = ${tid}`
}

// ----------------------------------------------------------------- readouts

/** Resolves once the dashboard lists exactly `n` trades. */
const waitForRows = (p, n) =>
  p.waitForFunction(
    (count) => document.querySelectorAll('[data-testid="journal-open"]').length === count,
    n,
    { timeout: 30_000 }
  )

const rowCount = (p) => p.locator('[data-testid="journal-open"]').count()

const tickers = async (p) =>
  (await p.locator("tbody tr td:nth-child(2)").allInnerTexts()).map((t) => t.trim())

/** The button that opens the custom date range, in the desktop pill group. */
const customButton = (p) => p.locator('button[title="Custom date range"]:visible').first()

/**
 * The period the desktop pill group shows as active: "1m", "3m"… or, for a
 * custom range, its "10 Jan – 20 Jan" label. Read off the pill that carries the
 * active background — the phone-width <select> is not rendered here.
 */
async function activePeriod(p) {
  const group = customButton(p).locator("xpath=..")
  const active = await group.locator("button.bg-background").allInnerTexts()
  return active.map((t) => t.trim()).join("|")
}

/** The same, read off the <select> the dashboard switches to below 640px.
 *  "2w" is the one option only the period selector offers. */
const phonePeriod = (p) =>
  p.locator("select", { has: p.locator('option[value="2w"]') }).inputValue()

/**
 * What a view says its open period is. The viz page styles its own active
 * state, so there the metrics header is read instead: "METRICS · <period>".
 */
async function viewPeriod(p, route) {
  if (route !== "/viz") return activePeriod(p)
  return p.evaluate(() => {
    // The header div's own leading text is "METRICS · "; an ancestor wrapping
    // it would start the same way, so match on the first child node.
    const head = [...document.querySelectorAll("div")].find((n) => {
      const first = n.firstChild
      return first?.nodeType === Node.TEXT_NODE && first.textContent.trim().startsWith("METRICS")
    })
    const text = head ? head.textContent.trim() : ""
    return /^METRICS\s\S\s(\S+)$/.exec(text)?.[1] ?? text
  })
}

/** Everything a failing period assertion wants to know, in one line. */
const diag = async (p) =>
  `active="${await activePeriod(p).catch(() => "?")}" rows=${await rowCount(p)} ` +
  `stored=${await p.evaluate((k) => sessionStorage.getItem(k), PERIOD_KEY)}`

/** Applies a custom range running from `fromDaysAgo` back to yesterday. */
async function applyCustomRange(p, fromDaysAgo) {
  await customButton(p).click()
  const dates = p.locator('input[type="date"]:visible')
  await dates.nth(0).fill(isoDaysAgo(fromDaysAgo))
  await dates.nth(1).fill(isoDaysAgo(1))
  await p.getByRole("button", { name: "Apply", exact: true }).click()
}

/** Puts a selection in the tab's storage, as if the tab had stored it itself. */
const storePeriod = (p, sel) =>
  p.evaluate(
    ({ key, sel }) => sessionStorage.setItem(key, JSON.stringify({ state: { selection: sel }, version: 0 })),
    { key: PERIOD_KEY, sel }
  )

async function main() {
  await teardown()
  cookie = await signIn(BASE, TEST_TELEGRAM_ID, "ui-test")
  await post("/api/trades-store", { exchange: EXCHANGE, trades: TRADES })
  console.log(`\nsetup: seeded ${TRADES.length} trades for synthetic user ${TEST_TELEGRAM_ID}`)

  const browser = await chromium.launch()
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } })
  // The init script runs on about:blank as well, where storage access throws —
  // and a context-wide pageerror listener would report that as an app error.
  await context.addInitScript((id) => {
    try {
      localStorage.setItem("mfca-user-store", JSON.stringify({
        state: {
          userId: null, walletAddress: null,
          telegramId: id, telegramName: "ui-test", role: "USER",
          apiKeys: {}, originalAdmin: null,
        },
        version: 0,
      }))
    } catch { /* a document with no storage access; the real pages have one */ }
  }, TEST_TELEGRAM_ID)
  const pageErrors = []
  context.on("page", (p) => p.on("pageerror", (e) => pageErrors.push(`[${p.url()}] ${e.stack ?? String(e)}`)))

  try {
    const page = await context.newPage()
    await signInBrowser(page, BASE, TEST_TELEGRAM_ID, "ui-test")
    await gotoApp(page, BASE)

    console.log("\na fresh tab")
    await check("the dashboard opens on 1m", async () => {
      assert.equal(await activePeriod(page), "1m", await diag(page))
    })
    await check("a trade closed 45 days ago is outside the default window", async () => {
      await waitForRows(page, 1)
      assert.deepEqual(await tickers(page), ["BTCUSDT"], await diag(page))
    })

    console.log("\nswitching presets")
    await page.getByRole("button", { name: "1d", exact: true }).click()
    await check("a one-day window leaves the table empty and the export disabled", async () => {
      await waitForRows(page, 0)
      assert.equal(await activePeriod(page), "1d", await diag(page))
      assert.equal(await page.locator('[data-testid="export-trades"]').isDisabled(), true)
    })
    await page.getByRole("button", { name: "1m", exact: true }).click()
    await check("going back to 1m brings the two-day-old trade back", async () => {
      await waitForRows(page, 1)
      assert.equal(await activePeriod(page), "1m", await diag(page))
      assert.equal(await page.locator('[data-testid="export-trades"]').isDisabled(), false)
    })
    await page.getByRole("button", { name: "3m", exact: true }).click()
    await check("3m still reaches the 45-day-old trade", async () => {
      await waitForRows(page, 2)
      assert.deepEqual(await tickers(page), ["BTCUSDT", "SOLUSDT"], await diag(page))
    })

    console.log("\nreloading")
    await reloadApp(page)
    await check("a preset picked in this tab survives a reload", async () => {
      await waitForRows(page, 2)
      assert.equal(await activePeriod(page), "3m", await diag(page))
    })

    console.log("\nwhat the tab already stored")
    await storePeriod(page, { kind: "preset", label: "6m" })
    await reloadApp(page)
    await check("a valid stored selection is kept, not reset to the new default", async () => {
      await waitForRows(page, 2)
      assert.equal(await activePeriod(page), "6m", await diag(page))
    })
    await storePeriod(page, { kind: "preset", label: "7x" })
    await reloadApp(page)
    await check("a stored value that is not a valid selection falls back to 1m", async () => {
      await waitForRows(page, 1)
      assert.equal(await activePeriod(page), "1m", await diag(page))
    })
    await storePeriod(page, { kind: "custom", from: isoDaysAgo(100), to: isoDaysAgo(1) })
    await reloadApp(page)
    await check("a stored custom range is kept too", async () => {
      await waitForRows(page, 2)
      const active = await activePeriod(page)
      assert.ok(active !== "" && !PRESETS.has(active), `expected a custom label, ${await diag(page)}`)
    })

    console.log("\na new tab")
    // sessionStorage is per tab: the first tab is sitting on a custom range,
    // and this one must not inherit it.
    const fresh = await context.newPage()
    await signInBrowser(fresh, BASE, TEST_TELEGRAM_ID, "ui-test")
    await gotoApp(fresh, BASE)
    await check("a new tab starts on 1m while the first tab sits on a custom range", async () => {
      await waitForRows(fresh, 1)
      assert.equal(await activePeriod(fresh), "1m", await diag(fresh))
    })

    console.log("\nevery view that shows a selector")
    for (const route of VIEWS) {
      await gotoApp(fresh, `${BASE}${route}`)
      await check(`${route}: opens on 1m`, async () => {
        assert.equal(await viewPeriod(fresh, route), "1m", await diag(fresh))
      })
    }

    console.log("\nphone width")
    // Below 640px the dashboard swaps the pill group for a <select>.
    await fresh.setViewportSize({ width: 390, height: 844 })
    await gotoApp(fresh, BASE)
    await check("a phone-width viewport opens on 1m too", async () => {
      await waitForRows(fresh, 1)
      assert.equal(await phonePeriod(fresh), "1m")
    })
    await fresh.close()

    console.log("\ncustom range and Clear")
    // The first tab still holds the custom range stored above.
    await applyCustomRange(page, 200)
    await check("a custom range applies", async () => {
      await waitForRows(page, 2)
      const active = await activePeriod(page)
      assert.ok(active !== "" && !PRESETS.has(active), `expected a custom label, ${await diag(page)}`)
    })
    await customButton(page).click()
    await page.getByRole("button", { name: "Clear", exact: true }).click()
    await check("Clear lands on the default, 1m", async () => {
      await waitForRows(page, 1)
      assert.equal(await activePeriod(page), "1m", await diag(page))
    })
    await reloadApp(page)
    await check("the cleared default survives a reload", async () => {
      await waitForRows(page, 1)
      assert.equal(await activePeriod(page), "1m", await diag(page))
    })

    await check("no uncaught JS errors in the browser", async () => {
      assert.deepEqual(pageErrors, [])
    })

    console.log(`\n✓ ${passed} checks passed`)
  } finally {
    await browser.close().catch(() => {})
    await teardown()
    console.log("teardown: synthetic user removed")
  }
}

main().catch((err) => {
  console.error("\n✗ UI test failed:\n", err)
  process.exit(1)
})
