import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { motion } from 'motion/react'
import { CalendarClock, CheckCircle2, FileClock, Plus, RefreshCw, ShieldAlert, ShieldCheck, Users, X } from 'lucide-react'
import { tr } from './i18n'
import { scopeLabel, type WorkspaceAssignment } from './workspace'
import { fetchAuthorizedOrgCycles, type OrgCycleSummary } from './org-cycles'

const OfflineCapture = lazy(() => import('./offline-capture'))
const PhysicalAttempts = lazy(() => import('./physical-attempts'))
const EventFinalization = lazy(() => import('./event-finalization'))
const HistoricalImport = lazy(() => import('./historical-import'))

export type AttendanceState = 'present' | 'present_deferred' | 'absent'
export type RestrictionLevel = 'clear' | 'conditional' | 'restricted'

export interface AthleteAttendance {
  id: string
  name: string
  ageGroup?: string
  consentActive?: boolean
  restrictionStatus?: RestrictionLevel
  attendance: AttendanceState
  restriction?: string
}

export interface PinnedProtocolInfo {
  protocol_version_id: string
  name: string
  version_number: number
  is_required: boolean
  scope: 'shared' | 'local'
  approval_reference?: string | null
}

interface StationPlan {
  id: string
  name: string
  coach: string
  completed: number
  total: number
  protocolVersionId?: string
  versionNumber?: number
  isRequired?: boolean
}

interface AssessmentEvent {
  id: string
  title: string
  mode: 'solo' | 'team'
  lead: string
  venue: string
  cycleId?: string
  cycleTitle?: string
  windowId?: string | null
  windowLabel?: string
  eligibleCohorts?: string[]
  pinnedProtocols?: PinnedProtocolInfo[]
  roster: AthleteAttendance[]
  stations: StationPlan[]
}

interface CatalogueProtocolItem {
  version_id: string
  name_en: string
  name_am?: string
  version_number: number
  scope: 'shared' | 'local'
  status: string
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
      name: String(s.station_name ?? s.protocol_name_en ?? s.name ?? 'Station'),
      coach: String(s.assigned_coach_id ?? s.coach ?? 'Assigned coach'),
      completed: typeof s.completed === 'number' ? s.completed : 0,
      total: typeof s.total === 'number' ? s.total : roster.length,
      protocolVersionId: typeof s.protocol_version_id === 'string' ? s.protocol_version_id : undefined,
    }))
  return {
    id,
    title: String(r.title ?? 'Assessment event'),
    mode: r.mode === 'team' ? 'team' : 'solo',
    lead: String(r.lead ?? r.lead_user_id ?? 'Event lead'),
    venue: String(r.branch_name ?? venue),
    cycleId: typeof r.cycle_id === 'string' ? r.cycle_id : undefined,
    windowId: typeof r.cycle_window_id === 'string' ? r.cycle_window_id : null,
    roster,
    stations,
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

  const [selectedId, setSelectedId] = useState('')
  const [mode, setMode] = useState<'solo' | 'team'>('solo')
  const [title, setTitle] = useState('')
  const [lead, setLead] = useState('Head Coach Selam')
  const [status, setStatus] = useState('')
  const [alertMessage, setAlertMessage] = useState('')
  const [section, setSection] = useState<'events' | 'offline' | 'attempts' | 'finalize'>('events')

  const [orgCycles, setOrgCycles] = useState<OrgCycleSummary[]>([])
  const [cyclesLoading, setCyclesLoading] = useState(false)
  const [selectedCycleId, setSelectedCycleId] = useState<string>(initialCycleId ?? '')
  const [selectedWindow, setSelectedWindow] = useState<'baseline' | 'retest'>('baseline')
  const [localProtocols, setLocalProtocols] = useState<CatalogueProtocolItem[]>([])
  const [pinAttemptId, setPinAttemptId] = useState('')

  const active = events.find(e => e.id === selectedId) ?? events[0] ?? null
  const selectedCycle = orgCycles.find(c => c.cycle_id === selectedCycleId) ?? null

  useEffect(() => {
    if (initialCycleId) setSelectedCycleId(initialCycleId)
  }, [initialCycleId])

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
      if (evRes.error) {
        setLoadError(t('Could not load assessment events. Check permissions and retry.', 'የምዘና ክስተቶችን መጫን አልተቻለም። እንደገና ይሞክሩ።'))
      } else if (evRes.data && typeof evRes.data === 'object') {
        const rawEvents = (evRes.data as { events?: unknown[] }).events ?? []
        const parsed = Array.isArray(rawEvents)
          ? rawEvents.map(row => parseServerEvent(row, scopeLabel(target))).filter((x): x is AssessmentEvent => Boolean(x))
          : []
        setEvents(parsed)
        setSelectedId(prev => (prev && parsed.some(e => e.id === prev)) ? prev : (parsed[0]?.id ?? ''))
      }
      if (!cycleRes.problem) {
        const activeList = cycleRes.cycles.filter(c => c.status === 'active')
        setOrgCycles(activeList)
        if (initialCycleId && activeList.some(c => c.cycle_id === initialCycleId)) {
          setSelectedCycleId(initialCycleId)
        }
      }
      if (!catRes.error && catRes.data && typeof catRes.data === 'object' && Array.isArray((catRes.data as { versions?: unknown[] }).versions)) {
        const versions = (catRes.data as { versions: CatalogueProtocolItem[] }).versions
        setLocalProtocols(versions.filter(v => v.scope === 'local'))
      }
      if (!rosterRes.error && rosterRes.data && typeof rosterRes.data === 'object') {
        const rawRoster = (rosterRes.data as { athletes?: unknown[] }).athletes ?? []
        if (Array.isArray(rawRoster)) {
          setOrgRoster(rawRoster
            .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object'))
            .map(a => ({
              id: String(a.athlete_id ?? a.id ?? crypto.randomUUID()),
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

  useEffect(() => {
    if (!api || !active) return
    let mounted = true
    void api.rpc('assessment_event_command', {
      payload: { operation: 'get_event', organization_id: target.organization_id, event_id: active.id }
    }).then(res => {
      if (!mounted || res.error || !res.data || typeof res.data !== 'object') return
      const detail = parseServerEvent(res.data, scopeLabel(target))
      if (!detail) return
      setEvents(prev => prev.map(ev => ev.id !== detail.id ? ev : {
        ...ev,
        roster: detail.roster.length ? detail.roster : ev.roster,
        stations: detail.stations.length ? detail.stations : ev.stations,
      }))
    })
    return () => { mounted = false }
  }, [api, target.organization_id, active?.id])

  async function createEvent() {
    setAlertMessage('')
    setStatus('')
    if (!title.trim()) return setStatus(t('Enter an event title.', 'የክስተት ርዕስ ያስገቡ።'))

    const pinnedProtocols: PinnedProtocolInfo[] = selectedCycle
      ? selectedCycle.requirements.map(req => ({
          protocol_version_id: req.protocol_version_id,
          name: am && req.name_am ? req.name_am : req.name_en,
          version_number: req.version_number,
          is_required: req.is_required,
          scope: 'shared',
          approval_reference: req.approval_reference ?? null,
        }))
      : []

    const windowObj = selectedCycle
      ? (selectedWindow === 'baseline' ? selectedCycle.baseline_window : selectedCycle.retest_window)
      : null
    const windowLabel = selectedCycle && windowObj
      ? `${selectedWindow === 'baseline' ? t('Baseline', 'መጀመሪያ') : t('Retest', 'ድጋሚ ምዘና')} (${windowObj.starts_on} → ${windowObj.ends_on})`
      : undefined

    let eventId: string = crypto.randomUUID()
    if (api) {
      setBusy(true)
      try {
        const res = await api.rpc('assessment_event_command', {
          payload: {
            operation: 'create_event',
            organization_id: target.organization_id,
            title: title.trim(),
            mode,
            lead: mode === 'solo' ? t('Solo coach (direct entry)', 'ብቸኛ አሰልጣኝ (ቀጥታ ምዝገባ)') : lead.trim() || 'Event lead',
            cycle_id: selectedCycle?.cycle_id ?? null,
            cycle_window_id: windowObj?.window_id ?? null,
            event_date: windowObj?.starts_on ?? new Date().toISOString().slice(0, 10),
            request_id: crypto.randomUUID()
          }
        })
        if (res.error) {
          setAlertMessage(t('Could not create assessment event. Check permissions and cycle authorization.', 'የምዘና ክስተቱን መፍጠር አልተቻለም። ፈቃዶችን እና የዙር ፈቃድን ያረጋግጡ።'))
          return
        }
        if (res.data && typeof res.data === 'object' && typeof (res.data as { event_id?: unknown }).event_id === 'string') {
          eventId = (res.data as { event_id: string }).event_id
        }
        for (const p of pinnedProtocols) {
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
            setAlertMessage(t('Could not pin approved shared protocol version to this event.', 'የጸደቀውን የጋራ ፕሮቶኮል ስሪት በዚህ ክስተት ላይ መሰካት አልተቻለም።'))
            return
          }
        }
      } finally {
        setBusy(false)
      }
    }

    const rosterForEvent = orgRoster.map(r => ({ ...r }))
    const stations: StationPlan[] = pinnedProtocols.length > 0
      ? pinnedProtocols.map((p, idx) => ({
          id: crypto.randomUUID(),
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

    const created: AssessmentEvent = {
      id: eventId,
      title: title.trim(),
      mode,
      lead: mode === 'solo' ? t('Solo coach (direct entry)', 'ብቸኛ አሰልጣኝ (ቀጥታ ምዝገባ)') : lead.trim() || 'Event lead',
      venue: scopeLabel(target),
      cycleId: selectedCycle?.cycle_id,
      cycleTitle: selectedCycle?.title,
      windowId: windowObj?.window_id ?? null,
      windowLabel,
      eligibleCohorts: selectedCycle?.age_groups,
      pinnedProtocols: pinnedProtocols.length ? pinnedProtocols : undefined,
      roster: rosterForEvent,
      stations,
    }
    setEvents(prev => [created, ...prev.filter(e => e.id !== created.id)])
    setSelectedId(created.id)
    setTitle('')
    setStatus(selectedCycle
      ? t('Cycle-linked event created with pinned approved shared protocol versions.', 'ከዙር ጋር የተገናኘ ክስተት ከተሰኩ የጸደቁ የጋራ ፕሮቶኮል ስሪቶች ጋር ተፈጥሯል።')
      : mode === 'solo'
        ? t('Solo event created — ready for direct station entry.', 'የብቸኛ አሰልጣኝ ክስተት ተፈጥሯል — ለቀጥታ ምዝገባ ዝግጁ ነው።')
        : t('Multi-coach team event created with assigned stations.', 'የብዙ አሰልጣኞች የቡድን ክስተት ከተመደቡ ጣቢያዎች ጋር ተፈጥሯል።'))
  }

  async function tryPinAdditionalProtocol() {
    if (!active) return
    setAlertMessage('')
    if (!pinAttemptId) return
    const localMatch = localProtocols.find(p => p.version_id === pinAttemptId)
    if (localMatch && active.cycleId) {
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
          event_id: active.id,
          protocol_version_id: pinAttemptId,
          request_id: crypto.randomUUID()
        }
      })
      if (res.error) {
        setAlertMessage(t(
          'Local or unapproved protocol versions cannot be pinned to satisfy required cycle tests.',
          'አካባቢያዊ ወይም ያልጸደቁ የፕሮቶኮል ስሪቶች አስገዳጅ የዙር ፈተናዎችን ለማሟላት ሊሰኩ አይችሉም።'
        ))
        return
      }
    }
    setStatus(t('Protocol version pinned to event.', 'የፕሮቶኮል ስሪቱ በክስተቱ ላይ ተሰክቷል።'))
    setPinAttemptId('')
  }

  async function setAttendance(athleteId: string, nextState: AttendanceState) {
    if (!active) return
    setAlertMessage('')
    if (api) {
      const res = await api.rpc('assessment_event_command', {
        payload: {
          operation: 'set_attendance',
          organization_id: target.organization_id,
          event_id: active.id,
          athlete_id: athleteId,
          attendance_state: nextState,
          request_id: crypto.randomUUID()
        }
      })
      if (res.error) {
        setAlertMessage(t('Could not update attendance on server.', 'መገኘትን በአገልጋዩ ላይ ማዘመን አልተቻለም።'))
        return
      }
    }
    setEvents(prev => prev.map(e => e.id !== active.id ? e : {
      ...e,
      roster: e.roster.map(r => r.id === athleteId ? { ...r, attendance: nextState } : r)
    }))
    setStatus(t('Shared attendance updated for all stations.', 'የጋራ መገኘት ለሁሉም ጣቢያዎች ተዘምኗል።'))
  }

  async function assignStationCoach(stationId: string, coach: string) {
    if (!active) return
    setEvents(prev => prev.map(e => e.id !== active.id ? e : {
      ...e,
      stations: e.stations.map(s => s.id === stationId ? { ...s, coach } : s)
    }))
    if (api) {
      const res = await api.rpc('assessment_event_command', {
        payload: {
          operation: 'save_station_entry',
          organization_id: target.organization_id,
          event_id: active.id,
          station_id: stationId,
          coach,
          request_id: crypto.randomUUID()
        }
      })
      if (res.error) {
        setAlertMessage(t('Could not save station assignment on server.', 'የጣቢያ ምደባውን በአገልጋዩ ላይ ማስቀመጥ አልተቻለም።'))
        return
      }
    }
    setStatus(t('Station coach assignment updated.', 'የጣቢያ አሰልጣኝ ምደባ ተዘምኗል።'))
  }

  const presentCount = active ? active.roster.filter(r => r.attendance === 'present').length : 0
  const deferredCount = active ? active.roster.filter(r => r.attendance === 'present_deferred').length : 0
  const absentCount = active ? active.roster.filter(r => r.attendance === 'absent').length : 0

  const canFinalize = target.actions.includes('finalize') || target.role === 'organization_administrator'
  const canImportHistorical = target.role === 'organization_administrator' || target.role === 'head_coach'
  const showFinalization = target.role !== 'performance_coach' || canFinalize
  const [historyModalOpen, setHistoryModalOpen] = useState(false)
  const historyDialogRef = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = historyDialogRef.current
    if (!el) return
    if (historyModalOpen) {
      if (!el.open) el.showModal()
    } else if (el.open) {
      el.close()
    }
  }, [historyModalOpen])
  const primaryPinned = active?.pinnedProtocols?.[0] ?? null
  const tabs: Array<['events' | 'offline' | 'attempts' | 'finalize', string]> = [
    ['events', t('Events & attendance', 'ክስተቶች እና መገኘት')],
    ['offline', t('Offline & readiness', 'ከመስመር ውጭ እና ዝግጁነት')],
    ['attempts', t('Station entry & runs', 'የጣቢያ ምዝገባ እና ሩጫዎች')],
    ['finalize', t('Confirm & finalize', 'አረጋግጥ እና አጠናቅቅ')],
  ]

  return <>
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '1rem' }}>
      <div className="segmented" role="group" aria-label={t('Assessment event sections', 'የምዘና ክስተት ክፍሎች')}>
        {tabs.filter(([id]) => id !== 'finalize' || showFinalization).map(([id, label]) => (
          <button key={id} type="button" aria-pressed={section === id} onClick={() => setSection(id)}>
            {section === id && <motion.span layoutId="events-tab-thumb" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} className="segmented-thumb" aria-hidden="true" />}
            {label}
          </button>
        ))}
      </div>
      {canImportHistorical && (
        <button type="button" className="secondary" style={{ minHeight: 44 }} onClick={() => setHistoryModalOpen(true)}>
          <FileClock aria-hidden="true" />{t('Import past results', 'ያለፉ ውጤቶችን አስገባ')}
        </button>
      )}
    </div>

    {section === 'offline' ? (
      <Suspense fallback={<p>{t('Loading offline capture…', 'ከመስመር ውጭ ምዝገባ በመጫን ላይ…')}</p>}>
        <OfflineCapture api={api} orgId={target.organization_id} eventId={active?.id} roster={active?.roster} am={am} />
      </Suspense>
    ) : section === 'attempts' ? (
      <Suspense fallback={<p>{t('Loading station entry…', 'የጣቢያ ምዝገባ በመጫን ላይ…')}</p>}>
        <PhysicalAttempts
          api={api}
          orgId={target.organization_id}
          eventId={active?.id}
          roster={active?.roster}
          pinnedProtocol={primaryPinned}
          eligibleCohorts={active?.eligibleCohorts}
          cycleTitle={active?.cycleTitle}
          am={am}
        />
      </Suspense>
    ) : section === 'finalize' && showFinalization ? (
      <Suspense fallback={<p>{t('Loading finalization…', 'ማጠናቀቂያ በመጫን ላይ…')}</p>}>
        <EventFinalization
          api={api}
          orgId={target.organization_id}
          eventId={active?.id}
          canFinalize={canFinalize}
          cycleTitle={active?.cycleTitle}
          pinnedProtocol={primaryPinned}
          am={am}
        />
      </Suspense>
    ) : <div className="stack-col">
      <section className="panel">
        <div className="row-card-head">
          <h2>{t('Create assessment event', 'የምዘና ክስተት ፍጠር')}</h2>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <span className="pill"><CalendarClock aria-hidden="true"/> {events.length} {t('events', 'ክስተቶች')}</span>
            {api && (
              <button type="button" className="secondary" style={{ minHeight: 44 }} onClick={() => setReloadTick(n => n + 1)}>
                <RefreshCw aria-hidden="true"/>{t('Refresh', 'አድስ')}
              </button>
            )}
          </div>
        </div>
        <p>{t('Start a solo session for direct entry or a multi-coach team event linked to an active programme cycle.', 'ለቀጥታ ምዝገባ የብቸኛ ክስተት ወይም ከንቁ የፕሮግራም ዙር ጋር የተገናኘ የቡድን ክስተት ይጀምሩ።')}</p>

        <div className="setup-step">
          <div className="segmented" role="group" aria-label={t('Event mode', 'የክስተት ዓይነት')}>
            <button type="button" aria-pressed={mode === 'solo'} onClick={() => setMode('solo')}>{t('Solo coach', 'ብቸኛ አሰልጣኝ')}</button>
            <button type="button" aria-pressed={mode === 'team'} onClick={() => setMode('team')}>{t('Multi-coach team', 'የብዙ አሰልጣኞች ቡድን')}</button>
          </div>
          <div className="org-grid" style={{ marginTop: '0.875rem' }}>
            <label>{t('Event title', 'የክስተት ርዕስ')}<input value={title} onChange={e => setTitle(e.target.value)} placeholder="U17 Sprint Retest"/></label>
            {mode === 'team' && (
              <label>{t('Event lead', 'የክስተት መሪ')}<input value={lead} onChange={e => setLead(e.target.value)}/></label>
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

          <div className="actions">
            <button type="button" className="primary" disabled={busy} onClick={() => { void createEvent() }}>
              <Plus aria-hidden="true"/>{t('Create event', 'ክስተት ፍጠር')}
            </button>
          </div>
        </div>

        {loading && <p role="status">{t('Loading assessment events…', 'የምዘና ክስተቶች በመጫን ላይ…')}</p>}
        {loadError && <p role="alert">{loadError}</p>}
        {alertMessage && <p role="alert">{alertMessage}</p>}
        <p role="status">{status}</p>

        {active && (
          <div className="setup-step">
            <h3><Users aria-hidden="true"/> {t('Shared attendance', 'የጋራ መገኘት')} · {active.title}</h3>
            <div className="kpi-strip">
              <div className="kpi-tile"><span>{t('Present', 'ተገኝቷል')}</span><strong>{presentCount}</strong></div>
              <div className="kpi-tile"><span>{t('Present · Deferred', 'ተገኝቶ · ተላልፏል')}</span><strong>{deferredCount}</strong></div>
              <div className="kpi-tile"><span>{t('Absent', 'ቀርቷል')}</span><strong>{absentCount}</strong></div>
              <div className="kpi-tile"><span>{t('Stations', 'ጣቢያዎች')}</span><strong>{active.stations.length}</strong></div>
            </div>
            {!active.roster.length && <p role="status">{t('No athletes assigned to this event roster yet.', 'በዚህ ክስተት ዝርዝር ውስጥ ገና የተመደቡ አትሌቶች የሉም።')}</p>}
            {active.roster.map(r => (
              <article className="row-card" key={r.id}>
                <div className="row-card-head">
                  <strong>{r.name}{r.ageGroup ? ` · ${r.ageGroup}` : ''}</strong>
                  <span className={r.attendance === 'present' ? 'pill pill-accent' : 'pill'}>
                    {r.attendance === 'present' ? t('Present', 'ተገኝቷል') : r.attendance === 'present_deferred' ? t('Present · Deferred', 'ተገኝቶ · ተላልፏል') : t('Absent', 'ቀርቷል')}
                  </span>
                </div>
                {r.restriction && <p>{r.restriction}</p>}
                <div className="actions">
                  <button type="button" className="secondary" onClick={() => { void setAttendance(r.id, 'present') }}>{t('Mark present', 'ተገኝቷል በል')}</button>
                  <button type="button" className="secondary" onClick={() => { void setAttendance(r.id, 'present_deferred') }}>{t('Mark present (deferred)', 'ተገኝቶ ተላልፏል በል')}</button>
                  <button type="button" className="secondary" onClick={() => { void setAttendance(r.id, 'absent') }}>{t('Mark absent', 'ቀርቷል በል')}</button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="panel">
        <div className="row-card-head">
          <h2>{t('Station assignments', 'የጣቢያ ምደባዎች')}</h2>
          {active && <span className="pill">{active.mode === 'solo' ? t('Solo', 'ብቸኛ') : t('Multi-coach', 'ብዙ አሰልጣኝ')}</span>}
        </div>
        {!active ? (
          <p role="status">{t('No assessment events scheduled yet. Create your first event to start attendance and station capture.', 'ገና የታቀዱ የምዘና ክስተቶች የሉም። መገኘት እና የጣቢያ ምዝገባ ለመጀመር የመጀመሪያውን ክስተት ይፍጠሩ።')}</p>
        ) : <>
          <label>{t('Active event', 'ንቁ ክስተት')}
            <select aria-label={t('Active event', 'ንቁ ክስተት')} value={active.id} onChange={e => setSelectedId(e.target.value)}>
              {events.map(ev => <option key={ev.id} value={ev.id}>{ev.title} ({ev.mode})</option>)}
            </select>
          </label>
          <p>{t('Lead', 'መሪ')}: <strong>{active.lead}</strong> · {active.venue}</p>

          {active.cycleId && (
            <div className="callout" style={{ marginBottom: '0.875rem' }}>
              <ShieldCheck aria-hidden="true" />{' '}
              <div>
                <strong>{active.cycleTitle}</strong>
                {active.windowLabel && <span> · {active.windowLabel}</span>}
                {active.eligibleCohorts && active.eligibleCohorts.length > 0 && (
                  <div>{t('Eligible cohorts', 'ብቁ የዕድሜ ቡድኖች')}: <strong>{active.eligibleCohorts.join(', ')}</strong></div>
                )}
                {active.pinnedProtocols && active.pinnedProtocols.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.375rem', marginTop: '0.375rem' }}>
                    {active.pinnedProtocols.map(p => (
                      <span key={p.protocol_version_id} className={p.is_required ? 'pill pill-accent' : 'pill'}>
                        {p.name} · v{p.version_number} · {p.is_required ? t('Required', 'አስገዳጅ') : t('Optional', 'አማራጭ')}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {active.cycleId && localProtocols.length > 0 && (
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
                <button type="button" className="secondary" disabled={!pinAttemptId} onClick={() => { void tryPinAdditionalProtocol() }}>
                  <ShieldAlert aria-hidden="true" />
                  {t('Pin protocol version', 'የፕሮቶኮል ስሪት ስካ')}
                </button>
              </div>
            </div>
          )}

          {active.stations.map(st => (
            <div className="row-card" key={st.id}>
              <div className="row-card-head">
                <strong><CheckCircle2 aria-hidden="true"/> {st.name}</strong>
                <span className="pill">
                  {st.isRequired !== undefined && (st.isRequired ? `${t('Required', 'አስገዳጅ')} · ` : `${t('Optional', 'አማራጭ')} · `)}
                  {st.completed} / {st.total} {t('done', 'ተጠናቋል')}
                </span>
              </div>
              <label>{t(`Assigned coach · ${st.name}`, `የተመደበ አሰልጣኝ · ${st.name}`)}
                <input value={st.coach} onChange={e => { void assignStationCoach(st.id, e.target.value) }}/>
              </label>
            </div>
          ))}
        </>}
      </section>
    </div>}

    <dialog
      ref={historyDialogRef}
      className="modal-dialog"
      aria-labelledby="historical-import-modal-title"
      onCancel={e => { e.preventDefault(); setHistoryModalOpen(false) }}
      onClick={e => { if (e.target === historyDialogRef.current) setHistoryModalOpen(false) }}
      style={{ maxWidth: 880, width: 'calc(100% - 2rem)', maxHeight: '90dvh', overflowY: 'auto' }}
    >
      {historyModalOpen && (
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ type: 'spring', bounce: 0, duration: 0.24 }}
        >
          <div className="admin-gate-head" style={{ marginBottom: '0.75rem' }}>
            <h2 id="historical-import-modal-title">{t('Import past results', 'ያለፉ ውጤቶችን አስገባ')}</h2>
            <button type="button" className="admin-gate-close" aria-label={t('Close', 'ዝጋ')} onClick={() => setHistoryModalOpen(false)}>
              <X aria-hidden="true" />
            </button>
          </div>
          <Suspense fallback={<p>{t('Loading historical import…', 'የታሪክ ውጤት ማስገቢያ በመጫን ላይ…')}</p>}>
            <HistoricalImport api={api} orgId={target.organization_id} am={am} />
          </Suspense>
        </motion.div>
      )}
    </dialog>
  </>
}
