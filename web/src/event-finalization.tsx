import { useEffect, useMemo, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { AlertTriangle, CheckCircle2, Clock, Lock, ShieldAlert, ShieldCheck } from 'lucide-react'
import { actionLabel, humanizeError, statusLabel, tr } from './i18n'
import { isId } from './workspace'
import type { AthleteAttendance, FinalizedResultSummary, LateReviewSummary, PinnedProtocolInfo, StationPlan } from './assessment-events'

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

function buildInitialStations(serverStations?: StationPlan[]): StationStatus[] {
  if (serverStations && serverStations.length > 0) {
    return serverStations.map(s => ({
      id: s.id,
      name: s.name,
      coach: s.coach,
      state: s.confirmed ? 'confirmed' : 'synced',
    }))
  }
  return [
    { id: '60000000-0000-4000-8000-000000000501', name: '20m Linear Sprint', coach: 'Coach Dawit', state: 'synced' },
    { id: '60000000-0000-4000-8000-000000000502', name: 'Standing Broad Jump', coach: 'Coach Sara', state: 'conflict', conflictNote: 'Unsynced draft value 2.12 m preserved alongside server 2.08 m.' },
  ]
}

export default function EventFinalization({
  api,
  orgId,
  eventId,
  eventTitle,
  roster,
  serverStations,
  serverLateReviews,
  serverResults,
  canFinalize,
  initialFinalizedAt,
  cycleTitle,
  pinnedProtocol,
  onFinalized,
  am,
}: {
  api?: SupabaseClient
  orgId?: string
  eventId?: string
  eventTitle?: string
  roster?: AthleteAttendance[]
  serverStations?: StationPlan[]
  serverLateReviews?: LateReviewSummary[]
  serverResults?: FinalizedResultSummary[]
  canFinalize: boolean
  initialFinalizedAt?: string | null
  cycleTitle?: string
  pinnedProtocol?: PinnedProtocolInfo | null
  onFinalized?: (receipt: { finalizedAt: string; receiptId?: string; override?: string }) => void
  am: boolean
}) {
  const t = tr(am)
  const correctionTargets = useMemo(() => {
    if (serverResults && serverResults.length > 0) {
      return serverResults
        .filter(r => isId(r.result_id))
        .map(r => ({
          resultId: r.result_id,
          label: `${r.athlete} · ${r.protocol}${r.value ? ` (${r.value})` : ''}`,
          athlete: r.athlete,
        }))
    }
    if (api) {
      // Never substitute enrolment_id, athlete_id, or hardcoded UUIDs for authoritative server result_ids.
      return []
    }
    if (roster && roster.length > 0) {
      return roster
        .filter(r => r.resultId && isId(r.resultId))
        .map(r => ({
          resultId: r.resultId as string,
          label: r.name,
          athlete: r.name,
        }))
    }
    return []
  }, [api, serverResults, roster])

  const [stations, setStations] = useState<StationStatus[]>(() => buildInitialStations(serverStations))
  const [late, setLate] = useState<LateSubmission[]>(() =>
    serverLateReviews && serverLateReviews.length > 0
      ? serverLateReviews.filter(l => isId(l.late_review_id)).map(l => ({
          id: l.late_review_id,
          athlete: l.athlete,
          station: l.station,
          value: l.value,
          state: l.status,
        }))
      : []
  )
  const [lateReasons, setLateReasons] = useState<Record<string, string>>({})
  const [overrideReason, setOverrideReason] = useState('')
  const [finalized, setFinalized] = useState<{ at: string; override?: string; officialHash: string } | null>(() =>
    initialFinalizedAt
      ? { at: initialFinalizedAt, officialHash: 'OFFICIAL-V1-LOCKED' }
      : null
  )
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [alertMsg, setAlertMsg] = useState('')
  const [corrTargetId, setCorrTargetId] = useState(() => correctionTargets[0]?.resultId ?? '')
  const [corrValue, setCorrValue] = useState('')
  const [corrReason, setCorrReason] = useState('')
  const [corrections, setCorrections] = useState<CorrectionRecord[]>([])

  useEffect(() => {
    if (correctionTargets.length > 0 && !correctionTargets.some(c => c.resultId === corrTargetId)) {
      setCorrTargetId(correctionTargets[0].resultId)
    }
  }, [correctionTargets, corrTargetId])

  useEffect(() => {
    if (serverLateReviews && serverLateReviews.length > 0) {
      setLate(serverLateReviews.map(l => ({
        id: l.late_review_id,
        athlete: l.athlete,
        station: l.station,
        value: l.value,
        state: l.status,
      })))
    }
  }, [serverLateReviews])

  useEffect(() => {
    if (initialFinalizedAt && !finalized) {
      setFinalized({ at: initialFinalizedAt, officialHash: 'OFFICIAL-V1-LOCKED' })
    }
  }, [initialFinalizedAt, finalized])

  const unconfirmed = stations.filter(s => s.state !== 'confirmed')

  function resolveConflict(id: string) {
    if (!canFinalize || finalized) return
    setStations(list => list.map(s => s.id === id ? { ...s, state: 'synced', conflictNote: undefined } : s))
    setStatus(t('Conflict resolved with unsaved input preserved. Station is now synced and ready to confirm.', 'ግጭቱ ያልተቀመጠው ግብዓት ተጠብቆ ተፈቷል። ጣቢያው አሁን ተመሳስሎ ለማረጋገጥ ዝግጁ ነው።'))
  }

  async function confirmStation(id: string) {
    if (!canFinalize || finalized) return
    setAlertMsg('')
    setBusy(true)
    try {
      if (api && orgId) {
        const res = await api.rpc('event_finalization_command', {
          payload: {
            operation: 'confirm_station',
            organization_id: orgId,
            event_id: eventId,
            station_id: id,
            event_protocol_id: id,
            request_id: crypto.randomUUID(),
          }
        })
        if (res.error) {
          setAlertMsg(humanizeError(res.error, am, t('Could not confirm station on server.', 'ጣቢያውን በአገልጋዩ ላይ ማረጋገጥ አልተቻለም።')))
          return
        }
      }
      setStations(list => list.map(s => s.id === id && s.state === 'synced' ? { ...s, state: 'confirmed' } : s))
      setStatus(t('Station confirmed.', 'ጣቢያው ተረጋግጧል።'))
    } finally {
      setBusy(false)
    }
  }

  async function decideLate(id: string, next: 'accepted' | 'rejected') {
    if (!canFinalize) return
    setAlertMsg('')
    const reviewReason = (lateReasons[id] ?? '').trim()
    if (!reviewReason) {
      setAlertMsg(t('Enter a review reason before deciding a late submission.', 'ዘግይቶ የገባውን ምዝገባ ከመወሰንዎ በፊት የግምገማ ምክንያት ያስገቡ።'))
      return
    }
    setBusy(true)
    try {
      if (api && orgId) {
        if (!isId(id)) {
          setAlertMsg(t('Missing server late-review identifier. Refresh the event and retry.', 'የአገልጋይ የዘገየ ግምገማ መለያ ይጎድላል። ክስተቱን አድሰው እንደገና ይሞክሩ።'))
          return
        }
        const res = await api.rpc('event_finalization_command', {
          payload: {
            operation: 'review_late_sync',
            organization_id: orgId,
            event_id: eventId,
            late_review_id: id,
            decision: next,
            reason: reviewReason,
            request_id: crypto.randomUUID(),
          }
        })
        if (res.error) {
          setAlertMsg(humanizeError(res.error, am, t('Could not record late-entry decision.', 'የዘገየ ምዝገባ ውሳኔን ማስቀመጥ አልተቻለም።')))
          return
        }
      }
      setLate(list => list.map(l => l.id === id ? { ...l, state: next } : l))
      setStatus(next === 'accepted'
        ? t('Late entry accepted into review record.', 'ዘግይቶ የገባው ምዝገባ ተቀባይነት አግኝቷል።')
        : t('Late entry rejected; official results unchanged.', 'ዘግይቶ የገባው ምዝገባ ውድቅ ተደርጓል፤ ኦፊሴላዊ ውጤቶች አልተቀየሩም።'))
    } finally {
      setBusy(false)
    }
  }

  async function finalize(useOverride: boolean) {
    setAlertMsg('')
    if (!canFinalize) {
      return setStatus(t('Only an authorized lead with finalization permission can finalize.', 'የማጠናቀቅ ፈቃድ ያለው የተፈቀደ መሪ ብቻ ማጠናቀቅ ይችላል።'))
    }
    if (useOverride && !overrideReason.trim()) {
      return setStatus(t('Provide a reason before finalizing with unconfirmed stations.', 'ያልተረጋገጡ ጣቢያዎች እያሉ ከማጠናቀቅዎ በፊት ምክንያት ያስገቡ።'))
    }
    if (!useOverride && unconfirmed.length > 0) {
      return setStatus(t('Confirm all stations or use reasoned override.', 'ሁሉንም ጣቢያዎች ያረጋግጡ ወይም በምክንያት ማለፍን ይጠቀሙ።'))
    }
    setBusy(true)
    try {
      let receiptId: string | undefined
      if (api && orgId) {
        const res = await api.rpc('event_finalization_command', {
          payload: {
            operation: 'finalize_event',
            organization_id: orgId,
            event_id: eventId,
            override_unconfirmed: useOverride,
            override_reason: useOverride ? overrideReason.trim() : null,
            request_id: crypto.randomUUID(),
          }
        })
        if (res.error) {
          setAlertMsg(humanizeError(res.error, am, t('Finalization rejected by server. Verify finalization permission and station status.', 'ማጠናቀቅ በአገልጋዩ ውድቅ ተደርጓል። የማጠናቀቅ ፈቃድን እና የጣቢያ ሁኔታን ያረጋግጡ።')))
          return
        }
        if (res.data && typeof res.data === 'object' && typeof (res.data as { receipt_id?: unknown }).receipt_id === 'string') {
          receiptId = (res.data as { receipt_id: string }).receipt_id
        }
      }
      const at = new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
      const overrideSummary = useOverride ? `${unconfirmed.map(u => u.name).join(', ')} — ${overrideReason.trim()}` : undefined
      setFinalized({
        at,
        override: overrideSummary,
        officialHash: receiptId ? `OFFICIAL-V1-LOCKED · ${receiptId.slice(0, 8).toUpperCase()}` : 'OFFICIAL-V1-LOCKED',
      })
      onFinalized?.({ finalizedAt: at, receiptId, override: overrideSummary })
      setStatus(useOverride
        ? t('Event finalized with reasoned override. Official results locked.', 'ክስተቱ በምክንያት ማለፍ ተጠናቋል። ኦፊሴላዊ ውጤቶች ተቆልፈዋል።')
        : t('Event finalized. Official results locked.', 'ክስተቱ ተጠናቋል። ኦፊሴላዊ ውጤቶች ተቆልፈዋል።'))
    } finally {
      setBusy(false)
    }
  }

  async function submitCorrection() {
    if (!canFinalize) return
    setAlertMsg('')
    const trimmedVal = corrValue.trim()
    const trimmedReason = corrReason.trim()
    if (!trimmedVal || !trimmedReason) {
      setAlertMsg(t('Enter both the corrected numeric value and an audit reason.', 'የተስተካከለውን ቁጥራዊ ዋጋ እና የኦዲት ምክንያት ያስገቡ።'))
      return
    }
    const numericVal = /^-?\d+(\.\d+)?$/.test(trimmedVal) ? Number(trimmedVal) : Number.NaN
    if (!Number.isFinite(numericVal)) {
      setAlertMsg(t('Enter a plain numeric corrected value (for example 3.35).', 'ትክክለኛ ቁጥራዊ ዋጋ ያስገቡ (ለምሳሌ 3.35)።'))
      return
    }
    const selectedTarget = correctionTargets.find(c => c.resultId === corrTargetId) ?? correctionTargets[0]
    const reqId = crypto.randomUUID()
    setBusy(true)
    try {
      if (api && orgId) {
        if (!selectedTarget || !isId(selectedTarget.resultId)) {
          setAlertMsg(t('Select a finalized result with a valid server identifier before requesting a correction.', 'ማስተካከያ ከመጠየቅዎ በፊት ትክክለኛ የአገልጋይ መለያ ያለው የተጠናቀቀ ውጤት ይምረጡ።'))
          return
        }
        const res = await api.rpc('event_finalization_command', {
          payload: {
            operation: 'request_correction',
            organization_id: orgId,
            event_id: eventId,
            result_id: selectedTarget.resultId,
            new_value: numericVal,
            reason: trimmedReason,
            request_id: reqId,
          }
        })
        if (res.error) {
          setAlertMsg(humanizeError(res.error, am, t('Could not submit result correction request.', 'የውጤት ማስተካከያ ጥያቄውን ማቅረብ አልተቻለም።')))
          return
        }
      }
      setCorrections(list => [{
        id: reqId,
        athlete: selectedTarget?.athlete ?? 'Athlete',
        newValue: String(numericVal),
        reason: trimmedReason,
        state: 'pending_second_approval',
      }, ...list])
      setCorrValue('')
      setCorrReason('')
      setStatus(t('Correction submitted for independent second approval. Original finalized result remains preserved.', 'ማስተካከያው ለሁለተኛ ገለልተኛ ማጽደቂያ ቀርቧል። የመጀመሪያው የተጠናቀቀ ውጤት እንደተጠበቀ ይቆያል።'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="stack-col">
      {!canFinalize && (
        <div className="callout" role="status" style={{ marginTop: 0 }}>
          <Lock aria-hidden="true" />{' '}
          {am
            ? `የሚነበብ ብቻ ግምገማ። የጣቢያ ሁኔታዎችን፣ ዘግይተው የገቡ ምዝገባዎችን እና የማጠናቀቂያ ደረሰኝን እዚህ መመልከት ይችላሉ። ክስተቶችን ለማጠናቀቅ ወይም ማስተካከያዎችን ለማቅረብ «${actionLabel('finalize', true)}» ፈቃድ ያስፈልጋል።`
            : `Read-only review. You can inspect station confirmations, late submissions, and the official receipt here. Locking results or submitting corrections requires the "${actionLabel('finalize', false)}" permission.`}
        </div>
      )}

      <section className="panel">
        <div className="row-card-head">
          <h2>{t('Station confirmations and conflicts', 'የጣቢያ ማረጋገጫዎች እና ግጭቶች')}</h2>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.375rem', flexWrap: 'wrap' }}>
            {!canFinalize && <span className="pill">{t('Read-only', 'የሚነበብ ብቻ')}</span>}
            <span className={finalized ? 'pill pill-accent' : 'pill'}>
              {finalized
                ? <><Lock aria-hidden="true" /> {statusLabel('finalized', am)}</>
                : `${unconfirmed.length} ${t('outstanding', 'ቀሪ')}`}
            </span>
          </div>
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
                {st.state === 'confirmed'
                  ? t('Confirmed', 'ተረጋግጧል')
                  : st.state === 'synced'
                    ? t('Synced (not confirmed)', 'ተመሳስሏል (አልተረጋገጠም)')
                    : statusLabel('conflict', am)}
              </span>
            </div>
            {st.conflictNote && <div className="callout"><AlertTriangle aria-hidden="true" /> {st.conflictNote}</div>}
            {!finalized && canFinalize && (
              <div className="actions">
                {st.state === 'conflict' && (
                  <button type="button" className="secondary" style={{ minHeight: 44 }} disabled={busy} onClick={() => resolveConflict(st.id)}>
                    {t('Resolve conflict', 'ግጭት ፍታ')}
                  </button>
                )}
                {st.state === 'synced' && (
                  <button type="button" className="primary" style={{ minHeight: 44 }} disabled={busy} onClick={() => { void confirmStation(st.id) }}>
                    <CheckCircle2 aria-hidden="true" />{t('Confirm station', 'ጣቢያ አረጋግጥ')}
                  </button>
                )}
              </div>
            )}
          </article>
        ))}

        <div className="setup-step">
          <h3><Clock aria-hidden="true" /> {t('Late submissions', 'ዘግይተው የገቡ ምዝገባዎች')}</h3>
          {late.length === 0 ? (
            <p role="status">{t('No pending late submissions returned for this event.', 'ለዚህ ክስተት በመጠባበቅ ላይ ያሉ የዘገዩ ምዝገባዎች የሉም።')}</p>
          ) : late.map(item => (
            <div className="row-card" key={item.id}>
              <div className="row-card-head">
                <strong>{item.athlete} · {item.station} ({item.value})</strong>
                <span className="pill">
                  {statusLabel(item.state, am)}
                </span>
              </div>
              {item.state === 'pending_review' && canFinalize && (
                <>
                  <label style={{ marginTop: '0.5rem' }}>
                    {t('Late review reason', 'የዘገየ ግምገማ ምክንያት')}
                    <input
                      value={lateReasons[item.id] ?? ''}
                      onChange={e => setLateReasons(prev => ({ ...prev, [item.id]: e.target.value }))}
                      placeholder={t('Verified against station paper backup', 'ከጣቢያ ወረቀት መዝገብ ጋር ተረጋግጧል')}
                    />
                  </label>
                  <div className="actions">
                    <button type="button" className="secondary" style={{ minHeight: 44 }} disabled={busy} onClick={() => { void decideLate(item.id, 'accepted') }}>
                      {t('Accept late entry', 'ዘግይቶ የገባውን ተቀበል')}
                    </button>
                    <button type="button" className="secondary" style={{ minHeight: 44 }} disabled={busy} onClick={() => { void decideLate(item.id, 'rejected') }}>
                      {t('Reject late entry', 'ዘግይቶ የገባውን ውድቅ አድርግ')}
                    </button>
                  </div>
                </>
              )}
            </div>
          ))}
        </div>
      </section>

      <section className="panel">
        <div className="row-card-head">
          <h2>{t('Review, finalization & receipt', 'ግምገማ፣ ማጠናቀቂያ እና ደረሰኝ')}</h2>
          {eventTitle && <span className="pill">{eventTitle}</span>}
        </div>
        {!finalized ? (
          <>
            {unconfirmed.length > 0 && (
              <div className="callout">
                <ShieldAlert aria-hidden="true" /> {t('Outstanding unconfirmed stations:', 'ያልተረጋገጡ ቀሪ ጣቢያዎች፡')} <strong>{unconfirmed.map(u => u.name).join(', ')}</strong>
              </div>
            )}
            <div className="setup-step">
              {!canFinalize ? (
                <p role="status" style={{ margin: 0 }}>
                  {t(
                    'Only an authorized lead with Finalize official results permission can lock this event.',
                    'ይህን ክስተት መቆለፍ የሚችለው የኦፊሴላዊ ውጤቶች ማጠናቀቅ ፈቃድ ያለው የተፈቀደ መሪ ብቻ ነው።'
                  )}
                </p>
              ) : (
                <>
                  {unconfirmed.length > 0 && (
                    <label>{t('Override reason (required for unconfirmed stations)', 'የማለፍ ምክንያት (ላልተረጋገጡ ጣቢያዎች አስፈላጊ)')}
                      <input
                        value={overrideReason}
                        onChange={e => setOverrideReason(e.target.value)}
                        placeholder={t('Coach phone battery died after full sync', 'ሙሉ ማመሳሰል ከተደረገ በኋላ የአሰልጣኙ ስልክ ጠፍቷል')}
                      />
                    </label>
                  )}
                  <div className="actions">
                    {unconfirmed.length === 0 ? (
                      <button type="button" className="primary" style={{ minHeight: 44 }} disabled={busy} onClick={() => { void finalize(false) }}>
                        <Lock aria-hidden="true" />{t('Finalize event', 'ክስተቱን አጠናቅቅ')}
                      </button>
                    ) : (
                      <button type="button" className="primary" style={{ minHeight: 44 }} disabled={busy} onClick={() => { void finalize(true) }}>
                        <ShieldAlert aria-hidden="true" />{t('Finalize with reasoned override', 'በምክንያት ማለፍ አጠናቅቅ')}
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          </>
        ) : (
          <div className="setup-step">
            <div className="callout" style={{ marginTop: 0 }}>
              <Lock aria-hidden="true" /> {t('Official results locked at', 'ኦፊሴላዊ ውጤቶች የተቆለፉበት ጊዜ')} <strong>{finalized.at}</strong> ({finalized.officialHash}).
            </div>
            {finalized.override && <p><strong>{t('Recorded override', 'የተመዘገበ ማለፍ')}:</strong> {finalized.override}</p>}

            {canFinalize && (
              <div className="setup-step" style={{ marginTop: '1rem' }}>
                <h3>{t('Audited result correction', 'የኦዲት የውጤት ማስተካከያ')}</h3>
                <p>{t('Original finalized values stay preserved. Corrections require an audit reason and independent second approval.', 'የመጀመሪያው የተጠናቀቀ ውጤት እንደተጠበቀ ይቆያል። ማስተካከያዎች የኦዲት ምክንያት እና ሁለተኛ ገለልተኛ ማጽደቂያ ይፈልጋሉ።')}</p>
                {correctionTargets.length === 0 ? (
                  <p role="status">
                    {t(
                      'No authoritative finalized result IDs are available for this event yet. Reload finalized results before submitting a correction.',
                      'ለዚህ ክስተት የተረጋገጡ የውጤት መለያዎች ገና አልተመለሱም። ማስተካከያ ከማቅረብዎ በፊት የተጠናቀቁ ውጤቶችን ያድሱ።'
                    )}
                  </p>
                ) : (
                  <>
                    <div className="org-grid">
                      <label>{t('Athlete', 'አትሌት')}
                        <select aria-label={t('Correction athlete', 'የማስተካከያ አትሌት')} value={corrTargetId} onChange={e => setCorrTargetId(e.target.value)}>
                          {correctionTargets.map(target => <option key={target.resultId} value={target.resultId}>{target.label}</option>)}
                        </select>
                      </label>
                      <label>{t('Corrected value', 'የተስተካከለ ዋጋ')}
                        <input type="number" step="any" value={corrValue} onChange={e => setCorrValue(e.target.value)} placeholder="3.35" />
                      </label>
                    </div>
                    <label>{t('Correction reason', 'የማስተካከያ ምክንያት')}
                      <input
                        value={corrReason}
                        onChange={e => setCorrReason(e.target.value)}
                        placeholder={t('Gate calibration offset verified on video', 'የበር መለኪያ ልዩነት በቪዲዮ ተረጋግጧል')}
                      />
                    </label>
                    <div className="actions">
                      <button type="button" className="secondary" style={{ minHeight: 44 }} disabled={busy} onClick={() => { void submitCorrection() }}>
                        {t('Submit correction request', 'የማስተካከያ ጥያቄ አቅርብ')}
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}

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
        {alertMsg && <p role="alert">{alertMsg}</p>}
        {status && <p role="status">{status}</p>}
      </section>
    </div>
  )
}
