import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { motion } from 'motion/react'
import { EthiopianDatePicker as AmharicPicker } from 'ethiopian-date-picker-react'
import { EthiopianDatePicker as EnglishPicker } from 'virtual:english-picker'
import { GregorianDatePicker } from '@/components/ui/gregorian-date-picker'
import {
  ArrowLeftRight,
  Camera,
  CheckCircle2,
  FileCheck2,
  FileSpreadsheet,
  GitMerge,
  MoreVertical,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  UserCheck,
  UserRound,
  UserRoundPlus,
  Users,
  X,
} from 'lucide-react'
import { humanizeError, tr } from './i18n'
import { uploadPrivateMedia, validateMediaFile } from './storage-media'
import type { IdentityState, ProvisionalAttempt } from './identity-cases'
import { scopeLabel, isId, type WorkspaceAssignment } from './workspace'

const ConsentPanel = lazy(() => import('./consent'))
const TransfersPanel = lazy(() => import('./transfers'))
const RosterImport = lazy(() => import('./roster-import'))
const AthleteProfile = lazy(() => import('./athlete-profile'))

export interface AthleteRecord {
  id: string
  enrolment_id?: string
  case_id?: string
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
  assessment_consent_active?: boolean
}

type LookupOutcome =
  | { kind: 'idle' }
  | { kind: 'not_found' }
  | { kind: 'invalid_code' }
  | { kind: 'confirmed'; ams_number: string }
  | { kind: 'possible_duplicate'; matched_ams: string }
  | { kind: 'clear' }

type ActiveModal =
  | null
  | { kind: 'register' }
  | { kind: 'import_roster' }
  | { kind: 'consent'; athleteId?: string }
  | { kind: 'transfers'; athleteId?: string }

function ageBandForDob(dob: string): string {
  const ts = Date.parse(dob)
  if (!Number.isFinite(ts)) return 'Senior'
  const years = (Date.now() - ts) / (365.25 * 86400 * 1000)
  if (years < 13) return 'U13'
  if (years < 15) return 'U15'
  if (years < 17) return 'U17'
  if (years < 19) return 'U19'
  return 'Senior'
}

function initialsFor(a: AthleteRecord): string {
  return `${a.given_name[0] ?? ''}${a.father_name[0] ?? ''}`.toUpperCase() || 'A'
}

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
    enrolment_id: typeof r.enrolment_id === 'string' ? r.enrolment_id : undefined,
    case_id: typeof r.case_id === 'string' ? r.case_id : undefined,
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
    assessment_consent_active: typeof r.assessment_consent_active === 'boolean' ? r.assessment_consent_active : undefined,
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
  const [transferTick, setTransferTick] = useState(0)
  const [pendingTransfersCount, setPendingTransfersCount] = useState(0)
  const [busy, setBusy] = useState(false)

  // Roster filters
  const [query, setQuery] = useState('')
  const [branchFilter, setBranchFilter] = useState('all')
  const [ageBandFilter, setAgeBandFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState<'all' | 'ready' | 'consent_needed' | 'provisional'>('all')

  // Active modals & row menu
  const [activeModal, setActiveModal] = useState<ActiveModal>(null)
  const [openMenuId, setOpenMenuId] = useState<string | null>(null)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const menuContainerRef = useRef<HTMLDivElement>(null)

  // Register modal state (with integrated Consent & Photo)
  const [lookupCode, setLookupCode] = useState('')
  const [lookup, setLookup] = useState<LookupOutcome>({ kind: 'idle' })
  const [givenName, setGivenName] = useState('')
  const [fatherName, setFatherName] = useState('')
  const [grandfatherName, setGrandfatherName] = useState('')
  const [dob, setDob] = useState('2012-05-10')
  const [consentGranted, setConsentGranted] = useState(false)
  const [consentMethod, setConsentMethod] = useState<'in_person_guardian' | 'adult_athlete_self'>('in_person_guardian')
  const [consentDecider, setConsentDecider] = useState('')
  const [photoMode, setPhotoMode] = useState<'granted' | 'declined'>('granted')
  const [photoFile, setPhotoFile] = useState('')
  const [pendingPhotoFile, setPendingPhotoFile] = useState<File | null>(null)
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null)
  const [photoUploading, setPhotoUploading] = useState(false)
  const [photoUploadError, setPhotoUploadError] = useState('')
  const [exceptionMethod, setExceptionMethod] = useState('In-person guardian verification')
  const [status, setStatus] = useState('')
  const [errorMsg, setErrorMsg] = useState('')

  // Escalation & profile view
  const [escalatingId, setEscalatingId] = useState<string | null>(null)
  const [escalationReason, setEscalationReason] = useState('')
  const [selectedAthleteId, setSelectedAthleteId] = useState<string | null>(null)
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
    void Promise.all([
      api.rpc('athlete_registry_command', {
        payload: {
          operation: 'list_roster',
          organization_id: target.organization_id,
          ...(target.branch_id ? { branch_id: target.branch_id } : {}),
          ...(target.team_id ? { team_id: target.team_id } : {}),
        }
      }),
      isAdmin
        ? api.rpc('identity_resolution_command', {
            payload: { operation: 'list_cases', organization_id: target.organization_id }
          })
        : Promise.resolve({ data: null, error: null }),
    ]).then(([res, casesRes]) => {
      if (!active) return
      setLoading(false)
      if (res.error) {
        setLoadError(humanizeError(res.error, am, t('Could not load organization roster. Check permissions and retry.', 'የድርጅቱን ዝርዝር መጫን አልተቻለም። ፈቃዶችን አረጋግጠው እንደገና ይሞክሩ።')))
        return
      }
      const caseByAthlete = new Map<string, string>()
      if (!casesRes.error && casesRes.data && typeof casesRes.data === 'object') {
        const rawCases = (casesRes.data as { cases?: unknown[] }).cases
        if (Array.isArray(rawCases)) {
          for (const c of rawCases) {
            if (!c || typeof c !== 'object') continue
            const rec = c as Record<string, unknown>
            const cid = typeof rec.case_id === 'string' ? rec.case_id : typeof rec.id === 'string' ? rec.id : ''
            const aid = typeof rec.provisional_athlete_id === 'string' ? rec.provisional_athlete_id : ''
            const cStatus = typeof rec.status === 'string' ? rec.status : ''
            // Live SQL list_cases returns resolved org cases too; only hydrate actionable unresolved cases.
            if ((cStatus === 'pending_review' || cStatus === 'disputed') && isId(cid) && isId(aid) && !caseByAthlete.has(aid)) {
              caseByAthlete.set(aid, cid)
            }
          }
        }
      }
      const raw = res.data && typeof res.data === 'object'
        ? ((res.data as { roster?: unknown[]; athletes?: unknown[]; rows?: unknown[] }).roster
          ?? (res.data as { athletes?: unknown[] }).athletes
          ?? (res.data as { rows?: unknown[] }).rows
          ?? [])
        : []
      const parsed = Array.isArray(raw)
        ? raw
            .map(item => parseAthleteRow(item, scopeLabel(target)))
            .filter((x): x is AthleteRecord => Boolean(x))
            .map(a => (!a.case_id && caseByAthlete.has(a.id) ? { ...a, case_id: caseByAthlete.get(a.id) } : a))
        : []
      setRoster(parsed)
    })
    return () => { active = false }
  }, [api, target.organization_id, target.branch_id, target.team_id, reloadTick])

  useEffect(() => {
    if (!api || !canRegister) {
      setPendingTransfersCount(0)
      return
    }
    let active = true
    void api.rpc('transfer_command', {
      payload: { operation: 'list_transfers', organization_id: target.organization_id }
    }).then(res => {
      if (!active || res.error || !res.data || typeof res.data !== 'object') return
      const raw = (res.data as { transfers?: unknown[]; rows?: unknown[] }).transfers
        ?? (res.data as { rows?: unknown[] }).rows
        ?? []
      if (!Array.isArray(raw)) return
      const pending = raw.filter(item => {
        if (!item || typeof item !== 'object') return false
        const st = String((item as Record<string, unknown>).status ?? '')
        return st === 'pending' || st === 'escalated'
      }).length
      setPendingTransfersCount(pending)
    })
    return () => { active = false }
  }, [api, canRegister, target.organization_id, transferTick])

  useEffect(() => {
    const el = dialogRef.current
    if (!el) return
    if (activeModal) {
      if (!el.open) el.showModal()
    } else if (el.open) {
      el.close()
    }
  }, [activeModal])

  useEffect(() => {
    if (!openMenuId) return
    const onPointerDown = (e: MouseEvent) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(e.target as Node)) {
        setOpenMenuId(null)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenuId(null)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [openMenuId])

  const branchOptions = useMemo(() => {
    const set = new Set<string>()
    for (const item of roster) {
      if (item.branch) set.add(item.branch)
    }
    return Array.from(set).sort()
  }, [roster])

  function consentPillFor(item: AthleteRecord): { label: string; accent: boolean; filterKey: 'ready' | 'consent_needed' | 'provisional' } {
    if (item.status === 'provisional') {
      return { label: t('Provisional', 'ጊዜያዊ'), accent: false, filterKey: 'provisional' }
    }
    if (item.assessment_consent_active === false) {
      return { label: t('Consent needed', 'ፈቃድ ያስፈልጋል'), accent: false, filterKey: 'consent_needed' }
    }
    if (item.photo_mode === 'declined' && item.exception_status === 'pending_review') {
      return { label: t('Photo pending', 'ፎቶ በግምገማ ላይ'), accent: false, filterKey: 'consent_needed' }
    }
    return { label: t('Ready', 'ዝግጁ'), accent: true, filterKey: 'ready' }
  }

  const filteredRoster = useMemo(() => {
    const q = query.trim().toLowerCase()
    return roster.filter(item => {
      const fullName = `${item.given_name} ${item.father_name} ${item.grandfather_name}`.toLowerCase()
      const ams = (item.ams_number ?? '').toLowerCase()
      if (q && !fullName.includes(q) && !ams.includes(q)) return false
      if (branchFilter !== 'all' && item.branch !== branchFilter) return false
      if (ageBandFilter !== 'all' && ageBandForDob(item.dob) !== ageBandFilter) return false
      if (statusFilter !== 'all' && consentPillFor(item).filterKey !== statusFilter) return false
      return true
    })
  }, [roster, query, branchFilter, ageBandFilter, statusFilter, am])

  function openRegisterModal() {
    setErrorMsg('')
    setStatus('')
    setLookupCode('')
    setLookup({ kind: 'idle' })
    setPhotoUploadError('')
    setPendingPhotoFile(null)
    if (photoPreviewUrl && photoPreviewUrl.startsWith('blob:')) URL.revokeObjectURL(photoPreviewUrl)
    setPhotoPreviewUrl(null)
    setConsentGranted(false)
    setConsentDecider('')
    setActiveModal({ kind: 'register' })
  }

  async function runPrivateLookup() {
    setErrorMsg('')
    setStatus('')
    const code = lookupCode.trim().toUpperCase()
    if (code) {
      if (api) {
        setBusy(true)
        try {
          const res = await api.rpc('athlete_registry_command', {
            payload: { operation: 'resolve_reference', organization_id: target.organization_id, ams_number: code }
          })
          if (res.error) {
            setLookup({ kind: 'not_found' })
            return
          }
          const data = (res.data && typeof res.data === 'object' ? res.data : {}) as Record<string, unknown>
          if (data.status === 'authorized' && typeof data.ams_number === 'string') {
            setLookup({ kind: 'confirmed', ams_number: data.ams_number })
            return
          }
          if (data.status === 'match_requires_review') {
            setLookup({ kind: 'possible_duplicate', matched_ams: code })
            return
          }
          setLookup({ kind: 'not_found' })
          return
        } finally {
          setBusy(false)
        }
      }
      if (!/^AMS-\d{4}-\d{4}$/.test(code)) {
        setLookup({ kind: 'invalid_code' })
        return
      }
      setLookup({ kind: 'confirmed', ams_number: code })
      return
    }
    const g = givenName.trim()
    const f = fatherName.trim()
    const gf = grandfatherName.trim()
    if (!g || !f || !gf || !dob) {
      setStatus(t('Enter an AMS/QR code or full three-part name and date of birth to check.', 'ለማረጋገጥ የ AMS/QR ኮድ ወይም ሙሉ ሦስት ክፍል ስም እና የትውልድ ቀን ያስገቡ።'))
      return
    }
    const localDup = roster.find(a =>
      a.given_name.toLowerCase() === g.toLowerCase() &&
      a.father_name.toLowerCase() === f.toLowerCase() &&
      a.grandfather_name.toLowerCase() === gf.toLowerCase() &&
      a.dob === dob
    )
    if (localDup) {
      setLookup({ kind: 'possible_duplicate', matched_ams: localDup.ams_number ?? 'AMS-EXISTING' })
      return
    }
    setLookup({ kind: 'clear' })
  }

  async function register(provisional: boolean) {
    setErrorMsg('')
    setStatus('')
    const g = givenName.trim()
    const f = fatherName.trim()
    const gf = grandfatherName.trim()
    if (!g || !f || !gf) return setErrorMsg(t('Enter given name, father name, and grandfather name.', 'የመጀመሪያ ስም፣ የአባት ስም እና የአያት ስም ያስገቡ።'))
    if (!dob) return setErrorMsg(t('Enter a valid date of birth.', 'ትክክለኛ የትውልድ ቀን ያስገቡ።'))
    if (isAdmin && photoMode === 'declined' && !exceptionMethod.trim()) {
      return setErrorMsg(t('Document an alternative identity verification method when photo is declined.', 'ፎቶ ካልተፈቀደ አማራጭ የማንነት ማረጋገጫ ዘዴ ይመዝግቡ።'))
    }
    const authorizerName = consentDecider.trim()
    if (consentGranted && !authorizerName) {
      return setErrorMsg(t('Enter the name of the guardian or eligible adult athlete authorizing consent.', 'ፈቃድ የሰጠውን አሳዳጊ ወይም ብቁ አዋቂ አትሌት ስም ያስገቡ።'))
    }

    const requestId = crypto.randomUUID()
    const isPhotoDeclined = isAdmin && photoMode === 'declined'
    let confirmedId: string = crypto.randomUUID()
    let confirmedEnrolmentId: string | undefined
    let confirmedCaseId: string | undefined
    let confirmedAms: string | null = lookup.kind === 'confirmed'
      ? lookup.ams_number
      : !provisional
        ? `AMS-2026-${String(1000 + roster.length + 1).slice(-4)}`
        : null
    let attachedPhotoRef: string | undefined = !isPhotoDeclined ? (photoFile.trim() || undefined) : undefined
    let consentRecorded = consentGranted
    const postRegisterErrors: string[] = []

    if (api) {
      setBusy(true)
      try {
        const canonicalPhotoRef = isPhotoDeclined
          ? null
          : (pendingPhotoFile ? 'pending-photo-upload' : (photoFile.trim() || 'pending-photo-upload'))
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
                photo_ref: canonicalPhotoRef,
                photo_exception: isPhotoDeclined,
                photo_exception_reason: isPhotoDeclined ? exceptionMethod.trim() : null,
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
                photo_ref: canonicalPhotoRef,
                photo_exception: isPhotoDeclined,
                photo_exception_reason: isPhotoDeclined ? exceptionMethod.trim() : null,
              }
            })
        if (res.error) {
          setErrorMsg(humanizeError(res.error, am, t('Could not register athlete. Check permissions and details, then retry.', 'አትሌቱን መመዝገብ አልተቻለም። ፈቃዶችን እና መረጃዎችን አረጋግጠው እንደገና ይሞክሩ።')))
          return
        }
        const data = (res.data && typeof res.data === 'object' ? res.data : {}) as Record<string, unknown>
        const returnedAthleteId = typeof data.athlete_id === 'string' && isId(data.athlete_id)
          ? data.athlete_id
          : null
        if (!returnedAthleteId) {
          setErrorMsg(t('Registration did not return a confirmed athlete identifier. Refresh the roster before retrying.', 'ምዝገባው የተረጋገጠ የአትሌት መለያ አልመለሰም። እንደገና ከመሞከርዎ በፊት ዝርዝሩን ያድሱ።'))
          return
        }
        confirmedId = returnedAthleteId
        if (typeof data.enrolment_id === 'string' && isId(data.enrolment_id)) confirmedEnrolmentId = data.enrolment_id
        if (typeof data.case_id === 'string' && isId(data.case_id)) confirmedCaseId = data.case_id
        if (typeof data.ams_number === 'string') confirmedAms = data.ams_number

        // Step 2 (concurrent post-registration tasks): attach selected photo with confirmed athlete_id and record canonical per-purpose consent.
        const photoTask = (!isPhotoDeclined && pendingPhotoFile)
          ? (async () => {
              setPhotoUploading(true)
              try {
                const upRes = await uploadPrivateMedia(api, {
                  organizationId: target.organization_id,
                  athleteId: confirmedId,
                  kind: 'athlete_photo',
                  purpose: 'profile_photo',
                  file: pendingPhotoFile,
                  skipSignedUrl: true,
                })
                if (upRes.error || !upRes.data) {
                  attachedPhotoRef = undefined
                  postRegisterErrors.push(upRes.error ?? t('Athlete registered, but profile photo upload failed. Retry from Consent & photo.', 'አትሌቱ ተመዝግቧል፣ ነገር ግን የመገለጫ ፎቶ መጫን አልተሳካም። ከፈቃድ እና ፎቶ እንደገና ይሞክሩ።'))
                } else {
                  attachedPhotoRef = upRes.data.fileRef
                }
              } finally {
                setPhotoUploading(false)
              }
            })()
          : Promise.resolve()

        const consentTask = consentGranted
          ? (async () => {
              const consentResults = await Promise.all(
                (['assessment', 'registration'] as const).map(purpose =>
                  api.rpc('consent_evidence_command', {
                    payload: {
                      operation: 'record_consent',
                      organization_id: target.organization_id,
                      athlete_id: confirmedId,
                      purpose,
                      status: 'granted',
                      method: consentMethod,
                      authorized_by_name: authorizerName,
                      wording_version: 'v1.0',
                      request_id: crypto.randomUUID(),
                    }
                  })
                )
              )
              const failed = consentResults.find(r => r.error)
              if (failed?.error) {
                consentRecorded = false
                postRegisterErrors.push(humanizeError(
                  failed.error,
                  am,
                  t('Athlete registered, but consent could not be recorded. Record consent before assessment.', 'አትሌቱ ተመዝግቧል፣ ነገር ግን ፈቃድ መመዝገብ አልተቻለም። ከምዘና በፊት ፈቃድ ይመዝግቡ።')
                ))
              } else {
                consentRecorded = true
              }
            })()
          : Promise.resolve()

        await Promise.all([photoTask, consentTask])
      } finally {
        setBusy(false)
      }
    }

    const record: AthleteRecord = {
      id: confirmedId,
      enrolment_id: confirmedEnrolmentId,
      case_id: confirmedCaseId,
      ams_number: confirmedAms,
      given_name: g,
      father_name: f,
      grandfather_name: gf,
      dob,
      branch: scopeLabel(target),
      status: provisional ? 'provisional' : 'active',
      identity_state: provisional ? 'pending_review' : (lookup.kind === 'confirmed' ? 'verified' : 'unverified'),
      photo_mode: isPhotoDeclined ? 'declined' : 'granted',
      photo_name: !isPhotoDeclined ? attachedPhotoRef : undefined,
      exception_status: isPhotoDeclined ? 'approved' : 'none',
      exception_method: isPhotoDeclined ? exceptionMethod : undefined,
      matched_ams: lookup.kind === 'possible_duplicate' ? lookup.matched_ams : undefined,
      attempts: [],
      assessment_consent_active: consentGranted ? consentRecorded : false,
    }
    setRoster(prev => [record, ...prev.filter(x => x.id !== record.id)])
    setGivenName('')
    setFatherName('')
    setGrandfatherName('')
    setLookupCode('')
    setLookup({ kind: 'idle' })
    setPhotoFile('')
    setPendingPhotoFile(null)
    if (photoPreviewUrl && photoPreviewUrl.startsWith('blob:')) URL.revokeObjectURL(photoPreviewUrl)
    setPhotoPreviewUrl(null)
    setConsentDecider('')
    setActiveModal(null)
    if (postRegisterErrors.length > 0) {
      setErrorMsg(postRegisterErrors.join(' '))
    } else {
      setStatus(provisional
        ? t('Provisional enrolment created. Recorded attempts stay pending until identity review is resolved.', 'ጊዜያዊ ምዝገባ ተፈጥሯል። የማንነት ግምገማ እስኪጠናቀቅ ሙከራዎች በመጠባበቅ ላይ ይቆያሉ።')
        : t('Athlete enrolment saved to organization roster.', 'የአትሌት ምዝገባ በድርጅቱ ዝርዝር ውስጥ ተቀምጧል።'))
    }
  }

  async function recordPendingAttempt(id: string) {
    const item = roster.find(r => r.id === id)
    if (!item) return
    setErrorMsg('')
    if (api && item.status === 'provisional') {
      if (!item.enrolment_id || !isId(item.enrolment_id)) {
        setErrorMsg(t('Missing active enrolment identifier for provisional attempt. Refresh the roster and retry.', 'ለጊዜያዊ ሙከራ ንቁ የምዝገባ መለያ ይጎድላል። ዝርዝሩን አድሰው እንደገና ይሞክሩ።'))
        return
      }
      const res = await api.rpc('identity_resolution_command', {
        payload: {
          operation: 'record_provisional_attempt',
          enrolment_id: item.enrolment_id,
          metric_code: 'sprint_20m_time_s',
          measured_value: 3.48,
        }
      })
      if (res.error) {
        setErrorMsg(humanizeError(res.error, am, t('Could not record provisional attempt.', 'ጊዜያዊ ሙከራውን መመዝገብ አልተቻለም።')))
        return
      }
    }
    const attempt: ProvisionalAttempt = {
      id: crypto.randomUUID(),
      test: '20m Linear Sprint',
      value: '3.48 s',
      status: item.status === 'provisional' ? 'pending' : 'official'
    }
    setRoster(prev => prev.map(r => r.id === id ? { ...r, attempts: [...r.attempts, attempt] } : r))
    setStatus(item.status === 'provisional'
      ? t('Attempt saved as pending. Official results stay blocked until identity is confirmed.', 'ሙከራው በመጠባበቅ ላይ ተቀምጧል። ማንነት እስኪረጋገጥ ኦፊሴላዊ ውጤቶች አይታዩም።')
      : t('Official attempt recorded.', 'ኦፊሴላዊ ሙከራ ተመዝግቧል።'))
  }

  async function submitEscalation(id: string) {
    const item = roster.find(r => r.id === id)
    const reason = escalationReason.trim()
    if (!reason) return setErrorMsg(t('Enter a reason for escalating this identity case.', 'ይህን የማንነት ጉዳይ ለማሳለፍ ምክንያት ያስገቡ።'))
    if (api) {
      if (!item?.case_id || !isId(item.case_id)) {
        setErrorMsg(t('No active identity review case identifier is linked to this athlete. Only provisional identity cases can be escalated.', 'ከዚህ አትሌት ጋር የተገናኘ ንቁ የማንነት ግምገማ ጉዳይ መለያ የለም። ጊዜያዊ የማንነት ጉዳዮች ብቻ ሊላኩ ይችላሉ።'))
        return
      }
      setBusy(true)
      try {
        const res = await api.rpc('identity_resolution_command', {
          payload: {
            operation: 'dispute_case',
            case_id: item.case_id,
            reason,
          }
        })
        if (res.error) {
          setErrorMsg(humanizeError(res.error, am, t('Could not escalate identity case.', 'የማንነት ጉዳዩን ማሳለፍ አልተቻለም።')))
          return
        }
      } finally {
        setBusy(false)
      }
    }
    setRoster(prev => prev.map(r => r.id === id ? { ...r, identity_state: 'disputed' as IdentityState, escalation_reason: reason } : r))
    setEscalatingId(null)
    setEscalationReason('')
    setStatus(t('Escalated to System Administrator for cross-organization identity resolution.', 'ድርጅት-አቋራጭ የማንነት ውሳኔ ለሲስተም አስተዳዳሪ ተልኳል።'))
  }

  async function resolveSameOrgMerge(id: string) {
    const item = roster.find(r => r.id === id)
    if (!item) return
    setErrorMsg('')
    if (api) {
      if (!item.case_id || !isId(item.case_id)) {
        setErrorMsg(t('No active identity review case identifier is linked to this athlete. Refresh the roster before merging.', 'ከዚህ አትሌት ጋር የተገናኘ ንቁ የማንነት ግምገማ ጉዳይ መለያ የለም። ከማዋሃድዎ በፊት ዝርዝሩን ያድሱ።'))
        return
      }
      setBusy(true)
      try {
        const res = await api.rpc('identity_resolution_command', {
          payload: {
            operation: 'resolve_link_existing',
            case_id: item.case_id,
            reason: 'Verified same-organization duplicate merge',
          }
        })
        if (res.error) {
          setErrorMsg(humanizeError(res.error, am, t('Could not confirm same-organization merge.', 'የተመሳሳይ ድርጅት ውህደትን ማረጋገጥ አልተቻለም።')))
          return
        }
      } finally {
        setBusy(false)
      }
    }
    setRoster(prev => prev.map(r => r.id === id ? {
      ...r,
      status: 'active',
      identity_state: 'verified',
      ams_number: r.matched_ams ?? r.ams_number ?? `AMS-2026-${String(1000 + prev.length).slice(-4)}`,
      attempts: r.attempts.map(a => ({ ...a, status: 'official' }))
    } : r))
    setStatus(t('Duplicate resolved and merged. Pending attempts are now linked to the confirmed athlete record.', 'ድግግሞሹ ተፈቶ ተዋህዷል። በመጠባበቅ ላይ የነበሩ ሙከራዎች አሁን ከተረጋገጠው የአትሌት መዝገብ ጋር ተገናኝተዋል።'))
  }

  if (selectedAthlete) {
    return (
      <Suspense fallback={<p>{t('Loading athlete profile…', 'የአትሌት መገለጫ በመጫን ላይ…')}</p>}>
        <AthleteProfile
          api={api}
          orgId={target.organization_id}
          athlete={selectedAthlete}
          am={am}
          onBack={() => setSelectedAthleteId(null)}
        />
      </Suspense>
    )
  }

  return (
    <div className="stack-col" ref={menuContainerRef}>
      <section className="panel">
        <div className="row-card-head" style={{ flexWrap: 'wrap', gap: '0.75rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.625rem', flexWrap: 'wrap' }}>
            <h2>
              <Users aria-hidden="true" style={{ width: 18, height: 18, marginRight: 6, verticalAlign: 'text-bottom' }} />
              {canRegister ? t('Athletes', 'አትሌቶች') : t('Squad Roster & Profiles', 'የቡድን ዝርዝር እና መገለጫዎች')}
            </h2>
            <span className="pill pill-accent">{roster.length}</span>
            {!canRegister && <span className="pill">{t('Read-only', 'የሚነበብ ብቻ')}</span>}
          </div>
          <div className="actions" style={{ marginTop: 0 }}>
            {api && (
              <button type="button" className="secondary" style={{ minHeight: 44 }} onClick={() => setReloadTick(n => n + 1)}>
                <RefreshCw aria-hidden="true" />{t('Refresh', 'አድስ')}
              </button>
            )}
            {canRegister && (
              <>
                <button type="button" className="secondary" style={{ minHeight: 44 }} onClick={() => setActiveModal({ kind: 'import_roster' })}>
                  <FileSpreadsheet aria-hidden="true" />{t('Import roster', 'ዝርዝር አስገባ')}
                </button>
                <button type="button" className="primary" style={{ minHeight: 44 }} onClick={openRegisterModal}>
                  <Plus aria-hidden="true" />{t('Register athlete', 'አትሌት መዝግብ')}
                </button>
              </>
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

        {canRegister && pendingTransfersCount > 0 && (
          <div className="callout" role="status" style={{ marginBottom: '0.75rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
              <span>
                <ArrowLeftRight aria-hidden="true" style={{ width: 15, height: 15, marginRight: 6, verticalAlign: 'text-bottom' }} />
                {am
                  ? `${pendingTransfersCount} በመጠባበቅ ላይ ያሉ የዝውውር ጥያቄዎች አሉ`
                  : `${pendingTransfersCount} pending transfer request${pendingTransfersCount === 1 ? '' : 's'}`}
              </span>
              <button
                type="button"
                className="secondary"
                onClick={() => setActiveModal({ kind: 'transfers' })}
              >
                {t('Review transfers', 'ዝውውሮችን ገምግም')}
              </button>
            </div>
          </div>
        )}

        <div className="org-grid" style={{ marginTop: '0.75rem', marginBottom: '0.75rem' }}>
          <label>
            {t('Search athletes', 'አትሌቶችን ፈልግ')}
            <input
              type="search"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder={t('Name or AMS number', 'ስም ወይም የ AMS ቁጥር')}
            />
          </label>
          <label>
            {t('Branch', 'ቅርንጫፍ')}
            <select aria-label={t('Filter by branch', 'በቅርንጫፍ አጣራ')} value={branchFilter} onChange={e => setBranchFilter(e.target.value)}>
              <option value="all">{t('All branches', 'ሁሉም ቅርንጫፎች')}</option>
              {branchOptions.map(b => <option key={b} value={b}>{b}</option>)}
            </select>
          </label>
          <label>
            {t('Age band', 'የዕድሜ ቡድን')}
            <select aria-label={t('Filter by age band', 'በዕድሜ ቡድን አጣራ')} value={ageBandFilter} onChange={e => setAgeBandFilter(e.target.value)}>
              <option value="all">{t('All age bands', 'ሁሉም የዕድሜ ቡድኖች')}</option>
              {['U13', 'U15', 'U17', 'U19', 'Senior'].map(band => <option key={band} value={band}>{band}</option>)}
            </select>
          </label>
          <label>
            {t('Status', 'ሁኔታ')}
            <select aria-label={t('Filter by status', 'በሁኔታ አጣራ')} value={statusFilter} onChange={e => setStatusFilter(e.target.value as typeof statusFilter)}>
              <option value="all">{t('All statuses', 'ሁሉም ሁኔታዎች')}</option>
              <option value="ready">{t('Ready', 'ዝግጁ')}</option>
              <option value="consent_needed">{t('Consent needed', 'ፈቃድ ያስፈልጋል')}</option>
              <option value="provisional">{t('Provisional', 'ጊዜያዊ')}</option>
            </select>
          </label>
        </div>

        {status && <p role="status">{status}</p>}
        {errorMsg && <p role="alert">{errorMsg}</p>}
        {loading && <p role="status">{t('Loading organization roster…', 'የድርጅቱን ዝርዝር በመጫን ላይ…')}</p>}
        {loadError && (
          <div className="callout" role="alert">
            {loadError}
            <div className="actions" style={{ marginTop: '0.5rem' }}>
              <button type="button" className="secondary" onClick={() => setReloadTick(n => n + 1)}>{t('Try again', 'እንደገና ሞክር')}</button>
            </div>
          </div>
        )}

        {!loading && !loadError && roster.length === 0 ? (
          <div className="callout" style={{ textAlign: 'center', padding: '2rem 1.25rem' }}>
            <p role="status" style={{ marginBottom: canRegister ? '1rem' : 0 }}>
              {canRegister
                ? t('No athletes registered in this organization yet. Register your first athlete or import an existing roster.', 'በዚህ ድርጅት ውስጥ ገና የተመዘገቡ አትሌቶች የሉም። የመጀመሪያውን አትሌት ይመዝግቡ ወይም ነባር ዝርዝር ያስገቡ።')
                : t('No athletes assigned to your roster yet. Ask an Organization Administrator to register athletes.', 'በዝርዝርዎ ውስጥ ገና የተመደቡ አትሌቶች የሉም።')}
            </p>
            {canRegister && (
              <div className="actions" style={{ justifyContent: 'center' }}>
                <button type="button" className="primary" onClick={openRegisterModal}>
                  <Plus aria-hidden="true" />{t('Register athlete', 'አትሌት መዝግብ')}
                </button>
                <button type="button" className="secondary" onClick={() => setActiveModal({ kind: 'import_roster' })}>
                  <FileSpreadsheet aria-hidden="true" />{t('Import roster', 'ዝርዝር አስገባ')}
                </button>
              </div>
            )}
          </div>
        ) : !loading && !loadError && filteredRoster.length === 0 ? (
          <div className="callout">
            {t('No athletes match your current filters.', 'ከአሁኑ ማጣሪያዎችዎ ጋር የሚዛመዱ አትሌቶች የሉም።')}
          </div>
        ) : (
          <div className="chart-list">
            {filteredRoster.map(item => {
              const fullName = `${item.given_name} ${item.father_name} ${item.grandfather_name}`.trim()
              const pill = consentPillFor(item)
              const band = ageBandForDob(item.dob)
              const menuOpen = openMenuId === item.id
              return (
                <article className="row-card" key={item.id} style={{ position: 'relative' }}>
                  <div className="row-card-head" style={{ flexWrap: 'wrap', gap: '0.75rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', minWidth: 0 }}>
                      <span
                        className="icon-tile"
                        aria-hidden="true"
                        style={{ width: 40, height: 40, borderRadius: '999px', fontWeight: 650, fontSize: '0.85rem' }}
                      >
                        {initialsFor(item)}
                      </span>
                      <div style={{ minWidth: 0 }}>
                        <button
                          type="button"
                          onClick={() => setSelectedAthleteId(item.id)}
                          style={{
                            padding: 0,
                            minHeight: 32,
                            fontWeight: 620,
                            fontSize: '0.95rem',
                            color: 'var(--ink)',
                            textAlign: 'left',
                          }}
                        >
                          {fullName}
                        </button>
                        <p style={{ margin: 0, fontSize: '0.8rem' }}>
                          {item.status === 'provisional'
                            ? t('Provisional · Pending review', 'ጊዜያዊ · ግምገማ ይጠብቃል')
                            : (item.ams_number ?? 'AMS')}
                          {' · '}{t('DOB', 'የትውልድ ቀን')}: {item.dob || '—'}
                        </p>
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                      <span className="pill">{band}</span>
                      <span className="pill">{item.branch}</span>
                      <span className={pill.accent ? 'pill pill-accent' : 'pill'}>{pill.label}</span>
                      <div style={{ position: 'relative' }}>
                        <button
                          type="button"
                          className="secondary"
                          aria-haspopup="menu"
                          aria-expanded={menuOpen}
                          aria-label={`${t('Actions for', 'ተግባራት ለ')} ${fullName}`}
                          style={{ minWidth: 44, minHeight: 44, padding: '0.5rem', justifyContent: 'center' }}
                          onClick={() => setOpenMenuId(curr => curr === item.id ? null : item.id)}
                        >
                          <MoreVertical aria-hidden="true" />
                        </button>
                        {menuOpen && (
                          <div
                            role="menu"
                            aria-label={`${t('Athlete actions for', 'የአትሌት ተግባራት ለ')} ${fullName}`}
                            style={{
                              position: 'absolute',
                              right: 0,
                              top: 'calc(100% + 4px)',
                              zIndex: 40,
                              minWidth: 210,
                              background: 'var(--surface)',
                              border: '1px solid var(--line-strong)',
                              borderRadius: 12,
                              boxShadow: '0 14px 36px -8px rgba(0, 0, 0, 0.24)',
                              padding: '0.35rem',
                              display: 'grid',
                              gap: '0.15rem',
                            }}
                          >
                            <button
                              type="button"
                              role="menuitem"
                              style={{ width: '100%', justifyContent: 'flex-start', minHeight: 44 }}
                              onClick={() => { setOpenMenuId(null); setSelectedAthleteId(item.id) }}
                            >
                              <UserRound aria-hidden="true" />{t('View profile', 'መገለጫ ይመልከቱ')}
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              style={{ width: '100%', justifyContent: 'flex-start', minHeight: 44 }}
                              onClick={() => { setOpenMenuId(null); setActiveModal({ kind: 'consent', athleteId: item.id }) }}
                            >
                              <FileCheck2 aria-hidden="true" />{t('Consent & photo', 'ፈቃድ እና ፎቶ')}
                            </button>
                            {canRegister && (
                              <button
                                type="button"
                                role="menuitem"
                                style={{ width: '100%', justifyContent: 'flex-start', minHeight: 44 }}
                                onClick={() => { setOpenMenuId(null); setActiveModal({ kind: 'transfers', athleteId: item.id }) }}
                              >
                                <ArrowLeftRight aria-hidden="true" />{t('Transfer athlete', 'አትሌት አዛውር')}
                              </button>
                            )}
                            {canRegister && item.identity_state !== 'disputed' && (
                              <button
                                type="button"
                                role="menuitem"
                                style={{ width: '100%', justifyContent: 'flex-start', minHeight: 44 }}
                                onClick={() => { setOpenMenuId(null); setEscalatingId(item.id); setEscalationReason('') }}
                              >
                                <ShieldAlert aria-hidden="true" />{t('Escalate identity dispute', 'የማንነት ክርክር አሳልፍ')}
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  <p style={{ marginTop: '0.5rem' }}>
                    {t('Identity status', 'የማንነት ሁኔታ')}: <strong>{stateLabel(item.identity_state)}</strong>
                    {' · '}
                    {item.photo_mode === 'granted'
                      ? `${t('Photo', 'ፎቶ')}: ${item.photo_name ?? t('On file', 'በመዝገብ ላይ')}`
                      : `${t('Neutral avatar · Photo exception', 'ገለልተኛ አምሳያ · የፎቶ ልዩ ፈቃድ')} (${item.exception_status === 'approved' ? t('Approved', 'ጸድቋል') : t('Pending review', 'ግምገማ ይጠብቃል')})`}
                  </p>

                  {item.status === 'provisional' && (
                    <div className="callout">
                      {t('Official results are unavailable while identity verification is pending. Recorded attempts are preserved as pending.', 'የማንነት ማረጋገጫ እስኪጠናቀቅ ኦፊሴላዊ ውጤቶች አይገኙም። የተመዘገቡ ሙከራዎች በመጠባበቅ ላይ ይቀመጣሉ።')}
                    </div>
                  )}

                  {item.attempts.length > 0 && (
                    <p>
                      {t('Attempts preserved', 'የተቀመጡ ሙከራዎች')}: {item.attempts.length} (
                      {item.attempts.map(a => `${a.test} ${a.value} · ${a.status === 'pending' ? t('Pending', 'በመጠባበቅ ላይ') : t('Official', 'ኦፊሴላዊ')}`).join(', ')})
                    </p>
                  )}

                  {item.status === 'provisional' && (
                    <div className="actions">
                      <button type="button" className="secondary" onClick={() => { void recordPendingAttempt(item.id) }}>
                        <CheckCircle2 aria-hidden="true" />{t('Record pending attempt', 'በመጠባበቅ ላይ ያለ ሙከራ መዝግብ')}
                      </button>
                      {canRegister && isAdmin && (
                        <button type="button" className="secondary" disabled={busy} onClick={() => { void resolveSameOrgMerge(item.id) }}>
                          <GitMerge aria-hidden="true" />{t('Confirm same-org merge', 'ተመሳሳይ ድርጅት ውህደት አረጋግጥ')}
                        </button>
                      )}
                      {canRegister && item.identity_state !== 'disputed' && (
                        <button type="button" className="secondary" onClick={() => { setEscalatingId(item.id); setEscalationReason('') }}>
                          <ShieldAlert aria-hidden="true" />{t('Escalate cross-org case', 'ለሲስተም አስተዳዳሪ አሳልፍ')}
                        </button>
                      )}
                    </div>
                  )}

                  {escalatingId === item.id && (
                    <div className="setup-step" style={{ marginTop: '0.75rem' }}>
                      <label>{t('Escalation reason', 'የማሳለፍ ምክንያት')}
                        <input
                          value={escalationReason}
                          onChange={e => setEscalationReason(e.target.value)}
                          placeholder={t('Possible match with another organization', 'ከሌላ ድርጅት ጋር ተመሳሳይ ማንነት ሊኖር ይችላል')}
                        />
                      </label>
                      <div className="actions">
                        <button type="button" className="primary" disabled={busy} onClick={() => { void submitEscalation(item.id) }}>
                          {t('Submit escalation', 'ማሳለፊያ ላክ')}
                        </button>
                        <button type="button" className="secondary" onClick={() => setEscalatingId(null)}>
                          {t('Cancel', 'ሰርዝ')}
                        </button>
                      </div>
                    </div>
                  )}
                </article>
              )
            })}
          </div>
        )}
      </section>

      <dialog
        ref={dialogRef}
        className="modal-dialog"
        aria-labelledby="athletes-modal-title"
        onCancel={e => { e.preventDefault(); setActiveModal(null) }}
        onClick={e => { if (e.target === dialogRef.current) setActiveModal(null) }}
        style={{ maxWidth: activeModal?.kind === 'register' ? 680 : 880, width: 'calc(100% - 2rem)', maxHeight: '90dvh', overflowY: 'auto' }}
      >
        {activeModal && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ type: 'spring', bounce: 0, duration: 0.24 }}
          >
            <div className="admin-gate-head" style={{ marginBottom: '0.75rem' }}>
              <h2 id="athletes-modal-title">
                {activeModal.kind === 'register'
                  ? t('Register athlete', 'አትሌት መዝግብ')
                  : activeModal.kind === 'import_roster'
                    ? t('Import roster', 'ዝርዝር አስገባ')
                    : activeModal.kind === 'consent'
                      ? t('Consent & photo', 'ፈቃድ እና ፎቶ')
                      : t('Transfers & enrolments', 'ዝውውሮች እና ምዝገባዎች')}
              </h2>
              <button type="button" className="admin-gate-close" aria-label={t('Close', 'ዝጋ')} onClick={() => setActiveModal(null)}>
                <X aria-hidden="true" />
              </button>
            </div>

            {activeModal.kind === 'register' && (
              <>
                <p>{t('Check for an existing AMS identity privately before creating a new enrolment. Other organization rosters are never exposed.', 'አዲስ ምዝገባ ከመፍጠርዎ በፊት ነባር የ AMS ማንነትን በግል ያረጋግጡ። የሌሎች ድርጅቶች ዝርዝር በፍጹም አይታይም።')}</p>

                <div className="setup-step">
                  <h3><Search aria-hidden="true" /> {t('Private identity lookup (optional)', 'የግል ማንነት ፍለጋ (አማራጭ)')}</h3>
                  <label>{t('AMS number or QR code (optional)', 'የ AMS ቁጥር ወይም QR ኮድ (አማራጭ)')}
                    <input
                      placeholder="AMS-2026-0101"
                      value={lookupCode}
                      onChange={e => { setLookupCode(e.target.value); setLookup({ kind: 'idle' }) }}
                    />
                  </label>
                  <div className="actions" style={{ marginTop: '0.75rem' }}>
                    <button type="button" className="secondary" disabled={busy} onClick={() => { void runPrivateLookup() }}>
                      <Search aria-hidden="true" />{t('Check existing identity', 'ነባር ማንነትን አረጋግጥ')}
                    </button>
                  </div>
                  {(lookup.kind === 'invalid_code' || lookup.kind === 'not_found') && <p role="alert">{t('No matching identity found for that code.', 'ለዚያ ኮድ የሚዛመድ ማንነት አልተገኘም።')}</p>}
                  {lookup.kind === 'confirmed' && <div className="callout" role="status">
                    <UserCheck aria-hidden="true" /> {t('Confirmed AMS identity:', 'የተረጋገጠ የ AMS ማንነት፡')} <strong>{lookup.ams_number}</strong>. {t('Add an enrolment below without exposing other organization records.', 'የሌሎች ድርጅቶች መዝገብ ሳይታይ ከታች ምዝገባ ያክሉ።')}
                  </div>}
                  {lookup.kind === 'possible_duplicate' && <div className="callout" role="status">
                    <ShieldAlert aria-hidden="true" /> {t('Possible duplicate identity detected. Other rosters stay hidden. Continue provisionally to avoid creating a duplicate.', 'ተመሳሳይ ማንነት ሊኖር ይችላል። ሌሎች ዝርዝሮች ተደብቀዋል። ድግግሞሽን ለማስቀረት በጊዜያዊነት ይቀጥሉ።')}
                  </div>}
                  {lookup.kind === 'clear' && <div className="callout" role="status">
                    {t('No existing match found. You can create a new enrolment.', 'ነባር ተዛማጅ አልተገኘም። አዲስ ምዝገባ መፍጠር ይችላሉ።')}
                  </div>}
                </div>

                <form className="org-form" onSubmit={e => { e.preventDefault(); void register(false) }}>
                  <div className="org-grid">
                    <label>{t('Given name', 'የመጀመሪያ ስም')}<input required maxLength={80} value={givenName} onChange={e => setGivenName(e.target.value)} /></label>
                    <label>{t("Father's name", 'የአባት ስም')}<input required maxLength={80} value={fatherName} onChange={e => setFatherName(e.target.value)} /></label>
                    <label>{t("Grandfather's name", 'የአያት ስም')}<input required maxLength={80} value={grandfatherName} onChange={e => setGrandfatherName(e.target.value)} /></label>
                  </div>

                  {useEthiopian
                    ? <Picker label={t('Date of birth · Ethiopian', 'የትውልድ ቀን · ኢትዮጵያዊ')} value={dob} onChange={setDob} />
                    : <GregorianDatePicker label={t('Date of birth · Gregorian', 'የትውልድ ቀን · ጎርጎርዮሳዊ')} value={dob} onChange={setDob} am={am} required />}

                  <div className="setup-step">
                    <h3><FileCheck2 aria-hidden="true" /> {t('Consent & authorization', 'ፈቃድ እና ፍቃድ አሰጣጥ')}</h3>
                    <label className="check-row">
                      <input type="checkbox" checked={consentGranted} onChange={e => setConsentGranted(e.target.checked)} />
                      <span>{t('Assessment & registration consent granted', 'የምዘና እና የምዝገባ ፈቃድ ተሰጥቷል')}</span>
                    </label>
                    {consentGranted && (
                      <div className="org-grid" style={{ marginTop: '0.5rem' }}>
                        <label>{t('Authorization method', 'የፈቃድ ዘዴ')}
                          <select value={consentMethod} onChange={e => setConsentMethod(e.target.value as 'in_person_guardian' | 'adult_athlete_self')}>
                            <option value="in_person_guardian">{t('In-person guardian confirmation', 'በአካል የአሳዳጊ ማረጋገጫ')}</option>
                            <option value="adult_athlete_self">{t('Eligible adult athlete', 'ብቁ አዋቂ አትሌት')}</option>
                          </select>
                        </label>
                        <label>{t('Authorizing person (required when consent is checked)', 'ፈቃድ ሰጪ (ፈቃድ ሲመረጥ አስፈላጊ)')}
                          <input required={consentGranted} value={consentDecider} onChange={e => setConsentDecider(e.target.value)} placeholder={t('Guardian or adult athlete name', 'የአሳዳጊ ወይም የአትሌት ስም')} />
                        </label>
                      </div>
                    )}
                  </div>

                  <div className="setup-step">
                    <h3><Camera aria-hidden="true" /> {t('Profile photo and identity check', 'የመገለጫ ፎቶ እና የማንነት ማረጋገጫ')}</h3>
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
                          <span className="icon-tile"><Camera aria-hidden="true" /></span>
                          <div>
                            <strong>{t('Athlete identification photo', 'የአትሌት መታወቂያ ፎቶ')}</strong>
                            <p>{t('Collected only with explicit permission. JPG, PNG or WebP.', 'በግልጽ ፈቃድ ብቻ ይሰበሰባል። JPG፣ PNG ወይም WebP።')}</p>
                          </div>
                        </div>
                        <label>{t('Upload profile photo', 'የመገለጫ ፎቶ ይጫኑ')}
                          <input
                            type="file"
                            accept="image/jpeg,image/png,image/webp"
                            aria-label={t('Upload profile photo', 'የመገለጫ ፎቶ ይጫኑ')}
                            disabled={photoUploading || busy}
                            onChange={e => {
                              const file = e.target.files?.[0]
                              if (!file) return
                              setPhotoUploadError('')
                              const err = validateMediaFile(file, 'athlete_photo')
                              if (err) {
                                setPhotoUploadError(err)
                                return
                              }
                              setPendingPhotoFile(file)
                              setPhotoFile(file.name)
                              if (photoPreviewUrl && photoPreviewUrl.startsWith('blob:')) URL.revokeObjectURL(photoPreviewUrl)
                              setPhotoPreviewUrl(typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : null)
                              setStatus(t('Profile photo selected. It will upload privately once the athlete record is created.', 'የመገለጫ ፎቶ ተመርጧል። የአትሌቱ መዝገብ ሲፈጠር በግል ይጫናል።'))
                            }}
                          />
                        </label>
                        {photoUploading && <p role="status">{t('Uploading photo to private storage…', 'ፎቶ ወደ ግል ማከማቻ በመጫን ላይ…')}</p>}
                        {photoUploadError && <p role="alert">{photoUploadError}</p>}
                        {photoPreviewUrl && (
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.625rem', margin: '0.5rem 0' }}>
                            <img
                              src={photoPreviewUrl}
                              alt={t('Selected athlete photo preview', 'የተመረጠ የአትሌት ፎቶ ቅድመ እይታ')}
                              style={{ width: 48, height: 48, borderRadius: 12, objectFit: 'cover', border: '1px solid var(--border)' }}
                            />
                            <span className="pill pill-accent">{t('Photo ready · Uploads on save', 'ፎቶ ዝግጁ ነው · ሲቀመጥ ይጫናል')}</span>
                          </div>
                        )}
                        <label>{t('Profile photo filename', 'የመገለጫ ፎቶ ፋይል ስም')}
                          <input placeholder="athlete-photo.jpg" value={photoFile} onChange={e => setPhotoFile(e.target.value)} />
                        </label>
                      </div>
                    ) : (
                      <div style={{ marginTop: '0.75rem' }}>
                        <div className="row-card-head">
                          <span className="icon-tile" aria-label={t('Neutral avatar', 'ገለልተኛ አምሳያ')}><UserRound aria-hidden="true" /></span>
                          <span className="pill">{t('Administrator exception approved', 'የአስተዳዳሪ ልዩ ፈቃድ ጸድቋል')}</span>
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
                  <div className="actions" style={{ justifyContent: 'flex-end', marginTop: '1rem' }}>
                    <button type="button" className="secondary" onClick={() => setActiveModal(null)}>{t('Cancel', 'ሰርዝ')}</button>
                    {lookup.kind === 'possible_duplicate' && (
                      <button type="button" className="secondary" disabled={busy} onClick={() => { void register(true) }}>
                        {t('Continue provisionally', 'በጊዜያዊነት ቀጥል')}
                      </button>
                    )}
                    <button className="primary" disabled={busy}>
                      <UserRoundPlus aria-hidden="true" />{lookup.kind === 'confirmed' ? t('Add enrolment', 'ምዝገባ አክል') : t('Create athlete enrolment', 'የአትሌት ምዝገባ ፍጠር')}
                    </button>
                  </div>
                </form>
              </>
            )}

            {activeModal.kind === 'import_roster' && (
              <Suspense fallback={<p>{t('Loading roster import…', 'የዝርዝር ማስገቢያ በመጫን ላይ…')}</p>}>
                <RosterImport
                  api={api}
                  orgId={target.organization_id}
                  roster={roster}
                  defaultBranch={scopeLabel(target)}
                  defaultBranchId={target.branch_id ?? undefined}
                  isAdmin={isAdmin}
                  am={am}
                  onCommit={added => {
                    setRoster(prev => [...added, ...prev])
                  }}
                  onCommittedReload={() => setReloadTick(n => n + 1)}
                />
              </Suspense>
            )}

            {activeModal.kind === 'consent' && (
              <Suspense fallback={<p>{t('Loading consent…', 'ፈቃድ በመጫን ላይ…')}</p>}>
                <ConsentPanel
                  api={api}
                  account={account}
                  orgId={target.organization_id}
                  roster={roster}
                  initialAthleteId={activeModal.athleteId}
                  isAdmin={isAdmin}
                  am={am}
                />
              </Suspense>
            )}

            {activeModal.kind === 'transfers' && (
              <Suspense fallback={<p>{t('Loading transfers…', 'ዝውውሮች በመጫን ላይ…')}</p>}>
                <TransfersPanel
                  api={api}
                  account={account}
                  orgId={target.organization_id}
                  orgName={target.organization_name}
                  roster={roster}
                  initialAthleteId={activeModal.athleteId}
                  onChanged={() => setTransferTick(n => n + 1)}
                  am={am}
                />
              </Suspense>
            )}
          </motion.div>
        )}
      </dialog>
    </div>
  )
}
