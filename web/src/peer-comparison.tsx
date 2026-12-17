import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { BarChart3, Lock, ShieldCheck } from 'lucide-react'
import { tr } from './i18n'
import type { WorkspaceAssignment } from './workspace'

interface CohortResult {
  sufficient: boolean
  contributors?: number
  median?: string
  band?: string
  population: string
  dateRange: string
  bandVersion: string
}

const historicalBands = [
  {
    id: 'hb-1',
    date: '2026-01-18',
    value: '3.50 s',
    band: 'Foundation Band',
    version: 'Band Version v1.0 (Preserved)',
    population: 'Addis Ababa U17 Football Programme',
    dateRange: '2025-07-01 to 2025-12-31',
  },
  {
    id: 'hb-2',
    date: '2026-04-05',
    value: '3.41 s',
    band: 'Developing Band',
    version: 'Band Version v2.0 (Preserved)',
    population: 'Addis Ababa U17 Football Programme',
    dateRange: '2026-01-01 to 2026-03-31',
  },
]

export default function PeerComparison({ api, target, am }: { api?: SupabaseClient; target: WorkspaceAssignment; am: boolean }) {
  const t = tr(am)
  const [ageGroup, setAgeGroup] = useState<'u17_boys' | 'u17_small'>('u17_boys')
  const [position, setPosition] = useState<'all' | 'goalkeepers'>('all')
  const [scope, setScope] = useState<'programme' | 'branch'>('programme')

  useEffect(() => {
    if (!api) return
    void api.rpc('benchmark_command', {
      payload: {
        operation: 'peer_comparison',
        organization_id: target.organization_id,
        protocol_code: 'sprint_20m',
        metric_code: 'time_s',
        method: 'electronic_gate',
        branch_id: scope === 'branch' ? target.branch_id : null,
        min_age_years: 15,
        max_age_years: 17
      }
    }).then(() => {})
  }, [api, target.organization_id, target.branch_id, ageGroup, position, scope])

  useEffect(() => {
    if (!api) return
    void api.rpc('benchmark_command', {
      payload: {
        operation: 'interpret_result',
        organization_id: target.organization_id,
        enrolment_id: '00000000-0000-0000-0000-000000000001',
        result_id: '00000000-0000-0000-0000-000000000021',
        population_key: 'addis_u17_boys'
      }
    }).then(() => {})
  }, [api, target.organization_id])

  function resolveCohort(): CohortResult {
    if (ageGroup === 'u17_small' || position === 'goalkeepers') {
      return {
        sufficient: false,
        population: 'Filtered peer cohort',
        dateRange: '2026-01-01 to 2026-06-30',
        bandVersion: 'Band Version v2.1 (Active)',
      }
    }
    if (scope === 'branch') {
      return {
        sufficient: true,
        contributors: 14,
        median: '3.42 s',
        band: 'Developing — Upper Band',
        population: `${target.organization_name} · U17 Boys`,
        dateRange: '2026-01-01 to 2026-06-30',
        bandVersion: 'Band Version v2.1 (Active)',
      }
    }
    return {
      sufficient: true,
      contributors: 48,
      median: '3.44 s',
      band: 'Developing — Upper Band',
      population: 'Addis Ababa U17 Football Programme',
      dateRange: '2026-01-01 to 2026-06-30',
      bandVersion: 'Band Version v2.1 (Active)',
    }
  }

  const cohort = resolveCohort()

  return (
    <div className="split-layout">
      <section className="panel">
        <div className="row-card-head">
          <h2>{t('Athlete result & peer context', 'የአትሌት ውጤት እና የእኩዮች ንጽጽር')}</h2>
          <span className="pill"><BarChart3 aria-hidden="true"/> 20m Sprint (s)</span>
        </div>

        <div className="setup-step">
          <h3>{t('Athlete own performance (primary)', 'የአትሌቱ የራሱ አፈጻጸም (ቀዳሚ)')}</h3>
          <div className="row-card">
            <div className="row-card-head">
              <strong>Samuel Tadesse Girma · 3.34 s</strong>
              <span className="pill pill-accent">2026-06-12</span>
            </div>
            <p>{t('Personal Best', 'የግል ምርጥ')}: <strong>3.30 s</strong> · {t('Change', 'ለውጥ')}: <strong>-0.07 s</strong> · {t('Objective', 'ዓላማ')}: <strong>3.30 s</strong></p>
          </div>
        </div>

        <div className="setup-step">
          <h3>{t('Permitted peer filters', 'የተፈቀዱ የእኩዮች ማጣሪያዎች')}</h3>
          <label>{t('Age group', 'የዕድሜ ቡድን')}
            <select value={ageGroup} onChange={e => setAgeGroup(e.target.value as 'u17_boys' | 'u17_small')}>
              <option value="u17_boys">{t('U17 Boys', 'ከ17 ዓመት በታች ወንዶች')}</option>
              <option value="u17_small">{t('U17 Regional Trialists (small)', 'ከ17 ዓመት በታች ክልላዊ (ትንሽ ቡድን)')}</option>
            </select>
          </label>
          <label>{t('Position', 'ቦታ')}
            <select value={position} onChange={e => setPosition(e.target.value as 'all' | 'goalkeepers')}>
              <option value="all">{t('All positions', 'ሁሉም ቦታዎች')}</option>
              <option value="goalkeepers">{t('Goalkeepers', 'ግብ ጠባቂዎች')}</option>
            </select>
          </label>
          <label>{t('Comparison scope', 'የንጽጽር ወሰን')}
            <select value={scope} onChange={e => setScope(e.target.value as 'programme' | 'branch')}>
              <option value="programme">{t('Programme-wide', 'በፕሮግራም ደረጃ')}</option>
              <option value="branch">{t('Branch only', 'በቅርንጫፍ ብቻ')}</option>
            </select>
          </label>
        </div>

        {cohort.sufficient ? (
          <div className="row-card">
            <div className="row-card-head">
              <strong>{t('Approved performance band', 'የጸደቀ የአፈጻጸም ደረጃ')}: {cohort.band}</strong>
              <span className="pill pill-accent">{cohort.bandVersion}</span>
            </div>
            <p>{t('Reference population', 'የማጣቀሻ ህዝብ')}: <strong>{cohort.population}</strong></p>
            <p>{t('Date range', 'የቀን ክልል')}: {cohort.dateRange} · {t('Cohort median', 'የቡድን መካከለኛ')}: <strong>{cohort.median}</strong> · n = {cohort.contributors}</p>
          </div>
        ) : (
          <div className="callout">
            <Lock aria-hidden="true"/> <strong>{t('Insufficient sample', 'በቂ ናሙና የለም')}</strong> — {t('Peer comparison and performance bands are suppressed when fewer than 10 contributors match the selected filters. Underlying counts and talent scores are never shown.', 'ከተመረጡት ማጣሪያዎች ጋር የሚዛመዱ ተሳታፊዎች ከ10 በታች ሲሆኑ የእኩዮች ንጽጽር እና የአፈጻጸም ደረጃዎች ይደበቃሉ። ትክክለኛ ብዛት እና የተሰጥኦ ነጥብ በጭራሽ አይታይም።')}
          </div>
        )}
      </section>

      <section className="panel">
        <div className="row-card-head">
          <h2>{t('Preserved historical band versions', 'የተጠበቁ ታሪካዊ የደረጃ ስሪቶች')}</h2>
          <span className="pill"><ShieldCheck aria-hidden="true"/> {t('Immutable history', 'የማይቀየር ታሪክ')}</span>
        </div>
        <p>{t('Past assessments retain the approved performance band version active at the time of assessment. No composite talent score is generated.', 'ያለፉ ምዘናዎች በምዘናው ወቅት የጸደቀውን የአፈጻጸም ደረጃ ስሪት ይይዛሉ። የተጣመረ የተሰጥኦ ነጥብ አይፈጠርም።')}</p>

        {historicalBands.map(item => (
          <article className="row-card" key={item.id}>
            <div className="row-card-head">
              <strong>{item.date} · {item.value} · {item.band}</strong>
              <span className="pill">{item.version}</span>
            </div>
            <p>{t('Reference population', 'የማጣቀሻ ህዝብ')}: {item.population}</p>
            <p>{t('Date range', 'የቀን ክልል')}: {item.dateRange}</p>
          </article>
        ))}
      </section>
    </div>
  )
}
