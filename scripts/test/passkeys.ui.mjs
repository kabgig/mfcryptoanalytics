/**
 * Headless end-to-end check of the passkey feature with Playwright's VIRTUAL
 * AUTHENTICATOR (CDP WebAuthn domain): a full register → logout → username-less
 * login ceremony, no physical key needed.
 *
 *   1. sign in as a synthetic user (dev-login)
 *   2. settings modal → add a passkey (virtual resident key answers the tap)
 *   3. assert the row appears in the UI AND the row exists in the database
 *   4. log out
 *   5. "Sign in with passkey" → the virtual key's discoverable credential
 *      authenticates without a username
 *   6. assert the app is signed in as the SAME user + DB last_used_at moved
 *
 * SAFETY: one synthetic user, created and removed by this script.
 *
 *   PORT=3100 npm run dev            # in another terminal
 *   TEST_BASE_URL=http://localhost:3100 npm run test:ui:passkeys
 */
import assert from "node:assert/strict"
import { mkdirSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { createRequire } from "node:module"
import { neon } from "@neondatabase/serverless"
import { signInBrowser } from "./helpers/session.mjs"
import { gotoApp } from "./helpers/nav.mjs"

const require = createRequire(import.meta.url)
const { chromium } = require(
  process.env.PLAYWRIGHT_PATH ??
    "/Users/kabgig/.nvm/versions/node/v22.22.0/lib/node_modules/playwright"
)

const BASE = process.env.TEST_BASE_URL ?? "http://localhost:3000"
const TEST_TELEGRAM_ID = "990000000703"
const NICKNAME = "virtual-key-1"
const SHOTS = resolve(dirname(fileURLToPath(import.meta.url)), "screenshots")

const sql = neon(process.env.DATABASE_URL)

let passed = 0
async function check(name, fn) {
  await fn()
  passed++
  console.log(`  ✓ ${name}`)
}

async function userId() {
  const rows = await sql`
    SELECT id FROM public.users WHERE telegram_id = ${BigInt(TEST_TELEGRAM_ID)}
  `
  assert.equal(rows.length, 1, "synthetic user must exist")
  return rows[0].id
}

async function teardown() {
  await sql`
    DELETE FROM public.user_passkeys
     WHERE user_id IN (SELECT id FROM public.users WHERE telegram_id = ${BigInt(TEST_TELEGRAM_ID)})
  `
  await sql`DELETE FROM public.users WHERE telegram_id = ${BigInt(TEST_TELEGRAM_ID)}`
}

/** Attaches a CDP virtual platform authenticator with a resident key. */
async function attachVirtualAuthenticator(context, page) {
  const cdp = await context.newCDPSession(page)
  await cdp.send("WebAuthn.enable")
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  })
  return { cdp, authenticatorId }
}

async function main() {
  await teardown()
  await sql`
    INSERT INTO public.users (telegram_id, telegram_name)
    VALUES (${BigInt(TEST_TELEGRAM_ID)}, 'passkey-ui')
  `

  const browser = await chromium.launch()
  const context = await browser.newContext()
  const page = await context.newPage()
  mkdirSync(SHOTS, { recursive: true })

  try {
    await attachVirtualAuthenticator(context, page)

    // ───────────────────────────── 1. register a passkey while signed in
    await signInBrowser(page, BASE, TEST_TELEGRAM_ID, "passkey-ui")
    await gotoApp(page, `${BASE}/`)

    await page.click('[data-testid="open-settings"]')
    await page.waitForSelector('[data-testid="passkey-section"]', { timeout: 30_000 })
    // 60s: in dev the route compiles on first hit after a tree change — the
    // same reason helpers/nav.mjs uses 90s defaults.
    try {
      await page.waitForSelector('[data-testid="passkey-empty"]', { timeout: 60_000 })
    } catch {
      const sectionText = await page.textContent('[data-testid="passkey-section"]')
      throw new Error(`passkey list never reached its empty state; section says: ${sectionText}`)
    }
    await page.fill('[data-testid="passkey-nickname"]', NICKNAME)
    await page.click('[data-testid="passkey-add"]')
    await page.waitForSelector('[data-testid="passkey-row"]', { timeout: 30_000 })

    await check("settings modal shows the new passkey row", async () => {
      const rowText = await page.textContent('[data-testid="passkey-row"]')
      assert.ok(rowText.includes(NICKNAME), `row should mention ${NICKNAME}: ${rowText}`)
    })
    await check("database has the credential for THIS user", async () => {
      const uid = await userId()
      const rows = await sql`
        SELECT credential_id, device_type FROM public.user_passkeys WHERE user_id = ${BigInt(uid)}
      `
      assert.equal(rows.length, 1)
      assert.match(rows[0].credential_id, /^[A-Za-z0-9_-]+$/)
      assert.equal(rows[0].device_type, "singleDevice")
    })
    await page.screenshot({ path: `${SHOTS}/passkey-registered.png`, fullPage: false })

    // ───────────────────────────── 2. log out
    // The modal has no Escape handler by design — close it via its footer.
    await page.click('.fixed button:has-text("Cancel")')
    await page.waitForSelector('[data-testid="passkey-section"]', { state: "detached", timeout: 15_000 })
    await page.click('button:has-text("Logout")')
    await gotoApp(page, `${BASE}/`)
    await page.waitForSelector('[data-testid="passkey-login"]', { timeout: 30_000 })
    await check("logged-out navbar offers the passkey button", async () => {
      assert.ok(await page.isVisible('[data-testid="passkey-login"]'))
    })

    // ───────────────────────────── 3. username-less passkey login
    const beforeLogin = await sql`
      SELECT last_used_at FROM public.user_passkeys
       WHERE user_id = (SELECT id FROM public.users WHERE telegram_id = ${BigInt(TEST_TELEGRAM_ID)})
    `
    assert.equal(beforeLogin[0].last_used_at, null, "fresh key must be never-used")

    await page.click('[data-testid="passkey-login"]')
    // Success path does window.location.replace('/') — wait for the app shell.
    await page.waitForSelector('button:has-text("Logout")', { timeout: 60_000 })
    await gotoApp(page, `${BASE}/`)
    await page.waitForSelector('button:has-text("Logout")', { timeout: 60_000 })

    await check("passkey login signed the browser in as the same user", async () => {
      const name = await page.textContent("header")
      assert.ok(name.includes("passkey-ui"), `header should greet the user: ${name.slice(0, 120)}`)
    })
    await check("a fresh session row exists for the user", async () => {
      const uid = await userId()
      const rows = await sql`
        SELECT s.id FROM public.user_sessions s
         WHERE s.user_id = ${BigInt(uid)} AND s.revoked_at IS NULL AND s.expires_at > NOW()
         ORDER BY s.created_at DESC LIMIT 1
      `
      assert.equal(rows.length, 1)
    })
    await check("last_used_at moved after login", async () => {
      const rows = await sql`
        SELECT last_used_at FROM public.user_passkeys
         WHERE user_id = (SELECT id FROM public.users WHERE telegram_id = ${BigInt(TEST_TELEGRAM_ID)})
      `
      assert.ok(rows[0].last_used_at !== null, "last_used_at should be set after a login")
    })
    await page.screenshot({ path: `${SHOTS}/passkey-logged-in.png`, fullPage: false })
  } finally {
    await browser.close()
    await teardown()
  }

  console.log(`\n${passed} passed`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
