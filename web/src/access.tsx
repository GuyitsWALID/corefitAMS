/// <reference types="vite/client" />
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js'
import { ArrowLeft, Eye, EyeOff, LogOut, ShieldCheck, X } from 'lucide-react'
import { ThemeSwitcher } from '@/components/ui/theme-switcher-1'
import { coversNotice, type Notice } from './notices'
import { Authenticator } from './security'
import { parsePlatform, type PlatformRole, parseWorkspace, type WorkspaceContext } from './workspace'

const Apply = lazy(async()=>({default:(await import('./organizations')).Apply}))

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

const ADMIN_ACCESS_KEY = (import.meta.env.VITE_ADMIN_ACCESS_KEY || 'COREFIT-SYSADMIN').trim()

function SignIn({ api, mode = 'staff', onExitAdmin }: { api: SupabaseClient, mode?: 'staff' | 'admin', onExitAdmin?: () => void }) {
  const admin = mode === 'admin'
  const [method, setMethod] = useState<'password' | 'email' | 'verify'>('password')
  const [email, setEmail] = useState('')
  const [showPassword, setShowPassword] = useState(false)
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
    {admin ? <>
      <div className="admin-login-badge"><ShieldCheck aria-hidden="true"/><span>Platform Administration</span></div>
      <h1>System Admin Login</h1>
      <p>Restricted to authorized Core Fit System Administrators. Authenticator 2FA required.</p>
    </> : <>
      <h1>Staff sign-in</h1>
      <p>Use the email address on your invitation.</p>
    </>}
    <fieldset disabled={busy}>
      <label>{admin ? 'Administrator email' : 'Staff email'}<input type="email" autoComplete="username" required value={email}
        readOnly={method === 'verify'} onChange={e => setEmail(e.target.value)}/></label>
      {method === 'password' && <label>Password
        <div className="password-field">
          <input required name="secret" type={showPassword ? 'text' : 'password'} autoComplete="current-password"/>
          <button
            type="button"
            className="password-toggle"
            aria-label={showPassword ? 'Hide password' : 'Show password'}
            aria-pressed={showPassword}
            onClick={() => setShowPassword(v => !v)}
          >
            {showPassword ? <EyeOff aria-hidden="true"/> : <Eye aria-hidden="true"/>}
          </button>
        </div>
      </label>}
      {method === 'verify' && <label>Email code<input required name="secret" inputMode="numeric" autoComplete="one-time-code"/></label>}
      {error && <p role="alert">Sign-in failed. Check your details and try again.</p>}
      <button className="primary">{method === 'password' ? (admin ? 'Sign in as System Admin' : 'Sign in') : method === 'email' ? 'Send email code' : 'Verify email code'}</button>
      <button type="button" onClick={() => { setError(false); setMethod(method === 'password' ? 'email' : 'password') }}>
        {method === 'password' ? 'Use an email code' : 'Use a password'}
      </button>
      {!admin && <button type="button" onClick={() => submit('', true)}>Continue with Google</button>}
      {admin && onExitAdmin && <button type="button" className="admin-back" onClick={onExitAdmin}><ArrowLeft aria-hidden="true"/><span>Back to staff sign-in</span></button>}
    </fieldset>
  </form>
}

function AdminKeyModal({ open, onClose, onUnlock }: { open: boolean, onClose: () => void, onUnlock: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const [keyInput, setKeyInput] = useState('')
  const [showKey, setShowKey] = useState(false)
  const [invalid, setInvalid] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (open) {
      setKeyInput('')
      setShowKey(false)
      setInvalid(false)
      if (!el.open) el.showModal()
      requestAnimationFrame(() => inputRef.current?.focus())
    } else if (el.open) {
      el.close()
    }
  }, [open])
  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (keyInput.trim() === ADMIN_ACCESS_KEY) {
      setInvalid(false)
      setKeyInput('')
      onUnlock()
    } else {
      setInvalid(true)
      setKeyInput('')
      inputRef.current?.focus()
    }
  }
  return <dialog
    ref={ref}
    className="admin-gate-modal"
    aria-labelledby="admin-gate-title"
    onCancel={e => { e.preventDefault(); onClose() }}
    onClick={e => { if (e.target === ref.current) onClose() }}
  >
    <div className="admin-gate-head">
      <div className="admin-login-badge"><ShieldCheck aria-hidden="true"/><span>Restricted Portal</span></div>
      <button type="button" className="admin-gate-close" aria-label="Close" onClick={onClose}><X aria-hidden="true"/></button>
    </div>
    <h2 id="admin-gate-title">System Admin Access</h2>
    <p>Enter the platform access key to open the System Admin login.</p>
    <form onSubmit={handleSubmit}>
      <label>Access key
        <div className="password-field">
          <input
            ref={inputRef}
            required
            type={showKey ? 'text' : 'password'}
            autoComplete="off"
            value={keyInput}
            onChange={e => { setKeyInput(e.target.value); if (invalid) setInvalid(false) }}
            placeholder="Enter access key"
          />
          <button
            type="button"
            className="password-toggle"
            aria-label={showKey ? 'Hide access key' : 'Show access key'}
            aria-pressed={showKey}
            onClick={() => setShowKey(v => !v)}
          >
            {showKey ? <EyeOff aria-hidden="true"/> : <Eye aria-hidden="true"/>}
          </button>
        </div>
      </label>
      {invalid && <p role="alert">Invalid access key. Try again.</p>}
      <div className="admin-gate-actions">
        <button type="button" onClick={onClose}>Cancel</button>
        <button type="submit" className="primary">Continue</button>
      </div>
    </form>
  </dialog>
}

export interface Staff {
  account: string
  email?: string
  context: WorkspaceContext
  roles: PlatformRole[]
  controls: ReactNode
  signOut: () => void
  leaving: boolean
  api: SupabaseClient
  notice?: string
  finish: (message:string) => void
  selected?: string
  refresh: (selected?: string, destination?: Notice) => void
  destination?: Notice
  read: Set<string>
  mark: (id:string) => void
  enroll?: () => void
}
type Screen = { context: WorkspaceContext, roles: PlatformRole[], verified: boolean }
  | { factor?: string, optional?: boolean } | 'loading' | 'retry' | 'locked' | 'leaving'
type Render = (staff: Staff) => ReactNode

function Verified({ api, session, children }: { api: SupabaseClient, session: Session, children: Render }) {
  const [screen, setScreen] = useState<Screen>('loading')
  const [revision, setRevision] = useState(0)
  const [notice, notify] = useState<string>()
  const [selected, select] = useState<string>()
  const leaving = screen === 'leaving' || screen === 'locked'
  const [read, setRead] = useState(new Set<string>())
  const [destination, setDestination] = useState<Notice>()
  function refresh(next?: string, link?: Notice) {
    setDestination(link)
    notify(undefined)
    select(next)
    setScreen('loading')
    setRevision(n => n + 1)
  }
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
      const [response, platform] = await Promise.all([
        api.rpc('get_workspace_context'), api.rpc('get_platform_context')
      ])
      if (!current) return
      const verified = assurance.data.currentLevel === 'aal2'
      if (response.error?.message === 'mfa_required' || platform.error?.message === 'mfa_required') {
        if (verified) throw Error()
        setScreen({ factor: undefined })
        return
      }
      if (response.error || platform.error) throw Error()
      const context = parseWorkspace(response.data)
      const roles = parsePlatform(platform.data)
      if (roles.length && !verified) throw Error()
      if (destination && (destination.recipient !== session.user.id ||
          !context.assignments.some(row => coversNotice(row,destination)))) {
        setDestination(undefined)
        select(undefined)
        notify('This task is no longer available. Choose an authorized workspace.')
      }
      setScreen({ context, roles, verified })
    }
    void load().catch(() => { if (current) setScreen('retry') })
  }, [revision, leaving, session, api])
  useEffect(() => {
    if (typeof screen !== 'object' || !('context' in screen)) return
    const recheck = () => refresh(selected)
    window.addEventListener('focus', recheck)
    return () => window.removeEventListener('focus', recheck)
  }, [screen, selected])
  async function signOut() {
    setScreen('leaving')
    try {
      const { error } = await api.auth.signOut({ scope: 'global' })
      if (error) setScreen('locked')
    } catch { setScreen('locked') }
  }
  const controls = <button className="nav-signout" title="Sign out everywhere" aria-label="Sign out everywhere" disabled={screen === 'leaving'} onClick={signOut}><LogOut aria-hidden="true"/><span>Sign out everywhere</span></button>
  if (typeof screen === 'object' && 'context' in screen) return children({
    account: session.user.id, email: session.user.email, context: screen.context, roles: screen.roles, controls, signOut, leaving, api, selected, refresh, destination,
    read, mark: id => setRead(current => new Set(current).add(id)),
    notice, finish: message => { refresh(); notify(message) },
    enroll: screen.verified ? undefined : () => setScreen({ optional: true })
  })
  return <main className="access">
    {screen === 'loading' && <p role="status">Checking workspace access…</p>}
    {screen === 'retry' && <><p role="alert">We couldn’t verify access.</p><button onClick={() => refresh()}>Retry</button></>}
    {screen === 'locked' && <p role="alert">Sign-out failed. Retry before leaving this device.</p>}
    {typeof screen === 'object' && <Authenticator api={api} factor={screen.factor}
      cancel={screen.optional ? () => refresh(selected) : undefined}/>}
    {controls}
  </main>
}

export function Access({ children }: { children: Render }) {
  const [applying, setApplying] = useState(false)
  const [adminGateOpen, setAdminGateOpen] = useState(false)
  const [adminMode, setAdminMode] = useState(false)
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
  useEffect(() => {
    if (session) return
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'm') {
        e.preventDefault()
        setApplying(false)
        setAdminGateOpen(true)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [session])
  if (client && session) return <Verified key={session.access_token} session={session} api={client}>{children}</Verified>
  if (applying) return <Suspense fallback={<p>Loading application…</p>}><Apply api={client} close={()=>setApplying(false)}/></Suspense>
  return <main className={adminMode ? 'access access-admin' : 'access'}>
    <div className="access-bar">
      <div className="brand"><img src="/corefit-192.png" alt="" width="36"/>Core Fit AMS</div>
      <ThemeSwitcher />
    </div>
    {!client ? <p role="alert">Staff sign-in is not configured. Contact your administrator.</p>
      : session === undefined ? <p role="status">Checking session…</p>
      : <SignIn key={adminMode ? 'admin' : 'staff'} api={client} mode={adminMode ? 'admin' : 'staff'} onExitAdmin={() => setAdminMode(false)}/>}
    {!adminMode && <button onClick={()=>setApplying(true)}>Apply for an organization</button>}
    <AdminKeyModal
      open={adminGateOpen}
      onClose={() => setAdminGateOpen(false)}
      onUnlock={() => { setAdminGateOpen(false); setAdminMode(true) }}
    />
  </main>
}
