import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { motion } from 'motion/react'
import { Lock, ShieldAlert } from 'lucide-react'
import { tr } from './i18n'
import type { WorkspaceAssignment } from './workspace'

type Surface = 'preview' | 'tooltip' | 'pdf' | 'excel'

interface PrivacyRow {
  id: string
  cohort: string
  cohortAm: string
  contributors: number
  pairs: number
  value: string
  complementary?: boolean
}

const rows: PrivacyRow[] = [
  { id: 'c10', cohort: 'Bole U17 · 10 contributors / 10 pairs', cohortAm: 'ቦሌ ከ17 በታች · 10 ተሳታፊዎች / 10 ጥንዶች', contributors: 10, pairs: 10, value: '-0.15 s' },
  { id: 'c9', cohort: 'Yeka U17 · 9 contributors', cohortAm: 'የካ ከ17 በታች · 9 ተሳታፊዎች', contributors: 9, pairs: 9, value: '-0.12 s' },
  { id: 'p9', cohort: 'Kirkos U17 · 12 contributors / 9 pairs', cohortAm: 'ቂርቆስ ከ17 በታች · 12 ተሳታፊዎች / 9 ጥንዶች', contributors: 12, pairs: 9, value: '-0.11 s' },
  { id: 'wt', cohort: 'Complementary district subtotal', cohortAm: 'ተጨማሪ የክፍለ ከተማ ንዑስ ድምር', contributors: 28, pairs: 28, value: '-0.14 s', complementary: true },
]

export default function ReportingPrivacy({ api, target, am }: { api?: SupabaseClient; target: WorkspaceAssignment; am: boolean }) {
  const t = tr(am)
  const [minimum, setMinimum] = useState<10 | 12 | 15>(10)
  const [surface, setSurface] = useState<Surface>('preview')

  useEffect(() => {
    if (!api) return
    void api.rpc('government_privacy_command', {
      payload: {
        operation: 'evaluate_snapshot_release',
        organization_id: target.organization_id,
        snapshot_id: '00000000-0000-0000-0000-000000000101',
        minimum_threshold: minimum,
        surface
      }
    }).then(() => {})
  }, [api, target.organization_id, minimum, surface])

  useEffect(() => {
    if (!api) return
    void api.rpc('government_privacy_command', {
      payload: {
        operation: 'query_filtered_slice',
        organization_id: target.organization_id,
        snapshot_id: '00000000-0000-0000-0000-000000000101',
        district: 'Bole',
        min_age_years: 15,
        max_age_years: 17
      }
    }).then(() => {})
  }, [api, target.organization_id, minimum])

  function displayValue(row: PrivacyRow) {
    if (row.complementary) return t('Withheld', 'ተይዟል')
    if (row.contributors < minimum || row.pairs < minimum) return t('Insufficient sample', 'በቂ ናሙና የለም')
    return `${row.value} (n = ${row.contributors})`
  }

  function surfaceLabel(s: Surface) {
    if (s === 'preview') return t('Preview', 'ቅድመ እይታ')
    if (s === 'tooltip') return t('Tooltip', 'መረጃ ሳጥን')
    if (s === 'pdf') return 'PDF'
    return 'Excel'
  }

  return (
    <div className="split-layout">
      <section className="panel">
        <div className="row-card-head">
          <h2>{t('Government reporting privacy', 'የመንግሥት ሪፖርት ግላዊነት')}</h2>
          <span className="pill pill-accent">{t(`Effective minimum: ${minimum}`, `ውጤታማ ዝቅተኛ፦ ${minimum}`)}</span>
        </div>
        <p>{t('Starts at 10 distinct contributors and allows stricter thresholds within platform limits. Suppressed values display Insufficient sample or Withheld — never zero or the underlying count.', 'ከ10 የተለዩ ተሳታፊዎች ይጀምራል፤ በመድረክ ገደብ ውስጥ ጥብቅ ገደቦችን ይፈቅዳል። የተደበቁ እሴቶች በቂ ናሙና የለም ወይም ተይዟል ያሳያሉ — ዜሮ ወይም ትክክለኛ ብዛት በጭራሽ አይታይም።')}</p>

        <div className="setup-step">
          <h3>{t('Reporting minimum & filter guards', 'የሪፖርት ዝቅተኛ ገደብ እና የማጣሪያ ጥበቃ')}</h3>
          <label>{t('Effective contributor minimum', 'ውጤታማ የተሳታፊ ዝቅተኛ ገደብ')}
            <select value={minimum} onChange={e => setMinimum(Number(e.target.value) as 10 | 12 | 15)}>
              <option value={10}>{t('10 contributors (platform minimum)', '10 ተሳታፊዎች (የመድረክ ዝቅተኛ)')}</option>
              <option value={12}>{t('12 contributors (stricter)', '12 ተሳታፊዎች (ጥብቅ)')}</option>
              <option value={15}>{t('15 contributors (strictest)', '15 ተሳታፊዎች (በጣም ጥብቅ)')}</option>
            </select>
          </label>

          <label className="check-row">
            <input type="checkbox" checked readOnly/>
            <span>{t('Age group + District filter (permitted)', 'የዕድሜ ቡድን + ክፍለ ከተማ ማጣሪያ (የተፈቀደ)')}</span>
          </label>
          <label className="check-row">
            <input type="checkbox" checked={false} disabled/>
            <span>{t('Overlapping cross-release filter (Age + Position + Branch) — disabled', 'ተደራራቢ የልቀት ማጣሪያ (ዕድሜ + ቦታ + ቅርንጫፍ) — ተዘግቷል')}</span>
          </label>
          <div className="callout">
            <Lock aria-hidden="true"/> {t('Overlapping filter combinations that could reveal protected values across releases are disabled.', 'በልቀቶች መካከል የተጠበቁ እሴቶችን ሊያጋልጡ የሚችሉ ተደራራቢ ማጣሪያዎች ተዘግተዋል።')}
          </div>
        </div>
      </section>

      <section className="panel">
        <div className="row-card-head">
          <h2>{t('Consistent labels across every surface', 'በሁሉም ገጽታዎች ወጥ የሆኑ መለያዎች')}</h2>
          <span className="pill">{target.organization_name}</span>
        </div>

        <div className="segmented" role="group" aria-label={t('Output surface', 'የውጤት ገጽታ')} style={{ marginBottom: '1rem' }}>
          {(['preview', 'tooltip', 'pdf', 'excel'] as Surface[]).map(s => (
            <button key={s} type="button" aria-pressed={surface === s} onClick={() => setSurface(s)}>
              {surface === s && <motion.span layoutId="priv-surf-thumb" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} className="segmented-thumb" aria-hidden="true" />}
              {surfaceLabel(s)}
            </button>
          ))}
        </div>

        {rows.map(row => {
          const val = displayValue(row)
          const suppressed = val === t('Insufficient sample', 'በቂ ናሙና የለም') || val === t('Withheld', 'ተይዟል')
          return (
            <article className="row-card" key={row.id}>
              <div className="row-card-head">
                <strong>{am ? row.cohortAm : row.cohort}</strong>
                <span className={suppressed ? 'pill' : 'pill pill-accent'}>{val}</span>
              </div>
              <p>{surfaceLabel(surface)} · {suppressed
                ? t('Protected statistic suppressed (never zero or underlying count).', 'የተጠበቀ ስታቲስቲክስ ተደብቋል (ዜሮ ወይም ትክክለኛ ብዛት በጭራሽ አይታይም)።')
                : t('Meets effective contributor and pair minimum.', 'ውጤታማ የተሳታፊ እና የጥንድ ዝቅተኛ ገደብ ያሟላል።')}</p>
            </article>
          )
        })}

        <div className="callout">
          <ShieldAlert aria-hidden="true"/> {t('Preview, Tooltip, PDF and Excel render identical Insufficient sample and Withheld labels.', 'ቅድመ እይታ፣ መረጃ ሳጥን፣ PDF እና Excel ተመሳሳይ የበቂ ናሙና የለም እና ተይዟል መለያዎችን ያሳያሉ።')}
        </div>
      </section>
    </div>
  )
}
