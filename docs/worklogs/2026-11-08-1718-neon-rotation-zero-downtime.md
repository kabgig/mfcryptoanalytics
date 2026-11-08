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

## Outcome
SHIPPED (rotation verified both strings, scripts + gitignore fixed).
Leak formally closes when the two old passwords are reset in Neon.
