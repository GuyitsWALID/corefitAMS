import { useState } from 'react'
import { motion } from 'motion/react'
import { Lock } from 'lucide-react'
import { tr } from './i18n'

export interface ActivityPoint {
  month: string
  count?: number
  assessments_count?: number
  unique_athletes_count?: number
}

export interface BenchmarkRow {
  group_id: string
  group_label: string
  group_type?: string
  value: number | null
  delta_vs_benchmark?: number | null
  n_eligible?: number
  n_tested?: number
  n_paired?: number
  suppressed?: boolean
  low_sample?: boolean
}

export interface DumbbellRow {
  group_id: string
  group_label: string
  baseline_median: number | null
  retest_median: number | null
  delta: number | null
  delta_pct?: number | null
  n_paired?: number
  suppressed?: boolean
  low_sample?: boolean
}

export interface FunnelRow {
  group_id: string
  group_label: string
  n_registered: number
  n_baseline: number
  n_retested: number
  baseline_pct: number
  retest_pct: number
  suppressed?: boolean
  low_sample?: boolean
}

export interface QuadrantPoint {
  athlete_id: string
  display_name: string
  organization_name?: string
  branch_name?: string
  district?: string
  age_band?: string
  birth_quarter?: 'Q1' | 'Q2' | 'Q3' | 'Q4' | string
  x_zscore: number
  y_delta: number
  raw_baseline?: number | null
  raw_latest?: number | null
  quadrant?: string
}

export interface ZScoreMetric {
  protocol_id: string
  metric_name: string
  domain?: string
  raw_value: number
  unit: string
  direction: 'lower_better' | 'higher_better' | string
  z_score: number
  percentile?: number | null
  method_label: string
  tested_at?: string
}

const QUARTER_COLORS: Record<string, string> = {
  Q1: '#10b981',
  Q2: '#3b82f6',
  Q3: '#f59e0b',
  Q4: '#a855f7',
}

const DISTRICT_COLORS = ['#10b981', '#3b82f6', '#f59e0b', '#ec4899', '#8b5cf6', '#06b6d4']

export function Sparkline({ values, color = 'var(--tint)', height = 28 }: { values: number[]; color?: string; height?: number }) {
  const clean = values.map(v => Number(v)).filter(v => Number.isFinite(v))
  if (clean.length < 2) return null
  const w = 96
  const h = height
  const min = Math.min(...clean)
  const max = Math.max(...clean)
  const span = max - min || 1
  const pts = clean.map((v, i) => {
    const x = (i / (clean.length - 1)) * (w - 4) + 2
    const y = h - 3 - ((v - min) / span) * (h - 6)
    return `${x.toFixed(1)},${y.toFixed(1)}`
  }).join(' ')

  return (
    <svg className="sparkline-svg" viewBox={`0 0 ${w} ${h}`} width={w} height={h} aria-hidden="true">
      <polyline fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" points={pts} />
    </svg>
  )
}

export function ActivityAreaChart({ data, am }: { data: ActivityPoint[]; am: boolean }) {
  const t = tr(am)
  const [hovered, setHovered] = useState<number | null>(null)

  const normalized = data.map((d, idx) => {
    const raw = d.assessments_count ?? d.count ?? 0
    const count = Number.isFinite(Number(raw)) ? Number(raw) : 0
    return {
      month: d.month || `M${idx + 1}`,
      count,
      athletes: Number.isFinite(Number(d.unique_athletes_count)) ? Number(d.unique_athletes_count) : undefined,
    }
  })

  if (!normalized.length) {
    return <p className="chart-empty">{t('No monthly activity recorded yet.', 'ወርሃዊ እንቅስቃሴ ገና አልተመዘገበም።')}</p>
  }

  const formatMonthLabel = (raw: string) => {
    const match = /^(\d{4})-(\d{2})$/.exec(raw.trim())
    if (!match) return raw
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
    const mIdx = Number(match[2]) - 1
    if (mIdx < 0 || mIdx > 11) return raw
    return `${monthNames[mIdx]} ${match[1]}`
  }

  const w = Math.max(960, normalized.length * 140)
  const h = 216
  const padL = 44
  const padR = 44
  const padT = 18
  const padB = 32
  const innerW = w - padL - padR
  const innerH = h - padT - padB
  const maxVal = Math.max(...normalized.map(d => d.count), 1)
  const yTicks = maxVal <= 1 ? [0, 1] : [0, Math.round(maxVal / 2), maxVal]

  const coords = normalized.map((d, i) => {
    const x = normalized.length === 1 ? padL + innerW / 2 : padL + (i / (normalized.length - 1)) * innerW
    const y = padT + innerH - (d.count / maxVal) * innerH
    return { ...d, label: formatMonthLabel(d.month), x, y }
  })

  const linePath = coords.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ')
  const areaPath = `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(padT + innerH).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(padT + innerH).toFixed(1)} Z`

  return (
    <div className="chart-shell">
      <div className="chart-scroll-x" role="region" aria-label={t('Scrollable monthly activity chart', 'ወደ ጎን የሚንቀሳቀስ ወርሃዊ የእንቅስቃሴ ገበታ')}>
        <svg
          width={w}
          height={h}
          viewBox={`0 0 ${w} ${h}`}
          className="chart-svg-fixed"
          role="img"
          aria-label={t('Monthly activity trend', 'ወርሃዊ የእንቅስቃሴ አዝማሚያ')}
        >
          <defs>
            <linearGradient id="ams-area-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--tint)" stopOpacity="0.22" />
              <stop offset="100%" stopColor="var(--tint)" stopOpacity="0.01" />
            </linearGradient>
          </defs>
          {yTicks.map(tickVal => {
            const ratio = maxVal > 0 ? tickVal / maxVal : 0
            const y = padT + innerH * (1 - ratio)
            return (
              <g key={tickVal}>
                <line x1={padL} x2={w - padR} y1={y} y2={y} stroke="var(--line)" strokeWidth="1" strokeDasharray="3 3" />
                <text x={padL - 10} y={y + 3.5} textAnchor="end" fontSize="11" fontWeight="400" fill="var(--ink-subtle)">
                  {String(tickVal)}
                </text>
              </g>
            )
          })}
          <motion.path d={areaPath} fill="url(#ams-area-fill)" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.35 }} />
          <motion.path d={linePath} fill="none" stroke="var(--tint)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
            initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ type: 'spring', bounce: 0, duration: 0.55 }} />
          {coords.map((p, i) => (
            <g
              key={`${p.month}-${i}`}
              onMouseEnter={() => setHovered(i)}
              onMouseLeave={() => setHovered(null)}
              onClick={() => setHovered(curr => curr === i ? null : i)}
              style={{ cursor: 'pointer' }}
            >
              <circle cx={p.x} cy={p.y} r={16} fill="transparent" />
              <circle cx={p.x} cy={p.y} r={hovered === i ? 5 : 3.5} fill="var(--surface)" stroke="var(--tint)" strokeWidth="2" />
              <text x={p.x} y={h - 10} textAnchor="middle" fontSize="11" fontWeight="400" fill="var(--ink-subtle)">
                {p.label}
              </text>
            </g>
          ))}
        </svg>
      </div>
      {hovered !== null && coords[hovered] && (
        <div className="chart-tooltip">
          <strong>{coords[hovered].label}</strong> · {coords[hovered].count} {t('assessments', 'ምዘናዎች')}
          {coords[hovered].athletes != null ? ` · ${coords[hovered].athletes} ${t('athletes', 'አትሌቶች')}` : ''}
        </div>
      )}
    </div>
  )
}

export function BenchmarkBarChart({
  rows,
  benchmarkMedian,
  unit,
  direction,
  am,
}: {
  rows: BenchmarkRow[]
  benchmarkMedian: number | null
  unit: string
  direction: string
  am: boolean
}) {
  const t = tr(am)
  if (!rows.length) {
    return <p className="chart-empty">{t('No comparable benchmark groups for the selected filters yet.', 'ለተመረጡት ማጣሪያዎች ተነጻጻሪ የንጽጽር ቡድኖች ገና የሉም።')}</p>
  }

  const validVals = rows.filter(r => !r.suppressed && r.value != null).map(r => r.value as number)
  const allVals = benchmarkMedian != null ? [...validVals, benchmarkMedian] : validVals
  const minVal = allVals.length ? Math.min(...allVals) * 0.9 : 0
  const maxVal = allVals.length ? Math.max(...allVals) * 1.08 : 1
  const span = maxVal - minVal || 1
  const pct = (v: number) => Math.max(4, Math.min(100, ((v - minVal) / span) * 100))
  const medianPct = benchmarkMedian != null ? pct(benchmarkMedian) : null

  return (
    <div className="chart-list">
      {benchmarkMedian != null && (
        <div className="chart-legend-row">
          <span className="pill pill-accent">
            {t('Benchmark median', 'የንጽጽር መካከለኛ')}: {benchmarkMedian.toFixed(2)} {unit}
          </span>
          <span className="pill">
            {direction === 'lower_better' ? t('Lower is faster', 'ዝቅተኛ ፈጣን ነው') : t('Higher is better', 'ከፍተኛ የተሻለ ነው')}
          </span>
        </div>
      )}
      {rows.map(row => (
        <div className="benchmark-row" key={row.group_id}>
          <div className="benchmark-row-head">
            <strong>{row.group_label}</strong>
            <div className="benchmark-row-meta">
              {row.suppressed ? (
                <span className="pill"><Lock aria-hidden="true" /> {t('Insufficient sample', 'በቂ ናሙና የለም')}</span>
              ) : (
                <>
                  {row.low_sample && <span className="pill">{t('Low sample (n < 10)', 'ዝቅተኛ ናሙና (n < 10)')}</span>}
                  <span className="pill pill-accent">
                    {row.value != null ? `${row.value.toFixed(2)} ${unit}` : '—'}
                  </span>
                  {row.n_tested != null && <span className="pill">n = {row.n_tested}</span>}
                </>
              )}
            </div>
          </div>
          {!row.suppressed && row.value != null && (
            <div className="bullet-track">
              <motion.div
                className="bullet-bar"
                initial={{ width: 0 }}
                animate={{ width: `${pct(row.value)}%` }}
                transition={{ type: 'spring', bounce: 0, duration: 0.45 }}
              />
              {medianPct != null && (
                <span
                  className="bullet-median"
                  style={{ left: `${medianPct}%` }}
                  title={`${t('Median', 'መካከለኛ')}: ${benchmarkMedian?.toFixed(2)} ${unit}`}
                />
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  )
}

export function PairedDumbbellChart({
  rows,
  unit,
  direction,
  am,
}: {
  rows: DumbbellRow[]
  unit: string
  direction: string
  am: boolean
}) {
  const t = tr(am)
  if (!rows.length) {
    return <p className="chart-empty">{t('No paired baseline-to-retest cohorts available yet.', 'የተጣመሩ የመነሻ-ወደ-ድጋሚ ሙከራ ቡድኖች ገና የሉም።')}</p>
  }

  const nums = rows.flatMap(r => r.suppressed ? [] : [r.baseline_median, r.retest_median].filter((v): v is number => v != null))
  const minVal = nums.length ? Math.min(...nums) * 0.96 : 0
  const maxVal = nums.length ? Math.max(...nums) * 1.04 : 1
  const span = maxVal - minVal || 1
  const pos = (v: number) => Math.max(4, Math.min(96, ((v - minVal) / span) * 100))

  return (
    <div className="chart-list">
      <div className="chart-legend-row">
        <span className="legend-item"><span className="dot dot-muted" /> {t('Baseline', 'መነሻ')}</span>
        <span className="legend-item"><span className="dot dot-accent" /> {t('Latest retest', 'የቅርብ ጊዜ ድጋሚ ሙከራ')}</span>
      </div>
      {rows.map(row => {
        const improved = row.delta != null && (direction === 'lower_better' ? row.delta < 0 : row.delta > 0)
        return (
          <div className="benchmark-row" key={row.group_id}>
            <div className="benchmark-row-head">
              <strong>{row.group_label}</strong>
              <div className="benchmark-row-meta">
                {row.suppressed ? (
                  <span className="pill"><Lock aria-hidden="true" /> {t('Insufficient sample', 'በቂ ናሙና የለም')}</span>
                ) : (
                  <>
                    {row.low_sample && <span className="pill">{t('Low sample (n < 10)', 'ዝቅተኛ ናሙና (n < 10)')}</span>}
                    <span className={improved ? 'pill pill-accent' : 'pill'}>
                      {row.delta != null ? `${row.delta > 0 ? '+' : ''}${row.delta.toFixed(2)} ${unit}` : '—'}
                    </span>
                    {row.n_paired != null && <span className="pill">{row.n_paired} {t('pairs', 'ጥንዶች')}</span>}
                  </>
                )}
              </div>
            </div>
            {!row.suppressed && row.baseline_median != null && row.retest_median != null && (
              <div className="dumbbell-track">
                {(() => {
                  const p1 = pos(row.baseline_median)
                  const p2 = pos(row.retest_median)
                  const left = Math.min(p1, p2)
                  const width = Math.max(1.5, Math.abs(p2 - p1))
                  return (
                    <>
                      <div className={improved ? 'dumbbell-link improved' : 'dumbbell-link'} style={{ left: `${left}%`, width: `${width}%` }} />
                      <span className="dumbbell-dot baseline" style={{ left: `${p1}%` }} title={`${t('Baseline', 'መነሻ')}: ${row.baseline_median.toFixed(2)} ${unit}`} />
                      <span className="dumbbell-dot retest" style={{ left: `${p2}%` }} title={`${t('Retest', 'ድጋሚ ሙከራ')}: ${row.retest_median.toFixed(2)} ${unit}`} />
                    </>
                  )
                })()}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

export function CoverageFunnelChart({ rows, am }: { rows: FunnelRow[]; am: boolean }) {
  const t = tr(am)
  if (!rows.length) {
    return <p className="chart-empty">{t('No coverage funnel data recorded yet.', 'የሽፋን መረጃ ገና አልተመዘገበም።')}</p>
  }

  return (
    <div className="chart-list">
      {rows.map(row => (
        <div className="benchmark-row" key={row.group_id}>
          <div className="benchmark-row-head">
            <strong>{row.group_label}</strong>
            <div className="benchmark-row-meta">
              {row.suppressed ? (
                <span className="pill"><Lock aria-hidden="true" /> {t('Insufficient sample', 'በቂ ናሙና የለም')}</span>
              ) : (
                <>
                  {row.low_sample && <span className="pill">{t('Low sample (n < 10)', 'ዝቅተኛ ናሙና (n < 10)')}</span>}
                  <span className="pill">{t('Reg', 'ምዝገባ')}: {row.n_registered}</span>
                  <span className="pill">{t('Base', 'መነሻ')}: {row.baseline_pct}%</span>
                  <span className="pill pill-accent">{t('Retest', 'ድጋሚ')}: {row.retest_pct}%</span>
                </>
              )}
            </div>
          </div>
          {!row.suppressed && (
            <div className="funnel-track" aria-label={`${row.group_label} ${row.baseline_pct}% / ${row.retest_pct}%`}>
              <div className="funnel-bar base" style={{ width: `${Math.min(100, row.baseline_pct)}%` }} />
              <div className="funnel-bar retest" style={{ width: `${Math.min(100, row.retest_pct)}%` }} />
            </div>
          )}
        </div>
      ))}
    </div>
  )
}

export function TalentQuadrantPlot({
  points,
  medianX,
  medianY,
  colorBy,
  selectedId,
  onSelect,
  am,
}: {
  points: QuadrantPoint[]
  medianX: number
  medianY: number
  colorBy: 'birth_quarter' | 'district'
  selectedId: string | null
  onSelect: (pt: QuadrantPoint) => void
  am: boolean
}) {
  const t = tr(am)
  const [hovered, setHovered] = useState<QuadrantPoint | null>(null)

  if (!points.length) {
    return <p className="chart-empty">{t('No eligible athletes with longitudinal paired scores for this filter yet.', 'ለዚህ ማጣሪያ የተጣመረ ውጤት ያላቸው ብቁ አትሌቶች ገና የሉም።')}</p>
  }

  const w = 620
  const h = 320
  const pad = 42
  const xs = points.map(p => p.x_zscore)
  const ys = points.map(p => p.y_delta)
  const minX = Math.min(-2, ...xs, medianX - 0.5)
  const maxX = Math.max(2, ...xs, medianX + 0.5)
  const minY = Math.min(-0.5, ...ys, medianY - 0.2)
  const maxY = Math.max(0.5, ...ys, medianY + 0.2)
  const sx = (v: number) => pad + ((v - minX) / (maxX - minX || 1)) * (w - pad * 2)
  const sy = (v: number) => h - pad - ((v - minY) / (maxY - minY || 1)) * (h - pad * 2)

  const districts = [...new Set(points.map(p => p.district || p.branch_name || 'Other'))]
  const colorFor = (p: QuadrantPoint) => {
    if (colorBy === 'birth_quarter') return QUARTER_COLORS[p.birth_quarter ?? 'Q1'] ?? '#10b981'
    const idx = districts.indexOf(p.district || p.branch_name || 'Other')
    return DISTRICT_COLORS[Math.max(0, idx) % DISTRICT_COLORS.length]
  }

  const mx = sx(medianX)
  const my = sy(medianY)

  return (
    <div className="chart-shell">
      <svg viewBox={`0 0 ${w} ${h}`} className="chart-svg quadrant-svg" role="img" aria-label={t('Talent identification quadrant scatter plot', 'የተሰጥኦ መለያ ኳድራንት ገበታ')}>
        <rect x={pad} y={pad} width={w - pad * 2} height={h - pad * 2} rx="10" fill="var(--surface-elevated)" stroke="var(--line)" />
        <line x1={mx} x2={mx} y1={pad} y2={h - pad} stroke="var(--line-strong)" strokeDasharray="4 4" />
        <line x1={pad} x2={w - pad} y1={my} y2={my} stroke="var(--line-strong)" strokeDasharray="4 4" />

        <text x={w - pad - 8} y={pad + 17} textAnchor="end" fontSize="11" fontWeight="600" fill="var(--tint)">{t('High-Level Improvers', 'ከፍተኛ ደረጃ ተሻሻዮች')}</text>
        <text x={pad + 8} y={pad + 17} textAnchor="start" fontSize="11" fontWeight="600" fill="var(--ink-muted)">{t('Emerging Risers', 'በፍጥነት የሚያድጉ')}</text>
        <text x={w - pad - 8} y={h - pad - 8} textAnchor="end" fontSize="11" fontWeight="600" fill="var(--ink-muted)">{t('Consistent Performers', 'ቋሚ አፈጻጸም ያላቸው')}</text>
        <text x={pad + 8} y={h - pad - 8} textAnchor="start" fontSize="11" fontWeight="600" fill="var(--ink-subtle)">{t('Needs Support', 'ድጋፍ የሚያስፈልጋቸው')}</text>

        <text x={w / 2} y={h - 10} textAnchor="middle" fontSize="11" fill="var(--ink-subtle)">{t('Current Age-Matched Z-Score (Right = Better)', 'የወቅቱ የዕድሜ Z-Score (ቀኝ = የተሻለ)')}</text>
        <text x={14} y={h / 2} textAnchor="middle" fontSize="11" fill="var(--ink-subtle)" transform={`rotate(-90 14 ${h / 2})`}>{t('Longitudinal Delta', 'የእድገት ለውጥ')}</text>

        {points.map(pt => {
          const cx = sx(pt.x_zscore)
          const cy = sy(pt.y_delta)
          const active = selectedId === pt.athlete_id
          return (
            <g
              key={pt.athlete_id}
              style={{ cursor: 'pointer' }}
              onMouseEnter={() => setHovered(pt)}
              onMouseLeave={() => setHovered(null)}
              onClick={() => { setHovered(pt); onSelect(pt) }}
            >
              <circle cx={cx} cy={cy} r={16} fill="transparent" />
              <circle
                cx={cx}
                cy={cy}
                r={active ? 8 : hovered?.athlete_id === pt.athlete_id ? 7 : 5.5}
                fill={colorFor(pt)}
                stroke={active ? 'var(--ink)' : 'var(--surface)'}
                strokeWidth={active ? 2.5 : 1.5}
              />
            </g>
          )
        })}
      </svg>
      {hovered && (
        <div className="chart-tooltip">
          <strong>{hovered.display_name}</strong> · Z: {hovered.x_zscore.toFixed(2)} · Δ: {hovered.y_delta > 0 ? '+' : ''}{hovered.y_delta.toFixed(2)}
          {hovered.birth_quarter ? ` · ${hovered.birth_quarter}` : ''}
        </div>
      )}
    </div>
  )
}

export function ZScoreDivergingChart({ metrics, am }: { metrics: ZScoreMetric[]; am: boolean }) {
  const t = tr(am)
  if (!metrics.length) {
    return <p className="chart-empty">{t('No compatible protocol metrics available for this athlete.', 'ለዚህ አትሌት ተነጻጻሪ መለኪያዎች የሉም።')}</p>
  }

  return (
    <div className="chart-list">
      <div className="zscore-axis">
        <span>-2 SD</span>
        <span>0</span>
        <span>+2 SD</span>
      </div>
      {metrics.map(m => {
        const clamped = Math.max(-2.5, Math.min(2.5, m.z_score))
        const pctWidth = (Math.abs(clamped) / 2.5) * 50
        const positive = clamped >= 0
        return (
          <div className="benchmark-row" key={m.protocol_id}>
            <div className="benchmark-row-head">
              <strong>{m.metric_name}</strong>
              <div className="benchmark-row-meta">
                <span className={positive ? 'pill pill-accent' : 'pill'}>
                  {m.z_score > 0 ? '+' : ''}{m.z_score.toFixed(2)} SD
                </span>
                <span className="pill">{m.raw_value} {m.unit}</span>
                <span className="pill">{m.method_label}</span>
              </div>
            </div>
            <div className="zscore-track">
              <span className="zscore-zero" />
              <motion.div
                className={positive ? 'zscore-bar positive' : 'zscore-bar negative'}
                style={positive ? { left: '50%' } : { right: '50%' }}
                initial={{ width: 0 }}
                animate={{ width: `${pctWidth}%` }}
                transition={{ type: 'spring', bounce: 0, duration: 0.4 }}
              />
            </div>
          </div>
        )
      })}
    </div>
  )
}
