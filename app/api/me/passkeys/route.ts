import { requireUser } from "@/lib/auth/session"
import { rejectCrossSite } from "@/lib/api/same-origin"
import { enforceBodyLimit } from "@/lib/api/body-limit"
import { serverError } from "@/lib/api/errors"
import { deletePasskey, listPasskeysForUser } from "@/lib/auth/passkeys"

export const dynamic = "force-dynamic"

/**
 * Settings UI backing store for the user's login passkeys. GET lists, DELETE
 * removes one by id (owner-scoped in SQL — another user's id is a clean 404).
 * Per-user data → never cached (global /api no-store).
 */
export async function GET(): Promise<Response> {
  const user = await requireUser()
  if (user instanceof Response) return user

  try {
    const rows = await listPasskeysForUser(user.userId)
    return Response.json(
      rows.map((r) => ({
        id: r.id,
        nickname: r.nickname,
        deviceType: r.deviceType,
        createdAt: r.createdAt.toISOString(),
        lastUsedAt: r.lastUsedAt ? r.lastUsedAt.toISOString() : null,
      }))
    )
  } catch (err) {
    return serverError("me/passkeys", err)
  }
}

export async function DELETE(request: Request): Promise<Response> {
  const user = await requireUser()
  if (user instanceof Response) return user

  const crossSite = rejectCrossSite(request)
  if (crossSite) return crossSite
  const contentType = request.headers.get("content-type") ?? ""
  if (!contentType.toLowerCase().startsWith("application/json")) {
    return Response.json({ error: "Content-Type must be application/json" }, { status: 415 })
  }
  const tooLarge = enforceBodyLimit(request)
  if (tooLarge) return tooLarge

  let body: { id?: unknown }
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 })
  }
  const id = typeof body.id === "number" && Number.isInteger(body.id) ? body.id : NaN
  if (!Number.isFinite(id) || id <= 0) {
    return Response.json({ error: "Missing id" }, { status: 400 })
  }

  try {
    const removed = await deletePasskey(user.userId, id)
    if (!removed) {
      return Response.json({ error: "Passkey not found" }, { status: 404 })
    }
    return new Response(null, { status: 204 })
  } catch (err) {
    return serverError("me/passkeys", err)
  }
}
