/**
 * Route-level integration coverage for the passkey feature — everything that
 * does NOT need a real authenticator:
 *
 *   - proxy gating: login routes public, register routes session-gated
 *   - input validation (400) and CSRF rejection (403)
 *   - challenge single-use + binding (401)
 *   - unknown credential id gives a generic 401 (no user oracle)
 *   - list/delete ownership (404, never another user's rows)
 *
 * The full happy-path ceremony (register + username-less login) is covered by
 * scripts/test/passkeys.ui.mjs with Playwright's virtual authenticator.
 *
 * SAFETY: everything is scoped to synthetic users, created and removed here.
 *
 *   npm run dev            # in another terminal
 *   npm run test:passkeys
 */
import assert from "node:assert/strict"
import { getSql } from "@/lib/db"
import { signIn } from "./helpers/session.mjs"

const BASE = process.env.TEST_BASE_URL ?? "http://localhost:3000"
const ALICE = "990000000701"
const BOB = "990000000702"

// getSql() throws a clean error when DATABASE_URL is unset (i.e. the sopsd
// wrapper was skipped) — same convention as auth.integration.ts.
const sql = getSql()

let passed = 0
const failures: string[] = []

async function check(name: string, fn: () => void | Promise<void>) {
  try {
    await fn()
    passed++
    console.log(`  ✓ ${name}`)
  } catch (err) {
    failures.push(`${name} — ${err instanceof Error ? err.message.split("\n")[0] : String(err)}`)
    console.log(`  ✗ ${name}`)
  }
}

const jpost = async (path: string, body: unknown, cookie?: string, origin?: string) => {
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(cookie ? { cookie } : {}),
      ...(origin ? { origin } : {}),
    },
    body: typeof body === "string" ? body : JSON.stringify(body ?? {}),
  })
  const text = await res.text()
  let json: Record<string, unknown> = {}
  try {
    json = JSON.parse(text)
  } catch {
    /* non-JSON */
  }
  return { status: res.status, json }
}

async function jdelete(path: string, body: unknown, cookie: string) {
  const res = await fetch(`${BASE}${path}`, {
    method: "DELETE",
    headers: { "Content-Type": "application/json", cookie },
    body: JSON.stringify(body),
  })
  return { status: res.status }
}

async function teardown() {
  // user_passkeys/passkey_challenges cascade/challenge rows first (challenges
  // have no FK, purge them wholesale — they are ephemeral by design).
  await sql`DELETE FROM public.user_passkeys WHERE user_id IN (SELECT id FROM public.users WHERE telegram_id IN (${BigInt(ALICE)}, ${BigInt(BOB)}))`
  await sql`DELETE FROM public.passkey_challenges`
  await sql`DELETE FROM public.users WHERE telegram_id IN (${BigInt(ALICE)}, ${BigInt(BOB)})`
}

async function main() {
  await teardown()

  try {
    // ------------------------------------------------- users + sessions
    await sql`
      INSERT INTO public.users (telegram_id, telegram_name)
      VALUES (${BigInt(ALICE)}, 'passkey-alice'), (${BigInt(BOB)}, 'passkey-bob')
    `
    const alice = await signIn(BASE, ALICE, "passkey-alice")
    const bob = await signIn(BASE, BOB, "passkey-bob")

    // ------------------------------------------------- proxy gating
    await check("register-options without a session is 401 (closed by default)", async () => {
      const { status } = await jpost("/api/auth/passkey/register-options", {})
      assert.equal(status, 401)
    })
    await check("register without a session is 401", async () => {
      const { status } = await jpost("/api/auth/passkey/register", {})
      assert.equal(status, 401)
    })
    await check("login-options is public (200, challenge + rpID present)", async () => {
      const { status, json } = await jpost("/api/auth/passkey/login-options", {})
      assert.equal(status, 200)
      assert.match(String(json.challenge), /^[A-Za-z0-9_-]{40,}$/)
      assert.equal(json.rpId, "localhost")
    })

    // ------------------------------------------------- validation + CSRF
    await check("login with missing fields is 400", async () => {
      const { status } = await jpost("/api/auth/passkey/login", {})
      assert.equal(status, 400)
    })
    await check("login with a bogus challenge is 401 (single-use table)", async () => {
      const { status } = await jpost("/api/auth/passkey/login", {
        challenge: "f".repeat(43),
        response: { id: "aaa", rawId: "aaa", type: "public-key", response: {} },
      })
      assert.equal(status, 401)
    })
    await check("cross-site POST is 403", async () => {
      const { status } = await jpost("/api/auth/passkey/login-options", {}, undefined, "https://evil.example")
      assert.equal(status, 403)
    })

    // ------------------------------------ challenge single-use + binding
    let aliceChallenge = ""
    await check("register-options with a session issues a challenge", async () => {
      const { status, json } = await jpost("/api/auth/passkey/register-options", {}, alice)
      assert.equal(status, 200)
      aliceChallenge = String(json.challenge)
      assert.match(aliceChallenge, /^[A-Za-z0-9_-]{40,}$/)
    })
    await check("a register challenge bound to Alice is refused for Bob", async () => {
      const { status } = await jpost(
        "/api/auth/passkey/register",
        { challenge: aliceChallenge, response: { id: "aaa", rawId: "aaa", type: "public-key", response: {} } },
        bob
      )
      assert.equal(status, 401)
    })
    await check("the same challenge cannot be replayed even by its owner", async () => {
      const { status } = await jpost(
        "/api/auth/passkey/register",
        { challenge: aliceChallenge, response: { id: "bbb", rawId: "bbb", type: "public-key", response: {} } },
        alice
      )
      assert.equal(status, 401)
    })

    // ------------------------------------------------- ownership
    await check("me/passkeys lists Bob's (empty) keys", async () => {
      const res = await fetch(`${BASE}/api/me/passkeys`, { headers: { cookie: bob } })
      assert.equal(res.status, 200)
      assert.deepEqual(await res.json(), [])
    })
    await check("me/passkeys without a session is 401", async () => {
      const res = await fetch(`${BASE}/api/me/passkeys`)
      assert.equal(res.status, 401)
    })
    await check("deleting a passkey row that belongs to Alice via Bob is 404", async () => {
      // Insert a row for Alice directly, then try to delete it as Bob.
      const inserted = await sql`
        INSERT INTO public.user_passkeys (user_id, credential_id, public_key)
        SELECT id, 'test-cred-alice', 'test-pk' FROM public.users WHERE telegram_id = ${BigInt(ALICE)}
        RETURNING id
      `
      const { status } = await jdelete("/api/me/passkeys", { id: Number((inserted as { id: string }[])[0].id) }, bob)
      assert.equal(status, 404)
      const survivors = await sql`SELECT COUNT(*)::int AS n FROM public.user_passkeys`
      assert.equal((survivors as { n: number }[])[0].n, 1)
    })
    await check("Alice can delete her own row", async () => {
      const rows = await sql`SELECT id FROM public.user_passkeys`
      const { status } = await jdelete("/api/me/passkeys", { id: Number((rows as { id: string }[])[0].id) }, alice)
      assert.equal(status, 204)
    })
    await check("delete with a non-integer id is 400", async () => {
      const { status } = await jdelete("/api/me/passkeys", { id: "one" }, alice)
      assert.equal(status, 400)
    })

    // ------------------------------------------------- login oracle
    await check("unknown credential id gets the generic Unknown passkey 401", async () => {
      const { status, json } = await jpost("/api/auth/passkey/login", {
        challenge: "g".repeat(43),
        response: { id: "does-not-exist", rawId: "does-not-exist", type: "public-key", response: {} },
      })
      assert.equal(status, 401)
      assert.equal(json.error, "Unknown passkey")
    })
  } finally {
    await teardown()
  }

  console.log(`\n${passed} passed, ${failures.length} failed`)
  if (failures.length > 0) {
    for (const f of failures) console.log(`  ✗ ${f}`)
    process.exit(1)
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
