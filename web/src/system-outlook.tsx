import { ReadProblem, readProblem, type Problem } from './programme-records'
import { useEffect, useMemo, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { motion } from 'motion/react'
import { ArrowRight, BarChart3, Eye, EyeOff, Lock, RefreshCw, ShieldCheck, SlidersHorizontal, Sparkles, X } from 'lucide-react'
import {
  BenchmarkBarChart,
  CoverageFunnelChart,
  PairedDumbbellChart,
  TalentQuadrantPlot,
  ZScoreDivergingChart,
  type BenchmarkRow,
  type DumbbellRow,
  type FunnelRow,
  type QuadrantPoint,
  type ZScoreMetric,
} from './analytics-charts'
import { tr } from './i18n'

interface ShortlistRow {
  athlete_id: string
  display_name: string
  organization_name?: string
  branch_name?: string
  district?: string
  age_band?: string
  birth_quarter?: string
  raw_value: number
  unit: string
  z_score: number
  delta: number
  method_label: string
}

interface ProtocolOption {
  code: string
  label: string
  method?: string
}

export function formatMethodLabel(raw: string | null | undefined, am = false): string {
  if (!raw || !raw.trim()) return am ? 'የተረጋገጠ ዘዴ' : 'Standard method'
  const key = raw.trim().toLowerCase().replace(/\s+/g, '_')
  const mapEn: Record<string, string> = {
    timing_gate: 'Electronic timing gate',
    electronic_gate: 'Electronic timing gate',
    electronic: 'Electronic timing gate',
    manual_stopwatch: 'Handheld stopwatch',
    handheld_stopwatch: 'Handheld stopwatch',
    stopwatch: 'Handheld stopwatch',
    jump_mat: 'Jump mat',
    tape_measure: 'Tape measure',
  }
  const mapAm: Record<string, string> = {
    timing_gate: 'የኤሌክትሮኒክ የጊዜ በር',
    electronic_gate: 'የኤሌክትሮኒክ የጊዜ በር',
    electronic: 'የኤሌክትሮኒክ የጊዜ በር',
    manual_stopwatch: 'የእጅ ሰዓት',
    handheld_stopwatch: 'የእጅ ሰዓት',
    stopwatch: 'የእጅ ሰዓት',
    jump_mat: 'የዝላይ ምንጣፍ',
    tape_measure: 'መለኪያ ቴፕ',
  }
  if (am && mapAm[key]) return mapAm[key]
  if (!am && mapEn[key]) return mapEn[key]
  const cleaned = raw.trim().replace(/_/g, ' ')
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1)
}

export default function SystemOutlook({
  api,
  organizationId,
  organizationName,
  branchId,
  branchName,
  teamId,
  squadMode = false,
  programmeId,
  programmeMode = false,
  onNavigate,
  am,
}: {
  api?: SupabaseClient
  organizationId?: string
  organizationName?: string
  branchId?: string | null
  branchName?: string
  teamId?: string | null
  squadMode?: boolean
  programmeId?: string | null
  programmeMode?: boolean
  onNavigate?: (view: string) => void
  am: boolean
}) {
  const t = tr(am)
  const isSquad = Boolean(squadMode)
  const isBranch = Boolean(branchId) || isSquad
  const isOrg = Boolean(organizationId)
  const [tab, setTab] = useState<'benchmark' | 'talent'>('benchmark')
  const [groupType, setGroupType] = useState<string | null>(isBranch ? 'cohort' : null)
  const [refreshTick, setRefreshTick] = useState(0)

  // Dynamic protocol & method options populated from live published protocols / server data
  const [protocolOptions, setProtocolOptions] = useState<ProtocolOption[]>([])
  const [methodOptions, setMethodOptions] = useState<string[]>([])
  const [protocol, setProtocol] = useState('')
  const [method, setMethod] = useState('')
  const [ageBand, setAgeBand] = useState('all')
  const [sex, setSex] = useState('all')

  // Benchmark data
  const [problem, setProblem] = useState<Problem | null>(null)
  const [loading, setLoading] = useState(true)
  const [benchMedian, setBenchMedian] = useState<number | null>(null)
  const [unit, setUnit] = useState('s')
  const [direction, setDirection] = useState('lower_better')
  const [methodLabel, setMethodLabel] = useState('')
  const [benchRows, setBenchRows] = useState<BenchmarkRow[]>([])
  const [dumbbellRows, setDumbbellRows] = useState<DumbbellRow[]>([])
  const [funnelRows, setFunnelRows] = useState<FunnelRow[]>([])

  // Talent ID data
  const [revealNames, setRevealNames] = useState(false)
  const [colorBy, setColorBy] = useState<'birth_quarter' | 'district'>('birth_quarter')
  const [medianX, setMedianX] = useState(0)
  const [medianY, setMedianY] = useState(0)
  const [points, setPoints] = useState<QuadrantPoint[]>([])
  const [shortlist, setShortlist] = useState<ShortlistRow[]>([])
  const [sortBy, setSortBy] = useState<'z_score' | 'raw_value' | 'delta'>('z_score')

  // Z-score inspector
  const [selectedAthlete, setSelectedAthlete] = useState<QuadrantPoint | null>(null)
  const [zMetrics, setZMetrics] = useState<ZScoreMetric[]>([])
  const [loadingProfile, setLoadingProfile] = useState(false)

  // Load live published protocols so we never fabricate fake protocol options
  useEffect(() => {
    if (!api) return
    let active = true
    const payload: Record<string, unknown> = { operation: 'list_catalogue' }
    if (organizationId) payload.organization_id = organizationId
    void api.rpc('protocol_library_command', { payload }).then(res => {
      if (!active || res.error || !res.data || typeof res.data !== 'object') return
      const versions = (res.data as { versions?: unknown[] }).versions
      if (!Array.isArray(versions)) return
      const opts: ProtocolOption[] = []
      const seenCodes = new Set<string>()
      const methods = new Set<string>()
      for (const raw of versions) {
        if (!raw || typeof raw !== 'object') continue
        const v = raw as {
          status?: string
          protocol_code?: string
          protocol_id?: string
          name_en?: string
          name_am?: string
          measurement_method?: string
          definition?: { name_en?: string; name_am?: string; measurement_method?: string }
        }
        if (v.status !== 'published') continue
        const nameEn = v.name_en ?? v.definition?.name_en ?? ''
        const nameAm = v.name_am ?? v.definition?.name_am ?? ''
        const code = v.protocol_code ?? (nameEn ? nameEn.toLowerCase().replace(/[^a-z0-9]+/g, '_') : v.protocol_id ?? '')
        if (!code || seenCodes.has(code)) continue
        seenCodes.add(code)
        const m = v.measurement_method ?? v.definition?.measurement_method ?? ''
        if (m) methods.add(m)
        opts.push({ code, label: (am && nameAm) ? nameAm : (nameEn || code), method: m || undefined })
      }
      setProtocolOptions(opts)
      const methodList = [...methods]
      setMethodOptions(methodList)
      if (opts.length > 0) {
        setProtocol(prev => (prev && opts.some(o => o.code === prev)) ? prev : opts[0].code)
      }
      if (methodList.length > 0) {
        setMethod(prev => (prev && methodList.includes(prev)) ? prev : methodList[0])
      }
    })
    return () => { active = false }
  }, [api, organizationId, am])

  const basePayload = useMemo(() => ({
    ...(organizationId ? { organization_id: organizationId } : {}),
    ...(branchId ? { branch_id: branchId } : {}),
    ...(teamId ? { team_id: teamId } : {}),
    ...(programmeId ? { programme_id: programmeId } : {}),
    ...(protocol ? { protocol_code: protocol, protocol_key: protocol } : {}),
    ...(method ? { method } : {}),
    age_band: ageBand === 'all' ? null : ageBand,
    sex: sex === 'all' ? null : sex,
  }), [organizationId, branchId, teamId, programmeId, protocol, method, ageBand, sex])

  useEffect(() => {
    if (!api) return
    let active = true
    setProblem(null)
    setLoading(true)

    if (programmeMode || tab === 'benchmark') {
      void Promise.all([
        api.rpc('system_outlook_command', { p_action: 'benchmark_ranking', p_payload: basePayload }),
        api.rpc('system_outlook_command', { p_action: 'paired_dumbbell', p_payload: basePayload }),
        api.rpc('system_outlook_command', { p_action: 'coverage_funnel', p_payload: basePayload }),
      ]).then(([bRes, dRes, fRes]) => {
        if (!active) return
        setLoading(false)
        for (const response of [bRes, dRes, fRes]) {
          const issue = readProblem(response)
          if (issue) {
            if (!programmeMode && issue === 'selection' && (!protocol || protocolOptions.length === 0)) {
              setBenchRows([])
              setDumbbellRows([])
              setFunnelRows([])
              setProblem(null)
              return
            }
            return setProblem(issue)
          }
          if (!Array.isArray(response.data.rows)) return setProblem('failed')
        }
        if (!bRes.error && bRes.data && typeof bRes.data === 'object') {
          const b = bRes.data as { benchmark_median?: number | null; unit?: string; direction?: string; method_label?: string; group_type?: string; rows?: BenchmarkRow[] }
          setBenchMedian(b.benchmark_median ?? null)
          if (b.unit) setUnit(b.unit)
          if (b.direction) setDirection(b.direction)
          if (b.method_label) setMethodLabel(b.method_label)
          if (b.group_type) setGroupType(b.group_type)
          setBenchRows(Array.isArray(b.rows) ? b.rows : [])
        }
        if (!dRes.error && dRes.data && typeof dRes.data === 'object') {
          const d = dRes.data as { rows?: DumbbellRow[] }
          setDumbbellRows(Array.isArray(d.rows) ? d.rows : [])
        }
        if (!fRes.error && fRes.data && typeof fRes.data === 'object') {
          const f = fRes.data as { rows?: FunnelRow[] }
          setFunnelRows(Array.isArray(f.rows) ? f.rows : [])
        }
      })
    } else {
      const talentPayload = { ...basePayload, include_identities: revealNames, reveal_names: revealNames }
      void Promise.all([
        api.rpc('system_outlook_command', { p_action: 'talent_quadrant', p_payload: talentPayload }),
        api.rpc('system_outlook_command', { p_action: 'talent_shortlist', p_payload: talentPayload }),
      ]).then(([qRes, sRes]) => {
        if (!active) return
        setLoading(false)
        if (!qRes.error && qRes.data && typeof qRes.data === 'object') {
          const q = qRes.data as { unit?: string; direction?: string; method_label?: string; median_x_zscore?: number; median_y_delta?: number; points?: QuadrantPoint[] }
          if (q.unit) setUnit(q.unit)
          if (q.direction) setDirection(q.direction)
          if (q.method_label) setMethodLabel(q.method_label)
          setMedianX(typeof q.median_x_zscore === 'number' ? q.median_x_zscore : 0)
          setMedianY(typeof q.median_y_delta === 'number' ? q.median_y_delta : 0)
          setPoints(Array.isArray(q.points) ? q.points : [])
        }
        if (!sRes.error && sRes.data && typeof sRes.data === 'object') {
          const s = sRes.data as { rows?: ShortlistRow[] }
          setShortlist(Array.isArray(s.rows) ? s.rows : [])
        }
      })
    }

    return () => { active = false }
  }, [api, tab, basePayload, revealNames, programmeMode, refreshTick])

  function inspectAthlete(pt: QuadrantPoint) {
    if (programmeMode) return
    setSelectedAthlete(pt)
    if (!api) return
    setLoadingProfile(true)
    void api.rpc('system_outlook_command', {
      p_action: 'athlete_zscore_profile',
      p_payload: {
        ...(organizationId ? { organization_id: organizationId } : {}),
        ...(branchId ? { branch_id: branchId } : {}),
        ...(teamId ? { team_id: teamId } : {}),
        ...(programmeId ? { programme_id: programmeId } : {}),
        athlete_id: pt.athlete_id,
        include_identities: revealNames,
        reveal_names: revealNames,
      },
    }).then(res => {
      setLoadingProfile(false)
      if (!res.error && res.data && typeof res.data === 'object') {
        const d = res.data as { metrics?: ZScoreMetric[] }
        setZMetrics(Array.isArray(d.metrics) ? d.metrics : [])
      } else {
        setZMetrics([])
      }
    })
  }

  const sortedShortlist = useMemo(() => {
    const copy = [...shortlist]
    copy.sort((a, b) => {
      if (sortBy === 'z_score') return b.z_score - a.z_score
      if (sortBy === 'delta') return direction === 'lower_better' ? a.delta - b.delta : b.delta - a.delta
      return direction === 'lower_better' ? a.raw_value - b.raw_value : b.raw_value - a.raw_value
    })
    return copy
  }, [shortlist, sortBy, direction])

  const displayMethod = formatMethodLabel(methodLabel || method || 'timing_gate', am)
  const isBenchmarkEmpty = !loading && !problem && benchRows.length === 0 && dumbbellRows.length === 0 && funnelRows.length === 0
  const isTalentEmpty = !loading && !problem && points.length === 0 && shortlist.length === 0
  const showFilters = !loading && !problem && !(programmeMode || tab === 'benchmark' ? isBenchmarkEmpty : isTalentEmpty)

  const emptyCtaLabel = programmeMode
    ? t('Go to Assessment Cycles', 'ወደ የምዘና ዙሮች ይሂዱ')
    : (isOrg || isBranch || isSquad)
      ? t('Go to Events & Capture', 'ወደ ክስተቶች እና ምዝገባ ይሂዱ')
      : t('Refresh', 'አድስ')

  function handleEmptyCta() {
    if (programmeMode && onNavigate) return onNavigate('cycles')
    if ((isOrg || isBranch || isSquad) && onNavigate) return onNavigate('events')
    setRefreshTick(n => n + 1)
  }

  return (
    <div className="stack-col">
      {!programmeMode && <div className="segmented" role="group" aria-label={t('Outlook and talent views', 'የአፈጻጸም እና ተሰጥኦ ክፍሎች')}>
        <button type="button" aria-pressed={tab === 'benchmark'} onClick={() => setTab('benchmark')}>
          {tab === 'benchmark' && <motion.span layoutId="outlook-tab-thumb" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} className="segmented-thumb" aria-hidden="true" />}
          {isBranch || groupType === 'cohort'
            ? t('Cohort / Age Band Benchmark', 'የዕድሜ ቡድን ንጽጽር')
            : isOrg
              ? t('Branch & Cohort Benchmark', 'የቅርንጫፍ እና ቡድን ንጽጽር')
              : t('District & Org Benchmark', 'የክፍለ ከተማ እና ድርጅት ንጽጽር')}
        </button>
        <button type="button" aria-pressed={tab === 'talent'} onClick={() => setTab('talent')}>
          {tab === 'talent' && <motion.span layoutId="outlook-tab-thumb" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} className="segmented-thumb" aria-hidden="true" />}
          {isSquad
            ? t('Squad Talent & Z-Scores', 'የቡድን ተሰጥኦ እና Z-Scores')
            : isBranch
              ? t('Branch Talent Identification', 'የቅርንጫፍ ተሰጥኦ መለያ')
              : isOrg
                ? t('Org Talent Identification', 'የድርጅት ተሰጥኦ መለያ')
                : t('Talent Identification', 'የተሰጥኦ መለያ')}
        </button>
      </div>}

      {showFilters && (
        <section className="panel">
          <div className="row-card-head">
            <h3><SlidersHorizontal aria-hidden="true" /> {t('Compatible Protocol Filters', 'ተነጻጻሪ የፕሮቶኮል ማጣሪያዎች')}</h3>
            <span className="pill pill-accent">
              {isSquad ? (branchName ?? t('Squad scope', 'የቡድን ወሰን')) : isBranch ? (branchName ?? t('Branch scope', 'የቅርንጫፍ ወሰን')) : isOrg ? (organizationName ?? t('Organization scope', 'የድርጅት ወሰን')) : programmeMode ? t('Programme scope', 'የፕሮግራም ወሰን') : t('City-wide scope', 'ከተማ አቀፍ ወሰን')} · {displayMethod}
            </span>
          </div>
          <div className="org-grid">
            <label>{t('Protocol', 'ፕሮቶኮል')}
              <select value={protocol} onChange={e => setProtocol(e.target.value)} disabled={!protocolOptions.length}>
                {protocolOptions.length ? (
                  protocolOptions.map(opt => <option key={opt.code} value={opt.code}>{opt.label}</option>)
                ) : (
                  <option value="">{t('All finalized protocols', 'ሁሉም የተጠናቀቁ ፕሮቶኮሎች')}</option>
                )}
              </select>
            </label>
            <label>{t('Compatible method', 'ተነጻጻሪ ዘዴ')}
              <select value={method} onChange={e => setMethod(e.target.value)} disabled={!methodOptions.length}>
                {methodOptions.length ? (
                  methodOptions.map(m => <option key={m} value={m}>{formatMethodLabel(m, am)}</option>)
                ) : (
                  <option value="">{displayMethod}</option>
                )}
              </select>
            </label>
            <label>{t('Age band', 'የዕድሜ ቡድን')}
              <select value={ageBand} onChange={e => setAgeBand(e.target.value)}>
                <option value="all">{t('All age bands', 'ሁሉም የዕድሜ ቡድኖች')}</option>
                <option value="U13">U13</option>
                <option value="U15">U15</option>
                <option value="U17">U17</option>
                <option value="U19">U19</option>
                <option value="Senior">Senior</option>
              </select>
            </label>
            <label>{t('Sex', 'ጾታ')}
              <select value={sex} onChange={e => setSex(e.target.value)}>
                <option value="all">{t('All', 'ሁሉም')}</option>
                <option value="male">{t('Male', 'ወንድ')}</option>
                <option value="female">{t('Female', 'ሴት')}</option>
              </select>
            </label>
          </div>
        </section>
      )}

      {loading && <p role="status">{t('Loading analytics…', 'ትንታኔዎችን በመጫን ላይ…')}</p>}

      {loading ? null : problem ? (
        problem === 'selection' && !programmeMode ? (
          <p role="alert">{t('Check your filter selection and try again.', 'የማጣሪያ ምርጫዎን ያረጋግጡ እና እንደገና ይሞክሩ።')}</p>
        ) : (
          <ReadProblem problem={problem} am={am}/>
        )
      ) : programmeMode || tab === 'benchmark' ? (
        isBenchmarkEmpty ? (
          <section className="panel">
            <div className="empty" style={{ paddingBlock: '2rem' }}>
              <h2>{t('No finalized benchmark data yet', 'የተጠናቀቀ የንጽጽር መረጃ ገና የለም')}</h2>
              <p>
                {t(
                  'Ranked benchmarks, paired improvement (baseline → retest), and coverage funnels will appear here once assessment events are finalized.',
                  'የምዘና ክስተቶች ሲጠናቀቁ የደረጃ ንጽጽሮች፣ የተጣመሩ መሻሻሎች እና የሽፋን ሂደቶች እዚህ ይታያሉ።'
                )}
              </p>
              <button type="button" className="primary" style={{ minHeight: 44 }} onClick={handleEmptyCta}>
                {programmeMode || isOrg || isBranch || isSquad ? <ArrowRight aria-hidden="true" /> : <RefreshCw aria-hidden="true" />}
                {emptyCtaLabel}
              </button>
            </div>
          </section>
        ) : (
          <div className="stack-col">
            <section className="panel">
              <div className="row-card-head">
                <h2><BarChart3 aria-hidden="true" /> {isBranch || groupType === 'cohort' ? t('Ranked Cohort / Age Band Benchmark', 'የዕድሜ ቡድን ደረጃ ንጽጽር') : isOrg ? t('Ranked Branch & Cohort Benchmark', 'የቅርንጫፍ እና ቡድን ደረጃ ንጽጽር') : t('Ranked District & Org Benchmark', 'የክፍለ ከተማ እና ድርጅት ደረጃ ንጽጽር')}</h2>
                <span className="pill">{t('≥10 floor', '≥10 ገደብ')}</span>
              </div>
              <p>{t('Vertical line marks the comparable median. Cohorts below disclosure thresholds are suppressed or flagged.', 'ቀጥ ያለው መስመር ተነጻጻሪ መካከለኛውን ያሳያል። ከገደብ በታች ያሉ ቡድኖች ይደበቃሉ።')}</p>
              <BenchmarkBarChart rows={benchRows} benchmarkMedian={benchMedian} unit={unit} direction={direction} am={am} />
            </section>

            <section className="panel">
              <div className="row-card-head">
                <h2>{t('Paired Improvement (Baseline → Retest)', 'የተጣመረ መሻሻል (መነሻ → ድጋሚ ሙከራ)')}</h2>
                <span className="pill pill-accent">{displayMethod}</span>
              </div>
              <PairedDumbbellChart rows={dumbbellRows} unit={unit} direction={direction} am={am} />
            </section>

            <section className="panel">
              <div className="row-card-head">
                <h2>{t('Coverage & Retest Funnel', 'የሽፋን እና ድጋሚ ሙከራ ሂደት')}</h2>
                <span className="pill">{t('Registered → Baseline → Retested', 'ምዝገባ → መነሻ → ድጋሚ')}</span>
              </div>
              <CoverageFunnelChart rows={funnelRows} am={am} />
            </section>
          </div>
        )
      ) : isTalentEmpty ? (
        <section className="panel">
          <div className="empty" style={{ paddingBlock: '2rem' }}>
            <h2>{t('No finalized talent profiles yet', 'የተጠናቀቁ የተሰጥኦ መገለጫዎች ገና የሉም')}</h2>
            <p>
              {t(
                'The 2D level vs. growth quadrant, diverging Z-score inspector, and objective shortlist will populate once athletes complete finalized assessments.',
                'አትሌቶች የተጠናቀቁ ምዘናዎችን ሲያጠናቅቁ የ2D ኳድራንት፣ የZ-score መመርመሪያ እና የተጨባጭ ዝርዝር እዚህ ይታያሉ።'
              )}
            </p>
            <button type="button" className="primary" style={{ minHeight: 44 }} onClick={handleEmptyCta}>
              {isOrg || isBranch || isSquad ? <ArrowRight aria-hidden="true" /> : <RefreshCw aria-hidden="true" />}
              {emptyCtaLabel}
            </button>
          </div>
        </section>
      ) : (
        <div className="stack-col">
          <section className="panel">
            <div className="row-card-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                <h2><Sparkles aria-hidden="true" /> {t('Objective Talent Identification', 'ተጨባጭ የተሰጥኦ መለያ')}</h2>
                <span className="pill"><ShieldCheck aria-hidden="true" /> {t('No opaque overall talent score', 'ድብቅ የተሰጥኦ ነጥብ የለም')}</span>
              </div>
              <div className="actions" style={{ marginTop: 0 }}>
                <button
                  type="button"
                  className={revealNames ? 'primary' : 'secondary'}
                  aria-pressed={revealNames}
                  onClick={() => setRevealNames(v => !v)}
                >
                  {revealNames ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                  {revealNames ? t('Hide Athlete Names', 'የአትሌቶችን ስም ደብቅ') : t('Reveal Athlete Names (Audited)', 'የአትሌቶችን ስም አሳይ (በኦዲት)')}
                </button>
              </div>
            </div>
            <div className="callout">
              <Lock aria-hidden="true" />{' '}
              {revealNames
                ? t('AAL2 audited name reveal active — identity views are logged to the immutable audit trail.', 'በAAL2 የተረጋገጠ የስም መግለጥ ንቁ ነው — ሁሉም እይታዎች በኦዲት መዝገብ ይመዘገባሉ።')
                : t('Anti-nepotism blinded mode active — athletes appear as anonymized IDs until audited reveal is enabled.', 'የገለልተኝነት ድብቅ ሁኔታ ንቁ ነው — በኦዲት የተረጋገጠ እይታ እስኪነቃ አትሌቶች በኮድ ይታያሉ።')}
            </div>
          </section>

          <section className="panel">
            <div className="row-card-head">
              <h2>{t('2D Level vs. Growth Quadrant', '2D የደረጃ እና የእድገት ኳድራንት')}</h2>
              <div className="segmented" role="group" aria-label={t('Color encoding', 'የቀለም መለያ')}>
                <button type="button" aria-pressed={colorBy === 'birth_quarter'} onClick={() => setColorBy('birth_quarter')}>
                  {t('Birth Quarter (Q1–Q4)', 'የትውልድ ሩብ ዓመት (Q1–Q4)')}
                </button>
                <button type="button" aria-pressed={colorBy === 'district'} onClick={() => setColorBy('district')}>
                  {isBranch || groupType === 'cohort' ? t('Cohort / Age Band', 'የዕድሜ ቡድን') : isOrg ? t('Branch', 'ቅርንጫፍ') : t('District', 'ክፍለ ከተማ')}
                </button>
              </div>
            </div>
            <p>{t('Click any athlete dot to open their multi-metric diverging Z-score profile.', 'ባለብዙ መለኪያ Z-score መገለጫቸውን ለመክፈት ማንኛውንም የአትሌት ነጥብ ይጫኑ።')}</p>
            <TalentQuadrantPlot
              points={points}
              medianX={medianX}
              medianY={medianY}
              colorBy={colorBy}
              selectedId={selectedAthlete?.athlete_id ?? null}
              onSelect={inspectAthlete}
              am={am}
            />
          </section>

          <section className="panel">
            <div className="row-card-head">
              <h2>{t('Diverging Z-Score Inspector', 'የZ-Score መገለጫ መመርመሪያ')}</h2>
              {selectedAthlete && (
                <button type="button" className="secondary" onClick={() => setSelectedAthlete(null)}>
                  <X aria-hidden="true" />{t('Clear', 'አጽዳ')}
                </button>
              )}
            </div>
            {!selectedAthlete ? (
              <p>{t('Select an athlete from the scatter plot or shortlist table to inspect their direction-normalized Z-score profile (-2 SD to +2 SD).', 'የZ-score መገለጫቸውን (-2 SD እስከ +2 SD) ለመመርመር ከገበታው ወይም ከዝርዝሩ አትሌት ይምረጡ።')}</p>
            ) : (
              <>
                <div className="row-card" style={{ marginBottom: '0.75rem' }}>
                  <div className="row-card-head">
                    <strong>{selectedAthlete.display_name}</strong>
                    <span className="pill pill-accent">{selectedAthlete.birth_quarter ?? '—'} · {selectedAthlete.age_band ?? ''}</span>
                  </div>
                  <p>{[selectedAthlete.organization_name, selectedAthlete.branch_name, selectedAthlete.district].filter(Boolean).join(' · ')}</p>
                </div>
                {loadingProfile ? <p role="status">{t('Loading Z-score profile…', 'የZ-score መገለጫ በመጫን ላይ…')}</p> : <ZScoreDivergingChart metrics={zMetrics} am={am} />}
              </>
            )}
          </section>

          <section className="panel">
            <div className="row-card-head">
              <h2>{t('Objective Shortlist Table', 'ተጨባጭ የአትሌቶች ዝርዝር')}</h2>
              <label style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', maxWidth: '100%' }}>
                <span>{t('Sort by', 'ደርድር በ')}</span>
                <select value={sortBy} onChange={e => setSortBy(e.target.value as 'z_score' | 'raw_value' | 'delta')}>
                  <option value="z_score">{t('Age-Matched Z-Score', 'የዕድሜ Z-Score')}</option>
                  <option value="raw_value">{t('Raw Score', 'ቀጥታ ውጤት')}</option>
                  <option value="delta">{t('Improvement Delta', 'የመሻሻል ለውጥ')}</option>
                </select>
              </label>
            </div>
            {!sortedShortlist.length ? (
              <p className="chart-empty">{t('No shortlisted athletes match these filters yet.', 'ከእነዚህ ማጣሪያዎች ጋር የሚዛመዱ አትሌቶች ገና የሉም።')}</p>
            ) : (
              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>{t('Athlete', 'አትሌት')}</th>
                      <th>{t('Raw Value', 'ውጤት')}</th>
                      <th>{t('Z-Score', 'Z-Score')}</th>
                      <th>{t('Delta', 'ለውጥ')}</th>
                      <th>{t('Age / Qtr', 'ዕድሜ / ሩብ')}</th>
                      <th>{t('Method', 'ዘዴ')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sortedShortlist.map(row => (
                      <tr key={row.athlete_id} onClick={() => inspectAthlete({
                        athlete_id: row.athlete_id,
                        display_name: row.display_name,
                        organization_name: row.organization_name,
                        branch_name: row.branch_name,
                        district: row.district,
                        age_band: row.age_band,
                        birth_quarter: row.birth_quarter,
                        x_zscore: row.z_score,
                        y_delta: row.delta,
                      })} style={{ cursor: 'pointer' }}>
                        <td><strong>{row.display_name}</strong></td>
                        <td>{row.raw_value} {row.unit}</td>
                        <td><span className={row.z_score >= 0 ? 'pill pill-accent' : 'pill'}>{row.z_score > 0 ? '+' : ''}{row.z_score.toFixed(2)} SD</span></td>
                        <td>{row.delta > 0 ? '+' : ''}{row.delta.toFixed(2)} {row.unit}</td>
                        <td>{row.age_band ?? '—'} · {row.birth_quarter ?? '—'}</td>
                        <td><span className="pill">{formatMethodLabel(row.method_label, am)}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  )
}
