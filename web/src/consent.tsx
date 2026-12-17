import { useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { Camera, CheckCircle2, FileCheck2, ShieldAlert, UserCheck, UserRound } from 'lucide-react'
import { tr } from './i18n'
import type { AthleteRecord } from './athletes'

export type ConsentPurpose = 'participation' | 'id_photo' | 'optional_media' | 'history_sharing'
export interface PurposeDecision {
  status: 'granted' | 'withdrawn' | 'missing'
  method?: 'in_person' | 'adult_self'
  decider?: string
  version: string
  recorded_at?: string
  recorder?: string
}
export interface PhotoReplacement {
  proposed_name: string
  status: 'pending_review' | 'confirmed' | 'held_investigation'
  requested_at: string
  note?: string
}
export interface ConsentRecord {
  purposes: Record<ConsentPurpose, PurposeDecision>
  replacement?: PhotoReplacement
}

const purposeMeta: Record<ConsentPurpose, { en: string; am: string; blockedEn: string; blockedAm: string }> = {
  participation: {
    en: 'Participation & assessment',
    am: 'ተሳትፎ እና ምዘና',
    blockedEn: 'Assessment entry is blocked until participation consent is active.',
    blockedAm: 'የተሳትፎ ፈቃድ እስኪነቃ የምዘና ምዝገባ ታግዷል።'
  },
  id_photo: {
    en: 'Identification photo',
    am: 'የመታወቂያ ፎቶ',
    blockedEn: 'Photo upload is hidden; neutral avatar and exception workflow apply.',
    blockedAm: 'የፎቶ መጫኛ ተደብቋል፤ ገለልተኛ አምሳያ እና ልዩ ፈቃድ ይሠራሉ።'
  },
  optional_media: {
    en: 'Optional media use',
    am: 'አማራጭ የሚዲያ አጠቃቀም',
    blockedEn: 'Optional media publishing is disabled. Core assessments remain unaffected.',
    blockedAm: 'አማራጭ የሚዲያ ሕትመት ተዘግቷል። ዋና ምዘናዎች አይነኩም።'
  },
  history_sharing: {
    en: 'Transfer & history sharing',
    am: 'ዝውውር እና ታሪክ ማጋራት',
    blockedEn: 'Cross-organization verified history sharing is paused until authorized.',
    blockedAm: 'በድርጅቶች መካከል የተረጋገጠ ታሪክ ማጋራት ፈቃድ እስኪሰጥ ቆሟል።'
  }
}

const defaultConsent = (): ConsentRecord => ({
  purposes: {
    participation: { status: 'missing', version: 'v1.0' },
    id_photo: { status: 'missing', version: 'v1.0' },
    optional_media: { status: 'missing', version: 'v1.0' },
    history_sharing: { status: 'missing', version: 'v1.0' },
  }
})

function isAdult(dob: string) {
  const birth = Date.parse(dob)
  if (!Number.isFinite(birth)) return false
  const ageYears = (Date.now() - birth) / (365.25 * 86400 * 1000)
  return ageYears >= 18
}

function loadMap(key: string): Record<string, ConsentRecord> {
  try {
    const parsed = JSON.parse(sessionStorage.getItem(key) ?? '{}')
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch { return {} }
}

export default function ConsentPanel({ api, account, orgId, roster, isAdmin, am }: {
  api?: SupabaseClient
  account: string
  orgId: string
  roster: AthleteRecord[]
  isAdmin: boolean
  am: boolean
}) {
  const t = tr(am)
  const key = `ams:consent:${account}:${orgId}`
  const [records, setRecords] = useState<Record<string, ConsentRecord>>(() => loadMap(key))
  const [selectedId, setSelectedId] = useState<string>(() => roster[0]?.id ?? '')
  const athlete = roster.find(a => a.id === selectedId) ?? roster[0]
  const current = athlete ? (records[athlete.id] ?? defaultConsent()) : defaultConsent()
  const eligibleAdult = athlete ? isAdult(athlete.dob) : false

  const [method, setMethod] = useState<'in_person' | 'adult_self'>('in_person')
  const [decider, setDecider] = useState('')
  const [picked, setPicked] = useState<ConsentPurpose[]>(['participation'])
  const [proposedPhoto, setProposedPhoto] = useState('')
  const [status, setStatus] = useState('')

  function persist(next: Record<string, ConsentRecord>, msg: string) {
    setRecords(next)
    try {
      sessionStorage.setItem(key, JSON.stringify(next))
      setStatus(msg)
    } catch {
      setStatus(t('Could not save in this tab.', 'በዚህ ትር ውስጥ ማስቀመጥ አልተቻለም።'))
    }
  }

  if (!athlete) {
    return <section className="panel">
      <h2>{t('Consent and photo updates', 'ፈቃድ እና የፎቶ ማሻሻያ')}</h2>
      <p>{t('Register at least one athlete first to record consent by purpose or manage photo replacements.', 'በዓላማ ፈቃድ ለመመዝገብ ወይም የፎቶ መተካትን ለማስተዳደር መጀመሪያ ቢያንስ አንድ አትሌት ይመዝግቡ።')}</p>
    </section>
  }

  const effectiveMethod = eligibleAdult ? method : 'in_person'

  function recordConsent() {
    if (!decider.trim() || !picked.length) {
      return setStatus(t('Enter who gave the decision and choose at least one purpose.', 'ውሳኔውን የሰጠውን ሰው ያስገቡ እና ቢያንስ አንድ ዓላማ ይምረጡ።'))
    }
    const now = new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
    const updatedPurposes = { ...current.purposes }
    for (const p of picked) {
      updatedPurposes[p] = {
        status: 'granted',
        method: effectiveMethod,
        decider: decider.trim(),
        version: 'v1.0',
        recorded_at: now,
        recorder: account.slice(0, 8)
      }
    }
    persist(
      { ...records, [athlete.id]: { ...current, purposes: updatedPurposes } },
      t('Consent recorded by purpose in this tab.', 'ፈቃድ በዓላማ በዚህ ትር ውስጥ ተመዝግቧል።')
    )
    if (api) {
      void api.rpc('consent_evidence_command', {
        payload: {
          operation: 'record_consent',
          organization_id: orgId,
          athlete_id: athlete.id,
          method: effectiveMethod,
          decider_name: decider.trim(),
          purposes: picked,
          status: 'granted',
          request_id: crypto.randomUUID()
        }
      }).then(() => {})
    }
    setDecider('')
  }

  function withdrawPurpose(purpose: ConsentPurpose) {
    const now = new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
    const updatedPurposes = {
      ...current.purposes,
      [purpose]: {
        ...current.purposes[purpose],
        status: 'withdrawn' as const,
        recorded_at: now,
        recorder: account.slice(0, 8)
      }
    }
    persist(
      { ...records, [athlete.id]: { ...current, purposes: updatedPurposes } },
      t('Purpose withdrawn. Remaining granted purposes stay active.', 'ዓላማው ተሰርዟል። የተቀሩት የተፈቀዱ ዓላማዎች እንደነበሩ ይቆያሉ።')
    )
    if (api) {
      void api.rpc('consent_evidence_command', {
        payload: {
          operation: 'record_consent',
          organization_id: orgId,
          athlete_id: athlete.id,
          purposes: [purpose],
          status: 'withdrawn',
          request_id: crypto.randomUUID()
        }
      }).then(() => {})
    }
  }

  function requestPhotoReplacement() {
    if (!proposedPhoto.trim()) return setStatus(t('Enter a proposed replacement photo filename.', 'የታቀደ የምትክ ፎቶ ፋይል ስም ያስገቡ።'))
    const replacement: PhotoReplacement = {
      proposed_name: proposedPhoto.trim(),
      status: 'pending_review',
      requested_at: new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
    }
    persist(
      { ...records, [athlete.id]: { ...current, replacement } },
      t('Replacement photo submitted. Current photo remains active until confirmed.', 'የምትክ ፎቶ ጥያቄ ቀርቧል። እስኪረጋገጥ ድረስ ነባሩ ፎቶ እንደነበረ ይቆያል።')
    )
    if (api) {
      void api.rpc('consent_evidence_command', {
        payload: {
          operation: 'request_photo_replacement',
          organization_id: orgId,
          athlete_id: athlete.id,
          proposed_name: proposedPhoto.trim(),
          request_id: crypto.randomUUID()
        }
      }).then(() => {})
    }
    setProposedPhoto('')
  }

  function decidePhoto(decision: 'confirmed' | 'held_investigation') {
    if (!current.replacement) return
    const updated: PhotoReplacement = {
      ...current.replacement,
      status: decision,
      note: decision === 'held_investigation'
        ? t('Previous photo held for identity investigation. No document preview exposed.', 'የቀድሞው ፎቶ ለማንነት ምርመራ ተይዟል። የሰነድ ቅድመ-እይታ አይታይም።')
        : t('Replacement photo confirmed after identity check.', 'የምትክ ፎቶ ከማንነት ማረጋገጫ በኋላ ጸድቋል።')
    }
    persist(
      { ...records, [athlete.id]: { ...current, replacement: updated } },
      decision === 'confirmed'
        ? t('Photo replacement confirmed.', 'የፎቶ መተካት ጸድቋል።')
        : t('Previous photo held for investigation.', 'የቀድሞው ፎቶ ለምርመራ ተይዟል።')
    )
    if (api) {
      void api.rpc('consent_evidence_command', {
        payload: {
          operation: decision === 'confirmed' ? 'approve_photo_replacement' : 'place_evidence_hold',
          organization_id: orgId,
          athlete_id: athlete.id,
          request_id: crypto.randomUUID()
        }
      }).then(() => {})
    }
  }

  const idPhotoWithdrawn = current.purposes.id_photo.status === 'withdrawn'

  return <div className="split-layout">
    <section className="panel">
      <div className="row-card-head">
        <h2>{t('Consent and assent', 'ፈቃድ እና ስምምነት')}</h2>
        <span className="pill">{t('Wording v1.0', 'ቃላት v1.0')}</span>
      </div>
      <label>{t('Select athlete', 'አትሌት ይምረጡ')}
        <select aria-label={t('Select athlete', 'አትሌት ይምረጡ')} value={athlete.id} onChange={e => setSelectedId(e.target.value)}>
          {roster.map(a => <option key={a.id} value={a.id}>{a.given_name} {a.father_name} {a.grandfather_name} ({a.dob})</option>)}
        </select>
      </label>

      <div className="setup-step">
        <h3><FileCheck2 aria-hidden="true"/> {t('Record authorization', 'ፈቃድ መዝግብ')}</h3>
        <div className="segmented" role="group" aria-label={t('Authorization method', 'የፈቃድ ዘዴ')}>
          <button type="button" aria-pressed={effectiveMethod === 'in_person'} onClick={() => setMethod('in_person')}>
            {t('In-person confirmation', 'በአካል ማረጋገጫ')}
          </button>
          {eligibleAdult && (
            <button type="button" aria-pressed={effectiveMethod === 'adult_self'} onClick={() => setMethod('adult_self')}>
              {t('Adult self-consent', 'የአዋቂ የራስ ፈቃድ')}
            </button>
          )}
        </div>
        {!eligibleAdult && <p>{t('Adult self-consent is hidden for athletes under 18. Neither option requires an athlete or guardian account.', 'ከ18 ዓመት በታች ለሆኑ አትሌቶች የአዋቂ የራስ ፈቃድ ተደብቋል። ሁለቱም አማራጮች የአትሌት ወይም የአሳዳጊ መለያ አይፈልጉም።')}</p>}
        <label>{effectiveMethod === 'adult_self' ? t('Adult athlete name', 'የአዋቂ አትሌት ስም') : t('Guardian or decision maker', 'አሳዳጊ ወይም ውሳኔ ሰጪ')}
          <input value={decider} onChange={e => setDecider(e.target.value)} placeholder={effectiveMethod === 'adult_self' ? `${athlete.given_name} ${athlete.father_name}` : t('Parent / Guardian full name', 'የወላጅ / አሳዳጊ ሙሉ ስም')}/>
        </label>
        <div className="permissions-grid">
          {(Object.keys(purposeMeta) as ConsentPurpose[]).map(p => (
            <label className="check" key={p}>
              <input
                type="checkbox"
                checked={picked.includes(p)}
                onChange={e => setPicked(e.target.checked ? [...picked, p] : picked.filter(x => x !== p))}
              />
              {am ? purposeMeta[p].am : purposeMeta[p].en}
            </label>
          ))}
        </div>
        <button type="button" className="primary" onClick={recordConsent}>
          <UserCheck aria-hidden="true"/>{t('Save consent decision', 'የፈቃድ ውሳኔን አስቀምጥ')}
        </button>
      </div>

      <p role="status">{status}</p>
    </section>

    <section className="panel">
      <h2>{t('Purpose status and photo updates', 'የዓላማ ሁኔታ እና የፎቶ ማሻሻያ')}</h2>
      {(Object.keys(purposeMeta) as ConsentPurpose[]).map(p => {
        const entry = current.purposes[p]
        return <article className="row-card" key={p}>
          <div className="row-card-head">
            <strong>{am ? purposeMeta[p].am : purposeMeta[p].en}</strong>
            <span className={entry.status === 'granted' ? 'pill pill-accent' : 'pill'}>
              {entry.status === 'granted' ? t('Granted', 'ተፈቅዷል') : entry.status === 'withdrawn' ? t('Withdrawn', 'ተሰርዟል') : t('Not recorded', 'አልተመዘገበም')}
            </span>
          </div>
          {entry.recorded_at && (
            <p>{entry.method === 'adult_self' ? t('Adult self-consent', 'የአዋቂ የራስ ፈቃድ') : t('In-person confirmation', 'በአካል ማረጋገጫ')} · {entry.decider} · {entry.version} · {entry.recorded_at}</p>
          )}
          {entry.status !== 'granted' && <p>{am ? purposeMeta[p].blockedAm : purposeMeta[p].blockedEn}</p>}
          {entry.status === 'granted' && (
            <div className="actions">
              <button type="button" className="secondary" onClick={() => withdrawPurpose(p)}>
                {t('Withdraw', 'ሰርዝ')} {am ? purposeMeta[p].am : purposeMeta[p].en}
              </button>
            </div>
          )}
        </article>
      })}

      <div className="setup-step">
        <h3><Camera aria-hidden="true"/> {t('Photo replacement', 'ፎቶ መተካት')}</h3>
        {idPhotoWithdrawn ? (
          <div className="row-card-head">
            <span className="icon-tile" aria-label={t('Neutral avatar', 'ገለልተኛ አምሳያ')}><UserRound aria-hidden="true"/></span>
            <p>{t('Identification photo permission is withdrawn. Upload control is hidden.', 'የመታወቂያ ፎቶ ፈቃድ ተሰርዟል። የመጫኛ ቁጥጥሩ ተደብቋል።')}</p>
          </div>
        ) : <>
          <p>{t('Current photo stays active until an authorized reviewer confirms the replacement.', 'የተፈቀደ ገምጋሚ ምትኩን እስኪያረጋግጥ ድረስ ነባሩ ፎቶ ንቁ ሆኖ ይቆያል።')}</p>
          <label>{t('Proposed replacement photo', 'የታቀደ ምትክ ፎቶ')}
            <input placeholder="updated-photo.jpg" value={proposedPhoto} onChange={e => setProposedPhoto(e.target.value)}/>
          </label>
          <button type="button" className="secondary" style={{ marginTop: '0.5rem' }} onClick={requestPhotoReplacement}>
            {t('Request photo replacement', 'የፎቶ መተካት ጠይቅ')}
          </button>
        </>}

        {current.replacement && <div className="callout" style={{ marginTop: '0.75rem' }}>
          <strong>{t('Replacement status', 'የምትክ ሁኔታ')}: {current.replacement.status === 'pending_review' ? t('Pending identity confirmation', 'የማንነት ማረጋገጫ ይጠብቃል') : current.replacement.status === 'confirmed' ? t('Confirmed', 'ጸድቋል') : t('Previous photo held for investigation', 'የቀድሞው ፎቶ ለምርመራ ተይዟል')}</strong>
          {isAdmin && <p>{t('Proposed file (reviewer only)', 'የታቀደ ፋይል (ለገምጋሚ ብቻ)')}: {current.replacement.proposed_name}</p>}
          {current.replacement.note && <p>{current.replacement.note}</p>}
          {isAdmin && current.replacement.status === 'pending_review' && <div className="actions" style={{ marginTop: '0.5rem' }}>
            <button type="button" className="primary" onClick={() => decidePhoto('confirmed')}>
              <CheckCircle2 aria-hidden="true"/>{t('Confirm photo replacement', 'የፎቶ መተካትን አረጋግጥ')}
            </button>
            <button type="button" className="secondary" onClick={() => decidePhoto('held_investigation')}>
              <ShieldAlert aria-hidden="true"/>{t('Hold previous photo for investigation', 'የቀድሞውን ፎቶ ለምርመራ ያዝ')}
            </button>
          </div>}
        </div>}
      </div>
    </section>
  </div>
}
