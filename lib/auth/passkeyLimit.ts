// Client-safe single source of truth for the per-user passkey limit.
//
// Lives in its own tiny module (NOT lib/auth/passkeys.ts) because the settings
// UI needs the number too — and importing the main module into a client
// component would drag @simplewebauthn/server + node:crypto + the database
// driver into the browser bundle. The server module re-exports this constant
// so the API routes keep importing from their existing path.
//
// Product decision (ported from freedom-vision, 2026-11-10): three keys — two
// hardware sticks (primary + backup) plus one platform passkey (Touch ID /
// iCloud Keychain, which syncs to the iPhone as a bonus login surface).
export const MAX_PASSKEYS_PER_USER = 3
