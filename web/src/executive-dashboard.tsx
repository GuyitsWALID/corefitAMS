import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { AlertCircle, ArrowRight, BarChart3, CheckCircle2 } from 'lucide-react'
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

function defaultTargetView(item: ActionQueueItem, scope: 'system' | 'programme' | 'org'): string {
  if (item.target_view) return item.target_view
  const kind = item.kind ?? item.type ?? ''
  if (scope === 'programme') {
    if (kind === 'enrolled_orgs' || kind === 'behind_organizations') return 'enrolled_orgs'
    if (kind === 'pending_releases' || kind === 'report_release') return 'reports'
    if (kind === 'protocol_review' || kind === 'testing_windows') return 'protocols'
    return 'pl_outlook'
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
  const [loading, setLoading] = useState(Boolean(api))
  const [kpis, setKpis] = useState<ExecutiveKpi[]>([])
  const [trend, setTrend] = useState<ActivityPoint[]>([])
  const [queue, setQueue] = useState<ActionQueueItem[]>([])

  useEffect(() => {
    let active = true
    if (!api) return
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
      if (res.error || !res.data || typeof res.data !== 'object') return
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

  const displayKpis: ExecutiveKpi[] = kpis.length ? kpis : scope === 'programme' ? [
    { key: 'enrolled_orgs', label: t('Enrolled Orgs & Districts', 'የተመዘገቡ ድርጅቶች እና ክፍለ ከተሞች'), value: 0, sparkline: [] },
    { key: 'eligible_cov', label: t('Eligible Athletes & Coverage %', 'ብቁ አትሌቶች እና ሽፋን %'), value: '0%', sparkline: [] },
    { key: 'paired_retest', label: t('Paired Baseline→Retest Rate %', 'የተጣመረ ድጋሚ ሙከራ %'), value: '0%', sparkline: [] },
    { key: 'protocols_releases', label: t('Published Protocols & Releases', 'የታተሙ ፕሮቶኮሎች እና ልቀቶች'), value: 0, sparkline: [] },
  ] : [
    { key: 'athletes', label: isOrg ? t('Active Athletes', 'ንቁ አትሌቶች') : t('Total Active Athletes', 'ጠቅላላ ንቁ አትሌቶች'), value: 0, sparkline: [] },
    { key: 'tested', label: t('Assessed This Cycle', 'በዚህ ዙር የተመዘኑ'), value: 0, sparkline: [] },
    { key: 'retest', label: t('Paired Retest Coverage', 'የድጋሚ ሙከራ ሽፋን'), value: '0%', sparkline: [] },
    { key: 'orgs', label: isOrg ? t('Active Branches', 'ንቁ ቅርንጫፎች') : t('Active Organizations', 'ንቁ ድርጅቶች'), value: 0, sparkline: [] },
  ]

  return (
    <div className="exec-dash">
      {loading && <p role="status">{t('Loading live executive metrics…', 'ቀጥታ የአፈጻጸም መለኪያዎችን በመጫን ላይ…')}</p>}

      <div className="kpi-strip exec-kpi-strip">
        {displayKpis.slice(0, 4).map((item, idx) => (
          <div className="kpi-tile exec-kpi-tile" key={item.id ?? item.key ?? `kpi-${idx}`}>
            <div className="exec-kpi-top">
              <span>{item.label}</span>
              {item.delta && <small className="exec-kpi-delta">{item.delta}</small>}
            </div>
            <div className="exec-kpi-bottom">
              <strong>{item.value ?? 0}</strong>
              {Array.isArray(item.sparkline) && item.sparkline.length > 1 && <Sparkline values={item.sparkline} />}
            </div>
            {item.sublabel && <p className="exec-kpi-sublabel">{item.sublabel}</p>}
          </div>
        ))}
      </div>

      <div className="split-layout">
        <section className="panel">
          <div className="row-card-head">
            <h2>{isOrg ? t(`${organizationName ?? 'Organization'} Monthly Activity`, 'የድርጅት ወርሃዊ እንቅስቃሴ') : scope === 'programme' ? t('Programme Monthly Activity', 'የፕሮግራም ወርሃዊ እንቅስቃሴ') : t('City-Wide Monthly Activity', 'ከተማ አቀፍ ወርሃዊ እንቅስቃሴ')}</h2>
            <button type="button" className="secondary" onClick={() => onNavigate(isOrg ? 'org_outlook' : scope === 'programme' ? 'pl_outlook' : 'outlook')}>
              <BarChart3 aria-hidden="true" />{t('Open Outlook & Talent ID', 'Outlook & Talent ID ክፈት')}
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
    </div>
  )
}
