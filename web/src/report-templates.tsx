import { useCallback, useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { Download, FileSpreadsheet, FileText, Lock, RefreshCw } from 'lucide-react'
import { humanizeError, tr } from './i18n'
import { downloadReportExcel, downloadReportPdf, type ReportTableSection } from './report-download'
import type { WorkspaceAssignment } from './workspace'

type TemplateId = 'individual' | 'team' | 'event' | 'recovery' | 'organization' | 'government'

interface TemplateDef {
  id: TemplateId
  name: string
  nameAm: string
  summary: string
  summaryAm: string
  requiresRecovery?: boolean
  sections: Array<{ id: string; label: string; labelAm: string; mandatory?: boolean; requiresRecovery?: boolean }>
}

interface ExportLogItem {
  export_id: string
  format: string
  included_sections: string[]
  omitted_sections: string[]
  generated_at: string
}

const templates: TemplateDef[] = [
  {
    id: 'individual',
    name: 'Individual athlete',
    nameAm: 'የግል አትሌት',
    summary: 'Results, personal bests, progress, development objectives and permitted context.',
    summaryAm: 'ውጤቶች፣ የግል ምርጦች፣ እድገት፣ የልማት ዓላማዎች እና የተፈቀደ ዐውድ።',
    sections: [
      { id: 'results', label: 'Comparable results & personal bests', labelAm: 'ተነጻጻሪ ውጤቶች እና የግል ምርጦች', mandatory: true },
      { id: 'idp', label: 'Development objectives & retest dates', labelAm: 'የልማት ዓላማዎች እና የድጋሚ ሙከራ ቀናት' },
      { id: 'peer', label: 'Eligible peer comparison', labelAm: 'ብቁ የእኩዮች ንጽጽር' },
      { id: 'recovery_hist', label: 'Authorized recovery history', labelAm: 'የተፈቀደ የማገገሚያ ታሪክ', requiresRecovery: true },
    ],
  },
  {
    id: 'team',
    name: 'Team performance',
    nameAm: 'የቡድን አፈጻጸም',
    summary: 'Participation, comparable squad results and development priorities.',
    summaryAm: 'ተሳትፎ፣ ተነጻጻሪ የቡድን ውጤቶች እና የልማት ቅድሚያዎች።',
    sections: [
      { id: 'participation', label: 'Squad participation & coverage', labelAm: 'የቡድን ተሳትፎ እና ሽፋን', mandatory: true },
      { id: 'squad_results', label: 'Comparable squad medians', labelAm: 'ተነጻጻሪ የቡድን መካከለኛዎች' },
      { id: 'priorities', label: 'Development priorities', labelAm: 'የልማት ቅድሚያዎች' },
    ],
  },
  {
    id: 'event',
    name: 'Assessment event',
    nameAm: 'የምዘና ክስተት',
    summary: 'Attendance, completed tests, outstanding entries and results with pending entries labelled separately.',
    summaryAm: 'መገኘት፣ የተጠናቀቁ ሙከራዎች፣ ቀሪ ማስገቢያዎች እና ውጤቶች።',
    sections: [
      { id: 'attendance', label: 'Shared attendance & deferrals', labelAm: 'የጋራ መገኘት እና ማዘግየቶች', mandatory: true },
      { id: 'completed', label: 'Completed & pending entries (separated)', labelAm: 'የተጠናቀቁ እና በመጠባበቅ ላይ ያሉ (በተለየ)' },
    ],
  },
  {
    id: 'recovery',
    name: 'Recovery',
    nameAm: 'ማገገሚያ',
    summary: 'Authorized episode history, pre-injury references and progress by metric.',
    summaryAm: 'የተፈቀደ የክስተት ታሪክ፣ የቅድመ-ጉዳት ማጣቀሻዎች እና እድገት።',
    requiresRecovery: true,
    sections: [
      { id: 'episodes', label: 'Authorized episode timeline', labelAm: 'የተፈቀደ የክስተት ጊዜ መስመር', mandatory: true, requiresRecovery: true },
      { id: 'references', label: 'Confirmed pre-injury references', labelAm: 'የተረጋገጡ የቅድመ-ጉዳት ማጣቀሻዎች', requiresRecovery: true },
    ],
  },
  {
    id: 'organization',
    name: 'Organization summary',
    nameAm: 'የድርጅት ማጠቃለያ',
    summary: 'Branch comparisons, assessment coverage and comparable trends.',
    summaryAm: 'የቅርንጫፍ ንጽጽሮች፣ የምዘና ሽፋን እና ተነጻጻሪ አዝማሚያዎች።',
    sections: [
      { id: 'branches', label: 'Branch coverage & completion', labelAm: 'የቅርንጫፍ ሽፋን እና ማጠናቀቅ', mandatory: true },
      { id: 'trends', label: 'Organization comparable trends', labelAm: 'የድርጅት ተነጻጻሪ አዝማሚያዎች' },
    ],
  },
  {
    id: 'government',
    name: 'Government programme',
    nameAm: 'የመንግሥት ፕሮግራም',
    summary: 'District and citywide change, counts, comparable pairs, coverage, methods and periods.',
    summaryAm: 'የክፍለ ከተማ እና ከተማ አቀፍ ለውጥ፣ ብዛቶች፣ ተነጻጻሪ ጥንዶች፣ ሽፋን እና ዘዴዎች።',
    sections: [
      { id: 'disclosure', label: 'Mandatory disclosure controls & suppression', labelAm: 'አስገዳጅ የግላዊነት ቁጥጥሮች እና መደበቅ', mandatory: true },
      { id: 'pairs', label: 'District & citywide comparable pairs', labelAm: 'የክፍለ ከተማ እና ከተማ አቀፍ ተነጻጻሪ ጥንዶች', mandatory: true },
      { id: 'methods', label: 'Protocol methods & reporting periods', labelAm: 'የፕሮቶኮል ዘዴዎች እና የሪፖርት ጊዜያት', mandatory: true },
    ],
  },
]

const PRESET_PERIODS = [
  { value: 'Last 30 days', labelEn: 'Last 30 days', labelAm: 'ያለፉት 30 ቀናት' },
  { value: 'Last 90 days', labelEn: 'Last 90 days', labelAm: 'ያለፉት 90 ቀናት' },
  { value: 'Current season', labelEn: 'Current season', labelAm: 'የአሁኑ የውድድር ዘመን' },
  { value: 'Year to date', labelEn: 'Year to date', labelAm: 'ከዓመቱ መጀመሪያ ጀምሮ' },
]

export default function ReportTemplates({ api, target, am }: { api?: SupabaseClient; target: WorkspaceAssignment; am: boolean }) {
  const t = tr(am)
  const isOrgRole = target.role === 'organization_administrator' || target.role === 'head_coach' || target.role === 'branch_manager' || target.role === 'performance_coach'
  const roleRecoveryAccess = target.actions.includes('view_restricted_recovery')
  const [serverRecoveryAccess, setServerRecoveryAccess] = useState<boolean | null>(null)
  const recoveryAccess = serverRecoveryAccess === null ? roleRecoveryAccess : (roleRecoveryAccess && serverRecoveryAccess)

  const availableTemplates = templates.filter(tpl => {
    if (isOrgRole && tpl.id === 'government') return false
    if (target.role === 'head_coach' && tpl.id === 'organization') return false
    if (tpl.requiresRecovery && !recoveryAccess) return false
    return true
  })

  const [templateId, setTemplateId] = useState<TemplateId>('individual')
  const [period, setPeriod] = useState('Last 90 days')
  const [cyclePeriods, setCyclePeriods] = useState<Array<{ value: string; label: string }>>([])
  const [includeLogo, setIncludeLogo] = useState(true)
  const [disabledSections, setDisabledSections] = useState<Record<string, boolean>>({})
  const [exportsLog, setExportsLog] = useState<ExportLogItem[]>([])
  const [loading, setLoading] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')
  const [exportStatus, setExportStatus] = useState('')

  const activeTemplate = availableTemplates.find(item => item.id === templateId) ?? availableTemplates[0] ?? templates[0]

  useEffect(() => {
    if (!availableTemplates.some(item => item.id === templateId) && availableTemplates[0]) {
      setTemplateId(availableTemplates[0].id)
    }
  }, [availableTemplates, templateId])

  const loadTemplatesAndExports = useCallback(async () => {
    if (!api) {
      setExportsLog([])
      setCyclePeriods([])
      setLoading(false)
      return
    }
    setLoading(true)
    setErrorMsg('')
    try {
      const [tplRes, expRes, cycRes] = await Promise.all([
        api.rpc('report_export_command', {
          payload: {
            operation: 'list_templates',
            organization_id: target.organization_id,
          }
        }),
        api.rpc('report_export_command', {
          payload: {
            operation: 'list_exports',
            organization_id: target.organization_id,
          }
        }),
        api.rpc('programme_cycle_command', {
          payload: {
            operation: 'list_org_cycles',
            organization_id: target.organization_id,
          }
        }),
      ])
      if (tplRes.error) {
        setErrorMsg(humanizeError(tplRes.error, am, t('Unable to load report templates.', 'የሪፖርት አብነቶችን መጫን አልተቻለም።')))
      } else if (tplRes.data && typeof tplRes.data === 'object') {
        const d = tplRes.data as { recovery_access?: boolean }
        if (typeof d.recovery_access === 'boolean') setServerRecoveryAccess(d.recovery_access)
      }
      if (!cycRes.error && cycRes.data && typeof cycRes.data === 'object') {
        const rawCycles = Array.isArray((cycRes.data as { cycles?: unknown[] }).cycles)
          ? (cycRes.data as { cycles: Record<string, unknown>[] }).cycles
          : []
        setCyclePeriods(rawCycles
          .map(c => {
            const title = typeof c.title === 'string' ? c.title.trim() : ''
            if (!title) return null
            const start = typeof c.baseline_start === 'string' ? c.baseline_start.slice(0, 10) : ''
            const end = typeof c.retest_end === 'string' ? c.retest_end.slice(0, 10) : ''
            const label = start && end ? `${title} (${start}–${end})` : title
            return { value: label, label }
          })
          .filter((x): x is { value: string; label: string } => Boolean(x)))
      } else {
        setCyclePeriods([])
      }
      if (expRes.error) {
        setErrorMsg(prev => prev || humanizeError(expRes.error, am, t('Unable to load recent exports.', 'የቅርብ ጊዜ መላኪያዎችን መጫን አልተቻለም።')))
        setExportsLog([])
      } else {
        const rawExports = Array.isArray((expRes.data as { exports?: unknown[] } | null)?.exports)
          ? (expRes.data as { exports: Record<string, unknown>[] }).exports
          : []
        setExportsLog(rawExports.map((e, i) => ({
          export_id: typeof e.export_id === 'string' ? e.export_id : `exp-${i}`,
          format: typeof e.format === 'string' ? e.format.toUpperCase() : 'PDF',
          included_sections: Array.isArray(e.included_sections) ? e.included_sections.map(String) : [],
          omitted_sections: Array.isArray(e.omitted_sections) ? e.omitted_sections.map(String) : [],
          generated_at: typeof e.generated_at === 'string' ? e.generated_at.slice(0, 10) : '—',
        })))
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('Unable to load report templates.', 'የሪፖርት አብነቶችን መጫን አልተቻለም።'))
    } finally {
      setLoading(false)
    }
  }, [api, target.organization_id, am])

  useEffect(() => {
    void loadTemplatesAndExports()
  }, [loadTemplatesAndExports])

  const visibleSections = activeTemplate.sections.filter(s => !s.requiresRecovery || recoveryAccess)
  const includedSections = visibleSections.filter(s => s.mandatory || !disabledSections[s.id])
  const blockedTemplate = !!activeTemplate.requiresRecovery && !recoveryAccess

  function toggleSection(id: string) {
    setDisabledSections(prev => ({ ...prev, [id]: !prev[id] }))
  }

  async function runExport(format: 'PDF' | 'Excel') {
    if (blockedTemplate) {
      setExportStatus(t('Export blocked: recovery access is removed for this assignment.', 'መላክ ተከልክሏል፦ የማገገሚያ መዳረሻ ለዚህ ምደባ ተወግዷል።'))
      return
    }
    if (!api) {
      setErrorMsg(t('Sign in with an active workspace to generate exports.', 'መላኪያዎችን ለማመንጨት በንቁ የሥራ ቦታ ይግቡ።'))
      return
    }
    setExporting(true)
    setErrorMsg('')
    setExportStatus('')
    try {
      const requestedSections = includedSections.map(s => s.id)
      const { data, error } = await api.rpc('report_export_command', {
        payload: {
          operation: 'generate_export',
          organization_id: target.organization_id,
          template_key: activeTemplate.id,
          period,
          format: format === 'PDF' ? 'pdf' : 'xlsx',
          sections: requestedSections,
          include_logo: includeLogo,
          request_id: crypto.randomUUID(),
        }
      })
      if (error) {
        setErrorMsg(humanizeError(error, am, t('Unable to generate export.', 'መላኪያውን ማመንጨት አልተቻለም።')))
        return
      }
      const resObj = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>
      const manifest = (resObj.payload_manifest && typeof resObj.payload_manifest === 'object'
        ? resObj.payload_manifest
        : {}) as Record<string, unknown>
      const serverIncluded = Array.isArray(resObj.included_sections)
        ? resObj.included_sections.map(String)
        : Array.isArray(manifest.included_sections)
          ? manifest.included_sections.map(String)
          : requestedSections
      const serverOmitted = Array.isArray(resObj.omitted_sections)
        ? resObj.omitted_sections.map(String)
        : Array.isArray(manifest.omitted_sections)
          ? manifest.omitted_sections.map(String)
          : []
      const serverContainsRecovery = resObj.contains_recovery === true
      const rawHeaders = Array.isArray(resObj.headers)
        ? resObj.headers.map(String)
        : Array.isArray(manifest.headers)
          ? manifest.headers.map(String)
          : []
      const rawRows = Array.isArray(resObj.rows)
        ? resObj.rows
        : Array.isArray(manifest.rows)
          ? manifest.rows
          : []
      const normalizedRows: Array<Array<string | number>> = rawRows
        .filter((row): row is unknown[] => Array.isArray(row))
        .map(row => row.map(cell => (typeof cell === 'number' ? cell : String(cell ?? ''))))

      const downloadSections: ReportTableSection[] = []
      if (rawHeaders.length > 0) {
        downloadSections.push({
          heading: `${activeTemplate.name} Data`,
          columns: rawHeaders,
          rows: normalizedRows.length > 0
            ? normalizedRows
            : [[t('No verified records in selected period', 'በተመረጠው ጊዜ ውስጥ የተረጋገጡ መዝገቦች የሉም'), ...rawHeaders.slice(1).map(() => '—')]],
        })
      }
      const manifestSections = (manifest.sections && typeof manifest.sections === 'object'
        ? manifest.sections
        : {}) as Record<string, unknown>
      if (serverContainsRecovery && Array.isArray(manifestSections.recovery_summary) && manifestSections.recovery_summary.length > 0) {
        const recRows = manifestSections.recovery_summary
          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
          .map(item => [
            String(item.athlete_name ?? ''),
            String(item.episode_label ?? ''),
            String(item.body_area ?? ''),
            String(item.onset_date ?? ''),
            String(item.status ?? ''),
          ])
        if (recRows.length > 0) {
          downloadSections.push({
            heading: 'Authorized Recovery Summary',
            columns: ['Athlete', 'Episode', 'Body Area', 'Onset Date', 'Status'],
            rows: recRows,
          })
        }
      }
      if (downloadSections.length === 0) {
        downloadSections.push({
          heading: 'Authorized Report Sections',
          columns: ['Section', 'Status'],
          rows: serverIncluded.map(sec => [sec, 'Included']),
        })
      }

      const sectionNames = includedSections.map(s => am ? s.labelAm : s.label).join(', ')
      const leakNote = serverContainsRecovery
        ? t('Authorized recovery sections included.', 'የተፈቀዱ የማገገሚያ ክፍሎች ተካትተዋል።')
        : t('Private recovery sections, chart sources and hidden cells excluded (0 unauthorized fields).', 'የግል ማገገሚያ ክፍሎች፣ የገበታ ምንጮች እና የተደበቁ ሕዋሳት ተገለዋል (0 ያልተፈቀዱ መስኮች)።')
      const methodologyNotes = [
        leakNote,
        ...(serverOmitted.length > 0 ? [`Omitted unauthorized sections: ${serverOmitted.join(', ')}`] : []),
        'Only authorized sections and server-validated records are included.',
      ]
      const downloadPayload = {
        fileBaseName: `${activeTemplate.id}-${period}`,
        title: `${activeTemplate.name} Report`,
        subtitle: `Period: ${period}`,
        organizationOrProgramme: target.organization_name,
        methodologyNotes,
        sections: downloadSections,
      }
      const downloadedFile = format === 'PDF'
        ? await downloadReportPdf(downloadPayload)
        : await downloadReportExcel(downloadPayload)
      setExportStatus(t(
        `Exported ${format} (${downloadedFile}) · ${activeTemplate.name} (${period}) · Sections: ${sectionNames}. ${leakNote}`,
        `${format} ተልኳል (${downloadedFile}) · ${activeTemplate.nameAm} (${period}) · ክፍሎች፦ ${sectionNames}። ${leakNote}`
      ))
      const expRes = await api.rpc('report_export_command', {
        payload: {
          operation: 'list_exports',
          organization_id: target.organization_id,
        }
      })
      if (!expRes.error) {
        const rawExports = Array.isArray((expRes.data as { exports?: unknown[] } | null)?.exports)
          ? (expRes.data as { exports: Record<string, unknown>[] }).exports
          : []
        setExportsLog(rawExports.map((e, i) => ({
          export_id: typeof e.export_id === 'string' ? e.export_id : `exp-${i}`,
          format: typeof e.format === 'string' ? e.format.toUpperCase() : 'PDF',
          included_sections: Array.isArray(e.included_sections) ? e.included_sections.map(String) : [],
          omitted_sections: Array.isArray(e.omitted_sections) ? e.omitted_sections.map(String) : [],
          generated_at: typeof e.generated_at === 'string' ? e.generated_at.slice(0, 10) : '—',
        })))
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('Unable to generate export.', 'መላኪያውን ማመንጨት አልተቻለም።'))
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="stack-col">
      <section className="panel">
        <div className="row-card-head">
          <h2>{t('Report templates & exports', 'የሪፖርት አብነቶች እና መላኪያዎች')}</h2>
          <span className="pill">{target.organization_name}</span>
        </div>

        {errorMsg && (
          <div className="callout" role="alert">
            <span>{errorMsg}</span>
            <button type="button" className="secondary" onClick={() => void loadTemplatesAndExports()} style={{ marginLeft: '0.75rem' }}>
              <RefreshCw aria-hidden="true"/> {t('Retry', 'እንደገና ሞክር')}
            </button>
          </div>
        )}

        <div className="setup-step">
          <h3>{t('Choose template & period', 'አብነት እና ጊዜ ይምረጡ')}</h3>
          <label>{t('Report template', 'የሪፖርት አብነት')}
            <select value={activeTemplate.id} onChange={e => { setTemplateId(e.target.value as TemplateId); setExportStatus('') }}>
              {availableTemplates.map(tpl => (
                <option key={tpl.id} value={tpl.id}>{am ? tpl.nameAm : tpl.name}</option>
              ))}
            </select>
          </label>
          <label>{t('Reporting period', 'የሪፖርት ጊዜ')}
            <select value={period} onChange={e => setPeriod(e.target.value)}>
              {PRESET_PERIODS.map(opt => (
                <option key={opt.value} value={opt.value}>{am ? opt.labelAm : opt.labelEn}</option>
              ))}
              {cyclePeriods.map(opt => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
          </label>
          <label className="check-row">
            <input type="checkbox" checked={includeLogo} onChange={e => setIncludeLogo(e.target.checked)}/>
            <span>{t('Include optional organization logo alongside Core Fit branding', 'ከ Core Fit ብራንዲንግ ጎን አማራጭ የድርጅት አርማ አካትት')}</span>
          </label>
        </div>

        <div className="setup-step">
          <h3>{t('Permitted sections', 'የተፈቀዱ ክፍሎች')}</h3>
          {blockedTemplate ? (
            <div className="callout">
              <Lock aria-hidden="true"/> {t('Recovery template is unavailable without recovery access. No private sections, chart sources or hidden cells can be previewed or exported.', 'ያለ ማገገሚያ መዳረሻ የማገገሚያ አብነት አይገኝም። የግል ክፍሎች፣ የገበታ ምንጮች ወይም የተደበቁ ሕዋሳት አይታዩም ወይም አይላኩም።')}
            </div>
          ) : (
            visibleSections.map(s => (
              <label className="check-row" key={s.id}>
                <input
                  type="checkbox"
                  checked={s.mandatory ? true : !disabledSections[s.id]}
                  disabled={!!s.mandatory}
                  onChange={() => toggleSection(s.id)}
                />
                <span>{am ? s.labelAm : s.label} {s.mandatory ? `(${t('Mandatory · locked', 'አስገዳጅ · ተቆልፏል')})` : ''}</span>
              </label>
            ))
          )}
        </div>
      </section>

      <section className="panel">
        <div className="row-card-head">
          <h2>{t('On-screen preview & export', 'የማያ ገጽ ቅድመ እይታ እና መላክ')}</h2>
          <span className="pill pill-accent">Core Fit AMS{includeLogo ? ` · ${target.organization_name}` : ''}</span>
        </div>

        <p>{am ? activeTemplate.summaryAm : activeTemplate.summary}</p>
        <p>{t('Scope', 'ወሰን')}: <strong>{target.organization_name}</strong> · {t('Period', 'ጊዜ')}: <strong>{period}</strong></p>

        {blockedTemplate ? (
          <div className="callout">
            <Lock aria-hidden="true"/> {t('Preview withheld — recovery access removed.', 'ቅድመ እይታ ተከልክሏል — የማገገሚያ መዳረሻ ተወግዷል።')}
          </div>
        ) : (
          <div className="setup-step">
            <h3>{t('Included sections in preview & export', 'በቅድመ እይታ እና በመላክ ውስጥ የተካተቱ ክፍሎች')}</h3>
            {includedSections.map(s => (
              <div className="row-card" key={s.id}>
                <div className="row-card-head">
                  <strong>{am ? s.labelAm : s.label}</strong>
                  <span className="pill">{s.mandatory ? t('Locked', 'ተቆልፏል') : t('Included', 'ተካትቷል')}</span>
                </div>
              </div>
            ))}
            {!recoveryAccess && (
              <div className="callout">
                <Lock aria-hidden="true"/> {t('Recovery history omitted from preview, chart sources, hidden Excel cells and PDF output.', 'የማገገሚያ ታሪክ ከቅድመ እይታ፣ ከገበታ ምንጮች፣ ከተደበቁ የExcel ሕዋሳት እና ከPDF ውጤት ተገሏል።')}
              </div>
            )}
          </div>
        )}

        <div className="actions">
          <button type="button" className="primary" disabled={blockedTemplate || exporting} onClick={() => void runExport('PDF')}>
            <FileText aria-hidden="true"/>{t('Export PDF', 'PDF ላክ')}
          </button>
          <button type="button" className="secondary" disabled={blockedTemplate || exporting} onClick={() => void runExport('Excel')}>
            <FileSpreadsheet aria-hidden="true"/>{t('Export Excel', 'Excel ላክ')}
          </button>
          <span className="pill"><Download aria-hidden="true"/> {t('Authorized values only', 'የተፈቀዱ እሴቶች ብቻ')}</span>
        </div>

        {exportStatus && <p role="status">{exportStatus}</p>}

        {!loading && exportsLog.length > 0 && (
          <div className="setup-step" style={{ marginTop: '1rem' }}>
            <h3>{t('Recent exports', 'የቅርብ ጊዜ መላኪያዎች')}</h3>
            {exportsLog.map(item => (
              <div className="row-card" key={item.export_id}>
                <div className="row-card-head">
                  <strong>{item.format} · {item.generated_at}</strong>
                  <span className="pill">{item.included_sections.join(', ') || t('Authorized', 'የተፈቀደ')}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
