import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { Camera, CheckCircle2, FileCheck2, RefreshCw, ShieldAlert, UserCheck, UserRound } from 'lucide-react'
import { humanizeError, tr } from './i18n'
import { uploadPrivateMedia } from './storage-media'
import { isId } from './workspace'
import type { AthleteRecord } from './athletes'

export type ConsentPurpose = 'participation' | 'id_photo' | 'optional_media' | 'history_sharing'
export type CanonicalConsentPurpose = 'registration' | 'assessment' | 'identification_photo' | 'recovery_data' | 'cross_org_sharing' | 'optional_media'
export type CanonicalConsentMethod = 'in_person_guardian' | 'adult_athlete_self'

const UI_TO_SQL_PURPOSE: Record<ConsentPurpose, CanonicalConsentPurpose> = {
  participation: 'assessment',
  id_photo: 'identification_photo',
  optional_media: 'optional_media',
  history_sharing: 'cross_org_sharing',
}

const SQL_TO_UI_PURPOSE: Record<string, ConsentPurpose> = {
  assessment: 'participation',
  participation: 'participation',
  identification_photo: 'id_photo',
  id_photo: 'id_photo',
  optional_media: 'optional_media',
  cross_org_sharing: 'history_sharing',
  history_sharing: 'history_sharing',
}

function normalizeConsentMethod(raw: unknown): CanonicalConsentMethod {
  return raw === 'adult_athlete_self' || raw === 'adult_self'
    ? 'adult_athlete_self'
    : 'in_person_guardian'
}

export interface PurposeDecision {
  status: 'granted' | 'withdrawn' | 'expired' | 'missing'
  method?: CanonicalConsentMethod
  decider?: string
  version: string
  recorded_at?: string
  expires_at?: string
  recorder?: string
}
export interface PhotoReplacement {
  replacement_id?: string
  previous_file_id?: string
  proposed_name: string
  status: 'pending_review' | 'confirmed' | 'held_investigation'
  requested_at: string
  note?: string
}
export interface ConsentRecord {
  purposes: Record<ConsentPurpose, PurposeDecision>
  replacement?: PhotoReplacement
  current_photo_evidence_id?: string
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

function parseConsentPayload(data: unknown): ConsentRecord {
  const base = defaultConsent()
  if (!data || typeof data !== 'object') return base
  const obj = data as Record<string, unknown>
  if (Array.isArray(obj.consents)) {
    // SQL list_consents orders newest-first (decided_at desc, id desc). Keep only the first/latest decision per purpose.
    const seen = new Set<ConsentPurpose>()
    for (const row of obj.consents) {
      if (!row || typeof row !== 'object') continue
      const c = row as Record<string, unknown>
      const p = SQL_TO_UI_PURPOSE[String(c.purpose ?? '')]
      if (p && p in base.purposes && !seen.has(p)) {
        seen.add(p)
        const expiresAt = typeof c.expires_at === 'string' ? c.expires_at : undefined
        const isExpired = Boolean(expiresAt && Number.isFinite(Date.parse(expiresAt)) && Date.parse(expiresAt) <= Date.now())
        let st: PurposeDecision['status'] = c.status === 'granted' || c.status === 'withdrawn' || c.status === 'expired'
          ? c.status
          : 'missing'
        if (st === 'granted' && isExpired) st = 'expired'
        base.purposes[p] = {
          status: st,
          method: normalizeConsentMethod(c.method),
          decider: typeof c.authorized_by_name === 'string'
            ? c.authorized_by_name
            : typeof c.decider_name === 'string'
              ? c.decider_name
              : typeof c.decider === 'string'
                ? c.decider
                : undefined,
          version: typeof c.wording_version === 'string' ? c.wording_version : typeof c.version === 'string' ? c.version : 'v1.0',
          recorded_at: typeof c.decided_at === 'string' ? c.decided_at : typeof c.recorded_at === 'string' ? c.recorded_at : undefined,
          expires_at: expiresAt,
          recorder: typeof c.recorded_by === 'string' ? c.recorded_by : undefined,
        }
      }
    }
  }
  if (Array.isArray(obj.evidence_files)) {
    // Only link a genuine profile_photo evidence record; never fall back to temporary ID documents (school_id / government_id) or consent forms.
    const currentPhoto = obj.evidence_files.find(item => {
      if (!item || typeof item !== 'object') return false
      const ev = item as Record<string, unknown>
      return ev.evidence_kind === 'profile_photo' && (ev.is_current === true || ev.is_current === undefined)
    }) as Record<string, unknown> | undefined
    if (currentPhoto) {
      const evId = typeof currentPhoto.evidence_id === 'string'
        ? currentPhoto.evidence_id
        : typeof currentPhoto.evidence_file_id === 'string'
          ? currentPhoto.evidence_file_id
          : typeof currentPhoto.id === 'string'
            ? currentPhoto.id
            : undefined
      if (evId && isId(evId)) base.current_photo_evidence_id = evId
    }
  }
  if (Array.isArray(obj.photo_replacements) && obj.photo_replacements.length > 0) {
    const rep = obj.photo_replacements[0] as Record<string, unknown>
    if (rep && typeof rep === 'object') {
      const st = rep.status === 'approved' || rep.status === 'confirmed'
        ? 'confirmed'
        : rep.status === 'held_investigation'
          ? 'held_investigation'
          : 'pending_review'
      base.replacement = {
        replacement_id: typeof rep.replacement_id === 'string' ? rep.replacement_id : typeof rep.id === 'string' ? rep.id : undefined,
        previous_file_id: typeof rep.previous_file_id === 'string' ? rep.previous_file_id : undefined,
        proposed_name: String(rep.proposed_file_ref ?? rep.proposed_name ?? rep.proposed_photo_ref ?? 'replacement.jpg'),
        status: st,
        requested_at: String(rep.requested_at ?? rep.created_at ?? ''),
        note: typeof rep.note === 'string' ? rep.note : undefined,
      }
    }
  }
  if (obj.purposes && typeof obj.purposes === 'object') {
    const pMap = obj.purposes as Record<string, Partial<PurposeDecision>>
    for (const p of Object.keys(base.purposes) as ConsentPurpose[]) {
      const entry = pMap[p]
      if (entry && (entry.status === 'granted' || entry.status === 'withdrawn' || entry.status === 'missing')) {
        base.purposes[p] = {
          status: entry.status,
          method: normalizeConsentMethod(entry.method),
          decider: typeof entry.decider === 'string' ? entry.decider : undefined,
          version: typeof entry.version === 'string' ? entry.version : 'v1.0',
          recorded_at: typeof entry.recorded_at === 'string' ? entry.recorded_at : undefined,
          recorder: typeof entry.recorder === 'string' ? entry.recorder : undefined,
        }
      }
    }
  }
  if (obj.replacement && typeof obj.replacement === 'object') {
    const rep = obj.replacement as Partial<PhotoReplacement>
    if (typeof rep.proposed_name === 'string' && rep.status) {
      base.replacement = {
        replacement_id: rep.replacement_id,
        previous_file_id: rep.previous_file_id,
        proposed_name: rep.proposed_name,
        status: rep.status,
        requested_at: rep.requested_at ?? '',
        note: typeof rep.note === 'string' ? rep.note : undefined,
      }
    }
  }
  return base
}

export default function ConsentPanel({ api, account, orgId, roster, initialAthleteId, isAdmin, am }: {
  api?: SupabaseClient
  account: string
  orgId: string
  roster: AthleteRecord[]
  initialAthleteId?: string
  isAdmin: boolean
  am: boolean
}) {
  const t = tr(am)
  const [records, setRecords] = useState<Record<string, ConsentRecord>>({})
  const [selectedId, setSelectedId] = useState<string>(() => initialAthleteId || roster[0]?.id || '')
  useEffect(() => {
    if (initialAthleteId) setSelectedId(initialAthleteId)
  }, [initialAthleteId])
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [reloadTick, setReloadTick] = useState(0)

  const athlete = roster.find(a => a.id === selectedId) ?? roster[0]
  const current = athlete ? (records[athlete.id] ?? defaultConsent()) : defaultConsent()
  const eligibleAdult = athlete ? isAdult(athlete.dob) : false

  const [method, setMethod] = useState<CanonicalConsentMethod>('in_person_guardian')
  const [decider, setDecider] = useState('')
  const [picked, setPicked] = useState<ConsentPurpose[]>(['participation'])
  const [proposedPhoto, setProposedPhoto] = useState('')
  const [holdBasis, setHoldBasis] = useState('')
  const [mediaUploading, setMediaUploading] = useState(false)
  const [tempIdPreview, setTempIdPreview] = useState<{ fileName: string; objectPath: string; fileRef: string; evidenceFileId: string | null; signedUrl: string | null } | null>(null)
  const [status, setStatus] = useState('')
  const [errorMsg, setErrorMsg] = useState('')

  useEffect(() => {
    if (!api || !athlete) return
    let active = true
    setLoading(true)
    setLoadError('')
    void api.rpc('consent_evidence_command', {
      payload: {
        operation: 'list_consents',
        organization_id: orgId,
        athlete_id: athlete.id,
      }
    }).then(res => {
      if (!active) return
      setLoading(false)
      if (res.error) {
        setLoadError(t('Could not load consent status for this athlete.', 'ለዚህ አትሌት የፈቃድ ሁኔታን መጫን አልተቻለም።'))
        return
      }
      const parsed = parseConsentPayload(res.data)
      setRecords(prev => ({
        ...prev,
        [athlete.id]: parsed
      }))
    })
    return () => { active = false }
  }, [api, orgId, athlete?.id, reloadTick])

  if (!athlete) {
    return <section className="panel">
      <h2>{t('Consent and photo updates', 'ፈቃድ እና የፎቶ ማሻሻያ')}</h2>
      <p role="status">{t('Register at least one athlete first to record consent by purpose or manage photo replacements.', 'በዓላማ ፈቃድ ለመመዝገብ ወይም የፎቶ መተካትን ለማስተዳደር መጀመሪያ ቢያንስ አንድ አትሌት ይመዝግቡ።')}</p>
    </section>
  }

  const effectiveMethod: CanonicalConsentMethod = eligibleAdult ? method : 'in_person_guardian'

  async function recordConsent() {
    setErrorMsg('')
    setStatus('')
    if (!decider.trim() || !picked.length) {
      return setStatus(t('Enter who gave the decision and choose at least one purpose.', 'ውሳኔውን የሰጠውን ሰው ያስገቡ እና ቢያንስ አንድ ዓላማ ይምረጡ።'))
    }
    const savedPurposes: ConsentPurpose[] = []
    if (api) {
      setBusy(true)
      try {
        for (const p of picked) {
          const res = await api.rpc('consent_evidence_command', {
            payload: {
              operation: 'record_consent',
              organization_id: orgId,
              athlete_id: athlete.id,
              purpose: UI_TO_SQL_PURPOSE[p],
              status: 'granted',
              method: effectiveMethod,
              authorized_by_name: decider.trim(),
              wording_version: 'v1.0',
              request_id: crypto.randomUUID(),
            }
          })
          if (res.error) {
            setErrorMsg(humanizeError(res.error, am, t('Could not save consent decision. Check permissions and retry.', 'የፈቃድ ውሳኔውን ማስቀመጥ አልተቻለም። ፈቃዶችን አረጋግጠው እንደገና ይሞክሩ።')))
            break
          }
          savedPurposes.push(p)
        }
      } finally {
        setBusy(false)
      }
    } else {
      savedPurposes.push(...picked)
    }
    if (!savedPurposes.length) return
    const now = new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
    const updatedPurposes = { ...current.purposes }
    for (const p of savedPurposes) {
      updatedPurposes[p] = {
        status: 'granted',
        method: effectiveMethod,
        decider: decider.trim(),
        version: 'v1.0',
        recorded_at: now,
        recorder: account.slice(0, 8)
      }
    }
    setRecords(prev => ({ ...prev, [athlete.id]: { ...current, purposes: updatedPurposes } }))
    if (savedPurposes.length === picked.length) {
      setStatus(t('Consent recorded by purpose.', 'ፈቃድ በዓላማ ተመዝግቧል።'))
      setDecider('')
    }
  }

  async function withdrawPurpose(purpose: ConsentPurpose) {
    setErrorMsg('')
    setStatus('')
    const prev = current.purposes[purpose]
    const withdrawMethod: CanonicalConsentMethod = prev.method ?? effectiveMethod
    const withdrawAuthorizer = prev.decider?.trim()
      || decider.trim()
      || (withdrawMethod === 'adult_athlete_self' ? `${athlete.given_name} ${athlete.father_name}`.trim() : 'Guardian (in-person)')
    const withdrawVersion = prev.version || 'v1.0'
    if (api) {
      setBusy(true)
      try {
        const res = await api.rpc('consent_evidence_command', {
          payload: {
            operation: 'record_consent',
            organization_id: orgId,
            athlete_id: athlete.id,
            purpose: UI_TO_SQL_PURPOSE[purpose],
            status: 'withdrawn',
            method: withdrawMethod,
            authorized_by_name: withdrawAuthorizer,
            wording_version: withdrawVersion,
            reason: 'Withdrawn by authorized staff',
            request_id: crypto.randomUUID(),
          }
        })
        if (res.error) {
          setErrorMsg(humanizeError(res.error, am, t('Could not withdraw consent purpose.', 'የፈቃድ ዓላማውን መሰረዝ አልተቻለም።')))
          return
        }
      } finally {
        setBusy(false)
      }
    }
    const now = new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
    const updatedPurposes = {
      ...current.purposes,
      [purpose]: {
        ...current.purposes[purpose],
        status: 'withdrawn' as const,
        method: withdrawMethod,
        decider: withdrawAuthorizer,
        version: withdrawVersion,
        recorded_at: now,
        recorder: account.slice(0, 8)
      }
    }
    setRecords(prevState => ({ ...prevState, [athlete.id]: { ...current, purposes: updatedPurposes } }))
    setStatus(t('Purpose withdrawn. Remaining granted purposes stay active.', 'ዓላማው ተሰርዟል። የተቀሩት የተፈቀዱ ዓላማዎች እንደነበሩ ይቆያሉ።'))
  }

  async function requestPhotoReplacement() {
    setErrorMsg('')
    setStatus('')
    if (!proposedPhoto.trim()) return setStatus(t('Enter a proposed replacement photo filename.', 'የታቀደ የምትክ ፎቶ ፋይል ስም ያስገቡ።'))
    let replacementId: string | undefined
    if (api) {
      setBusy(true)
      try {
        const res = await api.rpc('consent_evidence_command', {
          payload: {
            operation: 'request_photo_replacement',
            organization_id: orgId,
            athlete_id: athlete.id,
            proposed_file_ref: proposedPhoto.trim(),
            request_id: crypto.randomUUID(),
          }
        })
        if (res.error) {
          setErrorMsg(humanizeError(res.error, am, t('Could not submit photo replacement request.', 'የፎቶ መተካት ጥያቄውን ማቅረብ አልተቻለም።')))
          return
        }
        if (res.data && typeof res.data === 'object' && typeof (res.data as { replacement_id?: unknown }).replacement_id === 'string') {
          replacementId = (res.data as { replacement_id: string }).replacement_id
        }
      } finally {
        setBusy(false)
      }
    }
    const replacement: PhotoReplacement = {
      replacement_id: replacementId,
      previous_file_id: current.current_photo_evidence_id,
      proposed_name: proposedPhoto.trim(),
      status: 'pending_review',
      requested_at: new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
    }
    setRecords(prev => ({ ...prev, [athlete.id]: { ...current, replacement } }))
    setStatus(t('Replacement photo submitted. Current photo remains active until confirmed.', 'የምትክ ፎቶ ጥያቄ ቀርቧል። እስኪረጋገጥ ድረስ ነባሩ ፎቶ እንደነበረ ይቆያል።'))
    setProposedPhoto('')
  }

  async function decidePhoto(decision: 'confirmed' | 'held_investigation') {
    if (!current.replacement) return
    setErrorMsg('')
    setStatus('')
    let nextCurrentPhotoEvidenceId = current.current_photo_evidence_id
    if (api) {
      if (decision === 'confirmed') {
        const replacementId = current.replacement.replacement_id
        if (!replacementId || !isId(replacementId)) {
          setErrorMsg(t('Refresh consent records to obtain the replacement request identifier before approving.', 'ከማጽደቅዎ በፊት የምትክ ጥያቄ መለያውን ለማግኘት የፈቃድ መዝገቦችን ያድሱ።'))
          return
        }
        setBusy(true)
        try {
          const res = await api.rpc('consent_evidence_command', {
            payload: {
              operation: 'approve_photo_replacement',
              organization_id: orgId,
              replacement_id: replacementId,
              request_id: crypto.randomUUID(),
            }
          })
          if (res.error) {
            setErrorMsg(humanizeError(res.error, am, t('Could not record photo decision.', 'የፎቶ ውሳኔውን ማስቀመጥ አልተቻለም።')))
            return
          }
          if (res.data && typeof res.data === 'object') {
            const nf = (res.data as { new_file_id?: unknown }).new_file_id
            if (typeof nf === 'string' && isId(nf)) nextCurrentPhotoEvidenceId = nf
          }
        } finally {
          setBusy(false)
        }
      } else {
        const evidenceFileId = current.replacement.previous_file_id ?? current.current_photo_evidence_id
        if (!evidenceFileId || !isId(evidenceFileId)) {
          setErrorMsg(t('No verified previous profile-photo evidence record is linked for an investigation hold. Refresh consent records first.', 'ለምርመራ መያዣ የተገናኘ የተረጋገጠ የቀድሞ የመገለጫ ፎቶ ማስረጃ መዝገብ የለም። መጀመሪያ የፈቃድ መዝገቦችን ያድሱ።'))
          return
        }
        const basis = holdBasis.trim() || 'Identity investigation hold requested by reviewer'
        setBusy(true)
        try {
          const res = await api.rpc('consent_evidence_command', {
            payload: {
              operation: 'place_evidence_hold',
              organization_id: orgId,
              evidence_file_id: evidenceFileId,
              basis,
              request_id: crypto.randomUUID(),
            }
          })
          if (res.error) {
            setErrorMsg(humanizeError(res.error, am, t('Could not record photo decision.', 'የፎቶ ውሳኔውን ማስቀመጥ አልተቻለም።')))
            return
          }
        } finally {
          setBusy(false)
        }
      }
    }
    const updated: PhotoReplacement = {
      ...current.replacement,
      status: decision,
      note: decision === 'held_investigation'
        ? t('Previous photo held for identity investigation. No document preview exposed.', 'የቀድሞው ፎቶ ለማንነት ምርመራ ተይዟል። የሰነድ ቅድመ-እይታ አይታይም።')
        : t('Replacement photo confirmed after identity check.', 'የምትክ ፎቶ ከማንነት ማረጋገጫ በኋላ ጸድቋል።')
    }
    setRecords(prev => ({
      ...prev,
      [athlete.id]: { ...current, current_photo_evidence_id: nextCurrentPhotoEvidenceId, replacement: updated }
    }))
    setHoldBasis('')
    setStatus(decision === 'confirmed'
      ? t('Photo replacement confirmed.', 'የፎቶ መተካት ጸድቋል።')
      : t('Previous photo held for investigation.', 'የቀድሞው ፎቶ ለምርመራ ተይዟል።'))
  }

  const idPhotoWithdrawn = current.purposes.id_photo.status === 'withdrawn'

  return <div className="stack-col">
    <section className="panel">
      <div className="row-card-head">
        <h2>{t('Consent and assent', 'ፈቃድ እና ስምምነት')}</h2>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <span className="pill">{t('Wording v1.0', 'ቃላት v1.0')}</span>
          {api && (
            <button type="button" className="secondary" style={{ minHeight: 44 }} onClick={() => setReloadTick(n => n + 1)}>
              <RefreshCw aria-hidden="true"/>{t('Refresh', 'አድስ')}
            </button>
          )}
        </div>
      </div>
      <label>{t('Select athlete', 'አትሌት ይምረጡ')}
        <select aria-label={t('Select athlete', 'አትሌት ይምረጡ')} value={athlete.id} onChange={e => setSelectedId(e.target.value)}>
          {roster.map(a => <option key={a.id} value={a.id}>{a.given_name} {a.father_name} {a.grandfather_name} ({a.dob})</option>)}
        </select>
      </label>

      {loading && <p role="status">{t('Loading consent records…', 'የፈቃድ መዝገቦች በመጫን ላይ…')}</p>}
      {loadError && <p role="alert">{loadError}</p>}

      <div className="setup-step">
        <h3><FileCheck2 aria-hidden="true"/> {t('Record authorization', 'ፈቃድ መዝግብ')}</h3>
        <div className="segmented" role="group" aria-label={t('Authorization method', 'የፈቃድ ዘዴ')}>
          <button type="button" aria-pressed={effectiveMethod === 'in_person_guardian'} onClick={() => setMethod('in_person_guardian')}>
            {t('In-person confirmation', 'በአካል ማረጋገጫ')}
          </button>
          {eligibleAdult && (
            <button type="button" aria-pressed={effectiveMethod === 'adult_athlete_self'} onClick={() => setMethod('adult_athlete_self')}>
              {t('Adult self-consent', 'የአዋቂ የራስ ፈቃድ')}
            </button>
          )}
        </div>
        {!eligibleAdult && <p>{t('Adult self-consent is hidden for athletes under 18. Neither option requires an athlete or guardian account.', 'ከ18 ዓመት በታች ለሆኑ አትሌቶች የአዋቂ የራስ ፈቃድ ተደብቋል። ሁለቱም አማራጮች የአትሌት ወይም የአሳዳጊ መለያ አይፈልጉም።')}</p>}
        <label>{effectiveMethod === 'adult_athlete_self' ? t('Adult athlete name', 'የአዋቂ አትሌት ስም') : t('Guardian or decision maker', 'አሳዳጊ ወይም ውሳኔ ሰጪ')}
          <input value={decider} onChange={e => setDecider(e.target.value)} placeholder={effectiveMethod === 'adult_athlete_self' ? `${athlete.given_name} ${athlete.father_name}` : t('Parent / Guardian full name', 'የወላጅ / አሳዳጊ ሙሉ ስም')}/>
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
        <button type="button" className="primary" disabled={busy} onClick={() => { void recordConsent() }}>
          <UserCheck aria-hidden="true"/>{t('Save consent decision', 'የፈቃድ ውሳኔን አስቀምጥ')}
        </button>
      </div>

      {errorMsg && <p role="alert">{errorMsg}</p>}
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
              {entry.status === 'granted'
                ? t('Granted', 'ተፈቅዷል')
                : entry.status === 'withdrawn'
                  ? t('Withdrawn', 'ተሰርዟል')
                  : entry.status === 'expired'
                    ? t('Expired', 'ጊዜው አልፏል')
                    : t('Not recorded', 'አልተመዘገበም')}
            </span>
          </div>
          {entry.recorded_at && (
            <p>{entry.method === 'adult_athlete_self' ? t('Adult self-consent', 'የአዋቂ የራስ ፈቃድ') : t('In-person confirmation', 'በአካል ማረጋገጫ')} · {entry.decider} · {entry.version} · {entry.recorded_at}</p>
          )}
          {entry.status !== 'granted' && <p>{am ? purposeMeta[p].blockedAm : purposeMeta[p].blockedEn}</p>}
          {entry.status === 'granted' && (
            <div className="actions">
              <button type="button" className="secondary" disabled={busy} onClick={() => { void withdrawPurpose(p) }}>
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
          <label>{t('Upload replacement photo', 'ምትክ ፎቶ ይጫኑ')}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              aria-label={t('Upload replacement photo', 'ምትክ ፎቶ ይጫኑ')}
              disabled={busy || mediaUploading}
              onChange={async e => {
                const file = e.target.files?.[0]
                if (!file) return
                setErrorMsg('')
                if (!api) {
                  setProposedPhoto(file.name)
                  return
                }
                setMediaUploading(true)
                const res = await uploadPrivateMedia(api, {
                  organizationId: orgId,
                  athleteId: athlete.id,
                  kind: 'athlete_photo',
                  purpose: 'photo_replacement',
                  file,
                })
                setMediaUploading(false)
                if (res.error || !res.data) {
                  setErrorMsg(res.error ?? t('Could not upload replacement photo.', 'ምትክ ፎቶውን መጫን አልተቻለም።'))
                  return
                }
                setProposedPhoto(res.data.fileRef)
                setStatus(t('Replacement photo uploaded privately. Submit request to route for reviewer confirmation.', 'ምትክ ፎቶ በግል ተጭኗል። ለገምጋሚ ማረጋገጫ ጥያቄውን ያቅርቡ።'))
              }}
            />
          </label>
          <label>{t('Proposed replacement photo', 'የታቀደ ምትክ ፎቶ')}
            <input placeholder="updated-photo.jpg" value={proposedPhoto} onChange={e => setProposedPhoto(e.target.value)}/>
          </label>
          <button type="button" className="secondary" style={{ marginTop: '0.5rem' }} disabled={busy} onClick={() => { void requestPhotoReplacement() }}>
            {t('Request photo replacement', 'የፎቶ መተካት ጠይቅ')}
          </button>
        </>}

        {current.replacement && <div className="callout" style={{ marginTop: '0.75rem' }}>
          <strong>{t('Replacement status', 'የምትክ ሁኔታ')}: {current.replacement.status === 'pending_review' ? t('Pending identity confirmation', 'የማንነት ማረጋገጫ ይጠብቃል') : current.replacement.status === 'confirmed' ? t('Confirmed', 'ጸድቋል') : t('Previous photo held for investigation', 'የቀድሞው ፎቶ ለምርመራ ተይዟል')}</strong>
          {isAdmin && <p>{t('Proposed file (reviewer only)', 'የታቀደ ፋይል (ለገምጋሚ ብቻ)')}: {current.replacement.proposed_name}</p>}
          {current.replacement.note && <p>{current.replacement.note}</p>}
          {isAdmin && current.replacement.status === 'pending_review' && <>
            <label style={{ marginTop: '0.5rem' }}>{t('Investigation hold basis (optional)', 'የምርመራ መያዣ ምክንያት (አማራጭ)')}
              <input
                value={holdBasis}
                onChange={e => setHoldBasis(e.target.value)}
                placeholder={t('Identity review hold reference', 'የማንነት ግምገማ መያዣ ማጣቀሻ')}
              />
            </label>
            <div className="actions" style={{ marginTop: '0.5rem' }}>
              <button type="button" className="primary" disabled={busy} onClick={() => { void decidePhoto('confirmed') }}>
                <CheckCircle2 aria-hidden="true"/>{t('Confirm photo replacement', 'የፎቶ መተካትን አረጋግጥ')}
              </button>
              <button type="button" className="secondary" disabled={busy} onClick={() => { void decidePhoto('held_investigation') }}>
                <ShieldAlert aria-hidden="true"/>{t('Hold previous photo for investigation', 'የቀድሞውን ፎቶ ለምርመራ ያዝ')}
              </button>
            </div>
          </>}
        </div>}
      </div>

      <div className="setup-step">
        <h3><FileCheck2 aria-hidden="true"/> {t('Consent evidence & temporary ID verification', 'የፈቃድ ማስረጃ እና ጊዜያዊ የመታወቂያ ማረጋገጫ')}</h3>
        <p>{t('Upload signed consent forms or temporary ID documents to private storage. Temporary ID previews are cleared immediately once verified and purged.', 'የተፈረሙ የፈቃድ ቅጾችን ወይም ጊዜያዊ የመታወቂያ ሰነዶችን ወደ ግል ማከማቻ ይጫኑ። ጊዜያዊ መታወቂያ ከተረጋገጠ እና ከተሰረዘ በኋላ ቅድመ እይታው ወዲያውኑ ይጸዳል።')}</p>
        <label>{t('Upload consent or temporary ID document', 'የፈቃድ ወይም ጊዜያዊ መታወቂያ ሰነድ ይጫኑ')}
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp,application/pdf"
            aria-label={t('Upload consent or temporary ID document', 'የፈቃድ ወይም ጊዜያዊ መታወቂያ ሰነድ ይጫኑ')}
            disabled={busy || mediaUploading}
            onChange={async e => {
              const file = e.target.files?.[0]
              if (!file) return
              setErrorMsg('')
              if (!api) {
                setTempIdPreview({ fileName: file.name, objectPath: file.name, fileRef: file.name, evidenceFileId: null, signedUrl: null })
                return
              }
              setMediaUploading(true)
              const res = await uploadPrivateMedia(api, {
                organizationId: orgId,
                athleteId: athlete.id,
                kind: 'temp_id_doc',
                purpose: 'school_id',
                file,
              })
              if (res.error || !res.data) {
                setMediaUploading(false)
                setErrorMsg(res.error ?? t('Could not upload verification document.', 'የማረጋገጫ ሰነዱን መጫን አልተቻለም።'))
                return
              }
              let evidenceFileId: string | null = null
              if (isAdmin) {
                const regRes = await api.rpc('consent_evidence_command', {
                  payload: {
                    operation: 'register_evidence',
                    organization_id: orgId,
                    athlete_id: athlete.id,
                    evidence_kind: 'school_id',
                    file_ref: res.data.fileRef,
                    request_id: crypto.randomUUID(),
                  }
                })
                if (regRes.error) {
                  setMediaUploading(false)
                  setErrorMsg(humanizeError(regRes.error, am, t('Document uploaded to storage, but evidence registration failed. Retry before verifying and purging.', 'ሰነዱ ወደ ማከማቻ ተጭኗል፣ ነገር ግን የማስረጃ ምዝገባ አልተሳካም። ከማረጋገጥ እና ከማጽዳት በፊት እንደገና ይሞክሩ።')))
                  return
                }
                const regObj = (regRes.data && typeof regRes.data === 'object' ? regRes.data : {}) as Record<string, unknown>
                const idVal = typeof regObj.evidence_file_id === 'string' && isId(regObj.evidence_file_id)
                  ? regObj.evidence_file_id
                  : typeof regObj.evidence_id === 'string' && isId(regObj.evidence_id)
                    ? regObj.evidence_id
                    : null
                if (!idVal) {
                  setMediaUploading(false)
                  setErrorMsg(t('Evidence registration did not return a valid evidence UUID. Refresh before verifying and purging.', 'የማስረጃ ምዝገባ ትክክለኛ የማስረጃ UUID አልመለሰም። ከማጽዳት በፊት ያድሱ።'))
                  return
                }
                evidenceFileId = idVal
              }
              setMediaUploading(false)
              setTempIdPreview({
                fileName: res.data.fileName,
                objectPath: res.data.objectPath,
                fileRef: res.data.fileRef,
                evidenceFileId,
                signedUrl: res.data.signedUrl,
              })
              setStatus(t('Temporary verification document uploaded privately.', 'ጊዜያዊ የማረጋገጫ ሰነድ በግል ተጭኗል።'))
            }}
          />
        </label>
        {tempIdPreview && (
          <div className="callout" style={{ marginTop: '0.75rem' }}>
            <div className="row-card-head">
              <strong>{tempIdPreview.fileName}</strong>
              <span className="pill pill-accent">{t('Temporary ID on file', 'ጊዜያዊ መታወቂያ ተመዝግቧል')}</span>
            </div>
            {tempIdPreview.signedUrl && (
              <p style={{ margin: '0.25rem 0' }}>{t('Signed preview URL active (expires in 5 min).', 'የተፈረመ ቅድመ እይታ አገናኝ ንቁ ነው (በ5 ደቂቃ ያበቃል)።')}</p>
            )}
            <div className="actions" style={{ marginTop: '0.5rem' }}>
              <button
                type="button"
                className="primary"
                disabled={busy || Boolean(api && (!tempIdPreview.evidenceFileId || !isId(tempIdPreview.evidenceFileId)))}
                onClick={async () => {
                  setErrorMsg('')
                  if (api) {
                    if (!tempIdPreview.evidenceFileId || !isId(tempIdPreview.evidenceFileId)) {
                      setErrorMsg(t('Temporary ID evidence record must have a verified server UUID before purging.', 'ጊዜያዊ የመታወቂያ ማስረጃ ከመጽዳቱ በፊት የተረጋገጠ የአገልጋይ UUID ሊኖረው ይገባል።'))
                      return
                    }
                    setBusy(true)
                    const res = await api.rpc('consent_evidence_command', {
                      payload: {
                        operation: 'verify_and_purge_id',
                        organization_id: orgId,
                        evidence_file_id: tempIdPreview.evidenceFileId,
                        verification_method: 'in_person_visual',
                        request_id: crypto.randomUUID(),
                      }
                    })
                    setBusy(false)
                    if (res.error) {
                      setErrorMsg(humanizeError(res.error, am, t('Could not purge temporary ID document.', 'ጊዜያዊ የመታወቂያ ሰነዱን ማጽዳት አልተቻለም።')))
                      return
                    }
                  }
                  setTempIdPreview(null)
                  setStatus(t('Identity verified and temporary ID document purged. Preview cleared.', 'ማንነት ተረጋግጦ ጊዜያዊ የመታወቂያ ሰነድ ተሰርዟል። ቅድመ እይታ ተጽድቷል።'))
                }}
              >
                <CheckCircle2 aria-hidden="true"/>{t('Verify & purge temporary ID', 'አረጋግጥ እና ጊዜያዊ መታወቂያን አጽዳ')}
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  </div>
}
