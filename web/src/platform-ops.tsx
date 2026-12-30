import { ReadProblem, readProblem, type Problem } from './programme-records'
import { lazy, Suspense, useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  Activity, AlertTriangle, ArrowRightLeft,
  CheckCircle2, Clock, FileText, HeartPulse, ShieldCheck, Users
} from 'lucide-react'
import { Sparkline } from './analytics-charts'
import { humanizeError, humanizeSlug, roleLabel, statusLabel, tr } from './i18n'

const ReleaseReadiness = lazy(() => import('./release-readiness'))

export interface ProgrammeRow {
  programme_id: string
  name: string
  active: boolean
  enrolled_organizations: number
  leads: Array<{ user_id: string; email: string; display_name?: string }>
}

export function ProgrammesLeads({
  api,
  am,
}: {
  api?: SupabaseClient
  am: boolean
}) {
  const t = tr(am)
  const [loading, setLoading] = useState(Boolean(api))
  const [programmes, setProgrammes] = useState<ProgrammeRow[]>([])
  const [leadEmail, setLeadEmail] = useState('')
  const [selectedProgramme, setSelectedProgramme] = useState('')
  const [status, setStatus] = useState('')

  const [revision, reload] = useState(0)
  const [problem, setProblem] = useState<Problem | null>(null)
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    if (!api) return
    let active = true
    setLoading(true)
    setProblem(null)
    setProgrammes([])
    void api.rpc('platform_user_command', { p_action: 'list_programmes_and_leads', p_payload: {} }).then(res => {
      if (!active) return
      setLoading(false)
      const issue = readProblem(res)
      if (issue) return setProblem(issue)
      if (!Array.isArray(res.data.programmes)) return setProblem('failed')
      const rows: ProgrammeRow[] = res.data.programmes.filter((row: ProgrammeRow) => row.active)
      setProgrammes(rows)
      setSelectedProgramme(previous => rows.some(row => row.programme_id === previous)
        ? previous : rows.length === 1 ? rows[0].programme_id : '')
    })
    return () => { active = false }
  }, [api, revision])

  async function assignLead(e: React.FormEvent) {
    e.preventDefault()
    if (!api || !leadEmail.trim() || !selectedProgramme) return
    setStatus('')
    setSaving(true)
    const res = await api.rpc('platform_user_command', {
      p_action: 'assign_programme_lead',
      p_payload: { programme_id: selectedProgramme, email: leadEmail.trim() },
    })
    setSaving(false)
    if (res.error || res.data?.granted !== true || res.data.programme_id !== selectedProgramme ||
        res.data.role !== 'programme_lead' || !res.data.assignment_id || !res.data.user_id) {
      setStatus(t('Could not assign Programme Lead. Check email and try again.', 'የፕሮግራም መሪን መመደብ አልተቻለም።'))
      return
    }
    setLeadEmail('')
    setStatus(t('Programme Lead assigned and logged.', 'የፕሮግራም መሪ ተመድቧል።'))
    reload(n => n + 1)
  }

  async function removeLead(programmeId: string, userId: string) {
    if (!api) return
    setStatus('')
    setSaving(true)
    const res = await api.rpc('platform_user_command', {
      p_action: 'remove_programme_lead',
      p_payload: { programme_id: programmeId, user_id: userId },
    })
    setSaving(false)
    if (res.error || res.data?.revoked !== true || res.data.programme_id !== programmeId ||
        res.data.role !== 'programme_lead' || res.data.user_id !== userId) {
      setStatus(t('Could not remove this assignment.', 'ምደባውን ማስወገድ አልተቻለም።'))
    } else {
      setStatus(t('Programme Lead assignment removed.', 'የፕሮግራም መሪ ምደባ ተወግዷል።'))
      reload(n => n + 1)
    }
  }

  return (
    <div className="split-layout">
      <section className="panel">
        <div className="row-card-head">
          <h2>{t('Programmes & Enrolled Organizations', 'ፕሮግራሞች እና የተመዘገቡ ድርጅቶች')}</h2>
          <span className="pill pill-accent">{programmes.length}</span>
        </div>
        {loading && <p role="status">{t('Loading programmes…', 'ፕሮግራሞችን በመጫን ላይ…')}</p>}
        {problem ? <ReadProblem problem={problem} am={am}/> : !loading && !programmes.length ? (
          <p>{t('No active programmes returned yet.', 'ንቁ ፕሮግራሞች ገና አልተመለሱም።')}</p>
        ) : programmes.map(p => (
          <article className="row-card" key={p.programme_id}>
            <div className="row-card-head">
              <strong>{p.name}</strong>
              <span className="pill">{p.enrolled_organizations} {t('organizations', 'ድርጅቶች')}</span>
            </div>
            <p>{t('Assigned Programme Leads', 'የተመደቡ የፕሮግራም መሪዎች')}: {p.leads.length || 0}</p>
            {p.leads.map(lead => (
              <div className="row-card-head" key={lead.user_id} style={{ marginTop: '0.375rem' }}>
                <span>{lead.display_name ? `${lead.display_name} (${lead.email})` : lead.email}</span>
                <button type="button" className="secondary" disabled={saving || loading} onClick={() => void removeLead(p.programme_id, lead.user_id)}>
                  {t('Remove lead', 'መሪን አስወግድ')}
                </button>
              </div>
            ))}
          </article>
        ))}
      </section>

      <section className="panel">
        <h2>{t('Assign Programme Lead', 'የፕሮግራም መሪ መድብ')}</h2>
        <form className="setup-step" onSubmit={assignLead}>
          <label>{t('Programme', 'ፕሮግራም')}
            <select disabled={saving || loading} value={selectedProgramme} onChange={e => setSelectedProgramme(e.target.value)}>
              {programmes.length > 1 && <option value="" disabled>{t('Choose a programme', 'ፕሮግራም ይምረጡ')}</option>}
              {!programmes.length && <option value="">{t('No programmes available', 'ምንም ፕሮግራም የለም')}</option>}
              {programmes.map(p => <option key={p.programme_id} value={p.programme_id}>{p.name}</option>)}
            </select>
          </label>
          <label>{t('Staff email', 'የሠራተኛ ኢሜይል')}
            <input type="email" required disabled={saving} value={leadEmail} onChange={e => setLeadEmail(e.target.value)} placeholder="lead@corefit.et" />
          </label>
          <div className="actions">
            <button type="submit" className="primary" disabled={saving || loading || !!problem || !selectedProgramme}>{t('Assign Programme Lead', 'የፕሮግራም መሪ መድብ')}</button>
          </div>
          {status && <p role="status">{status}</p>}
        </form>

      </section>
    </div>
  )
}

interface EscalationRow {
  transfer_id: string
  athlete_label: string
  from_org: string
  to_org: string
  hours_pending: number
  state: 'overdue_72h' | 'disputed' | 'resolved' | string
  reason?: string
}

export function TransferEscalations({ api, am }: { api?: SupabaseClient; am: boolean }) {
  const t = tr(am)
  const [loading, setLoading] = useState(Boolean(api))
  const [rows, setRows] = useState<EscalationRow[]>([])
  const [status, setStatus] = useState('')
  const [errorMsg, setErrorMsg] = useState('')
  const [reloadTick, setReloadTick] = useState(0)
  const [busyId, setBusyId] = useState<string | null>(null)

  useEffect(() => {
    if (!api) return
    let active = true
    setLoading(true)
    setErrorMsg('')
    void api.rpc('transfer_command', {
      payload: { operation: 'list_escalations' },
    }).then(res => {
      if (!active) return
      setLoading(false)
      if (res.error) {
        setRows([])
        setErrorMsg(humanizeError(
          res.error,
          am,
          t('Could not load transfer escalations. Verify two-factor System Administrator access and try again.', 'የዝውውር ጉዳዮችን መጫን አልተቻለም። የሲስተም አስተዳዳሪ ባለሁለት ደረጃ ማረጋገጫን አረጋግጠው እንደገና ይሞክሩ።')
        ))
        return
      }
      if (res.data && typeof res.data === 'object') {
        const list = (res.data as { escalations?: EscalationRow[] }).escalations
        if (Array.isArray(list)) setRows(list)
      }
    })
    return () => { active = false }
  }, [api, reloadTick])

  async function resolve(row: EscalationRow, decision: 'approve_transfer' | 'dispute_transfer') {
    if (!api) return
    setErrorMsg('')
    setStatus('')
    setBusyId(row.transfer_id)
    try {
      const payload: Record<string, unknown> = {
        operation: decision,
        transfer_id: row.transfer_id,
        request_id: crypto.randomUUID(),
      }
      if (decision === 'dispute_transfer') {
        payload.reason = row.reason?.trim() || 'Escalated transfer held under System Administrator dispute review'
      }
      const res = await api.rpc('transfer_command', { payload })
      if (res.error) {
        setErrorMsg(humanizeError(
          res.error,
          am,
          t('Could not update escalated transfer. Check access and try again.', 'የዘገየውን ዝውውር ማዘመን አልተቻለም። ፈቃድን አረጋግጠው እንደገና ይሞክሩ።')
        ))
        return
      }
      const returnedStatus = (res.data && typeof res.data === 'object' && typeof (res.data as { status?: unknown }).status === 'string')
        ? (res.data as { status: string }).status
        : (decision === 'approve_transfer' ? 'approved' : 'disputed')
      const nextState = returnedStatus === 'approved' ? 'resolved' : returnedStatus
      setRows(list => list.map(r => r.transfer_id !== row.transfer_id ? r : { ...r, state: nextState }))
      setStatus(decision === 'approve_transfer'
        ? t('Escalated transfer approved with audit record.', 'የዘገየው ዝውውር ከኦዲት ጋር ጸድቋል።')
        : t('Escalated transfer held under dispute.', 'የዘገየው ዝውውር በክርክር ላይ ተይዟል።'))
    } finally {
      setBusyId(null)
    }
  }

  return (
    <section className="panel">
      <div className="row-card-head">
        <h2><ArrowRightLeft aria-hidden="true" /> {t('72h Overdue & Disputed Transfer Escalations', 'ከ72 ሰዓት በላይ የዘገዩ እና አከራካሪ ዝውውሮች')}</h2>
        <span className="pill">{rows.filter(r => r.state !== 'resolved').length} {t('open', 'ክፍት')}</span>
      </div>
      <p>{t('Transfers exceeding the 72-hour response window or flagged as disputed appear here for System Administrator resolution.', 'ከ72 ሰዓት በላይ ምላሽ ያላገኙ ወይም አከራካሪ የሆኑ ዝውውሮች ለሲስተም አስተዳዳሪ ውሳኔ እዚህ ይታያሉ።')}</p>
      {loading && <p role="status">{t('Loading transfer escalations…', 'የዝውውር ጉዳዮችን በመጫን ላይ…')}</p>}
      {errorMsg && (
        <div className="callout" role="alert">
          <span>{errorMsg}</span>
          <div className="actions" style={{ marginTop: '0.5rem' }}>
            <button type="button" className="secondary" style={{ minHeight: 44 }} onClick={() => setReloadTick(n => n + 1)}>
              {t('Retry', 'እንደገና ሞክር')}
            </button>
          </div>
        </div>
      )}
      {status && <p role="status">{status}</p>}
      {!loading && !errorMsg && !rows.length ? (
        <div className="callout">
          <CheckCircle2 aria-hidden="true" /> {t('No overdue (>72h) or disputed transfers right now.', 'በአሁኑ ጊዜ ከ72 ሰዓት በላይ የዘገየ ወይም አከራካሪ ዝውውር የለም።')}
        </div>
      ) : rows.map(row => (
        <article className="row-card" key={row.transfer_id}>
          <div className="row-card-head">
            <strong>{row.athlete_label} · {row.from_org} → {row.to_org}</strong>
            <span className={row.state === 'resolved' ? 'pill pill-accent' : 'pill'}>
              {row.state === 'resolved' ? t('Resolved', 'ተወስኗል') : `${row.hours_pending}h · ${statusLabel(row.state, am)}`}
            </span>
          </div>
          {row.reason && <p>{row.reason}</p>}
          {row.state !== 'resolved' && (
            <div className="actions">
              <button type="button" className="primary" disabled={busyId === row.transfer_id} onClick={() => void resolve(row, 'approve_transfer')}>
                {t('Approve transfer', 'ዝውውር አጽድቅ')}
              </button>
              <button type="button" className="secondary" disabled={busyId === row.transfer_id} onClick={() => void resolve(row, 'dispute_transfer')}>
                {t('Hold as disputed', 'በክርክር ያዝ')}
              </button>
            </div>
          )}
        </article>
      ))}
    </section>
  )
}

interface PlatformDirectoryUser {
  user_id: string
  email: string
  display_name?: string
  organization_name?: string
  roles?: string[]
  platform_roles?: Array<{ assignment_id?: string; role: string; programme_id?: string | null }>
  org_assignments?: Array<{ organization_name?: string; role: string }>
  mfa_enabled?: boolean
  mfa_enrolled?: boolean
  active?: boolean
}

function userRoles(u: PlatformDirectoryUser): string[] {
  if (Array.isArray(u.roles) && u.roles.length) return u.roles
  const p = Array.isArray(u.platform_roles) ? u.platform_roles.map(r => r.role) : []
  const o = Array.isArray(u.org_assignments) ? u.org_assignments.map(r => r.role) : []
  return [...new Set([...p, ...o])]
}

function userMfa(u: PlatformDirectoryUser): boolean {
  return Boolean(u.mfa_enrolled ?? u.mfa_enabled)
}

function userOrgName(u: PlatformDirectoryUser, fallback: string): string {
  if (u.organization_name) return u.organization_name
  const firstOrg = u.org_assignments?.find(a => a.organization_name)?.organization_name
  return firstOrg ?? fallback
}

export function PlatformUsers({ api, am, manageLeads }: { api?: SupabaseClient; am: boolean; manageLeads: () => void }) {
  const t = tr(am)
  const [loading, setLoading] = useState(Boolean(api))
  const [users, setUsers] = useState<PlatformDirectoryUser[]>([])
  const [query, setQuery] = useState('')
  const [roleFilter, setRoleFilter] = useState('all')
  const [mfaFilter, setMfaFilter] = useState('all')
  const [status, setStatus] = useState('')

  function load() {
    if (!api) return
    setLoading(true)
    void api.rpc('platform_user_command', { p_action: 'list_users', p_payload: {} }).then(res => {
      setLoading(false)
      if (!res.error && res.data && typeof res.data === 'object') {
        const list = (res.data as { users?: PlatformDirectoryUser[] }).users
        if (Array.isArray(list)) setUsers(list)
      }
    })
  }

  useEffect(() => { load() }, [api])

  async function mutateRole(userId: string, action: 'grant_platform_role' | 'revoke_platform_role', role: string) {
    if (!api) return
    const res = await api.rpc('platform_user_command', {
      p_action: action,
      p_payload: { user_id: userId, role },
    })
    if (!res.error) {
      setStatus(action === 'grant_platform_role'
        ? t(`Granted ${roleLabel(role, am)}.`, `${roleLabel(role, am)} ተሰጥቷል።`)
        : t(`Revoked ${roleLabel(role, am)}.`, `${roleLabel(role, am)} ተሰርዟል።`))
      load()
    }
  }

  const filtered = users.filter(u => {
    const q = query.trim().toLowerCase()
    const org = userOrgName(u, '')
    const roles = userRoles(u)
    const mfa = userMfa(u)
    if (q && !`${u.display_name ?? ''} ${u.email} ${org}`.toLowerCase().includes(q)) return false
    if (roleFilter !== 'all' && !roles.includes(roleFilter)) return false
    if (mfaFilter === 'verified' && !mfa) return false
    if (mfaFilter === 'not_enabled' && mfa) return false
    return true
  })

  return (
    <section className="panel">
      <div className="row-card-head">
        <h2><Users aria-hidden="true" /> {t('Platform User Directory', 'የመድረክ ተጠቃሚዎች ማውጫ')}</h2>
        <span className="pill pill-accent">{filtered.length} {t('users', 'ተጠቃሚዎች')}</span>
      </div>
      <div className="org-grid" style={{ marginBottom: '1rem' }}>
        <label>{t('Search', 'ፈልግ')}
          <input value={query} onChange={e => setQuery(e.target.value)} placeholder={t('Name, email, or organization', 'ስም፣ ኢሜይል ወይም ድርጅት')} />
        </label>
        <label>{t('Role', 'ሚና')}
          <select value={roleFilter} onChange={e => setRoleFilter(e.target.value)}>
            <option value="all">{t('All roles', 'ሁሉም ሚናዎች')}</option>
            <option value="system_administrator">{roleLabel('system_administrator', am)}</option>
            <option value="programme_lead">{roleLabel('programme_lead', am)}</option>
            <option value="organization_administrator">{roleLabel('organization_administrator', am)}</option>
            <option value="head_coach">{roleLabel('head_coach', am)}</option>
            <option value="performance_coach">{roleLabel('performance_coach', am)}</option>
          </select>
        </label>
        <label>{t('2FA status', 'የ2FA ሁኔታ')}
          <select value={mfaFilter} onChange={e => setMfaFilter(e.target.value)}>
            <option value="all">{t('Any', 'ሁሉም')}</option>
            <option value="verified">{t('Two-factor verified', 'ባለሁለት ደረጃ ተረጋግጧል')}</option>
            <option value="not_enabled">{t('Not enabled', 'አልነቃም')}</option>
          </select>
        </label>
      </div>
      {loading && <p role="status">{t('Loading platform users…', 'የመድረክ ተጠቃሚዎችን በመጫን ላይ…')}</p>}
      {status && <p role="status">{status}</p>}
      {!loading && !filtered.length ? (
        <p>{t('No matching users returned from the live platform directory.', 'ከቀጥታ የመድረክ ማውጫ የሚዛመዱ ተጠቃሚዎች አልተገኙም።')}</p>
      ) : filtered.map(u => {
        const roles = userRoles(u)
        const mfa = userMfa(u)
        const orgName = userOrgName(u, t('Platform', 'መድረክ'))
        return (
          <article className="row-card" key={u.user_id}>
            <div className="row-card-head">
              <strong>{u.display_name ? `${u.display_name} · ${u.email}` : u.email}</strong>
              <span className={mfa ? 'pill pill-accent' : 'pill'}>
                {mfa ? t('2FA Verified', '2FA ተረጋግጧል') : t('2FA Off', '2FA ዝግ')}
              </span>
            </div>
            <p>{orgName} · {roles.map(r => roleLabel(r, am)).join(', ') || t('No active roles', 'ንቁ ሚና የለም')}</p>
            <div className="actions">
              <button type="button" className="secondary" onClick={manageLeads}>
                {t('Manage programme assignments', 'የፕሮግራም ምደባዎችን ያስተዳድሩ')}
              </button>
              {roles.includes('system_administrator') ? (
                <button type="button" className="secondary" onClick={() => void mutateRole(u.user_id, 'revoke_platform_role', 'system_administrator')}>
                  {t('Revoke System Admin', 'ሲስተም አስተዳዳሪን ሰርዝ')}
                </button>
              ) : (
                <button type="button" className="secondary" onClick={() => void mutateRole(u.user_id, 'grant_platform_role', 'system_administrator')}>
                  {t('Grant System Admin', 'ሲስተም አስተዳዳሪ ስጥ')}
                </button>
              )}
            </div>
          </article>
        )
      })}
    </section>
  )
}

interface AuditEventRow {
  id: string
  occurred_at?: string
  created_at?: string
  action?: string
  event_type?: string
  actor_label?: string
  actor_email?: string
  scope_label?: string
  organization_name?: string
  severity?: 'info' | 'privileged' | 'warning' | string
  category?: string
  summary: string
}

export function AuditLogs({ api, organizationId, am }: { api?: SupabaseClient; organizationId?: string; am: boolean }) {
  const t = tr(am)
  const [loading, setLoading] = useState(Boolean(api))
  const [events, setEvents] = useState<AuditEventRow[]>([])
  const [pulse24h, setPulse24h] = useState<number>(0)
  const [pulse7d, setPulse7d] = useState<number>(0)
  const [actionFilter, setActionFilter] = useState('')

  useEffect(() => {
    if (!api) return
    let active = true
    setLoading(true)
    const payload = organizationId ? { organization_id: organizationId } : {}
    void Promise.all([
      api.rpc('audit_log_command', { p_action: 'list_events', p_payload: payload }),
      api.rpc('audit_log_command', { p_action: 'summary_pulse', p_payload: payload }),
    ]).then(([evRes, pulseRes]) => {
      if (!active) return
      setLoading(false)
      if (!evRes.error && evRes.data && typeof evRes.data === 'object') {
        const list = (evRes.data as { events?: AuditEventRow[] }).events
        if (Array.isArray(list)) setEvents(list)
      }
      if (!pulseRes.error && pulseRes.data && typeof pulseRes.data === 'object') {
        const p = pulseRes.data as { total_24h?: number; total_7d?: number; count_24h?: number; count_7d?: number }
        setPulse24h(p.total_24h ?? p.count_24h ?? 0)
        setPulse7d(p.total_7d ?? p.count_7d ?? 0)
      }
    })
    return () => { active = false }
  }, [api, organizationId])

  const filtered = events.filter(ev => {
    const q = actionFilter.trim().toLowerCase()
    if (!q) return true
    const act = ev.event_type ?? ev.action ?? ''
    const actor = ev.actor_email ?? ev.actor_label ?? ''
    const scope = ev.organization_name ?? ev.scope_label ?? ''
    return `${act} ${actor} ${ev.summary} ${scope}`.toLowerCase().includes(q)
  })

  return (
    <section className="panel">
      <div className="row-card-head">
        <h2><FileText aria-hidden="true" /> {organizationId ? t('Organization Audit Logs', 'የድርጅት ኦዲት መዝገቦች') : t('Platform Audit Logs', 'የመድረክ ኦዲት መዝገቦች')}</h2>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <span className="pill pill-accent"><Clock aria-hidden="true" /> 24h: {pulse24h}</span>
          <span className="pill">7d: {pulse7d}</span>
        </div>
      </div>
      <label style={{ maxWidth: 360, marginBottom: '0.875rem' }}>{t('Filter audit trail', 'የኦዲት መዝገብ አጣራ')}
        <input value={actionFilter} onChange={e => setActionFilter(e.target.value)} placeholder={t('Action, actor, or summary', 'ተግባር፣ ፈጻሚ ወይም ማጠቃለያ')} />
      </label>
      {loading && <p role="status">{t('Loading audit events…', 'የኦዲት መዝገቦችን በመጫን ላይ…')}</p>}
      {!loading && !filtered.length ? (
        <p>{t('No audit events recorded for this scope yet.', 'ለዚህ ወሰን የኦዲት ክስተቶች ገና አልተመዘገቡም።')}</p>
      ) : filtered.map((ev, idx) => {
        const ts = ev.created_at ?? ev.occurred_at
        const act = ev.event_type ?? ev.action ?? 'event'
        const actor = ev.actor_email ?? ev.actor_label ?? t('System', 'ሲስተም')
        const scope = ev.organization_name ?? ev.scope_label
        return (
          <article className="row-card" key={ev.id ?? `ev-${idx}`}>
            <div className="row-card-head">
              <strong>{humanizeSlug(act, am)}</strong>
              <span className={ev.severity === 'privileged' || ev.category === 'governance' ? 'pill pill-accent' : 'pill'}>
                {ts ? new Date(ts).toLocaleString() : '—'}
              </span>
            </div>
            <p>{ev.summary}</p>
            <p>{t('Actor', 'ፈጻሚ')}: {actor}{scope ? ` · ${scope}` : ''}</p>
          </article>
        )
      })}
    </section>
  )
}

interface HealthOverview {
  status?: string
  database?: {
    rls_coverage_pct?: number
    latest_migration?: string
    rls_enabled_tables?: number
    total_private_tables?: number
    migration_count?: number
  }
  delivery_queue?: {
    pending?: number
    sent_24h?: number
    failed_24h?: number
    oldest_pending_minutes?: number
  }
  auth_security?: {
    total_active_staff?: number
    mfa_enrolled_staff?: number
    mfa_adoption_pct?: number
  }
  telemetry?: {
    error_rate_24h?: number
    p95_latency_ms?: number
    latency_sparkline?: number[]
    error_sparkline?: number[]
  }
  rls_coverage_pct?: number
  latest_migration?: string
  notification_queue_pending?: number
  staff_2fa_adoption_pct?: number
  latency_ms_series?: number[]
  error_rate_series?: number[]
  recent_privileged_events?: Array<{ id: string; action?: string; event_type?: string; occurred_at?: string; created_at?: string; actor_email?: string; summary: string }>
}

export function SystemHealth({ api, am }: { api?: SupabaseClient; am: boolean }) {
  const t = tr(am)
  const [loading, setLoading] = useState(Boolean(api))
  const [health, setHealth] = useState<HealthOverview>({})
  const [loadError, setLoadError] = useState<{ code?: string | null; message?: string | null } | null>(null)

  useEffect(() => {
    if (!api) return
    let active = true
    setLoading(true)
    setLoadError(null)
    void api.rpc('system_health_command', { p_action: 'overview', p_payload: {} }).then(res => {
      if (!active) return
      setLoading(false)
      if (res.error) {
        setLoadError(res.error)
        return
      }
      if (res.data && typeof res.data === 'object') {
        setHealth(res.data as HealthOverview)
      }
    })
    return () => { active = false }
  }, [api])

  const rlsPct = health.database?.rls_coverage_pct ?? health.rls_coverage_pct ?? 100
  const latestMigration = health.database?.latest_migration ?? health.latest_migration ?? '—'
  const mfaPct = health.auth_security?.mfa_adoption_pct ?? health.staff_2fa_adoption_pct ?? 0
  const queuePending = health.delivery_queue?.pending ?? health.notification_queue_pending ?? 0
  const latencySeries = health.telemetry?.latency_sparkline ?? health.latency_ms_series ?? []
  const errorSeries = health.telemetry?.error_sparkline ?? health.error_rate_series ?? []

  return (
    <div className="exec-dash stack-col">
      {loading && <p role="status">{t('Checking live system health…', 'የሲስተም ጤናን በመፈተሽ ላይ…')}</p>}
      {loadError && (
        <div className="callout" role="alert" style={{ marginTop: 0 }}>
          {humanizeError(loadError, am, t('Unable to load system health metrics.', 'የሲስተም ጤና መለኪያዎችን መጫን አልተቻለም።'))}
        </div>
      )}

      <div className="kpi-strip exec-kpi-strip">
        <div className="kpi-tile health-tile">
          <div className="exec-kpi-top">
            <span>{t('RLS Coverage', 'የRLS ሽፋን')}</span>
            <span className={rlsPct === 100 ? 'traffic-dot green' : 'traffic-dot red'} aria-label="status" />
          </div>
          <strong>{rlsPct}%</strong>
        </div>
        <div className="kpi-tile health-tile">
          <div className="exec-kpi-top">
            <span>{t('Latest Migration', 'የቅርብ ጊዜ ማይግሬሽን')}</span>
            <span className="traffic-dot green" aria-label="status" />
          </div>
          <strong>{latestMigration}</strong>
        </div>
        <div className="kpi-tile health-tile">
          <div className="exec-kpi-top">
            <span>{t('Notification Queue', 'የማሳወቂያ ወረፋ')}</span>
            <span className={queuePending === 0 ? 'traffic-dot green' : 'traffic-dot amber'} aria-label="status" />
          </div>
          <strong>{queuePending} {t('pending', 'በመጠባበቅ ላይ')}</strong>
        </div>
        <div className="kpi-tile health-tile">
          <div className="exec-kpi-top">
            <span>{t('Staff 2FA Adoption', 'የሠራተኞች 2FA አጠቃቀም')}</span>
            <span className={mfaPct >= 80 ? 'traffic-dot green' : 'traffic-dot amber'} aria-label="status" />
          </div>
          <strong>{mfaPct}%</strong>
        </div>
      </div>

      <section className="panel" style={{ marginTop: 0 }}>
        <div className="row-card-head">
          <h2><HeartPulse aria-hidden="true" /> {t('PII-Free Telemetry Sparklines', 'ከግል መረጃ ነጻ የአፈጻጸም መለኪያዎች')}</h2>
          <span className="pill"><ShieldCheck aria-hidden="true" /> {t('Zero PII', 'የግል መረጃ የለም')}</span>
        </div>
        <div className="row-card">
          <div className="row-card-head">
            <strong>{t('RPC Latency (ms)', 'የRPC ፍጥነት (ms)')}</strong>
            {latencySeries.length > 1 ? <Sparkline values={latencySeries} /> : <span className="pill">{t('No samples yet', 'ናሙና የለም')}</span>}
          </div>
        </div>
        <div className="row-card">
          <div className="row-card-head">
            <strong>{t('Error Rate (%)', 'የስህተት መጠን (%)')}</strong>
            {errorSeries.length > 1 ? <Sparkline values={errorSeries} color="var(--danger)" /> : <span className="pill">{t('No samples yet', 'ናሙና የለም')}</span>}
          </div>
        </div>
      </section>

      <section className="panel" style={{ marginTop: 0 }}>
        <div className="row-card-head">
          <h2><Activity aria-hidden="true" /> {t('Recent Privileged Audit Pulse', 'የቅርብ ጊዜ ልዩ የኦዲት እንቅስቃሴ')}</h2>
        </div>
        {!health.recent_privileged_events?.length ? (
          <div className="callout">
            <AlertTriangle aria-hidden="true" /> {t('No privileged audit events recorded yet.', 'ልዩ የኦዲት ክስተቶች ገና አልተመዘገቡም።')}
          </div>
        ) : health.recent_privileged_events.map((ev, idx) => {
          const ts = ev.created_at ?? ev.occurred_at
          return (
            <div className="row-card" key={ev.id ?? `priv-${idx}`}>
              <div className="row-card-head">
                <strong>{humanizeSlug(ev.event_type ?? ev.action ?? 'event', am)}</strong>
                <span className="pill">{ts ? new Date(ts).toLocaleString() : '—'}</span>
              </div>
              <p>{ev.summary}</p>
            </div>
          )
        })}
      </section>

      <Suspense fallback={<p role="status">{t('Loading release readiness…', 'የልቀት ዝግጁነት በመጫን ላይ…')}</p>}>
        <ReleaseReadiness api={api} am={am} />
      </Suspense>
    </div>
  )
}
