import { lazy, Suspense, useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { AnimatePresence, motion } from 'motion/react'
import { ArrowUp, ArrowDown, CalendarDays, ClipboardCheck, ChartColumn, Users, History, Zap, SlidersHorizontal, X } from 'lucide-react'
import { defaults, library, loadLayout, scopeKey, widgets, type Layout, type Widget } from './layout'
import { roleLabel, tr } from './i18n'
import { scopeLabel, type WorkspaceAssignment } from './workspace'
import './dashboard.css'

const ExecutiveDashboard = lazy(() => import('./executive-dashboard'))

const icons = { calendar: CalendarDays, pending: ClipboardCheck, coverage: ChartColumn, overview: Users, activity: History, shortcuts: Zap }
const widgetTitlesAm: Record<Widget, string> = {
  calendar: 'የምዘና ቀን መቁጠሪያ',
  pending: 'በመጠባበቅ ላይ ያሉ ተግባራት',
  coverage: 'የምዘና ሽፋን',
  overview: 'የአትሌቶች አጠቃላይ እይታ',
  activity: 'የቅርብ ጊዜ እንቅስቃሴ',
  shortcuts: 'ፈጣን ተግባራት'
}
const emptyEn: Record<Widget, string> = {
  calendar: 'No upcoming events scheduled in this reporting window.',
  pending: 'All pending tasks and approvals are up to date.',
  coverage: 'No completed assessments recorded for this period yet.',
  overview: 'No athlete records loaded for the selected scope.',
  activity: 'No recent activity in this assignment scope.',
  shortcuts: 'Choose an available task to get started.'
}
const emptyAm: Record<Widget, string> = {
  calendar: 'በዚህ የሪፖርት ጊዜ ውስጥ የታቀዱ ክስተቶች የሉም።',
  pending: 'ሁሉም በመጠባበቅ ላይ ያሉ ተግባራት እና ፈቃዶች ተጠናቀዋል።',
  coverage: 'ለዚህ ጊዜ የተጠናቀቁ ምዘናዎች ገና አልተመዘገቡም።',
  overview: 'ለተመረጠው ወሰን የአትሌቶች መረጃ አልተጫነም።',
  activity: 'በዚህ የምደባ ወሰን ውስጥ የቅርብ ጊዜ እንቅስቃሴ የለም።',
  shortcuts: 'ለመጀመር የሚገኝ ተግባር ይምረጡ።'
}
const periodLabel = (p: string, am: boolean) => !am ? p : p === '7 days' ? '7 ቀናት' : p === '30 days' ? '30 ቀናት' : '90 ቀናት'
const spring = { type: 'spring' as const, bounce: 0, duration: 0.35 }

const isWidget = (value: string): value is Widget => Object.hasOwn(widgets, value)

interface PreferencesSnapshot {
  widget_order?: string[]
  hidden_widgets?: string[]
  wide_widgets?: string[]
  reporting_period?: string
  scope_selection_required?: boolean
}

export default function Dashboard({ api, organizationId, storageKey, scopes, target, open, am = false }: {
  api: SupabaseClient
  organizationId: string
  storageKey: string
  scopes: WorkspaceAssignment[]
  target?: WorkspaceAssignment
  open: (id: string) => void
  am?: boolean
}) {
  const t = tr(am)
  const [layout, setLayout] = useState(() => loadLayout(storageKey))
  const [editing, edit] = useState(false)
  const [feedback, report] = useState('')
  const [scopeRequired, setScopeRequired] = useState(false)
  const [activeEnrolments, setActiveEnrolments] = useState<number | null>(null)

  useEffect(() => {
    let active = true
    async function hydrate() {
      const res = await api.rpc('workspace_preferences_command', {
        payload: { operation: 'get_preferences', workspace_key: organizationId }
      })
      if (!active || res.error || !res.data) return
      const snap = res.data as PreferencesSnapshot
      setScopeRequired(Boolean(snap.scope_selection_required))
      setLayout(current => {
        const next: Layout = {
          ...current,
          order: Array.isArray(snap.widget_order) && snap.widget_order.length
            ? snap.widget_order.filter(isWidget)
            : current.order,
          hidden: Array.isArray(snap.hidden_widgets)
            ? snap.hidden_widgets.filter(isWidget)
            : current.hidden,
          wide: Array.isArray(snap.wide_widgets)
            ? snap.wide_widgets.filter(isWidget)
            : current.wide,
          period: snap.reporting_period && ['7 days', '30 days', '90 days'].includes(snap.reporting_period)
            ? snap.reporting_period
            : current.period
        }
        try { localStorage.setItem(storageKey, JSON.stringify(next)) } catch { /* local cache optional */ }
        return next
      })
    }
    void hydrate()
    return () => { active = false }
  }, [api, organizationId, storageKey])

  const row = scopeRequired ? undefined : (layout.scope ? scopes.find(r => scopeKey(r) === layout.scope) : target)
  const permitted = library(row)
  const order = [...new Set([...layout.order, ...permitted])].filter(id => permitted.includes(id))
  const shown = order.filter(id => !layout.hidden.includes(id))
  const links = [
    ['entry', t('Record attempts', 'ሙከራዎችን መዝግብ')],
    ['finalize', t('Finalize results', 'ውጤቶችን አጠናቅቅ')]
  ].filter(([id]) => row?.actions.includes(id))
  if (row?.role === 'organization_administrator' && row.actions.includes('manage_invitations')) links.push(['manage', t('Invitations', 'ግብዣዎች')])
  const wTitle = (id: Widget) => am ? widgetTitlesAm[id] : widgets[id]

  const primaryWidget = shown[0]
  const rowBranchId = row?.branch_id ?? null
  const rowTeamId = row?.team_id ?? null

  useEffect(() => {
    if (!row || !primaryWidget) {
      setActiveEnrolments(null)
      return
    }
    let active = true
    async function query() {
      const res = await api.rpc('workspace_preferences_command', {
        payload: {
          operation: 'query_widget',
          workspace_key: organizationId,
          widget: primaryWidget,
          branch_id: rowBranchId,
          team_id: rowTeamId
        }
      })
      if (!active) return
      if (res.error) {
        if (res.error.message === 'scope_unavailable') setScopeRequired(true)
        return
      }
      if (typeof res.data?.active_enrolments === 'number') {
        setActiveEnrolments(res.data.active_enrolments)
      }
    }
    void query()
    return () => { active = false }
  }, [api, organizationId, primaryWidget, row, rowBranchId, rowTeamId])

  function save(next: Layout) {
    setLayout(next)
    setScopeRequired(false)
    try {
      localStorage.setItem(storageKey, JSON.stringify(next))
    } catch { /* local cache optional */ }
    const selectedRow = next.scope ? scopes.find(r => scopeKey(r) === next.scope) : target
    const allowedWidgets = library(selectedRow)
    const nextOrder = [...new Set([...next.order, ...allowedWidgets])].filter(id => allowedWidgets.includes(id))
    const nextHidden = next.hidden.filter(id => allowedWidgets.includes(id))
    const nextWide = next.wide.filter(id => allowedWidgets.includes(id))
    void api.rpc('workspace_preferences_command', {
      payload: {
        operation: 'save_preferences',
        workspace_key: organizationId,
        widget_order: nextOrder,
        hidden_widgets: nextHidden,
        wide_widgets: nextWide,
        preferred_branch_id: selectedRow?.branch_id ?? null,
        preferred_team_id: selectedRow?.team_id ?? null,
        reporting_period: next.period,
        landing_page: 'dashboard'
      }
    }).then(res => {
      if (res.error) {
        report(t('Saved on this device.', 'በዚህ መሣሪያ ላይ ተቀምጧል።'))
      } else {
        report(t('Preferences saved.', 'ምርጫዎች ተቀምጠዋል።'))
      }
    })
  }

  function reset() {
    const next = defaults()
    setLayout(next)
    setScopeRequired(false)
    try {
      localStorage.setItem(storageKey, JSON.stringify(next))
    } catch { /* local cache optional */ }
    void api.rpc('workspace_preferences_command', {
      payload: {
        operation: 'reset_preferences',
        workspace_key: organizationId
      }
    }).then(() => {
      report(t('Reset to role defaults.', 'ወደ ነባሪ ሚና ተመልሷል።'))
    })
  }

  function move(index: number, offset: number) {
    const next = [...order]
    next.splice(index + offset, 0, ...next.splice(index, 1))
    save({ ...layout, order: next })
  }
  function toggle(key: 'wide' | 'hidden', id: Widget) {
    const list = layout[key]
    save({ ...layout, [key]: list.includes(id) ? list.filter(item => item !== id) : [...list, id] })
  }
  return <div className="dashboard">
    <div className="dash-head">
      <div>
        <h2>{scopes[0].organization_name}</h2>
        <p>{row ? scopeLabel(row) : t('Choose an available scope', 'የሚገኝ ወሰን ይምረጡ')} · {periodLabel(layout.period, am)}</p>
      </div>
      <button className="primary" aria-expanded={editing} onClick={() => edit(!editing)}>
        <SlidersHorizontal aria-hidden="true" />
        {t('Customize dashboard', 'ዳሽቦርድ አስተካክል')}
      </button>
    </div>

    <div className="kpi-strip">
      <div className="kpi-tile">
        <span>{t('Active scope', 'ንቁ ወሰን')}</span>
        <strong>{row ? scopeLabel(row) : t('Unavailable', 'አይገኝም')}</strong>
      </div>
      <div className="kpi-tile">
        <span>{t('Reporting period', 'የሪፖርት ጊዜ')}</span>
        <strong>{periodLabel(layout.period, am)}</strong>
      </div>
      <div className="kpi-tile">
        <span>{t('Visible widgets', 'የሚታዩ ዊጀቶች')}</span>
        <strong>{shown.length} / {order.length}</strong>
      </div>
      <div className="kpi-tile">
        <span>{t('Role', 'ሚና')}</span>
        <strong>{row ? roleLabel(row.role, am) : '—'}</strong>
      </div>
    </div>

    {(scopeRequired || (layout.scope && !row)) && <div className="callout" role="alert">{t('Your saved scope is unavailable. Choose another scope to show widgets.', 'የተቀመጠው ወሰን አይገኝም። ዊጀቶችን ለማየት ሌላ ወሰን ይምረጡ።')}</div>}

    {row?.role === 'organization_administrator' && (
      <Suspense fallback={null}>
        <ExecutiveDashboard api={api} organizationId={organizationId} organizationName={scopes[0].organization_name} onNavigate={open} am={am} />
      </Suspense>
    )}

    <AnimatePresence>
      {editing && <>
        <motion.div
          className="sheet-scrim"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          onClick={() => edit(false)}
        />
        <motion.section
          className="sheet-panel"
          aria-label={t('Dashboard preferences', 'የዳሽቦርድ ምርጫዎች')}
          initial={{ x: '100%' }}
          animate={{ x: 0 }}
          exit={{ x: '100%' }}
          transition={spring}
        >
          <div className="sheet-header">
            <div>
              <h2>{t('Dashboard preferences', 'የዳሽቦርድ ምርጫዎች')}</h2>
              <p>{t('Reorder, resize, or hide widgets for this workspace.', 'ለዚህ የሥራ ቦታ ዊጀቶችን ይደርድሩ፣ መጠን ይቀይሩ ወይም ይደብቁ።')}</p>
            </div>
            <button className="secondary" onClick={() => edit(false)} aria-label={t('Done', 'ተጠናቋል')}><X aria-hidden="true"/>{t('Done', 'ተጠናቋል')}</button>
          </div>
          <div className="sheet-controls">
            <label>{t('Preferred scope', 'ተመራጭ ወሰን')}<select aria-label={t('Preferred scope', 'ተመራጭ ወሰን')} value={layout.scope}
              onChange={e => save({ ...layout, scope: e.target.value })}>
              <option value="">{t('Use active assignment', 'ንቁ ምደባን ተጠቀም')}</option>
              {layout.scope && !row && <option disabled value={layout.scope}>{t('Unavailable', 'አይገኝም')}</option>}
              {scopes.map(item => <option key={item.assignment_id} value={scopeKey(item)}>{scopeLabel(item)} · {roleLabel(item.role, am)}</option>)}
            </select></label>
            <label>{t('Reporting period', 'የሪፖርት ጊዜ')}<select aria-label={t('Reporting period', 'የሪፖርት ጊዜ')} value={layout.period} onChange={e => save({ ...layout, period: e.target.value })}>
              {['7 days', '30 days', '90 days'].map(p => <option key={p} value={p}>{periodLabel(p, am)}</option>)}
            </select></label>
            <label>{t('Landing page', 'መነሻ ገጽ')}<select aria-label={t('Landing page', 'መነሻ ገጽ')} value={layout.landing} onChange={e => save({ ...layout, landing: e.target.value })}>
              <option value="">{t('Assessments', 'ምዘናዎች')}</option>
              <option value="dashboard">{t('Dashboard', 'ዳሽቦርድ')}</option>
              <option value="notifications">{t('Notifications', 'ማሳወቂያዎች')}</option>
            </select></label>
          </div>
          <h3 className="sheet-section-title">{t('Widget library', 'የዊጀት ቤተ-መጻሕፍት')}</h3>
          <div className="widget-list">
            {order.map((id, index) => <div className="widget-row" key={id}>
              <label className="check"><input type="checkbox" checked={!layout.hidden.includes(id)} onChange={() => toggle('hidden', id)}/>{wTitle(id)}</label>
              <div className="actions">
                <button className="secondary" aria-pressed={layout.wide.includes(id)} aria-label={'Full width ' + widgets[id]} onClick={() => toggle('wide', id)}>{t('Full width', 'ሙሉ ስፋት')}</button>
                <button className="secondary" aria-label={'Move up ' + widgets[id]} disabled={index === 0} onClick={() => move(index, -1)}><ArrowUp/></button>
                <button className="secondary" aria-label={'Move down ' + widgets[id]} disabled={index === order.length - 1} onClick={() => move(index, 1)}><ArrowDown/></button>
              </div>
            </div>)}
          </div>
          <div className="sheet-footer">
            <button className="secondary" onClick={reset}>{t('Reset to role defaults', 'ወደ ነባሪ ሚና መልስ')}</button>
            <p role="status">{feedback}</p>
          </div>
        </motion.section>
      </>}
    </AnimatePresence>

    <div className="widget-grid">
      {shown.map(id => {
        const Icon = icons[id]
        return <motion.section layout transition={spring} key={id} className={layout.wide.includes(id) ? 'wide' : ''}>
          <div className="widget-card-head">
            <span className="icon-tile"><Icon/></span>
            <div>
              <h3>{wTitle(id)}</h3>
              <small>{row ? scopeLabel(row) : t('Scope', 'ወሰን')} · {periodLabel(layout.period, am)}</small>
            </div>
          </div>
          <div className="widget-body">
            {id === 'shortcuts' && row === target && links.length ? <div className="actions">
              {links.map(([action, label]) =>
                <button className="secondary" key={action} onClick={() => open(action)}>{label}</button>)}
            </div>
              : id === 'overview' && activeEnrolments !== null && activeEnrolments > 0
                ? <p>{am ? `ንቁ ምዝገባዎች: ${activeEnrolments}` : `Active enrolments in scope: ${activeEnrolments}`}</p>
                : <p>{id === 'shortcuts' && row !== target ? t('Select this assignment in the header to use shortcuts.', 'ፈጣን ተግባራትን ለመጠቀም ይህን ምደባ ከላይ ይምረጡ።') : (am ? emptyAm[id] : emptyEn[id])}</p>}
          </div>
        </motion.section>
      })}
    </div>
    {row && !shown.length && <div className="callout">{order.length ? t('All widgets are hidden.', 'ሁሉም ዊጀቶች ተደብቀዋል።') : t('No widgets available for this assignment.', 'ለዚህ ምደባ የሚገኙ ዊጀቶች የሉም።')}</div>}
  </div>
}
