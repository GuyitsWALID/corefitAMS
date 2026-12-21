import { ReadProblem, readProblem, type Problem } from './programme-records'
import { useEffect, useMemo, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { motion } from 'motion/react'
import { BarChart3, Eye, EyeOff, Lock, ShieldCheck, SlidersHorizontal, Sparkles, X } from 'lucide-react'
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
  am: boolean
}) {
  const t = tr(am)
  const isSquad = Boolean(squadMode)
  const isBranch = Boolean(branchId) || isSquad
  const isOrg = Boolean(organizationId)
  const [tab, setTab] = useState<'benchmark' | 'talent'>('benchmark')
  const [groupType, setGroupType] = useState<string | null>(isBranch ? 'cohort' : null)

  // Shared filter bar
  const [protocol, setProtocol] = useState('20m_sprint')
  const [method, setMethod] = useState('timing_gate')
  const [ageBand, setAgeBand] = useState('all')
  const [sex, setSex] = useState('all')

  // Benchmark data
  const [problem, setProblem] = useState<Problem | null>(null)
  const [loading, setLoading] = useState(true)
  const [benchMedian, setBenchMedian] = useState<number | null>(null)
  const [unit, setUnit] = useState('s')
  const [direction, setDirection] = useState('lower_better')
  const [methodLabel, setMethodLabel] = useState('Timing gate')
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

  // Slide-over Z-score inspector
  const [selectedAthlete, setSelectedAthlete] = useState<QuadrantPoint | null>(null)
  const [zMetrics, setZMetrics] = useState<ZScoreMetric[]>([])
  const [loadingProfile, setLoadingProfile] = useState(false)

  const basePayload = useMemo(() => ({
    ...(organizationId ? { organization_id: organizationId } : {}),
    ...(branchId ? { branch_id: branchId } : {}),
    ...(teamId ? { team_id: teamId } : {}),
    ...(programmeId ? { programme_id: programmeId } : {}),
    protocol_code: protocol,
    protocol_key: protocol,
    method,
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
          if (issue) return setProblem(issue)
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
  }, [api, tab, basePayload, revealNames, programmeMode])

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

  return (
    <>
      {!programmeMode && <div className="segmented" role="group" aria-label={t('Outlook and talent views', 'የአፈጻጸም እና ተሰጥኦ ክፍሎች')} style={{ marginBottom: '1rem' }}>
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

      <section className="panel" style={{ marginBottom: '1rem' }}>
        <div className="row-card-head">
          <h3><SlidersHorizontal aria-hidden="true" /> {t('Compatible Protocol Filters', 'ተነጻጻሪ የፕሮቶኮል ማጣሪያዎች')}</h3>
          <span className="pill pill-accent">
            {isSquad ? (branchName ?? t('Squad scope', 'የቡድን ወሰን')) : isBranch ? (branchName ?? t('Branch scope', 'የቅርንጫፍ ወሰን')) : isOrg ? (organizationName ?? t('Organization scope', 'የድርጅት ወሰን')) : programmeMode ? t('Programme scope', 'የፕሮግራም ወሰን') : t('City-wide scope', 'ከተማ አቀፍ ወሰን')} · {methodLabel}
          </span>
        </div>
        <div className="org-grid">
          <label>{t('Protocol', 'ፕሮቶኮል')}
            <select value={protocol} onChange={e => setProtocol(e.target.value)}>
              <option value="20m_sprint">20m Sprint (s)</option>
              <option value="standing_broad_jump">Standing Broad Jump (m)</option>
              <option value="agility_505">505 Agility (s)</option>
              <option value="yoyo_ir1">Yo-Yo IR1 (m)</option>
            </select>
          </label>
          <label>{t('Compatible method', 'ተነጻጻሪ ዘዴ')}
            <select value={method} onChange={e => setMethod(e.target.value)}>
              <option value="timing_gate">{t('Timing gate (Electronic)', 'የጊዜ በር (ኤሌክትሮኒክ)')}</option>
              <option value="jump_mat">{t('Jump mat', 'የዝላይ ምንጣፍ')}</option>
              <option value="tape_measure">{t('Tape measure', 'መለኪያ ቴፕ')}</option>
              <option value="manual_stopwatch">{t('Manual stopwatch (separate)', 'የእጅ ሰዓት (የተለየ)')}</option>
            </select>
          </label>
          <label>{t('Age band', 'የዕድሜ ቡድን')}
            <select value={ageBand} onChange={e => setAgeBand(e.target.value)}>
              <option value="all">{t('All age bands', 'ሁሉም የዕድሜ ቡድኖች')}</option>
              <option value="U14">U14</option>
              <option value="U16">U16</option>
              <option value="U18">U18</option>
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

      {loading && <p role="status">{t('Loading analytics…', 'ትንታኔዎችን በመጫን ላይ…')}</p>}

      {loading ? null : problem ? <ReadProblem problem={problem} am={am}/> : programmeMode || tab === 'benchmark' ? (
        <div className="split-layout">
          <section className="panel">
            <div className="row-card-head">
              <h2><BarChart3 aria-hidden="true" /> {isBranch || groupType === 'cohort' ? t('Ranked Cohort / Age Band Benchmark', 'የዕድሜ ቡድን ደረጃ ንጽጽር') : isOrg ? t('Ranked Branch & Cohort Benchmark', 'የቅርንጫፍ እና ቡድን ደረጃ ንጽጽር') : t('Ranked District & Org Benchmark', 'የክፍለ ከተማ እና ድርጅት ደረጃ ንጽጽር')}</h2>
              <span className="pill">{t('≥10 floor', '≥10 ገደብ')}</span>
            </div>
            <p>{t('Vertical line marks the comparable median. Cohorts below disclosure thresholds are suppressed or flagged.', 'ቀጥ ያለው መስመር ተነጻጻሪ መካከለኛውን ያሳያል። ከገደብ በታች ያሉ ቡድኖች ይደበቃሉ።')}</p>
            <BenchmarkBarChart rows={benchRows} benchmarkMedian={benchMedian} unit={unit} direction={direction} am={am} />
          </section>

          <div className="stack-col">
            <section className="panel">
              <div className="row-card-head">
                <h2>{t('Paired Improvement (Baseline → Retest)', 'የተጣመረ መሻሻል (መነሻ → ድጋሚ ሙከራ)')}</h2>
                <span className="pill pill-accent">{methodLabel}</span>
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
        </div>
      ) : (
        <>
          <section className="panel" style={{ marginBottom: '1rem' }}>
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

          <div className="split-layout">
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
          </div>

          <section className="panel" style={{ marginTop: '1rem' }}>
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
                        <td><span className="pill">{row.method_label}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </>
  )
}
