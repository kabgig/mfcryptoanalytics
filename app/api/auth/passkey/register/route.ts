import { requireUser } from "@/lib/auth/session"
import { rejectCrossSite } from "@/lib/api/same-origin"
import { enforceBodyLimit } from "@/lib/api/body-limit"
import { serverError } from "@/lib/api/errors"
import { verifyRegistrationResponse } from "@simplewebauthn/server"
import { getSql } from "@/lib/db"
import {
  consumeChallenge,
  countPasskeys,
  sanitizeNickname,
  uint8ToBase64url,
  webAuthnContextFromRequest,
  MAX_PASSKEYS_PER_USER,
} from "@/lib/auth/passkeys"

export const dynamic = "force-dynamic"

/**
 * Step 2 of passkey registration: verifies the browser's attestation against
 * the single-use challenge issued by register-options and stores the new
 * credential. Session-gated like step 1.
 */
export async function POST(request: Request): Promise<Response> {
  const user = await requireUser()
  if (user instanceof Response) return user

  const crossSite = rejectCrossSite(request)
  if (crossSite) return crossSite
  const contentType = request.headers.get("content-type") ?? ""
  if (!contentType.toLowerCase().startsWith("application/json")) {
    return Response.json({ error: "Content-Type must be application/json" }, { status: 415 })
  }
  // Attestation responses (attestationObject + clientDataJSON) are a few KB —
  // still far below the 32 KB default cap, which stays as the outer bound.
  const tooLarge = enforceBodyLimit(request)
  if (tooLarge) return tooLarge

  let body: { challenge?: unknown; nickname?: unknown; response?: unknown }
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 })
  }
  const challenge = typeof body.challenge === "string" ? body.challenge : ""
  const nicknameRaw = body.nickname
  if (nicknameRaw !== undefined && typeof nicknameRaw !== "string") {
    return Response.json({ error: "Invalid nickname" }, { status: 400 })
  }
  // Minimal structural check — full validation happens cryptographically.
  const attestation = body.response as
    | Parameters<typeof verifyRegistrationResponse>[0]["response"]
    | undefined
  if (!challenge || !attestation || typeof attestation?.id !== "string") {
    return Response.json({ error: "Missing challenge or response" }, { status: 400 })
  }

  try {
    // Consume FIRST (single-use even on failed verification), and require the
    // challenge to be a register challenge bound to THIS user.
    const consumed = await consumeChallenge(challenge)
    if (!consumed || consumed.kind !== "register" || consumed.userId !== user.userId) {
      return Response.json({ error: "Invalid or expired ceremony" }, { status: 401 })
    }

    const { origin, rpID } = webAuthnContextFromRequest(request)
    let verified: Awaited<ReturnType<typeof verifyRegistrationResponse>>
    try {
      verified = await verifyRegistrationResponse({
        response: attestation,
        expectedChallenge: challenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
        // Tap-only YubiKeys (no PIN configured) are fine — presence is always
        // enforced, the biometric/PIN step is optional.
        requireUserVerification: false,
      })
    } catch {
      verified = { verified: false }
    }
    if (!verified.verified || !verified.registrationInfo) {
      return Response.json({ error: "Passkey verification failed" }, { status: 400 })
    }

    const credential = verified.registrationInfo.credential
    const sql = getSql()
    const existing = await countPasskeys(user.userId)
    const nickname = sanitizeNickname(nicknameRaw, existing + 1)

    // Atomic limit enforcement — INSERT ... WHERE count < MAX so two parallel
    // tabs can't squeeze an extra key past the pre-check in register-options.
    // transports is JSON.stringify'd on purpose: the Neon HTTP driver has no
    // native array parameters (see lib/auth/passkeys.ts).
    const inserted = (await sql`
      INSERT INTO public.user_passkeys
        (user_id, credential_id, public_key, counter, transports, device_type,
         backed_up, nickname)
      SELECT
        ${BigInt(user.userId)}, ${credential.id}, ${uint8ToBase64url(credential.publicKey)},
        ${credential.counter ?? 0}, ${JSON.stringify(credential.transports ?? [])},
        ${verified.registrationInfo.credentialDeviceType === "multiDevice" ? "multiDevice" : "singleDevice"},
        ${verified.registrationInfo.credentialBackedUp ?? false}, ${nickname}
       WHERE (SELECT COUNT(*) FROM public.user_passkeys WHERE user_id = ${BigInt(user.userId)})
         < ${MAX_PASSKEYS_PER_USER}
      RETURNING id
    `) as { id: string }[]
    if (inserted.length === 0) {
      return Response.json(
        { error: `Passkey limit reached (${MAX_PASSKEYS_PER_USER}). Remove one first.` },
        { status: 409 }
      )
    }

    return Response.json({ ok: true, id: Number(inserted[0].id), nickname })
  } catch (err) {
    return serverError("auth/passkey/register", err)
  }
}
