import { useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { AlertTriangle, CheckCircle2, Clock, Lock, ShieldAlert, ShieldCheck } from 'lucide-react'
import { tr } from './i18n'
import type { PinnedProtocolInfo } from './assessment-events'

interface StationStatus {
  id: string
  name: string
  coach: string
  state: 'conflict' | 'synced' | 'confirmed'
  conflictNote?: string
}

interface LateSubmission {
  id: string
  athlete: string
  station: string
  value: string
  state: 'pending_review' | 'accepted' | 'rejected'
}

interface CorrectionRecord {
  id: string
  athlete: string
  newValue: string
  reason: string
  state: 'pending_second_approval' | 'approved'
}

export default function EventFinalization({
  api,
  orgId,
  eventId,
  canFinalize,
  cycleTitle,
  pinnedProtocol,
  am,
}: {
  api?: SupabaseClient
  orgId?: string
  eventId?: string
  canFinalize: boolean
  cycleTitle?: string
  pinnedProtocol?: PinnedProtocolInfo | null
  am: boolean
}) {
  const t = tr(am)
  const [stations, setStations] = useState<StationStatus[]>([
    { id: 's1', name: '20m Linear Sprint', coach: 'Coach Dawit', state: 'synced' },
    { id: 's2', name: 'Standing Broad Jump', coach: 'Coach Sara', state: 'conflict', conflictNote: 'Unsynced draft value 2.12 m preserved alongside server 2.08 m.' },
  ])
  const [late, setLate] = useState<LateSubmission[]>([
    { id: 'l1', athlete: 'Abebe Tilahun Kebede', station: '20m Linear Sprint', value: '3.41 s', state: 'pending_review' }
  ])
  const [overrideReason, setOverrideReason] = useState('')
  const [finalized, setFinalized] = useState<{ at: string; override?: string; officialHash: string } | null>(null)
  const [reconnects, setReconnects] = useState(0)
  const [status, setStatus] = useState('')
  const [alertMsg, setAlertMsg] = useState('')
  const [corrAthlete, setCorrAthlete] = useState('Samuel Tadesse Girma')
  const [corrValue, setCorrValue] = useState('')
  const [corrReason, setCorrReason] = useState('')
  const [corrections, setCorrections] = useState<CorrectionRecord[]>([])

  const unconfirmed = stations.filter(s => s.state !== 'confirmed')

  function resolveConflict(id: string) {
    setStations(list => list.map(s => s.id === id ? { ...s, state: 'synced', conflictNote: undefined } : s))
    setStatus(t('Conflict resolved with unsaved input preserved. Station is now synced and ready to confirm.', 'ግጭቱ ያልተቀመጠው ግብዓት ተጠብቆ ተፈቷል። ጣቢያው አሁን ተመሳስሎ ለማረጋገጥ ዝግጁ ነው።'))
  }

  async function confirmStation(id: string) {
    setAlertMsg('')
    if (api && orgId) {
      const res = await api.rpc('event_finalization_command', {
        payload: { operation: 'confirm_station', organization_id: orgId, event_id: eventId, station_id: id, request_id: crypto.randomUUID() }
      })
      if (res.error) {
        setAlertMsg(t('Could not confirm station on server.', 'ጣቢያውን በአገልጋዩ ላይ ማረጋገጥ አልተቻለም።'))
        return
      }
    }
    setStations(list => list.map(s => s.id === id && s.state === 'synced' ? { ...s, state: 'confirmed' } : s))
    setStatus(t('Station confirmed.', 'ጣቢያው ተረጋግጧል።'))
  }

  async function decideLate(id: string, next: 'accepted' | 'rejected') {
    setAlertMsg('')
    if (api && orgId) {
      const res = await api.rpc('event_finalization_command', {
        payload: { operation: 'review_late_sync', organization_id: orgId, event_id: eventId, submission_id: id, decision: next, request_id: crypto.randomUUID() }
      })
      if (res.error) {
        setAlertMsg(t('Could not record late-entry decision.', 'የዘገየ ምዝገባ ውሳኔን ማስቀመጥ አልተቻለም።'))
        return
      }
    }
    setLate(list => list.map(l => l.id === id ? { ...l, state: next } : l))
    setStatus(next === 'accepted'
      ? t('Late entry accepted into review record.', 'ዘግይቶ የገባው ምዝገባ ተቀባይነት አግኝቷል።')
      : t('Late entry rejected; official results unchanged.', 'ዘግይቶ የገባው ምዝገባ ውድቅ ተደርጓል፤ ኦፊሴላዊ ውጤቶች አልተቀየሩም።'))
  }

  async function finalize(useOverride: boolean) {
    setAlertMsg('')
    if (!canFinalize) return setStatus(t('Only an authorized lead with finalization permission can finalize.', 'የማጠናቀቅ ፈቃድ ያለው የተፈቀደ መሪ ብቻ ማጠናቀቅ ይችላል።'))
    if (useOverride && !overrideReason.trim()) {
      return setStatus(t('Provide a reason before finalizing with unconfirmed stations.', 'ያልተረጋገጡ ጣቢያዎች እያሉ ከማጠናቀቅዎ በፊት ምክንያት ያስገቡ።'))
    }
    if (!useOverride && unconfirmed.length > 0) {
      return setStatus(t('Confirm all stations or use reasoned override.', 'ሁሉንም ጣቢያዎች ያረጋግጡ ወይም በምክንያት ማለፍን ይጠቀሙ።'))
    }
    if (api && orgId) {
      const res = await api.rpc('event_finalization_command', {
        payload: { operation: 'finalize_event', organization_id: orgId, event_id: eventId, override_reason: useOverride ? overrideReason.trim() : null, request_id: crypto.randomUUID() }
      })
      if (res.error) {
        setAlertMsg(t('Finalization rejected by server. Verify finalization permission and station status.', 'ማጠናቀቅ በአገልጋዩ ውድቅ ተደርጓል። የማጠናቀቅ ፈቃድን እና የጣቢያ ሁኔታን ያረጋግጡ።'))
        return
      }
    }
    const at = new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
    setFinalized({
      at,
      override: useOverride ? `${unconfirmed.map(u => u.name).join(', ')} — ${overrideReason.trim()}` : undefined,
      officialHash: 'OFFICIAL-V1-LOCKED'
    })
    setStatus(useOverride
      ? t('Event finalized with reasoned override. Official results locked.', 'ክስተቱ በምክንያት ማለፍ ተጠናቋል። ኦፊሴላዊ ውጤቶች ተቆልፈዋል።')
      : t('Event finalized. Official results locked.', 'ክስተቱ ተጠናቋል። ኦፊሴላዊ ውጤቶች ተቆልፈዋል።'))
  }

  async function simulateReconnect() {
    setAlertMsg('')
    if (api && orgId) {
      await api.rpc('event_finalization_command', {
        payload: { operation: 'finalize_event', organization_id: orgId, event_id: eventId, idempotent_reconnect: true, request_id: crypto.randomUUID() }
      })
    }
    setReconnects(n => n + 1)
    setStatus(t('Reconnected after finalization — official results remain locked and unchanged.', 'ከተጠናቀቀ በኋላ እንደገና ተገናኝቷል — ኦፊሴላዊ ውጤቶች ተቆልፈው እንዳሉ ይቆያሉ።'))
  }

  async function submitCorrection() {
    setAlertMsg('')
    if (!corrValue.trim() || !corrReason.trim()) {
      setAlertMsg(t('Enter both the corrected value and an audit reason.', 'የተስተካከለውን ዋጋ እና የኦዲት ምክንያት ያስገቡ።'))
      return
    }
    const reqId = crypto.randomUUID()
    if (api && orgId) {
      const res = await api.rpc('event_finalization_command', {
        payload: {
          operation: 'request_correction',
          organization_id: orgId,
          event_id: eventId,
          athlete: corrAthlete,
          corrected_value: corrValue.trim(),
          reason: corrReason.trim(),
          request_id: reqId,
        }
      })
      if (res.error) {
        setAlertMsg(t('Could not submit result correction request.', 'የውጤት ማስተካከያ ጥያቄውን ማቅረብ አልተቻለም።'))
        return
      }
    }
    setCorrections(list => [{
      id: reqId,
      athlete: corrAthlete,
      newValue: corrValue.trim(),
      reason: corrReason.trim(),
      state: 'pending_second_approval',
    }, ...list])
    setCorrValue('')
    setCorrReason('')
    setStatus(t('Correction submitted for independent second approval. Original finalized result remains preserved.', 'ማስተካከያው ለሁለተኛ ገለልተኛ ማጽደቂያ ቀርቧል። የመጀመሪያው የተጠናቀቀ ውጤት እንደተጠበቀ ይቆያል።'))
  }

  return <div className="split-layout">
    <section className="panel">
      <div className="row-card-head">
        <h2>{t('Station confirmations and conflicts', 'የጣቢያ ማረጋገጫዎች እና ግጭቶች')}</h2>
        <span className={finalized ? 'pill pill-accent' : 'pill'}>
          {finalized ? <><Lock aria-hidden="true"/> {t('Finalized', 'ተጠናቋል')}</> : `${unconfirmed.length} ${t('outstanding', 'ቀሪ')}`}
        </span>
      </div>
      {cycleTitle && (
        <div className="callout" style={{ marginBottom: '0.75rem' }}>
          <ShieldCheck aria-hidden="true" />{' '}
          <span>
            <strong>{cycleTitle}</strong>
            {pinnedProtocol ? ` · ${pinnedProtocol.name} v${pinnedProtocol.version_number}` : ''}
          </span>
        </div>
      )}
      <p>{t('Synced is distinct from Confirmed. Resolve conflicts before confirming each station.', 'መመሳሰል ከማረጋገጥ የተለየ ነው። እያንዳንዱን ጣቢያ ከማረጋገጥዎ በፊት ግጭቶችን ይፍቱ።')}</p>

      {stations.map(st => (
        <article className="row-card" key={st.id}>
          <div className="row-card-head">
            <strong>{st.name} · {st.coach}</strong>
            <span className={st.state === 'confirmed' ? 'pill pill-accent' : 'pill'}>
              {st.state === 'confirmed' ? t('Confirmed', 'ተረጋግጧል') : st.state === 'synced' ? t('Synced (not confirmed)', 'ተመሳስሏል (አልተረጋገጠም)') : t('Conflict', 'ግጭት')}
            </span>
          </div>
          {st.conflictNote && <div className="callout"><AlertTriangle aria-hidden="true"/> {st.conflictNote}</div>}
          {!finalized && (
            <div className="actions">
              {st.state === 'conflict' && (
                <button type="button" className="secondary" onClick={() => resolveConflict(st.id)}>
                  {t('Resolve conflict', 'ግጭት ፍታ')}
                </button>
              )}
              {st.state === 'synced' && (
                <button type="button" className="primary" onClick={() => { void confirmStation(st.id) }}>
                  <CheckCircle2 aria-hidden="true"/>{t('Confirm station', 'ጣቢያ አረጋግጥ')}
                </button>
              )}
            </div>
          )}
        </article>
      ))}

      <div className="setup-step">
        <h3><Clock aria-hidden="true"/> {t('Late submissions', 'ዘግይተው የገቡ ምዝገባዎች')}</h3>
        {late.map(item => (
          <div className="row-card" key={item.id}>
            <div className="row-card-head">
              <strong>{item.athlete} · {item.station} ({item.value})</strong>
              <span className="pill">
                {item.state === 'pending_review' ? t('Pending review', 'ግምገማ ይጠብቃል') : item.state === 'accepted' ? t('Accepted', 'ተቀባይነት አግኝቷል') : t('Rejected', 'ውድቅ ተደርጓል')}
              </span>
            </div>
            {item.state === 'pending_review' && canFinalize && (
              <div className="actions">
                <button type="button" className="secondary" onClick={() => { void decideLate(item.id, 'accepted') }}>{t('Accept late entry', 'ዘግይቶ የገባውን ተቀበል')}</button>
                <button type="button" className="secondary" onClick={() => { void decideLate(item.id, 'rejected') }}>{t('Reject late entry', 'ዘግይቶ የገባውን ውድቅ አድርግ')}</button>
              </div>
            )}
          </div>
        ))}
      </div>
    </section>

    <section className="panel">
      <h2>{t('Lead finalization and override', 'የመሪ ማጠናቀቂያ እና ማለፍ')}</h2>
      {!finalized ? <>
        {unconfirmed.length > 0 && (
          <div className="callout">
            <ShieldAlert aria-hidden="true"/> {t('Outstanding unconfirmed stations:', 'ያልተረጋገጡ ቀሪ ጣቢያዎች፡')} <strong>{unconfirmed.map(u => u.name).join(', ')}</strong>
          </div>
        )}
        <div className="setup-step">
          {unconfirmed.length > 0 && canFinalize && (
            <label>{t('Override reason (required for unconfirmed stations)', 'የማለፍ ምክንያት (ላልተረጋገጡ ጣቢያዎች አስፈላጊ)')}
              <input value={overrideReason} onChange={e => setOverrideReason(e.target.value)} placeholder={t('Coach phone battery died after full sync', 'ሙሉ ማመሳሰል ከተደረገ በኋላ የአሰልጣኙ ስልክ ጠፍቷል')}/>
            </label>
          )}
          <div className="actions">
            {unconfirmed.length === 0 ? (
              <button type="button" className="primary" disabled={!canFinalize} onClick={() => { void finalize(false) }}>
                <Lock aria-hidden="true"/>{t('Finalize event', 'ክስተቱን አጠናቅቅ')}
              </button>
            ) : canFinalize ? (
              <button type="button" className="primary" onClick={() => { void finalize(true) }}>
                <ShieldAlert aria-hidden="true"/>{t('Finalize with reasoned override', 'በምክንያት ማለፍ አጠናቅቅ')}
              </button>
            ) : (
              <p>{t('Finalization requires finalization permission.', 'ማጠናቀቅ የማጠናቀቅ ፈቃድ ይጠይቃል።')}</p>
            )}
          </div>
        </div>
      </> : (
        <div className="setup-step">
          <div className="callout">
            <Lock aria-hidden="true"/> {t('Official results locked at', 'ኦፊሴላዊ ውጤቶች የተቆለፉበት ጊዜ')} <strong>{finalized.at}</strong> ({finalized.officialHash}).
          </div>
          {finalized.override && <p><strong>{t('Recorded override', 'የተመዘገበ ማለፍ')}:</strong> {finalized.override}</p>}
          <p>{t('Post-finalization reconnect checks', 'ከተጠናቀቀ በኋላ የተደረጉ የዳግም ግንኙነት ፍተሻዎች')}: <strong>{reconnects}</strong></p>
          <div className="actions">
            <button type="button" className="secondary" onClick={() => { void simulateReconnect() }}>
              {t('Simulate reconnect after finalization', 'ከተጠናቀቀ በኋላ ዳግም ግንኙነት ሞክር')}
            </button>
          </div>

          {canFinalize && (
            <div className="setup-step" style={{ marginTop: '1rem' }}>
              <h3>{t('Audited result correction', 'የኦዲት የውጤት ማስተካከያ')}</h3>
              <p>{t('Original finalized values stay preserved. Corrections require an audit reason and independent second approval.', 'የመጀመሪያው የተጠናቀቀ ውጤት እንደተጠበቀ ይቆያል። ማስተካከያዎች የኦዲት ምክንያት እና ሁለተኛ ገለልተኛ ማጽደቂያ ይፈልጋሉ።')}</p>
              <div className="org-grid">
                <label>{t('Athlete', 'አትሌት')}
                  <select aria-label={t('Correction athlete', 'የማስተካከያ አትሌት')} value={corrAthlete} onChange={e => setCorrAthlete(e.target.value)}>
                    <option>Samuel Tadesse Girma</option>
                    <option>Abebe Tilahun Kebede</option>
                  </select>
                </label>
                <label>{t('Corrected value', 'የተስተካከለ ዋጋ')}
                  <input value={corrValue} onChange={e => setCorrValue(e.target.value)} placeholder="3.35 s"/>
                </label>
              </div>
              <label>{t('Correction reason', 'የማስተካከያ ምክንያት')}
                <input value={corrReason} onChange={e => setCorrReason(e.target.value)} placeholder={t('Gate calibration offset verified on video', 'የበር መለኪያ ልዩነት በቪዲዮ ተረጋግጧል')}/>
              </label>
              <div className="actions">
                <button type="button" className="secondary" onClick={() => { void submitCorrection() }}>
                  {t('Submit correction request', 'የማስተካከያ ጥያቄ አቅርብ')}
                </button>
              </div>
              {corrections.map(c => (
                <div className="row-card" key={c.id}>
                  <div className="row-card-head">
                    <strong>{c.athlete} → {c.newValue}</strong>
                    <span className="pill">{t('Pending second approval', 'ሁለተኛ ማጽደቂያ ይጠብቃል')}</span>
                  </div>
                  <p>{c.reason}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      {alertMsg && <p role="alert">{alertMsg}</p>}
      <p role="status">{status}</p>
    </section>
  </div>
}
