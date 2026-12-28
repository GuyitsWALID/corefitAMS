import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { motion } from 'motion/react'
import { AlertTriangle, BarChart3, Building2, CheckCircle2, FileSpreadsheet, FileText, History, Lock, RefreshCw, ShieldAlert } from 'lucide-react'
import { statusLabel, tr } from './i18n'
import { downloadReportExcel, downloadReportPdf } from './report-download'
import { isId } from './workspace'

export type Problem = 'selection' | 'denied' | 'failed' | 'suppressed'

export function readProblem(result: { status: number; error: { code: string } | null; data: unknown }): Problem | null {
  if (result.error?.code === 'PT422' || result.status === 422) return 'selection'
  if ([401, 403].includes(result.status) || ['PT403', '42501'].includes(result.error?.code ?? '')) return 'denied'
  if (result.error || !result.data || typeof result.data !== 'object') return 'failed'
  if ('suppressed' in result.data && result.data.suppressed === true) return 'suppressed'
  return null
}

export function ReadProblem({ problem, am }: { problem: Problem; am: boolean }) {
  const t = tr(am)
  return <p role={problem === 'suppressed' ? 'status' : 'alert'}>
    {problem === 'selection' ? t('Check your programme selection and try again.', 'የፕሮግራም ምርጫዎን ያረጋግጡ።')
      : problem === 'suppressed' ? t('Results withheld for privacy.', 'ለግላዊነት ጥበቃ ውጤቶች ተደብቀዋል።')
      : problem === 'denied' ? t('Access denied for this scope.', 'ለዚህ ወሰን ፈቃድ የለዎትም።')
      : t('Could not load records. Try again.', 'መዝገቦችን መጫን አልተቻለም። እንደገና ይሞክሩ።')}
  </p>
}

type Surface = 'preview' | 'tooltip' | 'pdf' | 'excel'

interface MetricCell {
  suppressed?: boolean
  status?: string | null
  reason?: string | null
  count?: number | null
  paired?: number | null
  median?: number | null
  median_change?: number | null
  median_improvement?: number | null
  baseline_median?: number | null
  retest_median?: number | null
  attribution_note?: string | null
}

interface DistrictRow {
  district: string
  eligible?: number | null
  baseline?: MetricCell | null
  paired?: MetricCell | null
  attribution_note?: string | null
}

interface OrgMonitorRow {
  organization_id: string
  organization_name: string
  status?: string | null
  suppressed?: boolean
  reason?: string | null
  eligible?: number | null
  completed?: number | null
  paired?: number | null
  retest_gap?: number | null
}

interface CycleExceptions {
  missing_required_tests?: number
  incompatible_method_results?: number
  unfinalized_events?: number
}

interface ReleaseEntry {
  release_id: string
  programme_id?: string
  cycle_id?: string
  protocol_version_id?: string
  release_number: number
  version_label: string
  status: string
  supersedes_release_id?: string | null
  replacement_reason?: string | null
  minimum_contributors?: number
  approval_note?: string | null
  approved_at?: string | null
  source_digest?: string | null
  has_post_release_corrections?: boolean
}

interface MonitorPayload {
  cycle_id: string
  programme_id: string
  title: string
  sport_code?: string
  age_groups?: string[]
  protocol_version_id?: string
  protocol_name_en?: string
  protocol_name_am?: string
  designated_metric?: string
  unit?: string | null
  measurement_method?: string | null
  improvement_direction?: string | null
  minimum_contributors: number
  status: 'empty' | 'ready'
  summary?: {
    eligible?: number | null
    completed?: number | null
    paired?: number | null
    retest_gap?: number | null
    suppressed?: boolean
  } | null
  exceptions?: CycleExceptions | null
  city_metrics?: {
    baseline?: MetricCell | null
    paired?: MetricCell | null
  } | null
  districts?: DistrictRow[]
  organizations?: OrgMonitorRow[]
  latest_release?: ReleaseEntry | null
  next_version_label?: string | null
  has_post_release_corrections?: boolean
  source_digest?: string | null
}

interface ActiveCycleOption {
  cycle_id: string
  programme_id: string
  title: string
  status: string
  requirements: Array<{
    protocol_version_id: string
    version_number: number
    name_en: string
    name_am?: string
    is_required: boolean
  }>
}

function cellSuppressionLabel(cell: MetricCell | null | undefined, t: (en: string, am: string) => string): string | null {
  if (!cell) return t('Insufficient sample', 'በቂ ናሙና የለም')
  if (cell.suppressed || cell.status === 'insufficient_sample' || cell.status === 'withheld') {
    if (cell.status === 'withheld' || cell.reason === 'complementary_suppression') return t('Withheld', 'ተይዟል')
    return t('Insufficient sample', 'በቂ ናሙና የለም')
  }
  return null
}

function formatCellValue(cell: MetricCell | null | undefined, unit?: string | null): string {
  if (!cell || cell.suppressed) return '—'
  const val = typeof cell.median_change === 'number'
    ? cell.median_change
    : typeof cell.median_improvement === 'number'
      ? cell.median_improvement
      : typeof cell.median === 'number'
        ? cell.median
        : null
  if (val === null || !Number.isFinite(val)) return '—'
  const sign = val > 0 ? '+' : ''
  return unit ? `${sign}${val.toFixed(2)} ${unit}` : `${sign}${val.toFixed(2)}`
}

function cellCount(cell: MetricCell | null | undefined): number | null {
  if (!cell || cell.suppressed) return null
  if (typeof cell.paired === 'number') return cell.paired
  if (typeof cell.count === 'number') return cell.count
  return null
}

function parseRelease(raw: unknown): ReleaseEntry | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Partial<ReleaseEntry>
  if (!isId(r.release_id ?? '') || typeof r.version_label !== 'string' || typeof r.status !== 'string') return null
  return {
    release_id: r.release_id!,
    programme_id: r.programme_id,
    cycle_id: r.cycle_id,
    protocol_version_id: r.protocol_version_id,
    release_number: typeof r.release_number === 'number' ? r.release_number : 1,
    version_label: r.version_label,
    status: r.status,
    supersedes_release_id: typeof r.supersedes_release_id === 'string' ? r.supersedes_release_id : null,
    replacement_reason: typeof r.replacement_reason === 'string' ? r.replacement_reason : null,
    minimum_contributors: typeof r.minimum_contributors === 'number' ? r.minimum_contributors : undefined,
    approval_note: typeof r.approval_note === 'string' ? r.approval_note : null,
    approved_at: typeof r.approved_at === 'string' ? r.approved_at : null,
    source_digest: typeof r.source_digest === 'string' ? r.source_digest : null,
    has_post_release_corrections: Boolean(r.has_post_release_corrections),
  }
}

type Props = { api: SupabaseClient; programmeId: string; am: boolean }

export function ProgrammeRecords({ api, programmeId, am }: Props) {
  const t = tr(am)
  const [cycles, setCycles] = useState<ActiveCycleOption[] | Problem | null>(null)
  const [selectedCycleId, setSelectedCycleId] = useState('')
  const [selectedProtocolVersionId, setSelectedProtocolVersionId] = useState('')
  const [tab, setTab] = useState<'overview' | 'privacy' | 'release'>('overview')
  const [minimum, setMinimum] = useState<10 | 12 | 15>(10)
  const [surface, setSurface] = useState<Surface>('preview')
  const [monitor, setMonitor] = useState<MonitorPayload | Problem | null>(null)
  const [releases, setReleases] = useState<ReleaseEntry[]>([])
  const [releaseLoading, setReleaseLoading] = useState(false)
  const [approvalNote, setApprovalNote] = useState('')
  const [replacementReason, setReplacementReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [statusMsg, setStatusMsg] = useState('')
  const [alertMsg, setAlertMsg] = useState('')
  const [attempt, retry] = useState(0)

  // 1. Load active cycles for the selected programme (zero simulated fallback)
  useEffect(() => {
    let active = true
    setCycles(null)
    setMonitor(null)
    setReleases([])
    setStatusMsg('')
    setAlertMsg('')

    async function loadCycles(): Promise<ActiveCycleOption[] | Problem> {
      const res = await api.rpc('programme_cycle_command', {
        payload: { operation: 'list_cycles', programme_id: programmeId }
      })
      const problem = readProblem(res)
      if (problem) return problem
      const raw = (res.data as { cycles?: unknown[] }).cycles
      if (!Array.isArray(raw)) return 'failed'
      return raw
        .filter((row): row is ActiveCycleOption => {
          if (!row || typeof row !== 'object') return false
          const c = row as Partial<ActiveCycleOption>
          return isId(c.cycle_id ?? '') && c.programme_id === programmeId && typeof c.title === 'string' &&
            (c.status === 'active' || c.status === 'closed') && Array.isArray(c.requirements)
        })
    }

    void loadCycles().catch(() => 'failed' as const).then(val => {
      if (!active) return
      setCycles(val)
      if (Array.isArray(val) && val.length > 0) {
        const chosen = val.find(c => c.cycle_id === selectedCycleId) ?? val[0]
        setSelectedCycleId(chosen.cycle_id)
        const chosenReq = chosen.requirements.find(r => r.protocol_version_id === selectedProtocolVersionId) ?? chosen.requirements[0]
        setSelectedProtocolVersionId(chosenReq?.protocol_version_id ?? '')
      } else {
        setSelectedCycleId('')
        setSelectedProtocolVersionId('')
      }
    })
    return () => { active = false }
  }, [api, programmeId, attempt])

  const activeCycle = Array.isArray(cycles)
    ? (cycles.find(c => c.cycle_id === selectedCycleId) ?? cycles[0] ?? null)
    : null
  const activeVersionId = selectedProtocolVersionId || activeCycle?.requirements?.[0]?.protocol_version_id || ''

  // 2. Load privacy-suppressed aggregate monitoring / preview via cycle_report_command
  useEffect(() => {
    if (!activeCycle || !activeVersionId) {
      setMonitor(null)
      return
    }
    let active = true
    setMonitor(null)
    const op = tab === 'privacy' ? 'preview_release' : 'monitor_cycle'
    void api.rpc('cycle_report_command', {
      payload: {
        operation: op,
        programme_id: programmeId,
        cycle_id: activeCycle.cycle_id,
        protocol_version_id: activeVersionId,
        minimum_contributors: minimum,
      }
    }).then(res => {
      if (!active) return
      const problem = readProblem(res)
      if (problem) return setMonitor(problem)
      const data = res.data as Partial<MonitorPayload>
      if (!data || data.cycle_id !== activeCycle.cycle_id || data.programme_id !== programmeId) {
        return setMonitor('failed')
      }
      setMonitor(data as MonitorPayload)
    })
    return () => { active = false }
  }, [api, programmeId, activeCycle?.cycle_id, activeVersionId, minimum, tab, attempt])

  // 3. Load immutable release history via cycle_report_command.list_releases
  useEffect(() => {
    if (!activeCycle || !activeVersionId) {
      setReleases([])
      return
    }
    let active = true
    setReleaseLoading(true)
    void api.rpc('cycle_report_command', {
      payload: {
        operation: 'list_releases',
        programme_id: programmeId,
        cycle_id: activeCycle.cycle_id,
        protocol_version_id: activeVersionId,
      }
    }).then(res => {
      if (!active) return
      setReleaseLoading(false)
      if (res.error || !res.data || typeof res.data !== 'object') return
      const list = (res.data as { releases?: unknown[] }).releases
      if (Array.isArray(list)) {
        setReleases(list.map(parseRelease).filter((r): r is ReleaseEntry => Boolean(r)))
      }
    })
    return () => { active = false }
  }, [api, programmeId, activeCycle?.cycle_id, activeVersionId, attempt])

  async function approveRelease() {
    if (!activeCycle || !activeVersionId) return
    setAlertMsg('')
    setStatusMsg('')
    const isReplacement = releases.length > 0
    if (!approvalNote.trim()) {
      setAlertMsg(t('Enter an approval note before releasing this government report.', 'ይህን የመንግሥት ሪፖርት ከመልቀቅዎ በፊት የማጽደቂያ ማስታወሻ ያስገቡ።'))
      return
    }
    if (isReplacement && !replacementReason.trim()) {
      setAlertMsg(t('Provide a replacement reason to supersede the earlier release.', 'ቀደም ያለውን ልቀት ለመተካት የምትክ ምክንያት ያስገቡ።'))
      return
    }
    setBusy(true)
    try {
      const payload: Record<string, unknown> = {
        operation: 'approve_release',
        programme_id: programmeId,
        cycle_id: activeCycle.cycle_id,
        protocol_version_id: activeVersionId,
        approval_note: approvalNote.trim(),
        minimum_contributors: minimum,
      }
      if (isReplacement) payload.replacement_reason = replacementReason.trim()
      const res = await api.rpc('cycle_report_command', { payload })
      const problem = readProblem(res)
      if (problem) {
        setAlertMsg(
          problem === 'denied'
            ? t('Access denied: Two-factor verified Programme Lead authority is required to approve releases.', 'ፈቃድ ተከልክሏል፡ ልቀቶችን ለማጽደቅ ባለሁለት ደረጃ የተረጋገጠ የፕሮግራም መሪ ሥልጣን ያስፈልጋል።')
            : t('Could not approve release. Verify approval note, replacement reason, and cycle status.', 'ልቀቱን ማጽደቅ አልተቻለም። ማስታወሻውን፣ ምክንያቱን እና የዙር ሁኔታን ያረጋግጡ።')
        )
        return
      }
      const created = parseRelease(res.data)
      if (created) {
        setReleases(prev => [
          created,
          ...prev.map(r => r.release_id === created.supersedes_release_id ? { ...r, status: 'superseded' } : r)
        ])
      }
      setApprovalNote('')
      setReplacementReason('')
      setStatusMsg(isReplacement
        ? t(`Issued replacement release ${created?.version_label ?? ''} while preserving earlier releases unchanged.`, `ቀደም ያሉትን ልቀቶች ሳይቀይር ምትክ ልቀት ${created?.version_label ?? ''} ወጥቷል።`)
        : t(`Official aggregate release ${created?.version_label ?? 'v1.0'} approved and preserved.`, `ኦፊሴላዊው አጠቃላይ ልቀት ${created?.version_label ?? 'v1.0'} ጸድቆ ተጠብቋል።`))
      retry(n => n + 1)
    } finally {
      setBusy(false)
    }
  }

  function surfaceLabel(s: Surface) {
    if (s === 'preview') return t('Preview', 'ቅድመ እይታ')
    if (s === 'tooltip') return t('Tooltip', 'መረጃ ሳጥን')
    if (s === 'pdf') return 'PDF'
    return 'Excel'
  }

  const monitorData = monitor && typeof monitor === 'object' ? monitor : null
  const districts = monitorData?.districts ?? []
  const cityPaired = monitorData?.city_metrics?.paired ?? null
  const exceptions = monitorData?.exceptions ?? null
  const hasCorrection = Boolean(monitorData?.has_post_release_corrections || releases.some(r => r.has_post_release_corrections))
  const isReplacement = releases.length > 0
  const nextLabel = monitorData?.next_version_label ?? (isReplacement ? `v1.${releases.length}` : 'v1.0')

  return (
    <section className="panel" style={{ marginBottom: '1rem' }}>
      <div className="row-card-head" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
        <div>
          <h2>{t('Government Monitoring & Reporting', 'የመንግሥት ክትትል እና ሪፖርት')}</h2>
          <p className="field-hint">
            {t(
              'Aggregate-only reporting derived from finalized cycle measurements and pinned approved shared protocol versions.',
              'ከተጠናቀቁ የዙር ምዘናዎች እና ከተሰኩ የጸደቁ የጋራ ፕሮቶኮል ስሪቶች የተገኘ አጠቃላይ ሪፖርት ብቻ።'
            )}
          </p>
        </div>
        <button type="button" className="secondary" style={{ minHeight: 44 }} onClick={() => retry(n => n + 1)}>
          <RefreshCw aria-hidden="true" />
          {t('Refresh', 'አድስ')}
        </button>
      </div>

      {cycles === null ? (
        <p role="status">{t('Loading records…', 'መዝገቦችን በመጫን ላይ…')}</p>
      ) : typeof cycles === 'string' ? (
        <>
          <ReadProblem problem={cycles} am={am} />
          {cycles === 'failed' && (
            <button type="button" className="secondary" style={{ minHeight: 44 }} onClick={() => retry(n => n + 1)}>
              {t('Retry', 'እንደገና ይሞክሩ')}
            </button>
          )}
        </>
      ) : cycles.length === 0 ? (
        <p role="status">{t('No reporting cycles yet.', 'የሪፖርት ዙሮች የሉም።')}</p>
      ) : (
        <>
          <div className="org-grid" style={{ marginBottom: '0.875rem' }}>
            <label>
              {t('Reporting cycle', 'የሪፖርት ዙር')}
              <select
                aria-label={t('Reporting cycle', 'የሪፖርት ዙር')}
                style={{ minHeight: 44, maxWidth: '100%' }}
                value={activeCycle?.cycle_id ?? ''}
                onChange={e => {
                  const next = cycles.find(c => c.cycle_id === e.target.value)
                  if (next) {
                    setSelectedCycleId(next.cycle_id)
                    setSelectedProtocolVersionId(next.requirements[0]?.protocol_version_id ?? '')
                  }
                }}
              >
                {cycles.map(row => (
                  <option key={row.cycle_id} value={row.cycle_id}>
                    {row.title} ({statusLabel(row.status, am)})
                  </option>
                ))}
              </select>
            </label>
            {activeCycle && activeCycle.requirements.length > 0 && (
              <label>
                {t('Pinned shared protocol', 'የተሰካ የጋራ ፕሮቶኮል')}
                <select
                  aria-label={t('Pinned shared protocol', 'የተሰካ የጋራ ፕሮቶኮል')}
                  style={{ minHeight: 44, maxWidth: '100%' }}
                  value={activeVersionId}
                  onChange={e => setSelectedProtocolVersionId(e.target.value)}
                >
                  {activeCycle.requirements.map(req => (
                    <option key={req.protocol_version_id} value={req.protocol_version_id}>
                      {am && req.name_am ? req.name_am : req.name_en} (v{req.version_number} · {req.is_required ? t('Required', 'አስገዳጅ') : t('Optional', 'አማራጭ')})
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          <div className="segmented" role="group" aria-label={t('Programme report sections', 'የፕሮግራም ሪፖርት ክፍሎች')} style={{ marginBottom: '1rem' }}>
            {([
              ['overview', t('District & citywide', 'ክፍለ ከተማ እና ከተማ አቀፍ')],
              ['privacy', t('Privacy & suppression', 'ግላዊነት እና መደበቅ')],
              ['release', t('Review & release', 'ግምገማ እና ልቀት')],
            ] as const).map(([id, label]) => (
              <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)}>
                {tab === id && <motion.span layoutId="pl-rep-tab-thumb" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} className="segmented-thumb" aria-hidden="true" />}
                {label}
              </button>
            ))}
          </div>

          {monitor === null ? (
            <p role="status">{t('Loading aggregate monitoring…', 'አጠቃላይ ክትትል በመጫን ላይ…')}</p>
          ) : typeof monitor === 'string' ? (
            <ReadProblem problem={monitor} am={am} />
          ) : monitorData && monitorData.status === 'empty' ? (
            <div className="setup-step">
              <p role="status">
                {t(
                  'No finalized cycle measurements recorded yet. Aggregates and official releases become available once participating organizations finalize events.',
                  'የተጠናቀቁ የዙር ምዘናዎች ገና አልተመዘገቡም። ተሳታፊ ድርጅቶች ክስተቶችን ሲያጠናቅቁ አጠቃላይ መረጃዎች እና ኦፊሴላዊ ልቀቶች ይገኛሉ።'
                )}
              </p>
            </div>
          ) : monitorData && tab === 'overview' ? (
            <div className="stack-col">
              <div className="setup-step">
                <div className="row-card" style={{ marginBottom: '0.875rem' }}>
                  <div className="row-card-head" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
                    <strong>{monitorData.title}</strong>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.375rem' }}>
                      {monitorData.protocol_name_en && (
                        <span className="pill">
                          <BarChart3 aria-hidden="true" /> {am && monitorData.protocol_name_am ? monitorData.protocol_name_am : monitorData.protocol_name_en}
                        </span>
                      )}
                      {monitorData.measurement_method && <span className="pill">{monitorData.measurement_method}</span>}
                    </div>
                  </div>
                </div>

                <h3>{t('Citywide aggregate (from individual pairs)', 'ከተማ አቀፍ ድምር (ከግል ጥንዶች)')}</h3>
                <div className="row-card">
                  {(() => {
                    const badge = cellSuppressionLabel(cityPaired, t)
                    const count = cellCount(cityPaired)
                    return (
                      <>
                        <div className="row-card-head" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
                          <strong>
                            {t('Citywide median change', 'ከተማ አቀፍ መካከለኛ ለውጥ')}:{' '}
                            {badge ?? formatCellValue(cityPaired, monitorData.unit)}
                          </strong>
                          <span className={badge ? 'pill' : 'pill pill-accent'}>
                            {badge
                              ? badge
                              : t(`${count ?? 0} individual pairs`, `${count ?? 0} የግል ጥንዶች`)}
                          </span>
                        </div>
                        <p>
                          {badge
                            ? t('Protected aggregate suppressed below contributor minimum (never zero or underlying count).', 'የተጠበቀ ድምር ከዝቅተኛ የተሳታፊ ገደብ በታች ስለሆነ ተደብቋል።')
                            : t('Computed directly from individual valid pairs (one citywide pair per athlete and test), never from averaging district medians.', 'በቀጥታ ከግል ትክክለኛ ጥንዶች የተሰላ፤ የክፍለ ከተማ መካከለኛዎችን በማማከል አይደለም።')}
                        </p>
                      </>
                    )
                  })()}
                </div>

                <h3 style={{ marginTop: '1rem' }}>{t('District coverage & attribution', 'የክፍለ ከተማ ሽፋን እና ምደባ')}</h3>
                {districts.length === 0 ? (
                  <p role="status">{t('No district aggregates recorded yet.', 'የክፍለ ከተማ ድምሮች ገና አልተመዘገቡም።')}</p>
                ) : (
                  districts.map(d => {
                    const badge = cellSuppressionLabel(d.paired, t)
                    const count = cellCount(d.paired)
                    return (
                      <article className="row-card" key={d.district}>
                        <div className="row-card-head" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
                          <strong>{d.district}</strong>
                          <span className={badge ? 'pill' : 'pill pill-accent'}>
                            {badge ?? `${t('Median', 'መካከለኛ')}: ${formatCellValue(d.paired, monitorData.unit)}${count !== null ? ` · ${count} ${t('pairs', 'ጥንዶች')}` : ''}`}
                          </span>
                        </div>
                        {badge ? (
                          <p>
                            {d.paired?.status === 'withheld' || d.paired?.reason === 'complementary_suppression'
                              ? t('Withheld to prevent reconstruction of smaller suppressed districts.', 'የተደበቁ ትናንሽ ክፍለ ከተሞችን መልሶ እንዳይገመት ተይዟል።')
                              : t('Insufficient sample — underlying count and median are concealed.', 'በቂ ናሙና የለም — ቁጥሩ እና መካከለኛው ተደብቀዋል።')}
                          </p>
                        ) : (
                          typeof d.eligible === 'number' && <p>{t('Eligible cohort', 'ብቁ ቡድን')}: {d.eligible}</p>
                        )}
                        {(d.attribution_note || d.paired?.attribution_note) && (
                          <p className="field-hint">{d.attribution_note ?? d.paired?.attribution_note}</p>
                        )}
                      </article>
                    )
                  })
                )}
              </div>

              <div className="setup-step">
                <h3><AlertTriangle aria-hidden="true" /> {t('Aggregate exception counts', 'አጠቃላይ የልዩነት ቁጥሮች')}</h3>
                <div className="callout">
                  <ShieldAlert aria-hidden="true" />{' '}
                  {t(
                    'Aggregate counts only — individual athlete identities and personal results are strictly concealed in Programme Lead monitoring.',
                    'አጠቃላይ ቁጥሮች ብቻ — የግል አትሌቶች ማንነት እና ውጤቶች በፕሮግራም መሪ ክትትል ውስጥ ሙሉ በሙሉ ይደበቃሉ።'
                  )}
                </div>
                {exceptions && (
                  <div className="kpi-strip" style={{ marginTop: '0.75rem' }}>
                    <div className="kpi-tile">
                      <span>{t('Missing required tests', 'የጎደሉ አስገዳጅ ፈተናዎች')}</span>
                      <strong>{exceptions.missing_required_tests ?? 0}</strong>
                    </div>
                    <div className="kpi-tile">
                      <span>{t('Incompatible methods', 'የማይጣጣሙ ዘዴዎች')}</span>
                      <strong>{exceptions.incompatible_method_results ?? 0}</strong>
                    </div>
                    <div className="kpi-tile">
                      <span>{t('Unfinalized events', 'ያልተጠናቀቁ ክስተቶች')}</span>
                      <strong>{exceptions.unfinalized_events ?? 0}</strong>
                    </div>
                  </div>
                )}

                {monitorData.organizations && monitorData.organizations.length > 0 && (
                  <>
                    <h3 style={{ marginTop: '1rem' }}><Building2 aria-hidden="true" /> {t('Participating organizations', 'ተሳታፊ ድርጅቶች')}</h3>
                    {monitorData.organizations.map(org => {
                      const orgBadge = org.suppressed
                        ? (org.reason === 'complementary_suppression' ? t('Withheld', 'ተይዟል') : t('Insufficient sample', 'በቂ ናሙና የለም'))
                        : null
                      return (
                        <article className="row-card" key={org.organization_id}>
                          <div className="row-card-head" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
                            <strong>{org.organization_name}</strong>
                            <span className={orgBadge ? 'pill' : 'pill pill-accent'}>
                              {orgBadge ?? `${org.paired ?? 0} ${t('paired', 'የተጣመሩ')} · ${org.retest_gap ?? 0} ${t('gap', 'ክፍተት')}`}
                            </span>
                          </div>
                        </article>
                      )
                    })}
                  </>
                )}
              </div>
            </div>
          ) : monitorData && tab === 'privacy' ? (
            <div className="stack-col">
              <div className="setup-step">
                <div className="row-card-head" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
                  <h3>{t('Effective contributor minimum', 'ውጤታማ የተሳታፊ ዝቅተኛ ገደብ')}</h3>
                  <span className="pill pill-accent">{t(`Minimum: ${monitorData.minimum_contributors ?? minimum}`, `ዝቅተኛ፦ ${monitorData.minimum_contributors ?? minimum}`)}</span>
                </div>
                <label>
                  {t('Effective contributor minimum', 'ውጤታማ የተሳታፊ ዝቅተኛ ገደብ')}
                  <select
                    aria-label={t('Effective contributor minimum', 'ውጤታማ የተሳታፊ ዝቅተኛ ገደብ')}
                    style={{ minHeight: 44, maxWidth: '100%' }}
                    value={minimum}
                    onChange={e => setMinimum(Number(e.target.value) as 10 | 12 | 15)}
                  >
                    <option value={10}>{t('10 contributors (platform minimum)', '10 ተሳታፊዎች (የመድረክ ዝቅተኛ)')}</option>
                    <option value={12}>{t('12 contributors (stricter)', '12 ተሳታፊዎች (ጥብቅ)')}</option>
                    <option value={15}>{t('15 contributors (strictest)', '15 ተሳታፊዎች (በጣም ጥብቅ)')}</option>
                  </select>
                </label>
                <div className="callout" style={{ marginTop: '0.75rem' }}>
                  <Lock aria-hidden="true" />{' '}
                  {t(
                    'Primary suppression (Insufficient sample) and complementary suppression (Withheld) are applied identically across Preview, Tooltip, PDF, and Excel.',
                    'ዋና መደበቅ (በቂ ናሙና የለም) እና ተጨማሪ መደበቅ (ተይዟል) በቅድመ እይታ፣ መረጃ ሳጥን፣ PDF እና Excel ላይ በተመሳሳይ ይተገበራሉ።'
                  )}
                </div>
              </div>

              <div className="setup-step">
                <h3>{t('Consistent labels across every surface', 'በሁሉም ገጽታዎች ወጥ የሆኑ መለያዎች')}</h3>
                <div className="segmented" role="group" aria-label={t('Output surface', 'የውጤት ገጽታ')} style={{ marginBottom: '0.875rem' }}>
                  {(['preview', 'tooltip', 'pdf', 'excel'] as Surface[]).map(s => (
                    <button key={s} type="button" aria-pressed={surface === s} onClick={() => setSurface(s)}>
                      {surface === s && <motion.span layoutId="pl-priv-surf-thumb" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} className="segmented-thumb" aria-hidden="true" />}
                      {surfaceLabel(s)}
                    </button>
                  ))}
                </div>

                {districts.length === 0 ? (
                  <p role="status">{t('No district statistics to evaluate.', 'የሚገመገሙ የክፍለ ከተማ ስታቲስቲክሶች የሉም።')}</p>
                ) : (
                  districts.map(d => {
                    const badge = cellSuppressionLabel(d.paired, t)
                    const count = cellCount(d.paired)
                    return (
                      <article className="row-card" key={`${surface}-${d.district}`}>
                        <div className="row-card-head" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
                          <strong>{d.district}</strong>
                          <span className={badge ? 'pill' : 'pill pill-accent'}>
                            {badge ?? `${formatCellValue(d.paired, monitorData.unit)}${count !== null ? ` (n = ${count})` : ''}`}
                          </span>
                        </div>
                        <p>
                          {surfaceLabel(surface)} ·{' '}
                          {badge
                            ? t('Protected statistic suppressed (never zero or underlying count).', 'የተጠበቀ ስታቲስቲክስ ተደብቋል (ዜሮ ወይም ትክክለኛ ብዛት በጭራሽ አይታይም)።')
                            : t('Meets effective contributor and pair minimum.', 'ውጤታማ የተሳታፊ እና የጥንድ ዝቅተኛ ገደብ ያሟላል።')}
                        </p>
                      </article>
                    )
                  })
                )}
              </div>
            </div>
          ) : monitorData ? (
            <div className="stack-col">
              <div className="setup-step">
                <h3>{t('Authorize official aggregate release', 'ኦፊሴላዊ አጠቃላይ ልቀት አጽድቅ')}</h3>
                {hasCorrection && (
                  <div className="callout" style={{ marginBottom: '0.75rem' }}>
                    <AlertTriangle aria-hidden="true" />{' '}
                    <strong>{t('Correction indicator', 'የእርማት አመልካች')}:</strong>{' '}
                    {t(
                      'Source measurements were corrected after an earlier release. Issue a replacement release while preserving earlier versions intact.',
                      'ከቀደመ ልቀት በኋላ የምንጭ ምዘናዎች ታርመዋል። ቀደም ያሉትን ስሪቶች ሳይቀይሩ ምትክ ልቀት ያውጡ።'
                    )}
                  </div>
                )}
                <label>
                  {t('Approval note', 'የማጽደቂያ ማስታወሻ')}
                  <input
                    aria-label={t('Approval note', 'የማጽደቂያ ማስታወሻ')}
                    value={approvalNote}
                    onChange={e => setApprovalNote(e.target.value)}
                    placeholder={t('Verified district coverage and suppression compliance', 'የክፍለ ከተማ ሽፋን እና የግላዊነት መደበቅ ተረጋግጧል')}
                  />
                </label>
                {isReplacement && (
                  <label style={{ marginTop: '0.75rem', display: 'block' }}>
                    {t('Replacement reason', 'የምትክ ምክንያት')}
                    <input
                      aria-label={t('Replacement reason', 'የምትክ ምክንያት')}
                      value={replacementReason}
                      onChange={e => setReplacementReason(e.target.value)}
                      placeholder={t('Incorporates approved timing-gate calibration correction', 'የጸደቀውን የጊዜ በር ማስተካከያ ያካትታል')}
                    />
                  </label>
                )}
                <div className="actions" style={{ marginTop: '0.875rem' }}>
                  <button type="button" className="primary" style={{ minHeight: 44 }} disabled={busy} onClick={() => { void approveRelease() }}>
                    <CheckCircle2 aria-hidden="true" />
                    {isReplacement
                      ? t(`Issue replacement release ${nextLabel}`, `ምትክ ልቀት ${nextLabel} አውጣ`)
                      : t(`Approve official release ${nextLabel}`, `ኦፊሴላዊ ልቀት ${nextLabel} አጽድቅ`)}
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    style={{ minHeight: 44 }}
                    disabled={busy}
                    onClick={async () => {
                      const versionLabel = releases[0]?.version_label ?? monitor.latest_release?.version_label ?? nextLabel
                      const exportRes = await api.rpc('cycle_report_command', {
                        payload: {
                          operation: 'export_release',
                          programme_id: programmeId,
                          cycle_id: monitor.cycle_id,
                          protocol_version_id: monitor.protocol_version_id || undefined,
                          release_id: releases[0]?.release_id ?? undefined,
                          format: 'pdf',
                        }
                      })
                      const srv = (!exportRes.error && exportRes.data && typeof exportRes.data === 'object')
                        ? exportRes.data as Record<string, unknown>
                        : null
                      const rows = Array.isArray(srv?.rows)
                        ? (srv.rows as Array<Array<string | number>>)
                        : (monitor.districts ?? []).map(d => {
                            const baseLabel = cellSuppressionLabel(d.baseline, t) ?? (d.baseline?.median != null ? `${d.baseline.median}` : '—')
                            const pairedLabel = cellSuppressionLabel(d.paired, t) ?? (d.paired?.median_change != null ? `${d.paired.median_change}` : '—')
                            return [d.district, baseLabel, pairedLabel, d.attribution_note ?? '—']
                          })
                      const columns = Array.isArray(srv?.headers)
                        ? (srv.headers as string[])
                        : ['District', 'Baseline', 'Paired Change', 'Attribution']
                      const filename = await downloadReportPdf({
                        fileBaseName: typeof srv?.file_name === 'string' ? srv.file_name.replace(/\.pdf$/i, '') : `government-release-${monitor.title}-${versionLabel}`,
                        title: typeof srv?.title === 'string' ? srv.title : `${monitor.title} · Government Aggregate Release`,
                        subtitle: typeof srv?.subtitle === 'string' ? srv.subtitle : `${monitor.protocol_name_en ?? 'Approved Protocol'} · Minimum contributors: ${minimum}`,
                        versionLabel: typeof srv?.release_version === 'string' ? srv.release_version : versionLabel,
                        organizationOrProgramme: `Programme ${programmeId.slice(0, 8)}`,
                        methodologyNotes: [
                          typeof srv?.methodology_note === 'string' ? srv.methodology_note : `Disclosure threshold: minimum ${minimum} distinct contributors enforced server-side.`,
                          'Suppressed statistics are rendered strictly as Insufficient sample or Withheld — never zero or underlying counts.',
                        ],
                        sections: [
                          {
                            heading: 'District Aggregate Release',
                            columns,
                            rows,
                          },
                        ],
                      })
                      setStatusMsg(t(`Downloaded suppressed government release PDF (${filename}).`, `የተደበቀ የመንግሥት ልቀት PDF (${filename}) ወርዷል።`))
                    }}
                  >
                    <FileText aria-hidden="true" />{t('Download release PDF', 'የልቀት PDF አውርድ')}
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    style={{ minHeight: 44 }}
                    disabled={busy}
                    onClick={async () => {
                      const versionLabel = releases[0]?.version_label ?? monitor.latest_release?.version_label ?? nextLabel
                      const exportRes = await api.rpc('cycle_report_command', {
                        payload: {
                          operation: 'export_release',
                          programme_id: programmeId,
                          cycle_id: monitor.cycle_id,
                          protocol_version_id: monitor.protocol_version_id || undefined,
                          release_id: releases[0]?.release_id ?? undefined,
                          format: 'xlsx',
                        }
                      })
                      const srv = (!exportRes.error && exportRes.data && typeof exportRes.data === 'object')
                        ? exportRes.data as Record<string, unknown>
                        : null
                      const rows = Array.isArray(srv?.rows)
                        ? (srv.rows as Array<Array<string | number>>)
                        : (monitor.districts ?? []).map(d => {
                            const baseLabel = cellSuppressionLabel(d.baseline, t) ?? (d.baseline?.median != null ? `${d.baseline.median}` : '—')
                            const pairedLabel = cellSuppressionLabel(d.paired, t) ?? (d.paired?.median_change != null ? `${d.paired.median_change}` : '—')
                            return [d.district, baseLabel, pairedLabel, d.attribution_note ?? '—']
                          })
                      const columns = Array.isArray(srv?.headers)
                        ? (srv.headers as string[])
                        : ['District', 'Baseline', 'Paired Change', 'Attribution']
                      const filename = await downloadReportExcel({
                        fileBaseName: typeof srv?.file_name === 'string' ? srv.file_name.replace(/\.xlsx$/i, '') : `government-release-${monitor.title}-${versionLabel}`,
                        title: typeof srv?.title === 'string' ? srv.title : `${monitor.title} · Government Aggregate Release`,
                        subtitle: typeof srv?.subtitle === 'string' ? srv.subtitle : `${monitor.protocol_name_en ?? 'Approved Protocol'} · Minimum contributors: ${minimum}`,
                        versionLabel: typeof srv?.release_version === 'string' ? srv.release_version : versionLabel,
                        organizationOrProgramme: `Programme ${programmeId.slice(0, 8)}`,
                        methodologyNotes: [
                          typeof srv?.methodology_note === 'string' ? srv.methodology_note : `Disclosure threshold: minimum ${minimum} distinct contributors enforced server-side.`,
                          'Suppressed statistics are rendered strictly as Insufficient sample or Withheld — never zero or underlying counts.',
                        ],
                        sections: [
                          {
                            heading: 'District Aggregates',
                            columns,
                            rows,
                          },
                        ],
                      })
                      setStatusMsg(t(`Downloaded suppressed government release Excel (${filename}).`, `የተደበቀ የመንግሥት ልቀት Excel (${filename}) ወርዷል።`))
                    }}
                  >
                    <FileSpreadsheet aria-hidden="true" />{t('Download release Excel', 'የልቀት Excel አውርድ')}
                  </button>
                </div>
              </div>

              <div className="setup-step">
                <div className="row-card-head" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
                  <h3><History aria-hidden="true" /> {t('Immutable release history', 'የማይቀየር የልቀት ታሪክ')}</h3>
                  <span className="pill">{releases.length}</span>
                </div>
                {releaseLoading ? (
                  <p role="status">{t('Loading release history…', 'የልቀት ታሪክ በመጫን ላይ…')}</p>
                ) : releases.length === 0 ? (
                  <p role="status">{t('No official releases approved for this cycle yet.', 'ለዚህ ዙር ገና ምንም ኦፊሴላዊ ልቀት አልጸደቀም።')}</p>
                ) : (
                  releases.map(rel => {
                    const isSuperseded = rel.status === 'superseded'
                    const isRepl = Boolean(rel.supersedes_release_id) || rel.release_number > 1
                    return (
                      <article className="row-card" key={rel.release_id}>
                        <div className="row-card-head" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
                          <strong>{rel.version_label}{rel.approved_at ? ` · ${rel.approved_at.slice(0, 10)}` : ''}</strong>
                          <span className={isSuperseded ? 'pill' : 'pill pill-accent'}>
                            {isSuperseded
                              ? t('Original · Preserved (Superseded)', 'ዋና · የተጠበቀ (ተተክቷል)')
                              : isRepl
                                ? t('Replacement · Active', 'ምትክ · ንቁ')
                                : t('Original · Preserved', 'ዋና · የተጠበቀ')}
                          </span>
                        </div>
                        {rel.approval_note && <p>{rel.approval_note}</p>}
                        {rel.replacement_reason && <p className="field-hint">{t('Replacement reason', 'የምትክ ምክንያት')}: {rel.replacement_reason}</p>}
                      </article>
                    )
                  })
                )}
              </div>
            </div>
          ) : null}

          {alertMsg && <p role="alert" style={{ marginTop: '0.75rem' }}>{alertMsg}</p>}
          {statusMsg && <p role="status" style={{ marginTop: '0.75rem' }}>{statusMsg}</p>}
        </>
      )}
    </section>
  )
}

export function ProgrammeScope({ api, programmeId, am }: Props) {
  const t = tr(am)
  const [scope, setScope] = useState<{ name: string } | Problem | null>(null)
  useEffect(() => {
    let active = true
    setScope(null)
    void api.rpc('system_outlook_command', {
      p_action: 'enrolled_organizations', p_payload: { programme_id: programmeId }
    }).then(res => {
      if (!active) return
      const issue = readProblem(res)
      if (issue) return setScope(issue)
      const match = Array.isArray(res.data.programmes) && res.data.programmes.find(
        (row: { programme_id: string }) => row?.programme_id === programmeId)
      setScope({ name: typeof match?.name === 'string' && match.name.trim() ? match.name : programmeId })
    })
    return () => { active = false }
  }, [api, programmeId])
  if (scope === null) return <p role="status">{t('Loading programme…', 'ፕሮግራም በመጫን ላይ…')}</p>
  if (typeof scope === 'string') return <ReadProblem problem={scope} am={am}/>
  return <p style={{ overflowWrap: 'anywhere' }}>{t('Selected programme', 'የተመረጠ ፕሮግራም')} · {scope.name}</p>
}
