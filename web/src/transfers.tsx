import { useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { Archive, ArrowLeftRight, CheckCircle2, Clock, ShieldAlert } from 'lucide-react'
import { tr } from './i18n'
import type { AthleteRecord } from './athletes'

interface TransferRequest {
  id: string
  athlete_id: string
  athlete_name: string
  mode: 'transfer' | 'add_enrolment'
  receiving_org: string
  departing_org: string
  status: 'pending' | 'approved' | 'escalated'
  hours_elapsed: number
  share_development: boolean
  share_feedback: boolean
}

const verifiedHistory = [
  { id: 'h1', assessment_date: '2026-01-18', verified_date: '2026-04-04', test: '20m Sprint', value: '3.35 s', source: 'Former Academy', method: 'Electronic gate', comparable: true, post_transfer: false },
  { id: 'h2', assessment_date: '2026-02-12', verified_date: '2026-02-14', test: 'Standing Broad Jump', value: '2.10 m', source: 'Former Academy', method: 'Manual tape (incompatible)', comparable: false, post_transfer: false },
  { id: 'h3', assessment_date: '2026-04-12', verified_date: '2026-04-13', test: '20m Sprint', value: '3.29 s', source: 'Former Academy', method: 'Electronic gate', comparable: true, post_transfer: true },
]

function loadTransfers(key: string): TransferRequest[] {
  try {
    const parsed = JSON.parse(sessionStorage.getItem(key) ?? '[]')
    return Array.isArray(parsed) ? parsed : []
  } catch { return [] }
}

export default function TransfersPanel({ api, account, orgId, orgName, roster, am }: {
  api?: SupabaseClient
  account: string
  orgId: string
  orgName: string
  roster: AthleteRecord[]
  am: boolean
}) {
  const t = tr(am)
  const key = `ams:transfers:${account}:${orgId}`
  const [requests, setRequests] = useState<TransferRequest[]>(() => loadTransfers(key))
  const [athleteId, setAthleteId] = useState(() => roster[0]?.id ?? '')
  const [mode, setMode] = useState<'transfer' | 'add_enrolment'>('transfer')
  const [receivingOrg, setReceivingOrg] = useState('Addis Youth Academy')
  const [status, setStatus] = useState('')

  const athlete = roster.find(a => a.id === athleteId) ?? roster[0]

  function persist(next: TransferRequest[], msg: string) {
    setRequests(next)
    try {
      sessionStorage.setItem(key, JSON.stringify(next))
      setStatus(msg)
    } catch {
      setStatus(t('Could not save in this tab.', 'በዚህ ትር ውስጥ ማስቀመጥ አልተቻለም።'))
    }
  }

  if (!athlete) {
    return <section className="panel">
      <h2>{t('Enrolments and transfers', 'ምዝገባዎች እና ዝውውሮች')}</h2>
      <p>{t('Register at least one athlete first to coordinate enrolments or transfers.', 'ምዝገባዎችን ወይም ዝውውሮችን ለማስተባበር መጀመሪያ ቢያንስ አንድ አትሌት ይመዝግቡ።')}</p>
    </section>
  }

  function createRequest() {
    if (!receivingOrg.trim()) return setStatus(t('Enter a receiving organization.', 'ተቀባይ ድርጅት ያስገቡ።'))
    const req: TransferRequest = {
      id: crypto.randomUUID(),
      athlete_id: athlete.id,
      athlete_name: `${athlete.given_name} ${athlete.father_name} ${athlete.grandfather_name}`,
      mode,
      receiving_org: receivingOrg.trim(),
      departing_org: orgName,
      status: 'pending',
      hours_elapsed: 0,
      share_development: false,
      share_feedback: false,
    }
    persist(
      [req, ...requests],
      mode === 'transfer'
        ? t('Transfer request created. No private results are previewed while pending.', 'የዝውውር ጥያቄ ተፈጥሯል። በመጠባበቅ ላይ ሳለ የግል ውጤቶች አይታዩም።')
        : t('Additional enrolment request created. Existing enrolments remain active.', 'ተጨማሪ የምዝገባ ጥያቄ ተፈጥሯል። ነባር ምዝገባዎች ንቁ ሆነው ይቆያሉ።')
    )
    if (api) {
      void api.rpc('transfer_command', {
        payload: {
          operation: 'request_transfer',
          organization_id: orgId,
          athlete_id: athlete.id,
          mode,
          receiving_organization: receivingOrg.trim(),
          request_id: crypto.randomUUID()
        }
      }).then(() => {})
    }
  }

  function updateRequest(id: string, patch: Partial<TransferRequest>, msg: string) {
    persist(requests.map(r => r.id === id ? { ...r, ...patch } : r), msg)
    if (api) {
      if (patch.status === 'approved') {
        void api.rpc('transfer_command', {
          payload: { operation: 'approve_transfer', organization_id: orgId, transfer_id: id, request_id: crypto.randomUUID() }
        }).then(() => {})
        void api.rpc('transfer_command', {
          payload: { operation: 'get_authorized_history', organization_id: orgId, transfer_id: id }
        }).then(() => {})
      } else if (patch.status === 'escalated') {
        void api.rpc('transfer_command', {
          payload: { operation: 'dispute_transfer', organization_id: orgId, transfer_id: id, reason: '72h_timeout_escalation', request_id: crypto.randomUUID() }
        }).then(() => {})
      }
    }
  }

  const archived = requests.filter(r => r.mode === 'transfer' && r.status === 'approved')

  return <div className="split-layout">
    <section className="panel">
      <div className="row-card-head">
        <h2>{t('Coordinated transfer and enrolment', 'የተቀናጀ ዝውውር እና ምዝገባ')}</h2>
        <span className="pill">{t('P83 history', 'P83 ታሪክ')}</span>
      </div>
      <p>{t('Prior verified performance history is included automatically on approval, subject to consent. Private coaching notes and identity evidence are never shared.', 'ቀደም ሲል የተረጋገጠ የአፈጻጸም ታሪክ በፈቃድ መሠረት ሲጸድቅ በራስ-ሰር ይካተታል። የግል የአሰልጣኝ ማስታወሻዎች እና የማንነት ማስረጃዎች በፍጹም አይጋሩም።')}</p>

      <div className="setup-step">
        <div className="segmented" role="group" aria-label={t('Request type', 'የጥያቄ ዓይነት')}>
          <button type="button" aria-pressed={mode === 'transfer'} onClick={() => setMode('transfer')}>
            {t('Transfer athlete', 'አትሌት አዛውር')}
          </button>
          <button type="button" aria-pressed={mode === 'add_enrolment'} onClick={() => setMode('add_enrolment')}>
            {t('Add enrolment', 'ምዝገባ አክል')}
          </button>
        </div>
        <p>{mode === 'transfer'
          ? t('Closes the departing enrolment upon approval and moves it to Archived athletes.', 'ሲጸድቅ የሚለቀውን ምዝገባ ይዘጋል እና ወደ የተቀመጡ አትሌቶች ያዛውራል።')
          : t('Adds a second organization enrolment while leaving existing enrolments active.', 'ነባር ምዝገባዎች ንቁ ሆነው ሳሉ ሁለተኛ የድርጅት ምዝገባ ያክላል።')}</p>
        <label>{t('Athlete', 'አትሌት')}
          <select aria-label={t('Athlete', 'አትሌት')} value={athlete.id} onChange={e => setAthleteId(e.target.value)}>
            {roster.map(a => <option key={a.id} value={a.id}>{a.given_name} {a.father_name} {a.grandfather_name}</option>)}
          </select>
        </label>
        <label>{t('Receiving organization', 'ተቀባይ ድርጅት')}
          <input value={receivingOrg} onChange={e => setReceivingOrg(e.target.value)}/>
        </label>
        <button type="button" className="primary" onClick={createRequest}>
          <ArrowLeftRight aria-hidden="true"/>{mode === 'transfer' ? t('Start transfer request', 'የዝውውር ጥያቄ ጀምር') : t('Start add enrolment', 'ተጨማሪ ምዝገባ ጀምር')}
        </button>
      </div>

      <p role="status">{status}</p>

      {archived.length > 0 && <div className="setup-step">
        <h3><Archive aria-hidden="true"/> {t('Archived athletes', 'የተቀመጡ አትሌቶች')}</h3>
        <p>{t('Closed enrolments retain former organization records only; inherited results are removed from charts and exports.', 'የተዘጉ ምዝገባዎች የቀድሞ ድርጅት መዝገቦችን ብቻ ይይዛሉ፤ የተወረሱ ውጤቶች ከግራፎች እና ከውጪ መላኪያዎች ይወገዳሉ።')}</p>
        {archived.map(item => <div className="row-card" key={item.id}>
          <strong>{item.athlete_name}</strong>
          <p>{t('Departed to', 'የተዛወረበት')}: {item.receiving_org} · {t('Archived', 'ተቀምጧል')}</p>
        </div>)}
      </div>}
    </section>

    <section className="panel">
      <h2>{t('Transfer queue and source-labelled history', 'የዝውውር ዝርዝር እና ምንጭ የተሰየመ ታሪክ')}</h2>
      {!requests.length && <p>{t('No transfer or enrolment requests in this tab yet.', 'በዚህ ትር ውስጥ ገና ምንም የዝውውር ወይም የምዝገባ ጥያቄዎች የሉም።')}</p>}
      {requests.map(req => {
        const reminder = req.hours_elapsed >= 72
          ? t('72h deadline passed · Escalated to System Administrator review', 'የ72 ሰዓት ገደብ አልፏል · ለሲስተም አስተዳዳሪ ግምገማ ተልኳል')
          : req.hours_elapsed >= 48
            ? t('48h reminder sent · Escalation at 72h', 'የ48 ሰዓት ማስታወሻ ተልኳል · በ72 ሰዓት ያልፋል')
            : req.hours_elapsed >= 24
              ? t('24h reminder sent · Next reminder at 48h', 'የ24 ሰዓት ማስታወሻ ተልኳል · ቀጣይ ማስታወሻ በ48 ሰዓት')
              : t('Awaiting outgoing response · Reminders at 24h and 48h, escalation at 72h', 'የወጪ ድርጅት ምላሽ ይጠብቃል · ማስታወሻ በ24 እና 48 ሰዓት፣ ማሳለፊያ በ72 ሰዓት')
        return <article className="row-card" key={req.id}>
          <div className="row-card-head">
            <strong>{req.athlete_name}</strong>
            <span className={req.status === 'approved' ? 'pill pill-accent' : 'pill'}>
              {req.status === 'approved' ? t('Approved', 'ጸድቋል') : req.status === 'escalated' ? t('Escalated · Awaiting System Administrator review', 'ተልኳል · የሲስተም አስተዳዳሪ ግምገማ ይጠብቃል') : t('Pending outgoing', 'የወጪ ምላሽ ይጠብቃል')}
            </span>
          </div>
          <p>{req.mode === 'transfer' ? t('Transfer', 'ዝውውር') : t('Add enrolment', 'ተጨማሪ ምዝገባ')}: {req.departing_org} → {req.receiving_org}</p>
          <p><Clock aria-hidden="true"/> {reminder}</p>

          {req.status === 'pending' && <>
            <div className="callout">{t('Pending request grants no preview of private results.', 'በመጠባበቅ ላይ ያለ ጥያቄ የግል ውጤቶችን ቅድመ-እይታ አይሰጥም።')}</div>
            {req.mode === 'transfer' && (
              <div className="permissions-grid">
                <label className="check">
                  <input type="checkbox" checked={req.share_development} onChange={e => updateRequest(req.id, { share_development: e.target.checked }, t('Supplementary option updated.', 'ተጨማሪ አማራጭ ተዘምኗል።'))}/>
                  {t('Share development priorities (optional)', 'የእድገት ቅድሚያዎችን አጋራ (አማራጭ)')}
                </label>
                <label className="check">
                  <input type="checkbox" checked={req.share_feedback} onChange={e => updateRequest(req.id, { share_feedback: e.target.checked }, t('Supplementary option updated.', 'ተጨማሪ አማራጭ ተዘምኗል።'))}/>
                  {t('Share marked coaching feedback (optional)', 'የተመረጠ የአሰልጣኝ አስተያየት አጋራ (አማራጭ)')}
                </label>
              </div>
            )}
            <div className="actions">
              <button type="button" className="primary" onClick={() => updateRequest(req.id, { status: 'approved' }, t('Transfer approved. Authorized prior verified history is now visible.', 'ዝውውሩ ጸድቋል። የተፈቀደ ቀደም ሲል የተረጋገጠ ታሪክ አሁን ይታያል።'))}>
                <CheckCircle2 aria-hidden="true"/>{t('Approve transfer', 'ዝውውሩን አጽድቅ')}
              </button>
              <button type="button" className="secondary" onClick={() => updateRequest(req.id, { hours_elapsed: 24 }, t('24h reminder simulated.', 'የ24 ሰዓት ማስታወሻ ተሞክሯል።'))}>
                {t('Simulate 24h', '24 ሰዓት ሞክር')}
              </button>
              <button type="button" className="secondary" onClick={() => updateRequest(req.id, { hours_elapsed: 48 }, t('48h reminder simulated.', 'የ48 ሰዓት ማስታወሻ ተሞክሯል።'))}>
                {t('Simulate 48h', '48 ሰዓት ሞክር')}
              </button>
              <button type="button" className="secondary" onClick={() => updateRequest(req.id, { hours_elapsed: 72, status: 'escalated' }, t('Escalated at 72h to System Administrator review.', 'በ72 ሰዓት ለሲስተም አስተዳዳሪ ግምገማ ተልኳል።'))}>
                <ShieldAlert aria-hidden="true"/>{t('Escalate 72h', '72 ሰዓት አሳልፍ')}
              </button>
            </div>
          </>}

          {req.status === 'approved' && (
            <div className="setup-step">
              <h3>{t('Authorized source-labelled history', 'የተፈቀደ ምንጭ የተሰየመ ታሪክ')}</h3>
              {verifiedHistory.filter(h => !h.post_transfer).map(h => (
                <div className="row-card" key={h.id}>
                  <div className="row-card-head">
                    <strong>{h.test} · {h.value}</strong>
                    <span className="pill">{h.source}</span>
                  </div>
                  <p>{t('Assessment date', 'የምዘና ቀን')}: {h.assessment_date} · {t('Verified', 'የተረጋገጠ')}: {h.verified_date} · {h.method}</p>
                  {!h.comparable && <p>{t('Incompatible method kept separate from comparable trend.', 'የማይጣጣም ዘዴ ከተነጻጻሪ አዝማሚያ ተለይቶ ይቀመጣል።')}</p>}
                </div>
              ))}
              <p>{t('Post-transfer April tests at the former organization, private coaching notes and identity evidence are excluded (P83).', 'ከዝውውር በኋላ በቀድሞው ድርጅት የተደረጉ የሚያዝያ ሙከራዎች፣ የግል ማስታወሻዎች እና የማንነት ማስረጃዎች አይካተቱም (P83)።')}</p>
            </div>
          )}
        </article>
      })}
    </section>
  </div>
}
