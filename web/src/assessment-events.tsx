import { lazy, Suspense, useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { motion } from 'motion/react'
import { CalendarClock, CheckCircle2, Plus, ShieldAlert, ShieldCheck, Users } from 'lucide-react'
import { tr } from './i18n'
import { scopeLabel, type WorkspaceAssignment } from './workspace'
import { fetchAuthorizedOrgCycles, type OrgCycleSummary } from './org-cycles'

const OfflineCapture = lazy(() => import('./offline-capture'))
const PhysicalAttempts = lazy(() => import('./physical-attempts'))
const EventFinalization = lazy(() => import('./event-finalization'))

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

const initialRoster: AthleteAttendance[] = [
  { id: 'a1', name: 'Samuel Tadesse Girma', ageGroup: 'U16', consentActive: true, restrictionStatus: 'clear', attendance: 'present' },
  { id: 'a2', name: 'Abebe Tilahun Kebede', ageGroup: 'U16', consentActive: true, restrictionStatus: 'conditional', attendance: 'present', restriction: 'Conditional · Sprint cleared' },
  { id: 'a3', name: 'Meron Kebede Tesfaye', ageGroup: 'U16', consentActive: true, restrictionStatus: 'restricted', attendance: 'present_deferred', restriction: 'Hamstring tightness — restricted' },
  { id: 'a4', name: 'Yonas Alemu Desta', ageGroup: 'U19', consentActive: false, restrictionStatus: 'clear', attendance: 'absent', restriction: 'Assessment consent not active' },
]

const defaultEvent = (venue: string): AssessmentEvent => ({
  id: 'evt-1',
  title: 'U16 Baseline Combine',
  mode: 'team',
  lead: 'Head Coach Selam',
  venue,
  roster: initialRoster,
  stations: [
    { id: 'st-1', name: '20m Linear Sprint', coach: 'Coach Dawit', completed: 2, total: 3 },
    { id: 'st-2', name: 'Standing Broad Jump', coach: 'Coach Sara', completed: 1, total: 3 },
  ]
})

export default function AssessmentEvents({ api, account, target, initialCycleId, am }: {
  api?: SupabaseClient
  account: string
  target: WorkspaceAssignment
  initialCycleId?: string | null
  am: boolean
}) {
  const t = tr(am)
  const key = `ams:events:${account}:${target.organization_id}`
  const [events, setEvents] = useState<AssessmentEvent[]>(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null')
      return Array.isArray(saved) && saved.length ? saved : [defaultEvent(scopeLabel(target))]
    } catch { return [defaultEvent(scopeLabel(target))] }
  })
  const [selectedId, setSelectedId] = useState(() => events[0].id)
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

  const active = events.find(e => e.id === selectedId) ?? events[0]
  const selectedCycle = orgCycles.find(c => c.cycle_id === selectedCycleId) ?? null

  useEffect(() => {
    if (initialCycleId) setSelectedCycleId(initialCycleId)
  }, [initialCycleId])

  useEffect(() => {
    if (!api) return
    let mounted = true
    setCyclesLoading(true)
    async function loadCyclesAndProtocols() {
      const [cycleRes, catRes] = await Promise.all([
        fetchAuthorizedOrgCycles(api!, target.organization_id),
        api!.rpc('protocol_library_command', {
          payload: { operation: 'list_catalogue', organization_id: target.organization_id }
        })
      ])
      if (!mounted) return
      setCyclesLoading(false)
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
    }
    void loadCyclesAndProtocols()
    return () => { mounted = false }
  }, [api, target.organization_id, initialCycleId])

  function persist(next: AssessmentEvent[], msg: string) {
    setEvents(next)
    try {
      sessionStorage.setItem(key, JSON.stringify(next))
      setStatus(msg)
    } catch {
      setStatus(t('Could not save in this tab.', 'በዚህ ትር ውስጥ ማስቀመጥ አልተቻለም።'))
    }
  }

  useEffect(() => {
    if (!api) return
    void api.rpc('assessment_event_command', {
      payload: { operation: 'get_event_progress', organization_id: target.organization_id, event_id: active.id }
    }).then(() => {})
  }, [api, target.organization_id, active.id])

  async function createEvent() {
    setAlertMessage('')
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
    }

    const stations: StationPlan[] = pinnedProtocols.length > 0
      ? pinnedProtocols.map((p, idx) => ({
          id: crypto.randomUUID(),
          name: `${p.name} (v${p.version_number})`,
          coach: mode === 'solo' ? t('Solo coach', 'ብቸኛ አሰልጣኝ') : (idx === 0 ? 'Coach Dawit' : 'Coach Sara'),
          completed: 0,
          total: initialRoster.length,
          protocolVersionId: p.protocol_version_id,
          versionNumber: p.version_number,
          isRequired: p.is_required,
        }))
      : mode === 'solo'
        ? [{ id: crypto.randomUUID(), name: '20m Linear Sprint', coach: t('Solo coach', 'ብቸኛ አሰልጣኝ'), completed: 0, total: 4 }]
        : [
            { id: crypto.randomUUID(), name: '20m Linear Sprint', coach: 'Coach Dawit', completed: 0, total: 4 },
            { id: crypto.randomUUID(), name: 'Standing Broad Jump', coach: 'Coach Sara', completed: 0, total: 4 },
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
      roster: initialRoster.map(r => ({ ...r })),
      stations,
    }
    persist(
      [created, ...events],
      selectedCycle
        ? t('Cycle-linked event created with pinned approved shared protocol versions.', 'ከዙር ጋር የተገናኘ ክስተት ከተሰኩ የጸደቁ የጋራ ፕሮቶኮል ስሪቶች ጋር ተፈጥሯል።')
        : mode === 'solo'
          ? t('Solo event created — ready for direct station entry.', 'የብቸኛ አሰልጣኝ ክስተት ተፈጥሯል — ለቀጥታ ምዝገባ ዝግጁ ነው።')
          : t('Multi-coach team event created with assigned stations.', 'የብዙ አሰልጣኞች የቡድን ክስተት ከተመደቡ ጣቢያዎች ጋር ተፈጥሯል።')
    )
    setSelectedId(created.id)
    setTitle('')
  }

  async function tryPinAdditionalProtocol() {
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

  function setAttendance(athleteId: string, nextState: AttendanceState) {
    persist(
      events.map(e => e.id !== active.id ? e : {
        ...e,
        roster: e.roster.map(r => r.id === athleteId ? { ...r, attendance: nextState } : r)
      }),
      t('Shared attendance updated for all stations.', 'የጋራ መገኘት ለሁሉም ጣቢያዎች ተዘምኗል።')
    )
    if (api) {
      void api.rpc('assessment_event_command', {
        payload: {
          operation: 'set_attendance',
          organization_id: target.organization_id,
          event_id: active.id,
          athlete_id: athleteId,
          attendance_state: nextState,
          request_id: crypto.randomUUID()
        }
      }).then(() => {})
    }
  }

  function assignStationCoach(stationId: string, coach: string) {
    persist(
      events.map(e => e.id !== active.id ? e : {
        ...e,
        stations: e.stations.map(s => s.id === stationId ? { ...s, coach } : s)
      }),
      t('Station coach assignment updated.', 'የጣቢያ አሰልጣኝ ምደባ ተዘምኗል።')
    )
    if (api) {
      void api.rpc('assessment_event_command', {
        payload: {
          operation: 'save_station_entry',
          organization_id: target.organization_id,
          event_id: active.id,
          station_id: stationId,
          coach,
          request_id: crypto.randomUUID()
        }
      }).then(() => {})
    }
  }

  const presentCount = active.roster.filter(r => r.attendance === 'present').length
  const deferredCount = active.roster.filter(r => r.attendance === 'present_deferred').length
  const absentCount = active.roster.filter(r => r.attendance === 'absent').length

  const canFinalize = target.actions.includes('finalize') || target.role === 'organization_administrator'
  const showFinalization = target.role !== 'performance_coach' || canFinalize
  const primaryPinned = active.pinnedProtocols?.[0] ?? null
  const tabs: Array<['events' | 'offline' | 'attempts' | 'finalize', string]> = [
    ['events', t('Events & attendance', 'ክስተቶች እና መገኘት')],
    ['offline', t('Offline & readiness', 'ከመስመር ውጭ እና ዝግጁነት')],
    ['attempts', t('Station entry & runs', 'የጣቢያ ምዝገባ እና ሩጫዎች')],
    ['finalize', t('Confirm & finalize', 'አረጋግጥ እና አጠናቅቅ')],
  ]

  return <>
    <div className="segmented" role="group" aria-label={t('Assessment event sections', 'የምዘና ክስተት ክፍሎች')} style={{ marginBottom: '1rem' }}>
      {tabs.filter(([id]) => id !== 'finalize' || showFinalization).map(([id, label]) => (
        <button key={id} type="button" aria-pressed={section === id} onClick={() => setSection(id)}>
          {section === id && <motion.span layoutId="events-tab-thumb" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} className="segmented-thumb" aria-hidden="true" />}
          {label}
        </button>
      ))}
    </div>

    {section === 'offline' ? (
      <Suspense fallback={<p>{t('Loading offline capture…', 'ከመስመር ውጭ ምዝገባ በመጫን ላይ…')}</p>}>
        <OfflineCapture api={api} orgId={target.organization_id} eventId={active.id} roster={active.roster} am={am} />
      </Suspense>
    ) : section === 'attempts' ? (
      <Suspense fallback={<p>{t('Loading station entry…', 'የጣቢያ ምዝገባ በመጫን ላይ…')}</p>}>
        <PhysicalAttempts
          api={api}
          orgId={target.organization_id}
          eventId={active.id}
          roster={active.roster}
          pinnedProtocol={primaryPinned}
          eligibleCohorts={active.eligibleCohorts}
          cycleTitle={active.cycleTitle}
          am={am}
        />
      </Suspense>
    ) : section === 'finalize' && showFinalization ? (
      <Suspense fallback={<p>{t('Loading finalization…', 'ማጠናቀቂያ በመጫን ላይ…')}</p>}>
        <EventFinalization
          api={api}
          orgId={target.organization_id}
          eventId={active.id}
          canFinalize={canFinalize}
          cycleTitle={active.cycleTitle}
          pinnedProtocol={primaryPinned}
          am={am}
        />
      </Suspense>
    ) : <div className="split-layout">
      <section className="panel">
        <div className="row-card-head">
          <h2>{t('Create assessment event', 'የምዘና ክስተት ፍጠር')}</h2>
          <span className="pill"><CalendarClock aria-hidden="true"/> {events.length} {t('events', 'ክስተቶች')}</span>
        </div>
        <p>{t('Start a solo session for direct entry or a multi-coach team event linked to an active programme cycle.', 'ለቀጥታ ምዝገባ የብቸኛ ክስተት ወይም ከንቁ የፕሮግራም ዙር ጋር የተገናኘ የቡድን ክስተት ይጀምሩ።')}</p>

        <div className="setup-step">
          <div className="segmented" role="group" aria-label={t('Event mode', 'የክስተት ዓይነት')}>
            <button type="button" aria-pressed={mode === 'solo'} onClick={() => setMode('solo')}>{t('Solo coach', 'ብቸኛ አሰልጣኝ')}</button>
            <button type="button" aria-pressed={mode === 'team'} onClick={() => setMode('team')}>{t('Multi-coach team', 'የብዙ አሰልጣኞች ቡድን')}</button>
          </div>
          <div className="org-grid" style={{ marginTop: '0.875rem' }}>
            <label>{t('Event title', 'የክስተት ርዕስ')}<input value={title} onChange={e => setTitle(e.target.value)} placeholder="U18 Sprint Retest"/></label>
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
            <button type="button" className="primary" onClick={() => { void createEvent() }}>
              <Plus aria-hidden="true"/>{t('Create event', 'ክስተት ፍጠር')}
            </button>
          </div>
        </div>

        {alertMessage && <p role="alert">{alertMessage}</p>}
        <p role="status">{status}</p>

        <div className="setup-step">
          <h3><Users aria-hidden="true"/> {t('Shared attendance', 'የጋራ መገኘት')} · {active.title}</h3>
          <div className="kpi-strip">
            <div className="kpi-tile"><span>{t('Present', 'ተገኝቷል')}</span><strong>{presentCount}</strong></div>
            <div className="kpi-tile"><span>{t('Present · Deferred', 'ተገኝቶ · ተላልፏል')}</span><strong>{deferredCount}</strong></div>
            <div className="kpi-tile"><span>{t('Absent', 'ቀርቷል')}</span><strong>{absentCount}</strong></div>
            <div className="kpi-tile"><span>{t('Stations', 'ጣቢያዎች')}</span><strong>{active.stations.length}</strong></div>
          </div>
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
                <button type="button" className="secondary" onClick={() => setAttendance(r.id, 'present')}>{t('Mark present', 'ተገኝቷል በል')}</button>
                <button type="button" className="secondary" onClick={() => setAttendance(r.id, 'present_deferred')}>{t('Mark present (deferred)', 'ተገኝቶ ተላልፏል በል')}</button>
                <button type="button" className="secondary" onClick={() => setAttendance(r.id, 'absent')}>{t('Mark absent', 'ቀርቷል በል')}</button>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="panel">
        <div className="row-card-head">
          <h2>{t('Station assignments', 'የጣቢያ ምደባዎች')}</h2>
          <span className="pill">{active.mode === 'solo' ? t('Solo', 'ብቸኛ') : t('Multi-coach', 'ብዙ አሰልጣኝ')}</span>
        </div>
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
              <input value={st.coach} onChange={e => assignStationCoach(st.id, e.target.value)}/>
            </label>
          </div>
        ))}
      </section>
    </div>}
  </>
}
