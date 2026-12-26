import { lazy, Suspense, useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { motion } from 'motion/react'
import { EthiopianDatePicker as AmharicPicker } from 'ethiopian-date-picker-react'
import { EthiopianDatePicker as EnglishPicker } from 'virtual:english-picker'
import { GregorianDatePicker } from '@/components/ui/gregorian-date-picker'
import { Camera, CheckCircle2, GitMerge, RefreshCw, Search, ShieldAlert, UserCheck, UserRound, UserRoundPlus } from 'lucide-react'
import { tr } from './i18n'
import { uploadPrivateMedia } from './storage-media'
import type { IdentityState, ProvisionalAttempt } from './identity-cases'
import { scopeLabel, type WorkspaceAssignment } from './workspace'

const ConsentPanel = lazy(() => import('./consent'))
const TransfersPanel = lazy(() => import('./transfers'))
const RosterImport = lazy(() => import('./roster-import'))
const HistoricalImport = lazy(() => import('./historical-import'))
const AthleteProfile = lazy(() => import('./athlete-profile'))

export interface AthleteRecord {
  id: string
  ams_number: string | null
  given_name: string
  father_name: string
  grandfather_name: string
  dob: string
  branch: string
  status: 'active' | 'provisional'
  identity_state: IdentityState
  photo_mode: 'granted' | 'declined'
  photo_name?: string
  exception_status: 'none' | 'pending_review' | 'approved'
  exception_method?: string
  matched_ams?: string
  attempts: ProvisionalAttempt[]
  escalation_reason?: string
}

type LookupOutcome =
  | { kind: 'idle' }
  | { kind: 'not_found' }
  | { kind: 'invalid_code' }
  | { kind: 'confirmed'; ams_number: string }
  | { kind: 'possible_duplicate'; matched_ams: string }
  | { kind: 'clear' }

function parseAthleteRow(raw: unknown, fallbackBranch: string): AthleteRecord | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const id = String(r.id ?? r.athlete_id ?? r.enrolment_id ?? '')
  if (!id) return null
  const given = String(r.given_name ?? '')
  const father = String(r.father_name ?? '')
  const grandfather = String(r.grandfather_name ?? '')
  if (!given && !father) return null
  const statusVal = r.status === 'provisional' || r.is_provisional === true ? 'provisional' : 'active'
  const idStateRaw = String(r.identity_state ?? r.identity_status ?? (statusVal === 'provisional' ? 'pending_review' : 'verified'))
  const identity_state: IdentityState = (['unverified', 'pending_review', 'verified', 'disputed'].includes(idStateRaw)
    ? idStateRaw
    : 'unverified') as IdentityState
  const photoDeclined = r.photo_mode === 'declined' || r.photo_declined === true || (r.photo_ref === null && r.photo_exception_approved === true)
  const exStatusRaw = String(r.exception_status ?? (r.photo_exception_approved === true ? 'approved' : photoDeclined ? 'pending_review' : 'none'))
  const exception_status = (['none', 'pending_review', 'approved'].includes(exStatusRaw)
    ? exStatusRaw
    : 'none') as AthleteRecord['exception_status']
  return {
    id,
    ams_number: typeof r.ams_number === 'string' ? r.ams_number : null,
    given_name: given,
    father_name: father,
    grandfather_name: grandfather,
    dob: String(r.dob ?? r.date_of_birth ?? ''),
    branch: String(r.branch ?? r.primary_branch_name ?? r.branch_name ?? fallbackBranch),
    status: statusVal,
    identity_state,
    photo_mode: photoDeclined ? 'declined' : 'granted',
    photo_name: typeof r.photo_name === 'string' ? r.photo_name : typeof r.photo_ref === 'string' ? r.photo_ref : undefined,
    exception_status,
    exception_method: typeof r.exception_method === 'string' ? r.exception_method : undefined,
    matched_ams: typeof r.matched_ams === 'string' ? r.matched_ams : undefined,
    attempts: Array.isArray(r.attempts) ? (r.attempts as ProvisionalAttempt[]) : [],
    escalation_reason: typeof r.escalation_reason === 'string' ? r.escalation_reason : undefined,
  }
}

export default function Athletes({ api, account, target, canRegister = true, am, ethiopic }: {
  api?: SupabaseClient
  account: string
  target: WorkspaceAssignment
  canRegister?: boolean
  am: boolean
  ethiopic: boolean
}) {
  const t = tr(am)
  const [roster, setRoster] = useState<AthleteRecord[]>([])
  const [loading, setLoading] = useState(Boolean(api))
  const [loadError, setLoadError] = useState('')
  const [reloadTick, setReloadTick] = useState(0)
  const [busy, setBusy] = useState(false)

  const [lookupCode, setLookupCode] = useState('')
  const [lookup, setLookup] = useState<LookupOutcome>({ kind: 'idle' })
  const [givenName, setGivenName] = useState('')
  const [fatherName, setFatherName] = useState('')
  const [grandfatherName, setGrandfatherName] = useState('')
  const [dob, setDob] = useState('2012-05-10')
  const [photoMode, setPhotoMode] = useState<'granted' | 'declined'>('granted')
  const [photoFile, setPhotoFile] = useState('')
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null)
  const [photoUploading, setPhotoUploading] = useState(false)
  const [photoUploadError, setPhotoUploadError] = useState('')
  const [exceptionMethod, setExceptionMethod] = useState('In-person guardian verification')
  const [status, setStatus] = useState('')
  const [errorMsg, setErrorMsg] = useState('')
  const [escalatingId, setEscalatingId] = useState<string | null>(null)
  const [escalationReason, setEscalationReason] = useState('')
  const [selectedAthleteId, setSelectedAthleteId] = useState<string | null>(null)
  const [section, setSection] = useState<'roster' | 'consent' | 'transfers' | 'import_roster' | 'import_history'>('roster')
  const selectedAthlete = selectedAthleteId ? roster.find(r => r.id === selectedAthleteId) ?? null : null

  const Picker = am ? AmharicPicker : EnglishPicker
  const ethiopicSupported = 'showPopover' in HTMLElement.prototype &&
    new Intl.DateTimeFormat('en', { calendar: 'ethiopic' }).resolvedOptions().calendar === 'ethiopic'
  const ethYear = dob && ethiopicSupported ? Number(new Intl.DateTimeFormat('en', { calendar: 'ethiopic', timeZone: 'UTC', year: 'numeric' })
    .formatToParts(new Date(dob)).find(p => p.type === 'year')?.value) : 0
  const useEthiopian = ethiopic && ethiopicSupported && (!dob || (ethYear >= 1900 && ethYear <= 2099))
  const isAdmin = target.role === 'organization_administrator'

  const stateLabel = (state: IdentityState) => am
    ? ({ unverified: 'ያልተረጋገጠ', pending_review: 'ግምገማ ይጠብቃል', verified: 'የተረጋገጠ', disputed: 'የተከራከረ · ለሲስተም አስተዳዳሪ ተልኳል' }[state])
    : ({ unverified: 'Unverified', pending_review: 'Pending review', verified: 'Verified', disputed: 'Disputed · Awaiting System Administrator review' }[state])

  useEffect(() => {
    if (!api) return
    let active = true
    setLoading(true)
    setLoadError('')
    void api.rpc('athlete_registry_command', {
      payload: {
        operation: 'list_roster',
        organization_id: target.organization_id,
        ...(target.branch_id ? { branch_id: target.branch_id } : {}),
        ...(target.team_id ? { team_id: target.team_id } : {}),
      }
    }).then(res => {
      if (!active) return
      setLoading(false)
      if (res.error) {
        setLoadError(t('Could not load organization roster. Check permissions and retry.', 'የድርጅቱን ዝርዝር መጫን አልተቻለም። ፈቃዶችን አረጋግጠው እንደገና ይሞክሩ።'))
        return
      }
      const raw = res.data && typeof res.data === 'object'
        ? ((res.data as { roster?: unknown[]; athletes?: unknown[]; rows?: unknown[] }).roster
          ?? (res.data as { athletes?: unknown[] }).athletes
          ?? (res.data as { rows?: unknown[] }).rows
          ?? [])
        : []
      const parsed = Array.isArray(raw)
        ? raw.map(item => parseAthleteRow(item, scopeLabel(target))).filter((x): x is AthleteRecord => Boolean(x))
        : []
      setRoster(parsed)
    })
    return () => { active = false }
  }, [api, target.organization_id, target.branch_id, target.team_id, reloadTick])

  async function runPrivateLookup() {
    setStatus('')
    setErrorMsg('')
    const code = lookupCode.trim().toUpperCase()
    if (code) {
      if (!/^AMS-\d{4}-\d{4}$/.test(code)) {
        setLookup({ kind: 'invalid_code' })
        return
      }
      if (!api) {
        setLookup({ kind: 'not_found' })
        return
      }
      setBusy(true)
      try {
        const res = await api.rpc('athlete_registry_command', {
          payload: { operation: 'resolve_reference', organization_id: target.organization_id, ams_number: code }
        })
        if (res.error) {
          setErrorMsg(t('Identity lookup failed. Try again.', 'የማንነት ፍለጋ አልተሳካም። እንደገና ይሞክሩ።'))
          return
        }
        const data = (res.data && typeof res.data === 'object' ? res.data : {}) as Record<string, unknown>
        const matchKind = String(data.match_status ?? data.status ?? (data.found ? 'confirmed' : 'not_found'))
        if (matchKind === 'confirmed' || matchKind === 'matched' || data.found === true) {
          setLookup({ kind: 'confirmed', ams_number: typeof data.ams_number === 'string' ? data.ams_number : code })
        } else {
          setLookup({ kind: 'not_found' })
        }
      } finally {
        setBusy(false)
      }
      return
    }
    const g = givenName.trim()
    const f = fatherName.trim()
    const gf = grandfatherName.trim()
    if (!g || !f || !gf || !dob) {
      setStatus(t('Enter an AMS number or complete all three name fields and date of birth to check identity.', 'ማንነትን ለመፈተሽ የ AMS ቁጥር ያስገቡ ወይም ሦስቱን የስም መስኮች እና የትውልድ ቀን ይሙሉ።'))
      return
    }
    if (!api) {
      setLookup({ kind: 'clear' })
      return
    }
    setBusy(true)
    try {
      const res = await api.rpc('athlete_registry_command', {
        payload: {
          operation: 'resolve_reference',
          organization_id: target.organization_id,
          given_name: g,
          father_name: f,
          grandfather_name: gf,
          date_of_birth: dob
        }
      })
      if (res.error) {
        setErrorMsg(t('Identity lookup failed. Try again.', 'የማንነት ፍለጋ አልተሳካም። እንደገና ይሞክሩ።'))
        return
      }
      const data = (res.data && typeof res.data === 'object' ? res.data : {}) as Record<string, unknown>
      const matchKind = String(data.match_status ?? data.status ?? (data.possible_duplicate ? 'possible_duplicate' : 'clear'))
      if (matchKind === 'possible_duplicate' || data.possible_duplicate === true) {
        setLookup({ kind: 'possible_duplicate', matched_ams: typeof data.matched_ams === 'string' ? data.matched_ams : 'AMS-MATCH' })
      } else {
        setLookup({ kind: 'clear' })
      }
    } finally {
      setBusy(false)
    }
  }

  async function register(provisional: boolean) {
    setErrorMsg('')
    setStatus('')
    const g = givenName.trim()
    const f = fatherName.trim()
    const gf = grandfatherName.trim()
    if (!g || !f || !gf || !dob) {
      return setStatus(t('Complete all three name fields and date of birth.', 'ሦስቱን የስም መስኮች እና የትውልድ ቀን ይሙሉ።'))
    }
    if (photoMode === 'granted' && !photoFile.trim()) {
      return setStatus(t('Select a profile photo or switch to photo declined.', 'የመገለጫ ፎቶ ይምረጡ ወይም ፎቶ አልተፈቀደም የሚለውን ይምረጡ።'))
    }
    if (photoMode === 'declined' && !exceptionMethod.trim()) {
      return setStatus(t('Record an alternative identity check method.', 'አማራጭ የማንነት ማረጋገጫ ዘዴ ይመዝግቡ።'))
    }

    const requestId = crypto.randomUUID()
    let confirmedId: string = crypto.randomUUID()
    let confirmedAms: string | null = provisional
      ? null
      : lookup.kind === 'confirmed'
        ? lookup.ams_number
        : null

    if (api) {
      setBusy(true)
      try {
        const res = provisional
          ? await api.rpc('identity_resolution_command', {
              payload: {
                operation: 'register_with_dedup',
                organization_id: target.organization_id,
                branch_id: target.branch_id,
                request_id: requestId,
                given_name: g,
                father_name: f,
                grandfather_name: gf,
                date_of_birth: dob,
                provisional: true,
                photo_declined: photoMode === 'declined',
                exception_method: photoMode === 'declined' ? exceptionMethod.trim() : null,
              }
            })
          : await api.rpc('athlete_registry_command', {
              payload: {
                operation: 'register',
                organization_id: target.organization_id,
                branch_id: target.branch_id,
                request_id: requestId,
                given_name: g,
                father_name: f,
                grandfather_name: gf,
                date_of_birth: dob,
                ams_number: confirmedAms,
                photo_ref: (isAdmin && photoMode === 'declined') ? null : (photoFile.trim() || 'pending-photo-upload'),
                photo_exception: isAdmin && photoMode === 'declined',
                photo_exception_reason: (isAdmin && photoMode === 'declined') ? exceptionMethod.trim() : null,
                photo_declined: isAdmin && photoMode === 'declined',
                photo_name: (isAdmin && photoMode === 'declined') ? null : photoFile.trim(),
                exception_method: (isAdmin && photoMode === 'declined') ? exceptionMethod.trim() : null,
              }
            })
        if (res.error) {
          setErrorMsg(t('Could not register athlete. Check permissions and details, then retry.', 'አትሌቱን መመዝገብ አልተቻለም። ፈቃዶችን እና መረጃዎችን አረጋግጠው እንደገና ይሞክሩ።'))
          return
        }
        const data = (res.data && typeof res.data === 'object' ? res.data : {}) as Record<string, unknown>
        if (typeof data.id === 'string') confirmedId = data.id
        else if (typeof data.athlete_id === 'string') confirmedId = data.athlete_id
        else if (typeof data.case_id === 'string') confirmedId = data.case_id
        if (typeof data.ams_number === 'string') confirmedAms = data.ams_number
      } finally {
        setBusy(false)
      }
    }

    const record: AthleteRecord = {
      id: confirmedId,
      ams_number: confirmedAms,
      given_name: g,
      father_name: f,
      grandfather_name: gf,
      dob,
      branch: scopeLabel(target),
      status: provisional ? 'provisional' : 'active',
      identity_state: provisional ? 'pending_review' : (lookup.kind === 'confirmed' ? 'verified' : 'unverified'),
      photo_mode: photoMode,
      photo_name: photoMode === 'granted' ? photoFile.trim() : undefined,
      exception_status: photoMode === 'declined' ? (isAdmin ? 'approved' : 'pending_review') : 'none',
      exception_method: photoMode === 'declined' ? exceptionMethod.trim() : undefined,
      matched_ams: lookup.kind === 'possible_duplicate' ? lookup.matched_ams : undefined,
      attempts: [],
    }
    setRoster(prev => [record, ...prev.filter(x => x.id !== record.id)])
    setStatus(provisional
      ? t('Athlete registered provisionally pending identity review.', 'አትሌቱ የማንነት ግምገማ እስኪጠናቀቅ በጊዜያዊነት ተመዝግቧል።')
      : t('Athlete enrolment saved.', 'የአትሌት ምዝገባ ተቀምጧል።'))
    setGivenName('')
    setFatherName('')
    setGrandfatherName('')
    setLookupCode('')
    setPhotoFile('')
    setPhotoPreviewUrl(null)
    setPhotoUploadError('')
    setLookup({ kind: 'idle' })
  }

  async function addProvisionalAttempt(id: string) {
    setErrorMsg('')
    const requestId = crypto.randomUUID()
    if (api) {
      setBusy(true)
      try {
        const res = await api.rpc('identity_resolution_command', {
          payload: {
            operation: 'record_provisional_attempt',
            organization_id: target.organization_id,
            athlete_id: id,
            request_id: requestId,
            test_name: '20m Sprint',
            value: '3.42 s'
          }
        })
        if (res.error) {
          setErrorMsg(t('Could not record provisional attempt.', 'ጊዜያዊ ሙከራን መመዝገብ አልተቻለም።'))
          return
        }
      } finally {
        setBusy(false)
      }
    }
    setRoster(prev => prev.map(item => item.id !== id ? item : {
      ...item,
      attempts: [...item.attempts, {
        id: requestId,
        test: '20m Sprint',
        value: '3.42 s',
        status: (item.status === 'provisional' ? 'pending' : 'official') as 'pending' | 'official'
      }]
    }))
    setStatus(t('Provisional attempt recorded as pending until identity verification.', 'ጊዜያዊ ሙከራ ማንነት እስኪረጋገጥ በመጠባበቅ ላይ ተመዝግቧል።'))
  }

  async function resolveLocally(id: string, mode: 'distinct' | 'merge') {
    setErrorMsg('')
    let resolvedAms: string | undefined
    if (api) {
      setBusy(true)
      try {
        const res = await api.rpc('identity_resolution_command', {
          payload: {
            operation: mode === 'merge' ? 'resolve_link_existing' : 'resolve_confirm_new',
            organization_id: target.organization_id,
            case_id: id,
            request_id: crypto.randomUUID()
          }
        })
        if (res.error) {
          setErrorMsg(t('Could not confirm identity resolution.', 'የማንነት ውሳኔን ማረጋገጥ አልተቻለም።'))
          return
        }
        const data = (res.data && typeof res.data === 'object' ? res.data : {}) as Record<string, unknown>
        if (typeof data.ams_number === 'string') resolvedAms = data.ams_number
      } finally {
        setBusy(false)
      }
    }
    setRoster(prev => prev.map(item => {
      if (item.id !== id) return item
      const targetAms = resolvedAms ?? (mode === 'merge' ? (item.matched_ams ?? item.ams_number) : item.ams_number)
      return {
        ...item,
        status: 'active' as const,
        identity_state: 'verified' as const,
        ams_number: targetAms ?? 'AMS',
        attempts: item.attempts.map(a => ({ ...a, status: 'official' as const }))
      }
    }))
    setStatus(mode === 'merge'
      ? t('Identity merged without losing provisional attempts.', 'ጊዜያዊ ሙከራዎች ሳይጠፉ ማንነቱ ተዋህዷል።')
      : t('Distinct identity verified and provisional attempts promoted.', 'የተለየ ማንነት ተረጋግጧል፤ ጊዜያዊ ሙከራዎችም ጸድቀዋል።'))
  }

  async function escalateDispute(item: AthleteRecord) {
    setErrorMsg('')
    const reason = escalationReason.trim()
    if (!reason) return setStatus(t('Enter a reason before escalating a disputed identity.', 'የተከራከረ ማንነትን ከመላክዎ በፊት ምክንያት ያስገቡ።'))
    if (api) {
      setBusy(true)
      try {
        const res = await api.rpc('identity_resolution_command', {
          payload: {
            operation: 'dispute_case',
            organization_id: target.organization_id,
            case_id: item.id,
            reason,
            request_id: crypto.randomUUID()
          }
        })
        if (res.error) {
          setErrorMsg(t('Could not escalate identity dispute.', 'የማንነት ክርክሩን ማሳለፍ አልተቻለም።'))
          return
        }
      } finally {
        setBusy(false)
      }
    }
    setRoster(prev => prev.map(r => r.id !== item.id ? r : {
      ...r,
      identity_state: 'disputed' as const,
      escalation_reason: reason
    }))
    setEscalatingId(null)
    setEscalationReason('')
    setStatus(t('Disputed identity escalated to System Administrator review.', 'የተከራከረው ማንነት ለሲስተም አስተዳዳሪ ግምገማ ተልኳል።'))
  }

  const tabs: Array<['roster' | 'consent' | 'transfers' | 'import_roster' | 'import_history', string]> = canRegister
    ? [
      ['roster', t('Registration & Roster', 'ምዝገባ እና ዝርዝር')],
      ['consent', t('Consent & Photo', 'ፈቃድ እና ፎቶ')],
      ['transfers', t('Transfers', 'ዝውውሮች')],
      ['import_roster', t('Import roster', 'ዝርዝር አስገባ')],
      ['import_history', t('Import past results', 'ያለፉ ውጤቶችን አስገባ')],
    ]
    : [
      ['roster', t('Squad Roster & Profiles', 'የቡድን ዝርዝር እና መገለጫዎች')],
      ['consent', t('Consent & Photo', 'ፈቃድ እና ፎቶ')],
    ]

  return <>
  <div className="segmented" role="group" aria-label={t('Athlete module sections', 'የአትሌት ክፍሎች')} style={{ marginBottom: '1rem' }}>
    {tabs.map(([id, label]) => (
      <button key={id} type="button" aria-pressed={section === id} onClick={() => setSection(id)}>
        {section === id && <motion.span layoutId="athlete-tab-thumb" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} className="segmented-thumb" aria-hidden="true" />}
        {label}
      </button>
    ))}
  </div>
  {section === 'consent' ? (
    <Suspense fallback={<p>{t('Loading consent…', 'ፈቃድ በመጫን ላይ…')}</p>}>
      <ConsentPanel api={api} account={account} orgId={target.organization_id} roster={roster} isAdmin={isAdmin} am={am} />
    </Suspense>
  ) : section === 'transfers' ? (
    <Suspense fallback={<p>{t('Loading transfers…', 'ዝውውሮች በመጫን ላይ…')}</p>}>
      <TransfersPanel api={api} account={account} orgId={target.organization_id} orgName={target.organization_name} roster={roster} am={am} />
    </Suspense>
  ) : section === 'import_roster' ? (
    <Suspense fallback={<p>{t('Loading roster import…', 'የዝርዝር ማስገቢያ በመጫን ላይ…')}</p>}>
      <RosterImport
        api={api}
        orgId={target.organization_id}
        roster={roster}
        defaultBranch={scopeLabel(target)}
        am={am}
        onCommit={added => {
          setRoster(prev => [...added, ...prev])
          setStatus(t('Roster rows imported.', 'የዝርዝር ረድፎች ገብተዋል።'))
        }}
      />
    </Suspense>
  ) : section === 'import_history' ? (
    <Suspense fallback={<p>{t('Loading historical import…', 'የታሪክ ማስገቢያ በመጫን ላይ…')}</p>}>
      <HistoricalImport api={api} orgId={target.organization_id} am={am} />
    </Suspense>
  ) : selectedAthlete ? (
    <Suspense fallback={<p>{t('Loading athlete profile…', 'የአትሌት መገለጫ በመጫን ላይ…')}</p>}>
      <AthleteProfile
        api={api}
        orgId={target.organization_id}
        athlete={selectedAthlete}
        am={am}
        onBack={() => setSelectedAthleteId(null)}
      />
    </Suspense>
  ) : <div className="stack-col">
    {canRegister && <section className="panel">
      <div className="row-card-head">
        <h2>{t('Register athlete', 'አትሌት መዝግብ')}</h2>
        <span className="pill pill-accent">{t('Live registry', 'ቀጥታ መዝገብ')}</span>
      </div>
      <p>{t('Check for an existing AMS identity privately before creating a new enrolment. Other organization rosters are never exposed.', 'አዲስ ምዝገባ ከመፍጠርዎ በፊት ነባር የ AMS ማንነትን በግል ያረጋግጡ። የሌሎች ድርጅቶች ዝርዝር በፍጹም አይታይም።')}</p>

      <div className="setup-step">
        <h3><Search aria-hidden="true"/> {t('Private identity lookup', 'የግል ማንነት ፍለጋ')}</h3>
        <label>{t('AMS number or QR code (optional)', 'የ AMS ቁጥር ወይም QR ኮድ (አማራጭ)')}
          <input
            placeholder="AMS-2026-0101"
            value={lookupCode}
            onChange={e => { setLookupCode(e.target.value); setLookup({ kind: 'idle' }) }}
          />
        </label>
        <div className="actions" style={{ marginTop: '0.75rem' }}>
          <button type="button" className="secondary" disabled={busy} onClick={() => { void runPrivateLookup() }}>
            <Search aria-hidden="true"/>{t('Check existing identity', 'ነባር ማንነትን አረጋግጥ')}
          </button>
        </div>
        {(lookup.kind === 'invalid_code' || lookup.kind === 'not_found') && <p role="alert">{t('No matching identity found for that code.', 'ለዚያ ኮድ የሚዛመድ ማንነት አልተገኘም።')}</p>}
        {lookup.kind === 'confirmed' && <div className="callout" role="status">
          <UserCheck aria-hidden="true"/> {t('Confirmed AMS identity:', 'የተረጋገጠ የ AMS ማንነት፡')} <strong>{lookup.ams_number}</strong>. {t('Add an enrolment below without exposing other organization records.', 'የሌሎች ድርጅቶች መዝገብ ሳይታይ ከታች ምዝገባ ያክሉ።')}
        </div>}
        {lookup.kind === 'possible_duplicate' && <div className="callout" role="status">
          <ShieldAlert aria-hidden="true"/> {t('Possible duplicate identity detected. Other rosters stay hidden. Continue provisionally to avoid creating a duplicate.', 'ተመሳሳይ ማንነት ሊኖር ይችላል። ሌሎች ዝርዝሮች ተደብቀዋል። ድግግሞሽን ለማስቀረት በጊዜያዊነት ይቀጥሉ።')}
        </div>}
        {lookup.kind === 'clear' && <div className="callout" role="status">
          {t('No existing match found. You can create a new enrolment.', 'ነባር ተዛማጅ አልተገኘም። አዲስ ምዝገባ መፍጠር ይችላሉ።')}
        </div>}
      </div>

      <form className="org-form" onSubmit={e => { e.preventDefault(); void register(false) }}>
        <div className="org-grid">
          <label>{t('Given name', 'የመጀመሪያ ስም')}<input required maxLength={80} value={givenName} onChange={e => setGivenName(e.target.value)}/></label>
          <label>{t("Father's name", 'የአባት ስም')}<input required maxLength={80} value={fatherName} onChange={e => setFatherName(e.target.value)}/></label>
          <label>{t("Grandfather's name", 'የአያት ስም')}<input required maxLength={80} value={grandfatherName} onChange={e => setGrandfatherName(e.target.value)}/></label>
        </div>

        {useEthiopian
          ? <Picker label={t('Date of birth · Ethiopian', 'የትውልድ ቀን · ኢትዮጵያዊ')} value={dob} onChange={setDob}/>
          : <GregorianDatePicker label={t('Date of birth · Gregorian', 'የትውልድ ቀን · ጎርጎርዮሳዊ')} value={dob} onChange={setDob} am={am} required/>}

        <div className="setup-step">
          <h3><Camera aria-hidden="true"/> {t('Profile photo and identity check', 'የመገለጫ ፎቶ እና የማንነት ማረጋገጫ')}</h3>
          {isAdmin && (
            <div className="segmented" role="group" aria-label={t('Profile photo permission', 'የመገለጫ ፎቶ ፈቃድ')}>
              <button type="button" aria-pressed={photoMode === 'granted'} onClick={() => setPhotoMode('granted')}>
                {t('Photo permitted', 'ፎቶ ተፈቅዷል')}
              </button>
              <button type="button" aria-pressed={photoMode === 'declined'} onClick={() => setPhotoMode('declined')}>
                {t('Photo declined', 'ፎቶ አልተፈቀደም')}
              </button>
            </div>
          )}
          {(!isAdmin || photoMode === 'granted') ? (
            <div className="photo-dropzone">
              <div className="photo-dropzone-head">
                <span className="icon-tile"><Camera aria-hidden="true"/></span>
                <div>
                  <strong>{t('Athlete identification photo', 'የአትሌት መታወቂያ ፎቶ')}</strong>
                  <p>{t('Collected only with explicit permission. JPG or PNG.', 'በግልጽ ፈቃድ ብቻ ይሰበሰባል። JPG ወይም PNG።')}</p>
                </div>
              </div>
              <label>{t('Upload profile photo', 'የመገለጫ ፎቶ ይጫኑ')}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  aria-label={t('Upload profile photo', 'የመገለጫ ፎቶ ይጫኑ')}
                  disabled={photoUploading}
                  onChange={async e => {
                    const file = e.target.files?.[0]
                    if (!file) return
                    setPhotoUploadError('')
                    if (!api) {
                      setPhotoFile(file.name)
                      return
                    }
                    setPhotoUploading(true)
                    const res = await uploadPrivateMedia(api, {
                      organizationId: target.organization_id,
                      kind: 'athlete_photo',
                      file,
                    })
                    setPhotoUploading(false)
                    if (res.error || !res.data) {
                      setPhotoUploadError(res.error ?? t('Could not upload photo.', 'ፎቶውን መጫን አልተቻለም።'))
                      return
                    }
                    setPhotoFile(res.data.objectPath)
                    setPhotoPreviewUrl(res.data.signedUrl)
                    setStatus(t('Profile photo uploaded privately.', 'የመገለጫ ፎቶ በግል ተጭኗል።'))
                  }}
                />
              </label>
              {photoUploading && <p role="status">{t('Uploading photo to private storage…', 'ፎቶ ወደ ግል ማከማቻ በመጫን ላይ…')}</p>}
              {photoUploadError && <p role="alert">{photoUploadError}</p>}
              {photoPreviewUrl && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.625rem', margin: '0.5rem 0' }}>
                  <img
                    src={photoPreviewUrl}
                    alt={t('Signed athlete photo preview', 'የተፈረመ የአትሌት ፎቶ ቅድመ እይታ')}
                    style={{ width: 48, height: 48, borderRadius: 12, objectFit: 'cover', border: '1px solid var(--border)' }}
                  />
                  <span className="pill pill-accent">{t('Signed preview ready', 'የተፈረመ ቅድመ እይታ ዝግጁ ነው')}</span>
                </div>
              )}
              <label>{t('Profile photo filename', 'የመገለጫ ፎቶ ፋይል ስም')}
                <input placeholder="athlete-photo.jpg" value={photoFile} onChange={e => setPhotoFile(e.target.value)}/>
              </label>
            </div>
          ) : (
            <div style={{ marginTop: '0.75rem' }}>
              <div className="row-card-head">
                <span className="icon-tile" aria-label={t('Neutral avatar', 'ገለልተኛ አምሳያ')}><UserRound aria-hidden="true"/></span>
                <span className="pill">{isAdmin ? t('Administrator exception approved', 'የአስተዳዳሪ ልዩ ፈቃድ ጸድቋል') : t('Exception pending administrator review', 'ልዩ ፈቃድ የአስተዳዳሪ ግምገማ ይጠብቃል')}</span>
              </div>
              <label>{t('Alternative identity check', 'አማራጭ የማንነት ማረጋገጫ')}
                <select aria-label={t('Alternative identity check', 'አማራጭ የማንነት ማረጋገጫ')} value={exceptionMethod} onChange={e => setExceptionMethod(e.target.value)}>
                  <option value="In-person guardian verification">{t('In-person guardian verification', 'በአካል የአሳዳጊ ማረጋገጫ')}</option>
                  <option value="School roster verification">{t('School roster verification', 'የትምህርት ቤት ዝርዝር ማረጋገጫ')}</option>
                  <option value="Administrator documented review">{t('Administrator documented review', 'በአስተዳዳሪ የተመዘገበ ግምገማ')}</option>
                </select>
              </label>
            </div>
          )}
        </div>

        {errorMsg && <p role="alert">{errorMsg}</p>}
        <p role="status">{status}</p>
        <div className="actions">
          <button className="primary" disabled={busy}><UserRoundPlus aria-hidden="true"/>{lookup.kind === 'confirmed' ? t('Add enrolment', 'ምዝገባ አክል') : t('Create athlete enrolment', 'የአትሌት ምዝገባ ፍጠር')}</button>
          {lookup.kind === 'possible_duplicate' && (
            <button type="button" className="secondary" disabled={busy} onClick={() => { void register(true) }}>
              {t('Continue provisionally', 'በጊዜያዊነት ቀጥል')}
            </button>
          )}
        </div>
      </form>
    </section>}

    <section className="panel">
      <div className="row-card-head">
        <h2>{t('Assigned roster', 'የተመደበ ዝርዝር')}</h2>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <span className="pill">{roster.length}</span>
          {api && (
            <button type="button" className="secondary" style={{ minHeight: 44 }} onClick={() => setReloadTick(n => n + 1)}>
              <RefreshCw aria-hidden="true"/>{t('Refresh', 'አድስ')}
            </button>
          )}
        </div>
      </div>
      <p>{target.organization_name} · {scopeLabel(target)}</p>
      {!canRegister && (
        <div className="callout" role="status" style={{ marginBottom: '0.75rem' }}>
          {t(
            'Read-only roster view. Athlete registration is managed by the Organization Administrator unless delegated via override.',
            'የሚነበብ ብቻ የዝርዝር እይታ። የአትሌት ምዝገባ በልዩ ፈቃድ ካልተሰጠ በስተቀር በድርጅት አስተዳዳሪ ይከናወናል።'
          )}
        </div>
      )}
      {loading && <p role="status">{t('Loading organization roster…', 'የድርጅቱን ዝርዝር በመጫን ላይ…')}</p>}
      {loadError && (
        <div className="callout" role="alert">
          {loadError}
          <div className="actions" style={{ marginTop: '0.5rem' }}>
            <button type="button" className="secondary" onClick={() => setReloadTick(n => n + 1)}>{t('Try again', 'እንደገና ሞክር')}</button>
          </div>
        </div>
      )}
      {!loading && !loadError && !roster.length && (
        <p role="status">
          {canRegister
            ? t('No athletes registered in this organization yet. Use the registration form to add your first athlete.', 'በዚህ ድርጅት ውስጥ ገና የተመዘገቡ አትሌቶች የሉም። የመጀመሪያውን አትሌት ለማከል የምዝገባ ቅጹን ይጠቀሙ።')
            : t('No athletes assigned to your roster yet. Ask an Organization Administrator or Branch Manager to register athletes.', 'በዝርዝርዎ ውስጥ ገና የተመደቡ አትሌቶች የሉም።')}
        </p>
      )}
      {roster.map(item => <article className="row-card" key={item.id}>
        <div className="row-card-head">
          <strong>{item.given_name} {item.father_name} {item.grandfather_name}</strong>
          <span className={item.status === 'provisional' ? 'pill pill-accent' : 'pill'}>
            {item.status === 'provisional' ? t('Provisional · Pending review', 'ጊዜያዊ · ግምገማ ይጠብቃል') : (item.ams_number ?? 'AMS')}
          </span>
        </div>
        <p>{t('Identity status', 'የማንነት ሁኔታ')}: <strong>{stateLabel(item.identity_state)}</strong></p>
        <p>{t('DOB', 'የትውልድ ቀን')}: {item.dob} · {item.branch}</p>
        <p>
          {item.photo_mode === 'granted'
            ? `${t('Photo', 'ፎቶ')}: ${item.photo_name ?? t('On file', 'በመዝገብ ላይ')}`
            : `${t('Neutral avatar · Photo exception', 'ገለልተኛ አምሳያ · የፎቶ ልዩ ፈቃድ')} (${item.exception_status === 'approved' ? t('Approved', 'ጸድቋል') : t('Pending review', 'ግምገማ ይጠብቃል')}) · ${item.exception_method ?? ''}`}
        </p>

        {item.status === 'provisional' && (
          <div className="callout">
            {t('Official results are unavailable while identity verification is pending. Recorded attempts are preserved as pending.', 'የማንነት ማረጋገጫ እስኪጠናቀቅ ኦፊሴላዊ ውጤቶች አይገኙም። የተመዘገቡ ሙከራዎች በመጠባበቅ ላይ ይቀመጣሉ።')}
          </div>
        )}

        {item.attempts.length > 0 && (
          <p>{t('Attempts preserved', 'የተቀመጡ ሙከራዎች')}: {item.attempts.length} ({item.attempts.map(a => `${a.test} ${a.value} · ${a.status === 'pending' ? t('Pending', 'በመጠባበቅ ላይ') : t('Official', 'ኦፊሴላዊ')}`).join(', ')})</p>
        )}

        <div className="actions">
          <button type="button" className="secondary" onClick={() => setSelectedAthleteId(item.id)}>
            <UserRound aria-hidden="true"/>{t('Open profile', 'መገለጫ ክፈት')}
          </button>
          {item.status === 'provisional' && (
            <button type="button" className="secondary" disabled={busy} onClick={() => { void addProvisionalAttempt(item.id) }}>
              {t('Record provisional attempt', 'ጊዜያዊ ሙከራ መዝግብ')}
            </button>
          )}
          {isAdmin && item.identity_state !== 'verified' && item.identity_state !== 'disputed' && <>
            <button type="button" className="secondary" disabled={busy} onClick={() => { void resolveLocally(item.id, 'distinct') }}>
              <CheckCircle2 aria-hidden="true"/>{t('Confirm distinct identity', 'የተለየ ማንነት አረጋግጥ')}
            </button>
            {item.matched_ams && (
              <button type="button" className="secondary" disabled={busy} onClick={() => { void resolveLocally(item.id, 'merge') }}>
                <GitMerge aria-hidden="true"/>{t('Confirm merge', 'ማዋሃድን አረጋግጥ')}
              </button>
            )}
            <button type="button" className="secondary" disabled={busy} onClick={() => setEscalatingId(item.id)}>
              <ShieldAlert aria-hidden="true"/>{t('Escalate dispute', 'ክርክርን አሳልፍ')}
            </button>
          </>}
        </div>

        {isAdmin && escalatingId === item.id && (
          <div className="setup-step">
            <label>{t('Escalation reason', 'የማሳለፊያ ምክንያት')}
              <input
                value={escalationReason}
                placeholder={t('Conflicting identity details across organizations', 'በድርጅቶች መካከል የሚጋጭ የማንነት መረጃ')}
                onChange={e => setEscalationReason(e.target.value)}
              />
            </label>
            <div className="actions" style={{ marginTop: '0.5rem' }}>
              <button type="button" className="primary" disabled={busy} onClick={() => { void escalateDispute(item) }}>
                {t('Submit escalation', 'ማሳለፊያ ላክ')}
              </button>
              <button type="button" className="secondary" onClick={() => setEscalatingId(null)}>
                {t('Cancel', 'ሰርዝ')}
              </button>
            </div>
          </div>
        )}
      </article>)}
    </section>
  </div>}
  </>
}
