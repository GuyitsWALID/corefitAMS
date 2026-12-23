import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { AlertTriangle, CheckCircle2, Lock, RefreshCw, ShieldAlert } from 'lucide-react'
import { tr } from './i18n'

type Outcome = 'valid' | 'requires_review' | 'incompatible' | 'protocol_deviation' | 'invalid' | 'incomplete'

interface ReadingItem {
  id: string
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

function parseValidationRow(raw: unknown): ReadingItem | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const id = String(r.validation_id ?? r.id ?? r.session_id ?? '')
  if (!id) return null
  const outcome = mapOutcome(r)
  const exStatus = String(r.exception_status ?? '')
  const reviewable = outcome === 'requires_review' && exStatus !== 'approved' && exStatus !== 'rejected'
  const reasonEn = String(r.reasonEn ?? r.deviation_reason ?? r.exception_reason ?? (
    outcome === 'requires_review' ? 'Statistical outlier (>3 SD faster than age-group reference).'
      : outcome === 'incompatible' ? 'Valid reading recorded with incompatible measurement method.'
        : outcome === 'protocol_deviation' ? 'Protocol distance or setup deviation recorded.'
          : outcome === 'invalid' ? 'Invalid reading excluded from scoring.'
            : outcome === 'incomplete' ? 'Incomplete attempt cannot produce an official score.'
              : 'Matches required protocol method and plausible range.'
  ))
  const impactEn = String(r.impactEn ?? (
    outcome === 'valid' ? 'Included in comparable trends and government reporting.'
      : outcome === 'requires_review' ? 'Held out of official results until authorized outlier review.'
        : outcome === 'incompatible' ? 'Kept in history outside comparable trends and reporting. Override blocked for wrong timing method.'
          : outcome === 'protocol_deviation' ? 'Excluded from comparable trends and reporting. Override blocked for wrong distance.'
            : 'Excluded from official scoring.'
  ))
  return {
    id,
    athlete: String(r.athlete_name ?? r.athlete ?? 'Athlete'),
    protocolName: String(r.protocol_name_en ?? r.protocol_name ?? 'Protocol'),
    reading: String(r.reading ?? r.value ?? '—'),
    method: String(r.actual_method ?? r.method ?? 'Standard method'),
    distance: String(r.distance ?? r.conditions ?? '—'),
    outcome,
    reasonEn,
    reasonAm: String(r.reasonAm ?? reasonEn),
    impactEn,
    impactAm: String(r.impactAm ?? impactEn),
    reviewable,
    decision: exStatus === 'approved' || exStatus === 'rejected'
      ? { action: exStatus, reason: String(r.exception_reason ?? ''), at: String(r.reviewed_at ?? '') }
      : undefined,
  }
}

export default function ValidationExceptions({ api, orgId, canReview, am }: { api?: SupabaseClient; orgId?: string; canReview: boolean; am: boolean }) {
  const t = tr(am)
  const [items, setItems] = useState<ReadingItem[]>([])
  const [loading, setLoading] = useState(Boolean(api && orgId))
  const [loadError, setLoadError] = useState('')
  const [reloadTick, setReloadTick] = useState(0)
  const [busy, setBusy] = useState(false)
  const [reason, setReason] = useState('')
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
        setLoadError(t('Could not load protocol validation records.', 'የፕሮቶኮል ማረጋገጫ መዝገቦችን መጫን አልተቻለም።'))
        return
      }
      const raw = res.data && typeof res.data === 'object' ? (res.data as { validations?: unknown[] }).validations : []
      setItems(Array.isArray(raw) ? raw.map(parseValidationRow).filter((x): x is ReadingItem => Boolean(x)) : [])
    })
    return () => { active = false }
  }, [api, orgId, reloadTick])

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

  async function reviewOutlier(id: string, action: 'approved' | 'rejected') {
    setErrorMsg('')
    setStatus('')
    if (!reason.trim()) return setStatus(t('Enter a review reason before recording an outlier decision.', 'የልዩ እሴት ውሳኔ ከመመዝገብዎ በፊት ምክንያት ያስገቡ።'))
    if (api && orgId) {
      setBusy(true)
      try {
        const res = await api.rpc('protocol_validation_command', {
          payload: {
            operation: 'review_outlier_exception',
            organization_id: orgId,
            validation_id: id,
            reading_id: id,
            decision: action,
            reason: reason.trim(),
            request_id: crypto.randomUUID()
          }
        })
        if (res.error) {
          setErrorMsg(t('Could not record outlier review decision on server.', 'የልዩ እሴት ግምገማ ውሳኔውን በአገልጋዩ ላይ ማስቀመጥ አልተቻለም።'))
          return
        }
      } finally {
        setBusy(false)
      }
    }
    const at = new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
    setItems(list => list.map(item => item.id !== id ? item : {
      ...item,
      outcome: action === 'approved' ? 'valid' : 'invalid',
      reviewable: false,
      decision: { action, reason: reason.trim(), at }
    }))
    setReason('')
    setStatus(action === 'approved'
      ? t('Outlier exception approved. Original reading and decision history preserved.', 'የልዩ እሴት ፈቃድ ጸድቋል። ዋናው ንባብ እና የውሳኔ ታሪክ ተጠብቀዋል።')
      : t('Outlier rejected. Original reading and decision history preserved.', 'ልዩ እሴቱ ውድቅ ተደርጓል። ዋናው ንባብ እና የውሳኔ ታሪክ ተጠብቀዋል።'))
  }

  return <section className="panel">
    <div className="row-card-head">
      <h2>{t('Protocol validation and exception review', 'የፕሮቶኮል ማረጋገጫ እና የልዩ ፈቃድ ግምገማ')}</h2>
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
        <span className="pill">{items.length} {t('records', 'መዝገቦች')}</span>
        {api && orgId && (
          <button type="button" className="secondary" style={{ minHeight: 44 }} onClick={() => setReloadTick(n => n + 1)}>
            <RefreshCw aria-hidden="true"/>{t('Refresh', 'አድስ')}
          </button>
        )}
      </div>
    </div>
    <p>{t('Original readings and decision history are always preserved. Authorized reviewers may resolve statistical outliers, while wrong distance or wrong timing method cannot be overridden.', 'ዋና ንባቦች እና የውሳኔ ታሪክ ሁልጊዜ ይጠበቃሉ። የተፈቀዱ ገምጋሚዎች ልዩ እሴቶችን መፍታት ይችላሉ፤ የተሳሳተ ርቀት ወይም የጊዜ ዘዴ ግን መታለፍ አይችልም።')}</p>
    {loading && <p role="status">{t('Loading validation records…', 'የማረጋገጫ መዝገቦች በመጫን ላይ…')}</p>}
    {loadError && <p role="alert">{loadError}</p>}
    {errorMsg && <p role="alert">{errorMsg}</p>}
    {status && <p role="status">{status}</p>}
    {!loading && !loadError && items.length === 0 && (
      <p role="status">{t('No protocol validation records or outlier exceptions recorded yet.', 'ገና የተመዘገቡ የፕሮቶኮል ማረጋገጫ ወይም የልዩ ፈቃድ መዝገቦች የሉም።')}</p>
    )}

    {items.map(item => (
      <article className="row-card" key={item.id}>
        <div className="row-card-head">
          <strong>{item.athlete} · {item.reading}</strong>
          <span className={item.outcome === 'valid' ? 'pill pill-accent' : 'pill'}>
            {outcomeLabel(item.outcome)}
          </span>
        </div>
        <p>{t('Method', 'ዘዴ')}: {item.method} · {t('Distance', 'ርቀት')}: {item.distance}</p>
        <p>{am ? item.reasonAm : item.reasonEn}</p>
        <p>{am ? item.impactAm : item.impactEn}</p>

        {item.decision && (
          <div className="callout">
            <CheckCircle2 aria-hidden="true"/> {t('Decision history', 'የውሳኔ ታሪክ')}: <strong>{item.decision.action === 'approved' ? t('Outlier approved', 'ልዩ እሴት ጸድቋል') : t('Outlier rejected', 'ልዩ እሴት ውድቅ ተደርጓል')}</strong> — {item.decision.reason} ({item.decision.at}) · {t('Original reading preserved', 'ዋናው ንባብ ተጠብቋል')}: {item.reading}
          </div>
        )}

        {(item.outcome === 'incompatible' || item.outcome === 'protocol_deviation') && (
          <div className="callout">
            <Lock aria-hidden="true"/> {t('Override disabled — wrong distance or timing method cannot be overridden into government reporting.', 'ማለፍ ተዘግቷል — የተሳሳተ ርቀት ወይም የጊዜ ዘዴ ወደ መንግሥት ሪፖርት መግባት አይችልም።')}
          </div>
        )}

        {item.reviewable && canReview && (
          <div className="setup-step">
            <h3><AlertTriangle aria-hidden="true"/> {t('Authorized outlier review', 'የተፈቀደ የልዩ እሴት ግምገማ')}</h3>
            <label>{t('Outlier review reason', 'የልዩ እሴት ግምገማ ምክንያት')}
              <input value={reason} onChange={e => setReason(e.target.value)} placeholder={t('Verified wind and gate calibration at station', 'በጣቢያው የንፋስ እና የሴንሰር ማስተካከያ ተረጋግጧል')}/>
            </label>
            <div className="actions" style={{ marginTop: '0.5rem' }}>
              <button type="button" className="primary" disabled={busy} onClick={() => { void reviewOutlier(item.id, 'approved') }}>
                <CheckCircle2 aria-hidden="true"/>{t('Approve outlier', 'ልዩ እሴት አጽድቅ')}
              </button>
              <button type="button" className="secondary" disabled={busy} onClick={() => { void reviewOutlier(item.id, 'rejected') }}>
                <ShieldAlert aria-hidden="true"/>{t('Reject outlier', 'ልዩ እሴት ውድቅ አድርግ')}
              </button>
            </div>
          </div>
        )}
      </article>
    ))}
  </section>
}
