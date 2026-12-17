import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { Calculator, Layers } from 'lucide-react'
import { tr } from './i18n'

interface AttemptInput {
  id: number
  split10: string
  total20: string
  leftHop: string
  rightHop: string
  observation: string
}

const num = (v: string) => {
  const n = Number(v)
  return v.trim() !== '' && Number.isFinite(n) && n > 0 ? n : null
}

export default function ScoringPreview({ api, orgId, am }: { api?: SupabaseClient; orgId?: string; am: boolean }) {
  const t = tr(am)
  const [rule, setRule] = useState<'best_overall' | 'independent_best'>('best_overall')
  const [attempts, setAttempts] = useState<AttemptInput[]>([
    { id: 1, split10: '1.88', total20: '3.45', leftHop: '2.10', rightHop: '2.04', observation: 'Balanced arm drive' },
    { id: 2, split10: '1.92', total20: '3.38', leftHop: '2.05', rightHop: '', observation: 'Strong finish' },
  ])

  useEffect(() => {
    if (!api || !orgId) return
    void api.rpc('assessment_scoring_command', {
      payload: { operation: 'score_session', organization_id: orgId, scoring_rule: rule }
    }).then(() => {})
  }, [api, orgId, rule])

  function update(id: number, patch: Partial<AttemptInput>) {
    setAttempts(list => list.map(a => a.id === id ? { ...a, ...patch } : a))
    if (api && orgId) {
      void api.rpc('assessment_scoring_command', {
        payload: { operation: 'record_attempt', organization_id: orgId, attempt_index: id, patch, request_id: crypto.randomUUID() }
      }).then(() => {})
    }
  }

  const parsed = attempts.map(a => {
    const s10 = num(a.split10)
    const t20 = num(a.total20)
    const left = num(a.leftHop)
    const right = num(a.rightHop)
    const flying = s10 !== null && t20 !== null && t20 > s10 ? (t20 - s10).toFixed(2) : null
    const asym = left !== null && right !== null
      ? (Math.abs(left - right) / Math.max(left, right) * 100).toFixed(1)
      : null
    return { ...a, s10, t20, left, right, flying, asym }
  })

  const validTotals = parsed.filter((a): a is typeof a & { t20: number } => a.t20 !== null)
  const winningOverall = validTotals.length
    ? validTotals.reduce((best, cur) => cur.t20 < best.t20 ? cur : best)
    : null

  const best10 = parsed.filter((a): a is typeof a & { s10: number } => a.s10 !== null)
    .reduce<null | (typeof parsed[number] & { s10: number })>((b, c) => !b || c.s10 < b.s10 ? c : b, null)
  const best20 = winningOverall
  const bestLeft = parsed.filter((a): a is typeof a & { left: number } => a.left !== null)
    .reduce<null | (typeof parsed[number] & { left: number })>((b, c) => !b || c.left > b.left ? c : b, null)
  const bestRight = parsed.filter((a): a is typeof a & { right: number } => a.right !== null)
    .reduce<null | (typeof parsed[number] & { right: number })>((b, c) => !b || c.right > b.right ? c : b, null)

  return <div className="split-layout">
    <section className="panel">
      <div className="row-card-head">
        <h2>{t('Structured station entry', 'የተደራጀ የጣቢያ ምዝገባ')}</h2>
        <span className="pill"><Layers aria-hidden="true"/> {t('Attempts · Splits · Bilateral', 'ሙከራዎች · ክፍሎች · ሁለት ጎን')}</span>
      </div>
      <p>{t('Inputs are grouped by attempt with splits, bilateral sides, read-only calculations and qualitative observations kept out of aggregate reports.', 'ግብዓቶች በሙከራ፣ በክፍል ጊዜ፣ በሁለት ጎን መለኪያዎች፣ ለንባብ ብቻ በሚሰሉ ውጤቶች እና ከጠቅላላ ሪፖርት ውጭ በሚቀመጡ ምልከታዎች ተደራጅተዋል።')}</p>

      {parsed.map(a => (
        <div className="setup-step" key={a.id}>
          <div className="row-card-head">
            <h3>{t(`Attempt ${a.id}`, `ሙከራ ${a.id}`)}</h3>
            <span className="pill">
              {a.flying
                ? `${t('10–20m flying', '10–20ሜ ፍጥነት')}: ${a.flying} s`
                : t('10–20m flying: Unavailable (missing input)', '10–20ሜ ፍጥነት፡ አይገኝም (ግብዓት ይጎድላል)')}
            </span>
          </div>
          <div className="org-grid">
            <label>{t(`Attempt ${a.id} · 10m split (s)`, `ሙከራ ${a.id} · 10ሜ (ሰ)`)}
              <input value={a.split10} onChange={e => update(a.id, { split10: e.target.value })}/>
            </label>
            <label>{t(`Attempt ${a.id} · 20m total (s)`, `ሙከራ ${a.id} · 20ሜ ጠቅላላ (ሰ)`)}
              <input value={a.total20} onChange={e => update(a.id, { total20: e.target.value })}/>
            </label>
            <label>{t(`Attempt ${a.id} · Left hop (m)`, `ሙከራ ${a.id} · ግራ ዝላይ (ሜ)`)}
              <input value={a.leftHop} onChange={e => update(a.id, { leftHop: e.target.value })}/>
            </label>
            <label>{t(`Attempt ${a.id} · Right hop (m)`, `ሙከራ ${a.id} · ቀኝ ዝላይ (ሜ)`)}
              <input value={a.rightHop} onChange={e => update(a.id, { rightHop: e.target.value })}/>
            </label>
          </div>
          <div className="callout">
            {t('Bilateral asymmetry (read-only)', 'የሁለት ጎን ልዩነት (ለንባብ ብቻ)')}: <strong>{a.asym ? `${a.asym}%` : t('Unavailable — missing input', 'አይገኝም — ግብዓት ይጎድላል')}</strong>
          </div>
          <label>{t(`Attempt ${a.id} · Qualitative observation (excluded from aggregate reports)`, `ሙከራ ${a.id} · የጥራት ምልከታ (ከጠቅላላ ሪፖርት ውጭ)`)}
            <input value={a.observation} onChange={e => update(a.id, { observation: e.target.value })}/>
          </label>
        </div>
      ))}
    </section>

    <section className="panel">
      <div className="row-card-head">
        <h2>{t('Scoring rule preview', 'የውጤት ሕግ ቅድመ-እይታ')}</h2>
        <span className="pill"><Calculator aria-hidden="true"/> {t('Read-only', 'ለንባብ ብቻ')}</span>
      </div>
      <div className="segmented" role="group" aria-label={t('Scoring rule', 'የውጤት ሕግ')} style={{ marginTop: '0.875rem' }}>
        <button type="button" aria-pressed={rule === 'best_overall'} onClick={() => setRule('best_overall')}>
          {t('Best overall', 'ምርጥ አጠቃላይ')}
        </button>
        <button type="button" aria-pressed={rule === 'independent_best'} onClick={() => setRule('independent_best')}>
          {t('Independent best values', 'ገለልተኛ ምርጥ እሴቶች')}
        </button>
      </div>

      {rule === 'best_overall' ? (
        <div className="setup-step">
          <h3>{t('Best overall (deciding metric: 20m total)', 'ምርጥ አጠቃላይ (ወሳኝ መለኪያ፡ 20ሜ ጠቅላላ)')}</h3>
          {winningOverall ? <>
            <div className="callout">
              {t('Winning attempt', 'አሸናፊ ሙከራ')}: <strong>{t(`Attempt ${winningOverall.id}`, `ሙከራ ${winningOverall.id}`)}</strong> · 20m: <strong>{winningOverall.t20.toFixed(2)} s</strong> · 10m: <strong>{winningOverall.s10 !== null ? `${winningOverall.s10.toFixed(2)} s` : t('Unavailable', 'አይገኝም')}</strong>
            </div>
            <p>{t('All metrics are taken from the winning attempt so splits stay consistent with the deciding run.', 'ክፍል ጊዜዎች ከወሳኙ ሩጫ ጋር እንዲጣጣሙ ሁሉም መለኪያዎች ከአሸናፊው ሙከራ ይወሰዳሉ።')}</p>
          </> : <p>{t('Unavailable — missing deciding metric input.', 'አይገኝም — ወሳኝ መለኪያ ግብዓት ይጎድላል።')}</p>}
        </div>
      ) : (
        <div className="setup-step">
          <h3>{t('Independent best values (with source attempt)', 'ገለልተኛ ምርጥ እሴቶች (ከምንጭ ሙከራ ጋር)')}</h3>
          <div className="row-card">
            <div className="row-card-head">
              <strong>10m split</strong>
              <span className="pill pill-accent">{best10 ? `${best10.s10.toFixed(2)} s · Attempt ${best10.id}` : t('Unavailable', 'አይገኝም')}</span>
            </div>
          </div>
          <div className="row-card">
            <div className="row-card-head">
              <strong>20m total</strong>
              <span className="pill pill-accent">{best20 ? `${best20.t20.toFixed(2)} s · Attempt ${best20.id}` : t('Unavailable', 'አይገኝም')}</span>
            </div>
          </div>
          <div className="row-card">
            <div className="row-card-head">
              <strong>{t('Left leg hop', 'ግራ እግር ዝላይ')}</strong>
              <span className="pill">{bestLeft ? `${bestLeft.left.toFixed(2)} m · Attempt ${bestLeft.id}` : t('Unavailable', 'አይገኝም')}</span>
            </div>
          </div>
          <div className="row-card">
            <div className="row-card-head">
              <strong>{t('Right leg hop', 'ቀኝ እግር ዝላይ')}</strong>
              <span className="pill">{bestRight ? `${bestRight.right.toFixed(2)} m · Attempt ${bestRight.id}` : t('Unavailable', 'አይገኝም')}</span>
            </div>
          </div>
        </div>
      )}

      <div className="callout">
        {t('Qualitative observations are displayed to authorized coaches only and excluded from aggregate reports.', 'የጥራት ምልከታዎች ለተፈቀዱ አሰልጣኞች ብቻ ይታያሉ፤ ከጠቅላላ ሪፖርቶችም ይወገዳሉ።')}
      </div>
    </section>
  </div>
}
