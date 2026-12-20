import { lazy, Suspense, useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { motion } from 'motion/react'
import { EthiopianDatePicker as AmharicPicker } from 'ethiopian-date-picker-react'
import { EthiopianDatePicker as EnglishPicker } from 'virtual:english-picker'
import { GregorianDatePicker } from '@/components/ui/gregorian-date-picker'
import { Camera, CheckCircle2, GitMerge, Search, ShieldAlert, UserCheck, UserRound, UserRoundPlus } from 'lucide-react'
import { tr } from './i18n'
import { loadCases, saveCases, type IdentityState, type ProvisionalAttempt } from './identity-cases'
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

const externalDirectory = [
  { ams_number: 'AMS-2026-0101', given_name: 'Dawit', father_name: 'Bekele', grandfather_name: 'Tadesse', dob: '2012-04-15' },
  { ams_number: 'AMS-2026-0202', given_name: 'Hanna', father_name: 'Girma', grandfather_name: 'Alemu', dob: '2011-09-03' },
]

function loadRoster(key: string): AthleteRecord[] {
  try {
    const parsed = JSON.parse(sessionStorage.getItem(key) ?? '[]')
    return Array.isArray(parsed) ? parsed : []
  } catch { return [] }
}

type LookupOutcome =
  | { kind: 'idle' }
  | { kind: 'not_found' }
  | { kind: 'invalid_code' }
  | { kind: 'confirmed'; ams_number: string }
  | { kind: 'possible_duplicate'; matched_ams: string }
  | { kind: 'clear' }

export default function Athletes({ api, account, target, canRegister = true, am, ethiopic }: {
  api?: SupabaseClient
  account: string
  target: WorkspaceAssignment
  canRegister?: boolean
  am: boolean
  ethiopic: boolean
}) {
  const t = tr(am)
  const storageKey = ['ams:athletes', account, target.organization_id, target.assignment_id].join(':')
  const [roster, setRoster] = useState<AthleteRecord[]>(() => loadRoster(storageKey))
  const [lookupCode, setLookupCode] = useState('')
  const [lookup, setLookup] = useState<LookupOutcome>({ kind: 'idle' })
  const [givenName, setGivenName] = useState('')
  const [fatherName, setFatherName] = useState('')
  const [grandfatherName, setGrandfatherName] = useState('')
  const [dob, setDob] = useState('2012-05-10')
  const [photoMode, setPhotoMode] = useState<'granted' | 'declined'>('granted')
  const [photoFile, setPhotoFile] = useState('')
  const [exceptionMethod, setExceptionMethod] = useState('In-person guardian verification')
  const [status, setStatus] = useState('')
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

  function persist(next: AthleteRecord[], message: string) {
    setRoster(next)
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(next))
      setStatus(message)
    } catch {
      setStatus(t('Could not save in this tab.', 'በዚህ ትር ውስጥ ማስቀመጥ አልተቻለም።'))
    }
  }

  useEffect(() => {
    if (!api) return
    void api.rpc('athlete_registry_command', {
      payload: { operation: 'list_roster', organization_id: target.organization_id }
    }).then(() => {})
  }, [api, target.organization_id])

  function runPrivateLookup() {
    setStatus('')
    const code = lookupCode.trim().toUpperCase()
    if (code) {
      if (api) {
        void api.rpc('athlete_registry_command', {
          payload: { operation: 'resolve_reference', organization_id: target.organization_id, ams_number: code }
        }).then(() => {})
      }
      if (!/^AMS-\d{4}-\d{4}$/.test(code)) {
        setLookup({ kind: 'invalid_code' })
        return
      }
      const match = [...roster, ...externalDirectory].find(r => r.ams_number === code)
      setLookup(match ? { kind: 'confirmed', ams_number: code } : { kind: 'not_found' })
      return
    }
    const g = givenName.trim().toLowerCase()
    const f = fatherName.trim().toLowerCase()
    const gf = grandfatherName.trim().toLowerCase()
    if (!g || !f || !gf || !dob) {
      setStatus(t('Enter an AMS number or complete all three name fields and date of birth to check identity.', 'ማንነትን ለመፈተሽ የ AMS ቁጥር ያስገቡ ወይም ሦስቱን የስም መስኮች እና የትውልድ ቀን ይሙሉ።'))
      return
    }
    if (api) {
      void api.rpc('athlete_registry_command', {
        payload: {
          operation: 'resolve_reference',
          organization_id: target.organization_id,
          given_name: givenName.trim(),
          father_name: fatherName.trim(),
          grandfather_name: grandfatherName.trim(),
          date_of_birth: dob
        }
      }).then(() => {})
    }
    const dup = [...roster, ...externalDirectory].find(
      r => r.given_name.toLowerCase() === g && r.father_name.toLowerCase() === f &&
        r.grandfather_name.toLowerCase() === gf && r.dob === dob
    )
    setLookup(dup ? { kind: 'possible_duplicate', matched_ams: dup.ams_number ?? 'AMS-2026-0101' } : { kind: 'clear' })
  }

  function register(provisional: boolean) {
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
    const amsNumber = provisional
      ? null
      : lookup.kind === 'confirmed'
        ? lookup.ams_number
        : `AMS-2026-${String(1000 + roster.length + 1)}`
    const record: AthleteRecord = {
      id: crypto.randomUUID(),
      ams_number: amsNumber,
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
    persist(
      [record, ...roster],
      provisional
        ? t('Athlete registered provisionally pending identity review.', 'አትሌቱ የማንነት ግምገማ እስኪጠናቀቅ በጊዜያዊነት ተመዝግቧል።')
        : t('Athlete enrolment saved in this tab.', 'የአትሌት ምዝገባ በዚህ ትር ውስጥ ተቀምጧል።')
    )
    if (api) {
      if (provisional) {
        void api.rpc('identity_resolution_command', {
          payload: {
            operation: 'register_with_dedup',
            organization_id: target.organization_id,
            branch_id: target.branch_id,
            request_id: crypto.randomUUID(),
            given_name: g,
            father_name: f,
            grandfather_name: gf,
            date_of_birth: dob,
            provisional: true
          }
        }).then(() => {})
      } else {
        void api.rpc('athlete_registry_command', {
          payload: {
            operation: 'register',
            organization_id: target.organization_id,
            branch_id: target.branch_id,
            request_id: crypto.randomUUID(),
            given_name: g,
            father_name: f,
            grandfather_name: gf,
            date_of_birth: dob,
            ams_number: amsNumber,
            photo_declined: photoMode === 'declined',
            exception_method: photoMode === 'declined' ? exceptionMethod.trim() : null
          }
        }).then(() => {})
      }
    }
    setGivenName('')
    setFatherName('')
    setGrandfatherName('')
    setLookupCode('')
    setPhotoFile('')
    setLookup({ kind: 'idle' })
  }

  function addProvisionalAttempt(id: string) {
    const next = roster.map(item => item.id !== id ? item : {
      ...item,
      attempts: [...item.attempts, {
        id: crypto.randomUUID(),
        test: '20m Sprint',
        value: '3.42 s',
        status: (item.status === 'provisional' ? 'pending' : 'official') as 'pending' | 'official'
      }]
    })
    persist(next, t('Provisional attempt recorded as pending until identity verification.', 'ጊዜያዊ ሙከራ ማንነት እስኪረጋገጥ በመጠባበቅ ላይ ተመዝግቧል።'))
    if (api) {
      void api.rpc('identity_resolution_command', {
        payload: {
          operation: 'record_provisional_attempt',
          organization_id: target.organization_id,
          athlete_id: id,
          request_id: crypto.randomUUID(),
          test_name: '20m Sprint',
          value: '3.42 s'
        }
      }).then(() => {})
    }
  }

  function resolveLocally(id: string, mode: 'distinct' | 'merge') {
    const next = roster.map(item => {
      if (item.id !== id) return item
      const targetAms = mode === 'merge'
        ? (item.matched_ams ?? 'AMS-2026-0101')
        : (item.ams_number ?? `AMS-2026-${String(2000 + roster.length)}`)
      return {
        ...item,
        status: 'active' as const,
        identity_state: 'verified' as const,
        ams_number: targetAms,
        attempts: item.attempts.map(a => ({ ...a, status: 'official' as const }))
      }
    })
    persist(
      next,
      mode === 'merge'
        ? t('Identity merged without losing provisional attempts.', 'ጊዜያዊ ሙከራዎች ሳይጠፉ ማንነቱ ተዋህዷል።')
        : t('Distinct identity verified and provisional attempts promoted.', 'የተለየ ማንነት ተረጋግጧል፤ ጊዜያዊ ሙከራዎችም ጸድቀዋል።')
    )
    if (api) {
      void api.rpc('identity_resolution_command', {
        payload: {
          operation: mode === 'merge' ? 'resolve_link_existing' : 'resolve_confirm_new',
          organization_id: target.organization_id,
          case_id: id,
          request_id: crypto.randomUUID()
        }
      }).then(() => {})
    }
  }

  function escalateDispute(item: AthleteRecord) {
    const reason = escalationReason.trim()
    if (!reason) return setStatus(t('Enter a reason before escalating a disputed identity.', 'የተከራከረ ማንነትን ከመላክዎ በፊት ምክንያት ያስገቡ።'))
    const next = roster.map(r => r.id !== item.id ? r : {
      ...r,
      identity_state: 'disputed' as const,
      escalation_reason: reason
    })
    const cases = loadCases()
    const fullName = `${item.given_name} ${item.father_name} ${item.grandfather_name}`
    const existing = cases.find(c => c.athlete_id === item.id)
    if (!existing) {
      saveCases([{
        id: crypto.randomUUID(),
        athlete_id: item.id,
        athlete_name: fullName,
        organization_name: target.organization_name,
        reason,
        status: 'escalated',
        provisional_attempts: item.attempts.length
      }, ...cases])
    }
    setEscalatingId(null)
    setEscalationReason('')
    persist(next, t('Disputed identity escalated to System Administrator review.', 'የተከራከረው ማንነት ለሲስተም አስተዳዳሪ ግምገማ ተልኳል።'))
    if (api) {
      void api.rpc('identity_resolution_command', {
        payload: {
          operation: 'dispute_case',
          organization_id: target.organization_id,
          case_id: item.id,
          reason,
          request_id: crypto.randomUUID()
        }
      }).then(() => {})
    }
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
        onCommit={added => persist([...added, ...roster], t('Roster rows imported.', 'የዝርዝር ረድፎች ገብተዋል።'))}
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
  ) : <div className={canRegister ? 'split-layout' : 'stack'}>
    {canRegister && <section className="panel">
      <div className="row-card-head">
        <h2>{t('Register athlete', 'አትሌት መዝግብ')}</h2>
        <span className="pill">{t('Local preview', 'አካባቢያዊ ቅድመ-እይታ')}</span>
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
          <button type="button" className="secondary" onClick={runPrivateLookup}>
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

      <form className="org-form" onSubmit={e => { e.preventDefault(); register(false) }}>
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
          <div className="segmented" role="group" aria-label={t('Profile photo permission', 'የመገለጫ ፎቶ ፈቃድ')}>
            <button type="button" aria-pressed={photoMode === 'granted'} onClick={() => setPhotoMode('granted')}>
              {t('Photo permitted', 'ፎቶ ተፈቅዷል')}
            </button>
            <button type="button" aria-pressed={photoMode === 'declined'} onClick={() => setPhotoMode('declined')}>
              {t('Photo declined', 'ፎቶ አልተፈቀደም')}
            </button>
          </div>
          {photoMode === 'granted' ? (
            <div className="photo-dropzone">
              <div className="photo-dropzone-head">
                <span className="icon-tile"><Camera aria-hidden="true"/></span>
                <div>
                  <strong>{t('Athlete identification photo', 'የአትሌት መታወቂያ ፎቶ')}</strong>
                  <p>{t('Collected only with explicit permission. JPG or PNG.', 'በግልጽ ፈቃድ ብቻ ይሰበሰባል። JPG ወይም PNG።')}</p>
                </div>
              </div>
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

        <p role="status">{status}</p>
        <div className="actions">
          <button className="primary"><UserRoundPlus aria-hidden="true"/>{lookup.kind === 'confirmed' ? t('Add enrolment', 'ምዝገባ አክል') : t('Create athlete enrolment', 'የአትሌት ምዝገባ ፍጠር')}</button>
          {lookup.kind === 'possible_duplicate' && (
            <button type="button" className="secondary" onClick={() => register(true)}>
              {t('Continue provisionally', 'በጊዜያዊነት ቀጥል')}
            </button>
          )}
        </div>
      </form>
    </section>}

    <section className="panel">
      <div className="row-card-head">
        <h2>{t('Assigned roster', 'የተመደበ ዝርዝር')}</h2>
        <span className="pill">{roster.length}</span>
      </div>
      <p>{target.organization_name} · {scopeLabel(target)}</p>
      {!roster.length && <p>{t('No athletes registered in this preview tab yet.', 'በዚህ ቅድመ-እይታ ትር ውስጥ ገና የተመዘገቡ አትሌቶች የሉም።')}</p>}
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
            ? `${t('Photo', 'ፎቶ')}: ${item.photo_name}`
            : `${t('Neutral avatar · Photo exception', 'ገለልተኛ አምሳያ · የፎቶ ልዩ ፈቃድ')} (${item.exception_status === 'approved' ? t('Approved', 'ጸድቋል') : t('Pending review', 'ግምገማ ይጠብቃል')}) · ${item.exception_method}`}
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
            <button type="button" className="secondary" onClick={() => addProvisionalAttempt(item.id)}>
              {t('Record provisional attempt', 'ጊዜያዊ ሙከራ መዝግብ')}
            </button>
          )}
          {isAdmin && item.identity_state !== 'verified' && item.identity_state !== 'disputed' && <>
            <button type="button" className="secondary" onClick={() => resolveLocally(item.id, 'distinct')}>
              <CheckCircle2 aria-hidden="true"/>{t('Confirm distinct identity', 'የተለየ ማንነት አረጋግጥ')}
            </button>
            {item.matched_ams && (
              <button type="button" className="secondary" onClick={() => resolveLocally(item.id, 'merge')}>
                <GitMerge aria-hidden="true"/>{t('Confirm merge', 'ማዋሃድን አረጋግጥ')}
              </button>
            )}
            <button type="button" className="secondary" onClick={() => setEscalatingId(item.id)}>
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
              <button type="button" className="primary" onClick={() => escalateDispute(item)}>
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
