import { useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'

export function Authenticator({ api, factor, cancel }: {
  api: SupabaseClient, factor?: string, cancel?: () => void
}) {
  const [setup, setSetup] = useState<{ id: string, qr: string }>()
  const [code, setCode] = useState('')
  const [focused, setFocused] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const id = factor ?? setup?.id
  async function submit(value: string) {
    setBusy(true)
    setError(false)
    try {
      if (!id) {
        const result = await api.auth.mfa.enroll({ factorType: 'totp' })
        if (result.error) throw result.error
        setSetup({ id: result.data.id, qr: result.data.totp.qr_code })
      } else {
        const result = await api.auth.mfa.challengeAndVerify({ factorId: id, code: value })
        if (result.error) throw result.error
        // Supabase publishes the updated session. Access checks run again.
      }
    } catch { setError(true) } finally { setBusy(false) }
  }
  const activeIndex = Math.min(code.length, 5)
  return <form onSubmit={event => {
    event.preventDefault()
    void submit(code)
  }}>
    <h1>{factor ? 'Verify identity' : 'Set up an authenticator'}</h1>
    {!factor && <p>Open your authenticator app and scan the private QR code. Enter the six digits from the app to confirm.</p>}
    {setup && <div className="mfa-qr"><img width="220" alt="Authenticator setup QR code" src={setup.qr}/></div>}
    {id && <label className="otp-field">
      <span>Authenticator code</span>
      <div className="otp-wrap">
        <div className="otp-slots" aria-hidden="true">
          {[0, 1, 2, 3, 4, 5].map(i => (
            <span
              key={i}
              className={
                'otp-slot' +
                (code[i] ? ' filled' : '') +
                (focused && i === activeIndex ? ' active' : '')
              }
            >
              {code[i] ?? ''}
            </span>
          ))}
        </div>
        <input
          className="otp-input"
          required
          name="code"
          value={code}
          maxLength={6}
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{6}"
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
        />
      </div>
    </label>}
    {error && <p role="alert">Verification failed. Try again.</p>}
    <button className="primary" disabled={busy}>{id ? 'Verify identity' : 'Show QR code'}</button>
    {cancel && <button type="button" disabled={busy} onClick={cancel}>Cancel setup</button>}
  </form>
}

export function Reminder({ account, start }: { account: string, start: () => void }) {
  const key = 'ams:reminder:' + account
  const [hidden, hide] = useState(() => Number(localStorage.getItem(key)) > Date.now())
  function dismiss(until: number) {
    localStorage.setItem(key, String(until))
    hide(true)
  }
  if (hidden) return null
  return <section className="panel">
    <h2>Protect your staff account</h2>
    <p>Add an authenticator app for a second sign-in check.</p>
    <div className="actions">
      <button onClick={start}>Set up now</button>
      <button onClick={() => dismiss(Date.now()+7*86400000)}>Remind me later</button>
      <button onClick={() => dismiss(Number.MAX_SAFE_INTEGER)}>Do not remind me again</button>
    </div>
  </section>
}
