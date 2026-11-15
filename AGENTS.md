# AGENTS.md — mfcryptoanalytics

Project conventions for Claude Code live in `CLAUDE.md` (same directory) — read it too.

# Secrets handling (user-mandated 2026-11-11 — applies to EVERY agent reading this file)

- NEVER print, echo, preview, or "check" a secret value (API keys, tokens, passwords, connection strings) — chat, tool output, and thinking are uploads to the provider; refer to env vars by NAME only.
- Work value-blind: secret values travel only through (a) the user's clipboard (pipes ending in `pbcopy`), (b) hidden prompts (`read -rs`, `rotate-set`), (c) direct process-to-process pipes — never read a value into context.
- If a step would put a secret into a command line or output the agent authors (e.g. `ALTER ROLE ... PASSWORD '<value>'`, `$(pbpaste)` in your own command), STOP — give the user the exact command to run in their own terminal, then verify value-blind (exit codes, HTTP statuses, OK/FAIL lines).
- Env lives in the SOPS-sealed vault in the repo root (`secrets.env`) — ciphertext to agents: never print or read its values; run things via `sopsd exec-env secrets.env '<cmd>'` and observe only exit codes / non-secret output. Never send secrets to any external service.

## Process-environment reads — banned (user-mandated 2026-11-15)

- NEVER read another process environment: no `ps e`, `ps eww`, `ps -E` or similar env-dumping flags, no `/proc/*/environ`. Process debugging uses plain `ps`/`pgrep`/`lsof` WITHOUT env flags; env-dependent behavior is verified via logs, exit codes, or value-blind probes.
