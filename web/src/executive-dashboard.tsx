import { ReadProblem, readProblem, type Problem } from './programme-records'
import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  Activity, AlertCircle, ArrowRight, ArrowRightLeft, BarChart3, Building2,
  CheckCircle2, FileText, Fingerprint, Layers, ShieldCheck, Users
} from 'lucide-react'
import { ActivityAreaChart, Sparkline, type ActivityPoint } from './analytics-charts'
import { tr } from './i18n'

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

interface PlatformSnapshotState {
  activeOrgs: number
  pendingApps: number
  activeProgrammes: number
  assignedLeads: number
  overdueTransfers: number
  openIdentityCases: number
  totalUsers: number
  mfaPct: number
  rlsCoveragePct: number
  deliveryQueueStatus: string
  latestMigration: string
  audit24h: number
  audit7d: number
}

const emptySnapshot: PlatformSnapshotState = {
  activeOrgs: 0,
  pendingApps: 0,
  activeProgrammes: 0,
  assignedLeads: 0,
  overdueTransfers: 0,
  openIdentityCases: 0,
  totalUsers: 0,
  mfaPct: 0,
  rlsCoveragePct: 100,
  deliveryQueueStatus: 'Healthy',
  latestMigration: '—',
  audit24h: 0,
  audit7d: 0,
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
  const [snapshot, setSnapshot] = useState<PlatformSnapshotState>(emptySnapshot)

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
      api.rpc('organization_provisioning_command', { payload: { operation: 'list_applications' } }),
      api.rpc('transfer_command', { payload: { operation: 'list_transfers' } }),
      api.rpc('identity_resolution_command', { payload: { operation: 'list_cases' } }),
    ]).then(([healthRes, usersRes, progsRes, auditRes, appsRes, transfersRes, idRes]) => {
      if (!active) return
      const next: PlatformSnapshotState = { ...emptySnapshot }

      if (healthRes.status === 'fulfilled' && !healthRes.value.error && healthRes.value.data && typeof healthRes.value.data === 'object') {
        const h = healthRes.value.data as Record<string, unknown>
        const rlsPct = typeof h.rls_coverage_pct === 'number'
          ? h.rls_coverage_pct
          : (typeof h.rls_tables_enabled === 'number' && typeof h.rls_tables_total === 'number' && h.rls_tables_total > 0
            ? Math.round((h.rls_tables_enabled / h.rls_tables_total) * 100)
            : 100)
        next.rlsCoveragePct = rlsPct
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
        const mfaCount = users.filter(u => u?.mfa_enabled === true).length
        next.mfaPct = users.length > 0 ? Math.round((mfaCount / users.length) * 100) : 0
      }

      if (progsRes.status === 'fulfilled' && !progsRes.value.error && progsRes.value.data && typeof progsRes.value.data === 'object') {
        const progs = Array.isArray((progsRes.value.data as { programmes?: unknown[] }).programmes)
          ? (progsRes.value.data as { programmes: Array<{ active?: boolean; leads?: unknown[] }> }).programmes
          : []
        next.activeProgrammes = progs.filter(p => p?.active !== false).length
        next.assignedLeads = progs.reduce((acc, p) => acc + (Array.isArray(p?.leads) ? p.leads.length : 0), 0)
      }

      if (auditRes.status === 'fulfilled' && !auditRes.value.error && auditRes.value.data && typeof auditRes.value.data === 'object') {
        const a = auditRes.value.data as Record<string, unknown>
        next.audit24h = Number(a.count_24h ?? a.last_24h ?? a.events_24h ?? 0) || 0
        next.audit7d = Number(a.count_7d ?? a.last_7d ?? a.events_7d ?? 0) || 0
      }

      if (appsRes.status === 'fulfilled' && !appsRes.value.error && appsRes.value.data && typeof appsRes.value.data === 'object') {
        const apps = Array.isArray((appsRes.value.data as { applications?: unknown[] }).applications)
          ? (appsRes.value.data as { applications: Array<{ decision?: string }> }).applications
          : []
        next.activeOrgs = apps.filter(a => a?.decision === 'approved').length
        next.pendingApps = apps.filter(a => a?.decision === 'pending').length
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

      setSnapshot(next)
    })
    return () => { active = false }
  }, [api, scope])

  if (loading) return <p role="status">{t('Loading metrics…', 'መለኪያዎችን በመጫን ላይ…')}</p>
  if (problem) return <ReadProblem problem={problem} am={am}/>
  if (!programmeMode && scope !== 'system' && !kpis.length && !trend.length && !queue.length) {
    return <p role="status">{t('No activity yet.', 'እንቅስቃሴ የለም።')}</p>
  }

  const next = queue.find(item => item.count > 0 && ['draft_protocols', 'draft_cycles', 'no_active_cycle', 'testing_windows', 'orgs_behind_window', 'pending_report_releases'].includes(item.type ?? ''))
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

      <div className="stack-col">
        <section className="panel">
          <div className="row-card-head">
            <h2>{isOrg ? t(`${organizationName ?? 'Organization'} Monthly Activity`, 'የድርጅት ወርሃዊ እንቅስቃሴ') : scope === 'programme' ? t('Programme Monthly Activity', 'የፕሮግራም ወርሃዊ እንቅስቃሴ') : t('City-Wide Monthly Activity', 'ከተማ አቀፍ ወርሃዊ እንቅስቃሴ')}</h2>
            <button type="button" className="secondary" onClick={() => onNavigate(isOrg ? 'org_outlook' : scope === 'programme' ? 'reports' : 'outlook')}>
              <BarChart3 aria-hidden="true" />{programmeMode ? t('Reports & Insights', 'ሪፖርቶች እና ትንታኔ') : t('Open Outlook & Talent ID', 'Outlook & Talent ID ክፈት')}
            </button>
          </div>
          <p>{t('Comparable finalized assessments recorded per month across active testing windows.', 'በንቁ የምዘና ጊዜያት በየወሩ የተመዘገቡ የተጠናቀቁ ምዘናዎች።')}</p>
          <ActivityAreaChart data={trend} am={am} />
        </section>

        <section className="panel">
          <div className="row-card-head">
            <h2>{t('Action Queue', 'የተግባር ወረፋ')}</h2>
            <span className={queue.some(q => q.count > 0) ? 'pill pill-accent' : 'pill'}>
              {queue.reduce((acc, q) => acc + (q.count || 0), 0)} {t('open', 'ክፍት')}
            </span>
          </div>
          <p>{t('Items requiring governance review or timely approval.', 'የአስተዳደር ግምገማ ወይም ወቅታዊ ማጽደቂያ የሚያስፈልጋቸው ጉዳዮች።')}</p>

          {!queue.length || queue.every(q => (Number(q.count) || 0) === 0) ? (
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
      </div>

      {scope === 'system' && (
        <section className="panel exec-snapshot-section">
          <div className="row-card-head">
            <div>
              <h2>{t('Platform Snapshot', 'የመድረክ አጠቃላይ እይታ')}</h2>
              <p style={{ margin: '0.2rem 0 0' }}>{t('Live status and direct entry across core System Administration domains.', 'በዋና የሲስተም አስተዳደር ክፍሎች ላይ የቀጥታ ሁኔታ እና ቀጥታ መግቢያ።')}</p>
            </div>
            <span className="pill pill-accent">{t('Live overview', 'የቀጥታ እይታ')}</span>
          </div>

          <div className="exec-snapshot-grid">
            <article className="row-card exec-snapshot-card">
              <div className="row-card-head">
                <strong><Building2 aria-hidden="true" /> {t('Organizations & Onboarding', 'ድርጅቶች እና ምዝገባ')}</strong>
                <span className={snapshot.pendingApps > 0 ? 'pill pill-accent' : 'pill'}>
                  {snapshot.pendingApps} {t('pending', 'በመጠባበቅ ላይ')}
                </span>
              </div>
              <p>{t('Active organizations', 'ንቁ ድርጅቶች')}: <strong>{snapshot.activeOrgs}</strong> · {t('Pending applications', 'በመጠባበቅ ላይ ያሉ ማመልከቻዎች')}: <strong>{snapshot.pendingApps}</strong></p>
              <div className="actions">
                <button type="button" className="secondary" style={{ minHeight: 44 }} onClick={() => onNavigate('organizations')}>
                  {t('Open Organizations', 'ድርጅቶችን ክፈት')} <ArrowRight aria-hidden="true" />
                </button>
              </div>
            </article>

            <article className="row-card exec-snapshot-card">
              <div className="row-card-head">
                <strong><Layers aria-hidden="true" /> {t('Programmes & Leads', 'ፕሮግራሞች እና መሪዎች')}</strong>
                <span className="pill">{snapshot.activeProgrammes} {t('active', 'ንቁ')}</span>
              </div>
              <p>{t('Active programmes', 'ንቁ ፕሮግራሞች')}: <strong>{snapshot.activeProgrammes}</strong> · {t('Assigned leads', 'የተመደቡ መሪዎች')}: <strong>{snapshot.assignedLeads}</strong></p>
              <div className="actions">
                <button type="button" className="secondary" style={{ minHeight: 44 }} onClick={() => onNavigate('programmes')}>
                  {t('Open Programmes & Leads', 'ፕሮግራሞችን ክፈት')} <ArrowRight aria-hidden="true" />
                </button>
              </div>
            </article>

            <article className="row-card exec-snapshot-card">
              <div className="row-card-head">
                <strong><ArrowRightLeft aria-hidden="true" /> {t('Transfer Escalations & Identity', 'የዝውውር ጉዳዮች እና ማንነት')}</strong>
                <span className={(snapshot.overdueTransfers + snapshot.openIdentityCases) > 0 ? 'pill pill-accent' : 'pill'}>
                  {snapshot.overdueTransfers + snapshot.openIdentityCases} {t('open', 'ክፍት')}
                </span>
              </div>
              <p>{t('Overdue >72h transfers', 'ከ72 ሰዓት በላይ የቆዩ ዝውውሮች')}: <strong>{snapshot.overdueTransfers}</strong> · {t('Open identity cases', 'ክፍት የማንነት ጉዳዮች')}: <strong>{snapshot.openIdentityCases}</strong></p>
              <div className="actions">
                <button type="button" className="secondary" style={{ minHeight: 44 }} onClick={() => onNavigate('escalations')}>
                  {t('Open Escalations', 'ጉዳዮችን ክፈት')} <ArrowRight aria-hidden="true" />
                </button>
                <button type="button" className="secondary" style={{ minHeight: 44 }} onClick={() => onNavigate('identity')}>
                  <Fingerprint aria-hidden="true" /> {t('Identity', 'ማንነት')}
                </button>
              </div>
            </article>

            <article className="row-card exec-snapshot-card">
              <div className="row-card-head">
                <strong><Users aria-hidden="true" /> {t('Users & 2FA Security', 'ተጠቃሚዎች እና 2FA ደህንነት')}</strong>
                <span className="pill pill-accent"><ShieldCheck aria-hidden="true" /> {snapshot.mfaPct}% MFA</span>
              </div>
              <p>{t('Total staff accounts', 'ጠቅላላ የሠራተኛ መለያዎች')}: <strong>{snapshot.totalUsers}</strong> · {t('2FA adoption', 'የ2FA አጠቃቀም')}: <strong>{snapshot.mfaPct}%</strong></p>
              <div className="actions">
                <button type="button" className="secondary" style={{ minHeight: 44 }} onClick={() => onNavigate('users')}>
                  {t('Open Users', 'ተጠቃሚዎችን ክፈት')} <ArrowRight aria-hidden="true" />
                </button>
              </div>
            </article>

            <article className="row-card exec-snapshot-card">
              <div className="row-card-head">
                <strong><Activity aria-hidden="true" /> {t('System Health', 'የሲስተም ጤና')}</strong>
                <span className="pill pill-accent">RLS {snapshot.rlsCoveragePct}%</span>
              </div>
              <p>{t('Delivery queue', 'የማድረስ ወረፋ')}: <strong>{snapshot.deliveryQueueStatus}</strong> · {t('Latest migration', 'የቅርብ ጊዜ ሽግግር')}: <strong>{snapshot.latestMigration}</strong></p>
              <div className="actions">
                <button type="button" className="secondary" style={{ minHeight: 44 }} onClick={() => onNavigate('health')}>
                  {t('Open System Health', 'የሲስተም ጤናን ክፈት')} <ArrowRight aria-hidden="true" />
                </button>
              </div>
            </article>

            <article className="row-card exec-snapshot-card">
              <div className="row-card-head">
                <strong><FileText aria-hidden="true" /> {t('Recent Audit Pulse', 'የቅርብ ጊዜ ኦዲት እንቅስቃሴ')}</strong>
                <span className="pill">24h: {snapshot.audit24h}</span>
              </div>
              <p>{t('Privileged events (24h)', 'ልዩ ፈቃድ ክስተቶች (24 ሰዓት)')}: <strong>{snapshot.audit24h}</strong> · {t('Last 7 days', 'ያለፉት 7 ቀናት')}: <strong>{snapshot.audit7d}</strong></p>
              <div className="actions">
                <button type="button" className="secondary" style={{ minHeight: 44 }} onClick={() => onNavigate('audit')}>
                  {t('Open Audit Logs', 'የኦዲት መዝገቦችን ክፈት')} <ArrowRight aria-hidden="true" />
                </button>
              </div>
            </article>
          </div>
        </section>
      )}
    </div>
  )
}
