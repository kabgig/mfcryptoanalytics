# FEATURE 20261115-2256 — passkeys — BUILT

## Goal
WebAuthn passkey login (YubiKey USB-C/NFC + platform passkeys) as an equal
citizen next to the Telegram magic link. Register in Settings while signed in;
sign in username-less from the logged-out navbar. Ported from freedom-vision
(2026-11-09 there), adapted here.

## State
**BUILT** — code merged to working tree, migration applied to Neon dev DB,
all suites green locally (see worklog 2026-11-15-2340). **Not yet deployed to
Vercel.** No commit made yet.

## How it works
- Login = username-less discoverable credential: `login-options` issues a
  challenge with NO allowCredentials → browser offers every MF Crypto Analytics
  passkey on the device; the assertion's credential id names the user.
- Challenges are single-use DB rows (`passkey_challenges`), consumed BEFORE
  verification (burned even on failure), TTL 2 min. No env secret involved.
- Registration is session-gated: passkeys can only be added to an existing
  Telegram-registered account, never create one.
- Successful login mints the SAME session row + cookie as /api/auth/exchange —
  impersonation, rolling expiry, logout-all all work unchanged.
- Limit 3 keys/user (2 hardware + 1 synced), enforced atomically in the INSERT.
- Clone detection via signature counter (`GREATEST`-style never-regress update).

## Security posture
- proxy: login steps public like exchange; STRICT rate tier; register routes
  stay behind the cookie gate. rejectCrossSite on all POST/DELETE.
- Unknown credential id → generic 401 (no user oracle). Delete is owner-scoped
  in SQL (404, not 403). Errors via serverError; logs carry [route] prefixes.
- rp.id/origin derived per-request: works on localhost; prod credentials are
  bound to the prod domain (they don't exist on localhost or *.vercel.app).

## How to test
```
npm test                       # unit (18 passkey checks included)
npm run dev                    # taps
npm run test:passkeys          # route guards, synthetic users, self-cleaning
npm run test:ui:passkeys       # full ceremony via virtual authenticator
```
Manual: settings modal → "Login passkeys" → Add passkey (tap stick) → log out →
"Sign in with passkey".

## Decisions & gotchas
- `transports` as JSON TEXT (Neon HTTP driver: no array params).
- `user_id` keying (users PK), `mfca:` userID prefix, rpName "MF Crypto Analytics".
- Migration applied via Neon console (owner) + GRANT CRUD to the app role —
  dbmate cannot CREATE tables with FKs until the ownership regression is fixed
  (REFERENCES privilege). Recorded in schema_migrations.
- Removing a key does NOT revoke sessions — "Sign out all devices" owns that.

## Open items
- Vercel deploy (env-independent feature; deploy whenever convenient).
- Pre-existing navMenu.ui failure (refresh-icon clickability at 1280px) —
  unrelated, fails on clean main too.
