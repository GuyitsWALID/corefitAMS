/// <reference types="vite/client" />
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js'
import { ArrowLeft, CheckCircle2, Eye, EyeOff, LogOut, ShieldCheck, UserPlus, X } from 'lucide-react'
import { ThemeSwitcher } from '@/components/ui/theme-switcher-1'
import { roleLabel } from './i18n'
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

export const ADMIN_ACCESS_KEY = (import.meta.env.VITE_ADMIN_ACCESS_KEY || 'COREFIT-SYSADMIN').trim()
export const PORTAL_MODE_KEY = 'ams:portal_mode'
export const ADMIN_KEY_VERIFIED_KEY = 'ams:admin_key_verified'
export type PortalMode = 'staff' | 'admin'

export function getPortalMode(): PortalMode {
  try {
    return sessionStorage.getItem(PORTAL_MODE_KEY) === 'admin' ? 'admin' : 'staff'
  } catch { return 'staff' }
}

export function isAdminKeyVerified(): boolean {
  try {
    return sessionStorage.getItem(ADMIN_KEY_VERIFIED_KEY) === '1' || getPortalMode() === 'admin'
  } catch { return false }
}

export function setAdminKeyVerified(): void {
  try { sessionStorage.setItem(ADMIN_KEY_VERIFIED_KEY, '1') } catch {}
}

export function clearPortalSession(): void {
  try {
    sessionStorage.removeItem(PORTAL_MODE_KEY)
    sessionStorage.removeItem(ADMIN_KEY_VERIFIED_KEY)
  } catch {}
}

function SignIn({ api, mode = 'staff', initialEmail = '', inviteBanner, portalAlert, onClearAlert, onExitAdmin }: {
  api: SupabaseClient
  mode?: PortalMode
  initialEmail?: string
  inviteBanner?: string
  portalAlert?: string
  onClearAlert?: () => void
  onExitAdmin?: () => void
}) {
  const admin = mode === 'admin'
  const [method, setMethod] = useState<'password' | 'email' | 'verify' | 'forgot'>('password')
  const [email, setEmail] = useState(initialEmail)
  const [showPassword, setShowPassword] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const [resetSent, setResetSent] = useState(false)
  useEffect(() => {
    if (initialEmail) setEmail(initialEmail)
  }, [initialEmail])
  async function submit(value: string) {
    setBusy(true)
    setError(false)
    setResetSent(false)
    onClearAlert?.()
    if (method === 'forgot') {
      try {
        await api.auth.resetPasswordForEmail(email.trim(), { redirectTo: window.location.origin })
      } catch {
        // Non-enumerating confirmation regardless of account existence
      } finally {
        setResetSent(true)
        setBusy(false)
      }
      return
    }
    try {
      sessionStorage.setItem(PORTAL_MODE_KEY, mode)
      if (admin) sessionStorage.setItem(ADMIN_KEY_VERIFIED_KEY, '1')
      else sessionStorage.removeItem(ADMIN_KEY_VERIFIED_KEY)
    } catch {}
    try {
      const result = method === 'password' ? await api.auth.signInWithPassword({ email, password: value })
        : method === 'email' ? await api.auth.signInWithOtp({ email, options: { shouldCreateUser: false } })
        : await api.auth.verifyOtp({ email, token: value.trim(), type: 'email' })
      if (result.error) throw result.error
      if (method === 'email') setMethod('verify')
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
    </> : method === 'forgot' ? <>
      <h1>Reset your password</h1>
      <p>Enter your staff email address to receive a recovery link.</p>
    </> : <>
      <h1>Staff sign-in</h1>
      <p>{inviteBanner || 'Use the email address on your invitation.'}</p>
    </>}
    {inviteBanner && !admin && method === 'password' && (
      <div className="callout" role="status" style={{ marginBottom: '0.75rem' }}>
        <UserPlus aria-hidden="true" /> {inviteBanner}
      </div>
    )}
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
      {portalAlert && !error && !resetSent && <p role="alert">{portalAlert}</p>}
      {error && <p role="alert">Sign-in failed. Check your details and try again.</p>}
      {resetSent && <p role="status">If an account exists for that email, a password reset link has been sent.</p>}
      <button className="primary">
        {method === 'forgot' ? 'Send reset link'
          : method === 'password' ? (admin ? 'Sign in as System Admin' : 'Sign in')
          : method === 'email' ? 'Send email code'
          : 'Verify email code'}
      </button>
      {method === 'forgot' ? (
        <button type="button" onClick={() => { setError(false); setResetSent(false); setMethod('password') }}>
          Back to sign-in
        </button>
      ) : (
        <>
          <button type="button" onClick={() => { setError(false); setResetSent(false); setMethod(method === 'password' ? 'email' : 'password') }}>
            {method === 'password' ? 'Use an email code' : 'Use a password'}
          </button>
          {!admin && method === 'password' && (
            <button type="button" onClick={() => { setError(false); setResetSent(false); setMethod('forgot') }}>
              Forgot password?
            </button>
          )}
        </>
      )}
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
    className="modal-dialog admin-gate-modal"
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
  portalMode: PortalMode
  adminKeyVerified: boolean
  markAdminKeyVerified: () => void
  totpFactorId?: string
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
type Screen = { context: WorkspaceContext, roles: PlatformRole[], verified: boolean, totpFactorId?: string }
  | { factor?: string, optional?: boolean } | 'loading' | 'retry' | 'locked' | 'leaving'
type Render = (staff: Staff) => ReactNode

function Verified({ api, session, onPortalDeny, children }: {
  api: SupabaseClient
  session: Session
  onPortalDeny: (message: string, returnToAdmin: boolean) => void
  children: Render
}) {
  const [screen, setScreen] = useState<Screen>('loading')
  const [revision, setRevision] = useState(0)
  const [notice, notify] = useState<string>()
  const [selected, select] = useState<string>()
  const [adminKeyVerified, setAdminKeyVerifiedState] = useState(() => isAdminKeyVerified())
  const portalMode = getPortalMode()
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
  function markAdminKeyVerified() {
    setAdminKeyVerified()
    setAdminKeyVerifiedState(true)
  }
  useEffect(() => {
    if (leaving) return
    let current = true
    async function load() {
      const { data, error } = await api.auth.getUser()
      if (error || data.user.id !== session.user.id) throw Error()
      const verifiedFactor = data.user.factors?.find(f => f.factor_type === 'totp' && f.status === 'verified')
      const assurance = await api.auth.mfa.getAuthenticatorAssuranceLevel()
      if (assurance.error) throw assurance.error
      if (assurance.data.currentLevel !== 'aal2' && assurance.data.nextLevel === 'aal2') {
        if (!verifiedFactor) throw Error()
        if (current) setScreen({ factor: verifiedFactor.id })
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

      // Strict portal isolation
      const hasSystemAdmin = roles.some(r => r.role === 'system_administrator')
      const hasNonAdminRole = roles.some(r => r.role !== 'system_administrator') || context.assignments.length > 0
      const activePortalMode = getPortalMode()
      if (activePortalMode === 'staff' && hasSystemAdmin && !hasNonAdminRole) {
        clearPortalSession()
        await api.auth.signOut({ scope: 'local' })
        if (current) onPortalDeny('No staff workspace is assigned to this account.', false)
        return
      }
      if (activePortalMode === 'admin' && !hasSystemAdmin) {
        clearPortalSession()
        await api.auth.signOut({ scope: 'local' })
        if (current) onPortalDeny('This account does not have System Administrator access.', true)
        return
      }

      if (destination && (destination.recipient !== session.user.id ||
          !context.assignments.some(row => coversNotice(row,destination)))) {
        setDestination(undefined)
        select(undefined)
        notify('This task is no longer available. Choose an authorized workspace.')
      }
      setScreen({ context, roles, verified, totpFactorId: verifiedFactor?.id })
    }
    void load().catch(() => { if (current) setScreen('retry') })
  }, [revision, leaving, session, api, onPortalDeny])
  useEffect(() => {
    if (typeof screen !== 'object' || !('context' in screen)) return
    const recheck = () => setRevision(n => n + 1)
    window.addEventListener('focus', recheck)
    window.addEventListener('online', recheck)
    return () => {
      window.removeEventListener('focus', recheck)
      window.removeEventListener('online', recheck)
    }
  }, [screen, selected])
  async function signOut() {
    setScreen('leaving')
    clearPortalSession()
    try {
      const { error } = await api.auth.signOut({ scope: 'global' })
      if (error) setScreen('locked')
    } catch { setScreen('locked') }
  }
  const controls = <button className="nav-signout" title="Sign out everywhere" aria-label="Sign out everywhere" disabled={screen === 'leaving'} onClick={signOut}><LogOut aria-hidden="true"/><span>Sign out everywhere</span></button>
  if (typeof screen === 'object' && 'context' in screen) return children({
    account: session.user.id, email: session.user.email, context: screen.context, roles: screen.roles,
    portalMode, adminKeyVerified, markAdminKeyVerified, totpFactorId: screen.totpFactorId,
    controls, signOut, leaving, api, selected, refresh, destination,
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

function SetNewPassword({ api, onComplete }: { api: SupabaseClient; onComplete: () => void }) {
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [showNew, setShowNew] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setErrorMsg('')
    if (password.length < 8) {
      setErrorMsg('Password must be at least 8 characters.')
      return
    }
    if (password !== confirm) {
      setErrorMsg('Passwords do not match.')
      return
    }
    setBusy(true)
    try {
      const { error } = await api.auth.updateUser({ password })
      if (error) {
        setErrorMsg('Could not update password. Request a new recovery link and try again.')
        return
      }
      if (window.location.hash.includes('type=recovery')) {
        window.history.replaceState(null, '', window.location.pathname + window.location.search)
      }
      onComplete()
    } catch {
      setErrorMsg('Could not update password. Request a new recovery link and try again.')
    } finally {
      setBusy(false)
    }
  }

  return <form onSubmit={handleSubmit}>
    <h1>Set new password</h1>
    <p>Choose a strong password of at least 8 characters to finish recovery.</p>
    <fieldset disabled={busy}>
      <label>New password
        <div className="password-field">
          <input
            required
            type={showNew ? 'text' : 'password'}
            autoComplete="new-password"
            value={password}
            onChange={e => setPassword(e.target.value)}
          />
          <button
            type="button"
            className="password-toggle"
            aria-label={showNew ? 'Hide new password' : 'Show new password'}
            aria-pressed={showNew}
            onClick={() => setShowNew(v => !v)}
          >
            {showNew ? <EyeOff aria-hidden="true"/> : <Eye aria-hidden="true"/>}
          </button>
        </div>
      </label>
      <label>Confirm password
        <div className="password-field">
          <input
            required
            type={showConfirm ? 'text' : 'password'}
            autoComplete="new-password"
            value={confirm}
            onChange={e => setConfirm(e.target.value)}
          />
          <button
            type="button"
            className="password-toggle"
            aria-label={showConfirm ? 'Hide confirm password' : 'Show confirm password'}
            aria-pressed={showConfirm}
            onClick={() => setShowConfirm(v => !v)}
          >
            {showConfirm ? <EyeOff aria-hidden="true"/> : <Eye aria-hidden="true"/>}
          </button>
        </div>
      </label>
      {errorMsg && <p role="alert">{errorMsg}</p>}
      <button type="submit" className="primary">Update password</button>
    </fieldset>
  </form>
}

interface InvitePreview {
  invited_email: string
  organization_name: string
  role: string
  account_exists: boolean
  expires_at?: string
}

type InviteState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'unavailable' }
  | { status: 'accepting'; preview: InvitePreview }
  | { status: 'ready'; preview: InvitePreview }

function InviteRegister({ api, secret, preview, onJoined, onBack }: {
  api: SupabaseClient
  secret: string
  preview: InvitePreview
  onJoined: () => void
  onBack: () => void
}) {
  const roleTitle = roleLabel(preview.role, false)
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [showNew, setShowNew] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setErrorMsg('')
    if (password.length < 8) {
      setErrorMsg('Password must be at least 8 characters.')
      return
    }
    if (password !== confirm) {
      setErrorMsg('Passwords do not match.')
      return
    }
    setBusy(true)
    try {
      const reg = await api.functions.invoke('staff-invitations', {
        body: {
          operation: 'register_and_accept',
          secret,
          password,
          request_id: crypto.randomUUID(),
        },
      })
      if (reg.error) {
        const status = reg.error.context?.status
        setErrorMsg(status === 404
          ? 'This invitation is no longer available or has expired.'
          : 'Could not create your account. Check your password and try again.')
        return
      }
      try {
        sessionStorage.setItem(PORTAL_MODE_KEY, 'staff')
        sessionStorage.removeItem(ADMIN_KEY_VERIFIED_KEY)
      } catch {}
      const signInRes = await api.auth.signInWithPassword({
        email: preview.invited_email,
        password,
      })
      if (signInRes.error) {
        setErrorMsg('Account created, but automatic sign-in failed. Sign in with your new password.')
        return
      }
      await api.functions.invoke('staff-invitations', {
        body: {
          operation: 'accept',
          secret,
          request_id: crypto.randomUUID(),
        },
      }).catch(() => undefined)
      onJoined()
    } catch {
      setErrorMsg('Could not complete invitation onboarding. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return <form onSubmit={handleSubmit}>
    <div className="admin-login-badge"><UserPlus aria-hidden="true"/><span>Staff Invitation</span></div>
    <h1>Create your Core Fit AMS account</h1>
    <p>You&apos;ve been invited to join <strong>{preview.organization_name}</strong> as <strong>{roleTitle}</strong>.</p>
    <fieldset disabled={busy}>
      <label>Email
        <input type="email" value={preview.invited_email} readOnly autoComplete="username" />
      </label>
      <label>Create password
        <div className="password-field">
          <input
            required
            type={showNew ? 'text' : 'password'}
            autoComplete="new-password"
            value={password}
            onChange={e => setPassword(e.target.value)}
          />
          <button
            type="button"
            className="password-toggle"
            aria-label={showNew ? 'Hide password' : 'Show password'}
            aria-pressed={showNew}
            onClick={() => setShowNew(v => !v)}
          >
            {showNew ? <EyeOff aria-hidden="true"/> : <Eye aria-hidden="true"/>}
          </button>
        </div>
      </label>
      <label>Confirm password
        <div className="password-field">
          <input
            required
            type={showConfirm ? 'text' : 'password'}
            autoComplete="new-password"
            value={confirm}
            onChange={e => setConfirm(e.target.value)}
          />
          <button
            type="button"
            className="password-toggle"
            aria-label={showConfirm ? 'Hide confirm password' : 'Show confirm password'}
            aria-pressed={showConfirm}
            onClick={() => setShowConfirm(v => !v)}
          >
            {showConfirm ? <EyeOff aria-hidden="true"/> : <Eye aria-hidden="true"/>}
          </button>
        </div>
      </label>
      {errorMsg && <p role="alert">{errorMsg}</p>}
      <button type="submit" className="primary">
        {busy ? 'Creating account…' : `Create account & join ${preview.organization_name}`}
      </button>
      <button type="button" onClick={onBack}>Back to sign-in</button>
    </fieldset>
  </form>
}

function readInitialInviteSecret(): string {
  if (typeof window === 'undefined') return ''
  try {
    const params = new URLSearchParams(window.location.search)
    const secret = params.get('secret')?.trim() ?? ''
    if (secret) {
      window.history.replaceState({}, '', '/')
    }
    return secret
  } catch {
    return ''
  }
}

export function Access({ children }: { children: Render }) {
  const [applying, setApplying] = useState(false)
  const [adminGateOpen, setAdminGateOpen] = useState(false)
  const [adminMode, setAdminMode] = useState(false)
  const [portalAlert, setPortalAlert] = useState<string>()
  const [inviteSecret, setInviteSecret] = useState<string>(() => readInitialInviteSecret())
  const [inviteState, setInviteState] = useState<InviteState>(() =>
    inviteSecret ? { status: 'loading' } : { status: 'idle' }
  )
  const [inviteAlreadySignedIn, setInviteAlreadySignedIn] = useState(false)
  const [recoveryMode, setRecoveryMode] = useState(() =>
    typeof window !== 'undefined' && window.location.hash.includes('type=recovery')
  )
  const [session, setSession] = useState<Session | null>()
  useEffect(() => {
    if (!client || !inviteSecret) return
    let active = true
    setInviteState({ status: 'loading' })
    void client.functions.invoke('staff-invitations', {
      body: { operation: 'preview', secret: inviteSecret },
    }).then(res => {
      if (!active) return
      if (res.error || !res.data || typeof res.data !== 'object') {
        setInviteState({ status: 'unavailable' })
        return
      }
      const d = res.data as Record<string, unknown>
      const invited_email = typeof d.invited_email === 'string' ? d.invited_email : (typeof d.email === 'string' ? d.email : '')
      const organization_name = typeof d.organization_name === 'string' ? d.organization_name : 'Organization'
      const role = typeof d.role === 'string' ? d.role : 'performance_coach'
      const account_exists = Boolean(d.account_exists)
      if (!invited_email) {
        setInviteState({ status: 'unavailable' })
        return
      }
      setInviteState({
        status: 'ready',
        preview: {
          invited_email,
          organization_name,
          role,
          account_exists,
          expires_at: typeof d.expires_at === 'string' ? d.expires_at : undefined,
        },
      })
    }).catch(() => {
      if (active) setInviteState({ status: 'unavailable' })
    })
    return () => { active = false }
  }, [inviteSecret])

  const inviteAcceptInFlightRef = useRef(false)
  useEffect(() => {
    if (!session || !inviteSecret || inviteState.status !== 'ready') return
    if (!inviteState.preview.account_exists || inviteAlreadySignedIn) return
    if (inviteAcceptInFlightRef.current || !client) return
    const currentEmail = session.user.email?.toLowerCase()
    const targetEmail = inviteState.preview.invited_email.toLowerCase()
    if (!currentEmail || currentEmail !== targetEmail) return
    inviteAcceptInFlightRef.current = true
    setInviteState({ status: 'accepting', preview: inviteState.preview })
    void client.functions.invoke('staff-invitations', {
      body: { operation: 'accept', secret: inviteSecret, request_id: crypto.randomUUID() },
    }).finally(() => {
      inviteAcceptInFlightRef.current = false
      setInviteSecret('')
      setInviteState({ status: 'idle' })
    })
  }, [session, inviteSecret, inviteState, inviteAlreadySignedIn])

  useEffect(() => {
    const onHash = () => {
      if (window.location.hash.includes('type=recovery')) setRecoveryMode(true)
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  useEffect(() => {
    if (!client) return
    let initial = true
    const { data } = client.auth.onAuthStateChange((event, value) => {
      if (initial && value && inviteSecret) {
        setInviteAlreadySignedIn(true)
      }
      initial = false
      if (event === 'PASSWORD_RECOVERY') {
        setRecoveryMode(true)
      }
      if (!value) clearPortalSession()
      setSession(value)
    })
    return () => data.subscription.unsubscribe()
  }, [])
  useEffect(() => {
    if (!session) return
    const timer = setTimeout(() => { clearPortalSession(); setSession(null) }, Math.max(0, (session.expires_at ?? 0) * 1000 - Date.now()))
    return () => clearTimeout(timer)
  }, [session])
  useEffect(() => {
    if (session) return
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'm') {
        e.preventDefault()
        setApplying(false)
        setPortalAlert(undefined)
        setAdminGateOpen(true)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [session])
  const handlePortalDeny = useCallback((message: string, returnToAdmin: boolean) => {
    setAdminMode(returnToAdmin)
    setPortalAlert(message)
    setSession(null)
  }, [])
  if (client && inviteSecret && inviteState.status === 'loading') {
    return <main className="access">
      <div className="access-bar">
        <div className="brand"><img src="/corefit-192.png" alt="" width="36"/>Core Fit AMS</div>
        <ThemeSwitcher />
      </div>
      <p role="status">Checking your invitation…</p>
    </main>
  }
  if (client && inviteSecret && inviteState.status === 'unavailable') {
    return <main className="access">
      <div className="access-bar">
        <div className="brand"><img src="/corefit-192.png" alt="" width="36"/>Core Fit AMS</div>
        <ThemeSwitcher />
      </div>
      <h1>Invitation unavailable or expired</h1>
      <p>This invitation link is no longer valid or has already been used. Ask your organization administrator for a new invitation.</p>
      <button type="button" className="primary" onClick={() => { setInviteSecret(''); setInviteState({ status: 'idle' }) }}>
        Back to sign-in
      </button>
    </main>
  }
  if (client && inviteSecret && inviteState.status === 'accepting') {
    return <main className="access">
      <div className="access-bar">
        <div className="brand"><img src="/corefit-192.png" alt="" width="36"/>Core Fit AMS</div>
        <ThemeSwitcher />
      </div>
      <p role="status">Joining {inviteState.preview.organization_name}…</p>
    </main>
  }
  if (client && inviteSecret && inviteState.status === 'ready' && !inviteState.preview.account_exists && !session) {
    return <main className="access">
      <div className="access-bar">
        <div className="brand"><img src="/corefit-192.png" alt="" width="36"/>Core Fit AMS</div>
        <ThemeSwitcher />
      </div>
      <InviteRegister
        api={client}
        secret={inviteSecret}
        preview={inviteState.preview}
        onJoined={() => {
          setInviteSecret('')
          setInviteState({ status: 'idle' })
        }}
        onBack={() => {
          setInviteSecret('')
          setInviteState({ status: 'idle' })
        }}
      />
    </main>
  }
  if (client && inviteSecret && inviteState.status === 'ready' && session && inviteAlreadySignedIn) {
    const { preview } = inviteState
    const roleTitle = roleLabel(preview.role, false)
    return <main className="access">
      <div className="access-bar">
        <div className="brand"><img src="/corefit-192.png" alt="" width="36"/>Core Fit AMS</div>
        <ThemeSwitcher />
      </div>
      <div className="admin-login-badge"><UserPlus aria-hidden="true"/><span>Staff Invitation</span></div>
      <h1>Join {preview.organization_name}</h1>
      <p>You&apos;ve been invited to join <strong>{preview.organization_name}</strong> as <strong>{roleTitle}</strong>.</p>
      <button
        type="button"
        className="primary"
        onClick={async () => {
          setInviteState({ status: 'accepting', preview })
          await client.functions.invoke('staff-invitations', {
            body: { operation: 'accept', secret: inviteSecret, request_id: crypto.randomUUID() },
          }).catch(() => undefined)
          setInviteAlreadySignedIn(false)
          setInviteSecret('')
          setInviteState({ status: 'idle' })
        }}
      >
        <CheckCircle2 aria-hidden="true" /> Accept &amp; join {preview.organization_name}
      </button>
      <button type="button" onClick={() => { setInviteAlreadySignedIn(false); setInviteSecret(''); setInviteState({ status: 'idle' }) }}>
        Cancel
      </button>
    </main>
  }
  if (client && recoveryMode) {
    return <main className="access">
      <div className="access-bar">
        <div className="brand"><img src="/corefit-192.png" alt="" width="36"/>Core Fit AMS</div>
        <ThemeSwitcher />
      </div>
      <SetNewPassword
        api={client}
        onComplete={() => {
          setRecoveryMode(false)
          if (!session) setPortalAlert('Password updated. Sign in with your new password.')
        }}
      />
    </main>
  }
  if (client && session) return <Verified key={session.user.id} session={session} api={client} onPortalDeny={handlePortalDeny}>{children}</Verified>
  if (applying) return <Suspense fallback={<p>Loading application…</p>}><Apply api={client} close={()=>setApplying(false)}/></Suspense>
  const invitePreview = inviteSecret && inviteState.status === 'ready' && inviteState.preview.account_exists ? inviteState.preview : null
  return <main className={adminMode ? 'access access-admin' : 'access'}>
    <div className="access-bar">
      <div className="brand"><img src="/corefit-192.png" alt="" width="36"/>Core Fit AMS</div>
      <ThemeSwitcher />
    </div>
    {!client ? <p role="alert">Staff sign-in is not configured. Contact your administrator.</p>
      : session === undefined ? <p role="status">Checking session…</p>
      : <SignIn
          key={adminMode ? 'admin' : invitePreview ? `invite-${invitePreview.invited_email}` : 'staff'}
          api={client}
          mode={adminMode ? 'admin' : 'staff'}
          initialEmail={invitePreview?.invited_email ?? ''}
          inviteBanner={invitePreview ? `Sign in to join ${invitePreview.organization_name} as ${roleLabel(invitePreview.role, false)}.` : undefined}
          portalAlert={portalAlert}
          onClearAlert={() => setPortalAlert(undefined)}
          onExitAdmin={() => { setPortalAlert(undefined); setAdminMode(false) }}
        />}
    {!adminMode && <button onClick={()=>setApplying(true)}>Apply for an organization</button>}
    <AdminKeyModal
      open={adminGateOpen}
      onClose={() => setAdminGateOpen(false)}
      onUnlock={() => { setAdminGateOpen(false); setPortalAlert(undefined); setAdminMode(true) }}
    />
  </main>
}
