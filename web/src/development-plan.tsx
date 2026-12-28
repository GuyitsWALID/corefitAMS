import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { motion } from 'motion/react'
import {
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  History,
  Plus,
  RefreshCw,
  Save,
  Target,
  TrendingUp,
  X,
} from 'lucide-react'
import { humanizeError, humanizeSlug, methodLabel, statusLabel, tr } from './i18n'
import type { WorkspaceAssignment } from './workspace'

const RecoveryAvailability = lazy(() => import('./recovery-availability'))

interface TrendPoint {
  id: string
  date: string
  value: string
  numericValue: number | null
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
  priority?: 'high' | 'medium' | 'low'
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

const OBJECTIVE_METHODS = [
  'timing_gate',
  'jump_mat',
  'force_plate',
  'optical_sensor',
  'tape_measure',
  'manual_stopwatch',
  'other',
] as const

function asString(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : v == null ? fallback : String(v)
}

function parseNumeric(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v !== 'string') return null
  const match = v.trim().match(/-?\d+(?:\.\d+)?/)
  if (!match) return null
  const n = Number(match[0])
  return Number.isFinite(n) ? n : null
}

function displayMethod(raw: string, am: boolean): string {
  const trimmed = raw.trim()
  if (!trimmed || trimmed === '—') return '—'
  if (/^[a-z0-9_]+$/.test(trimmed)) return methodLabel(trimmed, am)
  return trimmed
}

function displaySlug(raw: string, am: boolean): string {
  const trimmed = raw.trim()
  if (!trimmed || trimmed === '—') return '—'
  if (/^[a-z0-9]+_[a-z0-9_]+$/.test(trimmed)) return humanizeSlug(trimmed, am)
  return trimmed
}

function normalizeObjective(raw: Record<string, unknown>, idx: number): Objective {
  const rawStatus = asString(raw.status, 'in_progress')
  const status: Objective['status'] =
    rawStatus === 'achieved' ? 'achieved' : rawStatus === 'overdue' ? 'overdue' : 'in_progress'
  const rawPriority = asString(raw.priority)
  const priority: Objective['priority'] =
    rawPriority === 'high' || rawPriority === 'medium' || rawPriority === 'low' ? rawPriority : undefined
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
    priority,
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
  const out: TrendPoint[] = []
  let primaryMethod = ''
  raw.forEach((item, idx) => {
    const r = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>
    if (Array.isArray(r.points)) {
      const seriesMethod = asString(r.method, '—')
      const seriesUnit = asString(r.unit)
      if (!primaryMethod) primaryMethod = seriesMethod.toLowerCase()
      const isComparable = seriesMethod.toLowerCase() === primaryMethod
      ;(r.points as unknown[]).forEach((p, pIdx) => {
        const pt = (p && typeof p === 'object' ? p : {}) as Record<string, unknown>
        const val = asString(pt.value ?? pt.measured_value, '—')
        out.push({
          id: asString(pt.result_id ?? pt.id, `pt-${idx}-${pIdx}`),
          date: asString(pt.assessment_date ?? pt.date).slice(0, 10) || '—',
          value: val,
          numericValue: parseNumeric(pt.value ?? pt.measured_value),
          unit: seriesUnit,
          source: asString(pt.source ?? r.source_label, 'Verified'),
          method: seriesMethod,
          comparable: isComparable,
        })
      })
      return
    }
    const val = asString(r.value ?? r.measured_value, '—')
    out.push({
      id: asString(r.id ?? r.result_id, `pt-${idx}`),
      date: asString(r.date ?? r.assessment_date).slice(0, 10) || '—',
      value: val,
      numericValue: parseNumeric(r.value ?? r.measured_value),
      unit: asString(r.unit),
      source: asString(r.source ?? r.source_label, 'Recorded'),
      method: asString(r.method, '—'),
      comparable: r.comparable !== false && r.method_compatible !== false,
    })
  })
  return out
}

function ComparableTrendChart({
  points,
  am,
}: {
  points: TrendPoint[]
  am: boolean
}) {
  const t = tr(am)
  const plotted = points.filter(p => p.numericValue !== null)
  const [selectedId, setSelectedId] = useState<string>('')

  useEffect(() => {
    if (plotted.length > 0 && !plotted.some(p => p.id === selectedId)) {
      setSelectedId(plotted[plotted.length - 1].id)
    }
  }, [plotted, selectedId])

  if (plotted.length === 0) return null

  const values = plotted.map(p => p.numericValue as number)
  const minVal = Math.min(...values)
  const maxVal = Math.max(...values)
  const pad = maxVal === minVal ? Math.max(Math.abs(minVal) * 0.1, 0.25) : (maxVal - minVal) * 0.18
  const yMin = minVal - pad
  const yMax = maxVal + pad
  const unit = plotted[0]?.unit ?? ''

  const width = 600
  const height = 180
  const margin = { top: 20, right: 24, bottom: 34, left: 54 }
  const innerW = width - margin.left - margin.right
  const innerH = height - margin.top - margin.bottom

  const coords = plotted.map((pt, i) => {
    const x = plotted.length === 1
      ? margin.left + innerW / 2
      : margin.left + (i / (plotted.length - 1)) * innerW
    const ratio = (pt.numericValue! - yMin) / (yMax - yMin || 1)
    const y = margin.top + (1 - ratio) * innerH
    return { pt, x, y }
  })

  const linePath = coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ')
  const areaPath = coords.length > 1
    ? `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(margin.top + innerH).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(margin.top + innerH).toFixed(1)} Z`
    : ''

  const yTicks = [yMax, (yMax + yMin) / 2, yMin]
  const active = plotted.find(p => p.id === selectedId) ?? plotted[plotted.length - 1]

  return (
    <div className="chart-shell">
      <svg
        className="chart-svg"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={t('Comparable performance trend chart', 'ተነጻጻሪ የአፈጻጸም አዝማሚያ ገበታ')}
      >
        {yTicks.map((val, idx) => {
          const y = margin.top + (idx / 2) * innerH
          return (
            <g key={idx}>
              <line
                x1={margin.left}
                x2={width - margin.right}
                y1={y}
                y2={y}
                stroke="var(--line)"
                strokeDasharray={idx === 2 ? undefined : '3 3'}
              />
              <text
                x={margin.left - 8}
                y={y + 4}
                textAnchor="end"
                fontSize="11"
                fill="var(--ink-subtle)"
                style={{ fontVariantNumeric: 'tabular-nums' }}
              >
                {val.toFixed(2)}{unit ? ` ${unit}` : ''}
              </text>
            </g>
          )
        })}

        {areaPath && <path d={areaPath} fill="var(--tint-soft)" />}
        {coords.length > 1 && (
          <path
            d={linePath}
            fill="none"
            stroke="var(--tint)"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {coords.map(({ pt, x, y }) => {
          const isSelected = pt.id === active.id
          return (
            <g
              key={pt.id}
              style={{ cursor: 'pointer' }}
              onClick={() => setSelectedId(pt.id)}
            >
              <circle
                cx={x}
                cy={y}
                r={isSelected ? 6.5 : 4.5}
                fill={isSelected ? 'var(--active-pill)' : 'var(--surface)'}
                stroke="var(--tint)"
                strokeWidth="2.5"
              />
              <text
                x={x}
                y={height - 10}
                textAnchor="middle"
                fontSize="11"
                fill={isSelected ? 'var(--ink)' : 'var(--ink-subtle)'}
                fontWeight={isSelected ? 600 : 400}
                style={{ fontVariantNumeric: 'tabular-nums' }}
              >
                {pt.date}
              </text>
            </g>
          )
        })}
      </svg>

      {active && (
        <div className="chart-tooltip" role="status">
          <strong>{active.date}</strong>
          <span>·</span>
          <strong>{active.value} {active.unit}</strong>
          <span>·</span>
          <span>{active.source}</span>
          <span>·</span>
          <span>{displayMethod(active.method, am)}</span>
        </div>
      )}
    </div>
  )
}

export default function DevelopmentPlan({ api, target, am }: { api?: SupabaseClient; target: WorkspaceAssignment; am: boolean }) {
  const t = tr(am)
  const [section, setSection] = useState<'idp' | 'recovery'>('idp')
  const [plans, setPlans] = useState<PlanRecord[]>([])
  const [selectedPlanId, setSelectedPlanId] = useState<string>('')
  const [trendData, setTrendData] = useState<TrendPoint[]>([])
  const [trendLabel, setTrendLabel] = useState('')
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')
  const [strengths, setStrengths] = useState('')
  const [improvementAreas, setImprovementAreas] = useState('')
  const [feedback, setFeedback] = useState('')
  const [reviewNote, setReviewNote] = useState('')
  const [status, setStatus] = useState('')

  // Expanded review history & inline retest scheduling per objective
  const [expandedHistoryIds, setExpandedHistoryIds] = useState<Record<string, boolean>>({})
  const [schedulingObjId, setSchedulingObjId] = useState<string | null>(null)
  const [retestDraftDate, setRetestDraftDate] = useState('')

  // New objective modal state
  const [newObjOpen, setNewObjOpen] = useState(false)
  const [objTitle, setObjTitle] = useState('')
  const [objProtocol, setObjProtocol] = useState('20m Linear Sprint')
  const [objMetric, setObjMetric] = useState('20m total time')
  const [objMethod, setObjMethod] = useState<string>('timing_gate')
  const [objPriority, setObjPriority] = useState<'high' | 'medium' | 'low'>('medium')
  const [objBaseline, setObjBaseline] = useState('')
  const [objTarget, setObjTarget] = useState('')
  const [objUnit, setObjUnit] = useState('s')
  const [objReviewPeriod, setObjReviewPeriod] = useState('8 weeks')
  const [objRetestDate, setObjRetestDate] = useState(() => {
    const d = new Date()
    d.setDate(d.getDate() + 56)
    return d.toISOString().slice(0, 10)
  })
  const [modalError, setModalError] = useState('')
  const objectiveDialogRef = useRef<HTMLDialogElement>(null)

  const activePlan = plans.find(p => p.plan_id === selectedPlanId) ?? plans[0] ?? null

  useEffect(() => {
    const el = objectiveDialogRef.current
    if (!el) return
    if (newObjOpen) {
      if (!el.open) el.showModal()
    } else if (el.open) {
      el.close()
    }
  }, [newObjOpen])

  const loadProgressForPlan = useCallback(async (plan: PlanRecord | null) => {
    if (!api || !plan?.enrolment_id) {
      setTrendData([])
      setTrendLabel('')
      return
    }
    const progressRes = await api.rpc('development_plan_command', {
      payload: {
        operation: 'get_athlete_progress',
        organization_id: target.organization_id,
        enrolment_id: plan.enrolment_id,
      }
    })
    if (!progressRes.error && progressRes.data && typeof progressRes.data === 'object') {
      const pd = progressRes.data as Record<string, unknown>
      const pts = normalizeTrends(pd.trends ?? pd.results ?? pd.series)
      setTrendData(pts)
      const rawLabel = asString(pd.protocol_label ?? pd.protocol_name, '')
      setTrendLabel(rawLabel || (pts[0] ? `${displayMethod(pts[0].method, am)}${pts[0].unit ? ` (${pts[0].unit})` : ''}` : ''))
    } else {
      setTrendData([])
      setTrendLabel('')
    }
  }, [api, target.organization_id, am])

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
        setErrorMsg(humanizeError(error, am, t('Unable to load development plans.', 'የእድገት ዕቅዶችን መጫን አልተቻለም።')))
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
        setStrengths(chosen.strengths)
        setImprovementAreas(chosen.improvement_areas)
        setFeedback(chosen.recommendations)
        await loadProgressForPlan(chosen)
      } else {
        setSelectedPlanId('')
        setStrengths('')
        setImprovementAreas('')
        setFeedback('')
        setTrendData([])
        setTrendLabel('')
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('Unable to load development plans.', 'የእድገት ዕቅዶችን መጫን አልተቻለም።'))
    } finally {
      setLoading(false)
    }
  }, [api, target.organization_id, am, loadProgressForPlan])

  useEffect(() => {
    void loadPlansAndProgress()
  }, [loadPlansAndProgress])

  async function handleSelectPlan(planId: string) {
    setSelectedPlanId(planId)
    setStatus('')
    setErrorMsg('')
    setSchedulingObjId(null)
    const chosen = plans.find(p => p.plan_id === planId) ?? null
    if (chosen) {
      setStrengths(chosen.strengths)
      setImprovementAreas(chosen.improvement_areas)
      setFeedback(chosen.recommendations)
      await loadProgressForPlan(chosen)
    }
  }

  const comparableSeries = trendData.filter(p => p.comparable)
  const incompatibleSeries = trendData.filter(p => !p.comparable)

  async function savePlanNotes() {
    if (!api || !activePlan) return
    setSaving(true)
    setErrorMsg('')
    setStatus('')
    try {
      const { error } = await api.rpc('development_plan_command', {
        payload: {
          operation: 'upsert_plan',
          organization_id: target.organization_id,
          enrolment_id: activePlan.enrolment_id,
          strengths: strengths.trim(),
          improvement_areas: improvementAreas.trim(),
          recommendations: feedback.trim(),
        }
      })
      if (error) {
        setErrorMsg(humanizeError(error, am, t('Unable to save plan notes.', 'የዕቅድ ማስታወሻዎችን ማስቀመጥ አልተቻለም።')))
        return
      }
      setPlans(prev => prev.map(p => p.plan_id !== activePlan.plan_id ? p : {
        ...p,
        strengths: strengths.trim(),
        improvement_areas: improvementAreas.trim(),
        recommendations: feedback.trim(),
      }))
      setStatus(t('Development plan notes saved.', 'የእድገት ዕቅድ ማስታወሻዎች ተቀምጠዋል።'))
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('Unable to save plan notes.', 'የዕቅድ ማስታወሻዎችን ማስቀመጥ አልተቻለም።'))
    } finally {
      setSaving(false)
    }
  }

  async function recordOutcome(id: string, outcome: 'achieved' | 'in_progress') {
    if (!api) {
      setErrorMsg(t('Sign in with an active workspace to save objective reviews.', 'የዓላማ ግምገማን ለማስቀመጥ በንቁ የሥራ ቦታ ይግቡ።'))
      return
    }
    const note = reviewNote.trim() || (outcome === 'achieved' ? t('Target met on retest.', 'ግቡ በድጋሚ ሙከራ ተሳክቷል።') : t('Continuing block.', 'የልምምድ ክፍለ ጊዜ ይቀጥላል።'))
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
        setErrorMsg(humanizeError(error, am, t('Unable to save objective review.', 'የዓላማ ግምገማን ማስቀመጥ አልተቻለም።')))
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

  async function saveRetestSchedule(obj: Objective) {
    if (!retestDraftDate.trim()) {
      setErrorMsg(t('Select a valid next retest date.', 'ትክክለኛ የቀጣይ ድጋሚ ሙከራ ቀን ይምረጡ።'))
      return
    }
    if (!activePlan) return
    setSaving(true)
    setErrorMsg('')
    setStatus('')
    try {
      if (api) {
        const { error } = await api.rpc('development_plan_command', {
          payload: {
            operation: 'upsert_plan',
            organization_id: target.organization_id,
            enrolment_id: activePlan.enrolment_id,
            strengths: strengths.trim(),
            improvement_areas: improvementAreas.trim(),
            recommendations: feedback.trim(),
            scheduled_retest_objective_id: obj.id,
            retest_date: retestDraftDate.trim(),
          }
        })
        if (error) {
          setErrorMsg(humanizeError(error, am, t('Unable to update retest schedule.', 'የድጋሚ ሙከራ ቀጠሮን ማዘመን አልተቻለም።')))
          return
        }
      }
      setPlans(prev => prev.map(plan => ({
        ...plan,
        objectives: plan.objectives.map(o => o.id !== obj.id ? o : { ...o, nextRetest: retestDraftDate.trim() }),
      })))
      setSchedulingObjId(null)
      setRetestDraftDate('')
      setStatus(t(`Next retest scheduled for ${retestDraftDate.trim()}.`, `ቀጣዩ የድጋሚ ሙከራ ለ${retestDraftDate.trim()} ተቀጥሯል።`))
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('Unable to update retest schedule.', 'የድጋሚ ሙከራ ቀጠሮን ማዘመን አልተቻለም።'))
    } finally {
      setSaving(false)
    }
  }

  function openNewObjectiveModal() {
    setModalError('')
    setObjTitle('')
    setObjBaseline('')
    setObjTarget('')
    setNewObjOpen(true)
  }

  async function createObjective(e: React.FormEvent) {
    e.preventDefault()
    if (!activePlan) return
    const targetNum = Number(objTarget)
    if (!objTitle.trim() || !objProtocol.trim() || !objUnit.trim() || !objTarget.trim() || !Number.isFinite(targetNum) || !objRetestDate.trim()) {
      setModalError(t('Complete objective title, protocol, numeric target, unit, and retest date.', 'የዓላማ ርዕስ፣ ፕሮቶኮል፣ ቁጥራዊ ግብ፣ አሃድ እና የድጋሚ ሙከራ ቀን ይሙሉ።'))
      return
    }
    const baselineNum = objBaseline.trim() ? Number(objBaseline) : null
    if (objBaseline.trim() && !Number.isFinite(baselineNum)) {
      setModalError(t('Enter a valid numeric baseline value or leave it blank.', 'ትክክለኛ ቁጥራዊ መነሻ እሴት ያስገቡ ወይም ባዶ ይተዉት።'))
      return
    }
    setSaving(true)
    setModalError('')
    setErrorMsg('')
    setStatus('')
    try {
      let newId: string = crypto.randomUUID()
      if (api) {
        const { data, error } = await api.rpc('development_plan_command', {
          payload: {
            operation: 'create_objective',
            organization_id: target.organization_id,
            enrolment_id: activePlan.enrolment_id,
            title: objTitle.trim(),
            priority: objPriority,
            protocol_code: objProtocol.trim(),
            metric_code: objMetric.trim() || 'score',
            method: objMethod,
            baseline_value: baselineNum,
            target_value: targetNum,
            unit: objUnit.trim(),
            review_period: objReviewPeriod.trim() || '8 weeks',
            retest_date: objRetestDate.trim(),
            request_id: crypto.randomUUID(),
          }
        })
        if (error) {
          setModalError(humanizeError(error, am, t('Unable to add development objective.', 'የእድገት ዓላማ መጨመር አልተቻለም።')))
          return
        }
        if (data && typeof data === 'object' && typeof (data as { objective_id?: unknown }).objective_id === 'string') {
          newId = (data as { objective_id: string }).objective_id
        }
      }
      const created: Objective = {
        id: newId,
        title: objTitle.trim(),
        priority: objPriority,
        baseline: baselineNum != null ? `${baselineNum} ${objUnit.trim()}` : '—',
        current: baselineNum != null ? `${baselineNum} ${objUnit.trim()}` : '—',
        target: `${targetNum} ${objUnit.trim()}`,
        coach: t('Assigned coach', 'የተመደበ አሰልጣኝ'),
        reviewPeriod: objReviewPeriod.trim() || '8 weeks',
        nextRetest: objRetestDate.trim(),
        status: 'in_progress',
        reviews: [],
      }
      setPlans(prev => prev.map(p => p.plan_id !== activePlan.plan_id ? p : {
        ...p,
        objectives: [created, ...p.objectives],
      }))
      setNewObjOpen(false)
      setStatus(t('Development objective added to the plan.', 'የእድገት ዓላማ ወደ ዕቅዱ ተጨምሯል።'))
    } catch (err) {
      setModalError(err instanceof Error ? err.message : t('Unable to add development objective.', 'የእድገት ዓላማ መጨመር አልተቻለም።'))
    } finally {
      setSaving(false)
    }
  }

  function priorityLabel(p: 'high' | 'medium' | 'low'): string {
    if (p === 'high') return t('High priority', 'ከፍተኛ ቅድሚያ')
    if (p === 'low') return t('Low priority', 'ዝቅተኛ ቅድሚያ')
    return t('Medium priority', 'መካከለኛ ቅድሚያ')
  }

  return <>
    <div className="segmented" role="group" aria-label={t('Development and recovery sections', 'የእድገት እና የማገገሚያ ክፍሎች')} style={{ marginBottom: '1rem' }}>
      <button type="button" aria-pressed={section === 'idp'} style={{ minHeight: 44 }} onClick={() => setSection('idp')}>
        {section === 'idp' && <motion.span layoutId="dev-tab-thumb" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} className="segmented-thumb" aria-hidden="true" />}
        {t('Development Plans', 'የእድገት ዕቅዶች')}
      </button>
      <button type="button" aria-pressed={section === 'recovery'} style={{ minHeight: 44 }} onClick={() => setSection('recovery')}>
        {section === 'recovery' && <motion.span layoutId="dev-tab-thumb" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} className="segmented-thumb" aria-hidden="true" />}
        {t('Recovery & Availability', 'ማገገሚያ እና ዝግጁነት')}
      </button>
    </div>

    {section === 'recovery' ? (
      <Suspense fallback={<p role="status">{t('Loading recovery availability…', 'የማገገሚያ ዝግጁነት በመጫን ላይ…')}</p>}>
        <RecoveryAvailability api={api} target={target} am={am}/>
      </Suspense>
    ) : (
      <div className="stack-col">
        <section className="panel">
          <div className="row-card-head">
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.625rem', flexWrap: 'wrap' }}>
              <h2>{t('Individual Development Plan', 'የግል የእድገት ዕቅድ')}</h2>
              <span className="pill">{activePlan ? `${activePlan.athlete_name} · ${target.organization_name}` : target.organization_name}</span>
            </div>
            <div className="actions" style={{ marginTop: 0 }}>
              {api && (
                <button type="button" className="secondary" style={{ minHeight: 44 }} onClick={() => void loadPlansAndProgress()}>
                  <RefreshCw aria-hidden="true"/> {t('Refresh', 'አድስ')}
                </button>
              )}
              <button
                type="button"
                className="primary"
                style={{ minHeight: 44 }}
                disabled={!activePlan}
                onClick={openNewObjectiveModal}
              >
                <Plus aria-hidden="true"/> {t('New objective', 'አዲስ ዓላማ')}
              </button>
            </div>
          </div>
          <p>{t('Review each objective independently with baseline, current comparable value, target, assigned coach and next retest date.', 'እያንዳንዱን ዓላማ ከመነሻ፣ ከወቅታዊ ተነጻጻሪ እሴት፣ ከግብ፣ ከተመደበ አሰልጣኝ እና ከቀጣይ የድጋሚ ሙከራ ቀን ጋር በተናጠል ይገምግሙ።')}</p>

          {errorMsg && (
            <div className="callout" role="alert">
              <span>{errorMsg}</span>
              <div className="actions" style={{ marginTop: '0.5rem' }}>
                <button type="button" className="secondary" style={{ minHeight: 44 }} onClick={() => void loadPlansAndProgress()}>
                  <RefreshCw aria-hidden="true"/> {t('Retry', 'እንደገና ሞክር')}
                </button>
              </div>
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
              <div className="setup-step">
                <h3><Target aria-hidden="true"/> {t('Athlete plan & coaching notes', 'የአትሌት ዕቅድ እና የአሰልጣኝ ማስታወሻዎች')}</h3>
                <div className="org-grid">
                  <label>{t('Select athlete plan', 'የአትሌት ዕቅድ ይምረጡ')}
                    <select value={activePlan.plan_id} onChange={e => void handleSelectPlan(e.target.value)}>
                      {plans.map(p => <option key={p.plan_id} value={p.plan_id}>{p.athlete_name}</option>)}
                    </select>
                  </label>
                  <label>{t('Strengths', 'ጥንካሬዎች')}
                    <input
                      value={strengths}
                      onChange={e => setStrengths(e.target.value)}
                      placeholder={t('e.g. Upright sprint posture', 'ለምሳሌ ቀጥ ያለ የሩጫ አቋም')}
                    />
                  </label>
                  <label>{t('Improvement areas', 'የማሻሻያ ዘርፎች')}
                    <input
                      value={improvementAreas}
                      onChange={e => setImprovementAreas(e.target.value)}
                      placeholder={t('e.g. First-step acceleration', 'ለምሳሌ የመጀመሪያ እርምጃ ፍጥነት')}
                    />
                  </label>
                </div>
                <div className="org-grid" style={{ marginTop: '0.75rem' }}>
                  <label>{t('Coaching recommendation', 'የአሰልጣኝ ምክር')}
                    <input value={feedback} onChange={e => setFeedback(e.target.value)}/>
                  </label>
                  <label>{t('Retest review note', 'የድጋሚ ሙከራ ግምገማ ማስታወሻ')}
                    <input
                      value={reviewNote}
                      onChange={e => setReviewNote(e.target.value)}
                      placeholder={t('Enter retest review note', 'የድጋሚ ሙከራ ግምገማ ማስታወሻ ያስገቡ')}
                    />
                  </label>
                </div>
                <div className="actions">
                  <button type="button" className="secondary" disabled={saving} style={{ minHeight: 44 }} onClick={() => void savePlanNotes()}>
                    <Save aria-hidden="true"/> {t('Save plan notes', 'የዕቅድ ማስታወሻዎችን አስቀምጥ')}
                  </button>
                </div>
              </div>

              {status && <p role="status">{status}</p>}

              {activePlan.objectives.length === 0 ? (
                <div className="callout">
                  {t('No objectives added to this plan yet.', 'ለዚህ ዕቅድ እስካሁን ምንም ዓላማ አልተጨመረም።')}
                </div>
              ) : activePlan.objectives.map(obj => {
                const historyOpen = Boolean(expandedHistoryIds[obj.id])
                const isScheduling = schedulingObjId === obj.id
                return (
                  <article className="row-card" key={obj.id}>
                    <div className="row-card-head">
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                        <strong>{displaySlug(obj.title, am)}</strong>
                        {obj.priority && <span className="pill">{priorityLabel(obj.priority)}</span>}
                      </div>
                      <span className={obj.status === 'achieved' ? 'pill pill-accent' : 'pill'}>
                        {obj.status === 'achieved'
                          ? t('Achieved', 'ተሳክቷል')
                          : obj.status === 'overdue'
                            ? t('Overdue', 'ጊዜው አልፏል')
                            : t('In progress', 'በሂደት ላይ')}
                      </span>
                    </div>
                    <p>{t('Baseline', 'መነሻ')}: {obj.baseline} · {t('Current', 'ወቅታዊ')}: <strong>{obj.current}</strong> · {t('Target', 'ግብ')}: <strong>{obj.target}</strong></p>
                    <p>{t('Coach', 'አሰልጣኝ')}: {obj.coach} · {t('Review period', 'የግምገማ ጊዜ')}: {obj.reviewPeriod} · {t('Next retest', 'ቀጣይ ሙከራ')}: <strong>{obj.nextRetest}</strong></p>

                    {obj.reviews.length > 0 && (
                      <div className="callout">
                        {t('Latest review', 'የቅርብ ጊዜ ግምገማ')} ({obj.reviews[0].at}): <strong>{displaySlug(obj.reviews[0].outcome, am)}</strong> — {obj.reviews[0].note}
                      </div>
                    )}

                    {historyOpen && obj.reviews.length > 0 && (
                      <div className="setup-step" style={{ marginTop: '0.5rem' }}>
                        <h3><History aria-hidden="true"/> {t('Review history', 'የግምገማ ታሪክ')} ({obj.reviews.length})</h3>
                        {obj.reviews.map((rev, rIdx) => (
                          <div className="row-card" key={`${obj.id}-rev-${rIdx}`}>
                            <div className="row-card-head">
                              <strong>{rev.at}</strong>
                              <span className="pill">{/^[a-z0-9_]+$/.test(rev.outcome) ? statusLabel(rev.outcome, am) : rev.outcome}</span>
                            </div>
                            {rev.note && <p>{rev.note}</p>}
                          </div>
                        ))}
                      </div>
                    )}

                    {isScheduling && (
                      <div className="setup-step" style={{ marginTop: '0.5rem' }}>
                        <h3><CalendarClock aria-hidden="true"/> {t('Retest scheduling', 'የድጋሚ ሙከራ ቀጠሮ')}</h3>
                        <label>{t('Next retest date', 'የቀጣይ ድጋሚ ሙከራ ቀን')}
                          <input
                            type="date"
                            value={retestDraftDate}
                            onChange={e => setRetestDraftDate(e.target.value)}
                          />
                        </label>
                        <div className="actions">
                          <button type="button" className="primary" disabled={saving} style={{ minHeight: 44 }} onClick={() => void saveRetestSchedule(obj)}>
                            <CalendarClock aria-hidden="true"/> {t('Save retest date', 'የድጋሚ ሙከራ ቀን አስቀምጥ')}
                          </button>
                          <button type="button" className="secondary" style={{ minHeight: 44 }} onClick={() => setSchedulingObjId(null)}>
                            {t('Cancel', 'ሰርዝ')}
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="actions">
                      <button type="button" className="primary" disabled={saving} style={{ minHeight: 44 }} onClick={() => void recordOutcome(obj.id, 'achieved')}>
                        <CheckCircle2 aria-hidden="true"/>{t('Mark objective achieved', 'ዓላማው ተሳክቷል በል')}
                      </button>
                      <button type="button" className="secondary" disabled={saving} style={{ minHeight: 44 }} onClick={() => void recordOutcome(obj.id, 'in_progress')}>
                        {t('Log progress review', 'የሂደት ግምገማ መዝግብ')}
                      </button>
                      <button
                        type="button"
                        className="secondary"
                        aria-expanded={isScheduling}
                        style={{ minHeight: 44 }}
                        onClick={() => {
                          if (isScheduling) {
                            setSchedulingObjId(null)
                          } else {
                            setSchedulingObjId(obj.id)
                            setRetestDraftDate(/^\d{4}-\d{2}-\d{2}$/.test(obj.nextRetest) ? obj.nextRetest : new Date().toISOString().slice(0, 10))
                          }
                        }}
                      >
                        <CalendarClock aria-hidden="true"/> {t('Schedule retest', 'ድጋሚ ሙከራ ቅጠር')}
                      </button>
                      {obj.reviews.length > 0 && (
                        <button
                          type="button"
                          className="secondary"
                          aria-expanded={historyOpen}
                          style={{ minHeight: 44 }}
                          onClick={() => setExpandedHistoryIds(prev => ({ ...prev, [obj.id]: !prev[obj.id] }))}
                        >
                          <History aria-hidden="true"/> {t('Review history', 'የግምገማ ታሪክ')} ({obj.reviews.length})
                          <ChevronDown
                            aria-hidden="true"
                            style={{
                              transition: 'transform 160ms ease',
                              transform: historyOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                            }}
                          />
                        </button>
                      )}
                    </div>
                  </article>
                )
              })}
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
            ) : (
              <>
                <ComparableTrendChart points={comparableSeries} am={am} />
                {comparableSeries.map(pt => (
                  <div className="row-card" key={pt.id}>
                    <div className="row-card-head">
                      <strong>{pt.date} · {pt.value} {pt.unit}</strong>
                      <span className="pill pill-accent">{pt.source}</span>
                    </div>
                    <p>{displayMethod(pt.method, am)}</p>
                  </div>
                ))}
              </>
            )}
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
                <p>{displayMethod(pt.method, am)}</p>
              </div>
            ))}
          </div>
        </section>

        <dialog
          ref={objectiveDialogRef}
          className="modal-dialog"
          aria-labelledby="new-objective-title"
          onCancel={e => { e.preventDefault(); setNewObjOpen(false) }}
          onClick={e => { if (e.target === objectiveDialogRef.current) setNewObjOpen(false) }}
          style={{ maxWidth: 640, width: 'calc(100% - 2rem)', maxHeight: '90dvh', overflowY: 'auto' }}
        >
          <div className="admin-gate-head" style={{ marginBottom: '0.75rem' }}>
            <h2 id="new-objective-title">{t('New development objective', 'አዲስ የእድገት ዓላማ')}</h2>
            <button
              type="button"
              className="admin-gate-close"
              aria-label={t('Close', 'ዝጋ')}
              style={{ minWidth: 44, minHeight: 44 }}
              onClick={() => setNewObjOpen(false)}
            >
              <X aria-hidden="true"/>
            </button>
          </div>
          <p>
            {activePlan
              ? `${activePlan.athlete_name} · ${t('Set a measurable target, compatible measurement method, and scheduled retest date.', 'ሊለካ የሚችል ግብ፣ ተነጻጻሪ የመለኪያ ዘዴ እና የታቀደ የድጋሚ ሙከራ ቀን ያዘጋጁ።')}`
              : t('Set a measurable target, compatible measurement method, and scheduled retest date.', 'ሊለካ የሚችል ግብ፣ ተነጻጻሪ የመለኪያ ዘዴ እና የታቀደ የድጋሚ ሙከራ ቀን ያዘጋጁ።')}
          </p>

          <form onSubmit={e => void createObjective(e)}>
            <fieldset disabled={saving}>
              <div className="org-grid">
                <label>{t('Objective title', 'የዓላማ ርዕስ')}
                  <input
                    required
                    value={objTitle}
                    onChange={e => setObjTitle(e.target.value)}
                    placeholder={t('e.g. Improve 20m linear acceleration', 'ለምሳሌ የ20ሜ ቀጥታ ፍጥነትን ማሻሻል')}
                  />
                </label>
                <label>{t('Priority', 'ቅድሚያ')}
                  <select value={objPriority} onChange={e => setObjPriority(e.target.value as 'high' | 'medium' | 'low')}>
                    <option value="high">{t('High priority', 'ከፍተኛ ቅድሚያ')}</option>
                    <option value="medium">{t('Medium priority', 'መካከለኛ ቅድሚያ')}</option>
                    <option value="low">{t('Low priority', 'ዝቅተኛ ቅድሚያ')}</option>
                  </select>
                </label>
                <label>{t('Protocol', 'ፕሮቶኮል')}
                  <input
                    required
                    value={objProtocol}
                    onChange={e => setObjProtocol(e.target.value)}
                    placeholder="20m Linear Sprint"
                  />
                </label>
                <label>{t('Metric', 'መለኪያ')}
                  <input
                    required
                    value={objMetric}
                    onChange={e => setObjMetric(e.target.value)}
                    placeholder={t('20m total time', 'የ20ሜ አጠቃላይ ጊዜ')}
                  />
                </label>
                <label>{t('Measurement method', 'የመለኪያ ዘዴ')}
                  <select value={objMethod} onChange={e => setObjMethod(e.target.value)}>
                    {OBJECTIVE_METHODS.map(m => (
                      <option key={m} value={m}>{methodLabel(m, am)}</option>
                    ))}
                  </select>
                </label>
                <label>{t('Unit', 'አሃድ')}
                  <input
                    required
                    value={objUnit}
                    onChange={e => setObjUnit(e.target.value)}
                    placeholder="s"
                  />
                </label>
                <label>{t('Baseline value (optional)', 'መነሻ እሴት (አማራጭ)')}
                  <input
                    type="number"
                    step="0.01"
                    value={objBaseline}
                    onChange={e => setObjBaseline(e.target.value)}
                    placeholder="3.50"
                  />
                </label>
                <label>{t('Target value', 'የግብ እሴት')}
                  <input
                    required
                    type="number"
                    step="0.01"
                    value={objTarget}
                    onChange={e => setObjTarget(e.target.value)}
                    placeholder="3.30"
                  />
                </label>
                <label>{t('Review period', 'የግምገማ ጊዜ')}
                  <input
                    required
                    value={objReviewPeriod}
                    onChange={e => setObjReviewPeriod(e.target.value)}
                    placeholder={t('8 weeks', '8 ሳምንታት')}
                  />
                </label>
                <label>{t('Next retest date', 'የቀጣይ ድጋሚ ሙከራ ቀን')}
                  <input
                    required
                    type="date"
                    value={objRetestDate}
                    onChange={e => setObjRetestDate(e.target.value)}
                  />
                </label>
              </div>
              {modalError && <p role="alert" style={{ marginTop: '0.75rem' }}>{modalError}</p>}
              <div className="actions" style={{ justifyContent: 'flex-end', marginTop: '1rem' }}>
                <button type="button" className="secondary" style={{ minHeight: 44 }} onClick={() => setNewObjOpen(false)}>
                  {t('Cancel', 'ሰርዝ')}
                </button>
                <button type="submit" className="primary" style={{ minHeight: 44 }}>
                  <Plus aria-hidden="true"/> {t('Add objective', 'ዓላማ አክል')}
                </button>
              </div>
            </fieldset>
          </form>
        </dialog>
      </div>
    )}
  </>
}
