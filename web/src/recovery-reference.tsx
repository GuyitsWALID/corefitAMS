import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { motion } from 'motion/react'
import { CheckCircle2, Lock, Scale } from 'lucide-react'
import { tr } from './i18n'
import type { WorkspaceAssignment } from './workspace'

type ScenarioCount = 3 | 2 | 1 | 0
type RefChoice = 'median3' | 'latest' | 'personal_best'

interface ComparableResult {
  id: string
  date: string
  value: number
  method: string
}

const allComparable: ComparableResult[] = [
  { id: 'c1', date: '2026-06-12', value: 3.34, method: 'Electronic gate' },
  { id: 'c2', date: '2026-04-05', value: 3.41, method: 'Electronic gate' },
  { id: 'c3', date: '2026-01-18', value: 3.30, method: 'Electronic gate' },
]

const incompatibleImport = {
  date: '2026-05-02',
  value: 3.19,
  method: 'Handheld stopwatch (imported · incompatible)',
}

const firstRecovery = {
  date: '2026-12-10',
  value: 3.52,
  method: 'Electronic gate (first authorized recovery assessment)',
}

export default function RecoveryReference({ api, target, am }: { api?: SupabaseClient; target: WorkspaceAssignment; am: boolean }) {
  const t = tr(am)
  const [validCount, setValidCount] = useState<ScenarioCount>(3)
  const [selected, setSelected] = useState<RefChoice>('median3')
  const [overrideReason, setOverrideReason] = useState('')
  const [confirmed, setConfirmed] = useState<{ choice: RefChoice; value: string; reason: string } | null>(null)
  const [status, setStatus] = useState('')

  useEffect(() => {
    if (!api) return
    void api.rpc('recovery_reference_command', {
      payload: {
        operation: 'suggest_reference',
        organization_id: target.organization_id,
        episode_id: '00000000-0000-0000-0000-000000000011',
        protocol_code: 'sprint_20m',
        metric_code: 'time_s',
        method: 'electronic_gate',
        higher_is_better: false
      }
    }).then(() => {})
  }, [api, target.organization_id, validCount])

  const qualifying = allComparable.slice(0, validCount)
  const latest = qualifying[0] ?? null
  const personalBest = qualifying.length > 0
    ? qualifying.reduce((best, r) => r.value < best.value ? r : best, qualifying[0])
    : null
  const median3 = qualifying.length === 3
    ? [...qualifying].sort((a, b) => a.value - b.value)[1]
    : null

  const recommendedChoice: RefChoice | null = median3 ? 'median3' : latest ? 'latest' : null

  function switchScenario(count: ScenarioCount) {
    setValidCount(count)
    setConfirmed(null)
    setOverrideReason('')
    setStatus('')
    setSelected(count === 3 ? 'median3' : 'latest')
  }

  function choiceValue(c: RefChoice): string {
    if (c === 'median3' && median3) return `${median3.value.toFixed(2)} s`
    if (c === 'latest' && latest) return `${latest.value.toFixed(2)} s`
    if (c === 'personal_best' && personalBest) return `${personalBest.value.toFixed(2)} s`
    return t('Unavailable', 'አይገኝም')
  }

  function choiceLabel(c: RefChoice): string {
    if (c === 'median3') return t('Median of 3 most recent comparable', 'የቅርብ 3 ተነጻጻሪ ውጤቶች መካከለኛ')
    if (c === 'latest') return t('Latest valid comparable', 'የቅርብ ጊዜ ትክክለኛ ተነጻጻሪ')
    return t('Personal Best (comparable)', 'የግል ምርጥ (ተነጻጻሪ)')
  }

  function confirmReference() {
    if (!recommendedChoice) return
    const isOverride = selected !== recommendedChoice
    if (isOverride && !overrideReason.trim()) {
      setStatus(t('Override reason is required when selecting a non-recommended pre-injury reference.', 'የማይመከር የቅድመ-ጉዳት ማጣቀሻ ሲመረጥ የመቀየሪያ ምክንያት ያስፈልጋል።'))
      return
    }
    const val = choiceValue(selected)
    setConfirmed({
      choice: selected,
      value: val,
      reason: isOverride ? overrideReason.trim() : t('Confirmed recommended reference', 'የተመከረው ማጣቀሻ ተረጋግጧል'),
    })
    setStatus(isOverride
      ? t(`Confirmed alternative reference (${val}) with override reason. Personal Best remains visible.`, `አማራጭ ማጣቀሻ (${val}) ከምክንያት ጋር ተረጋግጧል። የግል ምርጥ እንደታየ ይቆያል።`)
      : t(`Confirmed recommended reference (${val}). Personal Best remains visible.`, `የተመከረው ማጣቀሻ (${val}) ተረጋግጧል። የግል ምርጥ እንደታየ ይቆያል።`))
    if (api) {
      void api.rpc('recovery_reference_command', {
        payload: {
          operation: 'confirm_reference',
          organization_id: target.organization_id,
          episode_id: '00000000-0000-0000-0000-000000000011',
          protocol_code: 'sprint_20m',
          metric_code: 'time_s',
          method: 'electronic_gate',
          selected_type: selected === 'median3' ? 'median' : selected === 'personal_best' ? 'best' : 'latest',
          override_reason: isOverride ? overrideReason.trim() : null,
          request_id: crypto.randomUUID()
        }
      }).then(() => {})
    }
  }

  return <>
    <div className="segmented" role="group" aria-label={t('Comparable pre-injury result count', 'ተነጻጻሪ የቅድመ-ጉዳት ውጤት ብዛት')} style={{ marginBottom: '1rem' }}>
      {([3, 2, 1, 0] as ScenarioCount[]).map(n => (
        <button key={n} type="button" aria-pressed={validCount === n} onClick={() => switchScenario(n)}>
          {validCount === n && <motion.span layoutId="ref-count-thumb" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} className="segmented-thumb" aria-hidden="true" />}
          {t(`${n} valid comparable`, `${n} ትክክለኛ ተነጻጻሪ`)}
        </button>
      ))}
    </div>

    <div className="split-layout">
      <section className="panel">
        <div className="row-card-head">
          <h2>{t('Coach-confirmed pre-injury reference', 'በአሰልጣኝ የተረጋገጠ የቅድመ-ጉዳት ማጣቀሻ')}</h2>
          <span className="pill"><Scale aria-hidden="true"/> 20m Sprint (s) · {target.organization_name}</span>
        </div>
        <p>{t('Select a comparable pre-injury reference for recovery tracking. Incompatible imported results are excluded automatically.', 'ለማገገሚያ ክትትል ተነጻጻሪ የቅድመ-ጉዳት ማጣቀሻ ይምረጡ። የማይጣጣሙ የገቡ ውጤቶች በራስ-ሰር ይገለላሉ።')}</p>

        {validCount === 0 ? (
          <div className="setup-step">
            <h3>{t('No comparable pre-injury results', 'ምንም ተነጻጻሪ የቅድመ-ጉዳት ውጤት የለም')}</h3>
            <div className="row-card">
              <div className="row-card-head">
                <strong>{t('Pre-injury gap', 'የቅድመ-ጉዳት ልዩነት')}</strong>
                <span className="pill">{t('Unavailable', 'አይገኝም')}</span>
              </div>
              <p>{t('Tracking progress from first authorized recovery assessment:', 'እድገት ከመጀመሪያው የተፈቀደ የማገገሚያ ምዘና ይከታተላል፦')} <strong>{firstRecovery.value.toFixed(2)} s</strong> ({firstRecovery.date})</p>
            </div>
          </div>
        ) : (
          <div className="setup-step">
            <h3>{t('Qualifying reference options', 'ብቁ የማጣቀሻ አማራጮች')}</h3>

            {median3 && (
              <div className="row-card">
                <div className="row-card-head">
                  <strong>{choiceLabel('median3')} · {median3.value.toFixed(2)} s</strong>
                  <span className="pill pill-accent">{t('Recommended', 'የሚመከር')}</span>
                </div>
                <div className="actions">
                  <button type="button" className={selected === 'median3' ? 'primary' : 'secondary'} onClick={() => setSelected('median3')}>
                    {t('Use Median of 3', 'የ3ቱን መካከለኛ ተጠቀም')}
                  </button>
                </div>
              </div>
            )}

            {latest && (
              <div className="row-card">
                <div className="row-card-head">
                  <strong>{choiceLabel('latest')} · {latest.value.toFixed(2)} s</strong>
                  {recommendedChoice === 'latest' && <span className="pill pill-accent">{t('Recommended', 'የሚመከር')}</span>}
                </div>
                <p>{latest.date} · {latest.method}</p>
                <div className="actions">
                  <button type="button" className={selected === 'latest' ? 'primary' : 'secondary'} onClick={() => setSelected('latest')}>
                    {t('Use Latest valid', 'የቅርብ ጊዜውን ተጠቀም')}
                  </button>
                </div>
              </div>
            )}

            {personalBest && (
              <div className="row-card">
                <div className="row-card-head">
                  <strong>{choiceLabel('personal_best')} · {personalBest.value.toFixed(2)} s</strong>
                  <span className="pill">{t('Always visible', 'ሁልጊዜ የሚታይ')}</span>
                </div>
                <p>{personalBest.date} · {personalBest.method}</p>
                <div className="actions">
                  <button type="button" className={selected === 'personal_best' ? 'primary' : 'secondary'} onClick={() => setSelected('personal_best')}>
                    {t('Use Personal Best', 'የግል ምርጥን ተጠቀም')}
                  </button>
                </div>
              </div>
            )}

            {selected !== recommendedChoice && (
              <label>{t('Override reason (required for alternative reference)', 'የመቀየሪያ ምክንያት (ለአማራጭ ማጣቀሻ ያስፈልጋል)')}
                <input
                  value={overrideReason}
                  onChange={e => setOverrideReason(e.target.value)}
                  placeholder={t('Athlete peaked on 2026-01-18 before minor fatigue block', 'አትሌቱ ከቀላል ድካም በፊት በ2026-01-18 ከፍተኛ ውጤት አስመዝግቧል')}
                />
              </label>
            )}

            <div className="actions">
              <button type="button" className="primary" onClick={confirmReference}>
                <CheckCircle2 aria-hidden="true"/>
                {selected === recommendedChoice
                  ? t('Confirm recommended reference', 'የተመከረውን ማጣቀሻ አረጋግጥ')
                  : t('Confirm alternative reference', 'አማራጭ ማጣቀሻ አረጋግጥ')}
              </button>
            </div>
          </div>
        )}

        {status && <p role="status">{status}</p>}

        {confirmed && (
          <div className="callout">
            <CheckCircle2 aria-hidden="true"/> {t('Confirmed reference', 'የተረጋገጠ ማጣቀሻ')}: <strong>{choiceLabel(confirmed.choice)} ({confirmed.value})</strong> — {confirmed.reason}.
            {personalBest && <> · {t('Personal Best retained', 'የግል ምርጥ እንደተጠበቀ ነው')}: <strong>{personalBest.value.toFixed(2)} s</strong></>}
          </div>
        )}
      </section>

      <section className="panel">
        <div className="row-card-head">
          <h2>{t('Included & excluded pre-injury history', 'የተካተቱ እና የተገለሉ የቅድመ-ጉዳት ታሪኮች')}</h2>
          <span className="pill">{t(`${qualifying.length} qualifying`, `${qualifying.length} ብቁ`)}</span>
        </div>

        <div className="setup-step">
          <h3>{t('Comparable pre-injury results', 'ተነጻጻሪ የቅድመ-ጉዳት ውጤቶች')}</h3>
          {qualifying.length === 0 ? (
            <p>{t('No valid comparable results recorded before this injury episode.', 'ከዚህ የጉዳት ክስተት በፊት ምንም ትክክለኛ ተነጻጻሪ ውጤት አልተመዘገበም።')}</p>
          ) : qualifying.map(r => (
            <div className="row-card" key={r.id}>
              <div className="row-card-head">
                <strong>{r.date} · {r.value.toFixed(2)} s</strong>
                <span className="pill pill-accent">{r.method}</span>
              </div>
            </div>
          ))}
        </div>

        <div className="setup-step">
          <h3>{t('Excluded incompatible imported result', 'የተገለለ የማይጣጣም የገባ ውጤት')}</h3>
          <div className="callout">
            <Lock aria-hidden="true"/> {incompatibleImport.date} · <strong>{incompatibleImport.value.toFixed(2)} s</strong> — {incompatibleImport.method}. {t('Excluded from Latest, Personal Best and Median of 3 calculations.', 'ከቅርብ ጊዜ፣ ከግል ምርጥ እና ከ3ቱ መካከለኛ ስሌቶች ተገሏል።')}
          </div>
        </div>
      </section>
    </div>
  </>
}
