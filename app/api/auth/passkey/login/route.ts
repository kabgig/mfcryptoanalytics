import { cookies } from "next/headers"
import {
  SESSION_COOKIE,
  clientIp,
  createSession,
  sessionCookieOptions,
} from "@/lib/auth/session"
import { rejectCrossSite } from "@/lib/api/same-origin"
import { enforceBodyLimit } from "@/lib/api/body-limit"
import { serverError } from "@/lib/api/errors"
import { verifyAuthenticationResponse } from "@simplewebauthn/server"
import {
  base64urlToUint8,
  consumeChallenge,
  getPasskeyForLogin,
  touchPasskeyUsage,
  webAuthnContextFromRequest,
} from "@/lib/auth/passkeys"

export const dynamic = "force-dynamic"

/**
 * Step 2 of passkey login: verifies the browser's assertion, then mints the
 * SAME session row + cookie the Telegram exchange route does — everything
 * downstream (proxy gate, requireUser, impersonation) is identical. PUBLIC +
 * rate-limited in proxy.ts, exactly like /api/auth/exchange.
 */
export async function POST(request: Request): Promise<Response> {
  const crossSite = rejectCrossSite(request)
  if (crossSite) return crossSite
  const contentType = request.headers.get("content-type") ?? ""
  if (!contentType.toLowerCase().startsWith("application/json")) {
    return Response.json({ error: "Content-Type must be application/json" }, { status: 415 })
  }
  const tooLarge = enforceBodyLimit(request)
  if (tooLarge) return tooLarge

  let body: { challenge?: unknown; response?: unknown }
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 })
  }
  const challenge = typeof body.challenge === "string" ? body.challenge : ""
  const assertion = body.response as
    | Parameters<typeof verifyAuthenticationResponse>[0]["response"]
    | undefined
  if (!challenge || !assertion || typeof assertion?.id !== "string") {
    return Response.json({ error: "Missing challenge or response" }, { status: 400 })
  }

  try {
    // Username-less: the credential id alone names the account. Unknown id →
    // generic message (no oracle about which ids exist).
    const passkey = await getPasskeyForLogin(assertion.id)
    if (!passkey) {
      return Response.json({ error: "Unknown passkey" }, { status: 401 })
    }

    // Consume FIRST (single-use even on failed verification).
    const consumed = await consumeChallenge(challenge)
    if (!consumed || consumed.kind !== "login") {
      return Response.json({ error: "Invalid or expired ceremony" }, { status: 401 })
    }

    const { origin, rpID } = webAuthnContextFromRequest(request)
    let verified:
      | Awaited<ReturnType<typeof verifyAuthenticationResponse>>
      | { verified: false; authenticationInfo?: undefined }
    try {
      verified = await verifyAuthenticationResponse({
        response: assertion,
        expectedChallenge: challenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
        credential: {
          id: assertion.id,
          publicKey: base64urlToUint8(passkey.publicKeyB64),
          counter: passkey.counter,
          transports: (() => {
            try {
              const parsed = passkey.transports ? JSON.parse(passkey.transports) : undefined
              return Array.isArray(parsed) ? (parsed as never) : undefined
            } catch {
              return undefined
            }
          })(),
        },
        requireUserVerification: false,
      })
    } catch {
      verified = { verified: false }
    }
    if (!verified.verified || !verified.authenticationInfo) {
      return Response.json({ error: "Passkey verification failed" }, { status: 401 })
    }

    await touchPasskeyUsage(passkey.id, verified.authenticationInfo.newCounter)

    // Same fingerprint capture as /api/auth/exchange.
    const raw = await createSession(passkey.userId, {
      userAgent: request.headers.get("user-agent"),
      ip: clientIp(request.headers),
    })
    const store = await cookies()
    store.set(SESSION_COOKIE, raw, sessionCookieOptions)

    return Response.json({ ok: true })
  } catch (err) {
    return serverError("auth/passkey/login", err)
  }
}
