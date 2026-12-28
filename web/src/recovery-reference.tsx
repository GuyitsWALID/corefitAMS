import { useCallback, useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { motion } from 'motion/react'
import { CheckCircle2, Lock, RefreshCw, Scale } from 'lucide-react'
import { humanizeError, humanizeSlug, methodLabel, tr } from './i18n'
import type { WorkspaceAssignment } from './workspace'

type ScenarioCount = 3 | 2 | 1 | 0
type RefChoice = 'median3' | 'latest' | 'personal_best'

interface ComparableResult {
  id: string
  date: string
  value: number
  unit: string
  method: string
}

interface IncompatibleRecord {
  date: string
  value: number
  unit: string
  method: string
}

interface ReferenceRecord {
  reference_id: string
  episode_id: string
  athlete_name: string
  protocol_code: string
  metric_code: string
  method: string
  unit: string
  selected_type: string
  confirmed_value: number | null
  override_reason: string | null
  comparable_candidates: ComparableResult[]
  incompatible_excluded: IncompatibleRecord[]
  first_recovery?: { date: string; value: number; unit: string; method: string } | null
}

function asString(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : v == null ? fallback : String(v)
}

function asNumber(v: unknown): number | null {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : null
}

function displayMethod(raw: string, am: boolean): string {
  const trimmed = raw.trim()
  if (!trimmed || trimmed === '—') return '—'
  if (/^[a-z0-9_]+$/.test(trimmed)) return methodLabel(trimmed, am)
  return trimmed
}

function displayProtocol(raw: string, am: boolean): string {
  const trimmed = raw.trim()
  if (!trimmed) return '—'
  if (/^[a-z0-9]+_[a-z0-9_]+$/.test(trimmed)) return humanizeSlug(trimmed, am)
  return trimmed
}

export default function RecoveryReference({
  api,
  target,
  am,
  embedded = false,
}: {
  api?: SupabaseClient
  target: WorkspaceAssignment
  am: boolean
  embedded?: boolean
}) {
  const t = tr(am)
  const [references, setReferences] = useState<ReferenceRecord[]>([])
  const [validCount, setValidCount] = useState<ScenarioCount>(3)
  const [selected, setSelected] = useState<RefChoice>('median3')
  const [overrideReason, setOverrideReason] = useState('')
  const [confirmed, setConfirmed] = useState<{ choice: RefChoice; value: string; reason: string } | null>(null)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')
  const [status, setStatus] = useState('')

  const activeRef = references[0] ?? null

  const loadReferences = useCallback(async () => {
    if (!api) {
      setReferences([])
      setLoading(false)
      return
    }
    setLoading(true)
    setErrorMsg('')
    try {
      const { data, error } = await api.rpc('recovery_reference_command', {
        payload: {
          operation: 'list_references',
          organization_id: target.organization_id,
        }
      })
      if (error) {
        setErrorMsg(humanizeError(error, am, t('Unable to load pre-injury references.', 'የቅድመ-ጉዳት ማጣቀሻዎችን መጫን አልተቻለም።')))
        setReferences([])
        return
      }
      const rawRefs = Array.isArray((data as { references?: unknown[] } | null)?.references)
        ? (data as { references: Record<string, unknown>[] }).references
        : []
      const mapped: ReferenceRecord[] = rawRefs.map((r, idx) => {
        const unit = asString(r.unit, 's')
        const rawCandidates = Array.isArray(r.comparable_candidates) ? r.comparable_candidates as Record<string, unknown>[] : []
        const rawIncompatible = Array.isArray(r.incompatible_excluded) ? r.incompatible_excluded as Record<string, unknown>[] : []
        const fr = r.first_recovery && typeof r.first_recovery === 'object' ? r.first_recovery as Record<string, unknown> : null
        return {
          reference_id: asString(r.reference_id, `ref-${idx}`),
          episode_id: asString(r.episode_id),
          athlete_name: asString(r.athlete_name, 'Athlete'),
          protocol_code: asString(r.protocol_code, 'sprint_20m'),
          metric_code: asString(r.metric_code, 'time_s'),
          method: asString(r.method, 'electronic_gate'),
          unit,
          selected_type: asString(r.selected_type),
          confirmed_value: asNumber(r.confirmed_value),
          override_reason: r.override_reason ? asString(r.override_reason) : null,
          comparable_candidates: rawCandidates.map((c, i) => ({
            id: asString(c.id ?? c.result_id, `c-${i}`),
            date: asString(c.date ?? c.assessment_date).slice(0, 10) || '—',
            value: asNumber(c.value ?? c.measured_value) ?? 0,
            unit: asString(c.unit, unit),
            method: asString(c.method, 'Electronic gate'),
          })),
          incompatible_excluded: rawIncompatible.map(inc => ({
            date: asString(inc.date ?? inc.assessment_date).slice(0, 10) || '—',
            value: asNumber(inc.value ?? inc.measured_value) ?? 0,
            unit: asString(inc.unit, unit),
            method: asString(inc.method, 'Incompatible'),
          })),
          first_recovery: fr ? {
            date: asString(fr.date).slice(0, 10) || '—',
            value: asNumber(fr.value) ?? 0,
            unit: asString(fr.unit, unit),
            method: asString(fr.method),
          } : null,
        }
      })
      setReferences(mapped)
      if (mapped[0]?.episode_id) {
        const suggestRes = await api.rpc('recovery_reference_command', {
          payload: {
            operation: 'suggest_reference',
            organization_id: target.organization_id,
            episode_id: mapped[0].episode_id,
            protocol_code: mapped[0].protocol_code,
            metric_code: mapped[0].metric_code,
            method: mapped[0].method,
            higher_is_better: false,
          }
        })
        if (suggestRes.error) {
          setErrorMsg(humanizeError(suggestRes.error, am, t('Unable to evaluate reference candidates.', 'የማጣቀሻ አማራጮችን መገምገም አልተቻለም።')))
        }
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('Unable to load pre-injury references.', 'የቅድመ-ጉዳት ማጣቀሻዎችን መጫን አልተቻለም።'))
    } finally {
      setLoading(false)
    }
  }, [api, target.organization_id, am])

  useEffect(() => {
    void loadReferences()
  }, [loadReferences])

  const allComparable = activeRef?.comparable_candidates ?? []
  const qualifying = allComparable.slice(0, validCount)
  const latest = qualifying[0] ?? null
  const personalBest = qualifying.length > 0
    ? qualifying.reduce((best, r) => r.value < best.value ? r : best, qualifying[0])
    : null
  const median3 = qualifying.length === 3
    ? [...qualifying].sort((a, b) => a.value - b.value)[1]
    : null

  const recommendedChoice: RefChoice | null = median3 ? 'median3' : latest ? 'latest' : null
  const unit = activeRef?.unit ?? 's'

  async function switchScenario(count: ScenarioCount) {
    setValidCount(count)
    setConfirmed(null)
    setOverrideReason('')
    setStatus('')
    setSelected(count === 3 ? 'median3' : 'latest')
    if (api && activeRef?.episode_id) {
      await api.rpc('recovery_reference_command', {
        payload: {
          operation: 'suggest_reference',
          organization_id: target.organization_id,
          episode_id: activeRef.episode_id,
          protocol_code: activeRef.protocol_code,
          metric_code: activeRef.metric_code,
          method: activeRef.method,
          higher_is_better: false,
        }
      })
    }
  }

  function choiceValue(c: RefChoice): string {
    if (c === 'median3' && median3) return `${median3.value.toFixed(2)} ${unit}`
    if (c === 'latest' && latest) return `${latest.value.toFixed(2)} ${unit}`
    if (c === 'personal_best' && personalBest) return `${personalBest.value.toFixed(2)} ${unit}`
    return t('Unavailable', 'አይገኝም')
  }

  function choiceLabel(c: RefChoice): string {
    if (c === 'median3') return t('Median of 3 most recent comparable', 'የቅርብ 3 ተነጻጻሪ ውጤቶች መካከለኛ')
    if (c === 'latest') return t('Latest valid comparable', 'የቅርብ ጊዜ ትክክለኛ ተነጻጻሪ')
    return t('Personal Best (comparable)', 'የግል ምርጥ (ተነጻጻሪ)')
  }

  async function confirmReference() {
    if (!recommendedChoice || !activeRef) return
    const isOverride = selected !== recommendedChoice
    if (isOverride && !overrideReason.trim()) {
      setStatus(t('Override reason is required when selecting a non-recommended pre-injury reference.', 'የማይመከር የቅድመ-ጉዳት ማጣቀሻ ሲመረጥ የመቀየሪያ ምክንያት ያስፈልጋል።'))
      return
    }
    if (!api) {
      setErrorMsg(t('Sign in with an active workspace to confirm a reference.', 'ማጣቀሻን ለማረጋገጥ በንቁ የሥራ ቦታ ይግቡ።'))
      return
    }
    setSaving(true)
    setErrorMsg('')
    setStatus('')
    try {
      const { error } = await api.rpc('recovery_reference_command', {
        payload: {
          operation: 'confirm_reference',
          organization_id: target.organization_id,
          episode_id: activeRef.episode_id,
          protocol_code: activeRef.protocol_code,
          metric_code: activeRef.metric_code,
          method: activeRef.method,
          selected_type: selected === 'median3' ? 'median' : selected === 'personal_best' ? 'best' : 'latest',
          override_reason: isOverride ? overrideReason.trim() : null,
          request_id: crypto.randomUUID(),
        }
      })
      if (error) {
        setErrorMsg(humanizeError(error, am, t('Unable to confirm pre-injury reference.', 'የቅድመ-ጉዳት ማጣቀሻን ማረጋገጥ አልተቻለም።')))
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
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('Unable to confirm pre-injury reference.', 'የቅድመ-ጉዳት ማጣቀሻን ማረጋገጥ አልተቻለም።'))
    } finally {
      setSaving(false)
    }
  }

  const Container = embedded ? 'div' : 'section'
  const containerClass = embedded ? 'setup-step' : 'panel'
  const Heading = embedded ? 'h3' : 'h2'

  return (
    <div className="stack-col">
      {activeRef && (
        <div className="segmented" role="group" aria-label={t('Comparable pre-injury result count', 'ተነጻጻሪ የቅድመ-ጉዳት ውጤት ብዛት')}>
          {([3, 2, 1, 0] as ScenarioCount[]).map(n => (
            <button key={n} type="button" aria-pressed={validCount === n} style={{ minHeight: 44 }} onClick={() => void switchScenario(n)}>
              {validCount === n && <motion.span layoutId="ref-count-thumb" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} className="segmented-thumb" aria-hidden="true" />}
              {t(`${n} valid comparable`, `${n} ትክክለኛ ተነጻጻሪ`)}
            </button>
          ))}
        </div>
      )}

      {errorMsg && (
        <div className="callout" role="alert">
          <span>{errorMsg}</span>
          <div className="actions" style={{ marginTop: '0.5rem' }}>
            <button type="button" className="secondary" style={{ minHeight: 44 }} onClick={() => void loadReferences()}>
              <RefreshCw aria-hidden="true"/> {t('Retry', 'እንደገና ሞክር')}
            </button>
          </div>
        </div>
      )}

      <Container className={containerClass} style={embedded ? { marginTop: 0 } : undefined}>
        <div className="row-card-head">
          <Heading>{t('Coach-confirmed pre-injury reference', 'በአሰልጣኝ የተረጋገጠ የቅድመ-ጉዳት ማጣቀሻ')}</Heading>
          <span className="pill">
            <Scale aria-hidden="true"/> {activeRef ? `${displayProtocol(activeRef.protocol_code, am)} (${unit}) · ${target.organization_name}` : target.organization_name}
          </span>
        </div>
        <p>{t('Select a comparable pre-injury reference for recovery tracking. Incompatible imported results are excluded automatically.', 'ለማገገሚያ ክትትል ተነጻጻሪ የቅድመ-ጉዳት ማጣቀሻ ይምረጡ። የማይጣጣሙ የገቡ ውጤቶች በራስ-ሰር ይገለላሉ።')}</p>

        {loading ? (
          <p role="status">{t('Loading pre-injury references…', 'የቅድመ-ጉዳት ማጣቀሻዎች በመጫን ላይ…')}</p>
        ) : !activeRef ? (
          <div className="callout">
            {t('No active recovery episodes require a pre-injury reference right now.', 'በአሁኑ ጊዜ የቅድመ-ጉዳት ማጣቀሻ የሚያስፈልገው ንቁ የማገገሚያ ክስተት የለም።')}
          </div>
        ) : qualifying.length === 0 ? (
          <div className="setup-step">
            <h3>{t('No comparable pre-injury results', 'ምንም ተነጻጻሪ የቅድመ-ጉዳት ውጤት የለም')}</h3>
            <div className="row-card">
              <div className="row-card-head">
                <strong>{t('Pre-injury gap', 'የቅድመ-ጉዳት ልዩነት')}</strong>
                <span className="pill">{t('Unavailable', 'አይገኝም')}</span>
              </div>
              {activeRef.first_recovery ? (
                <p>{t('Tracking progress from first authorized recovery assessment:', 'እድገት ከመጀመሪያው የተፈቀደ የማገገሚያ ምዘና ይከታተላል፦')} <strong>{activeRef.first_recovery.value.toFixed(2)} {activeRef.first_recovery.unit}</strong> ({activeRef.first_recovery.date})</p>
              ) : (
                <p>{t('Tracking progress from first authorized recovery assessment once recorded.', 'እድገት ከመጀመሪያው የተፈቀደ የማገገሚያ ምዘና ሲመዘገብ ይከታተላል።')}</p>
              )}
            </div>
          </div>
        ) : (
          <div className="setup-step">
            <h3>{t('Qualifying reference options', 'ብቁ የማጣቀሻ አማራጮች')}</h3>

            {median3 && (
              <div className="row-card">
                <div className="row-card-head">
                  <strong>{choiceLabel('median3')} · {median3.value.toFixed(2)} {unit}</strong>
                  <span className="pill pill-accent">{t('Recommended', 'የሚመከር')}</span>
                </div>
                <div className="actions">
                  <button type="button" className={selected === 'median3' ? 'primary' : 'secondary'} style={{ minHeight: 44 }} onClick={() => setSelected('median3')}>
                    {t('Use Median of 3', 'የ3ቱን መካከለኛ ተጠቀም')}
                  </button>
                </div>
              </div>
            )}

            {latest && (
              <div className="row-card">
                <div className="row-card-head">
                  <strong>{choiceLabel('latest')} · {latest.value.toFixed(2)} {unit}</strong>
                  {recommendedChoice === 'latest' && <span className="pill pill-accent">{t('Recommended', 'የሚመከር')}</span>}
                </div>
                <p>{latest.date} · {displayMethod(latest.method, am)}</p>
                <div className="actions">
                  <button type="button" className={selected === 'latest' ? 'primary' : 'secondary'} style={{ minHeight: 44 }} onClick={() => setSelected('latest')}>
                    {t('Use Latest valid', 'የቅርብ ጊዜውን ተጠቀም')}
                  </button>
                </div>
              </div>
            )}

            {personalBest && (
              <div className="row-card">
                <div className="row-card-head">
                  <strong>{choiceLabel('personal_best')} · {personalBest.value.toFixed(2)} {unit}</strong>
                  <span className="pill">{t('Always visible', 'ሁልጊዜ የሚታይ')}</span>
                </div>
                <p>{personalBest.date} · {displayMethod(personalBest.method, am)}</p>
                <div className="actions">
                  <button type="button" className={selected === 'personal_best' ? 'primary' : 'secondary'} style={{ minHeight: 44 }} onClick={() => setSelected('personal_best')}>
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
                  placeholder={t('Explain why the alternative reference is selected', 'አማራጭ ማጣቀሻ ለምን እንደተመረጠ ያብራሩ')}
                />
              </label>
            )}

            <div className="actions">
              <button type="button" className="primary" style={{ minHeight: 44 }} disabled={saving} onClick={() => void confirmReference()}>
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
            {personalBest && <> · {t('Personal Best retained', 'የግል ምርጥ እንደተጠበቀ ነው')}: <strong>{personalBest.value.toFixed(2)} {unit}</strong></>}
          </div>
        )}
      </Container>

      <Container className={containerClass} style={embedded ? { marginTop: 0 } : undefined}>
        <div className="row-card-head">
          <Heading>{t('Included & excluded pre-injury history', 'የተካተቱ እና የተገለሉ የቅድመ-ጉዳት ታሪኮች')}</Heading>
          <span className="pill">{t(`${qualifying.length} qualifying`, `${qualifying.length} ብቁ`)}</span>
        </div>

        <div className="setup-step">
          <h3>{t('Comparable pre-injury results', 'ተነጻጻሪ የቅድመ-ጉዳት ውጤቶች')}</h3>
          {qualifying.length === 0 ? (
            <p>{t('No valid comparable results recorded before this injury episode.', 'ከዚህ የጉዳት ክስተት በፊት ምንም ትክክለኛ ተነጻጻሪ ውጤት አልተመዘገበም።')}</p>
          ) : qualifying.map(r => (
            <div className="row-card" key={r.id}>
              <div className="row-card-head">
                <strong>{r.date} · {r.value.toFixed(2)} {r.unit}</strong>
                <span className="pill pill-accent">{displayMethod(r.method, am)}</span>
              </div>
            </div>
          ))}
        </div>

        <div className="setup-step">
          <h3>{t('Excluded incompatible imported result', 'የተገለለ የማይጣጣም የገባ ውጤት')}</h3>
          {!activeRef || activeRef.incompatible_excluded.length === 0 ? (
            <p>{t('No incompatible imported results excluded for this episode.', 'ለዚህ ክስተት የተገለለ የማይጣጣም የገባ ውጤት የለም።')}</p>
          ) : activeRef.incompatible_excluded.map((inc, idx) => (
            <div className="callout" key={idx}>
              <Lock aria-hidden="true"/> {inc.date} · <strong>{inc.value.toFixed(2)} {inc.unit}</strong> — {displayMethod(inc.method, am)}. {t('Excluded from Latest, Personal Best and Median of 3 calculations.', 'ከቅርብ ጊዜ፣ ከግል ምርጥ እና ከ3ቱ መካከለኛ ስሌቶች ተገሏል።')}
            </div>
          ))}
        </div>
      </Container>
    </div>
  )
}
