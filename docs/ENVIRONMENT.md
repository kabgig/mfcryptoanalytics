# ENVIRONMENT — SOPS-sealed vault (since 2026-11-07; full rotation 2026-11-08)

**No plaintext `.env*` exists in this repo.** All env lives in the SOPS-sealed
`secrets.env` (repo root, gitignored, opens only with either YubiKey — 2 taps).

## Vars (7)
- `DATABASE_URL` — Neon, role `sapp_frontend` (rotated 11-08)
- `MIGRATION_DATABASE_URL` — Neon, role `sneondb_owner`, owns all tables
  (rotated 11-08; `neondb_owner` no longer owns objects but remains project
  owner with a reset password)
- `TELEGRAM_BOT_TOKEN` — this app's OWN bot (separate from freedom dev/prod
  bots); revoked + rotated 11-08
- `TELEGRAM_WEBHOOK_SECRET` — hex (Telegram allows only letters/digits/-/_);
  rotated 11-08; webhook re-registered via `scripts/set-webhook.ts`
- `CRON_SECRET` — Bearer auth for `/api/cron/cleanup`; rotated 11-08
- `NEXT_PUBLIC_REOWN_PROJECT_ID`, `NEXT_PUBLIC_APP_URL` — public, never rotate

## Deployed copy
Vercel project `mfcryptoanalytics` holds its own dashboard instance variables
(+ vercel.json daily cron). Local vault and Vercel are INDEPENDENT copies —
update both on rotation, then REDEPLOY (env changes need a new deployment).

## How to run
```
npm run dev          # self-wrapped: 2 taps (28 scripts self-wrap via sopsd)
npm test             # hermetic unit tests — no env, no taps
sopsd exec-env secrets.env '<cmd>'   # anything else
rotate-set secrets.env <VAR>         # rotate a value (hidden paste, 2 taps)
```
- `build`/`start` deliberately UNwrapped (Vercel runs them without sticks).
- Local `npm run build`: `sopsd exec-env secrets.env 'npm run build'`.

## Rotation record
- 2026-11-08: everything rotated (Neon blue/green roles + Telegram trio).
  Old Neon passwords dead → the 10-31 zcode-audit /leak HIGH closed.
- Rotation drill for values born in dashboards: provider first → Vercel vars
  → `rotate-set` → redeploy → verify value-blind (curl status / getMe).
