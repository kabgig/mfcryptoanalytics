'use client'

import { useState } from 'react'
import { startAuthentication } from '@simplewebauthn/browser'

// Passkey login control for the logged-out navbar. Always rendered — whether
// the user configured a key is unknowable pre-auth, so if the device has no
// MF Crypto Analytics passkey, the failed tap surfaces a hint pointing at the
// Telegram flow (the anchor next to this button).
//
// variant 'button'  → bordered button matching the Telegram Login anchor (desktop)
// variant 'row'     → full-width menu row (mobile dropdown)
export function PasskeyLoginButton({ variant = 'button' }: { variant?: 'button' | 'row' }) {
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)

  async function handlePasskeyLogin() {
    if (busy) return
    setBusy(true)
    setMsg(null)
    try {
      const optRes = await fetch('/api/auth/passkey/login-options', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      })
      const optionsJSON = await optRes.json().catch(() => null)
      if (!optRes.ok || !optionsJSON) throw new Error('options failed')
      // Tap happens here: browser offers every MF Crypto Analytics passkey on
      // the device (username-less — no allowCredentials).
      const assertion = await startAuthentication({ optionsJSON })
      const res = await fetch('/api/auth/passkey/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ challenge: optionsJSON.challenge, response: assertion }),
      })
      if (res.ok) {
        // Hard navigation: the user store already decided 'unauthenticated' on
        // this page load, and a soft nav would not re-trigger its /api/me read.
        window.location.replace('/')
        return
      }
      setMsg('Passkey sign-in failed. Use the Telegram login.')
    } catch {
      // NotAllowedError covers "no passkey on this device" and user cancel —
      // both get the same setup hint.
      setMsg('No passkey found on this device. Sign in with Telegram first, then add one in Settings.')
    } finally {
      setBusy(false)
    }
  }

  const icon = (
    <svg
      className={variant === 'row' ? 'h-4 w-4 shrink-0' : 'h-4 w-4'}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4" />
    </svg>
  )

  const label = busy ? 'Waiting for your key…' : 'Sign in with passkey'

  if (variant === 'row') {
    return (
      <div className="flex flex-col gap-1">
        <button
          type="button"
          data-testid="passkey-login"
          onClick={handlePasskeyLogin}
          disabled={busy}
          className="flex w-full items-center gap-3 px-4 py-2.5 text-sm text-muted-foreground hover:bg-accent rounded-md transition-colors disabled:opacity-60"
        >
          {icon}
          {label}
        </button>
        {msg && (
          <p data-testid="passkey-message" className="px-4 text-xs text-muted-foreground leading-relaxed">
            {msg}
          </p>
        )}
      </div>
    )
  }

  return (
    <div className="flex flex-col items-end gap-1.5">
      <button
        type="button"
        data-testid="passkey-login"
        onClick={handlePasskeyLogin}
        disabled={busy}
        className="inline-flex items-center gap-1.5 rounded-md border border-input bg-background px-3 py-1.5 text-sm font-medium shadow-sm hover:bg-accent hover:text-accent-foreground transition-colors disabled:opacity-60"
      >
        {icon}
        {label}
      </button>
      {msg && (
        <p data-testid="passkey-message" className="max-w-[220px] text-right text-xs text-muted-foreground leading-relaxed">
          {msg}
        </p>
      )}
    </div>
  )
}
