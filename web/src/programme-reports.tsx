import { Suspense, lazy, useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { motion } from 'motion/react'
import { AlertTriangle, ArrowRightLeft, BarChart3, Building2 } from 'lucide-react'
import { tr } from './i18n'
import type { WorkspaceAssignment } from './workspace'

const ReportTemplates = lazy(() => import('./report-templates'))
const ReportingPrivacy = lazy(() => import('./reporting-privacy'))
const ReportRelease = lazy(() => import('./report-release'))

type CycleId = 'cycle-1' | 'cycle-2'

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

const cycles: Record<CycleId, {
  label: string
  labelAm: string
  window: string
  citywidePairs: number
  citywideMedian: string
  transferSummary: string
  transferSummaryAm: string
  districts: DistrictMetric[]
}> = {
  'cycle-1': {
    label: '2026 Cycle 1 (Jan → Jun)',
    labelAm: '2026 ዙር 1 (ጥር → ሰኔ)',
    window: 'Baseline: 2026-01-10 to 2026-02-15 · Retest: 2026-05-15 to 2026-06-20',
    citywidePairs: 58,
    citywideMedian: '-0.14 s',
    transferSummary: '1 athlete transferred Bole → Yeka mid-cycle: counted in Yeka site participation, paired improvement attributed to Bole (baseline district), counted once in citywide pairs.',
    transferSummaryAm: '1 አትሌት በዙሩ መካከል ከቦሌ ወደ የካ ተዛውሯል፦ በየካ የቦታ ተሳትፎ ይቆጠራል፣ የተጣመረ መሻሻል ለቦሌ (የመነሻ ክፍለ ከተማ) ይመደባል፣ በከተማ ደረጃ አንድ ጊዜ ብቻ ይቆጠራል።',
    districts: [
      {
        id: 'bole',
        district: 'Bole',
        eligible: 30,
        completed: 25,
        siteParticipation: 24,
        attributedPairs: 25,
        medianChange: '-0.16 s',
        transferNote: 'Includes 1 Bole → Yeka transfer improvement attributed to Bole baseline',
      },
      {
        id: 'yeka',
        district: 'Yeka',
        eligible: 22,
        completed: 20,
        siteParticipation: 21,
        attributedPairs: 19,
        medianChange: '-0.12 s',
        transferNote: 'Includes 1 Bole → Yeka transfer in actual site participation',
      },
      {
        id: 'kirkos',
        district: 'Kirkos',
        eligible: 18,
        completed: 14,
        siteParticipation: 14,
        attributedPairs: 14,
        medianChange: '-0.13 s',
      },
    ],
  },
  'cycle-2': {
    label: '2026 Cycle 2 (Jul → Dec · Next-cycle reset)',
    labelAm: '2026 ዙር 2 (ሐምሌ → ታኅሣሥ · ቀጣይ ዙር ዳግም ማስጀመር)',
    window: 'New Baseline: 2026-07-01 to 2026-08-10 · Retest: 2026-11-10 to 2026-12-15',
    citywidePairs: 62,
    citywideMedian: '-0.11 s',
    transferSummary: 'Next-cycle reset active: the Bole → Yeka transferred athlete now starts from a fresh Yeka baseline; no prior-cycle attribution carries over.',
    transferSummaryAm: 'የቀጣይ ዙር ዳግም ማስጀመር ንቁ ነው፦ ከቦሌ ወደ የካ የተዛወረው አትሌት አሁን ከአዲስ የየካ መነሻ ይጀምራል።',
    districts: [
      {
        id: 'bole',
        district: 'Bole',
        eligible: 29,
        completed: 25,
        siteParticipation: 25,
        attributedPairs: 25,
        medianChange: '-0.10 s',
      },
      {
        id: 'yeka',
        district: 'Yeka',
        eligible: 24,
        completed: 22,
        siteParticipation: 22,
        attributedPairs: 22,
        medianChange: '-0.13 s',
        transferNote: 'Reset: transferred athlete now attributed to Yeka new-cycle baseline',
      },
      {
        id: 'kirkos',
        district: 'Kirkos',
        eligible: 18,
        completed: 15,
        siteParticipation: 15,
        attributedPairs: 15,
        medianChange: '-0.09 s',
      },
    ],
  },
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
  const [cycle, setCycle] = useState<CycleId>('cycle-1')
  const [selectedDistrict, setSelectedDistrict] = useState<string>('bole')
  const [liveDistricts, setLiveDistricts] = useState<DistrictMetric[] | null>(null)

  useEffect(() => {
    if (!api) return
    let active = true
    void api.rpc('programme_snapshot_command', {
      payload: {
        operation: 'get_snapshot',
        organization_id: target.organization_id,
        ...(squadScoped && target.branch_id ? { branch_id: target.branch_id } : {}),
        ...(squadScoped && target.team_id ? { team_id: target.team_id } : {}),
        snapshot_id: cycle === 'cycle-1' ? '00000000-0000-0000-0000-000000000101' : '00000000-0000-0000-0000-000000000102'
      }
    }).then(res => {
      if (!active || res.error || !res.data || typeof res.data !== 'object') return
      const d = res.data as { districts?: DistrictMetric[]; rows?: DistrictMetric[] }
      if (Array.isArray(d.districts)) setLiveDistricts(d.districts)
      else if (Array.isArray(d.rows)) setLiveDistricts(d.rows)
    })
    return () => { active = false }
  }, [api, target.organization_id, target.branch_id, target.team_id, squadScoped, cycle])

  const activeCycle = cycles[cycle]
  const rawDistricts = liveDistricts !== null ? liveDistricts : activeCycle.districts
  const districts = squadScoped ? rawDistricts.slice(0, 1) : rawDistricts
  const currentDistrict = districts.find(d => d.id === selectedDistrict) ?? districts[0]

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
    <div className="segmented" role="group" aria-label={t('Reporting window', 'የሪፖርት ጊዜ')} style={{ marginBottom: '1rem' }}>
      {(['cycle-1', 'cycle-2'] as CycleId[]).map(id => (
        <button key={id} type="button" aria-pressed={cycle === id} onClick={() => setCycle(id)}>
          {cycle === id && <motion.span layoutId="rep-cycle-thumb" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} className="segmented-thumb" aria-hidden="true" />}
          {am ? cycles[id].labelAm : cycles[id].label}
        </button>
      ))}
    </div>

    <div className="split-layout">
      <section className="panel">
        <div className="row-card-head">
          <h2>{t('District coverage & paired change', 'የክፍለ ከተማ ሽፋን እና የተጣመረ ለውጥ')}</h2>
          <span className="pill"><BarChart3 aria-hidden="true"/> 20m Sprint · Electronic gate</span>
        </div>
        <p>{activeCycle.window}</p>

        <div className="callout">
          <ArrowRightLeft aria-hidden="true"/> {am ? activeCycle.transferSummaryAm : activeCycle.transferSummary}
        </div>

        <div className="setup-step">
          <h3>{t('Citywide aggregate (computed from individual pairs)', 'ከተማ አቀፍ ድምር (ከግል ጥንዶች የተሰላ)')}</h3>
          <div className="row-card">
            <div className="row-card-head">
              <strong>{t('Citywide median change', 'ከተማ አቀፍ መካከለኛ ለውጥ')}: {activeCycle.citywideMedian}</strong>
              <span className="pill pill-accent">{t(`${activeCycle.citywidePairs} individual pairs`, `${activeCycle.citywidePairs} የግል ጥንዶች`)}</span>
            </div>
            <p>{t('Computed directly from individual valid pairs (one citywide pair per athlete and test), never from averaging district medians.', 'በቀጥታ ከግል ትክክለኛ ጥንዶች የተሰላ (ለእያንዳንዱ አትሌት እና ሙከራ አንድ ከተማ አቀፍ ጥንድ)፤ የክፍለ ከተማ መካከለኛዎችን በማማከል አይደለም።')}</p>
          </div>
        </div>

        {!districts.length ? (
          <p className="chart-empty">{t('No live district snapshot rows recorded for this window yet.', 'ለዚህ የሪፖርት ጊዜ የክፍለ ከተማ መረጃ ገና አልተመዘገበም።')}</p>
        ) : districts.map(d => {
          const coverage = Math.round((d.completed / d.eligible) * 100)
          const gap = d.eligible - d.completed
          return (
            <article className="row-card" key={d.id}>
              <div className="row-card-head">
                <strong>{d.district}</strong>
                <span className={selectedDistrict === d.id ? 'pill pill-accent' : 'pill'}>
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
            <AlertTriangle aria-hidden="true"/> {t('2 handheld stopwatch submissions excluded from comparable government pairs. Follow-up directed to Organization Administrator without exposing individual results.', '2 በእጅ ሰዓት የተመዘገቡ ውጤቶች ከተነጻጻሪ የመንግሥት ጥንዶች ተገለዋል። የግል ውጤቶችን ሳያጋልጥ ለድርጅት አስተዳዳሪ ክትትል ተልኳል።')}
          </div>
        </div>
      </section>
    </div>
    </>
    )}
  </>
}
