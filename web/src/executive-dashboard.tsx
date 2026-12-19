import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { AlertCircle, ArrowRight, BarChart3, CheckCircle2 } from 'lucide-react'
import { ActivityAreaChart, Sparkline, type ActivityPoint } from './analytics-charts'
import { tr } from './i18n'

export interface ExecutiveKpi {
  id: string
  label: string
  value: string | number
  delta?: string
  sparkline?: number[]
}

export interface ActionQueueItem {
  id: string
  kind: 'transfer_escalation' | 'org_approval' | 'identity_conflict' | 'pending_deletion' | string
  label: string
  count: number
  target_view?: string
}

function defaultTargetView(kind: string, isOrg: boolean): string {
  if (kind === 'transfer_escalation') return isOrg ? 'athletes' : 'escalations'
  if (kind === 'org_approval') return 'organizations'
  if (kind === 'identity_conflict') return isOrg ? 'athletes' : 'identity'
  if (kind === 'pending_deletion') return 'retention'
  return isOrg ? 'org_outlook' : 'outlook'
}

export default function ExecutiveDashboard({
  api,
  organizationId,
  organizationName,
  onNavigate,
  am,
}: {
  api?: SupabaseClient
  organizationId?: string
  organizationName?: string
  onNavigate: (view: string) => void
  am: boolean
}) {
  const t = tr(am)
  const isOrg = Boolean(organizationId)
  const [loading, setLoading] = useState(Boolean(api))
  const [kpis, setKpis] = useState<ExecutiveKpi[]>([])
  const [trend, setTrend] = useState<ActivityPoint[]>([])
  const [queue, setQueue] = useState<ActionQueueItem[]>([])

  useEffect(() => {
    let active = true
    if (!api) return
    setLoading(true)
    void api.rpc('system_outlook_command', {
      p_action: 'executive_kpis',
      p_payload: organizationId ? { organization_id: organizationId } : {},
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
  }, [api, organizationId])

  const displayKpis: ExecutiveKpi[] = kpis.length ? kpis : [
    { id: 'athletes', label: isOrg ? t('Active Athletes', 'ንቁ አትሌቶች') : t('Total Active Athletes', 'ጠቅላላ ንቁ አትሌቶች'), value: 0, sparkline: [] },
    { id: 'tested', label: t('Assessed This Cycle', 'በዚህ ዙር የተመዘኑ'), value: 0, sparkline: [] },
    { id: 'retest', label: t('Paired Retest Coverage', 'የድጋሚ ሙከራ ሽፋን'), value: '0%', sparkline: [] },
    { id: 'orgs', label: isOrg ? t('Active Branches', 'ንቁ ቅርንጫፎች') : t('Active Organizations', 'ንቁ ድርጅቶች'), value: 0, sparkline: [] },
  ]

  return (
    <div className="exec-dash">
      {loading && <p role="status">{t('Loading live executive metrics…', 'ቀጥታ የአፈጻጸም መለኪያዎችን በመጫን ላይ…')}</p>}

      <div className="kpi-strip exec-kpi-strip">
        {displayKpis.slice(0, 4).map(item => (
          <div className="kpi-tile exec-kpi-tile" key={item.id}>
            <div className="exec-kpi-top">
              <span>{item.label}</span>
              {item.delta && <small className="exec-kpi-delta">{item.delta}</small>}
            </div>
            <div className="exec-kpi-bottom">
              <strong>{item.value}</strong>
              {Array.isArray(item.sparkline) && item.sparkline.length > 1 && <Sparkline values={item.sparkline} />}
            </div>
          </div>
        ))}
      </div>

      <div className="split-layout">
        <section className="panel">
          <div className="row-card-head">
            <h2>{isOrg ? t(`${organizationName ?? 'Organization'} Monthly Activity`, 'የድርጅት ወርሃዊ እንቅስቃሴ') : t('City-Wide Monthly Activity', 'ከተማ አቀፍ ወርሃዊ እንቅስቃሴ')}</h2>
            <button type="button" className="secondary" onClick={() => onNavigate(isOrg ? 'org_outlook' : 'outlook')}>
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

          {!queue.length || queue.every(q => q.count === 0) ? (
            <div className="callout">
              <CheckCircle2 aria-hidden="true" /> {t('All governance queues are clear right now.', 'ሁሉም የአስተዳደር ወረፋዎች በአሁኑ ጊዜ ንጹህ ናቸው።')}
            </div>
          ) : (
            queue.map(item => (
              <button
                key={item.id}
                type="button"
                className="action-queue-row"
                onClick={() => onNavigate(item.target_view || defaultTargetView(item.kind, isOrg))}
              >
                <div className="action-queue-left">
                  <AlertCircle aria-hidden="true" />
                  <span>{item.label}</span>
                </div>
                <div className="action-queue-right">
                  <span className={item.count > 0 ? 'pill pill-accent' : 'pill'}>{item.count}</span>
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
