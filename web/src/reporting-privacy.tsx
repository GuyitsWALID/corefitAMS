import { useCallback, useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { motion } from 'motion/react'
import { Lock, RefreshCw, ShieldAlert } from 'lucide-react'
import { humanizeError, tr } from './i18n'
import type { WorkspaceAssignment } from './workspace'

type Surface = 'preview' | 'tooltip' | 'pdf' | 'excel'

interface PrivacyRow {
  id: string
  cohort: string
  cohortAm?: string
  contributors: number
  pairs: number
  value: string
  complementary?: boolean
  suppressed?: boolean
  label?: string
}

function asString(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : v == null ? fallback : String(v)
}

function asNumber(v: unknown, fallback = 0): number {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : fallback
}

export default function ReportingPrivacy({ api, target, am }: { api?: SupabaseClient; target: WorkspaceAssignment; am: boolean }) {
  const t = tr(am)
  const [minimum, setMinimum] = useState<10 | 12 | 15>(10)
  const [allowedThresholds, setAllowedThresholds] = useState<Array<10 | 12 | 15>>([10, 12, 15])
  const [surface, setSurface] = useState<Surface>('preview')
  const [rows, setRows] = useState<PrivacyRow[]>([])
  const [loading, setLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')

  const loadPrivacy = useCallback(async () => {
    if (!api) {
      setRows([])
      setLoading(false)
      return
    }
    setLoading(true)
    setErrorMsg('')
    try {
      const [policyRes, evalRes] = await Promise.all([
        api.rpc('government_privacy_command', {
          payload: { operation: 'get_policy' }
        }),
        api.rpc('government_privacy_command', {
          payload: {
            operation: 'evaluate_snapshot_release',
            organization_id: target.organization_id,
            minimum_threshold: minimum,
            surface,
          }
        }),
      ])

      if (!policyRes.error && policyRes.data && typeof policyRes.data === 'object') {
        const pd = policyRes.data as { allowed_thresholds?: unknown[] }
        if (Array.isArray(pd.allowed_thresholds)) {
          const valid = pd.allowed_thresholds.filter((n): n is 10 | 12 | 15 => n === 10 || n === 12 || n === 15)
          if (valid.length > 0) setAllowedThresholds(valid)
        }
      }

      if (evalRes.error) {
        setErrorMsg(humanizeError(evalRes.error, am, t('Unable to evaluate privacy suppression.', 'የግላዊነት መደበቅን መገምገም አልተቻለም።')))
        setRows([])
        return
      }
      const ed = (evalRes.data && typeof evalRes.data === 'object' ? evalRes.data : {}) as Record<string, unknown>
      const rawRows = Array.isArray(ed.rows) ? ed.rows as Record<string, unknown>[] : []
      setRows(rawRows.map((r, idx) => ({
        id: asString(r.id, `row-${idx}`),
        cohort: asString(r.cohort, 'Cohort'),
        cohortAm: r.cohortAm ? asString(r.cohortAm) : (r.cohort_am ? asString(r.cohort_am) : undefined),
        contributors: asNumber(r.contributors, 0),
        pairs: asNumber(r.pairs, 0),
        value: asString(r.value, '—'),
        complementary: r.complementary === true,
        suppressed: r.suppressed === true,
        label: r.label ? asString(r.label) : undefined,
      })))
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('Unable to evaluate privacy suppression.', 'የግላዊነት መደበቅን መገምገም አልተቻለም።'))
    } finally {
      setLoading(false)
    }
  }, [api, target.organization_id, minimum, surface, am])

  useEffect(() => {
    void loadPrivacy()
  }, [loadPrivacy])

  function displayValue(row: PrivacyRow) {
    if (row.complementary) return t('Withheld', 'ተይዟል')
    if (row.suppressed || row.contributors < minimum || row.pairs < minimum) return t('Insufficient sample', 'በቂ ናሙና የለም')
    return `${row.value} (n = ${row.contributors})`
  }

  function surfaceLabel(s: Surface) {
    if (s === 'preview') return t('Preview', 'ቅድመ እይታ')
    if (s === 'tooltip') return t('Tooltip', 'መረጃ ሳጥን')
    if (s === 'pdf') return 'PDF'
    return 'Excel'
  }

  return (
    <div className="stack-col">
      <section className="panel">
        <div className="row-card-head">
          <h2>{t('Government reporting privacy', 'የመንግሥት ሪፖርት ግላዊነት')}</h2>
          <span className="pill pill-accent">{t(`Effective minimum: ${minimum}`, `ውጤታማ ዝቅተኛ፦ ${minimum}`)}</span>
        </div>
        <p>{t('Starts at 10 distinct contributors and allows stricter thresholds within platform limits. Suppressed values display Insufficient sample or Withheld — never zero or the underlying count.', 'ከ10 የተለዩ ተሳታፊዎች ይጀምራል፤ በመድረክ ገደብ ውስጥ ጥብቅ ገደቦችን ይፈቅዳል። የተደበቁ እሴቶች በቂ ናሙና የለም ወይም ተይዟል ያሳያሉ — ዜሮ ወይም ትክክለኛ ብዛት በጭራሽ አይታይም።')}</p>

        {errorMsg && (
          <div className="callout" role="alert">
            <span>{errorMsg}</span>
            <button type="button" className="secondary" onClick={() => void loadPrivacy()} style={{ marginLeft: '0.75rem' }}>
              <RefreshCw aria-hidden="true"/> {t('Retry', 'እንደገና ሞክር')}
            </button>
          </div>
        )}

        <div className="setup-step">
          <h3>{t('Reporting minimum & filter guards', 'የሪፖርት ዝቅተኛ ገደብ እና የማጣሪያ ጥበቃ')}</h3>
          <label>{t('Effective contributor minimum', 'ውጤታማ የተሳታፊ ዝቅተኛ ገደብ')}
            <select value={minimum} onChange={e => setMinimum(Number(e.target.value) as 10 | 12 | 15)}>
              {allowedThresholds.map(val => (
                <option key={val} value={val}>
                  {val === 10
                    ? t('10 contributors (platform minimum)', '10 ተሳታፊዎች (የመድረክ ዝቅተኛ)')
                    : val === 12
                      ? t('12 contributors (stricter)', '12 ተሳታፊዎች (ጥብቅ)')
                      : t('15 contributors (strictest)', '15 ተሳታፊዎች (በጣም ጥብቅ)')}
                </option>
              ))}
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

        {loading && rows.length === 0 ? (
          <p role="status">{t('Evaluating disclosure suppression rules…', 'የግላዊነት መደበቅ ሕጎች በመገምገም ላይ…')}</p>
        ) : rows.length === 0 ? (
          <div className="callout">
            {t('No snapshot cohorts available to evaluate suppression yet.', 'መደበቅን ለመገምገም እስካሁን ምንም የቅጽበታዊ ሪፖርት ቡድን የለም።')}
          </div>
        ) : rows.map(row => {
          const val = displayValue(row)
          const suppressed = val === t('Insufficient sample', 'በቂ ናሙና የለም') || val === t('Withheld', 'ተይዟል')
          return (
            <article className="row-card" key={row.id}>
              <div className="row-card-head">
                <strong>{am && row.cohortAm ? row.cohortAm : row.cohort}</strong>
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
