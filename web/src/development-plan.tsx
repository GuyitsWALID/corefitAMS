import { Suspense, lazy, useCallback, useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { motion } from 'motion/react'
import { CheckCircle2, RefreshCw, Target, TrendingUp } from 'lucide-react'
import { tr } from './i18n'
import type { WorkspaceAssignment } from './workspace'

const RecoveryAvailability = lazy(() => import('./recovery-availability'))
const RecoveryReference = lazy(() => import('./recovery-reference'))
const PeerComparison = lazy(() => import('./peer-comparison'))
const AthletePortal = lazy(() => import('./athlete-portal'))

interface TrendPoint {
  id: string
  date: string
  value: string
  unit: string
  source: string
  method: string
  comparable: boolean
}

interface ObjectiveReview {
  at: string
  outcome: string
  note: string
}

interface Objective {
  id: string
  title: string
  baseline: string
  current: string
  target: string
  coach: string
  reviewPeriod: string
  nextRetest: string
  status: 'in_progress' | 'achieved' | 'overdue'
  reviews: ObjectiveReview[]
}

interface PlanRecord {
  plan_id: string
  enrolment_id: string
  athlete_id: string
  athlete_name: string
  strengths: string
  improvement_areas: string
  recommendations: string
  updated_at?: string
  objectives: Objective[]
}

function asString(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : v == null ? fallback : String(v)
}

function normalizeObjective(raw: Record<string, unknown>, idx: number): Objective {
  const rawStatus = asString(raw.status, 'in_progress')
  const status: Objective['status'] =
    rawStatus === 'achieved' ? 'achieved' : rawStatus === 'overdue' ? 'overdue' : 'in_progress'
  const unit = asString(raw.unit)
  const baselineVal = raw.baseline_value != null ? `${raw.baseline_value}${unit ? ` ${unit}` : ''}` : asString(raw.baseline, '—')
  const currentVal = raw.current_value != null ? `${raw.current_value}${unit ? ` ${unit}` : ''}` : asString(raw.current, baselineVal)
  const targetVal = raw.target_value != null ? `${raw.target_value}${unit ? ` ${unit}` : ''}` : asString(raw.target, '—')
  const rawReviews = Array.isArray(raw.reviews) ? raw.reviews : []
  const reviews: ObjectiveReview[] = rawReviews.map(r => {
    const rec = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>
    return {
      at: asString(rec.at ?? rec.reviewed_at ?? rec.created_at).slice(0, 10) || '—',
      outcome: asString(rec.outcome ?? rec.status_after, 'Reviewed'),
      note: asString(rec.note ?? rec.notes),
    }
  })
  return {
    id: asString(raw.objective_id ?? raw.id, `obj-${idx}`),
    title: asString(raw.title ?? raw.protocol_code, 'Development objective'),
    baseline: baselineVal,
    current: currentVal,
    target: targetVal,
    coach: asString(raw.coach_name ?? raw.responsible_coach_id, 'Assigned coach'),
    reviewPeriod: asString(raw.review_period, '—'),
    nextRetest: asString(raw.retest_date ?? raw.next_retest, '—'),
    status,
    reviews,
  }
}

function normalizePlan(raw: Record<string, unknown>, idx: number): PlanRecord {
  const rawObjs = Array.isArray(raw.objectives) ? raw.objectives : []
  return {
    plan_id: asString(raw.plan_id ?? raw.id, `plan-${idx}`),
    enrolment_id: asString(raw.enrolment_id),
    athlete_id: asString(raw.athlete_id),
    athlete_name: asString(raw.athlete_name, 'Athlete'),
    strengths: asString(raw.strengths),
    improvement_areas: asString(raw.improvement_areas),
    recommendations: asString(raw.recommendations),
    updated_at: raw.updated_at ? asString(raw.updated_at) : undefined,
    objectives: rawObjs.map((o, i) => normalizeObjective((o && typeof o === 'object' ? o : {}) as Record<string, unknown>, i)),
  }
}

function normalizeTrends(raw: unknown): TrendPoint[] {
  if (!Array.isArray(raw)) return []
  return raw.map((item, idx) => {
    const r = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>
    return {
      id: asString(r.id ?? r.result_id, `pt-${idx}`),
      date: asString(r.date ?? r.assessment_date).slice(0, 10) || '—',
      value: asString(r.value ?? r.measured_value, '—'),
      unit: asString(r.unit),
      source: asString(r.source ?? r.source_label, 'Recorded'),
      method: asString(r.method, '—'),
      comparable: r.comparable !== false && r.method_compatible !== false,
    }
  })
}

export default function DevelopmentPlan({ api, target, am }: { api?: SupabaseClient; target: WorkspaceAssignment; am: boolean }) {
  const t = tr(am)
  const [section, setSection] = useState<'idp' | 'recovery' | 'reference' | 'peer' | 'portal'>('idp')
  const [plans, setPlans] = useState<PlanRecord[]>([])
  const [selectedPlanId, setSelectedPlanId] = useState<string>('')
  const [trendData, setTrendData] = useState<TrendPoint[]>([])
  const [trendLabel, setTrendLabel] = useState('')
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')
  const [reviewNote, setReviewNote] = useState('')
  const [feedback, setFeedback] = useState('')
  const [status, setStatus] = useState('')

  const activePlan = plans.find(p => p.plan_id === selectedPlanId) ?? plans[0] ?? null

  const loadPlansAndProgress = useCallback(async () => {
    if (!api) {
      setPlans([])
      setTrendData([])
      setLoading(false)
      return
    }
    setLoading(true)
    setErrorMsg('')
    try {
      const { data, error } = await api.rpc('development_plan_command', {
        payload: {
          operation: 'list_plans',
          organization_id: target.organization_id,
        }
      })
      if (error) {
        setErrorMsg(error.message || t('Unable to load development plans.', 'የእድገት ዕቅዶችን መጫን አልተቻለም።'))
        setPlans([])
        setTrendData([])
        return
      }
      const rawPlans = Array.isArray((data as { plans?: unknown[] } | null)?.plans)
        ? ((data as { plans: Record<string, unknown>[] }).plans)
        : []
      const normalized = rawPlans.map(normalizePlan)
      setPlans(normalized)
      const chosen = normalized.find(p => p.plan_id === selectedPlanId) ?? normalized[0] ?? null
      if (chosen) {
        setSelectedPlanId(chosen.plan_id)
        setFeedback(chosen.recommendations)
        if (chosen.enrolment_id) {
          const progressRes = await api.rpc('development_plan_command', {
            payload: {
              operation: 'get_athlete_progress',
              organization_id: target.organization_id,
              enrolment_id: chosen.enrolment_id,
            }
          })
          if (!progressRes.error && progressRes.data && typeof progressRes.data === 'object') {
            const pd = progressRes.data as Record<string, unknown>
            const pts = normalizeTrends(pd.trends ?? pd.results ?? pd.series)
            setTrendData(pts)
            setTrendLabel(asString(pd.protocol_label ?? pd.protocol_name, ''))
          } else {
            setTrendData([])
          }
        }
      } else {
        setSelectedPlanId('')
        setFeedback('')
        setTrendData([])
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('Unable to load development plans.', 'የእድገት ዕቅዶችን መጫን አልተቻለም።'))
    } finally {
      setLoading(false)
    }
  }, [api, target.organization_id, am])

  useEffect(() => {
    void loadPlansAndProgress()
  }, [loadPlansAndProgress])

  const comparableSeries = trendData.filter(p => p.comparable)
  const incompatibleSeries = trendData.filter(p => !p.comparable)

  async function recordOutcome(id: string, outcome: 'achieved' | 'in_progress') {
    if (!api) {
      setErrorMsg(t('Sign in with an active workspace to save objective reviews.', 'የዓላማ ግምገማን ለማስቀመጥ በንቁ የሥራ ቦታ ይግቡ።'))
      return
    }
    const note = reviewNote.trim() || (outcome === 'achieved' ? 'Target met on retest.' : 'Continuing block.')
    setSaving(true)
    setErrorMsg('')
    setStatus('')
    try {
      const { error } = await api.rpc('development_plan_command', {
        payload: {
          operation: 'review_objective',
          organization_id: target.organization_id,
          objective_id: id,
          status_after: outcome === 'achieved' ? 'achieved' : 'on_track',
          notes: note,
          request_id: crypto.randomUUID(),
        }
      })
      if (error) {
        setErrorMsg(error.message || t('Unable to save objective review.', 'የዓላማ ግምገማን ማስቀመጥ አልተቻለም።'))
        return
      }
      const at = new Date().toISOString().slice(0, 10)
      setPlans(prev => prev.map(plan => ({
        ...plan,
        objectives: plan.objectives.map(o => o.id !== id ? o : {
          ...o,
          status: outcome,
          reviews: [{ at, outcome: outcome === 'achieved' ? 'Achieved' : 'In progress', note }, ...o.reviews],
        }),
      })))
      setReviewNote('')
      setStatus(t('Objective review recorded independently. Other objectives remain unchanged.', 'የዓላማ ግምገማ በተናጠል ተመዝግቧል። ሌሎች ዓላማዎች አልተቀየሩም።'))
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('Unable to save objective review.', 'የዓላማ ግምገማን ማስቀመጥ አልተቻለም።'))
    } finally {
      setSaving(false)
    }
  }

  return <>
    <div className="segmented" role="group" aria-label={t('Development and recovery sections', 'የእድገት እና የማገገሚያ ክፍሎች')} style={{ marginBottom: '1rem' }}>
      <button type="button" aria-pressed={section === 'idp'} onClick={() => setSection('idp')}>
        {section === 'idp' && <motion.span layoutId="dev-tab-thumb" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} className="segmented-thumb" aria-hidden="true" />}
        {t('Development & IDP', 'እድገት እና የግል ዕቅድ')}
      </button>
      <button type="button" aria-pressed={section === 'recovery'} onClick={() => setSection('recovery')}>
        {section === 'recovery' && <motion.span layoutId="dev-tab-thumb" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} className="segmented-thumb" aria-hidden="true" />}
        {t('Recovery & availability', 'ማገገሚያ እና ዝግጁነት')}
      </button>
      <button type="button" aria-pressed={section === 'reference'} onClick={() => setSection('reference')}>
        {section === 'reference' && <motion.span layoutId="dev-tab-thumb" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} className="segmented-thumb" aria-hidden="true" />}
        {t('Pre-injury reference', 'የቅድመ-ጉዳት ማጣቀሻ')}
      </button>
      <button type="button" aria-pressed={section === 'peer'} onClick={() => setSection('peer')}>
        {section === 'peer' && <motion.span layoutId="dev-tab-thumb" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} className="segmented-thumb" aria-hidden="true" />}
        {t('Peer comparison', 'የእኩዮች ንጽጽር')}
      </button>
      <button type="button" aria-pressed={section === 'portal'} onClick={() => setSection('portal')}>
        {section === 'portal' && <motion.span layoutId="dev-tab-thumb" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} className="segmented-thumb" aria-hidden="true" />}
        {t('Athlete access (Phase 2)', 'የአትሌት መዳረሻ (ምዕራፍ 2)')}
      </button>
    </div>

    {section === 'recovery' ? (
      <Suspense fallback={<p>{t('Loading recovery availability…', 'የማገገሚያ ዝግጁነት በመጫን ላይ…')}</p>}>
        <RecoveryAvailability api={api} target={target} am={am}/>
      </Suspense>
    ) : section === 'reference' ? (
      <Suspense fallback={<p>{t('Loading pre-injury reference…', 'የቅድመ-ጉዳት ማጣቀሻ በመጫን ላይ…')}</p>}>
        <RecoveryReference api={api} target={target} am={am}/>
      </Suspense>
    ) : section === 'peer' ? (
      <Suspense fallback={<p>{t('Loading peer comparison…', 'የእኩዮች ንጽጽር በመጫን ላይ…')}</p>}>
        <PeerComparison api={api} target={target} am={am}/>
      </Suspense>
    ) : section === 'portal' ? (
      <Suspense fallback={<p>{t('Loading athlete access…', 'የአትሌት መዳረሻ በመጫን ላይ…')}</p>}>
        <AthletePortal api={api} target={target} am={am}/>
      </Suspense>
    ) : (
    <div className="split-layout">
      <section className="panel">
        <div className="row-card-head">
          <h2>{t('Individual Development Plan', 'የግል የእድገት ዕቅድ')}</h2>
          <span className="pill">{activePlan ? `${activePlan.athlete_name} · ${target.organization_name}` : target.organization_name}</span>
        </div>
        <p>{t('Review each objective independently with baseline, current comparable value, target, assigned coach and next retest date.', 'እያንዳንዱን ዓላማ ከመነሻ፣ ከወቅታዊ ተነጻጻሪ እሴት፣ ከግብ፣ ከተመደበ አሰልጣኝ እና ከቀጣይ የድጋሚ ሙከራ ቀን ጋር በተናጠል ይገምግሙ።')}</p>

        {errorMsg && (
          <div className="callout" role="alert">
            <span>{errorMsg}</span>
            <button type="button" className="secondary" onClick={() => void loadPlansAndProgress()} style={{ marginLeft: '0.75rem' }}>
              <RefreshCw aria-hidden="true"/> {t('Retry', 'እንደገና ሞክር')}
            </button>
          </div>
        )}

        {loading ? (
          <p role="status">{t('Loading individual development plans…', 'የግል የእድገት ዕቅዶች በመጫን ላይ…')}</p>
        ) : !activePlan ? (
          <div className="callout">
            {t('No individual development plans have been recorded for this scope yet.', 'ለዚህ ወሰን እስካሁን ምንም የግል የእድገት ዕቅድ አልተመዘገበም።')}
          </div>
        ) : (
          <>
            {plans.length > 1 && (
              <label>{t('Select athlete plan', 'የአትሌት ዕቅድ ይምረጡ')}
                <select value={activePlan.plan_id} onChange={e => setSelectedPlanId(e.target.value)}>
                  {plans.map(p => <option key={p.plan_id} value={p.plan_id}>{p.athlete_name}</option>)}
                </select>
              </label>
            )}

            <div className="setup-step">
              <h3><Target aria-hidden="true"/> {t('Strengths and coaching feedback', 'ጥንካሬዎች እና የአሰልጣኝ አስተያየት')}</h3>
              <label>{t('Coaching recommendation', 'የአሰልጣኝ ምክር')}
                <input value={feedback} onChange={e => setFeedback(e.target.value)}/>
              </label>
              <label>{t('Retest review note', 'የድጋሚ ሙከራ ግምገማ ማስታወሻ')}
                <input value={reviewNote} onChange={e => setReviewNote(e.target.value)} placeholder={t('Enter retest review note', 'የድጋሚ ሙከራ ግምገማ ማስታወሻ ያስገቡ')}/>
              </label>
            </div>

            {status && <p role="status">{status}</p>}

            {activePlan.objectives.length === 0 ? (
              <div className="callout">
                {t('No objectives added to this plan yet.', 'ለዚህ ዕቅድ እስካሁን ምንም ዓላማ አልተጨመረም።')}
              </div>
            ) : activePlan.objectives.map(obj => (
              <article className="row-card" key={obj.id}>
                <div className="row-card-head">
                  <strong>{obj.title}</strong>
                  <span className={obj.status === 'achieved' ? 'pill pill-accent' : 'pill'}>
                    {obj.status === 'achieved' ? t('Achieved', 'ተሳክቷል') : t('In progress', 'በሂደት ላይ')}
                  </span>
                </div>
                <p>{t('Baseline', 'መነሻ')}: {obj.baseline} · {t('Current', 'ወቅታዊ')}: <strong>{obj.current}</strong> · {t('Target', 'ግብ')}: <strong>{obj.target}</strong></p>
                <p>{t('Coach', 'አሰልጣኝ')}: {obj.coach} · {t('Review period', 'የግምገማ ጊዜ')}: {obj.reviewPeriod} · {t('Next retest', 'ቀጣይ ሙከራ')}: {obj.nextRetest}</p>
                {obj.reviews.length > 0 && (
                  <div className="callout">
                    {t('Latest review', 'የቅርብ ጊዜ ግምገማ')} ({obj.reviews[0].at}): <strong>{obj.reviews[0].outcome}</strong> — {obj.reviews[0].note}
                  </div>
                )}
                <div className="actions">
                  <button type="button" className="primary" disabled={saving} onClick={() => void recordOutcome(obj.id, 'achieved')}>
                    <CheckCircle2 aria-hidden="true"/>{t('Mark objective achieved', 'ዓላማው ተሳክቷል በል')}
                  </button>
                  <button type="button" className="secondary" disabled={saving} onClick={() => void recordOutcome(obj.id, 'in_progress')}>
                    {t('Log progress review', 'የሂደት ግምገማ መዝግብ')}
                  </button>
                </div>
              </article>
            ))}
          </>
        )}
      </section>

      <section className="panel">
        <div className="row-card-head">
          <h2>{t('Source-labelled trends', 'ምንጭ የተሰየሙ አዝማሚያዎች')}</h2>
          {trendLabel && <span className="pill"><TrendingUp aria-hidden="true"/> {trendLabel}</span>}
        </div>

        <div className="setup-step">
          <h3>{t('Comparable series', 'ተነጻጻሪ ተከታታይ')}</h3>
          {comparableSeries.length === 0 ? (
            <p>{t('No comparable trend records available yet.', 'እስካሁን ምንም ተነጻጻሪ አዝማሚያ መዝገብ የለም።')}</p>
          ) : comparableSeries.map(pt => (
            <div className="row-card" key={pt.id}>
              <div className="row-card-head">
                <strong>{pt.date} · {pt.value} {pt.unit}</strong>
                <span className="pill pill-accent">{pt.source}</span>
              </div>
              <p>{pt.method}</p>
            </div>
          ))}
        </div>

        <div className="setup-step">
          <h3>{t('Separate incompatible series', 'የተለየ የማይጣጣም ተከታታይ')}</h3>
          <p>{t('Incompatible measurement methods are preserved with source labels outside the comparable trend.', 'የማይጣጣሙ የመለኪያ ዘዴዎች ከተነጻጻሪ አዝማሚያ ውጭ ከምንጭ መለያ ጋር ይቀመጣሉ።')}</p>
          {incompatibleSeries.length === 0 ? (
            <p>{t('No incompatible measurement records for this athlete.', 'ለዚህ አትሌት ምንም የማይጣጣም የመለኪያ መዝገብ የለም።')}</p>
          ) : incompatibleSeries.map(pt => (
            <div className="row-card" key={pt.id}>
              <div className="row-card-head">
                <strong>{pt.date} · {pt.value} {pt.unit}</strong>
                <span className="pill">{pt.source}</span>
              </div>
              <p>{pt.method}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
    )}
  </>
}
