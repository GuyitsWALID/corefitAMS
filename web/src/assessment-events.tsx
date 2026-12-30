import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { motion } from 'motion/react'
import {
  ArrowLeft,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileClock,
  Lock,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react'
import { humanizeError, statusLabel, tr } from './i18n'
import { isId, scopeLabel, type WorkspaceAssignment } from './workspace'
import { fetchAuthorizedOrgCycles, type OrgCycleSummary } from './org-cycles'

const OfflineCapture = lazy(() => import('./offline-capture'))
const PhysicalAttempts = lazy(() => import('./physical-attempts'))
const EventFinalization = lazy(() => import('./event-finalization'))
const HistoricalImport = lazy(() => import('./historical-import'))

export type AttendanceState = 'present' | 'present_deferred' | 'absent'
export type RestrictionLevel = 'clear' | 'conditional' | 'restricted'
export type EventLifecycleStatus = 'scheduled' | 'in_progress' | 'finalized'

export interface AthleteAttendance {
  id: string
  enrolmentId?: string
  resultId?: string
  name: string
  ageGroup?: string
  consentActive?: boolean
  restrictionStatus?: RestrictionLevel
  attendance: AttendanceState
  restriction?: string
}

export interface LateReviewSummary {
  late_review_id: string
  athlete: string
  station: string
  value: string
  status: 'pending_review' | 'accepted' | 'rejected'
}

export interface FinalizedResultSummary {
  result_id: string
  athlete: string
  protocol: string
  value: string
}

export interface PinnedProtocolInfo {
  protocol_version_id: string
  name: string
  version_number: number
  is_required: boolean
  scope: 'shared' | 'local'
  approval_reference?: string | null
}

export interface StationPlan {
  id: string
  name: string
  coach: string
  completed: number
  total: number
  protocolVersionId?: string
  versionNumber?: number
  isRequired?: boolean
  confirmed?: boolean
  fromServer?: boolean
}

interface AssessmentEvent {
  id: string
  title: string
  eventDate: string
  mode: 'solo' | 'group'
  status: EventLifecycleStatus
  lead: string
  venue: string
  cycleId?: string
  cycleTitle?: string
  windowId?: string | null
  windowLabel?: string
  eligibleCohorts?: string[]
  pinnedProtocols?: PinnedProtocolInfo[]
  rosterCount: number
  presentCount: number
  completedEntries: number
  stationsCount: number
  finalizedAt?: string | null
  roster: AthleteAttendance[]
  stations: StationPlan[]
  lateReviews?: LateReviewSummary[]
  finalizedResults?: FinalizedResultSummary[]
}

interface CatalogueProtocolItem {
  version_id: string
  name_en: string
  name_am?: string
  version_number: number
  scope: 'shared' | 'local'
  status: string
}

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10)
}

function deriveEventStatus(params: {
  rawStatus?: string
  finalizedAt?: string | null
  eventDate: string
  completedEntries: number
  stationsConfirmed: boolean
}): EventLifecycleStatus {
  const raw = (params.rawStatus ?? '').trim().toLowerCase()
  if (raw === 'finalized' || Boolean(params.finalizedAt)) return 'finalized'
  if (raw === 'draft' || raw === 'scheduled') return 'scheduled'
  if (raw === 'in_progress') return 'in_progress'
  if (params.completedEntries > 0 || params.stationsConfirmed) return 'in_progress'
  if (params.eventDate > todayIsoDate()) return 'scheduled'
  return 'in_progress'
}

function eventStatusLabel(status: EventLifecycleStatus, am: boolean): string {
  if (status === 'finalized') return statusLabel('finalized', am)
  if (status === 'scheduled') return am ? 'የታቀደ' : statusLabel('scheduled', false)
  return am ? 'በሂደት ላይ' : statusLabel('in_progress', false)
}

function enrichWithCycle(
  ev: AssessmentEvent,
  cycles: OrgCycleSummary[],
  am: boolean,
): AssessmentEvent {
  if (!ev.cycleId) return ev
  const cycle = cycles.find(c => c.cycle_id === ev.cycleId)
  if (!cycle) return ev
  const isRetest = Boolean(ev.windowId && cycle.retest_window.window_id === ev.windowId)
  const win = isRetest ? cycle.retest_window : cycle.baseline_window
  const windowLabel = ev.windowLabel ?? `${isRetest ? (am ? 'ድጋሚ ምዘና' : 'Retest') : (am ? 'መጀመሪያ' : 'Baseline')} (${win.starts_on} → ${win.ends_on})`
  const pinnedProtocols: PinnedProtocolInfo[] = ev.pinnedProtocols?.length
    ? ev.pinnedProtocols
    : cycle.requirements.map(req => ({
        protocol_version_id: req.protocol_version_id,
        name: am && req.name_am ? req.name_am : req.name_en,
        version_number: req.version_number,
        is_required: req.is_required,
        scope: 'shared',
        approval_reference: req.approval_reference ?? null,
      }))
  return {
    ...ev,
    cycleTitle: ev.cycleTitle ?? cycle.title,
    windowLabel,
    eligibleCohorts: ev.eligibleCohorts?.length ? ev.eligibleCohorts : cycle.age_groups,
    pinnedProtocols: pinnedProtocols.length ? pinnedProtocols : undefined,
  }
}

function parseServerEvent(raw: unknown, venue: string): AssessmentEvent | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const id = String(r.event_id ?? r.id ?? '')
  if (!id) return null
  const rosterRaw = Array.isArray(r.roster) ? r.roster : []
  const roster: AthleteAttendance[] = rosterRaw
    .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object'))
    .map(a => ({
      id: String(a.athlete_id ?? a.enrolment_id ?? a.id ?? crypto.randomUUID()),
      enrolmentId: typeof a.enrolment_id === 'string' ? a.enrolment_id : undefined,
      resultId: typeof a.result_id === 'string' ? a.result_id : undefined,
      name: [a.given_name, a.father_name].filter(Boolean).join(' ') || String(a.name ?? 'Athlete'),
      ageGroup: typeof a.age_group === 'string' ? a.age_group : undefined,
      consentActive: a.consent_active === false ? false : true,
      restrictionStatus: (a.restriction_status === 'restricted' || a.restriction_status === 'conditional'
        ? a.restriction_status
        : 'clear') as RestrictionLevel,
      attendance: (a.attendance === 'present_deferred' || a.attendance === 'absent' ? a.attendance : 'present') as AttendanceState,
      restriction: typeof a.restriction === 'string' ? a.restriction : undefined,
    }))
  const stationsRaw = Array.isArray(r.stations) ? r.stations : []
  const stations: StationPlan[] = stationsRaw
    .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
    .map(s => ({
      id: String(s.event_protocol_id ?? s.id ?? crypto.randomUUID()),
      name: String(s.protocol_name_en ?? s.station_name ?? s.name ?? 'Station'),
      coach: String(s.assigned_coach_id ?? s.coach ?? 'Assigned coach'),
      completed: typeof s.completed === 'number' ? s.completed : 0,
      total: typeof s.total === 'number' ? s.total : roster.length,
      protocolVersionId: typeof s.protocol_version_id === 'string' ? s.protocol_version_id : undefined,
      confirmed: s.station_confirmed === true,
      fromServer: true,
    }))

  const eventDate = typeof r.event_date === 'string' && r.event_date ? r.event_date : todayIsoDate()
  const finalizedAt = typeof r.finalized_at === 'string' ? r.finalized_at : null
  const completedEntries = typeof r.completed_entries === 'number'
    ? r.completed_entries
    : stations.reduce((sum, s) => sum + s.completed, 0)
  const rosterCount = typeof r.roster_count === 'number' ? r.roster_count : roster.length
  const presentCount = typeof r.present_count === 'number'
    ? r.present_count
    : roster.filter(a => a.attendance === 'present' || a.attendance === 'present_deferred').length
  const stationsCount = typeof r.stations_count === 'number' ? r.stations_count : stations.length

  const status = deriveEventStatus({
    rawStatus: typeof r.status === 'string' ? r.status : undefined,
    finalizedAt,
    eventDate,
    completedEntries,
    stationsConfirmed: stations.some(s => s.confirmed),
  })

  const lateRaw = Array.isArray(r.late_reviews) ? r.late_reviews : []
  const lateReviews: LateReviewSummary[] = lateRaw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map(item => ({
      late_review_id: String(item.late_review_id ?? item.id ?? ''),
      athlete: String(item.athlete ?? item.athlete_name ?? 'Athlete'),
      station: String(item.station ?? item.protocol_name ?? 'Station'),
      value: String(item.value ?? ''),
      status: (item.status === 'accepted' || item.status === 'rejected' ? item.status : 'pending_review') as LateReviewSummary['status'],
    }))
    .filter(item => Boolean(item.late_review_id))
  const resultsRaw = Array.isArray(r.results) ? r.results : []
  const finalizedResults: FinalizedResultSummary[] = resultsRaw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map(item => ({
      result_id: String(item.result_id ?? item.id ?? ''),
      athlete: String(item.athlete ?? item.athlete_name ?? 'Athlete'),
      protocol: String(item.protocol ?? item.protocol_code ?? 'Assessment'),
      value: String(item.value ?? item.measured_value ?? ''),
    }))
    .filter(item => Boolean(item.result_id))

  return {
    id,
    title: String(r.title ?? 'Assessment event'),
    eventDate,
    mode: r.mode === 'group' || r.mode === 'team' ? 'group' : 'solo',
    status,
    lead: String(r.lead ?? r.lead_user_id ?? 'Event lead'),
    venue: String(r.branch_name ?? venue),
    cycleId: typeof r.cycle_id === 'string' ? r.cycle_id : undefined,
    cycleTitle: typeof r.cycle_title === 'string' ? r.cycle_title : undefined,
    windowId: typeof r.cycle_window_id === 'string' ? r.cycle_window_id : null,
    rosterCount,
    presentCount,
    completedEntries,
    stationsCount,
    finalizedAt,
    roster,
    stations,
    lateReviews: lateReviews.length ? lateReviews : undefined,
    finalizedResults: finalizedResults.length ? finalizedResults : undefined,
  }
}

export default function AssessmentEvents({ api, target, initialCycleId, am }: {
  api?: SupabaseClient
  account: string
  target: WorkspaceAssignment
  initialCycleId?: string | null
  am: boolean
}) {
  const t = tr(am)
  const [events, setEvents] = useState<AssessmentEvent[]>([])
  const [orgRoster, setOrgRoster] = useState<AthleteAttendance[]>([])
  const [loading, setLoading] = useState(Boolean(api))
  const [loadError, setLoadError] = useState('')
  const [reloadTick, setReloadTick] = useState(0)
  const [busy, setBusy] = useState(false)

  // Directory filters & navigation
  const [activeEventId, setActiveEventId] = useState<string | null>(null)
  const [workspaceStep, setWorkspaceStep] = useState<1 | 2 | 3>(1)
  const [searchQuery, setSearchQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | EventLifecycleStatus>('all')

  // Inline collapsible offline prep panel inside Step 1
  const [offlineExpanded, setOfflineExpanded] = useState(true)
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true))
  const [offlinePendingCount, setOfflinePendingCount] = useState(0)

  // Create event modal state
  const [createModalOpen, setCreateModalOpen] = useState(false)
  const [mode, setMode] = useState<'solo' | 'group'>('solo')
  const [title, setTitle] = useState('')
  const [eventDate, setEventDate] = useState(() => todayIsoDate())
  const [lead, setLead] = useState('Head Coach Selam')
  const [selectedCycleId, setSelectedCycleId] = useState<string>(initialCycleId ?? '')
  const [selectedWindow, setSelectedWindow] = useState<'baseline' | 'retest'>('baseline')
  const [selectedStandaloneProtocols, setSelectedStandaloneProtocols] = useState<string[]>([])
  const [modalError, setModalError] = useState('')

  // Historical import modal state (preserved intact)
  const [historyModalOpen, setHistoryModalOpen] = useState(false)

  // Workspace feedback & cycle/catalogue data
  const [status, setStatus] = useState('')
  const [alertMessage, setAlertMessage] = useState('')
  const [orgCycles, setOrgCycles] = useState<OrgCycleSummary[]>([])
  const [cyclesLoading, setCyclesLoading] = useState(false)
  const [localProtocols, setLocalProtocols] = useState<CatalogueProtocolItem[]>([])
  const [publishedProtocols, setPublishedProtocols] = useState<CatalogueProtocolItem[]>([])
  const [pinAttemptId, setPinAttemptId] = useState('')

  const createDialogRef = useRef<HTMLDialogElement>(null)
  const historyDialogRef = useRef<HTMLDialogElement>(null)
  const autoOpenedCycleRef = useRef<string | null>(null)

  const canCreateEvent = target.actions.includes('entry') || target.role === 'organization_administrator'
  const canFinalize = target.actions.includes('finalize') || target.role === 'organization_administrator'
  const canImportHistorical = target.role === 'organization_administrator' || target.role === 'head_coach'
  const showFinalizationStep = target.role !== 'performance_coach' || canFinalize

  const activeEvent = activeEventId ? (events.find(e => e.id === activeEventId) ?? null) : null
  const selectedCycle = orgCycles.find(c => c.cycle_id === selectedCycleId) ?? null

  // Track real browser online/offline state for Step 1 collapsible header badge
  useEffect(() => {
    const onOnline = () => setIsOnline(true)
    const onOffline = () => setIsOnline(false)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, [])

  // Auto-open + New event modal pre-selected when navigated from Cycle Requirements
  useEffect(() => {
    if (initialCycleId && autoOpenedCycleRef.current !== initialCycleId) {
      autoOpenedCycleRef.current = initialCycleId
      setSelectedCycleId(initialCycleId)
      setActiveEventId(null)
      setModalError('')
      if (canCreateEvent) setCreateModalOpen(true)
    }
  }, [initialCycleId, canCreateEvent])

  // Keep eventDate aligned with selected cycle window bounds
  useEffect(() => {
    if (!selectedCycle) return
    const win = selectedWindow === 'baseline' ? selectedCycle.baseline_window : selectedCycle.retest_window
    if (eventDate < win.starts_on || eventDate > win.ends_on) {
      setEventDate(win.starts_on)
    }
  }, [selectedCycle?.cycle_id, selectedWindow])

  // Guard Step 3 if role cannot view it
  useEffect(() => {
    if (!showFinalizationStep && workspaceStep === 3) {
      setWorkspaceStep(1)
    }
  }, [showFinalizationStep, workspaceStep])

  // Sync <dialog> modals
  useEffect(() => {
    const el = createDialogRef.current
    if (!el) return
    if (createModalOpen) {
      if (!el.open) el.showModal()
    } else if (el.open) {
      el.close()
    }
  }, [createModalOpen])

  useEffect(() => {
    const el = historyDialogRef.current
    if (!el) return
    if (historyModalOpen) {
      if (!el.open) el.showModal()
    } else if (el.open) {
      el.close()
    }
  }, [historyModalOpen])

  // Reset selected workspace view on organization switch
  useEffect(() => {
    setActiveEventId(null)
    setWorkspaceStep(1)
    setSearchQuery('')
    setStatusFilter('all')
    setStatus('')
    setAlertMessage('')
  }, [target.organization_id])

  // Load events, cycles, protocol catalogue, and organization roster
  useEffect(() => {
    if (!api) return
    let mounted = true
    setLoading(true)
    setCyclesLoading(true)
    setLoadError('')
    async function loadAll() {
      const [evRes, cycleRes, catRes, rosterRes] = await Promise.all([
        api!.rpc('assessment_event_command', {
          payload: { operation: 'list_events', organization_id: target.organization_id }
        }),
        fetchAuthorizedOrgCycles(api!, target.organization_id),
        api!.rpc('protocol_library_command', {
          payload: { operation: 'list_catalogue', organization_id: target.organization_id }
        }),
        api!.rpc('athlete_registry_command', {
          payload: { operation: 'list_roster', organization_id: target.organization_id }
        }),
      ])
      if (!mounted) return
      setLoading(false)
      setCyclesLoading(false)

      const activeCycles = !cycleRes.problem ? cycleRes.cycles.filter(c => c.status === 'active') : []
      if (!cycleRes.problem) {
        setOrgCycles(activeCycles)
        if (initialCycleId && activeCycles.some(c => c.cycle_id === initialCycleId)) {
          setSelectedCycleId(initialCycleId)
        }
      }

      if (evRes.error) {
        setLoadError(humanizeError(evRes.error, am, t('Could not load assessment events. Check permissions and retry.', 'የምዘና ክስተቶችን መጫን አልተቻለም። ፈቃዶችን አረጋግጠው እንደገና ይሞክሩ።')))
      } else if (evRes.data && typeof evRes.data === 'object') {
        const rawEvents = (evRes.data as { events?: unknown[] }).events ?? []
        const parsed = Array.isArray(rawEvents)
          ? rawEvents
              .map(row => parseServerEvent(row, scopeLabel(target)))
              .filter((x): x is AssessmentEvent => Boolean(x))
              .map(ev => enrichWithCycle(ev, activeCycles, am))
          : []
        setEvents(parsed)
      }

      if (!catRes.error && catRes.data && typeof catRes.data === 'object' && Array.isArray((catRes.data as { versions?: unknown[] }).versions)) {
        const versions = (catRes.data as { versions: CatalogueProtocolItem[] }).versions
        setLocalProtocols(versions.filter(v => v.scope === 'local'))
        setPublishedProtocols(versions.filter(v => v.status === 'published'))
      }

      if (!rosterRes.error && rosterRes.data && typeof rosterRes.data === 'object') {
        const rawRoster = (rosterRes.data as { athletes?: unknown[] }).athletes ?? []
        if (Array.isArray(rawRoster)) {
          setOrgRoster(rawRoster
            .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object'))
            .map(a => ({
              id: String(a.athlete_id ?? a.id ?? crypto.randomUUID()),
              enrolmentId: typeof a.enrolment_id === 'string' ? a.enrolment_id : undefined,
              name: [a.given_name, a.father_name, a.grandfather_name].filter(Boolean).join(' ') || 'Athlete',
              ageGroup: typeof a.age_group === 'string' ? a.age_group : 'U17',
              consentActive: a.assessment_consent_active !== false,
              restrictionStatus: (a.restriction_status === 'restricted' || a.restriction_status === 'conditional'
                ? a.restriction_status
                : 'clear') as RestrictionLevel,
              attendance: 'present' as AttendanceState,
            })))
        }
      }
    }
    void loadAll()
    return () => { mounted = false }
  }, [api, target.organization_id, initialCycleId, reloadTick])

  // Fetch full event details (roster & stations) when drilling into an event
  useEffect(() => {
    if (!api || !activeEventId) return
    let mounted = true
    void api.rpc('assessment_event_command', {
      payload: { operation: 'get_event', organization_id: target.organization_id, event_id: activeEventId }
    }).then(res => {
      if (!mounted || res.error || !res.data || typeof res.data !== 'object') return
      const detail = parseServerEvent(res.data, scopeLabel(target))
      if (!detail) return
      setEvents(prev => prev.map(ev => {
        if (ev.id !== detail.id) return ev
        const mergedRoster = detail.roster.length ? detail.roster : ev.roster
        const mergedStations = detail.stations.length ? detail.stations : ev.stations
        const present = mergedRoster.filter(a => a.attendance === 'present' || a.attendance === 'present_deferred').length
        return {
          ...ev,
          status: ev.status === 'finalized' ? 'finalized' : detail.status,
          finalizedAt: ev.finalizedAt ?? detail.finalizedAt,
          roster: mergedRoster,
          stations: mergedStations,
          rosterCount: mergedRoster.length || ev.rosterCount,
          presentCount: mergedRoster.length ? present : ev.presentCount,
          stationsCount: mergedStations.length || ev.stationsCount,
          lateReviews: detail.lateReviews ?? ev.lateReviews,
          finalizedResults: detail.finalizedResults ?? ev.finalizedResults,
        }
      }))
    })
    return () => { mounted = false }
  }, [api, target.organization_id, activeEventId])

  const filteredEvents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return events.filter(ev => {
      if (statusFilter !== 'all' && ev.status !== statusFilter) return false
      if (q) {
        const hay = `${ev.title} ${ev.cycleTitle ?? ''} ${ev.venue} ${ev.lead} ${ev.eventDate}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [events, searchQuery, statusFilter])

  function openNewEventModal() {
    setModalError('')
    setTitle('')
    setMode('solo')
    setEventDate(selectedCycle
      ? (selectedWindow === 'baseline' ? selectedCycle.baseline_window.starts_on : selectedCycle.retest_window.starts_on)
      : todayIsoDate())
    setSelectedStandaloneProtocols([])
    setCreateModalOpen(true)
  }

  function openEvent(id: string) {
    setAlertMessage('')
    setStatus('')
    setPinAttemptId('')
    setOfflinePendingCount(0)
    setWorkspaceStep(1)
    setActiveEventId(id)
  }

  function toggleStandaloneProtocol(versionId: string) {
    setSelectedStandaloneProtocols(prev =>
      prev.includes(versionId) ? prev.filter(id => id !== versionId) : [...prev, versionId]
    )
  }

  async function createEvent() {
    setModalError('')
    setAlertMessage('')
    setStatus('')
    if (!title.trim()) {
      setModalError(t('Enter an event title.', 'የክስተት ርዕስ ያስገቡ።'))
      return
    }

    const pinnedProtocols: PinnedProtocolInfo[] = selectedCycle
      ? selectedCycle.requirements.map(req => ({
          protocol_version_id: req.protocol_version_id,
          name: am && req.name_am ? req.name_am : req.name_en,
          version_number: req.version_number,
          is_required: req.is_required,
          scope: 'shared',
          approval_reference: req.approval_reference ?? null,
        }))
      : publishedProtocols
          .filter(p => selectedStandaloneProtocols.includes(p.version_id))
          .map(p => ({
            protocol_version_id: p.version_id,
            name: am && p.name_am ? p.name_am : p.name_en,
            version_number: p.version_number,
            is_required: false,
            scope: p.scope,
          }))

    const windowObj = selectedCycle
      ? (selectedWindow === 'baseline' ? selectedCycle.baseline_window : selectedCycle.retest_window)
      : null
    const windowLabel = selectedCycle && windowObj
      ? `${selectedWindow === 'baseline' ? t('Baseline', 'መጀመሪያ') : t('Retest', 'ድጋሚ ምዘና')} (${windowObj.starts_on} → ${windowObj.ends_on})`
      : undefined
    const effectiveDate = windowObj
      ? (eventDate >= windowObj.starts_on && eventDate <= windowObj.ends_on ? eventDate : windowObj.starts_on)
      : (eventDate || todayIsoDate())

    let eventId: string = crypto.randomUUID()
    const pinnedStationIds = new Map<string, string>()
    if (api) {
      setBusy(true)
      try {
        const res = await api.rpc('assessment_event_command', {
          payload: {
            operation: 'create_event',
            organization_id: target.organization_id,
            ...(target.branch_id ? { branch_id: target.branch_id } : {}),
            ...(target.site_id ? { site_id: target.site_id } : {}),
            ...(target.team_id ? { team_id: target.team_id } : {}),
            title: title.trim(),
            mode,
            lead: mode === 'solo' ? t('Solo coach (direct entry)', 'ብቸኛ አሰልጣኝ (ቀጥታ ምዝገባ)') : lead.trim() || 'Event lead',
            cycle_id: selectedCycle?.cycle_id ?? null,
            cycle_window_id: windowObj?.window_id ?? null,
            event_date: effectiveDate,
            request_id: crypto.randomUUID()
          }
        })
        if (res.error) {
          setModalError(humanizeError(res.error, am, t('Could not create assessment event. Check permissions and cycle authorization.', 'የምዘና ክስተቱን መፍጠር አልተቻለም። ፈቃዶችን እና የዙር ፈቃድን ያረጋግጡ።')))
          return
        }
        if (res.data && typeof res.data === 'object' && typeof (res.data as { event_id?: unknown }).event_id === 'string') {
          eventId = (res.data as { event_id: string }).event_id
        }
        for (const p of pinnedProtocols) {
          if (!selectedCycle && !isId(p.protocol_version_id)) continue
          const pinRes = await api.rpc('assessment_event_command', {
            payload: {
              operation: 'pin_protocol',
              organization_id: target.organization_id,
              event_id: eventId,
              protocol_version_id: p.protocol_version_id,
              is_required: p.is_required,
              request_id: crypto.randomUUID()
            }
          })
          if (pinRes.error) {
            setModalError(humanizeError(pinRes.error, am, t('Could not pin approved shared protocol version to this event.', 'የጸደቀውን የጋራ ፕሮቶኮል ስሪት በዚህ ክስተት ላይ መሰካት አልተቻለም።')))
            return
          }
          if (pinRes.data && typeof pinRes.data === 'object' && typeof (pinRes.data as { event_protocol_id?: unknown }).event_protocol_id === 'string') {
            pinnedStationIds.set(p.protocol_version_id, (pinRes.data as { event_protocol_id: string }).event_protocol_id)
          }
        }
      } finally {
        setBusy(false)
      }
    }

    const rosterForEvent = orgRoster.map(r => ({ ...r }))
    const stations: StationPlan[] = pinnedProtocols.length > 0
      ? pinnedProtocols.map((p, idx) => ({
          id: pinnedStationIds.get(p.protocol_version_id) ?? crypto.randomUUID(),
          name: `${p.name} (v${p.version_number})`,
          coach: mode === 'solo' ? t('Solo coach', 'ብቸኛ አሰልጣኝ') : (idx === 0 ? 'Coach Dawit' : 'Coach Sara'),
          completed: 0,
          total: rosterForEvent.length,
          protocolVersionId: p.protocol_version_id,
          versionNumber: p.version_number,
          isRequired: p.is_required,
        }))
      : mode === 'solo'
        ? [{ id: crypto.randomUUID(), name: '20m Linear Sprint', coach: t('Solo coach', 'ብቸኛ አሰልጣኝ'), completed: 0, total: rosterForEvent.length }]
        : [
            { id: crypto.randomUUID(), name: '20m Linear Sprint', coach: 'Coach Dawit', completed: 0, total: rosterForEvent.length },
            { id: crypto.randomUUID(), name: 'Standing Broad Jump', coach: 'Coach Sara', completed: 0, total: rosterForEvent.length },
          ]

    const createdStatus = deriveEventStatus({
      rawStatus: 'open',
      eventDate: effectiveDate,
      completedEntries: 0,
      stationsConfirmed: false,
    })

    const created: AssessmentEvent = {
      id: eventId,
      title: title.trim(),
      eventDate: effectiveDate,
      mode,
      status: createdStatus,
      lead: mode === 'solo' ? t('Solo coach (direct entry)', 'ብቸኛ አሰልጣኝ (ቀጥታ ምዝገባ)') : lead.trim() || 'Event lead',
      venue: scopeLabel(target),
      cycleId: selectedCycle?.cycle_id,
      cycleTitle: selectedCycle?.title,
      windowId: windowObj?.window_id ?? null,
      windowLabel,
      eligibleCohorts: selectedCycle?.age_groups,
      pinnedProtocols: pinnedProtocols.length ? pinnedProtocols : undefined,
      rosterCount: rosterForEvent.length,
      presentCount: rosterForEvent.filter(a => a.attendance !== 'absent').length,
      completedEntries: 0,
      stationsCount: stations.length,
      roster: rosterForEvent,
      stations,
    }
    setEvents(prev => [created, ...prev.filter(e => e.id !== created.id)])
    setCreateModalOpen(false)
    setTitle('')
    setSelectedStandaloneProtocols([])
    setActiveEventId(created.id)
    setWorkspaceStep(1)
    setStatus(selectedCycle
      ? t('Cycle-linked event created with pinned approved shared protocol versions.', 'ከዙር ጋር የተገናኘ ክስተት ከተሰኩ የጸደቁ የጋራ ፕሮቶኮል ስሪቶች ጋር ተፈጥሯል።')
      : mode === 'solo'
        ? t('Solo event created — ready for direct station entry.', 'የብቸኛ አሰልጣኝ ክስተት ተፈጥሯል — ለቀጥታ ምዝገባ ዝግጁ ነው።')
        : t('Multi-station event created with assigned stations.', 'ባለብዙ ጣቢያ ክስተት ከተመደቡ ጣቢያዎች ጋር ተፈጥሯል።'))
  }

  async function tryPinAdditionalProtocol() {
    if (!activeEvent || !pinAttemptId) return
    setAlertMessage('')
    const localMatch = localProtocols.find(p => p.version_id === pinAttemptId)
    if (localMatch && activeEvent.cycleId) {
      setAlertMessage(t(
        'Local protocol copies cannot satisfy required programme cycle tests. Use the pinned approved shared version instead.',
        'አካባቢያዊ የፕሮቶኮል ቅጂዎች አስገዳጅ የፕሮግራም ዙር ፈተናዎችን አያሟሉም። በምትኩ የተሰካውን የጸደቀ የጋራ ስሪት ይጠቀሙ።'
      ))
      return
    }
    if (api) {
      const res = await api.rpc('assessment_event_command', {
        payload: {
          operation: 'pin_protocol',
          organization_id: target.organization_id,
          event_id: activeEvent.id,
          protocol_version_id: pinAttemptId,
          request_id: crypto.randomUUID()
        }
      })
      if (res.error) {
        setAlertMessage(humanizeError(res.error, am, t(
          'Local or unapproved protocol versions cannot be pinned to satisfy required cycle tests.',
          'አካባቢያዊ ወይም ያልጸደቁ የፕሮቶኮል ስሪቶች አስገዳጅ የዙር ፈተናዎችን ለማሟላት ሊሰኩ አይችሉም።'
        )))
        return
      }
    }
    setStatus(t('Protocol version pinned to event.', 'የፕሮቶኮል ስሪቱ በክስተቱ ላይ ተሰክቷል።'))
    setPinAttemptId('')
  }

  async function setAttendance(athleteId: string, nextState: AttendanceState) {
    if (!activeEvent || activeEvent.status === 'finalized') return
    setAlertMessage('')
    const targetAthlete = activeEvent.roster.find(r => r.id === athleteId)
    if (api) {
      const res = await api.rpc('assessment_event_command', {
        payload: {
          operation: 'set_attendance',
          organization_id: target.organization_id,
          event_id: activeEvent.id,
          athlete_id: athleteId,
          ...(targetAthlete?.enrolmentId ? { enrolment_id: targetAthlete.enrolmentId } : {}),
          attendance: nextState === 'absent' ? 'absent' : 'present',
          attendance_state: nextState,
          request_id: crypto.randomUUID()
        }
      })
      if (res.error) {
        setAlertMessage(humanizeError(res.error, am, t('Could not update attendance on server.', 'መገኘትን በአገልጋዩ ላይ ማዘመን አልተቻለም።')))
        return
      }
    }
    setEvents(prev => prev.map(e => {
      if (e.id !== activeEvent.id) return e
      const nextRoster = e.roster.map(r => r.id === athleteId ? { ...r, attendance: nextState } : r)
      const present = nextRoster.filter(r => r.attendance === 'present' || r.attendance === 'present_deferred').length
      return {
        ...e,
        status: e.status === 'scheduled' ? 'in_progress' : e.status,
        roster: nextRoster,
        rosterCount: nextRoster.length,
        presentCount: present,
      }
    }))
    setStatus(t('Shared attendance updated for all stations.', 'የጋራ መገኘት ለሁሉም ጣቢያዎች ተዘምኗል።'))
  }

  async function assignStationCoach(stationId: string, coach: string) {
    if (!activeEvent || activeEvent.status === 'finalized') return
    setEvents(prev => prev.map(e => e.id !== activeEvent.id ? e : {
      ...e,
      stations: e.stations.map(s => s.id === stationId ? { ...s, coach } : s)
    }))
    if (api) {
      const res = await api.rpc('assessment_event_command', {
        payload: {
          operation: 'save_station_entry',
          organization_id: target.organization_id,
          event_id: activeEvent.id,
          station_id: stationId,
          coach,
          request_id: crypto.randomUUID()
        }
      })
      if (res.error) {
        setAlertMessage(humanizeError(res.error, am, t('Could not save station assignment on server.', 'የጣቢያ ምደባውን በአገልጋዩ ላይ ማስቀመጥ አልተቻለም።')))
        return
      }
    }
    setStatus(t('Station coach assignment updated.', 'የጣቢያ አሰልጣኝ ምደባ ተዘምኗል።'))
  }

  function handleAttemptSaved() {
    if (!activeEventId) return
    setEvents(prev => prev.map(e => {
      if (e.id !== activeEventId) return e
      const nextCompleted = e.completedEntries + 1
      const nextStations = e.stations.map((s, idx) => idx === 0 ? { ...s, completed: s.completed + 1 } : s)
      return {
        ...e,
        status: e.status === 'finalized' ? 'finalized' : 'in_progress',
        completedEntries: nextCompleted,
        stations: nextStations,
      }
    }))
  }

  function handleEventFinalized(receipt: { finalizedAt: string }) {
    if (!activeEventId) return
    setEvents(prev => prev.map(e => e.id !== activeEventId ? e : {
      ...e,
      status: 'finalized',
      finalizedAt: receipt.finalizedAt,
    }))
  }

  const presentCount = activeEvent ? activeEvent.roster.filter(r => r.attendance === 'present').length : 0
  const deferredCount = activeEvent ? activeEvent.roster.filter(r => r.attendance === 'present_deferred').length : 0
  const absentCount = activeEvent ? activeEvent.roster.filter(r => r.attendance === 'absent').length : 0
  const primaryPinned = activeEvent?.pinnedProtocols?.[0] ?? null

  const workflowSteps: Array<{ num: 1 | 2 | 3; label: string }> = [
    { num: 1, label: t('Attendance & Offline Prep', 'መገኘት እና ከመስመር ውጭ ዝግጅት') },
    { num: 2, label: t('Record Attempts', 'ሙከራዎችን መዝግብ') },
    ...(showFinalizationStep ? [{ num: 3 as const, label: t('Review & Finalize', 'ገምግም እና አጠናቅቅ') }] : []),
  ]

  const statusFilters: Array<['all' | EventLifecycleStatus, string]> = [
    ['all', t('All', 'ሁሉም')],
    ['scheduled', eventStatusLabel('scheduled', am)],
    ['in_progress', eventStatusLabel('in_progress', am)],
    ['finalized', eventStatusLabel('finalized', am)],
  ]

  return (
    <div className="stack-col">
      {!activeEvent ? (
        /* ==================== DEFAULT LANDING: CLEAN EVENTS DIRECTORY ==================== */
        <section className="panel">
          <div className="row-card-head" style={{ gap: '0.75rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.625rem', flexWrap: 'wrap', minWidth: 0 }}>
              <h2>
                <CalendarClock aria-hidden="true" />
                {t('Events & Capture', 'ክስተቶች እና ምዝገባ')}
              </h2>
              <span className="pill pill-accent">
                {events.length} {t(events.length === 1 ? 'event' : 'events', 'ክስተቶች')}
              </span>
            </div>
            <div className="actions" style={{ marginTop: 0 }}>
              {api && (
                <button type="button" className="secondary" style={{ minHeight: 44 }} onClick={() => setReloadTick(n => n + 1)}>
                  <RefreshCw aria-hidden="true" />{t('Refresh', 'አድስ')}
                </button>
              )}
              {canImportHistorical && (
                <button type="button" className="secondary" style={{ minHeight: 44 }} onClick={() => setHistoryModalOpen(true)}>
                  <FileClock aria-hidden="true" />{t('Import past results', 'ያለፉ ውጤቶችን አስገባ')}
                </button>
              )}
              {canCreateEvent && (
                <button type="button" className="primary" style={{ minHeight: 44 }} onClick={openNewEventModal}>
                  <Plus aria-hidden="true" />{t('New event', 'አዲስ ክስተት')}
                </button>
              )}
            </div>
          </div>
          <p>{target.organization_name} · {scopeLabel(target)}</p>

          {/* Search & Status Filter */}
          <div className="responsive-stack" style={{ marginTop: '0.875rem', alignItems: 'flex-end', gap: '0.75rem' }}>
            <label style={{ marginTop: 0, flex: '1 1 220px', maxWidth: '100%' }}>
              {t('Search events', 'ክስተቶችን ፈልግ')}
              <input
                type="search"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder={t('Title, cycle, venue, or lead', 'ርዕስ፣ ዙር፣ ቦታ ወይም መሪ')}
              />
            </label>
            <div
              className="segmented"
              role="group"
              aria-label={t('Filter events by status', 'ክስተቶችን በሁኔታ አጣራ')}
              style={{ maxWidth: '100%' }}
            >
              {statusFilters.map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={statusFilter === key}
                  style={{ minHeight: 44 }}
                  onClick={() => setStatusFilter(key)}
                >
                  {statusFilter === key && (
                    <motion.span
                      layoutId="events-status-filter-thumb"
                      transition={{ type: 'spring', bounce: 0, duration: 0.28 }}
                      className="segmented-thumb"
                      aria-hidden="true"
                    />
                  )}
                  {label}
                </button>
              ))}
            </div>
          </div>

          {loading && <p role="status" style={{ marginTop: '0.875rem' }}>{t('Loading assessment events…', 'የምዘና ክስተቶች በመጫን ላይ…')}</p>}
          {loadError && (
            <div className="callout" role="alert">
              {loadError}
              <div className="actions" style={{ marginTop: '0.5rem' }}>
                <button type="button" className="secondary" style={{ minHeight: 44 }} onClick={() => setReloadTick(n => n + 1)}>
                  {t('Try again', 'እንደገና ሞክር')}
                </button>
              </div>
            </div>
          )}
          {status && <p role="status">{status}</p>}

          {!loading && !loadError && events.length === 0 ? (
            <div className="empty" style={{ paddingBlock: '2.5rem' }}>
              <span className="icon-tile" style={{ width: 44, height: 44, marginBottom: '0.75rem' }}>
                <CalendarClock aria-hidden="true" />
              </span>
              <h3>{t('No assessment events yet', 'ገና የምዘና ክስተቶች የሉም')}</h3>
              <p>
                {t(
                  'Create a solo or multi-station testing event linked to an active programme cycle to take attendance, prep offline, record attempts, and finalize results.',
                  'መገኘት ለመመዝገብ፣ ከመስመር ውጭ ለማዘጋጀት፣ ሙከራዎችን ለመመዝገብ እና ውጤቶችን ለማጠናቀቅ የብቸኛ ወይም ባለብዙ ጣቢያ የምዘና ክስተት ይፍጠሩ።'
                )}
              </p>
              <div className="actions" style={{ justifyContent: 'center' }}>
                {canCreateEvent && (
                  <button type="button" className="primary" style={{ minHeight: 44 }} onClick={openNewEventModal}>
                    <Plus aria-hidden="true" />{t('New event', 'አዲስ ክስተት')}
                  </button>
                )}
                {canImportHistorical && (
                  <button type="button" className="secondary" style={{ minHeight: 44 }} onClick={() => setHistoryModalOpen(true)}>
                    <FileClock aria-hidden="true" />{t('Import past results', 'ያለፉ ውጤቶችን አስገባ')}
                  </button>
                )}
              </div>
            </div>
          ) : !loading && !loadError && filteredEvents.length === 0 ? (
            <div className="callout" style={{ marginTop: '1rem' }}>
              <p>{t('No events match your current search or status filter.', 'ከአሁኑ ፍለጋዎ ወይም የሁኔታ ማጣሪያዎ ጋር የሚዛመዱ ክስተቶች የሉም።')}</p>
              <div className="actions" style={{ marginTop: '0.5rem' }}>
                <button
                  type="button"
                  className="secondary"
                  style={{ minHeight: 44 }}
                  onClick={() => { setSearchQuery(''); setStatusFilter('all') }}
                >
                  {t('Clear filters', 'ማጣሪያዎችን አጽዳ')}
                </button>
              </div>
            </div>
          ) : (
            <div className="chart-list" style={{ marginTop: '1rem' }}>
              {filteredEvents.map(ev => {
                const totalRoster = ev.roster.length || ev.rosterCount
                const presentTotal = ev.roster.length
                  ? ev.roster.filter(r => r.attendance === 'present' || r.attendance === 'present_deferred').length
                  : ev.presentCount
                const stationTotal = ev.stations.length || ev.stationsCount
                const completedTotal = ev.completedEntries || ev.stations.reduce((sum, s) => sum + s.completed, 0)

                return (
                  <article className="row-card" key={ev.id} style={{ marginTop: 0 }}>
                    <div className="row-card-head" style={{ gap: '0.625rem' }}>
                      <div style={{ minWidth: 0, flex: '1 1 200px' }}>
                        <strong style={{ fontSize: '0.96rem', color: 'var(--ink)', display: 'block', overflowWrap: 'anywhere' }}>
                          {ev.title}
                        </strong>
                        <p style={{ margin: '0.2rem 0 0', fontSize: '0.82rem' }}>
                          {ev.eventDate} · {ev.venue} · {t('Lead', 'መሪ')}: {ev.lead}
                        </p>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.375rem', flexWrap: 'wrap' }}>
                        <span className="pill">
                          {ev.mode === 'solo' ? t('Solo', 'ብቸኛ') : t('Multi-station', 'ባለብዙ ጣቢያ')}
                        </span>
                        {ev.cycleId && (
                          <span className="pill pill-accent">
                            <ShieldCheck aria-hidden="true" />
                            {ev.cycleTitle ?? t('Programme cycle', 'የፕሮግራም ዙር')}
                          </span>
                        )}
                        <span className={ev.status === 'finalized' || ev.status === 'in_progress' ? 'pill pill-accent' : 'pill'}>
                          {ev.status === 'finalized' && <Lock aria-hidden="true" />}
                          {eventStatusLabel(ev.status, am)}
                        </span>
                      </div>
                    </div>

                    <div className="responsive-stack" style={{ marginTop: '0.375rem', gap: '0.5rem' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', fontSize: '0.82rem', color: 'var(--ink-muted)' }}>
                        <span>
                          <Users aria-hidden="true" style={{ width: 14, height: 14, display: 'inline-block', verticalAlign: '-0.15em', marginRight: 4 }} />
                          {totalRoster > 0
                            ? `${presentTotal}/${totalRoster} ${t('present', 'ተገኝተዋል')}`
                            : t('Roster ready on open', 'ሲከፈት ዝርዝር ይጫናል')}
                        </span>
                        <span>·</span>
                        <span>
                          {stationTotal} {t(stationTotal === 1 ? 'station' : 'stations', 'ጣቢያዎች')}
                        </span>
                        {completedTotal > 0 && (
                          <>
                            <span>·</span>
                            <span>{completedTotal} {t(completedTotal === 1 ? 'attempt recorded' : 'attempts recorded', 'ሙከራዎች ተመዝግበዋል')}</span>
                          </>
                        )}
                      </div>
                      <button
                        type="button"
                        className="secondary"
                        style={{ minHeight: 44 }}
                        onClick={() => openEvent(ev.id)}
                      >
                        {t('Open event', 'ክስተት ክፈት')}
                        <ArrowRight aria-hidden="true" />
                      </button>
                    </div>
                  </article>
                )
              })}
            </div>
          )}
        </section>
      ) : (
        /* ==================== SELECTED EVENT WORKSPACE (3-STEP STEPPER) ==================== */
        <>
          <section className="panel">
            <div className="row-card-head" style={{ gap: '0.625rem' }}>
              <button
                type="button"
                className="secondary"
                style={{ minHeight: 44 }}
                onClick={() => { setActiveEventId(null); setWorkspaceStep(1); setAlertMessage(''); setStatus('') }}
              >
                <ArrowLeft aria-hidden="true" />
                {t('Back to events', 'ወደ ክስተቶች ተመለስ')}
              </button>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.375rem', flexWrap: 'wrap' }}>
                <span className="pill">
                  {activeEvent.mode === 'solo' ? t('Solo', 'ብቸኛ') : t('Multi-station', 'ባለብዙ ጣቢያ')}
                </span>
                {activeEvent.cycleId && (
                  <span className="pill pill-accent">
                    <ShieldCheck aria-hidden="true" />
                    {activeEvent.cycleTitle ?? t('Programme cycle', 'የፕሮግራም ዙር')}
                  </span>
                )}
                <span className={activeEvent.status === 'finalized' || activeEvent.status === 'in_progress' ? 'pill pill-accent' : 'pill'}>
                  {activeEvent.status === 'finalized' && <Lock aria-hidden="true" />}
                  {eventStatusLabel(activeEvent.status, am)}
                </span>
              </div>
            </div>

            <div style={{ marginTop: '0.875rem' }}>
              <h2 style={{ overflowWrap: 'anywhere' }}>{activeEvent.title}</h2>
              <p style={{ margin: '0.25rem 0 0' }}>
                {activeEvent.eventDate} · {activeEvent.venue} · {t('Lead', 'መሪ')}: <strong>{activeEvent.lead}</strong>
                {activeEvent.windowLabel ? ` · ${activeEvent.windowLabel}` : ''}
              </p>
            </div>

            {/* Clean 3-Step Workflow Stepper */}
            <div
              role="group"
              aria-label={t('Event workflow steps', 'የክስተት የሥራ ሂደት ደረጃዎች')}
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))',
                gap: '0.5rem',
                marginTop: '1rem',
              }}
            >
              {workflowSteps.map(step => {
                const isCurrent = workspaceStep === step.num
                return (
                  <button
                    key={step.num}
                    type="button"
                    aria-pressed={isCurrent}
                    aria-current={isCurrent ? 'step' : undefined}
                    onClick={() => setWorkspaceStep(step.num)}
                    style={{
                      minHeight: 44,
                      width: '100%',
                      justifyContent: 'flex-start',
                      padding: '0.625rem 0.875rem',
                      borderRadius: 12,
                      border: isCurrent ? '1px solid transparent' : '1px solid var(--line-strong)',
                      background: isCurrent ? 'var(--active-pill)' : 'var(--surface-elevated)',
                      color: isCurrent ? 'var(--active-pill-ink)' : 'var(--ink)',
                      boxShadow: isCurrent ? 'var(--active-pill-shadow)' : 'none',
                      fontWeight: isCurrent ? 600 : 500,
                      textAlign: 'left',
                    }}
                  >
                    <span
                      aria-hidden="true"
                      style={{
                        width: 24,
                        height: 24,
                        borderRadius: '999px',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: '0.75rem',
                        fontWeight: 650,
                        flexShrink: 0,
                        background: isCurrent ? 'rgba(255,255,255,0.2)' : 'var(--surface-muted)',
                        color: isCurrent ? 'var(--active-pill-ink)' : 'var(--ink-muted)',
                      }}
                    >
                      {step.num}
                    </span>
                    <span style={{ overflowWrap: 'anywhere' }}>{step.label}</span>
                  </button>
                )
              })}
            </div>

            {alertMessage && <p role="alert" style={{ marginTop: '0.75rem', marginBottom: 0 }}>{alertMessage}</p>}
            {status && <p role="status" style={{ marginTop: '0.5rem', marginBottom: 0 }}>{status}</p>}
          </section>

          {/* STEP 1: ATTENDANCE & OFFLINE PREP */}
          {workspaceStep === 1 && (
            <div className="stack-col">
              <section className="panel">
                <div className="row-card-head">
                  <h2><Users aria-hidden="true" /> {t('Event roster & attendance', 'የክስተት ዝርዝር እና መገኘት')}</h2>
                  <span className="pill">{activeEvent.roster.length} {t('athletes', 'አትሌቶች')}</span>
                </div>
                <p>{t('Confirm attendance once per event. Updates share across all stations.', 'ለእያንዳንዱ ክስተት መገኘትን አንድ ጊዜ ያረጋግጡ። ለውጦች በሁሉም ጣቢያዎች ይጋራሉ።')}</p>

                <div className="kpi-strip" style={{ marginTop: '0.75rem' }}>
                  <div className="kpi-tile"><span>{t('Present', 'ተገኝቷል')}</span><strong>{presentCount}</strong></div>
                  <div className="kpi-tile"><span>{t('Present · Deferred', 'ተገኝቶ · ተላልፏል')}</span><strong>{deferredCount}</strong></div>
                  <div className="kpi-tile"><span>{t('Absent', 'ቀርቷል')}</span><strong>{absentCount}</strong></div>
                  <div className="kpi-tile"><span>{t('Stations', 'ጣቢያዎች')}</span><strong>{activeEvent.stations.length}</strong></div>
                </div>

                {!activeEvent.roster.length ? (
                  <p role="status">{t('No athletes assigned to this event roster yet.', 'በዚህ ክስተት ዝርዝር ውስጥ ገና የተመደቡ አትሌቶች የሉም።')}</p>
                ) : (
                  activeEvent.roster.map(r => (
                    <article className="row-card" key={r.id}>
                      <div className="row-card-head">
                        <strong>{r.name}{r.ageGroup ? ` · ${r.ageGroup}` : ''}</strong>
                        <span className={r.attendance === 'present' ? 'pill pill-accent' : 'pill'}>
                          {r.attendance === 'present'
                            ? t('Present', 'ተገኝቷል')
                            : r.attendance === 'present_deferred'
                              ? t('Present · Deferred', 'ተገኝቶ · ተላልፏል')
                              : t('Absent', 'ቀርቷል')}
                        </span>
                      </div>
                      {r.restriction && <p>{r.restriction}</p>}
                      {activeEvent.status !== 'finalized' && (
                        <div className="actions">
                          {(
                            [
                              ['present', t('Mark present', 'ተገኝቷል በል')],
                              ['present_deferred', t('Mark present (deferred)', 'ተገኝቶ ተላልፏል በል')],
                              ['absent', t('Mark absent', 'ቀርቷል በል')],
                            ] as const
                          ).map(([attState, attLabel]) => {
                            const selected = r.attendance === attState
                            return (
                              <button
                                key={attState}
                                type="button"
                                className="secondary"
                                aria-pressed={selected}
                                style={{
                                  minHeight: 44,
                                  borderColor: selected ? 'var(--tint)' : undefined,
                                  background: selected ? 'var(--tint-soft)' : undefined,
                                  color: selected ? 'var(--tint)' : undefined,
                                  fontWeight: selected ? 600 : undefined,
                                }}
                                onClick={() => { void setAttendance(r.id, attState) }}
                              >
                                {attLabel}
                              </button>
                            )
                          })}
                        </div>
                      )}
                    </article>
                  ))
                )}
              </section>

              {/* Stations & Pinned Protocols */}
              <section className="panel">
                <div className="row-card-head">
                  <h2>{t('Stations & pinned protocols', 'ጣቢያዎች እና የተሰኩ ፕሮቶኮሎች')}</h2>
                  <span className="pill">{activeEvent.stations.length} {t(activeEvent.stations.length === 1 ? 'station' : 'stations', 'ጣቢያዎች')}</span>
                </div>

                {activeEvent.cycleId && (
                  <div className="callout" style={{ marginBottom: '0.875rem' }}>
                    <ShieldCheck aria-hidden="true" />{' '}
                    <div>
                      <strong>{activeEvent.cycleTitle}</strong>
                      {activeEvent.windowLabel && <span> · {activeEvent.windowLabel}</span>}
                      {activeEvent.eligibleCohorts && activeEvent.eligibleCohorts.length > 0 && (
                        <div>{t('Eligible cohorts', 'ብቁ የዕድሜ ቡድኖች')}: <strong>{activeEvent.eligibleCohorts.join(', ')}</strong></div>
                      )}
                      {activeEvent.pinnedProtocols && activeEvent.pinnedProtocols.length > 0 && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.375rem', marginTop: '0.375rem' }}>
                          {activeEvent.pinnedProtocols.map(p => (
                            <span key={p.protocol_version_id} className={p.is_required ? 'pill pill-accent' : 'pill'}>
                              {p.name} · v{p.version_number} · {p.is_required ? t('Required', 'አስገዳጅ') : t('Optional', 'አማራጭ')}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {activeEvent.cycleId && localProtocols.length > 0 && activeEvent.status !== 'finalized' && (
                  <div className="setup-step" style={{ marginBottom: '0.875rem' }}>
                    <label>
                      {t('Pin protocol to event', 'ፕሮቶኮል በክስተቱ ላይ ስካ')}
                      <select
                        aria-label={t('Pin protocol to event', 'ፕሮቶኮል በክስተቱ ላይ ስካ')}
                        value={pinAttemptId}
                        onChange={e => setPinAttemptId(e.target.value)}
                      >
                        <option value="">{t('Choose a protocol version', 'የፕሮቶኮል ስሪት ይምረጡ')}</option>
                        {localProtocols.map(lp => (
                          <option key={lp.version_id} value={lp.version_id}>
                            {am && lp.name_am ? lp.name_am : lp.name_en} (v{lp.version_number} · {t('Local copy', 'አካባቢያዊ ቅጂ')})
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="actions">
                      <button
                        type="button"
                        className="secondary"
                        style={{ minHeight: 44 }}
                        disabled={!pinAttemptId}
                        onClick={() => { void tryPinAdditionalProtocol() }}
                      >
                        <ShieldAlert aria-hidden="true" />
                        {t('Pin protocol version', 'የፕሮቶኮል ስሪት ስካ')}
                      </button>
                    </div>
                  </div>
                )}

                {activeEvent.stations.map(st => (
                  <div className="row-card" key={st.id}>
                    <div className="row-card-head">
                      <strong><CheckCircle2 aria-hidden="true" /> {st.name}</strong>
                      <span className="pill">
                        {st.isRequired !== undefined && (st.isRequired ? `${t('Required', 'አስገዳጅ')} · ` : `${t('Optional', 'አማራጭ')} · `)}
                        {st.completed} / {st.total || activeEvent.roster.length} {t('done', 'ተጠናቋል')}
                      </span>
                    </div>
                    <label>
                      {t(`Assigned coach · ${st.name}`, `የተመደበ አሰልጣኝ · ${st.name}`)}
                      <input
                        value={st.coach}
                        disabled={activeEvent.status === 'finalized'}
                        onChange={e => { void assignStationCoach(st.id, e.target.value) }}
                      />
                    </label>
                  </div>
                ))}
              </section>

              {/* Inline Collapsible Offline Preparation & Sync Panel */}
              <section className="panel">
                <div className="row-card-head" style={{ gap: '0.625rem' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', minWidth: 0 }}>
                    <h2>{t('Offline Preparation & Sync', 'ከመስመር ውጭ ዝግጅት እና ማመሳሰል')}</h2>
                    <span className={isOnline ? 'pill pill-accent' : 'pill'}>
                      {isOnline
                        ? <><Wifi aria-hidden="true" /> {t('Online', 'መስመር ላይ')}</>
                        : <><WifiOff aria-hidden="true" /> {t('Offline', 'ከመስመር ውጭ')}</>}
                    </span>
                    {offlinePendingCount > 0 && (
                      <span className="pill">
                        {offlinePendingCount} {t('pending', 'በመጠባበቅ ላይ')}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    className="secondary"
                    aria-expanded={offlineExpanded}
                    style={{ minHeight: 44 }}
                    onClick={() => setOfflineExpanded(v => !v)}
                  >
                    {offlineExpanded ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
                    {offlineExpanded ? t('Hide offline prep', 'ዝግጅትን ደብቅ') : t('Show offline prep', 'ዝግጅትን አሳይ')}
                  </button>
                </div>

                {offlineExpanded && (
                  <div style={{ marginTop: '0.875rem' }}>
                    <Suspense fallback={<p role="status">{t('Loading offline capture…', 'ከመስመር ውጭ ምዝገባ በመጫን ላይ…')}</p>}>
                      <OfflineCapture
                        api={api}
                        orgId={target.organization_id}
                        eventId={activeEvent.id}
                        roster={activeEvent.roster}
                        stations={activeEvent.stations}
                        embedded
                        onPendingCountChange={setOfflinePendingCount}
                        am={am}
                      />
                    </Suspense>
                  </div>
                )}
              </section>

              <div className="actions" style={{ justifyContent: 'flex-end', marginTop: 0 }}>
                <button
                  type="button"
                  className="primary"
                  style={{ minHeight: 44 }}
                  onClick={() => setWorkspaceStep(2)}
                >
                  {t('Continue to Record Attempts', 'ወደ ሙከራዎች ምዝገባ ቀጥል')}
                  <ArrowRight aria-hidden="true" />
                </button>
              </div>
            </div>
          )}

          {/* STEP 2: RECORD ATTEMPTS */}
          {workspaceStep === 2 && (
            <div className="stack-col">
              <Suspense fallback={<p role="status">{t('Loading station entry…', 'የጣቢያ ምዝገባ በመጫን ላይ…')}</p>}>
                <PhysicalAttempts
                  api={api}
                  orgId={target.organization_id}
                  eventId={activeEvent.id}
                  roster={activeEvent.roster}
                  pinnedProtocol={primaryPinned}
                  eligibleCohorts={activeEvent.eligibleCohorts}
                  cycleTitle={activeEvent.cycleTitle}
                  isFinalized={activeEvent.status === 'finalized'}
                  onAttemptSaved={handleAttemptSaved}
                  am={am}
                />
              </Suspense>

              <div className="responsive-stack" style={{ gap: '0.625rem' }}>
                <button
                  type="button"
                  className="secondary"
                  style={{ minHeight: 44 }}
                  onClick={() => setWorkspaceStep(1)}
                >
                  <ArrowLeft aria-hidden="true" />
                  {t('Back to Attendance & Offline Prep', 'ወደ መገኘት እና ዝግጅት ተመለስ')}
                </button>
                {showFinalizationStep && (
                  <button
                    type="button"
                    className="primary"
                    style={{ minHeight: 44, marginTop: 0 }}
                    onClick={() => setWorkspaceStep(3)}
                  >
                    {t('Continue to Review & Finalize', 'ወደ ግምገማ እና ማጠናቀቂያ ቀጥል')}
                    <ArrowRight aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>
          )}

          {/* STEP 3: REVIEW & FINALIZE */}
          {workspaceStep === 3 && showFinalizationStep && (
            <div className="stack-col">
              <Suspense fallback={<p role="status">{t('Loading finalization…', 'ማጠናቀቂያ በመጫን ላይ…')}</p>}>
                <EventFinalization
                  api={api}
                  orgId={target.organization_id}
                  eventId={activeEvent.id}
                  eventTitle={activeEvent.title}
                  roster={activeEvent.roster}
                  serverStations={activeEvent.stations.filter(s => s.fromServer)}
                  serverLateReviews={activeEvent.lateReviews}
                  serverResults={activeEvent.finalizedResults}
                  canFinalize={canFinalize}
                  initialFinalizedAt={activeEvent.finalizedAt}
                  cycleTitle={activeEvent.cycleTitle}
                  pinnedProtocol={primaryPinned}
                  onFinalized={handleEventFinalized}
                  am={am}
                />
              </Suspense>

              <div className="actions" style={{ justifyContent: 'flex-start', marginTop: 0 }}>
                <button
                  type="button"
                  className="secondary"
                  style={{ minHeight: 44 }}
                  onClick={() => setWorkspaceStep(2)}
                >
                  <ArrowLeft aria-hidden="true" />
                  {t('Back to Record Attempts', 'ወደ ሙከራዎች ምዝገባ ተመለስ')}
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* ==================== MODAL: CREATE NEW EVENT ==================== */}
      <dialog
        ref={createDialogRef}
        className="modal-dialog"
        aria-labelledby="create-event-modal-title"
        onCancel={e => { e.preventDefault(); if (!busy) setCreateModalOpen(false) }}
        onClick={e => { if (e.target === createDialogRef.current && !busy) setCreateModalOpen(false) }}
        style={{ maxWidth: 680, width: 'calc(100% - 1.5rem)', maxHeight: '90dvh', overflowY: 'auto' }}
      >
        {createModalOpen && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ type: 'spring', bounce: 0, duration: 0.24 }}
          >
            <div className="admin-gate-head" style={{ marginBottom: '0.5rem' }}>
              <h2 id="create-event-modal-title">{t('New assessment event', 'አዲስ የምዘና ክስተት')}</h2>
              <button
                type="button"
                className="admin-gate-close"
                aria-label={t('Close', 'ዝጋ')}
                disabled={busy}
                onClick={() => setCreateModalOpen(false)}
              >
                <X aria-hidden="true" />
              </button>
            </div>
            <p>
              {t(
                'Schedule a solo or multi-station session linked to an active programme assessment cycle or standalone organization tests.',
                'ከንቁ የፕሮግራም ምዘና ዙር ወይም ከራሱን የቻለ የድርጅት ፈተናዎች ጋር የተገናኘ የብቸኛ ወይም ባለብዙ ጣቢያ ክስተት ያቅዱ።'
              )}
            </p>

            <form
              onSubmit={e => {
                e.preventDefault()
                void createEvent()
              }}
            >
              <div className="setup-step" style={{ marginTop: '0.875rem' }}>
                <div className="segmented" role="group" aria-label={t('Event mode', 'የክስተት ዓይነት')}>
                  <button
                    type="button"
                    aria-pressed={mode === 'solo'}
                    style={{ minHeight: 44 }}
                    onClick={() => setMode('solo')}
                  >
                    {t('Solo', 'ብቸኛ')}
                  </button>
                  <button
                    type="button"
                    aria-pressed={mode === 'group'}
                    style={{ minHeight: 44 }}
                    onClick={() => setMode('group')}
                  >
                    {t('Multi-station', 'ባለብዙ ጣቢያ')}
                  </button>
                </div>

                <div className="org-grid" style={{ marginTop: '0.875rem' }}>
                  <label>
                    {t('Event title', 'የክስተት ርዕስ')}
                    <input
                      required
                      value={title}
                      onChange={e => setTitle(e.target.value)}
                      placeholder="U17 Sprint Retest"
                    />
                  </label>
                  <label>
                    {t('Event date', 'የክስተት ቀን')}
                    <input
                      type="date"
                      value={eventDate}
                      onChange={e => setEventDate(e.target.value)}
                    />
                  </label>
                  {mode === 'group' && (
                    <label>
                      {t('Event lead', 'የክስተት መሪ')}
                      <input value={lead} onChange={e => setLead(e.target.value)} />
                    </label>
                  )}
                </div>

                {!cyclesLoading && orgCycles.length > 0 && (
                  <div className="org-grid" style={{ marginTop: '0.75rem' }}>
                    <label>
                      {t('Programme assessment cycle', 'የፕሮግራም ምዘና ዙር')}
                      <select
                        aria-label={t('Programme assessment cycle', 'የፕሮግራም ምዘና ዙር')}
                        value={selectedCycleId}
                        onChange={e => setSelectedCycleId(e.target.value)}
                      >
                        <option value="">{t('Standalone organization event', 'ራሱን የቻለ የድርጅት ክስተት')}</option>
                        {orgCycles.map(c => (
                          <option key={c.cycle_id} value={c.cycle_id}>
                            {c.title} ({c.age_groups.join(', ')})
                          </option>
                        ))}
                      </select>
                    </label>
                    {selectedCycle && (
                      <label>
                        {t('Cycle window', 'የዙር መስኮት')}
                        <select
                          aria-label={t('Cycle window', 'የዙር መስኮት')}
                          value={selectedWindow}
                          onChange={e => setSelectedWindow(e.target.value as 'baseline' | 'retest')}
                        >
                          <option value="baseline">
                            {t('Baseline', 'መጀመሪያ')} ({selectedCycle.baseline_window.starts_on} → {selectedCycle.baseline_window.ends_on})
                          </option>
                          <option value="retest">
                            {t('Retest', 'ድጋሚ ምዘና')} ({selectedCycle.retest_window.starts_on} → {selectedCycle.retest_window.ends_on})
                          </option>
                        </select>
                      </label>
                    )}
                  </div>
                )}

                {selectedCycle && (
                  <div className="callout" style={{ marginTop: '0.75rem' }}>
                    <ShieldCheck aria-hidden="true" />{' '}
                    <div>
                      <strong>{selectedCycle.title}</strong> · {t('Eligible cohorts', 'ብቁ ቡድኖች')}: <strong>{selectedCycle.age_groups.join(', ')}</strong>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.375rem', marginTop: '0.375rem' }}>
                        {selectedCycle.requirements.map(req => (
                          <span key={req.protocol_version_id} className={req.is_required ? 'pill pill-accent' : 'pill'}>
                            {am && req.name_am ? req.name_am : req.name_en} · v{req.version_number} · {req.is_required ? t('Required', 'አስገዳጅ') : t('Optional', 'አማራጭ')}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {!selectedCycle && publishedProtocols.length > 0 && (
                  <fieldset style={{ marginTop: '0.875rem' }}>
                    <legend>{t('Pinned published protocols (optional)', 'የተሰኩ የታተሙ ፕሮቶኮሎች (አማራጭ)')}</legend>
                    <div className="permissions-grid" style={{ margin: '0.375rem 0 0' }}>
                      {publishedProtocols.map(p => (
                        <label key={p.version_id} className="check-row check">
                          <input
                            type="checkbox"
                            checked={selectedStandaloneProtocols.includes(p.version_id)}
                            onChange={() => toggleStandaloneProtocol(p.version_id)}
                          />
                          <span>
                            {am && p.name_am ? p.name_am : p.name_en} · v{p.version_number}
                          </span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                )}
              </div>

              {modalError && <p role="alert" style={{ marginTop: '0.75rem' }}>{modalError}</p>}

              <div className="actions" style={{ justifyContent: 'flex-end', marginTop: '1rem' }}>
                <button
                  type="button"
                  className="secondary"
                  style={{ minHeight: 44 }}
                  disabled={busy}
                  onClick={() => setCreateModalOpen(false)}
                >
                  {t('Cancel', 'ሰርዝ')}
                </button>
                <button
                  type="submit"
                  className="primary"
                  style={{ minHeight: 44 }}
                  disabled={busy}
                >
                  <Plus aria-hidden="true" />
                  {t('Create event', 'ክስተት ፍጠር')}
                </button>
              </div>
            </form>
          </motion.div>
        )}
      </dialog>

      {/* ==================== MODAL: IMPORT PAST RESULTS (PRESERVED INTACT) ==================== */}
      <dialog
        ref={historyDialogRef}
        className="modal-dialog"
        aria-labelledby="historical-import-modal-title"
        onCancel={e => { e.preventDefault(); setHistoryModalOpen(false) }}
        onClick={e => { if (e.target === historyDialogRef.current) setHistoryModalOpen(false) }}
        style={{ maxWidth: 880, width: 'calc(100% - 1.5rem)', maxHeight: '90dvh', overflowY: 'auto' }}
      >
        {historyModalOpen && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ type: 'spring', bounce: 0, duration: 0.24 }}
          >
            <div className="admin-gate-head" style={{ marginBottom: '0.75rem' }}>
              <h2 id="historical-import-modal-title">{t('Import past results', 'ያለፉ ውጤቶችን አስገባ')}</h2>
              <button
                type="button"
                className="admin-gate-close"
                aria-label={t('Close', 'ዝጋ')}
                onClick={() => setHistoryModalOpen(false)}
              >
                <X aria-hidden="true" />
              </button>
            </div>
            <Suspense fallback={<p>{t('Loading historical import…', 'የታሪክ ውጤት ማስገቢያ በመጫን ላይ…')}</p>}>
              <HistoricalImport api={api} orgId={target.organization_id} am={am} />
            </Suspense>
          </motion.div>
        )}
      </dialog>
    </div>
  )
}
