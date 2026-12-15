import { useState } from 'react'
import { motion } from 'motion/react'
import { Building2, Plus, CheckCircle2 } from 'lucide-react'
import './organizations.css'

interface Profile {
  name:string
  type:string
  location:string
  email:string
  administrator:string
  adminEmail:string
}
interface Application extends Profile {
  id:string
  source:'direct'|'application'
  decision:'pending'|'declined'|'approved'
  provision?: { organization:string, branch:string, site:string, invitation:string }
}

const catalogKey = 'ams:preview:applications'
function records(): Application[] {
  return JSON.parse(sessionStorage.getItem(catalogKey) ?? '[]')
}

// The local catalogue is never consulted by the authentication or workspace gate.
function save(input:Application, decision:Application['decision']) {
  const rows = records()
  const row = rows.find(item=>item.id===input.id) ?? input
  if (row.decision !== 'pending') return rows
  if (!rows.includes(row)) rows.unshift(row)
  row.decision = decision
  if (decision === 'approved') {
    row.provision = {organization:crypto.randomUUID(),branch:crypto.randomUUID(),
      site:crypto.randomUUID(),invitation:crypto.randomUUID()}
  }
  sessionStorage.setItem(catalogKey,JSON.stringify(rows))
  return rows
}

function ProfileForm({ direct, done, cancel }: {direct:boolean, done:()=>void, cancel:()=>void}) {
  const [id] = useState(()=>crypto.randomUUID())
  const [error,setError] = useState('')
  return <form className="org-form" onSubmit={event=>{
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const field = (key:string) => String(data.get(key) ?? '').trim()
    const profile = {name:field('name'),type:field('type'),location:field('location'),email:field('email'),
      administrator:field('administrator'),adminEmail:field('adminEmail')}
    if (!Object.values(profile).every(Boolean)) return setError('Complete each required field.')
    if (records().some(item=>item.id!==id && item.decision!=='declined' &&
      item.name.toLowerCase()===profile.name.toLowerCase() && item.location.toLowerCase()===profile.location.toLowerCase()))
      return setError('Unable to add this request. Check the organization details.')
    try {
      save({...profile,id,source:direct?'direct':'application',decision:'pending'},direct?'approved':'pending')
      done()
    } catch { setError('Local storage is unavailable. Your request was not saved.') }
  }}>
    <h2>{direct?'Create organization':'Apply for a workspace'}</h2>
    <p>Local preview · Use synthetic details only. Nothing is submitted or emailed.</p>
    <div className="org-grid">
      <label>Organization name<input required name="name" maxLength={100}/></label>
      <label>Organization type<select name="type" required defaultValue="">
        <option value="" disabled>Select type</option>
        {['Academy','Gym','Multi-sport provider','Other'].map(type=><option key={type}>{type}</option>)}
      </select></label>
      <label>Location<input required name="location" maxLength={120}/></label>
      <label>Contact email<input required type="email" name="email"/></label>
      <label>Primary administrator<input required name="administrator" maxLength={100}/></label>
      <label>Administrator email<input required name="adminEmail" type="email"/></label>
    </div>
    {error && <p role="alert">{error}</p>}
    <div className="actions"><button className="primary">{direct?'Create and prepare invitation':'Submit application'}</button>
      <button type="button" onClick={cancel}>Cancel</button></div>
  </form>
}

export function Apply({close}:{close:()=>void}) {
  const [sent, setSent] = useState(false)
  return <main className="org-public">
    <div className="brand"><img alt="" src="/corefit-192.png" width="36"/>Core Fit AMS</div>
    <section className="panel">{sent ? <>
      <CheckCircle2/><h2>Application pending review</h2>
      <p>Saved in this preview tab only. Access requires approval and an accepted invitation.</p>
      <button className="primary" onClick={close}>Back to sign-in</button>
    </> : <ProfileForm direct={false} done={()=>setSent(true)} cancel={close}/>}</section>
  </main>
}

export default function Organizations() {
  const [rows,setRows] = useState(records)
  const [adding,setAdding] = useState(false)
  const [tab,setTab] = useState<'approved'|'pending'|'declined'>('pending')
  const [error,setError] = useState(false)
  const visible = rows.filter(row=>row.decision===tab)
  function decide(row:Application, next:'approved'|'declined') {
    try { setRows(save(row,next)); setTab(next); setError(false) }
    catch { setError(true) }
  }
  if (adding) return <section className="panel"><ProfileForm direct cancel={()=>setAdding(false)}
    done={()=>{setAdding(false);setRows(records());setTab('approved')}}/></section>
  return <>
    <div className="org-toolbar"><p>Local preview · No access grants or outgoing mail.</p>
      <button onClick={()=>setAdding(true)} className="primary"><Plus/>New organization</button></div>
    <section className="panel">
      <div className="segmented" role="group" aria-label="Organization status filter">{(['pending','approved','declined'] as const).map(state=>
        <button key={state} aria-pressed={tab===state} onClick={()=>setTab(state)}>
          {tab===state && <motion.span layoutId="org-tab-thumb" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} className="segmented-thumb" aria-hidden="true" />}
          {{pending:'Applications',approved:'Organizations',declined:'Declined'}[state]} ({rows.filter(row=>row.decision===state).length})
        </button>)}</div>
      {error && <p role="alert">Could not save this decision. Try again.</p>}
      {!visible.length && <p>No {tab} records in this tab.</p>}
      {visible.map(row=><div className="row-card" key={row.id}>
        <div className="row-card-head">
          <h2><Building2/> {row.name}</h2>
          <span className="pill">{row.type} · {row.location}</span>
        </div>
        <p>Contact · {row.email}</p>
        <p>Primary administrator · {row.administrator} ({row.adminEmail})</p>
        {row.provision && <div className="callout">Main branch · Main site · Administrator invitation prepared</div>}
        {row.decision==='pending' && <div className="actions">
          <button className="primary" onClick={()=>decide(row,'approved')}>Approve application</button>
          <button className="secondary" onClick={()=>decide(row,'declined')}>Decline</button>
        </div>}
      </div>)}
    </section>
  </>
}
