/// <reference types="vite/client" />
import { useEffect, useState, type ReactNode } from 'react'
import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js'
import { parseWorkspace, type WorkspaceContext } from './workspace'

function configure() {
  const { VITE_SUPABASE_URL: url, VITE_SUPABASE_PUBLISHABLE_KEY: key } = import.meta.env
  if (!url || !key?.startsWith('sb_publishable_')) return
  try {
    const endpoint = new URL(url)
    if (endpoint.origin !== url || (endpoint.protocol !== 'https:' && !['localhost','127.0.0.1'].includes(endpoint.hostname))) return
    return createClient(url, key, { auth: { storageKey: 'ams:' + endpoint.origin, storage: sessionStorage, flowType: 'pkce' } })
  } catch { return }
}
const client = configure()

function SignIn({ api }: { api: SupabaseClient }) {
  const [method, setMethod] = useState<'password' | 'email' | 'verify'>('password')
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  async function submit(value: string, google = false) {
    setBusy(true)
    setError(false)
    try {
      const result = google ? await api.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin } })
        : method === 'password' ? await api.auth.signInWithPassword({ email, password: value })
        : method === 'email' ? await api.auth.signInWithOtp({ email, options: { shouldCreateUser: false } })
        : await api.auth.verifyOtp({ email, token: value.trim(), type: 'email' })
      if (result.error) throw result.error
      if (!google && method === 'email') setMethod('verify')
    } catch { setError(true) } finally { setBusy(false) }
  }
  return <form onSubmit={event => {
    event.preventDefault()
    void submit(String(new FormData(event.currentTarget).get('secret') ?? ''))
  }}>
    <h1>Staff sign-in</h1>
    <p>Use the email address on your invitation.</p>
    <fieldset disabled={busy}>
      <label>Staff email<input type="email" autoComplete="username" required value={email}
        readOnly={method === 'verify'} onChange={e => setEmail(e.target.value)}/></label>
      {method === 'password' && <label>Password<input required name="secret" type="password" autoComplete="current-password"/></label>}
      {method === 'verify' && <label>Email code<input required name="secret" inputMode="numeric" autoComplete="one-time-code"/></label>}
      {error && <p role="alert">Sign-in failed. Check your details and try again.</p>}
      <button className="primary">{method === 'password' ? 'Sign in' : method === 'email' ? 'Send email code' : 'Verify email code'}</button>
      <button type="button" onClick={() => { setError(false); setMethod(method === 'password' ? 'email' : 'password') }}>
        {method === 'password' ? 'Use an email code' : 'Use a password'}
      </button>
      <button type="button" onClick={() => submit('', true)}>Continue with Google</button>
    </fieldset>
  </form>
}

type Screen = { context: WorkspaceContext } | { factor: string } | 'loading' | 'retry' | 'locked' | 'leaving'
type Render = (account: string, context: WorkspaceContext, controls: ReactNode, refresh: () => void) => ReactNode

function Verified({ api, session, children }: { api: SupabaseClient, session: Session, children: Render }) {
  const [screen, setScreen] = useState<Screen>('loading')
  const [revision, setRevision] = useState(0)
  const [badCode, setBadCode] = useState(false)
  const [checking, setChecking] = useState(false)
  const leaving = screen === 'leaving' || screen === 'locked'
  function refresh() { setScreen('loading'); setRevision(n => n + 1) }
  useEffect(() => {
    if (leaving) return
    let current = true
    async function load() {
      const { data, error } = await api.auth.getUser()
      if (error || data.user.id !== session.user.id) throw Error()
      const assurance = await api.auth.mfa.getAuthenticatorAssuranceLevel()
      if (assurance.error) throw assurance.error
      if (assurance.data.currentLevel !== 'aal2' && assurance.data.nextLevel === 'aal2') {
        const factor = data.user.factors?.find(f => f.factor_type === 'totp' && f.status === 'verified')
        if (!factor) throw Error()
        if (current) setScreen({ factor: factor.id })
        return
      }
      const response = await api.rpc('get_workspace_context')
      if (response.error) throw response.error
      const context = parseWorkspace(response.data)
      if (current) setScreen({ context })
    }
    void load().catch(() => { if (current) setScreen('retry') })
    window.addEventListener('focus', refresh)
    return () => { current = false; window.removeEventListener('focus', refresh) }
  }, [revision, leaving, session, api])
  async function signOut() {
    setScreen('leaving')
    try {
      const { error } = await api.auth.signOut({ scope: 'global' })
      if (error) setScreen('locked')
    } catch { setScreen('locked') }
  }
  const controls = <button disabled={screen === 'leaving'} onClick={signOut}>Sign out everywhere</button>
  if (typeof screen === 'object' && 'context' in screen) return children(session.user.id, screen.context, controls, refresh)
  return <main className="access">
    {screen === 'loading' && <p role="status">Checking workspace access…</p>}
    {screen === 'retry' && <><p role="alert">We couldn’t verify access.</p><button onClick={refresh}>Retry</button></>}
    {screen === 'locked' && <p role="alert">Sign-out failed. Retry before leaving this device.</p>}
    {typeof screen === 'object' && 'factor' in screen && <form onSubmit={async event => {
      event.preventDefault()
      const code = String(new FormData(event.currentTarget).get('code'))
      setChecking(true)
      try {
        const result = await api.auth.mfa.challengeAndVerify({ factorId: screen.factor, code })
        if (result.error) throw result.error
        refresh()
      } catch { setBadCode(true) } finally { setChecking(false) }
    }}>
      <label>Authenticator code<input required name="code" inputMode="numeric" pattern="[0-9]{6}"/></label>
      {badCode && <p role="alert">Check your authenticator code and retry.</p>}
      <button className="primary" disabled={checking}>Verify identity</button>
    </form>}
    {controls}
  </main>
}

export function Access({ children }: { children: Render }) {
  const [session, setSession] = useState<Session | null>()
  useEffect(() => {
    if (!client) return
    const { data } = client.auth.onAuthStateChange((_, value) => setSession(value))
    return () => data.subscription.unsubscribe()
  }, [])
  useEffect(() => {
    if (!session) return
    const timer = setTimeout(() => setSession(null), Math.max(0, (session.expires_at ?? 0) * 1000 - Date.now()))
    return () => clearTimeout(timer)
  }, [session])
  if (client && session) return <Verified key={session.access_token} session={session} api={client}>{children}</Verified>
  return <main className="access">
    <div className="brand"><img src="/corefit-192.png" alt="" width="36"/>Core Fit AMS</div>
    {!client ? <p role="alert">Staff sign-in is not configured. Contact your administrator.</p>
      : session === undefined ? <p role="status">Checking session…</p> : <SignIn api={client}/>}
  </main>
}
