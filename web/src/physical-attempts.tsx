import { useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { AlertTriangle, CheckCircle2, GitMerge, ListOrdered, Timer } from 'lucide-react'
import { tr } from './i18n'

interface RunAttempt {
  id: string
  request_id: string
  order: number
  athlete: string
  value: string
  source: string
  recorded_at: string
  kind: 'single' | 'agreed_same_run' | 'separate_ordered'
}

interface AmbiguousPair {
  request_id: string
  athlete: string
  first: { source: string; time: string; value: string }
  second: { source: string; time: string; value: string }
}

export default function PhysicalAttempts({ api, orgId, eventId, am }: { api?: SupabaseClient; orgId?: string; eventId?: string; am: boolean }) {
  const t = tr(am)
  const [athlete, setAthlete] = useState('Samuel Tadesse Girma')
  const [value, setValue] = useState('3.38')
  const [runs, setRuns] = useState<RunAttempt[]>([])
  const [ambiguous, setAmbiguous] = useState<AmbiguousPair | null>(null)
  const [lastRequestId, setLastRequestId] = useState<string | null>(null)
  const [status, setStatus] = useState('')

  function saveNormal() {
    if (!value.trim()) return setStatus(t('Enter a valid reading.', 'ትክክለኛ ንባብ ያስገቡ።'))
    const reqId = crypto.randomUUID()
    const entry: RunAttempt = {
      id: crypto.randomUUID(),
      request_id: reqId,
      order: runs.length + 1,
      athlete,
      value: `${value.trim()} s`,
      source: 'Coach Phone A',
      recorded_at: '09:14:02 UTC',
      kind: 'single',
    }
    setRuns(list => [...list, entry])
    setLastRequestId(reqId)
    setStatus(t('Attempt saved directly. No disambiguation needed for an unambiguous save.', 'ሙከራው በቀጥታ ተቀምጧል። ለግልጽ ምዝገባ ማጣሪያ አያስፈልግም።'))
    if (api && orgId) {
      void api.rpc('attempt_capture_command', {
        payload: { operation: 'record_capture', organization_id: orgId, event_id: eventId, athlete, value: entry.value, request_id: reqId }
      }).then(() => {})
    }
  }

  function triggerAmbiguous() {
    setAmbiguous({
      request_id: crypto.randomUUID(),
      athlete,
      first: { source: 'Coach Phone A', time: '09:15:10 UTC', value: `${value.trim() || '3.38'} s` },
      second: { source: 'Coach Phone B', time: '09:15:12 UTC', value: `${value.trim() || '3.38'} s` },
    })
    setStatus(t('Ambiguous save detected from two devices. Choose Same run or Separate runs.', 'ከሁለት መሣሪያዎች አሻሚ ምዝገባ ተገኝቷል። ተመሳሳይ ሩጫ ወይም የተለያዩ ሩጫዎች የሚለውን ይምረጡ።'))
  }

  function resolve(choice: 'same' | 'separate') {
    if (!ambiguous) return
    if (choice === 'same') {
      const entry: RunAttempt = {
        id: crypto.randomUUID(),
        request_id: ambiguous.request_id,
        order: runs.length + 1,
        athlete: ambiguous.athlete,
        value: ambiguous.first.value,
        source: `${ambiguous.first.source} + ${ambiguous.second.source}`,
        recorded_at: ambiguous.first.time,
        kind: 'agreed_same_run',
      }
      setRuns(list => [...list, entry])
      setLastRequestId(ambiguous.request_id)
      setAmbiguous(null)
      setStatus(t('Confirmed as one agreed physical run.', 'እንደ አንድ የተስማሙበት ሩጫ ተረጋግጧል።'))
    } else {
      const r1: RunAttempt = {
        id: crypto.randomUUID(),
        request_id: `${ambiguous.request_id}:1`,
        order: runs.length + 1,
        athlete: ambiguous.athlete,
        value: ambiguous.first.value,
        source: ambiguous.first.source,
        recorded_at: ambiguous.first.time,
        kind: 'separate_ordered',
      }
      const r2: RunAttempt = {
        id: crypto.randomUUID(),
        request_id: `${ambiguous.request_id}:2`,
        order: runs.length + 2,
        athlete: ambiguous.athlete,
        value: ambiguous.second.value,
        source: ambiguous.second.source,
        recorded_at: ambiguous.second.time,
        kind: 'separate_ordered',
      }
      setRuns(list => [...list, r1, r2])
      setLastRequestId(r2.request_id)
      setAmbiguous(null)
      setStatus(t('Recorded as two separate physical runs in chronological performance order.', 'በጊዜ ቅደም ተከተል እንደ ሁለት የተለያዩ ሩጫዎች ተመዝግበዋል።'))
    }
    if (api && orgId) {
      void api.rpc('attempt_capture_command', {
        payload: { operation: 'resolve_collision', organization_id: orgId, event_id: eventId, resolution: choice, request_id: ambiguous.request_id }
      }).then(() => {})
    }
  }

  function retryLast() {
    if (!lastRequestId) return
    if (api && orgId) {
      void api.rpc('attempt_capture_command', {
        payload: { operation: 'record_capture', organization_id: orgId, event_id: eventId, request_id: lastRequestId }
      }).then(() => {})
    }
    if (runs.some(r => r.request_id === lastRequestId)) {
      setStatus(t('Retry acknowledged with same request ID — no duplicate attempt created.', 'እንደገና መሞከር በተመሳሳይ መለያ ተረጋግጧል — ድግግሞሽ ሙከራ አልተፈጠረም።'))
    }
  }

  return <div className="split-layout">
    <section className="panel">
      <div className="row-card-head">
        <h2>{t('Station entry and physical runs', 'የጣቢያ ምዝገባ እና ሩጫዎች')}</h2>
        <span className="pill"><Timer aria-hidden="true"/> 20m Linear Sprint (s)</span>
      </div>
      <p>{t('One physical run produces one agreed result. Separate runs stay distinct in performance order, even with equal times. Disambiguation appears only for ambiguous saves.', 'አንድ ሩጫ አንድ የተስማሙበት ውጤት ያመጣል። የተለያዩ ሩጫዎች ተመሳሳይ ጊዜ ቢኖራቸውም በቅደም ተከተል ይቀመጣሉ። ማጣሪያ የሚታየው ለአሻሚ ምዝገባ ብቻ ነው።')}</p>

      <div className="setup-step">
        <div className="org-grid">
          <label>{t('Athlete', 'አትሌት')}
            <select aria-label={t('Run athlete', 'አትሌት')} value={athlete} onChange={e => setAthlete(e.target.value)}>
              <option>Samuel Tadesse Girma</option>
              <option>Abebe Tilahun Kebede</option>
            </select>
          </label>
          <label>{t('20m sprint reading (s)', 'የ20ሜ ሩጫ ንባብ (ሰ)')}
            <input value={value} onChange={e => setValue(e.target.value)}/>
          </label>
        </div>
        <div className="actions">
          <button type="button" className="primary" onClick={saveNormal}>
            <CheckCircle2 aria-hidden="true"/>{t('Save attempt', 'ሙከራ አስቀምጥ')}
          </button>
          <button type="button" className="secondary" onClick={triggerAmbiguous}>
            <AlertTriangle aria-hidden="true"/>{t('Simulate concurrent device save', 'የሁለት መሣሪያ አሻሚ ምዝገባ ሞክር')}
          </button>
          {lastRequestId && (
            <button type="button" className="secondary" onClick={retryLast}>
              {t('Retry last submission', 'የመጨረሻውን ምዝገባ እንደገና ሞክር')}
            </button>
          )}
        </div>
      </div>

      {ambiguous && (
        <div className="setup-step">
          <h3><AlertTriangle aria-hidden="true"/> {t('Ambiguous save — confirm physical runs', 'አሻሚ ምዝገባ — ሩጫዎችን ያረጋግጡ')}</h3>
          <div className="row-card">
            <p><strong>{ambiguous.first.source}</strong> · {ambiguous.first.time} · <strong>{ambiguous.first.value}</strong></p>
            <p><strong>{ambiguous.second.source}</strong> · {ambiguous.second.time} · <strong>{ambiguous.second.value}</strong></p>
          </div>
          <div className="actions">
            <button type="button" className="primary" onClick={() => resolve('same')}>
              <GitMerge aria-hidden="true"/>{t('Same run', 'ተመሳሳይ ሩጫ')}
            </button>
            <button type="button" className="secondary" onClick={() => resolve('separate')}>
              <ListOrdered aria-hidden="true"/>{t('Separate runs', 'የተለያዩ ሩጫዎች')}
            </button>
          </div>
        </div>
      )}

      <p role="status">{status}</p>
    </section>

    <section className="panel">
      <div className="row-card-head">
        <h2>{t('Recorded attempts in order', 'በቅደም ተከተል የተመዘገቡ ሙከራዎች')}</h2>
        <span className="pill">{runs.length}</span>
      </div>
      {!runs.length && <p>{t('No attempts saved at this station yet.', 'በዚህ ጣቢያ ገና ምንም ሙከራ አልተቀመጠም።')}</p>}
      {runs.map(r => (
        <article className="row-card" key={r.id}>
          <div className="row-card-head">
            <strong>#{r.order} · {r.athlete} · {r.value}</strong>
            <span className="pill">{r.kind === 'agreed_same_run' ? t('Agreed same run', 'የተስማሙበት ሩጫ') : r.kind === 'separate_ordered' ? t('Separate run', 'የተለየ ሩጫ') : t('Direct save', 'ቀጥታ ምዝገባ')}</span>
          </div>
          <p>{r.source} · {r.recorded_at}</p>
        </article>
      ))}
    </section>
  </div>
}
