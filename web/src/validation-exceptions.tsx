import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { AlertTriangle, CheckCircle2, Lock, ShieldAlert } from 'lucide-react'
import { tr } from './i18n'

type Outcome = 'valid' | 'requires_review' | 'incompatible' | 'protocol_deviation' | 'invalid' | 'incomplete'

interface ReadingItem {
  id: string
  athlete: string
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

const seedReadings: ReadingItem[] = [
  {
    id: 'v1', athlete: 'Samuel Tadesse Girma', reading: '3.38 s', method: 'Electronic gate', distance: '20m',
    outcome: 'valid',
    reasonEn: 'Matches protocol v1 required method and plausible range.',
    reasonAm: 'ከፕሮቶኮል v1 ዘዴ እና ተቀባይነት ካለው ክልል ጋር ይጣጣማል።',
    impactEn: 'Included in comparable trends and government reporting.',
    impactAm: 'በተነጻጻሪ አዝማሚያ እና በመንግሥት ሪፖርት ውስጥ ይካተታል።',
    reviewable: false
  },
  {
    id: 'v2', athlete: 'Abebe Tilahun Kebede', reading: '2.74 s', method: 'Electronic gate', distance: '20m',
    outcome: 'requires_review',
    reasonEn: 'Statistical outlier (>3 SD faster than age-group reference).',
    reasonAm: 'የስታቲስቲክስ ልዩ እሴት (ከዕድሜ ቡድን መለኪያ በጣም ፈጣን)።',
    impactEn: 'Held out of official results until authorized outlier review.',
    impactAm: 'የተፈቀደ የልዩ እሴት ግምገማ እስኪደረግ ከኦፊሴላዊ ውጤት ውጭ ይቆያል።',
    reviewable: true
  },
  {
    id: 'v3', athlete: 'Meron Kebede Tesfaye', reading: '3.40 s', method: 'Handheld stopwatch', distance: '20m',
    outcome: 'incompatible',
    reasonEn: 'Valid reading recorded with handheld stopwatch instead of required electronic gate.',
    reasonAm: 'ከኤሌክትሮኒክ በር ይልቅ በእጅ ሰዓት የተመዘገበ ትክክለኛ ንባብ።',
    impactEn: 'Kept in history outside comparable trends and reporting. Override blocked for wrong timing method.',
    impactAm: 'ከተነጻጻሪ አዝማሚያ እና ሪፖርት ውጭ በታሪክ ውስጥ ይቀመጣል። ለተሳሳተ የጊዜ ዘዴ ማለፍ ታግዷል።',
    reviewable: false
  },
  {
    id: 'v4', athlete: 'Yonas Alemu Desta', reading: '2.61 s', method: 'Electronic gate', distance: '15m',
    outcome: 'protocol_deviation',
    reasonEn: 'Wrong distance (15m recorded instead of required 20m).',
    reasonAm: 'የተሳሳተ ርቀት (ከ20ሜ ይልቅ 15ሜ ተመዝግቧል)።',
    impactEn: 'Excluded from comparable trends and reporting. Override blocked for wrong distance.',
    impactAm: 'ከተነጻጻሪ አዝማሚያ እና ሪፖርት ውጭ ነው። ለተሳሳተ ርቀት ማለፍ ታግዷል።',
    reviewable: false
  },
  {
    id: 'v5', athlete: 'Dawit Bekele Tadesse', reading: '0.42 s', method: 'Electronic gate', distance: '20m',
    outcome: 'invalid',
    reasonEn: 'Impossible reading (beam false trigger).',
    reasonAm: 'የማይቻል ንባብ (የሴንሰር ስህተት)።',
    impactEn: 'Excluded from scoring. Retake attempt required.',
    impactAm: 'ከውጤት ውጭ ነው። እንደገና መሞከር ያስፈልጋል።',
    reviewable: false
  },
  {
    id: 'v6', athlete: 'Hanna Girma Alemu', reading: '1.90 s (10m only)', method: 'Electronic gate', distance: '20m',
    outcome: 'incomplete',
    reasonEn: 'Missing 20m finish reading.',
    reasonAm: 'የ20ሜ መጨረሻ ንባብ ይጎድላል።',
    impactEn: 'Incomplete attempt cannot produce an official score.',
    impactAm: 'ያልተሟላ ሙከራ ኦፊሴላዊ ውጤት አያመጣም።',
    reviewable: false
  }
]

export default function ValidationExceptions({ api, orgId, canReview, am }: { api?: SupabaseClient; orgId?: string; canReview: boolean; am: boolean }) {
  const t = tr(am)
  const [items, setItems] = useState<ReadingItem[]>(seedReadings)
  const [reason, setReason] = useState('')
  const [status, setStatus] = useState('')

  useEffect(() => {
    if (!api || !orgId) return
    void api.rpc('protocol_validation_command', {
      payload: { operation: 'evaluate_session', organization_id: orgId }
    }).then(() => {})
  }, [api, orgId])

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

  function reviewOutlier(id: string, action: 'approved' | 'rejected') {
    if (!reason.trim()) return setStatus(t('Enter a review reason before recording an outlier decision.', 'የልዩ እሴት ውሳኔ ከመመዝገብዎ በፊት ምክንያት ያስገቡ።'))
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
    if (api && orgId) {
      void api.rpc('protocol_validation_command', {
        payload: {
          operation: 'review_outlier_exception',
          organization_id: orgId,
          reading_id: id,
          decision: action,
          reason: reason.trim(),
          request_id: crypto.randomUUID()
        }
      }).then(() => {})
    }
  }

  return <section className="panel">
    <div className="row-card-head">
      <h2>{t('Protocol validation and exception review', 'የፕሮቶኮል ማረጋገጫ እና የልዩ ፈቃድ ግምገማ')}</h2>
      <span className="pill">20m Linear Sprint v1 · Electronic gate · 20m</span>
    </div>
    <p>{t('Original readings and decision history are always preserved. Authorized reviewers may resolve statistical outliers, while wrong distance or wrong timing method cannot be overridden.', 'ዋና ንባቦች እና የውሳኔ ታሪክ ሁልጊዜ ይጠበቃሉ። የተፈቀዱ ገምጋሚዎች ልዩ እሴቶችን መፍታት ይችላሉ፤ የተሳሳተ ርቀት ወይም የጊዜ ዘዴ ግን መታለፍ አይችልም።')}</p>
    {status && <p role="status">{status}</p>}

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
              <button type="button" className="primary" onClick={() => reviewOutlier(item.id, 'approved')}>
                <CheckCircle2 aria-hidden="true"/>{t('Approve outlier', 'ልዩ እሴት አጽድቅ')}
              </button>
              <button type="button" className="secondary" onClick={() => reviewOutlier(item.id, 'rejected')}>
                <ShieldAlert aria-hidden="true"/>{t('Reject outlier', 'ልዩ እሴት ውድቅ አድርግ')}
              </button>
            </div>
          </div>
        )}
      </article>
    ))}
  </section>
}
