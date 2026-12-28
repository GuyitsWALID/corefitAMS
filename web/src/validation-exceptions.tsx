import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { AlertTriangle, CheckCircle2, Lock, RefreshCw, ShieldAlert } from 'lucide-react'
import { humanizeError, methodLabel, tr } from './i18n'

type Outcome = 'valid' | 'requires_review' | 'incompatible' | 'protocol_deviation' | 'invalid' | 'incomplete'

export interface ValidationCounts {
  total: number
  exceptions: number
  pendingReview: number
}

interface ReadingItem {
  id: string
  sessionId?: string
  athlete: string
  protocolName: string
  reading: string
  method: string
  distance: string
  outcome: Outcome
  reasonEn: string
  reasonAm: string
  impactEn: string
  impactAm: string
  reviewable: boolean
  decision?: { action: 'approved' | 'rejected'; reason: string; at: string }
}

function mapOutcome(raw: Record<string, unknown>): Outcome {
  const vs = String(raw.validity_status ?? raw.outcome ?? 'valid').toLowerCase()
  if (vs === 'requires_review' || vs === 'suspicious_pending') return 'requires_review'
  if (vs === 'protocol_deviation' || raw.material_deviation === true) return 'protocol_deviation'
  if (vs === 'incompatible' || raw.method_compatible === false) return 'incompatible'
  if (vs === 'invalid') return 'invalid'
  if (vs === 'incomplete') return 'incomplete'
  return 'valid'
}

function formatMethodLabel(raw: string, am: boolean): string {
  const trimmed = raw.trim()
  if (!trimmed) return am ? 'መደበኛ ዘዴ' : 'Standard method'
  if (/^[a-z0-9_]+$/i.test(trimmed)) {
    const key = trimmed.toLowerCase()
    if (key === 'stopwatch') return methodLabel('manual_stopwatch', am)
    if (key === 'shuttle_audio') return am ? 'የድምፅ ሩጫ ምልክት' : 'Audio shuttle cue'
    return methodLabel(key, am)
  }
  return trimmed
}

function parseValidationRow(raw: unknown): ReadingItem | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const id = String(r.validation_id ?? r.id ?? r.session_id ?? '')
  if (!id) return null
  const outcome = mapOutcome(r)
  const exStatus = String(r.exception_status ?? '').toLowerCase()
  const isApproved = exStatus === 'approved' || exStatus === 'approved_outlier'
  const isRejected = exStatus === 'rejected'
  const reviewable = outcome === 'requires_review' && !isApproved && !isRejected
  const reasonEn = String(r.reasonEn ?? r.deviation_reason ?? r.exception_reason ?? (
    outcome === 'requires_review' ? 'Statistical outlier (>3 SD faster than age-group reference).'
      : outcome === 'incompatible' ? 'Valid reading recorded with incompatible measurement method.'
        : outcome === 'protocol_deviation' ? 'Protocol distance or setup deviation recorded.'
          : outcome === 'invalid' ? 'Invalid reading excluded from scoring.'
            : outcome === 'incomplete' ? 'Incomplete attempt cannot produce an official score.'
              : 'Matches required protocol method and plausible range.'
  ))
  const reasonAm = String(r.reasonAm ?? (
    outcome === 'requires_review' ? 'ልዩ እሴት (ከዕድሜ ቡድን ማጣቀሻ >3 SD ፈጣን)።'
      : outcome === 'incompatible' ? 'ትክክለኛ ንባብ ነገር ግን ከማይጣጣም የመለኪያ ዘዴ ጋር ተመዝግቧል።'
        : outcome === 'protocol_deviation' ? 'የፕሮቶኮል ርቀት ወይም የዝግጅት መዛባት ተመዝግቧል።'
          : outcome === 'invalid' ? 'ልክ ያልሆነ ንባብ ከውጤት ተወግዷል።'
            : outcome === 'incomplete' ? 'ያልተሟላ ሙከራ ኦፊሴላዊ ውጤት ማመንጨት አይችልም።'
              : 'ከሚፈለገው የፕሮቶኮል ዘዴ እና ተቀባይነት ካለው ክልል ጋር ይጣጣማል።'
  ))
  const impactEn = String(r.impactEn ?? (
    outcome === 'valid' ? 'Included in comparable trends and government reporting.'
      : outcome === 'requires_review' ? 'Held out of official results until authorized outlier review.'
        : outcome === 'incompatible' ? 'Kept in history outside comparable trends and reporting. Override blocked for wrong timing method.'
          : outcome === 'protocol_deviation' ? 'Excluded from comparable trends and reporting. Override blocked for wrong distance.'
            : 'Excluded from official scoring.'
  ))
  const impactAm = String(r.impactAm ?? (
    outcome === 'valid' ? 'በተነጻጻሪ አዝማሚያዎች እና በመንግሥት ሪፖርት ውስጥ ይካተታል።'
      : outcome === 'requires_review' ? 'የተፈቀደ የልዩ እሴት ግምገማ እስኪከናወን ከኦፊሴላዊ ውጤቶች ውጭ ይቆያል።'
        : outcome === 'incompatible' ? 'ከተነጻጻሪ አዝማሚያዎች እና ሪፖርት ውጭ በታሪክ ውስጥ ይቀመጣል። ለተሳሳተ የጊዜ ዘዴ ማለፍ ተዘግቷል።'
          : outcome === 'protocol_deviation' ? 'ከተነጻጻሪ አዝማሚያዎች እና ሪፖርት ተወግዷል። ለተሳሳተ ርቀት ማለፍ ተዘግቷል።'
            : 'ከኦፊሴላዊ ውጤት ተወግዷል።'
  ))
  return {
    id,
    sessionId: typeof r.session_id === 'string' ? r.session_id : undefined,
    athlete: String(r.athlete_name ?? r.athlete ?? 'Athlete'),
    protocolName: String(r.protocol_name_en ?? r.protocol_name ?? 'Protocol'),
    reading: String(r.reading ?? r.value ?? '—'),
    method: String(r.actual_method ?? r.method ?? 'Standard method'),
    distance: String(r.distance ?? r.conditions ?? '—'),
    outcome,
    reasonEn,
    reasonAm,
    impactEn,
    impactAm,
    reviewable,
    decision: isApproved || isRejected
      ? { action: isApproved ? 'approved' : 'rejected', reason: String(r.exception_reason ?? ''), at: String(r.reviewed_at ?? '') }
      : undefined,
  }
}

export function countValidationRows(rawRows: unknown[]): ValidationCounts {
  const parsed = rawRows.map(parseValidationRow).filter((x): x is ReadingItem => Boolean(x))
  return {
    total: parsed.length,
    exceptions: parsed.filter(item => item.outcome !== 'valid').length,
    pendingReview: parsed.filter(item => item.reviewable).length,
  }
}

export default function ValidationExceptions({
  api,
  orgId,
  canReview,
  am,
  embedded = false,
  onCountChange,
}: {
  api?: SupabaseClient
  orgId?: string
  canReview: boolean
  am: boolean
  embedded?: boolean
  onCountChange?: (counts: ValidationCounts) => void
}) {
  const t = tr(am)
  const [items, setItems] = useState<ReadingItem[]>([])
  const [loading, setLoading] = useState(Boolean(api && orgId))
  const [loadError, setLoadError] = useState('')
  const [reloadTick, setReloadTick] = useState(0)
  const [busy, setBusy] = useState(false)
  const [filter, setFilter] = useState<'all' | 'exceptions' | 'reviewable'>('all')
  const [reasonsById, setReasonsById] = useState<Record<string, string>>({})
  const [status, setStatus] = useState('')
  const [errorMsg, setErrorMsg] = useState('')

  useEffect(() => {
    if (!api || !orgId) return
    let active = true
    setLoading(true)
    setLoadError('')
    void api.rpc('protocol_validation_command', {
      payload: { operation: 'list_validations', organization_id: orgId }
    }).then(res => {
      if (!active) return
      setLoading(false)
      if (res.error) {
        setLoadError(humanizeError(res.error, am, t('Could not load protocol validation records.', 'የፕሮቶኮል ማረጋገጫ መዝገቦችን መጫን አልተቻለም።')))
        return
      }
      const raw = res.data && typeof res.data === 'object' ? (res.data as { validations?: unknown[] }).validations : []
      const parsed = Array.isArray(raw) ? raw.map(parseValidationRow).filter((x): x is ReadingItem => Boolean(x)) : []
      setItems(parsed)
    })
    return () => { active = false }
  }, [api, orgId, am, reloadTick])

  useEffect(() => {
    if (!onCountChange) return
    onCountChange({
      total: items.length,
      exceptions: items.filter(item => item.outcome !== 'valid').length,
      pendingReview: items.filter(item => item.reviewable).length,
    })
  }, [items, onCountChange])

  const outcomeLabel = (o: Outcome) => am ? ({
    valid: 'ትክክለኛ',
    requires_review: 'ግምገማ ይጠይቃል (ልዩ እሴት)',
    incompatible: 'ትክክለኛ ግን የማይጣጣም',
    protocol_deviation: 'የፕሮቶኮል መዛባት',
    invalid: 'ልክ ያልሆነ',
    incomplete: 'ያልተሟላ'
  }[o]) : ({
    valid: 'Valid',
    requires_review: 'Requires review (Outlier)',
    incompatible: 'Valid but incompatible',
    protocol_deviation: 'Protocol deviation',
    invalid: 'Invalid',
    incomplete: 'Incomplete'
  }[o])

  async function reviewOutlier(item: ReadingItem, action: 'approved' | 'rejected') {
    setErrorMsg('')
    setStatus('')
    const trimmedReason = (reasonsById[item.id] ?? '').trim()
    if (!trimmedReason) {
      return setStatus(t(
        'Enter a review reason before recording an outlier decision.',
        'የልዩ እሴት ውሳኔ ከመመዝገብዎ በፊት ምክንያት ያስገቡ።'
      ))
    }
    if (api && orgId) {
      setBusy(true)
      try {
        const res = await api.rpc('protocol_validation_command', {
          payload: {
            operation: 'review_outlier_exception',
            organization_id: orgId,
            ...(item.sessionId ? { session_id: item.sessionId } : {}),
            validation_id: item.id,
            reading_id: item.id,
            decision: action === 'approved' ? 'approved_outlier' : 'rejected',
            reason: trimmedReason,
            request_id: crypto.randomUUID()
          }
        })
        if (res.error) {
          setErrorMsg(humanizeError(res.error, am, t('Could not record outlier review decision on server.', 'የልዩ እሴት ግምገማ ውሳኔውን በአገልጋዩ ላይ ማስቀመጥ አልተቻለም።')))
          return
        }
      } finally {
        setBusy(false)
      }
    }
    const at = new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
    setItems(list => list.map(row => row.id !== item.id ? row : {
      ...row,
      outcome: action === 'approved' ? 'valid' : 'invalid',
      reviewable: false,
      decision: { action, reason: trimmedReason, at }
    }))
    setReasonsById(prev => {
      const next = { ...prev }
      delete next[item.id]
      return next
    })
    setStatus(action === 'approved'
      ? t('Outlier exception approved. Original reading and decision history preserved.', 'የልዩ እሴት ፈቃድ ጸድቋል። ዋናው ንባብ እና የውሳኔ ታሪክ ተጠብቀዋል።')
      : t('Outlier rejected. Original reading and decision history preserved.', 'ልዩ እሴቱ ውድቅ ተደርጓል። ዋናው ንባብ እና የውሳኔ ታሪክ ተጠብቀዋል።'))
  }

  const exceptionTotal = items.filter(item => item.outcome !== 'valid').length
  const reviewableTotal = items.filter(item => item.reviewable).length
  const visible = items.filter(item => {
    if (filter === 'exceptions') return item.outcome !== 'valid'
    if (filter === 'reviewable') return item.reviewable
    return true
  })

  const body = (
    <>
      <div className="row-card-head" style={{ gap: '0.5rem' }}>
        {!embedded ? (
          <h2>{t('Protocol validation and exception review', 'የፕሮቶኮል ማረጋገጫ እና የልዩ ፈቃድ ግምገማ')}</h2>
        ) : (
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
            <span className="pill">{items.length} {t('records', 'መዝገቦች')}</span>
            {exceptionTotal > 0 && (
              <span className="pill pill-accent">
                {exceptionTotal} {t('exceptions', 'ልዩነቶች')}
              </span>
            )}
            {reviewableTotal > 0 && (
              <span className="pill">
                {reviewableTotal} {t('awaiting review', 'ግምገማ የሚጠብቁ')}
              </span>
            )}
          </div>
        )}
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
          {!embedded && <span className="pill">{items.length} {t('records', 'መዝገቦች')}</span>}
          {api && orgId && (
            <button
              type="button"
              className="secondary"
              style={{ minHeight: 44 }}
              onClick={() => setReloadTick(n => n + 1)}
            >
              <RefreshCw aria-hidden="true" />
              {t('Refresh', 'አድስ')}
            </button>
          )}
        </div>
      </div>

      <p style={{ marginTop: embedded ? '0.25rem' : undefined }}>
        {t(
          'Original readings and decision history are always preserved. Authorized reviewers may resolve statistical outliers, while wrong distance or wrong timing method cannot be overridden.',
          'ዋና ንባቦች እና የውሳኔ ታሪክ ሁልጊዜ ይጠበቃሉ። የተፈቀዱ ገምጋሚዎች ልዩ እሴቶችን መፍታት ይችላሉ፤ የተሳሳተ ርቀት ወይም የጊዜ ዘዴ ግን መታለፍ አይችልም።'
        )}
      </p>

      {items.length > 0 && (
        <div
          className="segmented"
          role="group"
          aria-label={t('Filter validation records', 'የማረጋገጫ መዝገቦችን አጣራ')}
          style={{ marginTop: '0.25rem', marginBottom: '0.25rem' }}
        >
          <button type="button" aria-pressed={filter === 'all'} style={{ minHeight: 40 }} onClick={() => setFilter('all')}>
            {t('All records', 'ሁሉም መዝገቦች')}
          </button>
          <button type="button" aria-pressed={filter === 'exceptions'} style={{ minHeight: 40 }} onClick={() => setFilter('exceptions')}>
            {t('Exceptions', 'ልዩነቶች')} ({exceptionTotal})
          </button>
          <button type="button" aria-pressed={filter === 'reviewable'} style={{ minHeight: 40 }} onClick={() => setFilter('reviewable')}>
            {t('Needs review', 'ግምገማ ይጠይቃል')} ({reviewableTotal})
          </button>
        </div>
      )}

      {loading && <p role="status">{t('Loading validation records…', 'የማረጋገጫ መዝገቦች በመጫን ላይ…')}</p>}
      {loadError && <p role="alert">{loadError}</p>}
      {errorMsg && <p role="alert">{errorMsg}</p>}
      {status && <p role="status">{status}</p>}

      {!loading && !loadError && items.length === 0 && (
        <div className="callout" role="status">
          {t('No protocol validation records or outlier exceptions recorded yet.', 'ገና የተመዘገቡ የፕሮቶኮል ማረጋገጫ ወይም የልዩ ፈቃድ መዝገቦች የሉም።')}
        </div>
      )}

      {!loading && !loadError && items.length > 0 && visible.length === 0 && (
        <div className="callout" role="status">
          {t('No validation records match this filter.', 'ከዚህ ማጣሪያ ጋር የሚዛመዱ የማረጋገጫ መዝገቦች የሉም።')}
        </div>
      )}

      {visible.map(item => (
        <article className="row-card" key={item.id} style={embedded ? { marginTop: '0.25rem' } : undefined}>
          <div className="row-card-head">
            <strong style={{ minWidth: 0 }}>{item.athlete} · {item.reading}</strong>
            <span className={item.outcome === 'valid' ? 'pill pill-accent' : 'pill'}>
              {outcomeLabel(item.outcome)}
            </span>
          </div>
          <p>
            {item.protocolName} · {t('Method', 'ዘዴ')}: {formatMethodLabel(item.method, am)} · {t('Distance', 'ርቀት')}: {item.distance}
          </p>
          <p>{am ? item.reasonAm : item.reasonEn}</p>
          <p>{am ? item.impactAm : item.impactEn}</p>

          {item.decision && (
            <div className="callout">
              <CheckCircle2 aria-hidden="true" />{' '}
              {t('Decision history', 'የውሳኔ ታሪክ')}:{' '}
              <strong>
                {item.decision.action === 'approved'
                  ? t('Outlier approved', 'ልዩ እሴት ጸድቋል')
                  : t('Outlier rejected', 'ልዩ እሴት ውድቅ ተደርጓል')}
              </strong>{' '}
              — {item.decision.reason} ({item.decision.at}) · {t('Original reading preserved', 'ዋናው ንባብ ተጠብቋል')}: {item.reading}
            </div>
          )}

          {(item.outcome === 'incompatible' || item.outcome === 'protocol_deviation') && (
            <div className="callout">
              <Lock aria-hidden="true" />{' '}
              {t(
                'Override disabled — wrong distance or timing method cannot be overridden into government reporting.',
                'ማለፍ ተዘግቷል — የተሳሳተ ርቀት ወይም የጊዜ ዘዴ ወደ መንግሥት ሪፖርት መግባት አይችልም።'
              )}
            </div>
          )}

          {item.reviewable && canReview && (
            <div className="setup-step" style={{ marginTop: '0.5rem' }}>
              <h3>
                <AlertTriangle aria-hidden="true" />
                {t('Authorized outlier review', 'የተፈቀደ የልዩ እሴት ግምገማ')}
              </h3>
              <label>
                {t('Outlier review reason', 'የልዩ እሴት ግምገማ ምክንያት')}
                <input
                  value={reasonsById[item.id] ?? ''}
                  onChange={e => setReasonsById(prev => ({ ...prev, [item.id]: e.target.value }))}
                  placeholder={t('Verified wind and gate calibration at station', 'በጣቢያው የንፋስ እና የሴንሰር ማስተካከያ ተረጋግጧል')}
                />
              </label>
              <div className="actions" style={{ marginTop: '0.625rem' }}>
                <button
                  type="button"
                  className="primary"
                  style={{ minHeight: 44 }}
                  disabled={busy}
                  onClick={() => { void reviewOutlier(item, 'approved') }}
                >
                  <CheckCircle2 aria-hidden="true" />
                  {t('Approve outlier', 'ልዩ እሴት አጽድቅ')}
                </button>
                <button
                  type="button"
                  className="secondary"
                  style={{ minHeight: 44 }}
                  disabled={busy}
                  onClick={() => { void reviewOutlier(item, 'rejected') }}
                >
                  <ShieldAlert aria-hidden="true" />
                  {t('Reject outlier', 'ልዩ እሴት ውድቅ አድርግ')}
                </button>
              </div>
            </div>
          )}
        </article>
      ))}
    </>
  )

  if (embedded) {
    return <div className="stack-col" style={{ gap: '0.75rem' }}>{body}</div>
  }

  return <section className="panel">{body}</section>
}
