/**
 * Unit coverage for the pure halves of the passkey feature: RP-context
 * derivation, encoding helpers, nickname sanitisation, and the same-origin
 * CSRF guard. The DB-backed halves (challenges, credential CRUD, ceremony
 * verification) are covered by scripts/test/passkeys.integration.ts and the
 * virtual-authenticator UI suite — they need the dev server + database.
 */
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import {
  base64urlToUint8,
  sanitizeNickname,
  uint8ToBase64url,
  webAuthnContextFromRequest,
} from "@/lib/auth/passkeys"
import { rejectCrossSite } from "@/lib/api/same-origin"

/** A Request whose headers are the only interesting part. */
function req(headers: Record<string, string>): Request {
  return new Request("http://x/", { headers })
}

describe("webAuthnContextFromRequest", () => {
  test("local dev: plain Host on localhost is http, port stripped from rpID", () => {
    const { origin, rpID } = webAuthnContextFromRequest(req({ host: "localhost:3000" }))
    assert.equal(origin, "http://localhost:3000")
    assert.equal(rpID, "localhost")
  })

  test("loopback IPv4 also assumes http", () => {
    const { origin, rpID } = webAuthnContextFromRequest(req({ host: "127.0.0.1:3100" }))
    assert.equal(origin, "http://127.0.0.1:3100")
    assert.equal(rpID, "127.0.0.1")
  })

  test("forwarded host + proto win over plain Host (Vercel shape)", () => {
    const { origin, rpID } = webAuthnContextFromRequest(
      req({
        host: "internal-proxy",
        "x-forwarded-host": "app.example.com",
        "x-forwarded-proto": "https",
      })
    )
    assert.equal(origin, "https://app.example.com")
    assert.equal(rpID, "app.example.com")
  })

  test("non-loopback Host without forwarded proto assumes https", () => {
    const { origin, rpID } = webAuthnContextFromRequest(req({ host: "app.example.com" }))
    assert.equal(origin, "https://app.example.com")
    assert.equal(rpID, "app.example.com")
  })

  test("first hop of a comma-joined forwarded host is used", () => {
    const { origin } = webAuthnContextFromRequest(
      req({ "x-forwarded-host": "app.example.com, hop2", "x-forwarded-proto": "https" })
    )
    assert.equal(origin, "https://app.example.com")
  })
})

describe("base64url encoding helpers", () => {
  test("roundtrips random bytes", () => {
    const bytes = new Uint8Array(64).map(() => Math.floor(Math.random() * 256))
    assert.deepEqual(base64urlToUint8(uint8ToBase64url(bytes)), bytes)
  })

  test("base64url alphabet only (no +, /, =)", () => {
    const encoded = uint8ToBase64url(new Uint8Array(256).map((_, i) => i))
    assert.match(encoded, /^[A-Za-z0-9_-]+$/)
  })
})

describe("sanitizeNickname", () => {
  test("empty string falls back to Key N", () => {
    assert.equal(sanitizeNickname("", 2), "Key 2")
  })

  test("whitespace-only falls back too", () => {
    assert.equal(sanitizeNickname("   ", 1), "Key 1")
  })

  test("non-string input falls back", () => {
    assert.equal(sanitizeNickname(undefined, 3), "Key 3")
    assert.equal(sanitizeNickname(42, 3), "Key 3")
  })

  test("surrounding whitespace is trimmed", () => {
    assert.equal(sanitizeNickname("  YubiKey 5C  ", 1), "YubiKey 5C")
  })

  test("capped at 40 chars", () => {
    assert.equal(sanitizeNickname("x".repeat(80), 1).length, 40)
  })
})

describe("rejectCrossSite", () => {
  test("no Origin header passes (curl/script, cannot ride a browser)", () => {
    assert.equal(rejectCrossSite(req({ host: "app.example.com" })), null)
  })

  test("same-origin POST passes", () => {
    assert.equal(
      rejectCrossSite(req({ host: "app.example.com", origin: "https://app.example.com" })),
      null
    )
  })

  test("forwarded host is what the origin must match", () => {
    assert.equal(
      rejectCrossSite(
        req({
          host: "upstream",
          "x-forwarded-host": "app.example.com",
          origin: "https://app.example.com",
        })
      ),
      null
    )
  })

  test("foreign origin is 403", () => {
    const res = rejectCrossSite(req({ host: "app.example.com", origin: "https://evil.example" }))
    assert.ok(res instanceof Response)
    assert.equal(res.status, 403)
  })

  test("opaque origin 'null' is 403", () => {
    const res = rejectCrossSite(req({ host: "app.example.com", origin: "null" }))
    assert.ok(res instanceof Response)
    assert.equal(res.status, 403)
  })
})
