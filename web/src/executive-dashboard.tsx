import { ReadProblem, readProblem, type Problem } from './programme-records'
import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  Activity, AlertCircle, ArrowRight, ArrowRightLeft, BarChart3, Building2,
  CheckCircle2, FileText, Fingerprint, Layers, ShieldCheck, Users
} from 'lucide-react'
import { ActivityAreaChart, Sparkline, type ActivityPoint } from './analytics-charts'
import { humanizeSlug, tr } from './i18n'

export interface ExecutiveKpi {
  id?: string
  key?: string
  label: string
  value: string | number
  sublabel?: string
  delta?: string
  trend_pct?: number
  sparkline?: number[]
}

export interface ActionQueueItem {
  id?: string
  type?: string
  kind?: string
  label: string
  count: number
  target_view?: string
  route_hint?: string
  severity?: string
}

interface ProgrammeRow {
  programme_id: string
  name: string
  active: boolean
  enrolled_organizations: number
  leads: Array<{ display_name?: string; email?: string }>
}

interface ApplicationRow {
  application_id: string
  name: string
  org_type?: string
  location?: string
  decision?: string
}

interface AuditEventRow {
  id: string
  occurred_at: string
  action: string
  actor_email?: string
  entity_type?: string
}

interface PlatformDashboardData {
  activeOrgs: number
  pendingApps: ApplicationRow[]
  programmes: ProgrammeRow[]
  overdueTransfers: number
  openIdentityCases: number
  totalUsers: number
  mfaCount: number
  mfaPct: number
  rlsCoveragePct: number
  deliveryQueueStatus: string
  latestMigration: string
  audit24h: number
  audit7d: number
  recentAudit: AuditEventRow[]
}

const emptyPlatformData: PlatformDashboardData = {
  activeOrgs: 0,
  pendingApps: [],
  programmes: [],
  overdueTransfers: 0,
  openIdentityCases: 0,
  totalUsers: 0,
  mfaCount: 0,
  mfaPct: 0,
  rlsCoveragePct: 100,
  deliveryQueueStatus: 'Healthy',
  latestMigration: 'Up to date',
  audit24h: 0,
  audit7d: 0,
  recentAudit: [],
}

function defaultTargetView(item: ActionQueueItem, scope: 'system' | 'programme' | 'org'): string {
  if (scope !== 'programme' && item.target_view) return item.target_view
  const kind = item.kind ?? item.type ?? ''
  if (scope === 'programme') {
    if (kind === 'orgs_behind_window' || kind === 'enrolled_orgs' || kind === 'behind_organizations') return 'enrolled_orgs'
    if (kind === 'pending_report_releases' || kind === 'pending_releases' || kind === 'report_release') return 'reports'
    if (kind === 'testing_windows' || kind === 'draft_cycles' || kind === 'no_active_cycle') return 'cycles'
    if (kind === 'draft_protocols' || kind === 'protocol_review') return 'protocols'
    return 'reports'
  }
  const isOrg = scope === 'org'
  if (kind === 'transfer_escalation' || kind === 'overdue_transfers') return isOrg ? 'athletes' : 'escalations'
  if (kind === 'org_approval' || kind === 'pending_applications') return 'organizations'
  if (kind === 'identity_conflict' || kind === 'identity_conflicts') return isOrg ? 'athletes' : 'identity'
  if (kind === 'pending_deletion' || kind === 'pending_deletions') return 'retention'
  if (kind === 'unfinalized_events') return 'events'
  if (kind === 'missing_baseline') return 'athletes'
  return isOrg ? 'org_outlook' : 'outlook'
}

export default function ExecutiveDashboard({
  api,
  organizationId,
  organizationName,
  programmeId,
  programmeMode = false,
  onNavigate,
  am,
}: {
  api?: SupabaseClient
  organizationId?: string
  organizationName?: string
  programmeId?: string | null
  programmeMode?: boolean
  onNavigate: (view: string) => void
  am: boolean
}) {
  const t = tr(am)
  const isOrg = Boolean(organizationId)
  const scope: 'system' | 'programme' | 'org' = isOrg ? 'org' : programmeMode ? 'programme' : 'system'
  const [problem, setProblem] = useState<Problem | null>(null)
  const [loading, setLoading] = useState(Boolean(api))
  const [kpis, setKpis] = useState<ExecutiveKpi[]>([])
  const [trend, setTrend] = useState<ActivityPoint[]>([])
  const [queue, setQueue] = useState<ActionQueueItem[]>([])
  const [platform, setPlatform] = useState<PlatformDashboardData>(emptyPlatformData)

  useEffect(() => {
    let active = true
    if (!api) return
    setProblem(null)
    setLoading(true)
    const p_payload: Record<string, unknown> = {}
    if (organizationId) p_payload.organization_id = organizationId
    if (programmeId) p_payload.programme_id = programmeId
    void api.rpc('system_outlook_command', {
      p_action: 'executive_kpis',
      p_payload,
    }).then(res => {
      if (!active) return
      setLoading(false)
      const issue = readProblem(res)
      if (issue) return setProblem(issue)
      if (![res.data.kpis, res.data.activity_trend, res.data.action_queue].every(Array.isArray)) return setProblem('failed')
      const data = res.data as {
        kpis?: ExecutiveKpi[]
        activity_trend?: ActivityPoint[]
        action_queue?: ActionQueueItem[]
      }
      if (Array.isArray(data.kpis)) setKpis(data.kpis)
      if (Array.isArray(data.activity_trend)) setTrend(data.activity_trend)
      if (Array.isArray(data.action_queue)) setQueue(data.action_queue)
    })
    return () => { active = false }
  }, [api, organizationId, programmeId])

  useEffect(() => {
    if (!api || scope !== 'system') return
    let active = true
    void Promise.allSettled([
      api.rpc('system_health_command', { p_action: 'overview', p_payload: {} }),
      api.rpc('platform_user_command', { p_action: 'list_users', p_payload: {} }),
      api.rpc('platform_user_command', { p_action: 'list_programmes_and_leads', p_payload: {} }),
      api.rpc('audit_log_command', { p_action: 'summary_pulse', p_payload: {} }),
      api.rpc('audit_log_command', { p_action: 'list_events', p_payload: { limit: 6 } }),
      api.rpc('organization_provisioning_command', { payload: { operation: 'list_applications' } }),
      api.rpc('transfer_command', { payload: { operation: 'list_transfers' } }),
      api.rpc('identity_resolution_command', { payload: { operation: 'list_cases' } }),
    ]).then(([healthRes, usersRes, progsRes, auditPulseRes, auditListRes, appsRes, transfersRes, idRes]) => {
      if (!active) return
      const next: PlatformDashboardData = { ...emptyPlatformData }

      if (healthRes.status === 'fulfilled' && !healthRes.value.error && healthRes.value.data && typeof healthRes.value.data === 'object') {
        const h = healthRes.value.data as Record<string, unknown>
        next.rlsCoveragePct = typeof h.rls_coverage_pct === 'number'
          ? h.rls_coverage_pct
          : (typeof h.rls_tables_enabled === 'number' && typeof h.rls_tables_total === 'number' && h.rls_tables_total > 0
            ? Math.round((h.rls_tables_enabled / h.rls_tables_total) * 100)
            : 100)
        const failedJobs = typeof h.failed_deliveries === 'number' ? h.failed_deliveries : 0
        const pendingJobs = typeof h.pending_deliveries === 'number' ? h.pending_deliveries : 0
        next.deliveryQueueStatus = failedJobs > 0
          ? `${failedJobs} failed`
          : pendingJobs > 0
            ? `${pendingJobs} queued`
            : 'Healthy'
        if (typeof h.latest_migration === 'string' && h.latest_migration) {
          next.latestMigration = h.latest_migration
        }
      }

      if (usersRes.status === 'fulfilled' && !usersRes.value.error && usersRes.value.data && typeof usersRes.value.data === 'object') {
        const users = Array.isArray((usersRes.value.data as { users?: unknown[] }).users)
          ? (usersRes.value.data as { users: Array<{ mfa_enabled?: boolean }> }).users
          : []
        next.totalUsers = users.length
        next.mfaCount = users.filter(u => u?.mfa_enabled === true).length
        next.mfaPct = users.length > 0 ? Math.round((next.mfaCount / users.length) * 100) : 0
      }

      if (progsRes.status === 'fulfilled' && !progsRes.value.error && progsRes.value.data && typeof progsRes.value.data === 'object') {
        const rawProgs = Array.isArray((progsRes.value.data as { programmes?: unknown[] }).programmes)
          ? (progsRes.value.data as { programmes: Record<string, unknown>[] }).programmes
          : []
        next.programmes = rawProgs.map((p, i) => ({
          programme_id: String(p.programme_id ?? `prog-${i}`),
          name: String(p.name ?? 'Programme'),
          active: p.active !== false,
          enrolled_organizations: Number(p.enrolled_organizations ?? 0) || 0,
          leads: Array.isArray(p.leads) ? p.leads as Array<{ display_name?: string; email?: string }> : [],
        }))
      }

      if (auditPulseRes.status === 'fulfilled' && !auditPulseRes.value.error && auditPulseRes.value.data && typeof auditPulseRes.value.data === 'object') {
        const a = auditPulseRes.value.data as Record<string, unknown>
        next.audit24h = Number(a.count_24h ?? a.last_24h ?? a.events_24h ?? 0) || 0
        next.audit7d = Number(a.count_7d ?? a.last_7d ?? a.events_7d ?? 0) || 0
      }

      if (auditListRes.status === 'fulfilled' && !auditListRes.value.error && auditListRes.value.data && typeof auditListRes.value.data === 'object') {
        const rawEvs = Array.isArray((auditListRes.value.data as { events?: unknown[] }).events)
          ? (auditListRes.value.data as { events: Record<string, unknown>[] }).events
          : []
        next.recentAudit = rawEvs.slice(0, 6).map((e, i) => ({
          id: String(e.id ?? `aud-${i}`),
          occurred_at: typeof e.occurred_at === 'string' ? e.occurred_at.slice(0, 16).replace('T', ' ') : '—',
          action: String(e.action ?? 'event'),
          actor_email: typeof e.actor_email === 'string' ? e.actor_email : undefined,
          entity_type: typeof e.entity_type === 'string' ? e.entity_type : undefined,
        }))
      }

      if (appsRes.status === 'fulfilled' && !appsRes.value.error && appsRes.value.data && typeof appsRes.value.data === 'object') {
        const rawApps = Array.isArray((appsRes.value.data as { applications?: unknown[] }).applications)
          ? (appsRes.value.data as { applications: Record<string, unknown>[] }).applications
          : []
        next.activeOrgs = rawApps.filter(a => a?.decision === 'approved').length
        next.pendingApps = rawApps
          .filter(a => a?.decision === 'pending')
          .slice(0, 5)
          .map((a, i) => ({
            application_id: String(a.application_id ?? `app-${i}`),
            name: String(a.name ?? 'Organization'),
            org_type: typeof a.org_type === 'string' ? a.org_type : undefined,
            location: typeof a.location === 'string' ? a.location : undefined,
            decision: 'pending',
          }))
      }

      if (transfersRes.status === 'fulfilled' && !transfersRes.value.error && transfersRes.value.data && typeof transfersRes.value.data === 'object') {
        const transfers = Array.isArray((transfersRes.value.data as { transfers?: unknown[] }).transfers)
          ? (transfersRes.value.data as { transfers: Array<{ status?: string; escalated_at?: string | null }> }).transfers
          : []
        next.overdueTransfers = transfers.filter(trItem => trItem?.status === 'escalated' || Boolean(trItem?.escalated_at)).length
      }

      if (idRes.status === 'fulfilled' && !idRes.value.error && idRes.value.data && typeof idRes.value.data === 'object') {
        const cases = Array.isArray((idRes.value.data as { cases?: unknown[] }).cases)
          ? (idRes.value.data as { cases: Array<{ status?: string }> }).cases
          : []
        next.openIdentityCases = cases.filter(c => c?.status === 'disputed' || c?.status === 'pending_review' || c?.status === 'open').length
      }

      setPlatform(next)
    })
    return () => { active = false }
  }, [api, scope])

  if (loading) return <p role="status">{t('Loading metrics…', 'መለኪያዎችን በመጫን ላይ…')}</p>
  if (problem) return <ReadProblem problem={problem} am={am}/>
  if (!programmeMode && scope !== 'system' && !kpis.length && !trend.length && !queue.length) {
    return <p role="status">{t('No activity yet.', 'እንቅስቃሴ የለም።')}</p>
  }

  const next = queue.find(item => item.count > 0 && ['draft_protocols', 'draft_cycles', 'no_active_cycle', 'testing_windows', 'orgs_behind_window', 'pending_report_releases'].includes(item.type ?? ''))
  const totalOpenActions = queue.reduce((acc, q) => acc + (q.count || 0), 0)
  const totalMonthlyAssessments = trend.reduce((acc, pt) => acc + (Number(pt.assessments_count ?? pt.count ?? 0) || 0), 0)

  return (
    <div className="exec-dash">
      {programmeMode && <section className="panel">
        <div className="row-card-head" style={{ flexWrap: 'wrap' }}>
          <div>
            <h2>{t('Next action', 'ቀጣይ ተግባር')}</h2>
            <p>{next ? next.label + ' · ' + next.count : t('Review shared tests or configure an assessment cycle.', 'የጋራ ሙከራዎችን ይመልከቱ ወይም የምዘና ዙር ያዋቅሩ።')}</p>
          </div>
          <button className="primary" style={{ minHeight: 44 }} onClick={() => onNavigate(next ? defaultTargetView(next, 'programme') : 'protocols')}>
            {next?.type === 'orgs_behind_window' ? t('Review organizations', 'ድርጅቶችን ይመልከቱ') :
              next?.type === 'pending_report_releases' ? t('Review reports', 'ሪፖርቶችን ይመልከቱ') :
              ['draft_cycles', 'no_active_cycle', 'testing_windows'].includes(next?.type ?? '') ? t('Open Assessment Cycles', 'የምዘና ዙሮችን ክፈት') :
              t('Open Assessment Library', 'የምዘና መጻሕፍት ክፈት')}
            <ArrowRight aria-hidden="true"/>
          </button>
        </div>
      </section>}

      {/* 1. Full-Width Top KPI Row */}
      {kpis.length > 0 && (
        <div className="kpi-strip exec-kpi-strip">
          {kpis.slice(0, 4).map((item, idx) => (
            <div className="kpi-tile exec-kpi-tile" key={item.id ?? item.key ?? `kpi-${idx}`}>
              <div className="exec-kpi-top">
                <span>{item.label}</span>
                {item.delta && <small className="exec-kpi-delta">{item.delta}</small>}
              </div>
              <div className="exec-kpi-bottom">
                <strong>{item.value ?? '—'}</strong>
                {Array.isArray(item.sparkline) && item.sparkline.length > 1 && <Sparkline values={item.sparkline} />}
              </div>
              {item.sublabel && <p className="exec-kpi-sublabel">{item.sublabel}</p>}
            </div>
          ))}
        </div>
      )}

      {/* 2. Full-Width Monthly Activity Chart (1:1 crisp SVG with horizontal scroll) */}
      <section className="panel">
        <div className="row-card-head" style={{ flexWrap: 'wrap', gap: '0.75rem' }}>
          <div>
            <h2>{isOrg ? t(`${organizationName ?? 'Organization'} Monthly Activity`, 'የድርጅት ወርሃዊ እንቅስቃሴ') : scope === 'programme' ? t('Programme Monthly Activity', 'የፕሮግራም ወርሃዊ እንቅስቃሴ') : t('City-Wide Monthly Activity', 'ከተማ አቀፍ ወርሃዊ እንቅስቃሴ')}</h2>
            <p style={{ margin: '0.2rem 0 0' }}>{t('Comparable finalized assessments recorded per month across active testing windows.', 'በንቁ የምዘና ጊዜያት በየወሩ የተመዘገቡ የተጠናቀቁ ምዘናዎች።')}</p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
            <span className="pill">{t(`${totalMonthlyAssessments} finalized`, `${totalMonthlyAssessments} የተጠናቀቁ`)}</span>
            <button type="button" className="secondary" style={{ minHeight: 40 }} onClick={() => onNavigate(isOrg ? 'org_outlook' : scope === 'programme' ? 'reports' : 'outlook')}>
              <BarChart3 aria-hidden="true" />{programmeMode ? t('Reports & Insights', 'ሪፖርቶች እና ትንታኔ') : t('Open Outlook & Talent ID', 'Outlook & Talent ID ክፈት')}
            </button>
          </div>
        </div>
        <ActivityAreaChart data={trend} am={am} />
      </section>

      {scope !== 'system' ? (
        <section className="panel">
          <div className="row-card-head">
            <h2>{t('Action Queue', 'የተግባር ወረፋ')}</h2>
            <span className={totalOpenActions > 0 ? 'pill pill-accent' : 'pill'}>
              {totalOpenActions} {t('open', 'ክፍት')}
            </span>
          </div>
          <p>{t('Items requiring governance review or timely approval.', 'የአስተዳደር ግምገማ ወይም ወቅታዊ ማጽደቂያ የሚያስፈልጋቸው ጉዳዮች።')}</p>
          {!queue.length || totalOpenActions === 0 ? (
            <div className="callout">
              <CheckCircle2 aria-hidden="true" /> {t('All governance queues are clear right now.', 'ሁሉም የአስተዳደር ወረፋዎች በአሁኑ ጊዜ ንጹህ ናቸው።')}
            </div>
          ) : (
            queue.map((item, idx) => (
              <button
                key={item.id ?? item.type ?? item.kind ?? `queue-${idx}`}
                type="button"
                className="action-queue-row"
                onClick={() => onNavigate(defaultTargetView(item, scope))}
              >
                <div className="action-queue-left">
                  <AlertCircle aria-hidden="true" />
                  <span>{item.label}</span>
                </div>
                <div className="action-queue-right">
                  <span className={item.count > 0 ? 'pill pill-accent' : 'pill'}>{item.count ?? 0}</span>
                  <ArrowRight aria-hidden="true" />
                </div>
              </button>
            ))
          )}
        </section>
      ) : (
        <>
          {/* 3. Full-Width Twin Governance Feeds: Organizations/Escalations + Action Queue/Identity */}
          <div className="exec-two-col">
            <section className="panel">
              <div className="row-card-head">
                <div>
                  <h2>{t('Organizations & Onboarding', 'ድርጅቶች እና ምዝገባ')}</h2>
                  <p style={{ margin: '0.2rem 0 0' }}>{t(`${platform.activeOrgs} active · ${platform.pendingApps.length} pending review`, `${platform.activeOrgs} ንቁ · ${platform.pendingApps.length} ግምገማ የሚጠብቁ`)}</p>
                </div>
                <button type="button" className="secondary" style={{ minHeight: 40 }} onClick={() => onNavigate('organizations')}>
                  {t('Open Organizations', 'ድርጅቶችን ክፈት')} <ArrowRight aria-hidden="true" />
                </button>
              </div>
              {platform.pendingApps.length === 0 ? (
                <div className="callout">
                  <CheckCircle2 aria-hidden="true" /> {t('No pending organization applications. Use Organizations to approve or provision directly.', 'ምንም በመጠባበቅ ላይ ያለ የድርጅት ማመልከቻ የለም።')}
                </div>
              ) : (
                <div className="exec-feed-list">
                  {platform.pendingApps.map(app => (
                    <div className="exec-feed-row" key={app.application_id}>
                      <div>
                        <strong><Building2 aria-hidden="true" /> {app.name}</strong>
                        <p>{[app.org_type, app.location].filter(Boolean).join(' · ') || t('Pending review', 'ግምገማ ይጠብቃል')}</p>
                      </div>
                      <span className="pill pill-accent">{t('Pending', 'በመጠባበቅ ላይ')}</span>
                    </div>
                  ))}
                </div>
              )}
              <div className="actions" style={{ marginTop: '0.75rem' }}>
                <button type="button" className="secondary" style={{ minHeight: 40 }} onClick={() => onNavigate('escalations')}>
                  <ArrowRightLeft aria-hidden="true" /> {t('Open Escalations', 'ጉዳዮችን ክፈት')} ({platform.overdueTransfers})
                </button>
                <button type="button" className="secondary" style={{ minHeight: 40 }} onClick={() => onNavigate('identity')}>
                  <Fingerprint aria-hidden="true" /> {t('Identity', 'ማንነት')} ({platform.openIdentityCases})
                </button>
              </div>
            </section>

            <section className="panel">
              <div className="row-card-head">
                <div>
                  <h2>{t('Action Queue', 'የተግባር ወረፋ')}</h2>
                  <p style={{ margin: '0.2rem 0 0' }}>{t('Items requiring timely governance review or approval.', 'ወቅታዊ የአስተዳደር ግምገማ ወይም ማጽደቂያ የሚያስፈልጋቸው ጉዳዮች።')}</p>
                </div>
                <span className={totalOpenActions > 0 ? 'pill pill-accent' : 'pill'}>
                  {totalOpenActions} {t('open', 'ክፍት')}
                </span>
              </div>
              {!queue.length || totalOpenActions === 0 ? (
                <div className="callout">
                  <CheckCircle2 aria-hidden="true" /> {t('All governance queues are clear right now.', 'ሁሉም የአስተዳደር ወረፋዎች በአሁኑ ጊዜ ንጹህ ናቸው።')}
                </div>
              ) : (
                <div className="exec-feed-list">
                  {queue.map((item, idx) => (
                    <button
                      key={item.id ?? item.type ?? item.kind ?? `queue-${idx}`}
                      type="button"
                      className="action-queue-row"
                      onClick={() => onNavigate(defaultTargetView(item, scope))}
                    >
                      <div className="action-queue-left">
                        <AlertCircle aria-hidden="true" />
                        <span>{item.label}</span>
                      </div>
                      <div className="action-queue-right">
                        <span className={item.count > 0 ? 'pill pill-accent' : 'pill'}>{item.count ?? 0}</span>
                        <ArrowRight aria-hidden="true" />
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </section>
          </div>

          {/* 4. Full-Width Programmes & Active Leads Directory */}
          <section className="panel">
            <div className="row-card-head" style={{ flexWrap: 'wrap', gap: '0.75rem' }}>
              <div>
                <h2><Layers aria-hidden="true" /> {t('Programmes & Leads', 'ፕሮግራሞች እና መሪዎች')}</h2>
                <p style={{ margin: '0.2rem 0 0' }}>{t('Active government programmes, enrolled organizations, and assigned Programme Leads.', 'ንቁ የመንግሥት ፕሮግራሞች፣ የተመዘገቡ ድርጅቶች እና የተመደቡ የፕሮግራም መሪዎች።')}</p>
              </div>
              <button type="button" className="secondary" style={{ minHeight: 40 }} onClick={() => onNavigate('programmes')}>
                {t('Open Programmes & Leads', 'ፕሮግራሞችን ክፈት')} <ArrowRight aria-hidden="true" />
              </button>
            </div>
            {platform.programmes.length === 0 ? (
              <div className="callout">
                {t('No programmes configured yet.', 'እስካሁን ምንም ፕሮግራም አልተዋቀረም።')}
              </div>
            ) : (
              <div className="exec-feed-list">
                {platform.programmes.map(prog => (
                  <div className="exec-feed-row" key={prog.programme_id}>
                    <div>
                      <strong>{prog.name}</strong>
                      <p>
                        {t('Enrolled organizations', 'የተመዘገቡ ድርጅቶች')}: <strong>{prog.enrolled_organizations}</strong> · {t('Assigned leads', 'የተመደቡ መሪዎች')}:{' '}
                        {prog.leads.length > 0
                          ? prog.leads.map(l => l.display_name || l.email).filter(Boolean).join(', ')
                          : t('None assigned', 'አልተመደበም')}
                      </p>
                    </div>
                    <span className={prog.active ? 'pill pill-accent' : 'pill'}>
                      {prog.active ? t('Active', 'ንቁ') : t('Inactive', 'ንቁ ያልሆነ')}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* 5. Full-Width Platform Security & System Health Meters */}
          <section className="panel">
            <div className="row-card-head" style={{ flexWrap: 'wrap', gap: '0.75rem' }}>
              <div>
                <h2>{t('Platform Snapshot', 'የመድረክ አጠቃላይ እይታ')}</h2>
                <p style={{ margin: '0.2rem 0 0' }}>{t('Live database protection, staff 2FA adoption, and worker queue health.', 'የቀጥታ የዳታቤዝ ጥበቃ፣ የሠራተኞች 2FA አጠቃቀም እና የሲስተም ጤና።')}</p>
              </div>
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                <button type="button" className="secondary" style={{ minHeight: 40 }} onClick={() => onNavigate('users')}>
                  <Users aria-hidden="true" /> {t('Open Users', 'ተጠቃሚዎችን ክፈት')}
                </button>
                <button type="button" className="secondary" style={{ minHeight: 40 }} onClick={() => onNavigate('health')}>
                  <Activity aria-hidden="true" /> {t('Open System Health', 'የሲስተም ጤናን ክፈት')}
                </button>
              </div>
            </div>

            <div className="exec-meter-grid">
              <div className="exec-meter-card">
                <div className="row-card-head">
                  <span><ShieldCheck aria-hidden="true" /> {t('RLS Database Protection', 'የRLS ዳታቤዝ ጥበቃ')}</span>
                  <strong>{platform.rlsCoveragePct}%</strong>
                </div>
                <div className="exec-meter-track"><div className="exec-meter-fill" style={{ width: `${Math.min(100, Math.max(0, platform.rlsCoveragePct))}%` }} /></div>
                <p>{t('Row-level tenant isolation active across all private tables.', 'በሁሉም የግል ሰንጠረዦች ላይ የረድፍ ደረጃ ጥበቃ ንቁ ነው።')}</p>
              </div>

              <div className="exec-meter-card">
                <div className="row-card-head">
                  <span><Users aria-hidden="true" /> {t('Staff 2FA / MFA Adoption', 'የሠራተኞች 2FA / MFA አጠቃቀም')}</span>
                  <strong>{platform.mfaPct}%</strong>
                </div>
                <div className="exec-meter-track"><div className="exec-meter-fill" style={{ width: `${Math.min(100, Math.max(0, platform.mfaPct))}%` }} /></div>
                <p>{t(`${platform.mfaCount} of ${platform.totalUsers} staff accounts verified with TOTP 2FA.`, `${platform.mfaCount} ከ${platform.totalUsers} የሠራተኛ መለያዎች በTOTP 2FA ተረጋግጠዋል።`)}</p>
              </div>

              <div className="exec-meter-card">
                <div className="row-card-head">
                  <span><Activity aria-hidden="true" /> {t('Delivery Queue & Schema', 'የማድረስ ወረፋ እና ስኪማ')}</span>
                  <span className="pill pill-accent">{platform.deliveryQueueStatus}</span>
                </div>
                <p style={{ marginTop: '0.5rem' }}>{t('Latest migration', 'የቅርብ ጊዜ ሽግግር')}: <strong>{platform.latestMigration}</strong></p>
              </div>
            </div>
          </section>

          {/* 6. Full-Width Recent Privileged Audit Log Feed */}
          <section className="panel">
            <div className="row-card-head" style={{ flexWrap: 'wrap', gap: '0.75rem' }}>
              <div>
                <h2><FileText aria-hidden="true" /> {t('Recent Privileged Audit Activity', 'የቅርብ ጊዜ የኦዲት እንቅስቃሴ')}</h2>
                <p style={{ margin: '0.2rem 0 0' }}>{t(`24h: ${platform.audit24h} events · 7d: ${platform.audit7d} events`, `24 ሰዓት: ${platform.audit24h} · 7 ቀናት: ${platform.audit7d}`)}</p>
              </div>
              <button type="button" className="secondary" style={{ minHeight: 40 }} onClick={() => onNavigate('audit')}>
                {t('Open Audit Logs', 'የኦዲት መዝገቦችን ክፈት')} <ArrowRight aria-hidden="true" />
              </button>
            </div>
            {platform.recentAudit.length === 0 ? (
              <div className="callout">
                {t('No privileged audit events recorded yet.', 'እስካሁን ምንም የኦዲት ክስተት አልተመዘገበም።')}
              </div>
            ) : (
              <div className="exec-feed-list">
                {platform.recentAudit.map(ev => (
                  <div className="exec-feed-row" key={ev.id}>
                    <div>
                      <strong>{humanizeSlug(ev.action, am)}</strong>
                      <p>{[ev.actor_email, ev.entity_type].filter(Boolean).join(' · ') || t('System event', 'የሲስተም ክስተት')}</p>
                    </div>
                    <span className="pill">{ev.occurred_at}</span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  )
}
