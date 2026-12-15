import { useState } from 'react'
import { EthiopianDatePicker as AmharicPicker } from 'ethiopian-date-picker-react'
import { EthiopianDatePicker as EnglishPicker } from 'virtual:english-picker'
import { Camera, Search, ShieldAlert, UserCheck, UserRound, UserRoundPlus } from 'lucide-react'
import { tr } from './i18n'
import { scopeLabel, type WorkspaceAssignment } from './workspace'

export interface AthleteRecord {
  id: string
  ams_number: string | null
  given_name: string
  father_name: string
  grandfather_name: string
  dob: string
  branch: string
  status: 'active' | 'provisional'
  photo_mode: 'granted' | 'declined'
  photo_name?: string
  exception_status: 'none' | 'pending_review' | 'approved'
  exception_method?: string
}

// Synthetic external registry entries used ONLY for private lookup preview.
// They are never listed in the organization roster.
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
  | { kind: 'possible_duplicate' }
  | { kind: 'clear' }

export default function Athletes({ account, target, am, ethiopic }: {
  account: string
  target: WorkspaceAssignment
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

  const Picker = am ? AmharicPicker : EnglishPicker
  const ethiopicSupported = 'showPopover' in HTMLElement.prototype &&
    new Intl.DateTimeFormat('en', { calendar: 'ethiopic' }).resolvedOptions().calendar === 'ethiopic'
  const ethYear = dob && ethiopicSupported ? Number(new Intl.DateTimeFormat('en', { calendar: 'ethiopic', timeZone: 'UTC', year: 'numeric' })
    .formatToParts(new Date(dob)).find(p => p.type === 'year')?.value) : 0
  const useEthiopian = ethiopic && ethiopicSupported && (!dob || (ethYear >= 1900 && ethYear <= 2099))
  const isAdmin = target.role === 'organization_administrator'

  function persist(next: AthleteRecord[], message: string) {
    setRoster(next)
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(next))
      setStatus(message)
    } catch {
      setStatus(t('Could not save in this tab.', 'በዚህ ትር ውስጥ ማስቀመጥ አልተቻለም።'))
    }
  }

  function runPrivateLookup() {
    setStatus('')
    const code = lookupCode.trim().toUpperCase()
    if (code) {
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
    const dup = [...roster, ...externalDirectory].some(
      r => r.given_name.toLowerCase() === g && r.father_name.toLowerCase() === f &&
        r.grandfather_name.toLowerCase() === gf && r.dob === dob
    )
    setLookup(dup ? { kind: 'possible_duplicate' } : { kind: 'clear' })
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
      photo_mode: photoMode,
      photo_name: photoMode === 'granted' ? photoFile.trim() : undefined,
      exception_status: photoMode === 'declined' ? (isAdmin ? 'approved' : 'pending_review') : 'none',
      exception_method: photoMode === 'declined' ? exceptionMethod.trim() : undefined,
    }
    persist(
      [record, ...roster],
      provisional
        ? t('Athlete registered provisionally pending identity review.', 'አትሌቱ የማንነት ግምገማ እስኪጠናቀቅ በጊዜያዊነት ተመዝግቧል።')
        : t('Athlete enrolment saved in this tab.', 'የአትሌት ምዝገባ በዚህ ትር ውስጥ ተቀምጧል።')
    )
    setGivenName('')
    setFatherName('')
    setGrandfatherName('')
    setLookupCode('')
    setPhotoFile('')
    setLookup({ kind: 'idle' })
  }

  return <div className="split-layout">
    <section className="panel">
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
        {lookup.kind === 'invalid_code' && <p role="alert">{t('No matching identity found for that code.', 'ለዚያ ኮድ የሚዛመድ ማንነት አልተገኘም።')}</p>}
        {lookup.kind === 'not_found' && <p role="alert">{t('No matching identity found for that code.', 'ለዚያ ኮድ የሚዛመድ ማንነት አልተገኘም።')}</p>}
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
          : <label>{t('Date of birth · Gregorian', 'የትውልድ ቀን · ጎርጎርዮሳዊ')}<input required type="date" value={dob} onChange={e => setDob(e.target.value)}/></label>}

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
            <label>{t('Profile photo filename', 'የመገለጫ ፎቶ ፋይል ስም')}
              <input placeholder="athlete-photo.jpg" value={photoFile} onChange={e => setPhotoFile(e.target.value)}/>
            </label>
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
    </section>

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
        <p>{t('DOB', 'የትውልድ ቀን')}: {item.dob} · {item.branch}</p>
        <p>
          {item.photo_mode === 'granted'
            ? `${t('Photo', 'ፎቶ')}: ${item.photo_name}`
            : `${t('Neutral avatar · Photo exception', 'ገለልተኛ አምሳያ · የፎቶ ልዩ ፈቃድ')} (${item.exception_status === 'approved' ? t('Approved', 'ጸድቋል') : t('Pending review', 'ግምገማ ይጠብቃል')}) · ${item.exception_method}`}
        </p>
      </article>)}
    </section>
  </div>
}
