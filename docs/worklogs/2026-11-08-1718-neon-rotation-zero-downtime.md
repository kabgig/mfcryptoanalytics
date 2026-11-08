# 2026-11-08 17:18 — Neon credential rotation (zero-downtime) + scripts rewire

## Goal
Kill the leaked Neon passwords (14× in old transcripts — the standing /leak
HIGH) without breaking the running Vercel deployment.

## What was done
- **Blue/green credentials**: created NEW roles `sapp_frontend` (app) and
  `sneondb_owner` (migrations) in Neon; old roles (`app_frontend`,
  `neondb_owner`) left alive as the safety net.
- **Permissions via direct grants** (Neon blocks `GRANT neondb_owner TO …`
  even from an owner session — "Only roles with ADMIN option… may grant"):
  `sapp_frontend` got CRUD on all tables/sequences + default privileges;
  `sneondb_owner` got CREATE + `REASSIGN OWNED BY neondb_owner` (took over
  all table ownership) + default-privilege lines so future tables stay open
  to the app role.
- Vault updated via `rotate-set secrets.env DATABASE_URL
  MIGRATION_DATABASE_URL` (hidden prompts — values never displayed).
- Vercel dashboard instance variables updated with both new strings +
  redeployed (user).
- **Verified value-blind**: local `npm run dev` → 200, zero DB errors
  (sapp_frontend works); `dbmate --env MIGRATION_DATABASE_URL status` →
  23/0 (sneondb_owner works post-ownership-transfer); deployed site
  confirmed working by user.
- **Scripts rewire** (same treatment as freedom-vision/market-data-ingestor
  at their SOPS rollout — mfanalytics had been missed): 28/32 npm scripts
  referenced the deleted `.env.local` (`node --env-file=.env.local …`,
  `dbmate --env-file .env.local …`) → all now self-wrapped:
  `sopsd exec-env secrets.env '…'`. Plain `test` (hermetic unit tests)
  left tap-free. `build`/`start` untouched (Vercel runs them without
  sticks). Verified: `npm run db:status` → 23/0.
- `.gitignore`: added `secrets.env` — the existing `.env*` pattern does NOT
  match it (no leading dot). Verified via `git check-ignore`.

## Remaining (user)
- ~~Neon → reset passwords on `neondb_owner` + `app_frontend`~~ **DONE
  2026-11-08 ~17:20 — the leaked credentials are dead; /leak HIGH closed**
  (old password values still appear in old transcripts but resolve to
  nothing).
- Commit .gitignore + package.json changes (user owns commits).

## Gotchas
- Neon: cannot grant the owner role to others (ADMIN-only) → direct grants
  + REASSIGN OWNED is the working pattern.
- `dbmate` here is a GLOBAL binary (/opt/homebrew/bin), not in
  node_modules — `./node_modules/.bin/dbmate` doesn't exist.
- `--env-file=.env.local` (Node) and `--env-file .env.local` (dbmate) —
  two different flag syntaxes; the rewire handled both.

## Telegram vars rotation (same evening, ~18:00)
User opted to also rotate `TELEGRAM_BOT_TOKEN` + `TELEGRAM_WEBHOOK_SECRET` +
`CRON_SECRET` (not leak-flagged, but cheap insurance against pre-audit
transcript exposure). mfanalytics bot is SEPARATE from freedom dev/prod bots
→ rotation isolated to this repo. Flow: BotFather /revoke → Vercel paste →
`rotate-set` per var (one var per round, clipboard as the value channel —
secrets generated via `openssl rand -hex 32 | pbcopy`, never displayed);
webhook re-registered via `scripts/set-webhook.ts` under sopsd exec-env
(bot goes DEAF between secret change and re-registration — do it
immediately). Hex on purpose: Telegram secret_token allows only
letters/digits/`-`/`_`.

**Gotcha:** first cron verify returned 401 — Vercel's copy ≠ vault's copy
(stale clipboard between the two pastes). Fix = regenerate ONE fresh value,
paste both sides, redeploy AFTER saving → 200. Lesson: one var per round,
paste both sides before touching the clipboard again.

Verified value-blind: bot getMe 200; cron endpoint 200 (Bearer CRON_SECRET
from vault against deployed route); webhook ok:true + user's live message
round-trip. Vercel env changes need a NEW deployment to take effect.

## Outcome
SHIPPED — Neon creds rotated + verified (local, deployed, dbmate), old
passwords reset (leaked creds dead; /leak HIGH closed), scripts + gitignore
fixed, Telegram trio rotated + verified.
