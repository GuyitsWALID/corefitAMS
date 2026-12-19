import { keyFor, loadLayout } from './layout'
import { notices } from './notice-source'
import { history, type Notice } from './notices'
import { usePreferences } from './preferences'
import { Invitations, Accept } from './invitations'
import { Reminder } from './security'
import { Access, type Staff } from './access'
import WalkthroughModal, { hasSeenWalkthrough, markWalkthroughSeen, type WalkthroughRole } from './walkthrough'
import { lazy, Suspense, useEffect, useRef, useState, type ComponentType } from 'react'
import { createRoot } from 'react-dom/client'
import { MotionConfig, motion } from 'motion/react'
import { ThemeProvider } from 'next-themes'
import {
  ClipboardList, Compass, Menu, X, PanelLeft, Building2, ChevronRight, ArrowRight,
  LayoutDashboard, Timer, ClipboardCheck, Bell, KeyRound, SlidersHorizontal, MailPlus, Users, ShieldCheck, LogOut, UserRoundPlus, Fingerprint, BookMarked, CalendarClock, TrendingUp, BarChart3, Archive, Settings as SettingsIcon,
  Sparkles, ArrowRightLeft, FileText, HeartPulse, Layers
} from 'lucide-react'
import '@fontsource-variable/geist/index.css'
import { LanguageSwitcher } from '@/components/ui/language-switcher'
import { ThemeSwitcher } from '@/components/ui/theme-switcher-1'
import { roleLabel } from './i18n'
import './style.css'
import { available, scopeLabel, type WorkspaceAssignment } from './workspace'

const actionIcons: Record<string, ComponentType> = {
  dashboard: LayoutDashboard,
  sys_dashboard: LayoutDashboard,
  pl_dashboard: LayoutDashboard,
  outlook: Sparkles,
  pl_outlook: Sparkles,
  org_outlook: Sparkles,
  enrolled_orgs: Building2,
  athletes: UserRoundPlus,
  protocols: BookMarked,
  events: CalendarClock,
  development: TrendingUp,
  reports: BarChart3,
  entry: Timer,
  finalize: ClipboardCheck,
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
  manage: MailPlus,
  staff: Users,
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
const ProgrammeReports = lazy(() => import('./programme-reports'))
const RetentionDeletion = lazy(() => import('./retention-deletion'))
const StaffEditor = lazy(() => import('./staff'))
const Setup = lazy(() => import('./setup'))
const Organizations = lazy(() => import('./organizations'))
const IdentityResolution = lazy(() => import('./identity-resolution'))
const Notifications = lazy(() => import('./notifications'))
const Settings = lazy(() => import('./settings'))
const ExecutiveDashboard = lazy(() => import('./executive-dashboard'))
const SystemOutlook = lazy(() => import('./system-outlook'))
const EnrolledOrganizations = lazy(() => import('./enrolled-organizations'))
const ProgrammesLeads = lazy(() => import('./platform-ops').then(m => ({ default: m.ProgrammesLeads })))
const TransferEscalations = lazy(() => import('./platform-ops').then(m => ({ default: m.TransferEscalations })))
const PlatformUsers = lazy(() => import('./platform-ops').then(m => ({ default: m.PlatformUsers })))
const AuditLogs = lazy(() => import('./platform-ops').then(m => ({ default: m.AuditLogs })))
const SystemHealth = lazy(() => import('./platform-ops').then(m => ({ default: m.SystemHealth })))

function App({ account, email, context, signOut, leaving, roles, api, finish, notice, destination, read, mark, selected, refresh, enroll }: Staff) {
  const prefs = usePreferences(account)
  const { t, am } = prefs
  const rows = context.assignments
  const organizations = new Map(rows.map(row => [row.organization_id, row.organization_name]))
  const hasSystemAdminRole = roles.some(role => role.role === 'system_administrator')
  const hasProgrammeLeadRole = roles.some(role => role.role === 'programme_lead')
  const platformLabel = hasSystemAdminRole
    ? t('System Admin Workspace', 'የሲስተም አስተዳዳሪ የሥራ ቦታ')
    : hasProgrammeLeadRole
      ? t('Programme Lead Workspace', 'የፕሮግራም መሪ የሥራ ቦታ')
      : t('Core Fit platform', 'Core Fit መድረክ')
  if (roles.length) organizations.set('platform', platformLabel)
  const current = rows.find(row => row.assignment_id === selected)
  const org = current?.organization_id ?? (selected === 'platform' && roles.length ? 'platform'
    : !selected && organizations.size === 1 ? [...organizations.keys()][0] : '')
  const scopes = rows.filter(row => row.organization_id === org)
  const target = current ?? (scopes.length === 1 ? scopes[0] : undefined)
  const can = (action: string) => target && available(rows, target, action)
  const platform = org === 'platform'
  const systemAdmin = platform && hasSystemAdminRole
  const programmeLead = platform && !hasSystemAdminRole && hasProgrammeLeadRole
  const programmeId = roles.find(role => role.role === 'programme_lead')?.programme_id ?? null
  const platformTarget: WorkspaceAssignment = {
    assignment_id: 'platform',
    organization_id: '00000000-0000-0000-0000-000000000000',
    organization_name: platformLabel,
    role: systemAdmin ? 'system_administrator' : 'programme_lead',
    branch_id: null,
    site_id: null,
    team_id: null,
    actions: [],
  }
  const activeTarget = target ?? (platform ? platformTarget : undefined)

  const [liveNotices, setLiveNotices] = useState<Notice[] | null>(null)
  const [noticeConnected, setNoticeConnected] = useState(notices !== undefined)
  useEffect(() => {
    let active = true
    async function loadNotices() {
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
  function markNotice(id: string) {
    mark(id)
    setLiveNotices(curr => curr ? curr.map(n => n.id === id ? { ...n, read_at: n.read_at ?? new Date().toISOString() } : n) : curr)
    void api.rpc('staff_notice_command', { payload: { operation: 'mark_read', notice_id: id } }).then(res => {
      if (!res.error && res.data && typeof (res.data as { read_at?: string }).read_at === 'string') {
        const readAt = (res.data as { read_at: string }).read_at
        setLiveNotices(curr => curr ? curr.map(n => n.id === id ? { ...n, read_at: readAt } : n) : curr)
      }
    })
  }
  async function openNotice(item: Notice) {
    await api.rpc('staff_notice_command', { payload: { operation: 'open_link', notice_id: item.id } })
    refresh(item.assignment_id, item)
  }

  const role = target?.role
  const administrator = !platform && role === 'organization_administrator'
  const branchManager = !platform && role === 'branch_manager'
  const headCoach = !platform && role === 'head_coach'
  const performanceCoach = !platform && !!target && !administrator && !branchManager && !headCoach
  const manager = administrator && !!target?.actions.includes('manage_invitations')

  const layoutKey = keyFor(account, org)
  function initialPage() {
    if (systemAdmin) return 'sys_dashboard'
    if (programmeLead) return 'pl_dashboard'
    if (!scopes.length) return ''
    const landing = loadLayout(layoutKey).landing
    return ['dashboard', 'notifications'].includes(landing) ? landing : ''
  }
  const [view, setView] = useState<string>(destination?.required_action === 'manage_invitations'
    ? 'manage' : destination?.required_action ?? initialPage())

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
      ['pl_outlook', t('Programme Outlook & Talent ID', 'የፕሮግራም ዕይታ እና ተሰጥኦ')],
      ['protocols', t('Protocol library', 'የፕሮቶኮል ቤተ-መጻሕፍት')],
      ['reports', t('Programme reports', 'የፕሮግራም ሪፖርቶች')],
      ['enrolled_orgs', t('Enrolled Organizations', 'የተመዘገቡ ድርጅቶች')],
      ['notifications', t('Notifications', 'ማሳወቂያዎች')],
      ['settings', t('Settings', 'ቅንብሮች')],
    )
  } else {
    if (scopes.length) actions.push(['dashboard', t('Dashboard', 'ዳሽቦርድ')])
    if (administrator) actions.push(['org_outlook', t('Org Outlook & Talent ID', 'የድርጅት ዕይታ እና ተሰጥኦ')])
    if (can('register_athletes') || branchManager) actions.push(['athletes', t('Athletes', 'አትሌቶች')])
    if (administrator || headCoach || performanceCoach) actions.push(['protocols', t('Protocol library', 'የፕሮቶኮል ቤተ-መጻሕፍት')])
    if (can('entry') || can('finalize') || branchManager) actions.push(['events', t('Events & capture', 'ክስተቶች እና ምዝገባ')])
    if (administrator || branchManager || headCoach || performanceCoach) actions.push(['development', t('Development & recovery', 'እድገት እና ማገገሚያ')])
    if (administrator || headCoach) actions.push(['reports', t('Programme reports', 'የፕሮግራም ሪፖርቶች')])
    if (can('entry')) actions.push(['entry', t('Record attempts', 'ሙከራዎችን መዝግብ')])
    if (can('finalize')) actions.push(['finalize', t('Finalize results', 'ውጤቶችን አጠናቅቅ')])
    if (administrator) actions.push(['setup', t('Organization setup', 'የድርጅት ማዋቀር')], ['org_audit', t('Audit Logs', 'የኦዲት መዝገቦች')], ['retention', t('Retention & deletion', 'ማቆየት እና ስረዛ')])
    if (manager) actions.push(['manage', t('Invitations', 'ግብዣዎች')], ['staff', t('Staff assignments', 'የሠራተኞች ምደባ')])
    actions.push(['notifications', t('Notifications', 'ማሳወቂያዎች')])
    actions.push(['settings', t('Settings', 'ቅንብሮች')])
    actions.push(['accept', t('Join workspace', 'የሥራ ቦታ ተቀላቀል')])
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
    if (!walkthroughRole) {
      setWalkthroughOpen(false)
      return
    }
    if (!hasSeenWalkthrough(account, walkthroughRole)) {
      setWalkthroughOpen(true)
    }
  }, [account, walkthroughRole])

  function closeWalkthrough() {
    if (walkthroughRole) markWalkthroughSeen(account, walkthroughRole)
    setWalkthroughOpen(false)
  }

  const open = (id: string) => {
    setView(id)
    drawer.current?.close()
  }
  const [compact, setCompact] = useState(false)
  const drawer = useRef<HTMLDialogElement>(null)
  const title = view ? actions.find(([id]) => id === view)?.[1] ?? t('Assessments', 'ምዘናዎች')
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
      items: actions.filter(([id]) => ['pl_dashboard', 'pl_outlook'].includes(id))
    },
    {
      label: t('Programme Management', 'የፕሮግራም አስተዳደር'),
      items: actions.filter(([id]) => ['protocols', 'reports', 'enrolled_orgs'].includes(id))
    },
    {
      label: t('Account', 'መለያ'),
      items: actions.filter(([id]) => ['notifications', 'settings'].includes(id))
    }
  ].filter(g => g.items.length > 0) : [
    {
      label: t('Workspace', 'የሥራ ቦታ'),
      items: actions.filter(([id]) => ['dashboard', 'org_outlook', 'athletes', 'protocols', 'events', 'development', 'reports', 'entry', 'finalize'].includes(id))
    },
    {
      label: t('Management', 'አስተዳደር'),
      items: actions.filter(([id]) => ['setup', 'org_audit', 'retention', 'manage', 'staff'].includes(id))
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
      {!platform && <>
        <div className="nav-group-label">{t('Overview', 'አጠቃላይ')}</div>
        <button title={t('Assessments', 'ምዘናዎች')} aria-label={t('Assessments', 'ምዘናዎች')} aria-current={!view ? 'page' : undefined} onClick={() => open('')}>
          {animated && !view && <motion.span layoutId="sidebar-active-pill" transition={spring} className="nav-pill" aria-hidden="true" />}
          <ClipboardList/><span>{t('Assessments', 'ምዘናዎች')}</span>
        </button>
      </>}
      {navGroups.map(group => <div key={group.label}>
        <div className="nav-group-label">{group.label}</div>
        {group.items.map(([action, label]) => {
          const Icon = actionIcons[action] ?? ClipboardList
          const active = action === view
          return <button key={action} aria-label={label} title={label}
            aria-current={active ? 'page' : undefined} onClick={() => open(action)}>
            {animated && active && <motion.span layoutId="sidebar-active-pill" transition={spring} className="nav-pill" aria-hidden="true" />}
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
    <dialog ref={drawer} aria-label="Navigation">
      <button className="close" aria-label="Close navigation" onClick={() => drawer.current?.close()}><X/></button>
      {renderNav(false)}
    </dialog>
    <div className="workspace-frame">
      <header>
        <button className="desktop" aria-label="Toggle sidebar" aria-expanded={!compact} onClick={() => setCompact(!compact)}><PanelLeft/></button>
        <button className="mobile" aria-label="Open navigation" onClick={() => drawer.current?.showModal()}><Menu/></button>
        <div className="breadcrumbs">
          <span>{organizations.get(org) ?? t('Staff workspace', 'የሠራተኞች የሥራ ቦታ')}</span>
          <ChevronRight aria-hidden="true" />
          <strong>{title}</strong>
        </div>
        <div className="header-right">
          <div className="status">{platform ? <ShieldCheck/> : <Building2/>}{organizations.size ? organizations.get(org) ?? t('Select workspace', 'የሥራ ቦታ ይምረጡ') : t('No organization linked', 'ድርጅት አልተገናኘም')}{target && <small title={scopeLabel(target)}>{scopeLabel(target)}</small>}</div>
          <LanguageSwitcher am={prefs.am} onChange={prefs.language} />
          <ThemeSwitcher />
        </div>
      </header>
      <main>
        <div className="page-head">
          <span className="page-eyebrow">{organizations.get(org) ?? (platform ? platformLabel : t('Workspace', 'የሥራ ቦታ'))}</span>
          <h1>{title}</h1>
        </div>
        <div className="switchers">
          {organizations.size > 1 && <label>{t('Workspace', 'የሥራ ቦታ')}<select aria-label={t('Workspace', 'የሥራ ቦታ')} value={org} onChange={event => {
            const id = event.target.value
            refresh(id === 'platform' ? id : rows.find(row => row.organization_id === id)?.assignment_id)
          }}>
            <option disabled value="">{t('Select workspace', 'የሥራ ቦታ ይምረጡ')}</option>
            {[...organizations].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select></label>}
          {scopes.length > 1 && <label>{t('Assignment scope', 'የምደባ ወሰን')}<select aria-label={t('Assignment scope', 'የምደባ ወሰን')} value={target?.assignment_id ?? ''}
            onChange={e => refresh(e.target.value)}>
            <option disabled value="">{t('Select scope', 'ወሰን ይምረጡ')}</option>
            {scopes.map(row => <option key={row.assignment_id} value={row.assignment_id}>
              {roleLabel(row.role, am)} · {scopeLabel(row)}
            </option>)}
          </select></label>}
        </div>
        {enroll && scopes.some(r => r.role === 'organization_administrator') && <Reminder account={account} start={enroll}/>}
        {enroll && <button className="secondary" onClick={enroll}>{t('Set up authenticator', 'አረጋጋጭ ያዋቅሩ')}</button>}
        {notice && <p role="status">{notice}</p>}
        <motion.div key={view + ':' + org} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={spring}>
        {view === 'sys_dashboard' && systemAdmin ? <Suspense fallback={<p>{t('Loading executive dashboard…', 'ዳሽቦርድ በመጫን ላይ…')}</p>}>
          <ExecutiveDashboard api={api} onNavigate={open} am={am}/>
        </Suspense> :
          view === 'pl_dashboard' && programmeLead ? <Suspense fallback={<p>{t('Loading programme dashboard…', 'የፕሮግራም ዳሽቦርድ በመጫን ላይ…')}</p>}>
          <ExecutiveDashboard api={api} programmeId={programmeId} programmeMode onNavigate={open} am={am}/>
        </Suspense> :
          view === 'outlook' && systemAdmin ? <Suspense fallback={<p>{t('Loading system outlook…', 'የሲስተም ዕይታ በመጫን ላይ…')}</p>}>
          <SystemOutlook api={api} am={am}/>
        </Suspense> :
          view === 'pl_outlook' && programmeLead ? <Suspense fallback={<p>{t('Loading programme outlook…', 'የፕሮግራም ዕይታ በመጫን ላይ…')}</p>}>
          <SystemOutlook api={api} programmeId={programmeId} programmeMode am={am}/>
        </Suspense> :
          view === 'enrolled_orgs' && programmeLead ? <Suspense fallback={<p>{t('Loading enrolled organizations…', 'የተመዘገቡ ድርጅቶችን በመጫን ላይ…')}</p>}>
          <EnrolledOrganizations api={api} programmeId={programmeId} am={am}/>
        </Suspense> :
          view === 'org_outlook' && administrator && target ? <Suspense fallback={<p>{t('Loading organization outlook…', 'የድርጅት ዕይታ በመጫን ላይ…')}</p>}>
          <SystemOutlook api={api} organizationId={target.organization_id} organizationName={target.organization_name} am={am}/>
        </Suspense> :
          view === 'programmes' && systemAdmin ? <Suspense fallback={<p>{t('Loading programmes…', 'ፕሮግራሞችን በመጫን ላይ…')}</p>}>
          <ProgrammesLeads api={api} onNavigate={open} am={am}/>
        </Suspense> :
          view === 'escalations' && systemAdmin ? <Suspense fallback={<p>{t('Loading transfer escalations…', 'የዝውውር ጉዳዮችን በመጫን ላይ…')}</p>}>
          <TransferEscalations api={api} am={am}/>
        </Suspense> :
          view === 'users' && systemAdmin ? <Suspense fallback={<p>{t('Loading platform users…', 'ተጠቃሚዎችን በመጫን ላይ…')}</p>}>
          <PlatformUsers api={api} am={am}/>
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
          view === 'athletes' && (can('register_athletes') || branchManager) && target ? <Suspense fallback={<p>{t('Loading athletes…', 'አትሌቶች በመጫን ላይ…')}</p>}>
          <Athletes api={api} account={account} target={target} am={am} ethiopic={prefs.ethiopic}/>
        </Suspense> :
          view === 'protocols' && activeTarget && !branchManager ? <Suspense fallback={<p>{t('Loading protocol library…', 'የፕሮቶኮል ቤተ-መጻሕፍት በመጫን ላይ…')}</p>}>
          <ProtocolLibrary api={api} account={account} target={activeTarget} am={am}/>
        </Suspense> :
          view === 'events' && target ? <Suspense fallback={<p>{t('Loading assessment events…', 'የምዘና ክስተቶች በመጫን ላይ…')}</p>}>
          <AssessmentEvents api={api} account={account} target={target} am={am}/>
        </Suspense> :
          view === 'development' && target ? <Suspense fallback={<p>{t('Loading development & recovery…', 'እድገት እና ማገገሚያ በመጫን ላይ…')}</p>}>
          <DevelopmentPlan api={api} target={target} am={am}/>
        </Suspense> :
          view === 'reports' && activeTarget && (systemAdmin || programmeLead || administrator || headCoach) ? <Suspense fallback={<p>{t('Loading programme reports…', 'የፕሮግራም ሪፖርቶች በመጫን ላይ…')}</p>}>
          <ProgrammeReports api={api} target={activeTarget} am={am}/>
        </Suspense> :
          view === 'staff' && manager && target ? <Suspense fallback={<p>{t('Loading staff…', 'የሠራተኞች ምደባ በመጫን ላይ…')}</p>}>
          <StaffEditor api={api} account={account} target={target} am={am}/>
        </Suspense> :
          view === 'setup' && administrator && target ? <Suspense fallback={<p>{t('Loading setup…', 'ማዋቀሪያ በመጫን ላይ…')}</p>}>
          <Setup api={api} organizationId={org} storageKey={'ams:setup:' + account + ':' + org} name={target.organization_name} am={prefs.am} exit={() => open('')}/>
        </Suspense> :
          view === 'retention' && (administrator || systemAdmin) && activeTarget ? <Suspense fallback={<p>{t('Loading retention & deletion…', 'ማቆየት እና ስረዛ በመጫን ላይ…')}</p>}>
          <RetentionDeletion api={api} target={activeTarget} am={am}/>
        </Suspense> :
          view === 'organizations' && systemAdmin ? <Suspense fallback={<p>{t('Loading organizations…', 'ድርጅቶች በመጫን ላይ…')}</p>}><Organizations api={api} am={am}/></Suspense> :
          view === 'identity' && systemAdmin ? <Suspense fallback={<p>{t('Loading identity resolution…', 'የማንነት ውሳኔ በመጫን ላይ…')}</p>}><IdentityResolution api={api} am={am}/></Suspense> :
          view === 'notifications' ? <Suspense fallback={<p role="status">{t('Loading notifications…', 'ማሳወቂያዎች በመጫን ላይ…')}</p>}>
            <Notifications api={api} account={account} items={items} read={read} connected={noticeConnected}
              mark={markNotice} open={item => { void openNotice(item) }} am={am}/>
          </Suspense> :
          view === 'settings' ? <Suspense fallback={<p>{t('Loading settings…', 'ቅንብሮች በመጫን ላይ…')}</p>}>
            <Settings
              api={api}
              account={account}
              email={email}
              roles={roles}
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
          view === 'manage' && manager && target ? <Invitations api={api} target={target} am={am}/> :
          organizations.size ? <section className="hero-card">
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
    {walkthroughRole && (
      <WalkthroughModal
        open={walkthroughOpen}
        role={walkthroughRole}
        roleTitle={roleLabel(walkthroughRole, am)}
        am={am}
        onClose={closeWalkthrough}
        onOpenView={open}
      />
    )}
  </div>
}

createRoot(document.getElementById('root')!).render(
  <MotionConfig reducedMotion="user">
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
      <Access>{staff => <App {...staff}/>}</Access>
    </ThemeProvider>
  </MotionConfig>
)
