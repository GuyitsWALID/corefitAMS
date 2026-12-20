import { lazy, Suspense, useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { motion } from 'motion/react'
import { CalendarClock, CheckCircle2, Plus, Users } from 'lucide-react'
import { tr } from './i18n'
import { scopeLabel, type WorkspaceAssignment } from './workspace'

const OfflineCapture = lazy(() => import('./offline-capture'))
const PhysicalAttempts = lazy(() => import('./physical-attempts'))
const EventFinalization = lazy(() => import('./event-finalization'))

type AttendanceState = 'present' | 'present_deferred' | 'absent'

interface AthleteAttendance {
  id: string
  name: string
  attendance: AttendanceState
  restriction?: string
}

interface StationPlan {
  id: string
  name: string
  coach: string
  completed: number
  total: number
}

interface AssessmentEvent {
  id: string
  title: string
  mode: 'solo' | 'team'
  lead: string
  venue: string
  roster: AthleteAttendance[]
  stations: StationPlan[]
}

const initialRoster: AthleteAttendance[] = [
  { id: 'a1', name: 'Samuel Tadesse Girma', attendance: 'present' },
  { id: 'a2', name: 'Abebe Tilahun Kebede', attendance: 'present', restriction: 'Conditional · Sprint cleared' },
  { id: 'a3', name: 'Meron Kebede Tesfaye', attendance: 'present_deferred', restriction: 'Hamstring tightness — deferred' },
  { id: 'a4', name: 'Yonas Alemu Desta', attendance: 'absent' },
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

export default function AssessmentEvents({ api, account, target, am }: {
  api?: SupabaseClient
  account: string
  target: WorkspaceAssignment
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
  const [section, setSection] = useState<'events' | 'offline' | 'attempts' | 'finalize'>('events')

  const active = events.find(e => e.id === selectedId) ?? events[0]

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

  function createEvent() {
    if (!title.trim()) return setStatus(t('Enter an event title.', 'የክስተት ርዕስ ያስገቡ።'))
    const created: AssessmentEvent = {
      id: crypto.randomUUID(),
      title: title.trim(),
      mode,
      lead: mode === 'solo' ? t('Solo coach (direct entry)', 'ብቸኛ አሰልጣኝ (ቀጥታ ምዝገባ)') : lead.trim() || 'Event lead',
      venue: scopeLabel(target),
      roster: initialRoster.map(r => ({ ...r, attendance: 'present' })),
      stations: mode === 'solo'
        ? [{ id: crypto.randomUUID(), name: '20m Linear Sprint', coach: t('Solo coach', 'ብቸኛ አሰልጣኝ'), completed: 0, total: 4 }]
        : [
            { id: crypto.randomUUID(), name: '20m Linear Sprint', coach: 'Coach Dawit', completed: 0, total: 4 },
            { id: crypto.randomUUID(), name: 'Standing Broad Jump', coach: 'Coach Sara', completed: 0, total: 4 },
          ]
    }
    persist([created, ...events], mode === 'solo'
      ? t('Solo event created — ready for direct station entry.', 'የብቸኛ አሰልጣኝ ክስተት ተፈጥሯል — ለቀጥታ ምዝገባ ዝግጁ ነው።')
      : t('Multi-coach team event created with assigned stations.', 'የብዙ አሰልጣኞች የቡድን ክስተት ከተመደቡ ጣቢያዎች ጋር ተፈጥሯል።'))
    setSelectedId(created.id)
    setTitle('')
    if (api) {
      void api.rpc('assessment_event_command', {
        payload: {
          operation: 'create_event',
          organization_id: target.organization_id,
          title: created.title,
          mode,
          lead: created.lead,
          request_id: crypto.randomUUID()
        }
      }).then(() => {})
    }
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
        <OfflineCapture api={api} orgId={target.organization_id} eventId={active.id} am={am} />
      </Suspense>
    ) : section === 'attempts' ? (
      <Suspense fallback={<p>{t('Loading station entry…', 'የጣቢያ ምዝገባ በመጫን ላይ…')}</p>}>
        <PhysicalAttempts api={api} orgId={target.organization_id} eventId={active.id} am={am} />
      </Suspense>
    ) : section === 'finalize' && showFinalization ? (
      <Suspense fallback={<p>{t('Loading finalization…', 'ማጠናቀቂያ በመጫን ላይ…')}</p>}>
        <EventFinalization api={api} orgId={target.organization_id} eventId={active.id} canFinalize={canFinalize} am={am} />
      </Suspense>
    ) : <div className="split-layout">
      <section className="panel">
        <div className="row-card-head">
          <h2>{t('Create assessment event', 'የምዘና ክስተት ፍጠር')}</h2>
          <span className="pill"><CalendarClock aria-hidden="true"/> {events.length} {t('events', 'ክስተቶች')}</span>
        </div>
        <p>{t('Start a solo session for direct entry or a multi-coach team event with a designated lead and assigned stations.', 'ለቀጥታ ምዝገባ የብቸኛ ክስተት ወይም ከመሪ እና ከተመደቡ ጣቢያዎች ጋር የብዙ አሰልጣኞች ቡድን ክስተት ይጀምሩ።')}</p>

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
          <div className="actions">
            <button type="button" className="primary" onClick={createEvent}>
              <Plus aria-hidden="true"/>{t('Create event', 'ክስተት ፍጠር')}
            </button>
          </div>
        </div>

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
                <strong>{r.name}</strong>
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
        {active.stations.map(st => (
          <div className="row-card" key={st.id}>
            <div className="row-card-head">
              <strong><CheckCircle2 aria-hidden="true"/> {st.name}</strong>
              <span className="pill">{st.completed} / {st.total} {t('done', 'ተጠናቋል')}</span>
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
