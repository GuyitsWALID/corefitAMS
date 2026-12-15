import { useState } from 'react'
import { motion } from 'motion/react'
import { Building2, Plus, CheckCircle2 } from 'lucide-react'
import { tr } from './i18n'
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

function ProfileForm({ direct, done, cancel, am = false }: {direct:boolean, done:()=>void, cancel:()=>void, am?:boolean}) {
  const t = tr(am)
  const [id] = useState(()=>crypto.randomUUID())
  const [error,setError] = useState('')
  return <form className="org-form" onSubmit={event=>{
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const field = (key:string) => String(data.get(key) ?? '').trim()
    const profile = {name:field('name'),type:field('type'),location:field('location'),email:field('email'),
      administrator:field('administrator'),adminEmail:field('adminEmail')}
    if (!Object.values(profile).every(Boolean)) return setError(t('Complete each required field.', 'እያንዳንዱን አስፈላጊ መስክ ይሙሉ።'))
    if (records().some(item=>item.id!==id && item.decision!=='declined' &&
      item.name.toLowerCase()===profile.name.toLowerCase() && item.location.toLowerCase()===profile.location.toLowerCase()))
      return setError(t('Unable to add this request. Check the organization details.', 'ይህን ጥያቄ ማከል አልተቻለም። የድርጅቱን ዝርዝር ያረጋግጡ።'))
    try {
      save({...profile,id,source:direct?'direct':'application',decision:'pending'},direct?'approved':'pending')
      done()
    } catch { setError(t('Local storage is unavailable. Your request was not saved.', 'አካባቢያዊ ማከማቻ አይገኝም። ጥያቄዎ አልተቀመጠም።')) }
  }}>
    <h2>{direct ? t('Create organization', 'ድርጅት ፍጠር') : t('Apply for a workspace', 'ለሥራ ቦታ ያመልክቱ')}</h2>
    <p>{t('Local preview · Use synthetic details only. Nothing is submitted or emailed.', 'አካባቢያዊ ቅድመ-እይታ · የሙከራ መረጃ ብቻ ይጠቀሙ። ምንም ነገር አይላክም።')}</p>
    <div className="org-grid">
      <label>{t('Organization name', 'የድርጅት ስም')}<input required name="name" maxLength={100}/></label>
      <label>{t('Organization type', 'የድርጅት ዓይነት')}<select name="type" required defaultValue="">
        <option value="" disabled>{t('Select type', 'ዓይነት ይምረጡ')}</option>
        {['Academy','Gym','Multi-sport provider','Other'].map(type=><option key={type}>{type}</option>)}
      </select></label>
      <label>{t('Location', 'ቦታ')}<input required name="location" maxLength={120}/></label>
      <label>{t('Contact email', 'የመገናኛ ኢሜይል')}<input required type="email" name="email"/></label>
      <label>{t('Primary administrator', 'ዋና አስተዳዳሪ')}<input required name="administrator" maxLength={100}/></label>
      <label>{t('Administrator email', 'የአስተዳዳሪ ኢሜይል')}<input required name="adminEmail" type="email"/></label>
    </div>
    {error && <p role="alert">{error}</p>}
    <div className="actions"><button className="primary">{direct ? t('Create and prepare invitation', 'ፍጠርና ግብዣ አዘጋጅ') : t('Submit application', 'ማመልከቻ ላክ')}</button>
      <button type="button" onClick={cancel}>{t('Cancel', 'ሰርዝ')}</button></div>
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

export default function Organizations({ am = false }: { am?: boolean }) {
  const t = tr(am)
  const [rows,setRows] = useState(records)
  const [adding,setAdding] = useState(false)
  const [tab,setTab] = useState<'approved'|'pending'|'declined'>('pending')
  const [error,setError] = useState(false)
  const visible = rows.filter(row=>row.decision===tab)
  function decide(row:Application, next:'approved'|'declined') {
    try { setRows(save(row,next)); setTab(next); setError(false) }
    catch { setError(true) }
  }
  if (adding) return <section className="panel"><ProfileForm direct am={am} cancel={()=>setAdding(false)}
    done={()=>{setAdding(false);setRows(records());setTab('approved')}}/></section>
  const tabLabels = am
    ? { pending: 'ማመልከቻዎች', approved: 'ድርጅቶች', declined: 'ውድቅ የተደረጉ' }
    : { pending: 'Applications', approved: 'Organizations', declined: 'Declined' }
  return <>
    <div className="org-toolbar"><p>{t('Local preview · No access grants or outgoing mail.', 'አካባቢያዊ ቅድመ-እይታ · የመዳረሻ ፈቃድ ወይም ኢሜይል አይላክም።')}</p>
      <button onClick={()=>setAdding(true)} className="primary"><Plus/>{t('New organization', 'አዲስ ድርጅት')}</button></div>
    <section className="panel">
      <div className="segmented" role="group" aria-label={t('Organization status filter', 'የድርጅት ሁኔታ ማጣሪያ')}>{(['pending','approved','declined'] as const).map(state=>
        <button key={state} aria-pressed={tab===state} onClick={()=>setTab(state)}>
          {tab===state && <motion.span layoutId="org-tab-thumb" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} className="segmented-thumb" aria-hidden="true" />}
          {tabLabels[state]} ({rows.filter(row=>row.decision===state).length})
        </button>)}</div>
      {error && <p role="alert">{t('Could not save this decision. Try again.', 'ይህን ውሳኔ ማስቀመጥ አልተቻለም። እንደገና ይሞክሩ።')}</p>}
      {!visible.length && <p>{am ? 'በዚህ ትር ውስጥ ምንም መዝገብ የለም።' : `No ${tab} records in this tab.`}</p>}
      {visible.map(row=><article className="row-card" key={row.id}>
        <div className="row-card-head">
          <h2><Building2/> {row.name}</h2>
          <span className="pill">{row.type} · {row.location}</span>
        </div>
        <p>{t('Contact', 'መገናኛ')} · {row.email}</p>
        <p>{t('Primary administrator', 'ዋና አስተዳዳሪ')} · {row.administrator} ({row.adminEmail})</p>
        {row.provision && <div className="callout">{t('Main branch · Main site · Administrator invitation prepared', 'ዋና ቅርንጫፍ · ዋና ጣቢያ · የአስተዳዳሪ ግብዣ ተዘጋጅቷል')}</div>}
        {row.decision==='pending' && <div className="actions">
          <button className="primary" onClick={()=>decide(row,'approved')}>{t('Approve application', 'ማመልከቻውን አጽድቅ')}</button>
          <button className="secondary" onClick={()=>decide(row,'declined')}>{t('Decline', 'ውድቅ አድርግ')}</button>
        </div>}
      </article>)}
    </section>
  </>
}
