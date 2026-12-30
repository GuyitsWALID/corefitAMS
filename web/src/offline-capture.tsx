import { useEffect, useMemo, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { AlertTriangle, CloudDownload, RefreshCw, ShieldAlert, Wifi, WifiOff } from 'lucide-react'
import { humanizeError, statusLabel, tr } from './i18n'
import { loadOfflineChanges, saveOfflineChanges } from './offline-db'
import { isId } from './workspace'
import type { AthleteAttendance, StationPlan } from './assessment-events'

type SyncState = 'saved_device' | 'syncing' | 'synced' | 'late_review' | 'conflict' | 'rejected'

interface OfflineChange {
  id: string
  request_id: string
  operation_kind: 'concern' | 'entry'
  athlete: string
  athlete_id?: string
  enrolment_id?: string
  event_protocol_id?: string
  entry_status: 'completed' | 'deferred' | 'invalid'
  expected_revision?: number
  readings?: Record<string, number>
  detail: string
  relayed: boolean
  state: SyncState
  reason?: string
}

const FALLBACK_ROSTER: AthleteAttendance[] = [
  { id: '40000000-0000-4000-8000-000000000501', enrolmentId: '50000000-0000-4000-8000-000000000501', name: 'Abebe Tilahun Kebede', attendance: 'present' },
  { id: '40000000-0000-4000-8000-000000000502', enrolmentId: '50000000-0000-4000-8000-000000000502', name: 'Samuel Tadesse Girma', attendance: 'present' },
  { id: '40000000-0000-4000-8000-000000000503', enrolmentId: '50000000-0000-4000-8000-000000000503', name: 'Meron Kebede Tesfaye', attendance: 'present' },
]

export default function OfflineCapture({
  api,
  orgId,
  eventId,
  roster,
  stations,
  embedded = false,
  onPendingCountChange,
  am,
}: {
  api?: SupabaseClient
  orgId?: string
  eventId?: string
  roster?: AthleteAttendance[]
  stations?: StationPlan[]
  embedded?: boolean
  onPendingCountChange?: (count: number) => void
  am: boolean
}) {
  const t = tr(am)
  const members = useMemo(
    () => (roster && roster.length ? roster : FALLBACK_ROSTER),
    [roster]
  )
  const validStations = useMemo(
    () => (stations ?? []).filter(s => isId(s.id)),
    [stations]
  )
  const scopeKey = `${orgId ?? 'default'}:${eventId ?? 'active'}`
  const [prepared, setPrepared] = useState(false)
  const [refreshedAt, setRefreshedAt] = useState<string | null>(null)
  const [stale, setStale] = useState(false)
  const [offline, setOffline] = useState(() => typeof navigator !== 'undefined' ? !navigator.onLine : false)
  const [selectedAthleteId, setSelectedAthleteId] = useState(() => members[0]?.id ?? '')
  // Require explicit station selection for Station deferral mode; never silently default to the first station.
  const [selectedStationId, setSelectedStationId] = useState('')
  const [recordMode, setRecordMode] = useState<'concern' | 'entry'>('concern')
  const [entryRevisions, setEntryRevisions] = useState<Record<string, number>>({})
  const [concern, setConcern] = useState('')
  const [changes, setChanges] = useState<OfflineChange[]>([])
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')

  const selectedMember = members.find(m => m.id === selectedAthleteId) ?? members[0]

  useEffect(() => {
    if (members.length > 0 && !members.some(m => m.id === selectedAthleteId)) {
      setSelectedAthleteId(members[0].id)
    }
  }, [members, selectedAthleteId])

  useEffect(() => {
    if (selectedStationId && !validStations.some(s => s.id === selectedStationId)) {
      setSelectedStationId('')
    }
  }, [validStations, selectedStationId])

  useEffect(() => {
    const onOnline = () => setOffline(false)
    const onOffline = () => setOffline(true)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, [])

  useEffect(() => {
    let active = true
    setChanges([])
    void loadOfflineChanges(scopeKey).then(stored => {
      if (!active || stored.length === 0) return
      setChanges(stored.map(s => ({
        id: s.id,
        request_id: s.request_id,
        operation_kind: s.operation_kind ?? (s.event_protocol_id ? 'entry' : 'concern'),
        athlete: s.athlete,
        athlete_id: s.athlete_id,
        enrolment_id: s.enrolment_id,
        event_protocol_id: s.event_protocol_id,
        entry_status: s.entry_status ?? 'deferred',
        expected_revision: s.expected_revision,
        readings: s.readings,
        detail: s.detail,
        relayed: s.relayed,
        state: s.state,
        reason: s.reason,
      })))
    })
    return () => { active = false }
  }, [scopeKey])

  function persistChanges(next: OfflineChange[]) {
    setChanges(next)
    const now = new Date().toISOString()
    void saveOfflineChanges(
      scopeKey,
      next.map(c => ({ ...c, scopeKey, updated_at: now }))
    )
  }

  const pendingCount = changes.filter(c => c.state === 'saved_device' || c.state === 'syncing').length

  useEffect(() => {
    onPendingCountChange?.(pendingCount)
  }, [pendingCount, onPendingCountChange])

  async function prepareOffline() {
    const now = new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
    setBusy(true)
    try {
      if (api && orgId) {
        const res = await api.rpc('offline_sync_command', {
          payload: { operation: 'prepare_offline_bundle', organization_id: orgId, event_id: eventId }
        })
        if (res.error) {
          setStatus(humanizeError(res.error, am, t('Could not download offline bundle. Check connection and access.', 'ከመስመር ውጭ ጥቅሉን ማውረድ አልተቻለም። ግንኙነትን እና መዳረሻን ያረጋግጡ።')))
          return
        }
        if (res.data && typeof res.data === 'object') {
          const bundle = res.data as Record<string, unknown>
          if (bundle.stale) {
            setStale(true)
            setPrepared(true)
            setRefreshedAt(now)
            setStatus(t('Offline bundle downloaded with a stale restriction warning. Refresh roster before clearing conditional athletes.', 'ከመስመር ውጭ ጥቅሉ ከቆየ የገደብ ማስጠንቀቂያ ጋር ወርዷል።'))
            return
          }
        }
      }
      setPrepared(true)
      setRefreshedAt(now)
      setStale(false)
      setStatus(t('Assigned roster, current restrictions and protocol instructions are ready for offline use.', 'የተመደበው ዝርዝር፣ ወቅታዊ ገደቦች እና የፕሮቶኮል መመሪያዎች ከመስመር ውጭ ለመጠቀም ዝግጁ ናቸው።'))
    } finally {
      setBusy(false)
    }
  }

  async function recordConcern() {
    if (!concern.trim()) return setStatus(t('Describe the new availability concern or deferral.', 'አዲሱን የዝግጁነት ችግር ወይም ማዘግየት ይግለጹ።'))
    if (!selectedMember) return setStatus(t('Select an athlete first.', 'መጀመሪያ አትሌት ይምረጡ።'))
    const reqId = crypto.randomUUID()
    const concernText = concern.trim()

    if (recordMode === 'entry') {
      if (!selectedStationId || !isId(selectedStationId)) {
        return setStatus(t('Select an explicit event station before recording a station deferral.', 'የጣቢያ ማዘግየት ከመመዝገብዎ በፊት የተለየ የክስተት ጣቢያ ይምረጡ።'))
      }
      if (!selectedMember.enrolmentId || !isId(selectedMember.enrolmentId)) {
        return setStatus(t('Missing athlete enrolment identifier for station entry.', 'ለጣቢያ ምዝገባ የአትሌቱ የምዝገባ መለያ ይጎድላል።'))
      }
      const revKey = `${selectedStationId}:${selectedMember.enrolmentId}`
      const expectedRev = entryRevisions[revKey] ?? 0
      setBusy(true)
      try {
        let finalState: SyncState = offline ? 'saved_device' : 'synced'
        let finalReason: string | undefined
        if (!offline && api && orgId) {
          if (!eventId || !isId(eventId)) {
            setStatus(t('Open a saved assessment event before syncing station deferrals.', 'የጣቢያ ማዘግየት ከማመሳሰልዎ በፊት የተቀመጠ ክስተት ይክፈቱ።'))
            return
          }
          const res = await api.rpc('offline_sync_command', {
            payload: {
              operation: 'sync_entry',
              organization_id: orgId,
              event_id: eventId,
              event_protocol_id: selectedStationId,
              enrolment_id: selectedMember.enrolmentId,
              request_id: reqId,
              entry_status: 'deferred',
              defer_reason: concernText,
              expected_revision: expectedRev,
            }
          })
          if (res.error) {
            const isRevisionConflict = res.error.code === 'PT409' || /stale_revision/i.test(res.error.message ?? '')
            setStatus(isRevisionConflict
              ? t('Station entry already exists on server (revision conflict). Existing measurement was preserved.', 'የጣቢያ ምዝገባው በአገልጋዩ ላይ ቀድሞ አለ (የክለሳ ግጭት)። ነባሩ ልኬት ተጠብቋል።')
              : humanizeError(res.error, am, t('Could not sync station deferral. Save offline or retry.', 'የጣቢያ ማዘግየቱን ማመሳሰል አልተቻለም።')))
            return
          }
          const out = (res.data && typeof res.data === 'object' ? res.data : {}) as Record<string, unknown>
          if (out.outcome === 'routed_late_review') {
            finalState = 'late_review'
            finalReason = t('Event already finalized — routed for lead late-sync review without altering official results.', 'ክስተቱ ቀድሞ ተጠናቋል — ኦፊሴላዊ ውጤቶች ሳይቀየሩ ለመሪ ግምገማ ተልኳል።')
          } else if (typeof out.revision === 'number') {
            setEntryRevisions(prev => ({ ...prev, [revKey]: out.revision as number }))
          }
        }
        const entry: OfflineChange = {
          id: reqId,
          request_id: reqId,
          operation_kind: 'entry',
          athlete: selectedMember.name,
          athlete_id: selectedMember.id,
          enrolment_id: selectedMember.enrolmentId,
          event_protocol_id: selectedStationId,
          entry_status: 'deferred',
          expected_revision: expectedRev,
          detail: concernText,
          relayed: finalState === 'synced',
          state: finalState,
          reason: finalReason,
        }
        persistChanges([entry, ...changes])
        setConcern('')
        setStatus(finalState === 'late_review'
          ? (finalReason ?? '')
          : offline
            ? t('Saved on this device. Local drafts are not visible to the lead until synced and eligibility is rechecked.', 'በዚህ መሣሪያ ላይ ተቀምጧል። ረቂቆች እስኪመሳሰሉ እና ብቁነት እንደገና እስኪረጋገጥ ለመሪው አይታዩም።')
            : t('Station deferral recorded and synced across stations.', 'የጣቢያ ማዘግየት ተመዝግቦ ተመሳስሏል።'))
      } finally {
        setBusy(false)
      }
      return
    }

    setBusy(true)
    try {
      if (!offline && api && orgId) {
        if (!eventId || !isId(eventId) || !isId(selectedMember.id)) {
          setStatus(t('Open a saved assessment event with a valid roster before relaying concerns.', 'ችግሮችን ከማስተላለፍዎ በፊት ትክክለኛ ዝርዝር ያለው የተቀመጠ የምዘና ክስተት ይክፈቱ።'))
          return
        }
        const res = await api.rpc('offline_sync_command', {
          payload: {
            operation: 'record_concern',
            organization_id: orgId,
            event_id: eventId,
            athlete_id: selectedMember.id,
            concern: concernText,
            request_id: reqId,
          }
        })
        if (res.error) {
          setStatus(humanizeError(res.error, am, t('Could not relay concern to server. Save offline or retry.', 'ችግሩን ወደ አገልጋዩ ማስተላለፍ አልተቻለም። ከመስመር ውጭ ያስቀምጡ ወይም እንደገና ይሞክሩ።')))
          return
        }
      }
      const entry: OfflineChange = {
        id: reqId,
        request_id: reqId,
        operation_kind: 'concern',
        athlete: selectedMember.name,
        athlete_id: selectedMember.id,
        enrolment_id: selectedMember.enrolmentId,
        entry_status: 'deferred',
        detail: concernText,
        relayed: !offline,
        state: offline ? 'saved_device' : 'synced',
      }
      persistChanges([entry, ...changes])
      setConcern('')
      setStatus(offline
        ? t('Saved on this device. Local drafts are not visible to the lead until synced and eligibility is rechecked.', 'በዚህ መሣሪያ ላይ ተቀምጧል። ረቂቆች እስኪመሳሰሉ እና ብቁነት እንደገና እስኪረጋገጥ ለመሪው አይታዩም።')
        : t('Concern recorded and relayed to the event lead across stations.', 'ችግሩ ተመዝግቦ በሁሉም ጣቢያዎች ለክስተቱ መሪ ተላልፏል።'))
    } finally {
      setBusy(false)
    }
  }

  async function syncPending() {
    if (offline) return setStatus(t('Reconnect to sync pending local changes.', 'በመጠባበቅ ላይ ያሉ ለውጦችን ለማመሳሰል እንደገና ይገናኙ።'))
    const toSync = changes.filter(c => c.state === 'saved_device')
    if (!toSync.length) return

    setBusy(true)
    try {
      const results = new Map<string, { state: SyncState; reason?: string }>()
      if (api && orgId) {
        for (const item of toSync) {
          const matchedMember = members.find(m => m.id === item.athlete_id || m.name === item.athlete)
          if (item.operation_kind === 'concern') {
            const athleteId = item.athlete_id ?? matchedMember?.id ?? ''
            if (!eventId || !isId(eventId) || !isId(athleteId)) {
              results.set(item.id, {
                state: 'rejected',
                reason: t('Missing event or athlete identifier for concern relay.', 'ችግሩን ለማስተላለፍ የክስተት ወይም የአትሌት መለያ ይጎድላል።'),
              })
              continue
            }
            const res = await api.rpc('offline_sync_command', {
              payload: {
                operation: 'record_concern',
                organization_id: orgId,
                event_id: eventId,
                athlete_id: athleteId,
                concern: item.detail.trim(),
                request_id: item.request_id,
              }
            })
            if (res.error) {
              results.set(item.id, {
                state: 'rejected',
                reason: humanizeError(res.error, am, t('Could not relay queued concern.', 'የተዘገበውን ችግር ማስተላለፍ አልተቻለም።')),
              })
            } else {
              results.set(item.id, { state: 'synced' })
            }
            continue
          }

          const enrolmentId = item.enrolment_id ?? matchedMember?.enrolmentId ?? ''
          const eventProtocolId = item.event_protocol_id ?? ''
          if (!eventId || !isId(eventId) || !isId(enrolmentId) || !isId(eventProtocolId)) {
            results.set(item.id, {
              state: 'rejected',
              reason: t('Missing explicit station or enrolment identifier for station entry sync.', 'ለጣቢያ ምዝገባ ማመሳሰል የተለየ ጣቢያ ወይም የምዝገባ መለያ ይጎድላል።'),
            })
            continue
          }
          const entryStatus = item.entry_status ?? 'deferred'
          const syncPayload: Record<string, unknown> = {
            operation: 'sync_entry',
            organization_id: orgId,
            event_id: eventId,
            event_protocol_id: eventProtocolId,
            enrolment_id: enrolmentId,
            request_id: item.request_id,
            entry_status: entryStatus,
            expected_revision: item.expected_revision ?? entryRevisions[`${eventProtocolId}:${enrolmentId}`] ?? 0,
          }
          if (entryStatus === 'completed') {
            syncPayload.readings = item.readings ?? {}
          } else {
            syncPayload.defer_reason = item.detail.trim() || 'Deferred at station'
          }
          const res = await api.rpc('offline_sync_command', { payload: syncPayload })
          if (res.error) {
            const isRevisionConflict = res.error.code === 'PT409' || /stale_revision/i.test(res.error.message ?? '')
            results.set(item.id, {
              state: isRevisionConflict ? 'conflict' : 'rejected',
              reason: isRevisionConflict
                ? t('Existing station entry on server conflicted with expected revision 0; existing measurement was preserved.', 'በአገልጋዩ ላይ ያለው ነባር የጣቢያ ምዝገባ ከክለሳ 0 ጋር ተጋጭቷል፤ ነባሩ ልኬት ተጠብቋል።')
                : humanizeError(res.error, am, t('Rejected during server eligibility recheck.', 'በአገልጋይ ብቁነት ፍተሻ ወቅት ውድቅ ተደርጓል።'))
            })
          } else {
            const out = (res.data && typeof res.data === 'object' ? res.data : {}) as Record<string, unknown>
            if (out.outcome === 'routed_late_review') {
              results.set(item.id, {
                state: 'late_review',
                reason: t('Event already finalized — routed for lead late-sync review without altering official results.', 'ክስተቱ ቀድሞ ተጠናቋል — ኦፊሴላዊ ውጤቶች ሳይቀየሩ ለመሪ ግምገማ ተልኳል።'),
              })
            } else {
              if (typeof out.revision === 'number') {
                setEntryRevisions(prev => ({ ...prev, [`${eventProtocolId}:${enrolmentId}`]: out.revision as number }))
              }
              results.set(item.id, { state: 'synced' })
            }
          }
        }
      } else {
        for (const item of toSync) results.set(item.id, { state: 'synced' })
      }

      const updatedList = changes.map(c => {
        const outcome = results.get(c.id)
        if (!outcome) return c
        return {
          ...c,
          state: outcome.state,
          relayed: outcome.state === 'synced',
          reason: outcome.reason,
        }
      })
      persistChanges(updatedList)
      setRefreshedAt(new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC')
      setStale(false)
      const rejectedCount = [...results.values()].filter(r => r.state === 'rejected').length
      const conflictCount = [...results.values()].filter(r => r.state === 'conflict').length
      const lateCount = [...results.values()].filter(r => r.state === 'late_review').length
      setStatus(conflictCount > 0
        ? t('Sync halted on a revision conflict. Existing server station entries were preserved.', 'ማመሳሰሉ በክለሳ ግጭት ቆሟል። ነባር የአገልጋይ የጣቢያ ምዝገባዎች ተጠብቀዋል።')
        : rejectedCount > 0
          ? t('Sync completed with rejected entries. Review eligibility or consent notices below.', 'ማመሳሰሉ ውድቅ ከተደረጉ ምዝገባዎች ጋር ተጠናቋል። ከታች ያሉትን የብቁነት ወይም የፈቃድ ማሳወቂያዎች ይገምግሙ።')
          : lateCount > 0
            ? t('Event already finalized. Queued station entries were routed for lead late-sync review; official results remain unchanged.', 'ክስተቱ ቀድሞ ተጠናቋል። የዘገዩ የጣቢያ ምዝገባዎች ለመሪ ግምገማ ተልከዋል፤ ኦፊሴላዊ ውጤቶች አልተቀየሩም።')
            : t('Pending changes synced, restrictions rechecked and relayed across stations.', 'በመጠባበቅ ላይ የነበሩ ለውጦች ተመሳስለዋል፤ ገደቦችም ተረጋግጠው ለጣቢያዎች ተላልፈዋል።'))
    } finally {
      setBusy(false)
    }
  }

  const syncStateLabel = (s: SyncState) => (
    s === 'saved_device'
      ? t('Saved on this device', 'በዚህ መሣሪያ ላይ ተቀምጧል')
      : s === 'late_review'
        ? t('Routed for late review', 'ለዘገየ ግምገማ ተልኳል')
        : statusLabel(s, am)
  )

  const Wrapper = embedded ? 'div' : 'section'
  const wrapperClass = embedded ? 'setup-step' : 'panel'
  const firstWrapperStyle = embedded ? { marginTop: 0 } : undefined

  return (
    <div className="stack-col">
      <Wrapper className={wrapperClass} style={firstWrapperStyle}>
        <div className="row-card-head">
          {embedded
            ? <h3>{t('Offline pack & device freshness', 'ከመስመር ውጭ ጥቅል እና ወቅታዊነት')}</h3>
            : <h2>{t('Offline preparation and freshness', 'ከመስመር ውጭ ዝግጅት እና ወቅታዊነት')}</h2>}
          <span className={offline ? 'pill' : 'pill pill-accent'}>
            {offline ? <><WifiOff aria-hidden="true" /> {t('Offline', 'ከመስመር ውጭ')}</> : <><Wifi aria-hidden="true" /> {t('Online', 'መስመር ላይ')}</>}
          </span>
        </div>
        <p>{t('Download current restrictions and instructions while connected. Defer when eligibility is uncertain and recheck on sync.', 'መስመር ላይ ሳሉ ወቅታዊ ገደቦችን እና መመሪያዎችን ያውርዱ። ብቁነት እርግጠኛ ካልሆነ ያዘግዩ እና ሲመሳሰል እንደገና ያረጋግጡ።')}</p>

        <div className="kpi-strip" style={{ marginTop: '0.75rem' }}>
          <div className="kpi-tile"><span>{t('Offline pack', 'ከመስመር ውጭ ጥቅል')}</span><strong>{prepared ? t('Ready', 'ዝግጁ') : t('Not prepared', 'አልተዘጋጀም')}</strong></div>
          <div className="kpi-tile"><span>{t('Pending changes', 'በመጠባበቅ ላይ')}</span><strong>{pendingCount}</strong></div>
          <div className="kpi-tile"><span>{t('Freshness', 'ወቅታዊነት')}</span><strong>{stale ? t('Stale', 'የቆየ') : prepared ? t('Fresh', 'ወቅታዊ') : '—'}</strong></div>
          <div className="kpi-tile"><span>{t('Last refresh', 'የመጨረሻ እድሳት')}</span><strong>{refreshedAt ?? '—'}</strong></div>
        </div>

        <div className="actions">
          <button type="button" className="primary" style={{ minHeight: 44 }} disabled={offline || busy} onClick={() => { void prepareOffline() }}>
            <CloudDownload aria-hidden="true" />{t('Prepare for offline use', 'ከመስመር ውጭ ለመጠቀም አዘጋጅ')}
          </button>
          {pendingCount > 0 && (
            <button type="button" className="secondary" style={{ minHeight: 44 }} disabled={offline || busy} onClick={() => { void syncPending() }}>
              <RefreshCw aria-hidden="true" />{t('Sync pending changes', 'በመጠባበቅ ላይ ያሉትን አመሳስል')}
            </button>
          )}
        </div>

        {stale && (
          <div className="callout">
            <AlertTriangle aria-hidden="true" /> {t('Stale restriction warning — refresh roster from the server before clearing conditional athletes.', 'የቆየ የገደብ ማስጠንቀቂያ — ሁኔታዊ አትሌቶችን ከማጽደቅዎ በፊት ዝርዝሩን ከአገልጋዩ ያድሱ።')}
          </div>
        )}

        {offline && (
          <div className="callout">
            <WifiOff aria-hidden="true" /> {t('Online-only actions (event finalization and live roster refresh) are disabled while offline. Local drafts are not visible to the lead until synced.', 'ከመስመር ውጭ ሳሉ የመስመር ላይ ተግባራት (ማጠናቀቅ እና ዝርዝር ማደስ) ተዘግተዋል። ረቂቆች እስኪመሳሰሉ ለመሪው አይታዩም።')}
          </div>
        )}

        {pendingCount > 0 && (
          <div className="callout" role="alert">
            <ShieldAlert aria-hidden="true" /> {t('Warning before signing out: you have unsynced changes saved on this device. Sync before leaving a shared device.', 'ከመውጣትዎ በፊት ማስጠንቀቂያ፡ በዚህ መሣሪያ ላይ ያልተመሳሰሉ ለውጦች አሉዎት። ከጋራ መሣሪያ ከመውጣትዎ በፊት ያመሳስሉ።')}
          </div>
        )}

        {status && <p role="status">{status}</p>}
      </Wrapper>

      <Wrapper className={wrapperClass} style={embedded ? { marginTop: 0 } : undefined}>
        {embedded
          ? <h3>{t('Record concern or deferral', 'ችግር ወይም ማዘግየት መዝግብ')}</h3>
          : <h2>{t('Record concern or deferral', 'ችግር ወይም ማዘግየት መዝግብ')}</h2>}
        <p>{t('Capture new availability concerns offline and relay changes to the lead across stations on sync.', 'አዲስ የዝግጁነት ችግሮችን ከመስመር ውጭ ይመዝግቡ እና ሲመሳሰል በሁሉም ጣቢያዎች ለመሪው ያስተላልፉ።')}</p>
        <div className="segmented" role="group" aria-label={t('Offline record type', 'ከመስመር ውጭ የምዝገባ ዓይነት')} style={{ marginTop: '0.5rem' }}>
          <button type="button" aria-pressed={recordMode === 'concern'} onClick={() => setRecordMode('concern')}>
            {t('Availability concern', 'የዝግጁነት ችግር')}
          </button>
          <button type="button" aria-pressed={recordMode === 'entry'} onClick={() => setRecordMode('entry')}>
            {t('Station deferral', 'የጣቢያ ማዘግየት')}
          </button>
        </div>
        <div className="org-grid" style={{ marginTop: '0.75rem' }}>
          <label>{t('Athlete', 'አትሌት')}
            <select aria-label={t('Concern athlete', 'አትሌት')} value={selectedMember?.id ?? ''} onChange={e => setSelectedAthleteId(e.target.value)}>
              {members.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </label>
          {recordMode === 'entry' && (
            <label>{t('Station', 'ጣቢያ')}
              <select aria-label={t('Deferral station', 'የማዘግየት ጣቢያ')} value={selectedStationId} onChange={e => setSelectedStationId(e.target.value)}>
                <option value="">{t('Select a station…', 'ጣቢያ ይምረጡ…')}</option>
                {validStations.map(st => <option key={st.id} value={st.id}>{st.name}</option>)}
              </select>
            </label>
          )}
          <label>{t('Concern or deferral reason', 'የችግር ወይም የማዘግየት ምክንያት')}
            <input
              value={concern}
              onChange={e => setConcern(e.target.value)}
              placeholder={t('Ankle soreness during warm-up — deferred', 'በማሟሟቂያ ወቅት የቁርጭምጭሚት ህመም — ተላልፏል')}
            />
          </label>
        </div>
        <div className="actions">
          <button type="button" className="primary" style={{ minHeight: 44 }} disabled={busy} onClick={() => { void recordConcern() }}>
            {t('Record deferral', 'ማዘግየት መዝግብ')}
          </button>
        </div>

        {changes.map(c => (
          <article className="row-card" key={c.id}>
            <div className="row-card-head">
              <strong>{c.athlete}</strong>
              <span className={c.state === 'synced' ? 'pill pill-accent' : 'pill'}>{syncStateLabel(c.state)}</span>
            </div>
            <p>{c.detail}</p>
            {c.reason && <p role="alert">{c.reason}</p>}
            <p>{c.relayed ? t('Relayed to lead across stations.', 'በሁሉም ጣቢያዎች ለመሪው ተላልፏል።') : t('Local only — not yet visible to event lead.', 'በመሣሪያው ላይ ብቻ — ገና ለክስተቱ መሪ አይታይም።')}</p>
          </article>
        ))}
      </Wrapper>
    </div>
  )
}
