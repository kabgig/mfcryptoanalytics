'use client'

import { useEffect, useState } from 'react'
import { KeyRound, Plus, Trash2 } from 'lucide-react'
import { startRegistration } from '@simplewebauthn/browser'
import { MAX_PASSKEYS_PER_USER as MAX } from '@/lib/auth/passkeyLimit'

// Settings-modal card for managing login passkeys (YubiKeys and platform
// authenticators) — an alternative to the Telegram magic-link login.
// Telegram registration stays mandatory; passkeys are added afterwards here.
// Limit: 2 hardware sticks + 1 platform passkey (see passkeyLimit.ts).
// Removing a key never touches existing sessions —
// "Sign out all devices" below owns session revocation.
//
// Ported from freedom-vision's PasskeySection, restyled to this repo's
// Tailwind tokens to match the rest of the settings modal.

interface PasskeyRow {
  id: number
  nickname: string
  deviceType: string
  createdAt: string
  lastUsedAt: string | null
}

function fmtDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString(undefined, {
      year: 'numeric', month: 'short', day: 'numeric',
    })
  } catch {
    return iso
  }
}

export function PasskeySection() {
  const [rows, setRows] = useState<PasskeyRow[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [nickname, setNickname] = useState('')
  const [adding, setAdding] = useState(false)
  const [removingId, setRemovingId] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const atLimit = (rows?.length ?? 0) >= MAX

  useEffect(() => {
    let cancelled = false
    fetch('/api/me/passkeys')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((data: PasskeyRow[]) => { if (!cancelled) setRows(data) })
      .catch((err: Error) => { if (!cancelled) setLoadError(err.message) })
    return () => { cancelled = true }
  }, [])

  async function handleAdd() {
    setError(null)
    setNotice(null)
    setAdding(true)
    try {
      const optRes = await fetch('/api/auth/passkey/register-options', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      })
      const optionsJSON = await optRes.json().catch(() => null)
      if (!optRes.ok || !optionsJSON) {
        throw new Error(optionsJSON?.error ?? `HTTP ${optRes.status}`)
      }
      // Tap happens here: browser prompts for the key / biometrics.
      const attestation = await startRegistration({
        optionsJSON: optionsJSON as Parameters<typeof startRegistration>[0]['optionsJSON'],
      })
      const res = await fetch('/api/auth/passkey/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          challenge: optionsJSON.challenge,
          nickname: nickname.trim(),
          response: attestation,
        }),
      })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string }
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`)
      setNickname('')
      setNotice('Passkey added — you can now sign in with it from the login screen.')
      const refreshed = await fetch('/api/me/passkeys')
      if (refreshed.ok) setRows(await refreshed.json())
    } catch (err) {
      // NotAllowedError = user cancelled the browser prompt — say so plainly.
      setError(
        (err as Error).name === 'NotAllowedError'
          ? 'Passkey creation was cancelled.'
          : (err as Error).message,
      )
    } finally {
      setAdding(false)
    }
  }

  async function handleRemove(id: number) {
    setError(null)
    setNotice(null)
    setRemovingId(id)
    try {
      const res = await fetch('/api/me/passkeys', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      })
      if (!res.ok && res.status !== 204) {
        const data = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(data.error ?? `HTTP ${res.status}`)
      }
      setRows((prev) => (prev ? prev.filter((r) => r.id !== id) : prev))
      setNotice('Passkey removed. Active sessions stay signed in.')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setRemovingId(null)
    }
  }

  return (
    <div className="border-t border-border pt-4" data-testid="passkey-section">
      <p className="text-sm font-medium mb-1 flex items-center gap-1.5">
        <KeyRound className="h-3.5 w-3.5" />
        Login passkeys
      </p>
      <p className="text-xs text-muted-foreground mb-3">
        Sign in with a hardware key (YubiKey) or device passkey instead of the Telegram
        link. One key works on every device — USB-C on Mac, NFC tap on iPhone. Add a
        second key as backup. Telegram sign-in always stays available.
      </p>

      {/* Registered keys */}
      {rows === null && !loadError && (
        <p data-testid="passkey-loading" className="text-xs text-muted-foreground">Loading…</p>
      )}
      {rows?.length === 0 && (
        <p data-testid="passkey-empty" className="text-xs text-muted-foreground">
          No passkeys yet — add one below.
        </p>
      )}
      {rows?.map((r) => (
        <div
          key={r.id}
          data-testid="passkey-row"
          className="mb-2 flex items-center gap-2.5 flex-wrap rounded-md border border-border bg-background px-3 py-2"
        >
          <span className="text-sm">{r.nickname}</span>
          {/* deviceType badge — cosmetic only: multiDevice = synced platform
              passkey (iCloud Keychain; Touch ID here, Face ID on iPhone),
              singleDevice = hardware key (YubiKey USB-C/NFC). */}
          <span
            data-testid="passkey-device-badge"
            className={`rounded-full px-2 py-0.5 text-xs ${
              r.deviceType === 'multiDevice'
                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                : 'bg-sky-500/10 text-sky-600 dark:text-sky-400'
            }`}
          >
            {r.deviceType === 'multiDevice' ? 'synced' : 'hardware'}
          </span>
          <span className="text-xs text-muted-foreground">
            added {fmtDate(r.createdAt)}
            {r.lastUsedAt ? ` · last used ${fmtDate(r.lastUsedAt)}` : ' · never used'}
          </span>
          <button
            type="button"
            data-testid="passkey-remove"
            onClick={() => handleRemove(r.id)}
            disabled={removingId !== null}
            className="ml-auto inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1 text-xs text-destructive transition-colors hover:bg-destructive/10 disabled:opacity-60"
          >
            <Trash2 className="h-3 w-3" />
            {removingId === r.id ? 'Removing…' : 'Remove'}
          </button>
        </div>
      ))}

      {/* Add form — hidden at the limit */}
      {!atLimit && (
        <div className="flex gap-2 items-center flex-wrap">
          <input
            data-testid="passkey-nickname"
            type="text"
            value={nickname}
            maxLength={40}
            onChange={(e) => { setNickname(e.target.value); setNotice(null); setError(null) }}
            placeholder={`Name it (e.g. Key ${(rows?.length ?? 0) + 1}) — optional`}
            autoComplete="off"
            className="flex-1 min-w-0 basis-64 rounded-md border border-input bg-background px-2.5 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-ring placeholder:text-muted-foreground/50"
          />
          <button
            type="button"
            data-testid="passkey-add"
            onClick={handleAdd}
            disabled={adding}
            className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-60"
          >
            <Plus className="h-3.5 w-3.5" />
            {adding ? 'Waiting for your key…' : 'Add passkey'}
          </button>
        </div>
      )}
      {atLimit && (
        <p data-testid="passkey-limit" className="m-0 text-xs text-muted-foreground">
          {MAX} of {MAX} keys added — remove one to replace it.
        </p>
      )}

      {loadError && (
        <p className="mt-3 mb-0 text-xs text-destructive">
          Couldn&apos;t load passkeys: {loadError}
        </p>
      )}
      {error && (
        <p className="mt-3 mb-0 text-xs text-destructive">{error}</p>
      )}
      {notice && !error && (
        <p className="mt-3 mb-0 text-xs text-emerald-600 dark:text-emerald-400">{notice}</p>
      )}
    </div>
  )
}
