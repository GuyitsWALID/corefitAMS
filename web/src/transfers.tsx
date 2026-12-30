import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { Archive, ArrowLeftRight, CheckCircle2, Clock, RefreshCw } from 'lucide-react'
import { humanizeError, tr } from './i18n'
import { isId } from './workspace'
import type { AthleteRecord } from './athletes'

type TransferKind = 'transfer' | 'additional_enrolment'

interface TransferRequest {
  id: string
  athlete_id: string
  athlete_name: string
  kind: TransferKind
  receiving_org: string
  departing_org: string
  status: 'pending' | 'approved' | 'escalated' | 'declined'
  hours_elapsed: number
  share_development: boolean
  share_feedback: boolean
}

interface VerifiedHistoryRow {
  id: string
  assessment_date: string
  verified_date: string
  test: string
  value: string
  source: string
  method: string
  comparable: boolean
  post_transfer?: boolean
}

function parseTransferRow(raw: unknown, orgName: string): TransferRequest | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const id = String(r.id ?? r.transfer_id ?? '')
  if (!id) return null
  const statusRaw = String(r.status ?? 'pending')
  const status = (['pending', 'approved', 'escalated', 'declined'].includes(statusRaw)
    ? statusRaw
    : 'pending') as TransferRequest['status']
  return {
    id,
    athlete_id: String(r.athlete_id ?? ''),
    athlete_name: String(r.athlete_name ?? 'Athlete'),
    kind: r.kind === 'additional_enrolment' || r.kind === 'add_enrolment' || r.mode === 'add_enrolment'
      ? 'additional_enrolment'
      : 'transfer',
    receiving_org: String(r.receiving_org ?? r.to_organization_name ?? r.to_organization_id ?? r.receiving_organization ?? ''),
    departing_org: String(r.departing_org ?? r.from_organization_name ?? r.from_organization_id ?? r.departing_organization ?? orgName),
    status,
    hours_elapsed: typeof r.hours_elapsed === 'number' ? r.hours_elapsed : (r.escalated_at ? 72 : 0),
    share_development: Boolean(r.share_development),
    share_feedback: Boolean(r.share_feedback),
  }
}

function parseHistoryRows(data: unknown): VerifiedHistoryRow[] {
  if (!data || typeof data !== 'object') return []
  const raw = (data as { results?: unknown[]; history?: unknown[]; rows?: unknown[] }).results
    ?? (data as { history?: unknown[] }).history
    ?? (data as { rows?: unknown[] }).rows
    ?? []
  if (!Array.isArray(raw)) return []
  return raw
    .filter((h): h is Record<string, unknown> => Boolean(h && typeof h === 'object'))
    .map((h, i) => {
      const measured = h.measured_value != null
        ? `${h.measured_value}${typeof h.unit === 'string' && h.unit ? ` ${h.unit}` : ''}`
        : ''
      return {
        id: String(h.result_id ?? h.id ?? `h-${i}`),
        assessment_date: String(h.assessment_date ?? ''),
        verified_date: String(h.verified_date ?? h.verified_at ?? ''),
        test: String(h.test ?? h.protocol_name ?? h.protocol_code ?? ''),
        value: String(h.value ?? measured),
        source: String(h.source ?? h.source_organization ?? h.source_organization_id ?? ''),
        method: String(h.method ?? ''),
        comparable: h.comparable !== false,
        post_transfer: Boolean(h.post_transfer),
      }
    })
    .filter(h => !h.post_transfer)
}

export default function TransfersPanel({ api, orgId, orgName, roster, initialAthleteId, onChanged, am }: {
  api?: SupabaseClient
  account: string
  orgId: string
  orgName: string
  roster: AthleteRecord[]
  initialAthleteId?: string
  onChanged?: () => void
  am: boolean
}) {
  const t = tr(am)
  const [requests, setRequests] = useState<TransferRequest[]>([])
  const [archivedAthletes, setArchivedAthletes] = useState<Array<{ id: string; athlete_name: string; status: string }>>([])
  const [historyByTransfer, setHistoryByTransfer] = useState<Record<string, VerifiedHistoryRow[]>>({})
  const [loading, setLoading] = useState(Boolean(api))
  const [loadError, setLoadError] = useState('')
  const [reloadTick, setReloadTick] = useState(0)
  const [busy, setBusy] = useState(false)

  const [athleteId, setAthleteId] = useState(() => initialAthleteId || roster[0]?.id || '')
  useEffect(() => {
    if (initialAthleteId) setAthleteId(initialAthleteId)
  }, [initialAthleteId])
  const [kind, setKind] = useState<TransferKind>('transfer')
  const [receivingOrgId, setReceivingOrgId] = useState('')
  const [fromEnrolmentOverride, setFromEnrolmentOverride] = useState('')
  const [status, setStatus] = useState('')
  const [errorMsg, setErrorMsg] = useState('')

  const athlete = roster.find(a => a.id === athleteId) ?? roster[0]
  const resolvedFromEnrolmentId = fromEnrolmentOverride.trim() || athlete?.enrolment_id || ''

  useEffect(() => {
    if (!api) return
    let active = true
    setLoading(true)
    setLoadError('')
    void Promise.all([
      api.rpc('transfer_command', { payload: { operation: 'list_transfers', organization_id: orgId } }),
      api.rpc('transfer_command', { payload: { operation: 'list_archived_athletes', organization_id: orgId } }),
    ]).then(([trRes, archRes]) => {
      if (!active) return
      setLoading(false)
      if (trRes.error) {
        setLoadError(t('Could not load transfer requests. Try again.', 'የዝውውር ጥያቄዎችን መጫን አልተቻለም። እንደገና ይሞክሩ።'))
        return
      }
      const raw = trRes.data && typeof trRes.data === 'object'
        ? ((trRes.data as { transfers?: unknown[]; rows?: unknown[] }).transfers
          ?? (trRes.data as { rows?: unknown[] }).rows
          ?? [])
        : []
      const parsed = Array.isArray(raw)
        ? raw.map(item => parseTransferRow(item, orgName)).filter((x): x is TransferRequest => Boolean(x))
        : []
      setRequests(parsed)
      if (archRes.error) {
        setLoadError(humanizeError(archRes.error, am, t('Could not load archived athletes.', 'የተቀመጡ አትሌቶችን መጫን አልተቻለም።')))
      } else if (archRes.data && typeof archRes.data === 'object') {
        const rawArch = (archRes.data as { athletes?: unknown[] }).athletes ?? []
        if (Array.isArray(rawArch)) {
          setArchivedAthletes(rawArch
            .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object'))
            .map(a => ({
              id: String(a.enrolment_id ?? a.athlete_id ?? crypto.randomUUID()),
              athlete_name: [a.given_name, a.father_name, a.grandfather_name].filter(Boolean).join(' ') || String(a.athlete_name ?? 'Athlete'),
              status: String(a.status ?? 'archived'),
            })))
        }
      }
    })
    return () => { active = false }
  }, [api, orgId, orgName, reloadTick])

  if (!athlete) {
    return <section className="panel">
      <h2>{t('Enrolments and transfers', 'ምዝገባዎች እና ዝውውሮች')}</h2>
      <p role="status">{t('Register at least one athlete first to coordinate enrolments or transfers.', 'ምዝገባዎችን ወይም ዝውውሮችን ለማስተባበር መጀመሪያ ቢያንስ አንድ አትሌት ይመዝግቡ።')}</p>
    </section>
  }

  async function createRequest() {
    setErrorMsg('')
    setStatus('')
    const targetOrgId = receivingOrgId.trim()
    if (!isId(targetOrgId)) {
      return setErrorMsg(t('Enter a valid receiving organization UUID.', 'ትክክለኛ የተቀባይ ድርጅት UUID ያስገቡ።'))
    }
    if (kind === 'transfer' && targetOrgId === orgId) {
      return setErrorMsg(t('Receiving organization ID must differ from the departing organization.', 'የተቀባይ ድርጅት መለያ ከሚለቀው ድርጅት የተለየ መሆን አለበት።'))
    }
    if (kind === 'transfer' && api && !isId(resolvedFromEnrolmentId)) {
      return setErrorMsg(t('A valid departing enrolment ID is required for transfers. Refresh the roster or enter the enrolment UUID.', 'ለዝውውር ትክክለኛ የቀድሞ ምዝገባ መለያ ያስፈልጋል። ዝርዝሩን ያድሱ ወይም የምዝገባውን UUID ያስገቡ።'))
    }
    let transferId: string = crypto.randomUUID()
    if (api) {
      setBusy(true)
      try {
        const res = await api.rpc('transfer_command', {
          payload: {
            operation: 'request_transfer',
            request_id: crypto.randomUUID(),
            athlete_id: athlete.id,
            to_organization_id: targetOrgId,
            ...(kind === 'transfer' ? { from_enrolment_id: resolvedFromEnrolmentId } : {}),
            kind,
          }
        })
        if (res.error) {
          setErrorMsg(humanizeError(res.error, am, t('Could not submit transfer request.', 'የዝውውር ጥያቄውን ማቅረብ አልተቻለም።')))
          return
        }
        const data = (res.data && typeof res.data === 'object' ? res.data : {}) as Record<string, unknown>
        if (typeof data.transfer_id === 'string') transferId = data.transfer_id
        else if (typeof data.id === 'string') transferId = data.id
      } finally {
        setBusy(false)
      }
    }
    const req: TransferRequest = {
      id: transferId,
      athlete_id: athlete.id,
      athlete_name: `${athlete.given_name} ${athlete.father_name} ${athlete.grandfather_name}`,
      kind,
      receiving_org: targetOrgId === orgId ? orgName : targetOrgId,
      departing_org: orgName,
      status: 'pending',
      hours_elapsed: 0,
      share_development: false,
      share_feedback: false,
    }
    setRequests(prev => [req, ...prev.filter(x => x.id !== req.id)])
    onChanged?.()
    setStatus(kind === 'transfer'
      ? t('Transfer request created. No private results are previewed while pending.', 'የዝውውር ጥያቄ ተፈጥሯል። በመጠባበቅ ላይ ሳለ የግል ውጤቶች አይታዩም።')
      : t('Additional enrolment request created. Existing enrolments remain active.', 'ተጨማሪ የምዝገባ ጥያቄ ተፈጥሯል። ነባር ምዝገባዎች ንቁ ሆነው ይቆያሉ።'))
  }

  async function updateRequest(id: string, patch: Partial<TransferRequest>, msg: string) {
    setErrorMsg('')
    setStatus('')
    const currentReq = requests.find(r => r.id === id)
    if (api) {
      if (patch.status === 'approved') {
        setBusy(true)
        try {
          const approveRes = await api.rpc('transfer_command', {
            payload: { operation: 'approve_transfer', organization_id: orgId, transfer_id: id, request_id: crypto.randomUUID() }
          })
          if (approveRes.error) {
            setErrorMsg(humanizeError(approveRes.error, am, t('Could not approve transfer.', 'ዝውውሩን ማጽደቅ አልተቻለም።')))
            return
          }
          const targetAthleteId = currentReq?.athlete_id || athlete.id
          const histRes = await api.rpc('transfer_command', {
            payload: { operation: 'get_authorized_history', organization_id: orgId, athlete_id: targetAthleteId }
          })
          if (histRes.error) {
            setErrorMsg(humanizeError(histRes.error, am, t('Transfer approved, but authorized history could not be loaded.', 'ዝውውሩ ጸድቋል፣ ነገር ግን የተፈቀደ ታሪክ መጫን አልተቻለም።')))
          } else {
            setHistoryByTransfer(prev => ({ ...prev, [id]: parseHistoryRows(histRes.data) }))
          }
        } finally {
          setBusy(false)
        }
      } else if (patch.status === 'escalated') {
        setBusy(true)
        try {
          const dispRes = await api.rpc('transfer_command', {
            payload: { operation: 'dispute_transfer', organization_id: orgId, transfer_id: id, reason: '72h_timeout_escalation', request_id: crypto.randomUUID() }
          })
          if (dispRes.error) {
            setErrorMsg(humanizeError(dispRes.error, am, t('Could not escalate transfer.', 'ዝውውሩን ማሳለፍ አልተቻለም።')))
            return
          }
        } finally {
          setBusy(false)
        }
      }
    }
    setRequests(prev => prev.map(r => r.id === id ? { ...r, ...patch } : r))
    if (patch.status) onChanged?.()
    setStatus(msg)
  }

  const archived = requests.filter(r => r.kind === 'transfer' && r.status === 'approved')

  return <div className="stack-col">
    <section className="panel">
      <div className="row-card-head">
        <h2>{t('Coordinated transfer and enrolment', 'የተቀናጀ ዝውውር እና ምዝገባ')}</h2>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <span className="pill">{t('Verified history', 'የተረጋገጠ ታሪክ')}</span>
          {api && (
            <button type="button" className="secondary" style={{ minHeight: 44 }} onClick={() => setReloadTick(n => n + 1)}>
              <RefreshCw aria-hidden="true"/>{t('Refresh', 'አድስ')}
            </button>
          )}
        </div>
      </div>
      <p>{t('Prior verified performance history is included automatically on approval, subject to consent. Private coaching notes and identity evidence are never shared.', 'ቀደም ሲል የተረጋገጠ የአፈጻጸም ታሪክ በፈቃድ መሠረት ሲጸድቅ በራስ-ሰር ይካተታል። የግል የአሰልጣኝ ማስታወሻዎች እና የማንነት ማስረጃዎች በፍጹም አይጋሩም።')}</p>

      <div className="setup-step">
        <div className="segmented" role="group" aria-label={t('Request type', 'የጥያቄ ዓይነት')}>
          <button type="button" aria-pressed={kind === 'transfer'} onClick={() => setKind('transfer')}>
            {t('Transfer athlete', 'አትሌት አዛውር')}
          </button>
          <button type="button" aria-pressed={kind === 'additional_enrolment'} onClick={() => setKind('additional_enrolment')}>
            {t('Add enrolment', 'ምዝገባ አክል')}
          </button>
        </div>
        <p>{kind === 'transfer'
          ? t('Closes the departing enrolment upon approval and moves it to Archived athletes.', 'ሲጸድቅ የሚለቀውን ምዝገባ ይዘጋል እና ወደ የተቀመጡ አትሌቶች ያዛውራል።')
          : t('Adds a second organization enrolment while leaving existing enrolments active.', 'ነባር ምዝገባዎች ንቁ ሆነው ሳሉ ሁለተኛ የድርጅት ምዝገባ ያክላል።')}</p>
        <label>{t('Athlete', 'አትሌት')}
          <select aria-label={t('Athlete', 'አትሌት')} value={athlete.id} onChange={e => setAthleteId(e.target.value)}>
            {roster.map(a => <option key={a.id} value={a.id}>{a.given_name} {a.father_name} {a.grandfather_name}</option>)}
          </select>
        </label>
        <label>{t('Receiving organization ID', 'ተቀባይ ድርጅት መለያ (UUID)')}
          <input value={receivingOrgId} onChange={e => setReceivingOrgId(e.target.value)} placeholder="20000000-0000-4000-8000-000000000502"/>
        </label>
        {kind === 'transfer' && !athlete.enrolment_id && (
          <label>{t('Departing enrolment ID', 'የሚለቀው ምዝገባ መለያ (UUID)')}
            <input value={fromEnrolmentOverride} onChange={e => setFromEnrolmentOverride(e.target.value)} placeholder="50000000-0000-4000-8000-000000000501"/>
          </label>
        )}
        <button type="button" className="primary" disabled={busy} onClick={() => { void createRequest() }}>
          <ArrowLeftRight aria-hidden="true"/>{kind === 'transfer' ? t('Start transfer request', 'የዝውውር ጥያቄ ጀምር') : t('Start add enrolment', 'ተጨማሪ ምዝገባ ጀምር')}
        </button>
      </div>

      {errorMsg && <p role="alert">{errorMsg}</p>}
      <p role="status">{status}</p>

      {(archived.length > 0 || archivedAthletes.length > 0) && <div className="setup-step">
        <h3><Archive aria-hidden="true"/> {t('Archived athletes', 'የተቀመጡ አትሌቶች')}</h3>
        <p>{t('Closed enrolments retain former organization records only; inherited results are removed from charts and exports.', 'የተዘጉ ምዝገባዎች የቀድሞ ድርጅት መዝገቦችን ብቻ ይይዛሉ፤ የተወረሱ ውጤቶች ከግራፎች እና ከውጪ መላኪያዎች ይወገዳሉ።')}</p>
        {archived.map(item => <div className="row-card" key={item.id}>
          <strong>{item.athlete_name}</strong>
          <p>{t('Departed to', 'የተዛወረበት')}: {item.receiving_org} · {t('Archived', 'ተቀምጧል')}</p>
        </div>)}
        {archivedAthletes.map(item => <div className="row-card" key={item.id}>
          <strong>{item.athlete_name}</strong>
          <p>{t('Archived', 'ተቀምጧል')}</p>
        </div>)}
      </div>}
    </section>

    <section className="panel">
      <h2>{t('Transfer queue and source-labelled history', 'የዝውውር ዝርዝር እና ምንጭ የተሰየመ ታሪክ')}</h2>
      {loading && <p role="status">{t('Loading transfer requests…', 'የዝውውር ጥያቄዎች በመጫን ላይ…')}</p>}
      {loadError && <p role="alert">{loadError}</p>}
      {!loading && !loadError && !requests.length && <p role="status">{t('No transfer or enrolment requests for this organization yet.', 'ለዚህ ድርጅት ገና ምንም የዝውውር ወይም የምዝገባ ጥያቄዎች የሉም።')}</p>}
      {requests.map(req => {
        const reminder = req.hours_elapsed >= 72
          ? t('72h deadline passed · Escalated to System Administrator review', 'የ72 ሰዓት ገደብ አልፏል · ለሲስተም አስተዳዳሪ ግምገማ ተልኳል')
          : req.hours_elapsed >= 48
            ? t('48h reminder sent · Escalation at 72h', 'የ48 ሰዓት ማስታወሻ ተልኳል · በ72 ሰዓት ያልፋል')
            : req.hours_elapsed >= 24
              ? t('24h reminder sent · Next reminder at 48h', 'የ24 ሰዓት ማስታወሻ ተልኳል · ቀጣይ ማስታወሻ በ48 ሰዓት')
              : t('Awaiting outgoing response · Reminders at 24h and 48h, escalation at 72h', 'የወጪ ድርጅት ምላሽ ይጠብቃል · ማስታወሻ በ24 እና 48 ሰዓት፣ ማሳለፊያ በ72 ሰዓት')
        const historyRows = historyByTransfer[req.id] ?? []
        return <article className="row-card" key={req.id}>
          <div className="row-card-head">
            <strong>{req.athlete_name}</strong>
            <span className={req.status === 'approved' ? 'pill pill-accent' : 'pill'}>
              {req.status === 'approved' ? t('Approved', 'ጸድቋል') : req.status === 'escalated' ? t('Escalated · Awaiting System Administrator review', 'ተልኳል · የሲስተም አስተዳዳሪ ግምገማ ይጠብቃል') : t('Pending outgoing', 'የወጪ ምላሽ ይጠብቃል')}
            </span>
          </div>
          <p>{req.kind === 'transfer' ? t('Transfer', 'ዝውውር') : t('Add enrolment', 'ተጨማሪ ምዝገባ')}: {req.departing_org} → {req.receiving_org}</p>
          <p><Clock aria-hidden="true"/> {reminder}</p>

          {req.status === 'pending' && <>
            <div className="callout">{t('Pending request grants no preview of private results.', 'በመጠባበቅ ላይ ያለ ጥያቄ የግል ውጤቶችን ቅድመ-እይታ አይሰጥም።')}</div>
            {req.kind === 'transfer' && (
              <div className="permissions-grid">
                <label className="check">
                  <input type="checkbox" checked={req.share_development} onChange={e => { void updateRequest(req.id, { share_development: e.target.checked }, t('Supplementary option updated.', 'ተጨማሪ አማራጭ ተዘምኗል።')) }}/>
                  {t('Share development priorities (optional)', 'የእድገት ቅድሚያዎችን አጋራ (አማራጭ)')}
                </label>
                <label className="check">
                  <input type="checkbox" checked={req.share_feedback} onChange={e => { void updateRequest(req.id, { share_feedback: e.target.checked }, t('Supplementary option updated.', 'ተጨማሪ አማራጭ ተዘምኗል።')) }}/>
                  {t('Share marked coaching feedback (optional)', 'የተመረጠ የአሰልጣኝ አስተያየት አጋራ (አማራጭ)')}
                </label>
              </div>
            )}
            <div className="actions">
              <button type="button" className="primary" disabled={busy} onClick={() => { void updateRequest(req.id, { status: 'approved' }, t('Transfer approved. Authorized prior verified history is now visible.', 'ዝውውሩ ጸድቋል። የተፈቀደ ቀደም ሲል የተረጋገጠ ታሪክ አሁን ይታያል።')) }}>
                <CheckCircle2 aria-hidden="true"/>{t('Approve transfer', 'ዝውውሩን አጽድቅ')}
              </button>
            </div>
          </>}

          {req.status === 'approved' && (
            <div className="setup-step">
              <h3>{t('Authorized source-labelled history', 'የተፈቀደ ምንጭ የተሰየመ ታሪክ')}</h3>
              {historyRows.length === 0 ? (
                <p role="status">{t('No prior verified performance history available for this transfer.', 'ለዚህ ዝውውር ቀደም ሲል የተረጋገጠ የአፈጻጸም ታሪክ የለም።')}</p>
              ) : historyRows.map(h => (
                <div className="row-card" key={h.id}>
                  <div className="row-card-head">
                    <strong>{h.test} · {h.value}</strong>
                    <span className="pill">{h.source}</span>
                  </div>
                  <p>{t('Assessment date', 'የምዘና ቀን')}: {h.assessment_date} · {t('Verified', 'የተረጋገጠ')}: {h.verified_date} · {h.method}</p>
                  {!h.comparable && <p>{t('Incompatible method kept separate from comparable trend.', 'የማይጣጣም ዘዴ ከተነጻጻሪ አዝማሚያ ተለይቶ ይቀመጣል።')}</p>}
                </div>
              ))}
              <p>{t('Post-transfer tests at the former organization, private coaching notes and identity evidence are excluded.', 'ከዝውውር በኋላ በቀድሞው ድርጅት የተደረጉ ሙከራዎች፣ የግል ማስታወሻዎች እና የማንነት ማስረጃዎች አይካተቱም።')}</p>
            </div>
          )}
        </article>
      })}
    </section>
  </div>
}
