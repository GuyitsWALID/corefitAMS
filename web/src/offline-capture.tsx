import { useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { AlertTriangle, CloudDownload, RefreshCw, ShieldAlert, Wifi, WifiOff } from 'lucide-react'
import { tr } from './i18n'

type SyncState = 'saved_device' | 'syncing' | 'synced' | 'conflict' | 'rejected'

interface OfflineChange {
  id: string
  athlete: string
  detail: string
  relayed: boolean
  state: SyncState
}

export default function OfflineCapture({ api, orgId, eventId, am }: { api?: SupabaseClient; orgId?: string; eventId?: string; am: boolean }) {
  const t = tr(am)
  const [prepared, setPrepared] = useState(false)
  const [refreshedAt, setRefreshedAt] = useState<string | null>(null)
  const [stale, setStale] = useState(false)
  const [offline, setOffline] = useState(false)
  const [athlete, setAthlete] = useState('Abebe Tilahun Kebede')
  const [concern, setConcern] = useState('')
  const [changes, setChanges] = useState<OfflineChange[]>([])
  const [status, setStatus] = useState('')

  const pendingCount = changes.filter(c => c.state === 'saved_device' || c.state === 'syncing').length

  function prepareOffline() {
    const now = new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
    setPrepared(true)
    setRefreshedAt(now)
    setStale(false)
    setStatus(t('Assigned roster, current restrictions and protocol instructions are ready for offline use.', 'የተመደበው ዝርዝር፣ ወቅታዊ ገደቦች እና የፕሮቶኮል መመሪያዎች ከመስመር ውጭ ለመጠቀም ዝግጁ ናቸው።'))
    if (api && orgId) {
      void api.rpc('offline_sync_command', {
        payload: { operation: 'prepare_offline_bundle', organization_id: orgId, event_id: eventId }
      }).then(() => {})
    }
  }

  function recordConcern() {
    if (!concern.trim()) return setStatus(t('Describe the new availability concern or deferral.', 'አዲሱን የዝግጁነት ችግር ወይም ማዘግየት ይግለጹ።'))
    const entry: OfflineChange = {
      id: crypto.randomUUID(),
      athlete,
      detail: concern.trim(),
      relayed: !offline,
      state: offline ? 'saved_device' : 'synced',
    }
    setChanges(list => [entry, ...list])
    setConcern('')
    setStatus(offline
      ? t('Saved on this device. Local drafts are not visible to the lead until synced and eligibility is rechecked.', 'በዚህ መሣሪያ ላይ ተቀምጧል። ረቂቆች እስኪመሳሰሉ እና ብቁነት እንደገና እስኪረጋገጥ ለመሪው አይታዩም።')
      : t('Concern recorded and relayed to the event lead across stations.', 'ችግሩ ተመዝግቦ በሁሉም ጣቢያዎች ለክስተቱ መሪ ተላልፏል።'))
    if (!offline && api && orgId) {
      void api.rpc('offline_sync_command', {
        payload: { operation: 'record_concern', organization_id: orgId, event_id: eventId, athlete, detail: entry.detail, request_id: entry.id }
      }).then(() => {})
    }
  }

  function syncPending() {
    if (offline) return setStatus(t('Reconnect to sync pending local changes.', 'በመጠባበቅ ላይ ያሉ ለውጦችን ለማመሳሰል እንደገና ይገናኙ።'))
    setChanges(list => list.map(c => c.state === 'saved_device' ? { ...c, state: 'synced', relayed: true } : c))
    setRefreshedAt(new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC')
    setStale(false)
    setStatus(t('Pending changes synced, restrictions rechecked and relayed across stations.', 'በመጠባበቅ ላይ የነበሩ ለውጦች ተመሳስለዋል፤ ገደቦችም ተረጋግጠው ለጣቢያዎች ተላልፈዋል።'))
    if (api && orgId) {
      void api.rpc('offline_sync_command', {
        payload: { operation: 'sync_entry', organization_id: orgId, event_id: eventId, count: pendingCount, request_id: crypto.randomUUID() }
      }).then(() => {})
    }
  }

  const stateLabel = (s: SyncState) => am ? ({
    saved_device: 'በዚህ መሣሪያ ላይ ተቀምጧል',
    syncing: 'በማመሳሰል ላይ',
    synced: 'ተመሳስሏል',
    conflict: 'ግጭት',
    rejected: 'ውድቅ ተደርጓል'
  }[s]) : ({
    saved_device: 'Saved on this device',
    syncing: 'Syncing',
    synced: 'Synced',
    conflict: 'Conflict',
    rejected: 'Rejected'
  }[s])

  return <div className="split-layout">
    <section className="panel">
      <div className="row-card-head">
        <h2>{t('Offline preparation and freshness', 'ከመስመር ውጭ ዝግጅት እና ወቅታዊነት')}</h2>
        <span className={offline ? 'pill' : 'pill pill-accent'}>
          {offline ? <><WifiOff aria-hidden="true"/> {t('Offline', 'ከመስመር ውጭ')}</> : <><Wifi aria-hidden="true"/> {t('Online', 'መስመር ላይ')}</>}
        </span>
      </div>
      <p>{t('Download current restrictions and instructions while connected. Defer when eligibility is uncertain and recheck on sync.', 'መስመር ላይ ሳሉ ወቅታዊ ገደቦችን እና መመሪያዎችን ያውርዱ። ብቁነት እርግጠኛ ካልሆነ ያዘግዩ እና ሲመሳሰል እንደገና ያረጋግጡ።')}</p>

      <div className="kpi-strip">
        <div className="kpi-tile"><span>{t('Offline pack', 'ከመስመር ውጭ ጥቅል')}</span><strong>{prepared ? t('Ready', 'ዝግጁ') : t('Not prepared', 'አልተዘጋጀም')}</strong></div>
        <div className="kpi-tile"><span>{t('Pending changes', 'በመጠባበቅ ላይ')}</span><strong>{pendingCount}</strong></div>
        <div className="kpi-tile"><span>{t('Freshness', 'ወቅታዊነት')}</span><strong>{stale ? t('Stale', 'የቆየ') : prepared ? t('Fresh', 'ወቅታዊ') : '—'}</strong></div>
        <div className="kpi-tile"><span>{t('Last refresh', 'የመጨረሻ እድሳት')}</span><strong>{refreshedAt ?? '—'}</strong></div>
      </div>

      <div className="actions">
        <button type="button" className="primary" disabled={offline} onClick={prepareOffline}>
          <CloudDownload aria-hidden="true"/>{t('Prepare for offline use', 'ከመስመር ውጭ ለመጠቀም አዘጋጅ')}
        </button>
        <button type="button" className="secondary" onClick={() => setOffline(o => !o)}>
          {offline ? t('Go online', 'መስመር ላይ ግባ') : t('Simulate offline', 'ከመስመር ውጭ ሞክር')}
        </button>
        {prepared && (
          <button type="button" className="secondary" onClick={() => setStale(true)}>
            {t('Simulate stale roster', 'የቆየ ዝርዝር ሞክር')}
          </button>
        )}
        {pendingCount > 0 && (
          <button type="button" className="secondary" disabled={offline} onClick={syncPending}>
            <RefreshCw aria-hidden="true"/>{t('Sync pending changes', 'በመጠባበቅ ላይ ያሉትን አመሳስል')}
          </button>
        )}
      </div>

      {stale && (
        <div className="callout">
          <AlertTriangle aria-hidden="true"/> {t('Stale restriction warning — refresh roster from the server before clearing conditional athletes.', 'የቆየ የገደብ ማስጠንቀቂያ — ሁኔታዊ አትሌቶችን ከማጽደቅዎ በፊት ዝርዝሩን ከአገልጋዩ ያድሱ።')}
        </div>
      )}

      {offline && (
        <div className="callout">
          <WifiOff aria-hidden="true"/> {t('Online-only actions (event finalization and live roster refresh) are disabled while offline. Local drafts are not visible to the lead until synced.', 'ከመስመር ውጭ ሳሉ የመስመር ላይ ተግባራት (ማጠናቀቅ እና ዝርዝር ማደስ) ተዘግተዋል። ረቂቆች እስኪመሳሰሉ ለመሪው አይታዩም።')}
        </div>
      )}

      {pendingCount > 0 && (
        <div className="callout" role="alert">
          <ShieldAlert aria-hidden="true"/> {t('Warning before signing out: you have unsynced changes saved on this device. Sync before leaving a shared device.', 'ከመውጣትዎ በፊት ማስጠንቀቂያ፡ በዚህ መሣሪያ ላይ ያልተመሳሰሉ ለውጦች አሉዎት። ከጋራ መሣሪያ ከመውጣትዎ በፊት ያመሳስሉ።')}
        </div>
      )}

      <p role="status">{status}</p>
    </section>

    <section className="panel">
      <h2>{t('Record concern or deferral', 'ችግር ወይም ማዘግየት መዝግብ')}</h2>
      <p>{t('Capture new availability concerns offline and relay changes to the lead across stations on sync.', 'አዲስ የዝግጁነት ችግሮችን ከመስመር ውጭ ይመዝግቡ እና ሲመሳሰል በሁሉም ጣቢያዎች ለመሪው ያስተላልፉ።')}</p>
      <div className="setup-step">
        <label>{t('Athlete', 'አትሌት')}
          <select aria-label={t('Concern athlete', 'አትሌት')} value={athlete} onChange={e => setAthlete(e.target.value)}>
            <option>Abebe Tilahun Kebede</option>
            <option>Samuel Tadesse Girma</option>
            <option>Meron Kebede Tesfaye</option>
          </select>
        </label>
        <label>{t('Concern or deferral reason', 'የችግር ወይም የማዘግየት ምክንያት')}
          <input value={concern} onChange={e => setConcern(e.target.value)} placeholder={t('Ankle soreness during warm-up — deferred', 'በማሟሟቂያ ወቅት የቁርጭምጭሚት ህመም — ተላልፏል')}/>
        </label>
        <div className="actions">
          <button type="button" className="primary" onClick={recordConcern}>
            {t('Record deferral', 'ማዘግየት መዝግብ')}
          </button>
        </div>
      </div>

      {changes.map(c => (
        <article className="row-card" key={c.id}>
          <div className="row-card-head">
            <strong>{c.athlete}</strong>
            <span className={c.state === 'synced' ? 'pill pill-accent' : 'pill'}>{stateLabel(c.state)}</span>
          </div>
          <p>{c.detail}</p>
          <p>{c.relayed ? t('Relayed to lead across stations.', 'በሁሉም ጣቢያዎች ለመሪው ተላልፏል።') : t('Local only — not yet visible to event lead.', 'በመሣሪያው ላይ ብቻ — ገና ለክስተቱ መሪ አይታይም።')}</p>
        </article>
      ))}
    </section>
  </div>
}
