import { keyFor, loadLayout } from './layout'
import { notices } from './notice-source'
import { history } from './notices'
import { Preferences, usePreferences } from './preferences'
import { Invitations, Accept } from './invitations'
import { Reminder } from './security'
import { Access, type Staff } from './access'
import { lazy, Suspense, useRef, useState, type ComponentType } from 'react'
import { createRoot } from 'react-dom/client'
import { MotionConfig, motion } from 'motion/react'
import { ThemeProvider } from 'next-themes'
import {
  ClipboardList, BookOpen, Menu, X, PanelLeft, Building2, ChevronDown, ChevronRight, ArrowRight,
  LayoutDashboard, Timer, ClipboardCheck, Bell, KeyRound, SlidersHorizontal, MailPlus, Users, ShieldCheck
} from 'lucide-react'
import '@fontsource-variable/geist/index.css'
import { LanguageSwitcher } from '@/components/ui/language-switcher'
import { ThemeSwitcher } from '@/components/ui/theme-switcher-1'
import './style.css'
import { available, scopeLabel } from './workspace'

const actionIcons: Record<string, ComponentType> = {
  dashboard: LayoutDashboard,
  entry: Timer,
  finalize: ClipboardCheck,
  organizations: Building2,
  notifications: Bell,
  accept: KeyRound,
  setup: SlidersHorizontal,
  manage: MailPlus,
  staff: Users,
}
const actionDescriptions: Record<string, string> = {
  dashboard: 'View widgets, metrics, and customize your workspace layout.',
  entry: 'Open assigned stations and record athlete attempts.',
  finalize: 'Review completed stations and finalize event results.',
  setup: 'Configure default locations, sports, and organization readiness.',
  manage: 'Issue, resend, and track staff workspace invitations.',
  staff: 'Manage branch, site, team scopes, and role permissions.',
  notifications: 'Review unread alerts and manage notification preferences.',
}

const Dashboard = lazy(() => import('./dashboard'))
const StaffEditor = lazy(() => import('./staff'))
const Setup = lazy(() => import('./setup'))
const Organizations = lazy(() => import('./organizations'))
const Notifications = lazy(() => import('./notifications'))

const guide = [
  ['Request workspace access', 'Ask your organization administrator for an invitation using your staff email. If your invitation has expired, ask for a new one.'],
  ['Prepare an event', 'Confirm the team, venue, published protocol and assigned station with the event lead. Check availability before testing.'],
  ['Use a phone at the station', 'Open this page in your phone browser. Where supported, choose Install app or Add to Home Screen in the browser menu. Installation is optional.'],
]

function App({ account, context, controls, roles, api, finish, notice, destination, read, mark, selected, refresh, enroll }: Staff) {
  const rows = context.assignments
  const organizations = new Map(rows.map(row => [row.organization_id, row.organization_name]))
  if (roles.length) organizations.set('platform', 'Core Fit platform')
  const current = rows.find(row => row.assignment_id === selected)
  const org = current?.organization_id ?? (selected === 'platform' && roles.length ? 'platform'
    : !selected && organizations.size === 1 ? [...organizations.keys()][0] : '')
  const scopes = rows.filter(row => row.organization_id === org)
  const target = current ?? (scopes.length === 1 ? scopes[0] : undefined)
  const can = (action: string) => target && available(rows, target, action)
  const platform = org === 'platform'
  const items = history(notices ?? [], account, target)
  const unread = items.filter(item => !item.read_at && !read.has(item.id)).length
  const systemAdmin = platform && roles.some(role=>role.role==='system_administrator')
  const layoutKey = keyFor(account,org)
  const [view, setView] = useState<string>(destination?.required_action === 'manage_invitations'
    ? 'manage' : destination?.required_action ?? initialPage())
  function initialPage() {
    if (!scopes.length) return ''
    const landing = loadLayout(layoutKey).landing
    return ['dashboard','notifications'].includes(landing) ? landing : ''
  }
  const actions = [['entry','Record attempts'],['finalize','Finalize results']].filter(([action]) => can(action))
  if (scopes.length) actions.unshift(['dashboard','Dashboard'])
  if (systemAdmin) actions.push(['organizations','Organizations'])
  actions.push(['notifications','Notifications'])
  actions.push(['accept','Join workspace'])
  const administrator = target?.role === 'organization_administrator'
  if (administrator) actions.push(['setup','Organization setup'])
  const manager = target?.role === 'organization_administrator' && target.actions.includes('manage_invitations')
  if (manager) actions.push(['manage','Invitations'],['staff','Staff assignments'])
  const open = (id: string) => { setView(id); show(false) }
  const prefs = usePreferences(account)
  const { t } = prefs
  const [compact, setCompact] = useState(false)
  const [help, setHelp] = useState(false)
  const drawer = useRef<HTMLDialogElement>(null)
  const title = !help && view ? actions.find(([id]) => id===view)?.[1] : !help && platform ? 'Platform workspace' : help ? t('Getting started','መጀመሪያ መመሪያ') : t('Assessments','ምዘናዎች')
  const show = (guideOpen: boolean) => {
    setHelp(guideOpen)
    drawer.current?.close()
  }
  const spring = { type: 'spring' as const, bounce: 0, duration: 0.35 }
  const navGroups = [
    {
      label: 'Workspace',
      items: actions.filter(([id]) => ['dashboard', 'entry', 'finalize', 'organizations'].includes(id))
    },
    {
      label: 'Management',
      items: actions.filter(([id]) => ['setup', 'manage', 'staff'].includes(id))
    },
    {
      label: 'Account',
      items: actions.filter(([id]) => ['notifications', 'accept'].includes(id))
    }
  ].filter(g => g.items.length > 0)

  const renderNav = (animated: boolean) => <>
    <div className="brand"><img alt="" width="30" height="30" src="/corefit-192.png" /><span>Core Fit <small>AMS</small></span></div>
    <nav aria-label="Staff">
      <div className="nav-group-label">Overview</div>
      <button title={platform ? 'Platform workspace' : 'Assessments'} aria-label={platform ? 'Platform workspace' : t('Assessments','ምዘናዎች')} aria-current={!help && !view ? 'page' : undefined} onClick={() => open('')}>
        {animated && !help && !view && <motion.span layoutId="sidebar-active-pill" transition={spring} className="nav-pill" aria-hidden="true" />}
        {platform ? <ShieldCheck/> : <ClipboardList/>}<span>{platform ? 'Platform workspace' : t('Assessments','ምዘናዎች')}</span>
      </button>
      <button title="Getting started" aria-label={t('Getting started','መጀመሪያ መመሪያ')} aria-current={help ? 'page' : undefined} onClick={() => show(true)}>
        {animated && help && <motion.span layoutId="sidebar-active-pill" transition={spring} className="nav-pill" aria-hidden="true" />}
        <BookOpen/><span>{t('Getting started','መጀመሪያ መመሪያ')}</span>
      </button>
      {navGroups.map(group => <div key={group.label}>
        <div className="nav-group-label">{group.label}</div>
        {group.items.map(([action,label]) => {
          const Icon = actionIcons[action] ?? ClipboardList
          const active = !help && action===view
          return <button key={action} aria-label={label} title={label}
            aria-current={active ? 'page' : undefined} onClick={() => open(action)}>
            {animated && active && <motion.span layoutId="sidebar-active-pill" transition={spring} className="nav-pill" aria-hidden="true" />}
            <Icon/><span>{label}</span>{action==='notifications' && unread>0 && <span className="nav-badge" aria-hidden="true">{unread}</span>}
          </button>
        })}
      </div>)}
      {controls}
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
          <span>{organizations.get(org) ?? t('Staff workspace','የሠራተኞች የሥራ ቦታ')}</span>
          <ChevronRight aria-hidden="true" />
          <strong>{title}</strong>
        </div>
        <div className="header-right">
          <div className="status"><Building2/>{organizations.size ? organizations.get(org) ?? 'Select workspace' : t('No organization linked','ድርጅት አልተገናኘም')}{target && <small title={scopeLabel(target)}>{scopeLabel(target)}</small>}</div>
          <LanguageSwitcher am={prefs.am} onChange={prefs.language} />
          <ThemeSwitcher />
        </div>
      </header>
      <main>
        <div className="page-head">
          <span className="page-eyebrow">{organizations.get(org) ?? (platform ? 'Core Fit platform' : 'Workspace')}</span>
          <h1>{title}</h1>
        </div>
        <div className="switchers">
          {organizations.size > 1 && <label>Workspace<select aria-label="Workspace" value={org} onChange={event => {
            const id = event.target.value
            refresh(id === 'platform' ? id : rows.find(row => row.organization_id === id)?.assignment_id)
          }}>
            <option disabled value="">Select workspace</option>
            {[...organizations].map(([id,name]) => <option key={id} value={id}>{name}</option>)}
          </select></label>}
          {scopes.length > 1 && <label>Assignment scope<select aria-label="Assignment scope" value={target?.assignment_id ?? ''}
            onChange={e => refresh(e.target.value)}>
            <option disabled value="">Select scope</option>
            {scopes.map(row => <option key={row.assignment_id} value={row.assignment_id}>
              {row.role.replaceAll('_',' ')} · {scopeLabel(row)}
            </option>)}
          </select></label>}
        </div>
        {enroll && scopes.some(r => r.role === 'organization_administrator') && <Reminder account={account} start={enroll}/>}
        {enroll && <button className="secondary" onClick={enroll}>Set up authenticator</button>}
        {notice && <p role="status">{notice}</p>}
        <motion.div key={String(help) + ':' + view + ':' + org} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={spring}>
        {!help && view==='dashboard' && scopes.length>0 ? <Suspense fallback={<p>Loading dashboard…</p>}>
          <Dashboard storageKey={layoutKey} scopes={scopes} target={target} open={open}/>
        </Suspense> :
          !help && view==='staff' && manager && target ? <Suspense fallback={<p>Loading staff…</p>}>
          <StaffEditor account={account} target={target}/>
        </Suspense> :
          !help && view==='setup' && administrator && target ? <Suspense fallback={<p>Loading setup…</p>}>
          <Setup storageKey={'ams:setup:'+account+':'+org} name={target.organization_name} am={prefs.am} exit={()=>open('')}/>
        </Suspense> :
          !help && view==='organizations' && systemAdmin ? <Suspense fallback={<p>Loading organizations…</p>}><Organizations/></Suspense> :
          !help && view==='notifications' ? <Suspense fallback={<p role="status">Loading notifications…</p>}>
          <Notifications account={account} items={items} read={read} connected={notices !== undefined}
            mark={mark} open={item=>refresh(item.assignment_id,item)}/>
        </Suspense> :
          !help && view==='accept' ? <Accept api={api} finished={finish}/> :
          !help && view==='manage' && manager && target ? <Invitations api={api} target={target}/> :
          help ? <div className="split-layout"><Preferences prefs={prefs}/><section className="guide" aria-label="Coach guide">
          {(prefs.am ? [
            ['መዳረሻ ይጠይቁ','የሥራ ኢሜይልዎን በመጠቀም ከድርጅትዎ አስተዳዳሪ ግብዣ ይጠይቁ።'],
            ['ዝግጅት ያድርጉ','ቡድኑን፣ ቦታውንና የምዘና ሂደቱን ያረጋግጡ።'],
            ['ስልክ ይጠቀሙ','ይህንን ገጽ በስልክዎ አሳሽ ይክፈቱ። መጫን አማራጭ ነው።']
          ] : guide).map(([label, text], i) => <details key={label} open={i === 0}>
            <summary>{label}<ChevronDown/></summary><p>{text}</p>
          </details>)}
        </section></div> : platform ? <section className="panel">
          <h2>Platform access</h2>
          <p>Authorized roles for the Core Fit platform workspace.</p>
          {roles.map((role,i) => <div className="row-card" key={i}>
            <strong>{role.role === 'programme_lead' ? 'Programme Lead' : 'System Administrator'} {role.programme_id}</strong>
          </div>)}
        </section> : organizations.size ? <section className="hero-card">
          {target ? <>
            <div className="workspace-summary">
              <div>
                <h2>{target.organization_name}</h2>
                <p>{target.role.replaceAll('_',' ')} · {scopeLabel(target)}</p>
              </div>
              <span className="pill pill-accent">{target.actions.length} permitted {target.actions.length === 1 ? 'action' : 'actions'}</span>
            </div>
            {view ? <div className="callout">{actions.find(([id]) => id === view)?.[1]} · No assigned events.</div>
              : <>
                <p>{can('entry') || can('finalize') ? 'Choose a task from the navigation menu.' : 'No assessment actions assigned in this scope.'}</p>
                <div className="quick-cards">
                  {actions.filter(([id]) => id in actionDescriptions).map(([id, label]) => {
                    const Icon = actionIcons[id] ?? ClipboardList
                    return <button key={id} className="quick-card" onClick={() => open(id)}>
                      <div className="quick-card-top">
                        <span className="icon-tile"><Icon/></span>
                        <ChevronRight aria-hidden="true" />
                      </div>
                      <strong>{label}</strong>
                      <span>{actionDescriptions[id]}</span>
                    </button>
                  })}
                </div>
              </>}
          </> : <p>Choose a workspace and assignment scope to continue.</p>}
        </section> : <>
          <p>{t('Manage testing sessions and record athlete performance.','ምዘናዎችን ያስተዳድሩ፣ የአትሌቶችንም ውጤት ይመዝግቡ።')}</p>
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
            <h2>{t('Connect to your organization','ከድርጅትዎ ጋር ይገናኙ')}</h2>
            <p>{t('Your assigned assessment events will appear here once you have workspace access.','መዳረሻ ሲያገኙ የተመደቡባቸው ምዘናዎች እዚህ ይታያሉ።')}</p>
            <button className="primary" onClick={() => show(true)}>{t('How to get access','መዳረሻ እንዴት ይገኛል?')} <ArrowRight/></button>
          </section>
        </>}
        </motion.div>
      </main>
    </div>
  </div>
}

createRoot(document.getElementById('root')!).render(
  <MotionConfig reducedMotion="user">
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
      <Access>{staff => <App {...staff}/>}</Access>
    </ThemeProvider>
  </MotionConfig>
)
