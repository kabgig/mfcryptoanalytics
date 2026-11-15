/**
 * Rejects cross-site POSTs (CSRF). Browsers always attach an Origin header to a
 * cross-site POST, so a foreign Origin means another site submitted the request.
 * Same rule Next.js applies to Server Actions: compare the Origin's host with
 * x-forwarded-host (first hop) or Host. A missing Origin is let through — that
 * is a handcrafted request (curl, script), which can't ride a victim's browser.
 *
 * Ported from freedom-vision (lib/api/same-origin.ts); this repo's login is a
 * GET redirect (the browser never POSTs cross-site to it), but the passkey
 * routes accept JSON POSTs from a logged-in session and need the guard.
 *
 * Returns a 403 response to short-circuit the handler, or null when allowed.
 */
export function rejectCrossSite(request: Request): Response | null {
  const origin = request.headers.get("origin")
  if (origin === null) return null

  let originHost: string | null = null
  try {
    // Opaque origins (sandboxed iframes, data: URLs) send the literal "null",
    // which fails to parse and is rejected.
    originHost = new URL(origin).host
  } catch {
    originHost = null
  }

  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim()
  const host = forwardedHost || request.headers.get("host")
  if (originHost && host && originHost === host) return null

  return Response.json({ error: "Cross-site request blocked" }, { status: 403 })
}
