import { requireUser } from "@/lib/auth/session"
import { rejectCrossSite } from "@/lib/api/same-origin"
import { serverError } from "@/lib/api/errors"
import {
  buildRegistrationOptions,
  countPasskeys,
  MAX_PASSKEYS_PER_USER,
} from "@/lib/auth/passkeys"

export const dynamic = "force-dynamic"

/**
 * Step 1 of passkey registration: returns PublicKeyCredentialCreationOptions
 * for the signed-in user. Session-gated (proxy cookie gate + requireUser) —
 * passkeys can only be ADDED to an existing Telegram-registered account, never
 * used to create one. The embedded challenge is single-use and per-user, so it
 * must never hit a shared cache (the global /api no-store covers that).
 */
export async function POST(request: Request): Promise<Response> {
  const user = await requireUser()
  if (user instanceof Response) return user

  // Login-CSRF guard, same job rejectCrossSite does on the login routes.
  const crossSite = rejectCrossSite(request)
  if (crossSite) return crossSite

  try {
    const count = await countPasskeys(user.userId)
    if (count >= MAX_PASSKEYS_PER_USER) {
      return Response.json(
        { error: `Passkey limit reached (${MAX_PASSKEYS_PER_USER}). Remove one first.` },
        { status: 409 }
      )
    }

    const options = await buildRegistrationOptions(request, user.userId)
    return Response.json(options)
  } catch (err) {
    return serverError("auth/passkey/register-options", err)
  }
}
