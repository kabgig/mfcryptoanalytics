import { rejectCrossSite } from "@/lib/api/same-origin"
import { enforceBodyLimit } from "@/lib/api/body-limit"
import { serverError } from "@/lib/api/errors"
import { buildAuthenticationOptions } from "@/lib/auth/passkeys"

export const dynamic = "force-dynamic"

/**
 * Step 1 of passkey login: returns PublicKeyCredentialRequestOptions.
 * PUBLIC (listed in proxy.ts PUBLIC_API, rate-limited via the /api/auth/*
 * STRICT tier) — the caller has no session cookie by definition. The challenge
 * is single-use, so the response must never be cached (global /api no-store).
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

  try {
    const options = await buildAuthenticationOptions(request)
    return Response.json(options)
  } catch (err) {
    return serverError("auth/passkey/login-options", err)
  }
}
