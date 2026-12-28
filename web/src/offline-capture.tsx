import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { AlertTriangle, CloudDownload, RefreshCw, ShieldAlert, Wifi, WifiOff } from 'lucide-react'
import { humanizeError, statusLabel, tr } from './i18n'
import { loadOfflineChanges, saveOfflineChanges } from './offline-db'
import type { AthleteAttendance } from './assessment-events'

type SyncState = 'saved_device' | 'syncing' | 'synced' | 'conflict' | 'rejected'

interface OfflineChange {
  id: string
  request_id: string
  athlete: string
  detail: string
  relayed: boolean
  state: SyncState
  reason?: string
}

export default function OfflineCapture({
  api,
  orgId,
  eventId,
  roster,
  embedded = false,
  onPendingCountChange,
  am,
}: {
  api?: SupabaseClient
  orgId?: string
  eventId?: string
  roster?: AthleteAttendance[]
  embedded?: boolean
  onPendingCountChange?: (count: number) => void
  am: boolean
}) {
  const t = tr(am)
  const athleteNames = roster && roster.length
    ? roster.map(r => r.name)
    : ['Abebe Tilahun Kebede', 'Samuel Tadesse Girma', 'Meron Kebede Tesfaye']
  const scopeKey = `${orgId ?? 'default'}:${eventId ?? 'active'}`
  const [prepared, setPrepared] = useState(false)
  const [refreshedAt, setRefreshedAt] = useState<string | null>(null)
  const [stale, setStale] = useState(false)
  const [offline, setOffline] = useState(() => typeof navigator !== 'undefined' ? !navigator.onLine : false)
  const [athlete, setAthlete] = useState(() => athleteNames[0])
  const [concern, setConcern] = useState('')
  const [changes, setChanges] = useState<OfflineChange[]>([])
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')

  useEffect(() => {
    if (athleteNames.length > 0 && !athleteNames.includes(athlete)) {
      setAthlete(athleteNames[0])
    }
  }, [athleteNames.join('|'), athlete])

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
        athlete: s.athlete,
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
        if (res.data && typeof res.data === 'object' && (res.data as { stale?: boolean }).stale) {
          setStale(true)
          setPrepared(true)
          setRefreshedAt(now)
          setStatus(t('Offline bundle downloaded with a stale restriction warning. Refresh roster before clearing conditional athletes.', 'ከመስመር ውጭ ጥቅሉ ከቆየ የገደብ ማስጠንቀቂያ ጋር ወርዷል።'))
          return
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
    const reqId = crypto.randomUUID()
    const detail = concern.trim()
    setBusy(true)
    try {
      if (!offline && api && orgId) {
        const res = await api.rpc('offline_sync_command', {
          payload: { operation: 'record_concern', organization_id: orgId, event_id: eventId, athlete, detail, request_id: reqId }
        })
        if (res.error) {
          setStatus(humanizeError(res.error, am, t('Could not relay concern to server. Save offline or retry.', 'ችግሩን ወደ አገልጋዩ ማስተላለፍ አልተቻለም። ከመስመር ውጭ ያስቀምጡ ወይም እንደገና ይሞክሩ።')))
          return
        }
      }
      const entry: OfflineChange = {
        id: reqId,
        request_id: reqId,
        athlete,
        detail,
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
          const res = await api.rpc('offline_sync_command', {
            payload: {
              operation: 'sync_entry',
              organization_id: orgId,
              event_id: eventId,
              athlete: item.athlete,
              detail: item.detail,
              request_id: item.request_id,
            }
          })
          if (res.error) {
            results.set(item.id, {
              state: 'rejected',
              reason: humanizeError(res.error, am, t('Rejected during server eligibility recheck.', 'በአገልጋይ ብቁነት ፍተሻ ወቅት ውድቅ ተደርጓል።'))
            })
          } else {
            results.set(item.id, { state: 'synced' })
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
      setStatus(rejectedCount > 0
        ? t('Sync completed with rejected entries. Review eligibility or consent notices below.', 'ማመሳሰሉ ውድቅ ከተደረጉ ምዝገባዎች ጋር ተጠናቋል። ከታች ያሉትን የብቁነት ወይም የፈቃድ ማሳወቂያዎች ይገምግሙ።')
        : t('Pending changes synced, restrictions rechecked and relayed across stations.', 'በመጠባበቅ ላይ የነበሩ ለውጦች ተመሳስለዋል፤ ገደቦችም ተረጋግጠው ለጣቢያዎች ተላልፈዋል።'))
    } finally {
      setBusy(false)
    }
  }

  const syncStateLabel = (s: SyncState) => (
    s === 'saved_device'
      ? t('Saved on this device', 'በዚህ መሣሪያ ላይ ተቀምጧል')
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
        <div className="org-grid" style={{ marginTop: '0.75rem' }}>
          <label>{t('Athlete', 'አትሌት')}
            <select aria-label={t('Concern athlete', 'አትሌት')} value={athlete} onChange={e => setAthlete(e.target.value)}>
              {athleteNames.map(name => <option key={name}>{name}</option>)}
            </select>
          </label>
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
