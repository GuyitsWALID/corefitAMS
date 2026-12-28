import { keyFor, loadLayout } from './layout'
import { notices } from './notice-source'
import { history, isCycleNotice, type Notice } from './notices'
import { usePreferences } from './preferences'
import { Accept } from './invitations'
import { Reminder } from './security'
import { Access, ADMIN_ACCESS_KEY, type Staff } from './access'
import { ErrorBoundary } from './error-boundary'
import WalkthroughModal, { hasSeenWalkthrough, markWalkthroughSeen, type WalkthroughRole } from './walkthrough'
import { lazy, Suspense, useEffect, useRef, useState, type ComponentType } from 'react'
import { createRoot } from 'react-dom/client'
import { AnimatePresence, MotionConfig, motion } from 'motion/react'
import { ThemeProvider } from './theme'
import {
  ClipboardList, Compass, Menu, X, PanelLeft, Building2, ChevronDown, ChevronRight, ArrowRight, Check, Eye, EyeOff, Lock,
  LayoutDashboard, Bell, KeyRound, SlidersHorizontal, Users, ShieldCheck, LogOut, UserRoundPlus, Fingerprint, BookMarked, CalendarClock, TrendingUp, BarChart3, Archive, Settings as SettingsIcon,
  Sparkles, ArrowRightLeft, FileText, HeartPulse, Layers
} from 'lucide-react'
import '@fontsource-variable/geist/index.css'
import { LanguageSwitcher } from '@/components/ui/language-switcher'
import { ThemeSwitcher } from '@/components/ui/theme-switcher-1'
import { roleLabel } from './i18n'
import './style.css'
import { ProgrammeRecords } from './programme-records'
import { available, scopeLabel } from './workspace'

const actionIcons: Record<string, ComponentType> = {
  dashboard: LayoutDashboard,
  sys_dashboard: LayoutDashboard,
  pl_dashboard: LayoutDashboard,
  outlook: Sparkles,
  cycles: CalendarClock,
  org_outlook: Sparkles,
  branch_outlook: Sparkles,
  squad_outlook: Sparkles,
  branch_staff: Users,
  enrolled_orgs: Building2,
  athletes: UserRoundPlus,
  protocols: BookMarked,
  events: CalendarClock,
  development: TrendingUp,
  reports: BarChart3,
  organizations: Building2,
  programmes: Layers,
  escalations: ArrowRightLeft,
  identity: Fingerprint,
  users: Users,
  audit: FileText,
  org_audit: FileText,
  health: HeartPulse,
  notifications: Bell,
  settings: SettingsIcon,
  accept: KeyRound,
  setup: SlidersHorizontal,
  retention: Archive,
  staff_invites: Users,
}
const actionDescriptions = (am: boolean): Record<string, string> => am ? {
  dashboard: 'ዊጀቶችን፣ መለኪያዎችን ይመልከቱ እና የሥራ ቦታዎን ያስተካክሉ።',
  athletes: 'በግል ማንነት ፍለጋ፣ በሦስት ክፍል ስም እና በፎቶ ልዩ ፈቃድ አትሌቶችን ይመዝግቡ።',
  protocols: 'የጋራ እና አካባቢያዊ የምዘና ፕሮቶኮሎችን፣ መለኪያዎችን እና የውጤት ሕጎችን ይመልከቱ።',
  events: 'ክስተቶችን፣ የጋራ መገኘትን፣ የጣቢያ ምደባን እና ከመስመር ውጭ ምዝገባን ያስተዳድሩ።',
  development: 'የአትሌቶችን የእድገት ዕቅድ፣ የማገገሚያ ሁኔታ እና የተነጻጻሪ ቡድን ግምገማ ይመልከቱ።',
  reports: 'የክፍለ ከተማ ሽፋን፣ የሪፖርት አብነቶች፣ የግላዊነት ገደቦች እና የልቀት ታሪክን ይገምግሙ።',
  entry: 'የተመደቡ ጣቢያዎችን ይክፈቱ እና የአትሌቶችን ሙከራ ይመዝግቡ።',
  finalize: 'የተጠናቀቁ ጣቢያዎችን ይገምግሙ እና ውጤቶችን ያጠናቅቁ።',
  setup: 'ዋና ቦታዎችን፣ ስፖርቶችን እና የድርጅት ዝግጁነትን ያዘጋጁ።',
  retention: 'የምድብ ማቆያ ሕጎችን፣ የስረዛ ጥያቄዎችን፣ ማገገሚያን እና የልቀት ዝግጁነትን ያስተዳድሩ።',
  manage: 'የሠራተኞች ግብዣዎችን ይላኩ፣ እንደገና ይላኩ እና ይከታተሉ።',
  staff: 'የቅርንጫፍ፣ የቦታ፣ የቡድን ወሰን እና የፈቃድ ሚናዎችን ያስተዳድሩ።',
  notifications: 'ያልተነበቡ ማሳወቂያዎችን ይመልከቱ እና ምርጫዎችን ያስተካክሉ።',
  settings: 'መለያ፣ ደህንነት፣ ቋንቋ፣ የቀን አቆጣጠር እና የሚና ቅንብሮችን ያስተዳድሩ።',
} : {
  dashboard: 'View widgets, metrics, and customize your workspace layout.',
  athletes: 'Run private AMS lookup, register three-part names, and manage photo exceptions.',
  protocols: 'Browse shared standards, duplicate local drafts, and preview scoring rules.',
  events: 'Run solo or team events, shared attendance, offline capture, and finalization.',
  development: 'Track source-labelled trends, IDP objectives, recovery readiness, and peer bands.',
  reports: 'Review district coverage, report templates, privacy suppression, and release history.',
  entry: 'Open assigned stations and record athlete attempts.',
  finalize: 'Review completed stations and finalize event results.',
  setup: 'Configure default locations, sports, and organization readiness.',
  retention: 'Manage category retention rules, deletion requests, recovery, and release readiness.',
  manage: 'Issue, resend, and track staff workspace invitations.',
  staff: 'Manage branch, site, team scopes, and role permissions.',
  notifications: 'Review unread alerts and manage notification preferences.',
  settings: 'Manage account security, language, calendar, and role-specific settings.',
}

const Dashboard = lazy(() => import('./dashboard'))
const Athletes = lazy(() => import('./athletes'))
const ProtocolLibrary = lazy(() => import('./protocol-library'))
const AssessmentEvents = lazy(() => import('./assessment-events'))
const DevelopmentPlan = lazy(() => import('./development-plan'))
const AssessmentLibrary = lazy(() => import('./assessment-library'))
const AssessmentCycles = lazy(() => import('./assessment-cycles'))
const OrgCycles = lazy(() => import('./org-cycles'))
const ProgrammeReports = lazy(() => import('./programme-reports'))
const ReportTemplates = lazy(() => import('./report-templates'))
const RetentionDeletion = lazy(() => import('./retention-deletion'))
const StaffInvitations = lazy(() => import('./staff-invitations'))
const Setup = lazy(() => import('./setup'))
const Organizations = lazy(() => import('./organizations'))
const IdentityResolution = lazy(() => import('./identity-resolution'))
const Notifications = lazy(() => import('./notifications'))
const Settings = lazy(() => import('./settings'))
const ExecutiveDashboard = lazy(() => import('./executive-dashboard'))
const SystemOutlook = lazy(() => import('./system-outlook'))
const EnrolledOrganizations = lazy(() => import('./enrolled-organizations'))
const BranchStaff = lazy(() => import('./branch-staff'))
const ProgrammesLeads = lazy(() => import('./platform-ops').then(m => ({ default: m.ProgrammesLeads })))
const TransferEscalations = lazy(() => import('./platform-ops').then(m => ({ default: m.TransferEscalations })))
const PlatformUsers = lazy(() => import('./platform-ops').then(m => ({ default: m.PlatformUsers })))
const AuditLogs = lazy(() => import('./platform-ops').then(m => ({ default: m.AuditLogs })))
const SystemHealth = lazy(() => import('./platform-ops').then(m => ({ default: m.SystemHealth })))

type WorkspaceKind = 'system_admin' | 'programme_lead' | 'organization'
interface WorkspaceOption {
  id: string
  kind: WorkspaceKind
  label: string
  sublabel?: string
  organizationId?: string
  assignmentId?: string
}

function StepUpModal({
  target,
  requireAdminKey,
  totpFactorId,
  api,
  am,
  onClose,
  onVerified
}: {
  target: WorkspaceOption | null
  requireAdminKey: boolean
  totpFactorId?: string
  api: Staff['api']
  am: boolean
  onClose: () => void
  onVerified: (target: WorkspaceOption, keyVerified: boolean) => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const keyInputRef = useRef<HTMLInputElement>(null)
  const otpInputRef = useRef<HTMLInputElement>(null)
  const [keyInput, setKeyInput] = useState('')
  const [showKey, setShowKey] = useState(false)
  const [code, setCode] = useState('')
  const [focused, setFocused] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [resolvedFactorId, setResolvedFactorId] = useState<string | undefined>(totpFactorId)
  const [setup, setSetup] = useState<{ id: string, qr: string }>()
  const t = (en: string, amText: string) => am ? amText : en

  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (target) {
      setKeyInput('')
      setShowKey(false)
      setCode('')
      setError(undefined)
      setSetup(undefined)
      setResolvedFactorId(totpFactorId)
      if (!el.open) el.showModal()
      requestAnimationFrame(() => {
        if (requireAdminKey) keyInputRef.current?.focus()
        else otpInputRef.current?.focus()
      })
      if (!totpFactorId) {
        void api.auth.getUser().then(({ data }) => {
          const verified = data.user?.factors?.find(f => f.factor_type === 'totp' && f.status === 'verified')
          if (verified) setResolvedFactorId(verified.id)
        })
      }
    } else if (el.open) {
      el.close()
    }
  }, [target, requireAdminKey, totpFactorId, api])

  const activeFactorId = resolvedFactorId ?? setup?.id
  const activeIndex = Math.min(code.length, 5)

  async function handleEnroll() {
    setBusy(true)
    setError(undefined)
    try {
      const res = await api.auth.mfa.enroll({ factorType: 'totp' })
      if (res.error) throw res.error
      setSetup({ id: res.data.id, qr: res.data.totp.qr_code })
      requestAnimationFrame(() => otpInputRef.current?.focus())
    } catch {
      setError(t('Could not start authenticator setup. Try again.', 'የአረጋጋጭ ማዋቀር መጀመር አልተቻለም። እንደገና ይሞክሩ።'))
    } finally {
      setBusy(false)
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!target) return
    setError(undefined)
    if (requireAdminKey && keyInput.trim() !== ADMIN_ACCESS_KEY) {
      setError(t('Invalid access key. Try again.', 'የተሳሳተ የመዳረሻ ቁልፍ። እንደገና ይሞክሩ።'))
      setKeyInput('')
      keyInputRef.current?.focus()
      return
    }
    if (!activeFactorId) {
      await handleEnroll()
      return
    }
    if (code.length !== 6) {
      setError(t('Enter the 6-digit code from your authenticator app.', 'ከአረጋጋጭ መተግበሪያዎ ባለ 6-አሃዝ ኮድ ያስገቡ።'))
      otpInputRef.current?.focus()
      return
    }
    setBusy(true)
    try {
      const res = await api.auth.mfa.challengeAndVerify({ factorId: activeFactorId, code })
      if (res.error) throw res.error
      onVerified(target, requireAdminKey)
    } catch {
      setCode('')
      setError(t(
        'Wait for the next 6-digit code in your authenticator app and try again.',
        'በአረጋጋጭ መተግበሪያዎ ውስጥ የሚቀጥለውን ባለ 6-አሃዝ ኮድ ይጠብቁ እና እንደገና ይሞክሩ።'
      ))
      otpInputRef.current?.focus()
    } finally {
      setBusy(false)
    }
  }

  const isSysAdmin = target?.kind === 'system_admin'
  return <dialog
    ref={ref}
    className="modal-dialog admin-gate-modal step-up-modal"
    aria-labelledby="step-up-title"
    onCancel={e => { e.preventDefault(); if (!busy) onClose() }}
    onClick={e => { if (e.target === ref.current && !busy) onClose() }}
  >
    <div className="admin-gate-head">
      <div className="admin-login-badge"><ShieldCheck aria-hidden="true"/><span>{t('Step-Up Verification', 'የፈቃድ ማረጋገጫ')}</span></div>
      <button type="button" className="admin-gate-close" aria-label={t('Close', 'ዝጋ')} disabled={busy} onClick={onClose}><X aria-hidden="true"/></button>
    </div>
    <h2 id="step-up-title">
      {isSysAdmin
        ? t('Verify System Admin Access', 'የሲስተም አስተዳዳሪ መዳረሻን ያረጋግጡ')
        : t('Verify Programme Lead Access', 'የፕሮግራም መሪ መዳረሻን ያረጋግጡ')}
    </h2>
    <p>
      {requireAdminKey
        ? t('Enter the Admin Access Key and a fresh 6-digit code from your authenticator app.', 'የአስተዳዳሪ መዳረሻ ቁልፉን እና ከአረጋጋጭ መተግበሪያዎ አዲስ ባለ 6-አሃዝ ኮድ ያስገቡ።')
        : t('Enter a fresh 6-digit code from your authenticator app to switch workspaces.', 'የሥራ ቦታ ለመቀየር ከአረጋጋጭ መተግበሪያዎ አዲስ ባለ 6-አሃዝ ኮድ ያስገቡ።')}
    </p>
    <form onSubmit={e => { void handleSubmit(e) }}>
      {requireAdminKey && (
        <label>{t('Admin access key', 'የአስተዳዳሪ መዳረሻ ቁልፍ')}
          <div className="password-field">
            <input
              ref={keyInputRef}
              required
              type={showKey ? 'text' : 'password'}
              autoComplete="off"
              value={keyInput}
              disabled={busy}
              onChange={e => { setKeyInput(e.target.value); if (error) setError(undefined) }}
              placeholder={t('Enter access key', 'የመዳረሻ ቁልፍ ያስገቡ')}
            />
            <button
              type="button"
              className="password-toggle"
              aria-label={showKey ? t('Hide access key', 'ቁልፍ ደብቅ') : t('Show access key', 'ቁልፍ አሳይ')}
              aria-pressed={showKey}
              onClick={() => setShowKey(v => !v)}
            >
              {showKey ? <EyeOff aria-hidden="true"/> : <Eye aria-hidden="true"/>}
            </button>
          </div>
        </label>
      )}
      {setup && <div className="mfa-qr"><img width="180" alt="Authenticator setup QR code" src={setup.qr}/></div>}
      {activeFactorId ? (
        <label className="otp-field" style={{ marginTop: requireAdminKey ? '0.75rem' : 0 }}>
          <span>{t('Authenticator code', 'የአረጋጋጭ ኮድ')}</span>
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
              ref={otpInputRef}
              className="otp-input"
              required
              name="stepup-code"
              value={code}
              maxLength={6}
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              disabled={busy}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              onChange={e => { setCode(e.target.value.replace(/\D/g, '').slice(0, 6)); if (error) setError(undefined) }}
            />
          </div>
        </label>
      ) : (
        <p style={{ marginTop: '0.5rem' }}>
          {t('No verified authenticator app found. Enroll one to continue.', 'የተረጋገጠ አረጋጋጭ መተግበሪያ አልተገኘም። ለመቀጠል አንድ ያዋቅሩ።')}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="admin-gate-actions">
        <button type="button" disabled={busy} onClick={onClose}>{t('Cancel', 'ሰርዝ')}</button>
        <button type="submit" className="primary" disabled={busy}>
          {activeFactorId ? t('Verify & switch', 'አረጋግጥና ቀይር') : t('Show QR code', 'QR ኮድ አሳይ')}
        </button>
      </div>
    </form>
  </dialog>
}

function App({ account, email, context, signOut, leaving, roles, portalMode, adminKeyVerified, markAdminKeyVerified, totpFactorId, api, finish, notice, destination, read, mark, selected, refresh, enroll }: Staff) {
  const prefs = usePreferences(account)
  const { t, am } = prefs
  const rows = context.assignments
  const hasSystemAdminRole = roles.some(role => role.role === 'system_administrator')
  const hasProgrammeLeadRole = roles.some(role => role.role === 'programme_lead')

  const workspaceOptions: WorkspaceOption[] = []
  if (hasSystemAdminRole) {
    workspaceOptions.push({
      id: 'platform:system_admin',
      kind: 'system_admin',
      label: t('System Admin Workspace', 'የሲስተም አስተዳዳሪ የሥራ ቦታ'),
      sublabel: t('Platform Administration', 'የመድረክ አስተዳደር'),
    })
  }
  if (hasProgrammeLeadRole) {
    workspaceOptions.push({
      id: 'platform:programme_lead',
      kind: 'programme_lead',
      label: t('Programme Lead Workspace', 'የፕሮግራም መሪ የሥራ ቦታ'),
      sublabel: t('Programme Oversight', 'የፕሮግራም ክትትል'),
    })
  }
  for (const row of rows) {
    workspaceOptions.push({
      id: row.assignment_id,
      kind: 'organization',
      label: row.organization_name,
      sublabel: `${roleLabel(row.role, am)} · ${scopeLabel(row)}`,
      organizationId: row.organization_id,
      assignmentId: row.assignment_id,
    })
  }

  const current = rows.find(row => row.assignment_id === selected)
  const activeOptionId = (() => {
    if (selected === 'platform:system_admin' && hasSystemAdminRole) return 'platform:system_admin'
    if ((selected === 'platform:programme_lead' || selected?.startsWith('platform:programme_lead:')) && hasProgrammeLeadRole) return 'platform:programme_lead'
    if (selected === 'platform') {
      if (portalMode === 'admin' && hasSystemAdminRole) return 'platform:system_admin'
      if (hasProgrammeLeadRole) return 'platform:programme_lead'
    }
    if (current) return current.assignment_id
    if (!selected) {
      if (portalMode === 'admin' && hasSystemAdminRole) return 'platform:system_admin'
      if (hasSystemAdminRole) {
        // Strict Staff portal isolation: never auto-land in System Admin Workspace
        if (hasProgrammeLeadRole) return 'platform:programme_lead'
        if (rows.length > 0) return rows[0].assignment_id
        return ''
      }
      if (workspaceOptions.length === 1) return workspaceOptions[0].id
    }
    return ''
  })()

  const activeOption = workspaceOptions.find(opt => opt.id === activeOptionId)
  const systemAdmin = activeOptionId === 'platform:system_admin'
  const programmeLead = activeOptionId === 'platform:programme_lead'
  const platform = systemAdmin || programmeLead
  const org = systemAdmin
    ? 'platform:system_admin'
    : programmeLead
      ? 'platform:programme_lead'
      : (activeOption?.organizationId ?? '')
  const platformLabel = systemAdmin
    ? t('System Admin Workspace', 'የሲስተም አስተዳዳሪ የሥራ ቦታ')
    : programmeLead
      ? t('Programme Lead Workspace', 'የፕሮግራም መሪ የሥራ ቦታ')
      : t('Core Fit platform', 'Core Fit መድረክ')
  const activeWorkspaceLabel = activeOption?.label
  const scopes = platform ? [] : rows.filter(row => row.organization_id === org)
  const target = platform ? undefined : rows.find(row => row.assignment_id === activeOptionId)
  const can = (action: string) => target && available(rows, target, action)
  const programmeIds = [...new Set(roles.flatMap(r =>
    r.role === 'programme_lead' && r.programme_id ? [r.programme_id] : []))]
  const choice = selected?.split(':')[2]
  const programmeId = programmeIds.length === 1 ? programmeIds[0] : programmeIds.find(id => id === choice)

  const [switcherOpen, setSwitcherOpen] = useState(false)
  const switcherRef = useRef<HTMLDivElement>(null)
  const [stepUpTarget, setStepUpTarget] = useState<WorkspaceOption | null>(null)
  useEffect(() => {
    if (!switcherOpen) return
    const onPointerDown = (e: MouseEvent) => {
      if (switcherRef.current && !switcherRef.current.contains(e.target as Node)) {
        setSwitcherOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSwitcherOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [switcherOpen])

  function commitWorkspaceSwitch(option: WorkspaceOption) {
    setSwitcherOpen(false)
    setStepUpTarget(null)
    setLiveNotices(null)
    setWalkthroughOpen(false)
    const nextSelected = option.kind === 'organization' ? option.assignmentId : option.id
    refresh(nextSelected)
  }

  function requestWorkspaceSwitch(option: WorkspaceOption) {
    setSwitcherOpen(false)
    if (option.id === activeOptionId) return
    if (option.kind === 'system_admin' || option.kind === 'programme_lead') {
      setStepUpTarget(option)
      return
    }
    commitWorkspaceSwitch(option)
  }

  const [liveNotices, setLiveNotices] = useState<Notice[] | null>(null)
  const [noticeConnected, setNoticeConnected] = useState(notices !== undefined)
  useEffect(() => {
    let active = true
    async function loadNotices() {
      if (!target) return
      const payload: Record<string, unknown> = { operation: 'list_notices' }
      if (target?.organization_id) payload.organization_id = target.organization_id
      if (target?.assignment_id) payload.assignment_id = target.assignment_id
      const res = await api.rpc('staff_notice_command', { payload })
      if (!active || res.error || !res.data || typeof res.data !== 'object') return
      const list = (res.data as { notices?: Notice[] }).notices
      if (Array.isArray(list)) {
        setLiveNotices(list)
        setNoticeConnected(true)
      }
    }
    void loadNotices()
    return () => { active = false }
  }, [api, account, target?.organization_id, target?.assignment_id])
  const items = history(liveNotices ?? notices ?? [], account, target)
  const unread = items.filter(item => !item.read_at && !read.has(item.id)).length
  const [noticeError, setNoticeError] = useState(false)
  async function markNotice(id: string) {
    const { data, error } = await api.rpc('staff_notice_command', { payload: { operation: 'mark_read', notice_id: id } })
    if (error || data?.notice_id !== id || typeof data.read_at !== 'string') return setNoticeError(true)
    setNoticeError(false)
    mark(id)
    setLiveNotices(curr => curr ? curr.map(n => n.id === id ? { ...n, read_at: data.read_at } : n) : curr)
  }
  async function openNotice(item: Notice) {
    const { data, error } = await api.rpc('staff_notice_command', { payload: { operation: 'open_link', notice_id: item.id } })
    if (error || data?.authorized !== true || data.notice_id !== item.id ||
        data.assignment_id !== item.assignment_id || data.required_action !== item.required_action) {
      finish(t('This task is no longer available. Choose an authorized workspace.', 'ይህ ተግባር አይገኝም። የተፈቀደ የሥራ ቦታ ይምረጡ።'))
      return
    }
    const enriched: Notice = {
      ...item,
      target_id: typeof data.target_id === 'string' ? data.target_id : item.target_id ?? null,
      target_kind: typeof data.target_kind === 'string' ? data.target_kind : item.target_kind ?? null,
    }
    if (isCycleNotice(enriched)) {
      setSelectedCycleId(enriched.target_id ?? null)
      if (item.assignment_id === activeOptionId) setView('org_cycles')
    }
    refresh(item.assignment_id, enriched)
  }

  const role = target?.role
  const administrator = !platform && role === 'organization_administrator'
  const branchManager = !platform && role === 'branch_manager'
  const headCoach = !platform && role === 'head_coach'
  const performanceCoach = !platform && role === 'performance_coach'
  const manager = administrator && !!target?.actions.includes('manage_invitations')

  const layoutKey = keyFor(account, org)
  function initialPage() {
    if (systemAdmin) return 'sys_dashboard'
    if (programmeLead) return 'pl_dashboard'
    if (!scopes.length) return ''
    const landing = loadLayout(layoutKey).landing
    return landing === 'notifications' ? 'notifications' : 'dashboard'
  }
  function resolveRoute(raw?: string): { page: string; staffTab?: 'staff' | 'invitations' } {
    if (raw === 'view_cycle' || raw === 'org_cycles') return { page: 'org_cycles' }
    if (raw === 'entry' || raw === 'finalize') return { page: 'events' }
    if (raw === 'manage_invitations' || raw === 'manage') return { page: 'staff_invites', staffTab: 'invitations' }
    if (raw === 'staff' || raw === 'staff_invites') return { page: 'staff_invites', staffTab: 'staff' }
    return { page: raw ?? initialPage() }
  }
  const initialRoute = destination && isCycleNotice(destination)
    ? { page: 'org_cycles' }
    : resolveRoute(destination?.required_action)
  const [view, setView] = useState<string>(initialRoute.page)
  useEffect(() => {
    if (programmeLead && programmeIds.length > 1 && !programmeId && view === 'settings') {
      setView('pl_dashboard')
    }
  }, [programmeLead, programmeIds.length, programmeId, view])
  const [staffTab, setStaffTab] = useState<'staff' | 'invitations'>(initialRoute.staffTab ?? 'staff')
  const [plReportTab, setPlReportTab] = useState<'government' | 'benchmarks'>('government')
  const [selectedCycleId, setSelectedCycleId] = useState<string | null>(() =>
    destination && isCycleNotice(destination) ? (destination.target_id ?? null) : null
  )
  const [eventCycleId, setEventCycleId] = useState<string | null>(null)
  useEffect(() => {
    if (destination && isCycleNotice(destination)) {
      setSelectedCycleId(destination.target_id ?? null)
      setView('org_cycles')
    }
  }, [destination])

  const actions: Array<[string, string]> = []
  if (systemAdmin) {
    actions.push(
      ['sys_dashboard', t('Dashboard', 'ዳሽቦርድ')],
      ['outlook', t('System Outlook & Talent ID', 'የሲስተም ዕይታ እና ተሰጥኦ')],
      ['organizations', t('Organizations', 'ድርጅቶች')],
      ['programmes', t('Programmes & Leads', 'ፕሮግራሞች እና መሪዎች')],
      ['escalations', t('Transfer Escalations', 'የዝውውር ጉዳዮች')],
      ['identity', t('Identity resolution', 'የማንነት ውሳኔ')],
      ['users', t('Users', 'ተጠቃሚዎች')],
      ['audit', t('Audit Logs', 'የኦዲት መዝገቦች')],
      ['retention', t('Retention & deletion', 'ማቆየት እና ስረዛ')],
      ['health', t('System Health', 'የሲስተም ጤና')],
      ['notifications', t('Notifications', 'ማሳወቂያዎች')],
      ['settings', t('Settings', 'ቅንብሮች')],
    )
  } else if (programmeLead) {
    actions.push(
      ['pl_dashboard', t('Dashboard', 'ዳሽቦርድ')],
      ['protocols', t('Assessment Library', 'የምዘና መጻሕፍት')],
      ['cycles', t('Assessment Cycles', 'የምዘና ዙሮች')],
      ['enrolled_orgs', t('Organizations', 'ድርጅቶች')],
      ['reports', t('Reports & Insights', 'ሪፖርቶች እና ትንታኔ')],
      ['notifications', t('Notifications', 'ማሳወቂያዎች')],
      ['settings', t('Settings', 'ቅንብሮች')],
    )
  } else {
    if (scopes.length) actions.push(['dashboard', t('Dashboard', 'ዳሽቦርድ')])
    if (administrator) actions.push(['org_outlook', t('Org Outlook & Talent ID', 'የድርጅት ዕይታ እና ተሰጥኦ')])
    if (branchManager) actions.push(['branch_outlook', t('Branch Outlook', 'የቅርንጫፍ ዕይታ')])
    if (headCoach) actions.push(['squad_outlook', t('Squad Outlook', 'የቡድን ዕይታ')])
    if (can('register_athletes') || branchManager || headCoach || performanceCoach) actions.push(['athletes', t('Athletes', 'አትሌቶች')])
    if (can('entry') || can('finalize') || branchManager) actions.push(['events', t('Events & Capture', 'ክስተቶች እና ምዝገባ')])
    if (administrator || branchManager || headCoach || performanceCoach) actions.push(['development', t('Development & Recovery', 'እድገት እና ማገገሚያ')])
    if (administrator || branchManager || headCoach || performanceCoach) actions.push(['protocols', t('Protocol Library', 'የፕሮቶኮል ቤተ-መጻሕፍት')])
    if (branchManager) actions.push(['branch_staff', t('Branch Staff', 'የቅርንጫፍ ሠራተኞች')])
    if (administrator || headCoach) actions.push(['reports', t('Reports & Exports', 'ሪፖርቶች እና መላኪያዎች')])
    if (manager) actions.push(['staff_invites', t('Staff & Invitations', 'ሠራተኞች እና ግብዣዎች')])
    if (administrator) actions.push(['setup', t('Organization Setup', 'የድርጅት ማዋቀር')], ['org_audit', t('Audit Logs', 'የኦዲት መዝገቦች')], ['retention', t('Retention & Deletion', 'ማቆየት እና ስረዛ')])
    actions.push(['notifications', t('Notifications', 'ማሳወቂያዎች')])
    actions.push(['settings', t('Settings', 'ቅንብሮች')])
    if (workspaceOptions.length === 0) actions.push(['accept', t('Join workspace', 'የሥራ ቦታ ተቀላቀል')])
  }

  const walkthroughRole: WalkthroughRole | null = systemAdmin
    ? 'system_administrator'
    : programmeLead
      ? 'programme_lead'
      : administrator
        ? 'organization_administrator'
        : branchManager
          ? 'branch_manager'
          : headCoach
            ? 'head_coach'
            : performanceCoach
              ? 'performance_coach'
              : null

  const [walkthroughOpen, setWalkthroughOpen] = useState(false)
  useEffect(() => {
    if (!walkthroughRole || (programmeLead && !programmeId)) {
      setWalkthroughOpen(false)
      return
    }
    if (!hasSeenWalkthrough(account, walkthroughRole)) {
      setWalkthroughOpen(true)
    }
  }, [account, walkthroughRole, programmeLead, programmeId])

  function closeWalkthrough() {
    if (walkthroughRole) markWalkthroughSeen(account, walkthroughRole)
    setWalkthroughOpen(false)
  }

  const open = (id: string) => {
    const resolved = resolveRoute(id)
    if (resolved.staffTab) setStaffTab(resolved.staffTab)
    setView(resolved.page)
    drawer.current?.close()
  }
  const [compact, setCompact] = useState(() => typeof window !== 'undefined' && window.innerWidth <= 1024)
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const mq = window.matchMedia('(max-width: 1024px)')
    const onChange = (e: MediaQueryListEvent) => setCompact(e.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  const drawer = useRef<HTMLDialogElement>(null)
  const title = view === 'accept'
    ? t('Join workspace', 'የሥራ ቦታ ተቀላቀል')
    : view === 'org_cycles'
      ? t('Assessment Cycle Requirements', 'የምዘና ዙር መስፈርቶች')
      : view ? actions.find(([id]) => id === view)?.[1] ?? t('Dashboard', 'ዳሽቦርድ')
      : platform ? platformLabel : t('Assessments', 'ምዘናዎች')
  const spring = { type: 'spring' as const, bounce: 0, duration: 0.35 }
  const descriptions = actionDescriptions(am)
  const navGroups = systemAdmin ? [
    {
      label: t('Overview', 'አጠቃላይ'),
      items: actions.filter(([id]) => ['sys_dashboard', 'outlook'].includes(id))
    },
    {
      label: t('Platform Operations', 'የመድረክ ሥራዎች'),
      items: actions.filter(([id]) => ['organizations', 'programmes', 'escalations', 'identity'].includes(id))
    },
    {
      label: t('Governance & Ops', 'አስተዳደር እና ቁጥጥር'),
      items: actions.filter(([id]) => ['users', 'audit', 'retention', 'health'].includes(id))
    },
    {
      label: t('Account', 'መለያ'),
      items: actions.filter(([id]) => ['notifications', 'settings'].includes(id))
    }
  ].filter(g => g.items.length > 0) : programmeLead ? [
    {
      label: t('Overview', 'አጠቃላይ'),
      items: actions.filter(([id]) => ['pl_dashboard'].includes(id))
    },
    {
      label: t('Programme Management', 'የፕሮግራም አስተዳደር'),
      items: actions.filter(([id]) => ['protocols', 'cycles', 'enrolled_orgs', 'reports'].includes(id))
    },
    {
      label: t('Account', 'መለያ'),
      items: actions.filter(([id]) => ['notifications', 'settings'].includes(id))
    }
  ].filter(g => g.items.length > 0) : [
    {
      label: t('Overview', 'አጠቃላይ'),
      items: actions.filter(([id]) => ['dashboard', 'org_outlook', 'branch_outlook', 'squad_outlook'].includes(id))
    },
    {
      label: t('Operations', 'ሥራዎች'),
      items: actions.filter(([id]) => ['athletes', 'events', 'development', 'protocols', 'branch_staff', 'reports'].includes(id))
    },
    {
      label: t('Organization', 'ድርጅት'),
      items: actions.filter(([id]) => ['staff_invites', 'setup', 'org_audit', 'retention'].includes(id))
    },
    {
      label: t('Account', 'መለያ'),
      items: actions.filter(([id]) => ['notifications', 'settings', 'accept'].includes(id))
    }
  ].filter(g => g.items.length > 0)

  const signOutLabel = t('Sign out everywhere', 'ከሁሉም ቦታ ውጣ')
  const walkthroughLabel = t('Walkthrough', 'መመሪያ')
  const renderNav = (animated: boolean) => <>
    <div className="brand"><img alt="" width="30" height="30" src="/corefit-192.png" /><span>Core Fit <small>AMS</small></span></div>
    <nav aria-label="Staff">
      {navGroups.map(group => <div key={group.label}>
        <div className="nav-group-label">{group.label}</div>
        {group.items.map(([action, label]) => {
          const Icon = actionIcons[action] ?? ClipboardList
          const active = action === view
          return <button key={action} aria-label={label} title={label}
            aria-current={active ? 'page' : undefined} onClick={() => open(action)}>
            {active && (animated
              ? <motion.span layoutId="sidebar-active-pill" transition={spring} className="nav-pill" aria-hidden="true" />
              : <span className="nav-pill" aria-hidden="true" />)}
            <Icon/><span>{label}</span>{action === 'notifications' && unread > 0 && <span className="nav-badge" aria-hidden="true">{unread}</span>}
          </button>
        })}
      </div>)}
      <div className="nav-footer">
        {walkthroughRole && (
          <button type="button" className="nav-walkthrough" title={walkthroughLabel} aria-label={walkthroughLabel}
            onClick={() => { drawer.current?.close(); setWalkthroughOpen(true) }}>
            <Compass aria-hidden="true"/><span>{walkthroughLabel}</span>
          </button>
        )}
        <button className="nav-signout" title={signOutLabel} aria-label={signOutLabel} disabled={leaving} onClick={signOut}>
          <LogOut aria-hidden="true"/><span>{signOutLabel}</span>
        </button>
      </div>
    </nav>
  </>
  return <div className={compact ? 'shell compact' : 'shell'}>
    <aside>{renderNav(true)}</aside>
    <dialog
      ref={drawer}
      className="nav-drawer"
      aria-label="Navigation"
      onClick={e => { if (e.target === drawer.current) drawer.current?.close() }}
    >
      <button className="close" aria-label="Close navigation" onClick={() => drawer.current?.close()}><X/></button>
      {renderNav(false)}
    </dialog>
    <div className="workspace-frame">
      <header>
        <button className="desktop" aria-label="Toggle sidebar" aria-expanded={!compact} onClick={() => setCompact(!compact)}><PanelLeft/></button>
        <button className="mobile" aria-label="Open navigation" onClick={() => drawer.current?.showModal()}><Menu/></button>
        <div className="breadcrumbs">
          <span>{activeWorkspaceLabel ?? t('Staff workspace', 'የሠራተኞች የሥራ ቦታ')}</span>
          <ChevronRight aria-hidden="true" />
          <strong>{title}</strong>
        </div>
        <div className="header-right">
          {workspaceOptions.length > 1 ? (
            <div className="workspace-switcher" ref={switcherRef}>
              <button
                type="button"
                className="status status-trigger"
                aria-haspopup="menu"
                aria-expanded={switcherOpen}
                aria-label={t('Switch workspace', 'የሥራ ቦታ ቀይር')}
                onClick={() => setSwitcherOpen(v => !v)}
              >
                {platform ? <ShieldCheck aria-hidden="true"/> : <Building2 aria-hidden="true"/>}
                <span className="status-name">{activeWorkspaceLabel ?? t('Select workspace', 'የሥራ ቦታ ይምረጡ')}</span>
                {target && <small title={`${roleLabel(target.role, am)} · ${scopeLabel(target)}`}>{roleLabel(target.role, am)} · {scopeLabel(target)}</small>}
                <ChevronDown className={switcherOpen ? 'switcher-chevron open' : 'switcher-chevron'} aria-hidden="true"/>
              </button>
              <AnimatePresence>
                {switcherOpen && (
                  <motion.div
                    className="workspace-menu"
                    role="menu"
                    aria-label={t('Active workspaces', 'ንቁ የሥራ ቦታዎች')}
                    initial={{ opacity: 0, y: -6, scale: 0.97 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -6, scale: 0.97 }}
                    transition={{ type: 'spring', stiffness: 460, damping: 32 }}
                  >
                    <div className="workspace-menu-head">{t('Workspaces & scopes', 'የሥራ ቦታዎች እና ወሰኖች')}</div>
                    {workspaceOptions.map(opt => {
                      const active = opt.id === activeOptionId
                      const requiresStepUp = !active && (opt.kind === 'system_admin' || opt.kind === 'programme_lead')
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          role="menuitemradio"
                          aria-checked={active}
                          data-workspace-id={opt.id}
                          data-org-id={opt.organizationId}
                          className={active ? 'workspace-menu-item active' : 'workspace-menu-item'}
                          onClick={() => requestWorkspaceSwitch(opt)}
                        >
                          <span className="workspace-menu-icon">
                            {opt.kind === 'organization' ? <Building2 aria-hidden="true"/> : <ShieldCheck aria-hidden="true"/>}
                          </span>
                          <span className="workspace-menu-text">
                            <strong>{opt.label}</strong>
                            {opt.sublabel && <small>{opt.sublabel}</small>}
                          </span>
                          {active
                            ? <Check className="workspace-menu-check" aria-hidden="true"/>
                            : requiresStepUp
                              ? <Lock className="workspace-menu-lock" aria-hidden="true"/>
                              : null}
                        </button>
                      )
                    })}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          ) : (
            <div className="status">
              {platform ? <ShieldCheck aria-hidden="true"/> : <Building2 aria-hidden="true"/>}
              {workspaceOptions.length ? activeWorkspaceLabel ?? t('Select workspace', 'የሥራ ቦታ ይምረጡ') : t('No organization linked', 'ድርጅት አልተገናኘም')}
              {target && <small title={scopeLabel(target)}>{scopeLabel(target)}</small>}
            </div>
          )}
          <LanguageSwitcher am={prefs.am} onChange={prefs.language} />
          <ThemeSwitcher />
        </div>
      </header>
      <main>
        <div className="page-head">
          <span className="page-eyebrow">{activeWorkspaceLabel ?? (platform ? platformLabel : t('Workspace', 'የሥራ ቦታ'))}</span>
          <h1>{title}</h1>
        </div>
        {enroll && scopes.some(r => r.role === 'organization_administrator') && <Reminder account={account} start={enroll}/>}
        {enroll && <button className="secondary" onClick={enroll}>{t('Set up authenticator', 'አረጋጋጭ ያዋቅሩ')}</button>}
        {notice && <p role="status">{notice}</p>}
        {programmeLead && programmeIds.length > 1 && <label>
          {t('Programme', 'ፕሮግራም')}
          <select style={{ minHeight: 44, maxWidth: '100%' }} value={programmeId ?? ''}
            onChange={e => refresh('platform:programme_lead:' + e.target.value)}>
            <option value="" disabled>{t('Choose a programme', 'ፕሮግራም ይምረጡ')}</option>
            {programmeIds.map(id => <option key={id} value={id}>{id}</option>)}
          </select>
        </label>}
        <motion.div key={view + ':' + activeOptionId + ':' + programmeId} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={spring}>
        {programmeLead && !programmeId && !['notifications', 'settings'].includes(view) ?
          <p role="status">{t('Select an assigned programme to continue.', 'ለመቀጠል የተመደቡበትን ፕሮግራም ይምረጡ።')}</p> :
          programmeLead && programmeId && view === 'protocols' ? <Suspense fallback={<p role="status">{t('Loading library…', 'መጻሕፍት በመጫን ላይ…')}</p>}>
            <AssessmentLibrary api={api} am={am}/>
          </Suspense> :
          programmeLead && programmeId && view === 'cycles' ? <Suspense fallback={<p role="status">{t('Loading assessment cycles…', 'የምዘና ዙሮችን በመጫን ላይ…')}</p>}>
            <AssessmentCycles api={api} programmeId={programmeId} am={am} onNavigate={open}/>
          </Suspense> :
          view === 'sys_dashboard' && systemAdmin ? <Suspense fallback={<p>{t('Loading executive dashboard…', 'ዳሽቦርድ በመጫን ላይ…')}</p>}>
          <ExecutiveDashboard api={api} onNavigate={open} am={am}/>
        </Suspense> :
          view === 'pl_dashboard' && programmeLead ? <Suspense fallback={<p>{t('Loading programme dashboard…', 'የፕሮግራም ዳሽቦርድ በመጫን ላይ…')}</p>}>
          <ExecutiveDashboard api={api} programmeId={programmeId} programmeMode onNavigate={open} am={am}/>
        </Suspense> :
          view === 'outlook' && systemAdmin ? <Suspense fallback={<p>{t('Loading system outlook…', 'የሲስተም ዕይታ በመጫን ላይ…')}</p>}>
          <SystemOutlook api={api} onNavigate={open} am={am}/>
        </Suspense> :
          view === 'reports' && programmeLead && programmeId ? <Suspense fallback={<p>{t('Loading programme outlook…', 'የፕሮግራም ዕይታ በመጫን ላይ…')}</p>}>
          <div className="segmented" role="group" aria-label={t('Programme Lead report views', 'የፕሮግራም መሪ ሪፖርት ክፍሎች')} style={{ marginBottom: '1rem' }}>
            <button type="button" aria-pressed={plReportTab === 'government'} onClick={() => setPlReportTab('government')}>
              {plReportTab === 'government' && <motion.span layoutId="pl-reports-root-thumb" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} className="segmented-thumb" aria-hidden="true" />}
              {t('Government & Cycle Reports', 'የመንግሥት እና የዙር ሪፖርቶች')}
            </button>
            <button type="button" aria-pressed={plReportTab === 'benchmarks'} onClick={() => setPlReportTab('benchmarks')}>
              {plReportTab === 'benchmarks' && <motion.span layoutId="pl-reports-root-thumb" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} className="segmented-thumb" aria-hidden="true" />}
              {t('Performance Benchmarks', 'የአፈጻጸም ንጽጽሮች')}
            </button>
          </div>
          {plReportTab === 'government'
            ? <ProgrammeRecords api={api} programmeId={programmeId} am={am}/>
            : <SystemOutlook api={api} programmeId={programmeId} programmeMode onNavigate={open} am={am}/>}
        </Suspense> :
          view === 'enrolled_orgs' && programmeLead ? <Suspense fallback={<p>{t('Loading enrolled organizations…', 'የተመዘገቡ ድርጅቶችን በመጫን ላይ…')}</p>}>
          <EnrolledOrganizations api={api} programmeId={programmeId} am={am}/>
        </Suspense> :
          view === 'org_outlook' && administrator && target ? <Suspense fallback={<p>{t('Loading organization outlook…', 'የድርጅት ዕይታ በመጫን ላይ…')}</p>}>
          <SystemOutlook api={api} organizationId={target.organization_id} organizationName={target.organization_name} onNavigate={open} am={am}/>
        </Suspense> :
          view === 'branch_outlook' && branchManager && target ? <Suspense fallback={<p>{t('Loading branch outlook…', 'የቅርንጫፍ ዕይታ በመጫን ላይ…')}</p>}>
          <SystemOutlook api={api} organizationId={target.organization_id} organizationName={target.organization_name} branchId={target.branch_id} branchName={scopeLabel(target)} onNavigate={open} am={am}/>
        </Suspense> :
          view === 'squad_outlook' && headCoach && target ? <Suspense fallback={<p>{t('Loading squad outlook…', 'የቡድን ዕይታ በመጫን ላይ…')}</p>}>
          <SystemOutlook api={api} organizationId={target.organization_id} organizationName={target.organization_name} branchId={target.branch_id} branchName={scopeLabel(target)} teamId={target.team_id} squadMode onNavigate={open} am={am}/>
        </Suspense> :
          view === 'branch_staff' && branchManager && target ? <Suspense fallback={<p>{t('Loading branch staff…', 'የቅርንጫፍ ሠራተኞችን በመጫን ላይ…')}</p>}>
          <BranchStaff api={api} target={target} am={am}/>
        </Suspense> :
          view === 'programmes' && systemAdmin ? <Suspense fallback={<p>{t('Loading programmes…', 'ፕሮግራሞችን በመጫን ላይ…')}</p>}>
          <ProgrammesLeads api={api} am={am}/>
        </Suspense> :
          view === 'escalations' && systemAdmin ? <Suspense fallback={<p>{t('Loading transfer escalations…', 'የዝውውር ጉዳዮችን በመጫን ላይ…')}</p>}>
          <TransferEscalations api={api} am={am}/>
        </Suspense> :
          view === 'users' && systemAdmin ? <Suspense fallback={<p>{t('Loading platform users…', 'ተጠቃሚዎችን በመጫን ላይ…')}</p>}>
          <PlatformUsers api={api} manageLeads={() => open('programmes')} am={am}/>
        </Suspense> :
          view === 'audit' && systemAdmin ? <Suspense fallback={<p>{t('Loading audit logs…', 'የኦዲት መዝገቦችን በመጫን ላይ…')}</p>}>
          <AuditLogs api={api} am={am}/>
        </Suspense> :
          view === 'org_audit' && administrator && target ? <Suspense fallback={<p>{t('Loading organization audit logs…', 'የድርጅት ኦዲት መዝገቦችን በመጫን ላይ…')}</p>}>
          <AuditLogs api={api} organizationId={target.organization_id} am={am}/>
        </Suspense> :
          view === 'health' && systemAdmin ? <Suspense fallback={<p>{t('Loading system health…', 'የሲስተም ጤናን በመጫን ላይ…')}</p>}>
          <SystemHealth api={api} am={am}/>
        </Suspense> :
          view === 'dashboard' && scopes.length > 0 ? <Suspense fallback={<p>{t('Loading dashboard…', 'ዳሽቦርድ በመጫን ላይ…')}</p>}>
          <Dashboard api={api} organizationId={org} storageKey={layoutKey} scopes={scopes} target={target} open={open} am={am}/>
        </Suspense> :
          view === 'athletes' && (can('register_athletes') || branchManager || headCoach || performanceCoach) && target ? <Suspense fallback={<p>{t('Loading athletes…', 'አትሌቶች በመጫን ላይ…')}</p>}>
          <Athletes api={api} account={account} target={target} canRegister={Boolean(can('register_athletes') || administrator)} am={am} ethiopic={prefs.ethiopic}/>
        </Suspense> :
          view === 'protocols' && target ? <Suspense fallback={<p>{t('Loading protocol library…', 'የፕሮቶኮል ቤተ-መጻሕፍት በመጫን ላይ…')}</p>}>
          <ProtocolLibrary api={api} account={account} target={target} readOnly={branchManager || performanceCoach} am={am}/>
        </Suspense> :
          view === 'org_cycles' && target ? <Suspense fallback={<p role="status">{t('Loading cycle requirements…', 'የዙር መስፈርቶች በመጫን ላይ…')}</p>}>
          <OrgCycles
            api={api}
            target={target}
            cycleId={selectedCycleId}
            am={am}
            onBack={() => open('notifications')}
            onOpenEvents={cycle => {
              setEventCycleId(cycle.cycle_id)
              open('events')
            }}
          />
        </Suspense> :
          view === 'events' && target ? <Suspense fallback={<p>{t('Loading assessment events…', 'የምዘና ክስተቶች በመጫን ላይ…')}</p>}>
          <AssessmentEvents api={api} account={account} target={target} initialCycleId={eventCycleId} am={am}/>
        </Suspense> :
          view === 'development' && target ? <Suspense fallback={<p>{t('Loading development & recovery…', 'እድገት እና ማገገሚያ በመጫን ላይ…')}</p>}>
          <DevelopmentPlan api={api} target={target} am={am}/>
        </Suspense> :
          view === 'reports' && target && (administrator || headCoach) ? <Suspense fallback={<p>{t('Loading reports & exports…', 'ሪፖርቶች እና መላኪያዎች በመጫን ላይ…')}</p>}>
          <ReportTemplates api={api} target={target} am={am}/>
        </Suspense> :
          view === 'staff_invites' && manager && target ? <Suspense fallback={<p>{t('Loading staff & invitations…', 'ሠራተኞች እና ግብዣዎች በመጫን ላይ…')}</p>}>
          <StaffInvitations api={api} account={account} target={target} am={am} initialTab={staffTab}/>
        </Suspense> :
          view === 'setup' && administrator && target ? <Suspense fallback={<p>{t('Loading setup…', 'ማዋቀሪያ በመጫን ላይ…')}</p>}>
          <Setup api={api} organizationId={org} storageKey={'ams:setup:' + account + ':' + org} name={target.organization_name} am={prefs.am} exit={() => open('dashboard')} onOpenEvents={() => open('events')}/>
        </Suspense> :
          view === 'retention' && systemAdmin ? <p role="status">{t('Retention requests require an organization workspace.', 'የማቆያ ጥያቄዎች የድርጅት የሥራ ቦታ ይፈልጋሉ።')}</p> :
          view === 'retention' && administrator && target ? <Suspense fallback={<p>{t('Loading retention & deletion…', 'ማቆየት እና ስረዛ በመጫን ላይ…')}</p>}>
          <RetentionDeletion api={api} target={target} am={am}/>
        </Suspense> :
          view === 'organizations' && systemAdmin ? <Suspense fallback={<p>{t('Loading organizations…', 'ድርጅቶች በመጫን ላይ…')}</p>}><Organizations api={api} am={am}/></Suspense> :
          view === 'identity' && systemAdmin ? <Suspense fallback={<p>{t('Loading identity resolution…', 'የማንነት ውሳኔ በመጫን ላይ…')}</p>}><IdentityResolution api={api} am={am}/></Suspense> :
          view === 'notifications' ? <Suspense fallback={<p role="status">{t('Loading notifications…', 'ማሳወቂያዎች በመጫን ላይ…')}</p>}>
            {noticeError && <p role="alert">{t('Could not mark this notice as read.', 'ማሳወቂያውን እንደተነበበ ምልክት ማድረግ አልተቻለም።')}</p>}
            <Notifications api={api} account={account} items={items} read={read} connected={!!target && noticeConnected}
              mark={markNotice} open={item => { void openNotice(item) }} am={am}/>
          </Suspense> :
          view === 'settings' ? <Suspense fallback={<p>{t('Loading settings…', 'ቅንብሮች በመጫን ላይ…')}</p>}>
            <Settings
              api={api}
              account={account}
              email={email}
              roles={roles}
              programmeId={programmeLead ? programmeId : undefined}
              target={target}
              scopes={scopes}
              walkthroughRole={walkthroughRole}
              prefs={prefs}
              enroll={enroll}
              signOut={signOut}
              leaving={leaving}
              openView={open}
              replayWalkthrough={walkthroughRole ? () => setWalkthroughOpen(true) : undefined}
            />
          </Suspense> :
          view === 'accept' && !platform ? <Accept api={api} finished={finish} am={am}/> :
          workspaceOptions.length ? <section className="hero-card">
          {target ? <>
            <div className="workspace-summary">
              <div>
                <h2>{target.organization_name}</h2>
                <p>{roleLabel(target.role, am)} · {scopeLabel(target)}</p>
              </div>
              <span className="pill pill-accent">{am ? `${target.actions.length} የተፈቀዱ ተግባራት` : `${target.actions.length} permitted ${target.actions.length === 1 ? 'action' : 'actions'}`}</span>
            </div>
            {view ? <div className="callout">{actions.find(([id]) => id === view)?.[1]} · {t('No assigned events.', 'የተመደቡ ክስተቶች የሉም።')}</div>
              : <>
                <p>{can('entry') || can('finalize') ? t('Choose a task from the navigation menu.', 'ከጎን ዝርዝሩ ውስጥ ተግባር ይምረጡ።') : t('No assessment actions assigned in this scope.', 'በዚህ ወሰን ውስጥ የተመደበ የምዘና ተግባር የለም።')}</p>
                <div className="quick-cards">
                  {actions.filter(([id]) => id in descriptions).map(([id, label]) => {
                    const Icon = actionIcons[id] ?? ClipboardList
                    return <button key={id} className="quick-card" onClick={() => open(id)}>
                      <div className="quick-card-top">
                        <span className="icon-tile"><Icon/></span>
                        <ChevronRight aria-hidden="true" />
                      </div>
                      <strong>{label}</strong>
                      <span>{descriptions[id]}</span>
                    </button>
                  })}
                </div>
              </>}
          </> : <p>{t('Choose a workspace and assignment scope to continue.', 'ለመቀጠል የሥራ ቦታ እና የምደባ ወሰን ይምረጡ።')}</p>}
        </section> : <>
          <p>{t('Manage testing sessions and record athlete performance.', 'ምዘናዎችን ያስተዳድሩ፣ የአትሌቶችንም ውጤት ይመዝግቡ።')}</p>
          <section className="empty">
            <svg aria-hidden="true" viewBox="0 0 200 150" width="180">
              <ellipse cx="100" cy="87" rx="95" ry="48" fill="var(--surface-muted)"/>
              <g transform="rotate(-8 98 72)" stroke="var(--ink)" strokeWidth="2.5">
                <rect x="57" y="19" width="83" height="109" rx="9" fill="var(--surface-muted)"/>
                <rect x="64" y="26" width="69" height="95" rx="5" fill="var(--surface)"/>
                <rect x="81" y="12" width="35" height="20" rx="5" fill="var(--ink)"/>
                <path d="M76 51h45M76 66h45M76 81h23M76 96h17" strokeLinecap="round"/>
              </g>
              <g fill="var(--surface)" stroke="var(--ink)" strokeWidth="3.5" strokeLinecap="round">
                <path d="M136 73v9m-5-9h10m14 15 6-6"/>
                <circle cx="136" cy="108" r="26"/><path d="M136 93v15l11 6" fill="none"/>
              </g>
            </svg>
            <h2>{t('Connect to your organization', 'ከድርጅትዎ ጋር ይገናኙ')}</h2>
            <p>{t('Your assigned assessment events will appear here once you have workspace access.', 'መዳረሻ ሲያገኙ የተመደቡባቸው ምዘናዎች እዚህ ይታያሉ።')}</p>
            <button className="primary" onClick={() => open('accept')}>{t('How to get access', 'መዳረሻ እንዴት ይገኛል?')} <ArrowRight/></button>
          </section>
        </>}
        </motion.div>
      </main>
    </div>
    <StepUpModal
      target={stepUpTarget}
      requireAdminKey={stepUpTarget?.kind === 'system_admin' && !adminKeyVerified}
      totpFactorId={totpFactorId}
      api={api}
      am={am}
      onClose={() => setStepUpTarget(null)}
      onVerified={(opt, keyVerified) => {
        if (keyVerified) markAdminKeyVerified()
        commitWorkspaceSwitch(opt)
      }}
    />
    {walkthroughRole && (
      <WalkthroughModal
        open={walkthroughOpen}
        role={walkthroughRole}
        roleTitle={roleLabel(walkthroughRole, am)}
        availableViews={actions.map(([id]) => id)}
        am={am}
        onClose={closeWalkthrough}
        onOpenView={open}
      />
    )}
  </div>
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <MotionConfig reducedMotion="user">
      <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
        <Access>{staff => <App {...staff}/>}</Access>
      </ThemeProvider>
    </MotionConfig>
  </ErrorBoundary>
)

if (typeof window !== 'undefined' && 'serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => undefined)
  })
}
