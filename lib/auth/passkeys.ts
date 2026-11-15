import crypto from "crypto"
import { getSql } from "@/lib/db"
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
} from "@simplewebauthn/server"
import type {
  AuthenticatorTransportFuture,
  Base64URLString,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/server"

// ─── Constants ────────────────────────────────────────────────────────────────

// Re-exported from the client-safe module so the routes keep importing it
// from here; the settings UI imports it from passkeyLimit.ts directly.
export { MAX_PASSKEYS_PER_USER } from "@/lib/auth/passkeyLimit"

// Challenges live 2 minutes — plenty for a tap, useless for replay later.
const CHALLENGE_TTL_MS = 2 * 60 * 1000

// Browser-side ceremony timeout (must fit inside the challenge TTL window).
const CEREMONY_TIMEOUT_MS = 90 * 1000

// Nickname shown in the settings list; keep it short enough for one row.
const MAX_NICKNAME_LEN = 40

// ─── RP context (origin / rp.id) ──────────────────────────────────────────────

// WebAuthn ceremonies are bound to an origin + registrable domain (rp.id).
// Derived from the incoming request: on Vercel x-forwarded-proto/-host carry
// the true client-facing values (client-supplied x-forwarded-* are stripped by
// the platform); locally (next dev) the plain Host header is authoritative and
// there is no forwarded proto, so HTTP is assumed only for loopback hosts.
// localhost is a WebAuthn-valid rp.id, which is what makes local testing work
// while prod credentials stay bound to the prod domain (they simply do not
// exist on localhost or on *.vercel.app preview URLs).
export function webAuthnContextFromRequest(request: Request): {
  origin: string
  rpID: string
} {
  const h = request.headers
  const host = (
    h.get("x-forwarded-host") ??
    h.get("host") ??
    "localhost"
  ).split(",")[0].trim()
  const isLoopback = host.startsWith("localhost") || host.startsWith("127.")
  const proto = (
    h.get("x-forwarded-proto") ??
    (isLoopback ? "http" : "https")
  ).split(",")[0].trim()
  // rp.id is a domain name — strip the port (localhost:3000 → localhost).
  const rpID = host.split(":")[0]
  return { origin: `${proto}://${host}`, rpID }
}

// ─── Encoding helpers ─────────────────────────────────────────────────────────

export function uint8ToBase64url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url")
}

export function base64urlToUint8(value: string): Uint8Array<ArrayBuffer> {
  const buf = Buffer.from(value, "base64url")
  const out = new Uint8Array(buf.byteLength)
  out.set(buf)
  return out
}

// ─── Transports (JSON text ↔ array) ───────────────────────────────────────────

// The Neon HTTP driver has no native array parameters (a JS array param is
// serialised as a JSON *string*, not a Postgres array), so the column is TEXT
// holding a JSON array. These two keep every read/write consistent.
function parseTransports(raw: string | null | undefined): AuthenticatorTransportFuture[] | undefined {
  if (!raw) return undefined
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as AuthenticatorTransportFuture[]) : undefined
  } catch {
    return undefined
  }
}

// ─── Challenges (single-use, DB-backed) ───────────────────────────────────────

// Generates a fresh base64url challenge and persists it as single-use state.
// No env secret involved — see the migration comment.
export async function issueChallenge(
  kind: "register" | "login",
  userId: string | null
): Promise<string> {
  const sql = getSql()
  const challenge = crypto.randomBytes(32).toString("base64url")
  await sql`
    INSERT INTO public.passkey_challenges (challenge, kind, user_id, expires_at)
    VALUES (${challenge}, ${kind}, ${userId === null ? null : BigInt(userId)}, ${new Date(Date.now() + CHALLENGE_TTL_MS)})
  `
  // Opportunistic purge of long-dead rows — the table would otherwise grow
  // forever one row per login. Cheap DELETE on an indexed column.
  await sql`
    DELETE FROM public.passkey_challenges
     WHERE expires_at < NOW() - INTERVAL '1 day'
  `
  return challenge
}

// Atomically consumes a challenge: returns its kind + bound user only when it
// exists, is unused, and is unexpired — one UPDATE round-trip, so two
// simultaneous redemptions cannot both succeed (same trick as login tokens).
export async function consumeChallenge(challenge: string): Promise<{
  kind: "register" | "login"
  userId: string | null
} | null> {
  const sql = getSql()
  const rows = (await sql`
    UPDATE public.passkey_challenges
       SET used_at = NOW()
     WHERE challenge = ${challenge}
       AND used_at IS NULL
       AND expires_at > NOW()
    RETURNING kind, user_id
  `) as { kind: string; user_id: string | null }[]
  const row = rows[0]
  if (!row) return null
  return {
    kind: row.kind === "register" ? "register" : "login",
    userId: row.user_id === null ? null : String(row.user_id),
  }
}

// ─── Passkey queries ──────────────────────────────────────────────────────────

export interface PasskeyListRow {
  id: number
  nickname: string
  deviceType: string
  createdAt: Date
  lastUsedAt: Date | null
}

export async function listPasskeysForUser(userId: string): Promise<PasskeyListRow[]> {
  const sql = getSql()
  const rows = (await sql`
    SELECT id, nickname, device_type, created_at, last_used_at
      FROM public.user_passkeys
     WHERE user_id = ${BigInt(userId)}
     ORDER BY created_at ASC, id ASC
  `) as { id: string; nickname: string; device_type: string; created_at: Date; last_used_at: Date | null }[]
  return rows.map((r) => ({
    id: Number(r.id),
    nickname: r.nickname,
    deviceType: r.device_type,
    createdAt: r.created_at,
    lastUsedAt: r.last_used_at,
  }))
}

export async function countPasskeys(userId: string): Promise<number> {
  const sql = getSql()
  const rows = (await sql`
    SELECT COUNT(*)::int AS n FROM public.user_passkeys WHERE user_id = ${BigInt(userId)}
  `) as { n: number }[]
  return Number(rows[0]?.n ?? 0)
}

// Credential ids (+transports) of the user's existing keys — feeds
// excludeCredentials so a browser won't offer re-registering the same one.
export async function listCredentialIds(
  userId: string
): Promise<{ id: Base64URLString; transports?: AuthenticatorTransportFuture[] }[]> {
  const sql = getSql()
  const rows = (await sql`
    SELECT credential_id, transports FROM public.user_passkeys
     WHERE user_id = ${BigInt(userId)}
  `) as { credential_id: string; transports: string | null }[]
  return rows.map((r) => ({
    id: r.credential_id,
    transports: parseTransports(r.transports),
  }))
}

// The full verification input for one credential — looked up by the
// browser-supplied credential id during username-less login.
export async function getPasskeyForLogin(credentialId: string): Promise<{
  id: number
  userId: string
  publicKeyB64: string
  counter: number
  transports: string | null
} | null> {
  const sql = getSql()
  const rows = (await sql`
    SELECT id, user_id, public_key, counter, transports
      FROM public.user_passkeys
     WHERE credential_id = ${credentialId}
  `) as {
    id: string
    user_id: string
    public_key: string
    counter: string
    transports: string | null
  }[]
  const r = rows[0]
  if (!r) return null
  return {
    id: Number(r.id),
    userId: String(r.user_id),
    publicKeyB64: r.public_key,
    counter: Number(r.counter),
    transports: r.transports,
  }
}

// Post-login bookkeeping: slide the clone-detection counter forward and mark
// last use. Counter is authoritative from the verification result; never
// regress it if the authenticator reported 0 (some keys reset on re-register).
export async function touchPasskeyUsage(id: number, newCounter: number): Promise<void> {
  const sql = getSql()
  await sql`
    UPDATE public.user_passkeys
       SET counter = GREATEST(counter, ${newCounter}),
           last_used_at = NOW()
     WHERE id = ${id}
  `
}

// Owner-scoped delete (user_id in the WHERE makes another user's id a
// clean 404). Returns whether a row was actually removed.
export async function deletePasskey(userId: string, id: number): Promise<boolean> {
  const sql = getSql()
  const rows = (await sql`
    DELETE FROM public.user_passkeys
     WHERE id = ${id} AND user_id = ${BigInt(userId)}
    RETURNING id
  `) as { id: string }[]
  return rows.length > 0
}

export function sanitizeNickname(raw: unknown, fallbackIndex: number): string {
  const trimmed = typeof raw === "string" ? raw.trim().slice(0, MAX_NICKNAME_LEN) : ""
  return trimmed || `Key ${fallbackIndex}`
}

// ─── Options builders ─────────────────────────────────────────────────────────

// Registration options for a signed-in user. residentKey 'required' is what
// makes username-less login possible later (the credential stores the user
// handle on the stick). userVerification 'preferred' lets tap-only YubiKeys
// without a PIN register; server-side verification is presence-only.
export async function buildRegistrationOptions(
  request: Request,
  userId: string
): Promise<PublicKeyCredentialCreationOptionsJSON> {
  const sql = getSql()
  const { rpID } = webAuthnContextFromRequest(request)
  const challenge = await issueChallenge("register", userId)
  // Display name for the authenticator's resident-credential picker.
  const rows = (await sql`
    SELECT telegram_name FROM public.users WHERE id = ${BigInt(userId)}
  `) as { telegram_name: string }[]
  const userName = rows[0]?.telegram_name || String(userId)
  const excludeCredentials = await listCredentialIds(userId)
  return generateRegistrationOptions({
    rpName: "MF Crypto Analytics",
    rpID,
    userID: Buffer.from(`mfca:${userId}`),
    userName,
    userDisplayName: userName,
    // Bytes, not the string: the lib re-encodes string challenges as
    // UTF-8→base64url (43 chars → 58), which would no longer equal the value
    // stored in passkey_challenges and break ceremony verification.
    challenge: base64urlToUint8(challenge),
    timeout: CEREMONY_TIMEOUT_MS,
    excludeCredentials,
    authenticatorSelection: {
      residentKey: "required",
      userVerification: "preferred",
    },
  })
}

// Login options — deliberately no allowCredentials: with discoverable
// credentials the browser offers every MF Crypto Analytics passkey present on
// the device, which is what makes the login button username-less.
export async function buildAuthenticationOptions(
  request: Request
): Promise<PublicKeyCredentialRequestOptionsJSON> {
  const { rpID } = webAuthnContextFromRequest(request)
  const challenge = await issueChallenge("login", null)
  return generateAuthenticationOptions({
    rpID,
    // Bytes — see the comment in buildRegistrationOptions.
    challenge: base64urlToUint8(challenge),
    timeout: CEREMONY_TIMEOUT_MS,
    userVerification: "preferred",
  })
}
