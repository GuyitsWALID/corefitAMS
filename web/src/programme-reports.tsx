import { Suspense, lazy, useCallback, useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { motion } from 'motion/react'
import { AlertTriangle, ArrowRightLeft, BarChart3, Building2, FileSpreadsheet, FileText, RefreshCw } from 'lucide-react'
import { humanizeError, tr } from './i18n'
import { downloadReportExcel, downloadReportPdf } from './report-download'
import type { WorkspaceAssignment } from './workspace'

const ReportTemplates = lazy(() => import('./report-templates'))
const ReportingPrivacy = lazy(() => import('./reporting-privacy'))
const ReportRelease = lazy(() => import('./report-release'))

interface DistrictMetric {
  id: string
  district: string
  eligible: number
  completed: number
  siteParticipation: number
  attributedPairs: number
  medianChange: string
  transferNote?: string
}

interface SnapshotSummary {
  snapshot_id: string
  label: string
  labelAm?: string
  window: string
  protocolLabel?: string
  citywidePairs: number
  citywideMedian: string
  transferSummary: string
  transferSummaryAm?: string
  qualityNote?: string
  districts: DistrictMetric[]
}

function asString(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : v == null ? fallback : String(v)
}

function asNumber(v: unknown, fallback = 0): number {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : fallback
}

function normalizeDistrict(raw: Record<string, unknown>, idx: number): DistrictMetric {
  return {
    id: asString(raw.id ?? raw.district_id ?? raw.district, `dist-${idx}`).toLowerCase(),
    district: asString(raw.district ?? raw.name, 'District'),
    eligible: asNumber(raw.eligible, 0),
    completed: asNumber(raw.completed, 0),
    siteParticipation: asNumber(raw.siteParticipation ?? raw.site_participation ?? raw.completed, 0),
    attributedPairs: asNumber(raw.attributedPairs ?? raw.attributed_pairs ?? raw.paired, 0),
    medianChange: asString(raw.medianChange ?? raw.median_change, '—'),
    transferNote: raw.transferNote ? asString(raw.transferNote) : (raw.transfer_note ? asString(raw.transfer_note) : undefined),
  }
}

function normalizeSnapshot(raw: Record<string, unknown>, idx: number): SnapshotSummary {
  const rawDistricts = Array.isArray(raw.districts)
    ? raw.districts as Record<string, unknown>[]
    : Array.isArray(raw.rows)
      ? raw.rows as Record<string, unknown>[]
      : []
  return {
    snapshot_id: asString(raw.snapshot_id ?? raw.id, `snap-${idx}`),
    label: asString(raw.label ?? raw.title, `Reporting window ${idx + 1}`),
    labelAm: raw.labelAm ? asString(raw.labelAm) : (raw.label_am ? asString(raw.label_am) : undefined),
    window: asString(raw.window ?? raw.date_window, ''),
    protocolLabel: raw.protocol_label ? asString(raw.protocol_label) : undefined,
    citywidePairs: asNumber(raw.citywidePairs ?? raw.citywide_pairs, 0),
    citywideMedian: asString(raw.citywideMedian ?? raw.citywide_median, '—'),
    transferSummary: asString(raw.transferSummary ?? raw.transfer_summary, ''),
    transferSummaryAm: raw.transferSummaryAm ? asString(raw.transferSummaryAm) : (raw.transfer_summary_am ? asString(raw.transfer_summary_am) : undefined),
    qualityNote: raw.quality_note ? asString(raw.quality_note) : undefined,
    districts: rawDistricts.map(normalizeDistrict),
  }
}

export default function ProgrammeReports({
  api,
  target,
  readOnly = false,
  squadScoped = false,
  am,
}: {
  api?: SupabaseClient
  target: WorkspaceAssignment
  readOnly?: boolean
  squadScoped?: boolean
  am: boolean
}) {
  const t = tr(am)
  const restricted = readOnly || squadScoped
  const [section, setSection] = useState<'overview' | 'templates' | 'privacy' | 'release'>('overview')
  const [snapshots, setSnapshots] = useState<SnapshotSummary[]>([])
  const [selectedSnapshotId, setSelectedSnapshotId] = useState<string>('')
  const [selectedDistrict, setSelectedDistrict] = useState<string>('')
  const [loading, setLoading] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [downloadStatus, setDownloadStatus] = useState('')
  const [errorMsg, setErrorMsg] = useState('')

  const loadSnapshots = useCallback(async () => {
    if (!api) {
      setSnapshots([])
      setLoading(false)
      return
    }
    setLoading(true)
    setErrorMsg('')
    try {
      const listRes = await api.rpc('programme_snapshot_command', {
        payload: {
          operation: 'list_cycles_and_snapshots',
          organization_id: target.organization_id,
          ...(squadScoped && target.branch_id ? { branch_id: target.branch_id } : {}),
          ...(squadScoped && target.team_id ? { team_id: target.team_id } : {}),
        }
      })
      if (listRes.error) {
        setErrorMsg(humanizeError(listRes.error, am, t('Unable to load programme snapshots.', 'የፕሮግራም ቅጽበታዊ ሪፖርቶችን መጫን አልተቻለም።')))
        setSnapshots([])
        return
      }
      const listData = (listRes.data && typeof listRes.data === 'object' ? listRes.data : {}) as Record<string, unknown>
      const rawList = Array.isArray(listData.snapshots)
        ? listData.snapshots as Record<string, unknown>[]
        : Array.isArray(listData.cycles)
          ? listData.cycles as Record<string, unknown>[]
          : []
      const mapped = rawList.map(normalizeSnapshot)
      setSnapshots(mapped)
      const activeId = mapped.some(s => s.snapshot_id === selectedSnapshotId)
        ? selectedSnapshotId
        : (mapped[0]?.snapshot_id ?? '')
      setSelectedSnapshotId(activeId)

      if (activeId) {
        const detailRes = await api.rpc('programme_snapshot_command', {
          payload: {
            operation: 'get_snapshot',
            organization_id: target.organization_id,
            ...(squadScoped && target.branch_id ? { branch_id: target.branch_id } : {}),
            ...(squadScoped && target.team_id ? { team_id: target.team_id } : {}),
            snapshot_id: activeId,
          }
        })
        if (!detailRes.error && detailRes.data && typeof detailRes.data === 'object') {
          const detail = normalizeSnapshot(detailRes.data as Record<string, unknown>, 0)
          if (detail.districts.length > 0 || detail.citywidePairs > 0) {
            setSnapshots(prev => prev.map(s => s.snapshot_id === activeId ? { ...s, ...detail, snapshot_id: activeId, label: detail.label || s.label } : s))
          }
        }
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('Unable to load programme snapshots.', 'የፕሮግራም ቅጽበታዊ ሪፖርቶችን መጫን አልተቻለም።'))
    } finally {
      setLoading(false)
    }
  }, [api, target.organization_id, target.branch_id, target.team_id, squadScoped, am])

  useEffect(() => {
    void loadSnapshots()
  }, [loadSnapshots])

  async function selectSnapshot(snapshotId: string) {
    setSelectedSnapshotId(snapshotId)
    if (!api) return
    const detailRes = await api.rpc('programme_snapshot_command', {
      payload: {
        operation: 'get_snapshot',
        organization_id: target.organization_id,
        ...(squadScoped && target.branch_id ? { branch_id: target.branch_id } : {}),
        ...(squadScoped && target.team_id ? { team_id: target.team_id } : {}),
        snapshot_id: snapshotId,
      }
    })
    if (!detailRes.error && detailRes.data && typeof detailRes.data === 'object') {
      const detail = normalizeSnapshot(detailRes.data as Record<string, unknown>, 0)
      setSnapshots(prev => prev.map(s => s.snapshot_id === snapshotId ? { ...s, ...detail, snapshot_id: snapshotId, label: detail.label || s.label } : s))
    }
  }

  const activeCycle = snapshots.find(s => s.snapshot_id === selectedSnapshotId) ?? snapshots[0] ?? null
  const rawDistricts = activeCycle?.districts ?? []
  const districts = squadScoped ? rawDistricts.slice(0, 1) : rawDistricts
  const currentDistrict = districts.find(d => d.id === selectedDistrict) ?? districts[0] ?? null

  return <>
    <div className="segmented" role="group" aria-label={t('Programme report sections', 'የፕሮግራም ሪፖርት ክፍሎች')} style={{ marginBottom: '1rem' }}>
      <button type="button" aria-pressed={section === 'overview'} onClick={() => setSection('overview')}>
        {section === 'overview' && <motion.span layoutId="rep-tab-thumb" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} className="segmented-thumb" aria-hidden="true" />}
        {squadScoped ? t('Assigned squad summary', 'የተመደበ ቡድን ማጠቃለያ') : t('District & citywide', 'ክፍለ ከተማ እና ከተማ አቀፍ')}
      </button>
      <button type="button" aria-pressed={section === 'templates'} onClick={() => setSection('templates')}>
        {section === 'templates' && <motion.span layoutId="rep-tab-thumb" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} className="segmented-thumb" aria-hidden="true" />}
        {t('Report templates', 'የሪፖርት አብነቶች')}
      </button>
      {!restricted && (
        <button type="button" aria-pressed={section === 'privacy'} onClick={() => setSection('privacy')}>
          {section === 'privacy' && <motion.span layoutId="rep-tab-thumb" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} className="segmented-thumb" aria-hidden="true" />}
          {t('Privacy & suppression', 'ግላዊነት እና መደበቅ')}
        </button>
      )}
      {!restricted && (
        <button type="button" aria-pressed={section === 'release'} onClick={() => setSection('release')}>
          {section === 'release' && <motion.span layoutId="rep-tab-thumb" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} className="segmented-thumb" aria-hidden="true" />}
          {t('Review & release', 'ግምገማ እና ልቀት')}
        </button>
      )}
    </div>

    {section === 'templates' ? (
      <Suspense fallback={<p>{t('Loading report templates…', 'የሪፖርት አብነቶች በመጫን ላይ…')}</p>}>
        <ReportTemplates api={api} target={target} am={am}/>
      </Suspense>
    ) : section === 'privacy' && !restricted ? (
      <Suspense fallback={<p>{t('Loading privacy controls…', 'የግላዊነት ቁጥጥሮች በመጫን ላይ…')}</p>}>
        <ReportingPrivacy api={api} target={target} am={am}/>
      </Suspense>
    ) : section === 'release' && !restricted ? (
      <Suspense fallback={<p>{t('Loading review & release…', 'ግምገማ እና ልቀት በመጫን ላይ…')}</p>}>
        <ReportRelease api={api} target={target} am={am}/>
      </Suspense>
    ) : (
    <>
    {restricted && (
      <div className="callout" style={{ marginBottom: '1rem' }}>
        <strong>{t('Assigned Squad Summary (Read-Only)', 'የተመደበ ቡድን ማጠቃለያ (የሚነበብ ብቻ)')}</strong>{' '}
        {t('Showing coverage and report templates for your assigned squad. Privacy thresholds and official releases are managed by Organization Administrators and Programme Leads.', 'ለተመደቡበት ቡድን ሽፋን እና የሪፖርት አብነቶች ይታያሉ።')}
      </div>
    )}

    {errorMsg && (
      <div className="callout" role="alert" style={{ marginBottom: '1rem' }}>
        <span>{errorMsg}</span>
        <button type="button" className="secondary" onClick={() => void loadSnapshots()} style={{ marginLeft: '0.75rem' }}>
          <RefreshCw aria-hidden="true"/> {t('Retry', 'እንደገና ሞክር')}
        </button>
      </div>
    )}

    {snapshots.length > 0 && (
      <div className="segmented" role="group" aria-label={t('Reporting window', 'የሪፖርት ጊዜ')} style={{ marginBottom: '1rem' }}>
        {snapshots.map(snap => (
          <button key={snap.snapshot_id} type="button" aria-pressed={activeCycle?.snapshot_id === snap.snapshot_id} onClick={() => void selectSnapshot(snap.snapshot_id)}>
            {activeCycle?.snapshot_id === snap.snapshot_id && <motion.span layoutId="rep-cycle-thumb" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} className="segmented-thumb" aria-hidden="true" />}
            {am && snap.labelAm ? snap.labelAm : snap.label}
          </button>
        ))}
      </div>
    )}

    <div className="stack-col">
      <section className="panel">
        <div className="row-card-head">
          <h2>{t('District coverage & paired change', 'የክፍለ ከተማ ሽፋን እና የተጣመረ ለውጥ')}</h2>
          <span className="pill"><BarChart3 aria-hidden="true"/> {activeCycle?.protocolLabel || t('Programme snapshot', 'የፕሮግራም ቅጽበታዊ ሪፖርት')}</span>
        </div>

        {loading ? (
          <p role="status">{t('Loading programme coverage snapshots…', 'የፕሮግራም ሽፋን ቅጽበታዊ ሪፖርቶች በመጫን ላይ…')}</p>
        ) : !activeCycle ? (
          <div className="callout">
            {t('No programme snapshots have been frozen for this scope yet. Finalize cycle assessments to generate live coverage and paired-change aggregates.', 'ለዚህ ወሰን እስካሁን ምንም የፕሮግራም ቅጽበታዊ ሪፖርት አልተፈጠረም። የቀጥታ ሽፋን እና የተጣመረ ለውጥ ድምሮችን ለማመንጨት የዙር ምዘናዎችን ያጠናቅቁ።')}
          </div>
        ) : (
          <>
            {activeCycle.window && <p>{activeCycle.window}</p>}

            {activeCycle.transferSummary && (
              <div className="callout">
                <ArrowRightLeft aria-hidden="true"/> {am && activeCycle.transferSummaryAm ? activeCycle.transferSummaryAm : activeCycle.transferSummary}
              </div>
            )}

            <div className="setup-step">
              <h3>{t('Citywide aggregate (computed from individual pairs)', 'ከተማ አቀፍ ድምር (ከግል ጥንዶች የተሰላ)')}</h3>
              <div className="row-card">
                <div className="row-card-head">
                  <strong>{t('Citywide median change', 'ከተማ አቀፍ መካከለኛ ለውጥ')}: {activeCycle.citywideMedian}</strong>
                  <span className="pill pill-accent">{t(`${activeCycle.citywidePairs} individual pairs`, `${activeCycle.citywidePairs} የግል ጥንዶች`)}</span>
                </div>
                <p>{t('Computed directly from individual valid pairs (one citywide pair per athlete and test), never from averaging district medians.', 'በቀጥታ ከግል ትክክለኛ ጥንዶች የተሰላ (ለእያንዳንዱ አትሌት እና ሙከራ አንድ ከተማ አቀፍ ጥንድ)፤ የክፍለ ከተማ መካከለኛዎችን በማማከል አይደለም።')}</p>
                <div className="actions" style={{ marginTop: '0.5rem' }}>
                  <button
                    type="button"
                    className="secondary"
                    disabled={downloading}
                    onClick={async () => {
                      setDownloading(true)
                      const file = await downloadReportPdf({
                        fileBaseName: `programme-snapshot-${activeCycle.snapshot_id}`,
                        title: activeCycle.label,
                        subtitle: activeCycle.window,
                        organizationOrProgramme: target.organization_name,
                        methodologyNotes: [
                          activeCycle.transferSummary || 'Individual valid pairs attributed to baseline district.',
                          activeCycle.qualityNote || 'Aggregate-only quality checks; no individual scores exposed.',
                        ],
                        sections: [
                          {
                            heading: 'District Coverage & Paired Change',
                            columns: ['District', 'Eligible', 'Completed', 'Attributed Pairs', 'Median Change'],
                            rows: districts.map(d => [d.district, d.eligible, d.completed, d.attributedPairs, d.medianChange]),
                          },
                        ],
                      })
                      setDownloading(false)
                      setDownloadStatus(t(`Downloaded ${file}`, `${file} ወርዷል`))
                    }}
                  >
                    <FileText aria-hidden="true"/>{t('Download PDF', 'PDF አውርድ')}
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    disabled={downloading}
                    onClick={async () => {
                      setDownloading(true)
                      const file = await downloadReportExcel({
                        fileBaseName: `programme-snapshot-${activeCycle.snapshot_id}`,
                        title: activeCycle.label,
                        subtitle: activeCycle.window,
                        organizationOrProgramme: target.organization_name,
                        methodologyNotes: [
                          activeCycle.transferSummary || 'Individual valid pairs attributed to baseline district.',
                          activeCycle.qualityNote || 'Aggregate-only quality checks; no individual scores exposed.',
                        ],
                        sections: [
                          {
                            heading: 'District Coverage',
                            columns: ['District', 'Eligible', 'Completed', 'Attributed Pairs', 'Median Change'],
                            rows: districts.map(d => [d.district, d.eligible, d.completed, d.attributedPairs, d.medianChange]),
                          },
                        ],
                      })
                      setDownloading(false)
                      setDownloadStatus(t(`Downloaded ${file}`, `${file} ወርዷል`))
                    }}
                  >
                    <FileSpreadsheet aria-hidden="true"/>{t('Download Excel', 'Excel አውርድ')}
                  </button>
                </div>
                {downloadStatus && <p role="status" style={{ marginTop: '0.5rem' }}>{downloadStatus}</p>}
              </div>
            </div>

            {!districts.length ? (
              <p className="chart-empty">{t('No live district snapshot rows recorded for this window yet.', 'ለዚህ የሪፖርት ጊዜ የክፍለ ከተማ መረጃ ገና አልተመዘገበም።')}</p>
            ) : districts.map(d => {
              const coverage = d.eligible > 0 ? Math.round((d.completed / d.eligible) * 100) : 0
              const gap = Math.max(0, d.eligible - d.completed)
              return (
                <article className="row-card" key={d.id}>
                  <div className="row-card-head">
                    <strong>{d.district}</strong>
                    <span className={currentDistrict?.id === d.id ? 'pill pill-accent' : 'pill'}>
                      {coverage}% {t('coverage', 'ሽፋን')} · {t('Median', 'መካከለኛ')}: {d.medianChange}
                    </span>
                  </div>
                  <p>
                    {t('Eligible', 'ብቁ')}: {d.eligible} · {t('Completed', 'የተጠናቀቀ')}: {d.completed} · {t('Retest gap', 'የድጋሚ ሙከራ ክፍተት')}: {gap}
                  </p>
                  <p>
                    {t('Site participation', 'የቦታ ተሳትፎ')}: <strong>{d.siteParticipation}</strong> · {t('Attributed baseline pairs', 'የተመደቡ የመነሻ ጥንዶች')}: <strong>{d.attributedPairs}</strong>
                  </p>
                  {d.transferNote && <p>{d.transferNote}</p>}
                  <div className="actions">
                    <button type="button" className="secondary" onClick={() => setSelectedDistrict(d.id)}>
                      {t(`Inspect ${d.district}`, `${d.district}ን መርምር`)}
                    </button>
                  </div>
                </article>
              )
            })}
          </>
        )}
      </section>

      <section className="panel">
        <div className="row-card-head">
          <h2>{t('District detail & quality checks', 'የክፍለ ከተማ ዝርዝር እና የጥራት ፍተሻ')}</h2>
          <span className="pill"><Building2 aria-hidden="true"/> {currentDistrict ? `${currentDistrict.district} · ` : ''}{target.organization_name}</span>
        </div>

        <div className="setup-step">
          <h3>{t('Participating organizations & requirements', 'ተሳታፊ ድርጅቶች እና መስፈርቶች')}</h3>
          {currentDistrict ? (
            <div className="row-card">
              <div className="row-card-head">
                <strong>{target.organization_name} ({currentDistrict.district})</strong>
                <span className="pill pill-accent">{currentDistrict.completed}/{currentDistrict.eligible} {t('completed', 'ተጠናቋል')}</span>
              </div>
              <p>{t('Aggregate status only — individual athlete scores are concealed in programme quality follow-up.', 'አጠቃላይ ሁኔታ ብቻ — የግል አትሌት ውጤቶች በፕሮግራም ጥራት ክትትል ውስጥ ይደበቃሉ።')}</p>
            </div>
          ) : (
            <p>{t('Select a district once snapshot coverage is available.', 'የሽፋን መረጃ ሲኖር ክፍለ ከተማ ይምረጡ።')}</p>
          )}
        </div>

        <div className="setup-step">
          <h3><AlertTriangle aria-hidden="true"/> {t('Aggregate quality checks', 'አጠቃላይ የጥራት ፍተሻዎች')}</h3>
          <div className="callout">
            <AlertTriangle aria-hidden="true"/> {activeCycle?.qualityNote || t('No incompatible method exceptions flagged in this snapshot. Follow-up is always aggregate-only without exposing individual results.', 'በዚህ ቅጽበታዊ ሪፖርት ውስጥ ምንም የማይጣጣም ዘዴ ልዩነት አልተገኘም። ክትትል ሁልጊዜ የግል ውጤቶችን ሳያጋልጥ በድምር ብቻ ነው።')}
          </div>
        </div>
      </section>
    </div>
    </>
    )}
  </>
}
