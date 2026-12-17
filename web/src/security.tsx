import { useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'

export function Authenticator({ api, factor, cancel }: {
  api: SupabaseClient, factor?: string, cancel?: () => void
}) {
  const [setup, setSetup] = useState<{ id: string, qr: string }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const id = factor ?? setup?.id
  async function submit(code: string) {
    setBusy(true)
    setError(false)
    try {
      if (!id) {
        const result = await api.auth.mfa.enroll({ factorType: 'totp' })
        if (result.error) throw result.error
        setSetup({ id: result.data.id, qr: result.data.totp.qr_code })
      } else {
        const result = await api.auth.mfa.challengeAndVerify({ factorId: id, code })
        if (result.error) throw result.error
        // Supabase publishes the updated session. Access checks run again.
      }
    } catch { setError(true) } finally { setBusy(false) }
  }
  return <form onSubmit={event => {
    event.preventDefault()
    void submit(String(new FormData(event.currentTarget).get('code')))
  }}>
    <h1>{factor ? 'Verify identity' : 'Set up an authenticator'}</h1>
    {!factor && <p>Open your authenticator app and scan the private QR code. Enter the six digits from the app to confirm.</p>}
    {setup && <div className="mfa-qr"><img width="220" alt="Authenticator setup QR code" src={setup.qr}/></div>}
    {id && <label>Authenticator code<input required name="code" inputMode="numeric" pattern="[0-9]{6}"/></label>}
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
