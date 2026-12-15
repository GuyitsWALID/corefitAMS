import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { actionLabel, roleLabel, tr } from './i18n'
import { isId, scopeLabel, type WorkspaceAssignment } from './workspace'

type Grant = Pick<WorkspaceAssignment,'organization_id'|'branch_id'|'site_id'|'team_id'|'role'|'actions'>
type Invitation = Grant & {
  invitation_id: string, email: string, expires_at: string,
  state: 'pending'|'accepted'|'expired'|'revoked'|'superseded',
  delivery_status: 'queued'|'sent'|'failed'|'cancelled'
}
type Command = {operation:'list',organization_id:string} | {operation:'accept',secret:string}
  | {operation:'issue',email:string} & Grant | {operation:'resend'|'revoke',invitation_id:string}

async function send(api: SupabaseClient, command: Command, signal: AbortSignal) {
  const body = { ...command, request_id: crypto.randomUUID() }
  for (let attempt=0; attempt<2; attempt++) {
    signal.throwIfAborted()
    const {data,error} = await api.functions.invoke('staff-invitations',{body,signal})
    if (!error) return data
    const status = error.context?.status
    if (status && ![429,503].includes(status)) throw new Error(status===404 ? 'unavailable' : 'denied')
    // An acceptance may already have committed. Read assignments instead of replaying.
    if (command.operation === 'accept' || attempt) throw new Error('uncertain')
    await new Promise(resolve => setTimeout(resolve,350))
  }
}

function useLifetime() {
  const [controller] = useState(() => new AbortController())
  useEffect(() => () => controller.abort(),[controller])
  return controller.signal
}

export function Accept({ api, finished, am = false }: {api:SupabaseClient, finished:(message:string)=>void, am?:boolean}) {
  const t = tr(am)
  const signal = useLifetime()
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState(false)
  return <section className="panel">
    <h2>{t('Accept an invitation', 'ግብዣ ይቀበሉ')}</h2>
    <p>{t('Sign in with the invited email. Enter the private code from your invitation.', 'በተጋበዙበት ኢሜይል ይግቡ። ከግብዣዎ ያገኙትን የግል ኮድ ያስገቡ።')}</p>
    <form onSubmit={async event=>{
      event.preventDefault()
      const secret = String(new FormData(event.currentTarget).get('secret')).trim()
      event.currentTarget.reset()
      setBusy(true)
      setError(false)
      try {
        if (!isId(secret)) throw Error('unavailable')
        const result = await send(api,{operation:'accept',secret},signal)
        if (result?.accepted !== true) throw Error('uncertain')
        if (!signal.aborted) finished(t('Invitation accepted. Check your workspaces.', 'ግብዣው ተቀባይነት አግኝቷል። የሥራ ቦታዎችዎን ያረጋግጡ።'))
      } catch (e) {
        if (signal.aborted) return
        if (e instanceof Error && e.message==='uncertain') finished(t('Acceptance was not confirmed. Check your refreshed workspaces before retrying.', 'መቀበሉ አልተረጋገጠም። እንደገና ከመሞከርዎ በፊት የሥራ ቦታዎችዎን ያድሱ።'))
        else { setError(true); setBusy(false) }
      }
    }}>
      <label>{t('Invitation code', 'የግብዣ ኮድ')}<input type="password" autoComplete="off" required name="secret"/></label>
      {error && <p role="alert">{t('Invitation unavailable. Check the account or request a fresh invitation.', 'ግብዣው አይገኝም። መለያዎን ያረጋግጡ ወይም አዲስ ግብዣ ይጠይቁ።')}</p>}
      <button className="primary" disabled={busy}>{t('Accept invitation', 'ግብዣውን ተቀበል')}</button>
    </form>
  </section>
}

export function Invitations({api, target, am = false}: {api:SupabaseClient, target:WorkspaceAssignment, am?:boolean}) {
  const t = tr(am)
  const { organization_id,branch_id,site_id,team_id } = target
  const [rows,setRows] = useState<Invitation[]>([])
  const [busy,setBusy] = useState(true)
  const [error,setError] = useState(false)
  const [role,setRole] = useState('performance_coach')
  const [filter,setFilter] = useState('all')
  const signal = useLifetime()
  async function run(command?: Command) {
    setBusy(true)
    setRows([])
    setError(false)
    try {
      if (command) await send(api,command,signal)
      const result = await send(api,{operation:'list',organization_id},signal)
      if (!Array.isArray(result?.invitations)) throw Error()
      const visible = result.invitations.filter((row:Invitation) => row && isId(row.invitation_id)
        && row.organization_id===organization_id && row.branch_id===branch_id
        && row.site_id===site_id && row.team_id===team_id
        && typeof row.email==='string' && typeof row.role==='string'
        && Array.isArray(row.actions) && row.actions.every(action=>target.actions.includes(action))
        && ['pending','accepted','expired','revoked','superseded'].includes(row.state)
        && ['queued','sent','failed','cancelled'].includes(row.delivery_status)
        && Number.isFinite(Date.parse(row.expires_at)))
      if (!signal.aborted) setRows(visible)
    } catch { if (!signal.aborted) setError(true) }
    finally { if (!signal.aborted) setBusy(false) }
  }
  useEffect(()=>{ void run() },[target])
  const options = ['performance_coach','head_coach','organization_administrator']
  if (branch_id) options.push('branch_manager')
  return <div className="split-layout">
  <section className="panel">
    <h2>{t('Staff invitations', 'የሠራተኞች ግብዣዎች')}</h2>
    <p>{target.organization_name} · {scopeLabel(target)}</p>
    <div className="callout">{t('Pending invitations receive one reminder after three days and expire after seven. Resending replaces the previous code.', 'በመጠባበቅ ላይ ያሉ ግብዣዎች ከሦስት ቀን በኋላ አንድ ማስታወሻ ይደርሳቸዋል፤ ከሰባት ቀን በኋላም ያበቃሉ። እንደገና መላክ የቀድሞውን ኮድ ይተካል።')}</div>
    <form onSubmit={event=>{
      event.preventDefault()
      const data = new FormData(event.currentTarget)
      event.currentTarget.reset()
      void run({operation:'issue',organization_id,branch_id,site_id,team_id,role,
        email:String(data.get('email')).trim(), actions:data.getAll('action').map(String)})
    }}>
      <fieldset disabled={busy || error}>
        <label>{t('Recipient email', 'የተቀባይ ኢሜይል')}<input type="email" name="email" required maxLength={254}/></label>
        <label>{t('Staff role', 'የሠራተኛ ሚና')}<select aria-label={t('Staff role', 'የሠራተኛ ሚና')} value={role} onChange={e=>setRole(e.target.value)}>
          {options.map(name=><option key={name} value={name}>{roleLabel(name, am)}</option>)}
        </select></label>
        <div className="permissions-grid">
        {['entry','finalize','manage_invitations'].filter(a=>target.actions.includes(a)
          && (a!=='manage_invitations'||role==='organization_administrator')).map(a=>
          <label className="check" key={a}><input type="checkbox" name="action" value={a}/>{actionLabel(a, am)}</label>)}
        </div>
        <button className="primary">{t('Issue invitation', 'ግብዣ ላክ')}</button>
      </fieldset>
    </form>
  </section>
  <section className="panel">
    <div className="row-card-head">
      <h2>{t('Invitation list', 'የግብዣዎች ዝርዝር')}</h2>
      <button className="secondary" disabled={busy} onClick={()=>run()}>{t('Refresh invitations', 'ግብዣዎችን አድስ')}</button>
    </div>
    {busy && <p role="status">{t('Checking invitations…', 'ግብዣዎች በመፈተሽ ላይ…')}</p>}
    {error && <p role="alert">{t('Unable to confirm the change. Refresh invitation status before retrying.', 'ለውጡን ማረጋገጥ አልተቻለም። እንደገና ከመሞከርዎ በፊት የግብዣ ሁኔታን ያድሱ።')}</p>}
    <label>{t('Show', 'አሳይ')}<select value={filter} onChange={e=>setFilter(e.target.value)}>
      {(['all','pending','accepted','expired','revoked','superseded','failed delivery'] as const).map(s=><option key={s} value={s}>{am ? ({all:'ሁሉም',pending:'በመጠባበቅ ላይ',accepted:'ተቀባይነት ያገኘ',expired:'ጊዜው ያለፈበት',revoked:'የተሰረዘ',superseded:'የተተካ','failed delivery':'ያልተላከ'}[s]) : s}</option>)}
    </select></label>
    {!busy && !error && !rows.length && <p>{t('No invitations in this scope.', 'በዚህ ወሰን ውስጥ ግብዣዎች የሉም።')}</p>}
    {rows.filter(row=>filter==='all'||filter===row.state||(filter==='failed delivery'&&row.delivery_status==='failed'))
      .map(row=><div className="row-card" key={row.invitation_id}>
        <div className="row-card-head">
          <strong>{row.email}</strong>
          <span className="pill">{row.state} · {row.delivery_status}</span>
        </div>
        <p>{roleLabel(row.role, am)} · {row.actions.map(a => actionLabel(a, am)).join(', ')}</p>
        <p>{t('Status', 'ሁኔታ')}: {row.state} · {t('Delivery', 'ማድረስ')}: {row.delivery_status}</p>
        <p>{t('Expiry (UTC)', 'የማብቂያ ጊዜ (UTC)')} {row.expires_at}</p>
        {row.state==='pending' && <div className="actions">
          {(['resend','revoke'] as const).map(operation=><button className="secondary" key={operation} disabled={busy}
            onClick={()=>run({operation,invitation_id:row.invitation_id})}>{operation==='resend'?t('Resend', 'እንደገና ላክ'):t('Revoke', 'ሰርዝ')}</button>)}
        </div>}
      </div>)}
  </section></div>
}
