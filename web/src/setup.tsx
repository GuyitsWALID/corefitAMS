import { useState } from 'react'
import { motion } from 'motion/react'
import { CheckCircle2, Circle, MapPin } from 'lucide-react'
import './organizations.css'

const sports = ['Basketball','Athletics','Volleyball','Swimming','General fitness','Other sports']
const amharic = ['ቅርጫት ኳስ','አትሌቲክስ','መረብ ኳስ','ዋና','አጠቃላይ የአካል ብቃት','ሌሎች ስፖርቶች']
interface Setup {
  branch:string
  site:string
  football:boolean
  individual:boolean
  confirmed:boolean
}
export function setupKey(account:string, org:string) {
  return 'ams:setup:'+account+':'+org
}
export function loadSetup(key:string):Setup {
  const defaults = {branch:'Main branch', site:'Main site', football:false, individual:false, confirmed:false}
  try { return {...defaults,...JSON.parse(sessionStorage.getItem(key) ?? '{}')} }
  catch { return defaults }
}

export default function SetupPanel({ storageKey, name, am, exit }: {
  storageKey:string, name:string, am:boolean, exit:()=>void
}) {
  const [info, setInfo] = useState(()=>loadSetup(storageKey))
  const [status, setStatus] = useState('')
  const steps = [info.confirmed,info.football]
  const count = steps.filter(Boolean).length
  function update(change:Partial<Setup>) {
    const next = {...info,...change}
    setInfo(next)
    try {
      sessionStorage.setItem(storageKey,JSON.stringify(next))
      setStatus('Progress saved in this tab.')
    } catch { setStatus('Could not save your progress.') }
  }
  return <section className="panel setup">
    <div className="setup-head">
      <div>
        <small>{name} · Local preview</small>
        <h2>Finish setting up your workspace</h2>
        <p>Continue where you left off. You can add staff and teams later.</p>
      </div>
      <span className="pill pill-accent">{count} of 2 complete</span>
    </div>
    <div className="progress-track" aria-hidden="true">
      <motion.div
        className="progress-fill"
        initial={false}
        animate={{ width: `${(count / 2) * 100}%` }}
        transition={{ type: 'spring', bounce: 0, duration: 0.4 }}
      />
    </div>
    <progress className="sr-only" aria-label="Setup progress" max={2} value={count}/>
    <div className="setup-step">
      <h3>{info.confirmed ? <CheckCircle2/> : <MapPin/>} Your first location</h3>
      <form className="org-form" onSubmit={e=>{
        e.preventDefault()
        if (!info.branch.trim() || !info.site.trim()) return setStatus('Name both locations before confirming.')
        update({confirmed:true,branch:info.branch.trim(),site:info.site.trim()})
      }}>
        <div className="org-grid">
          <label>Default branch<input required maxLength={80} value={info.branch}
            onChange={e=>update({branch:e.target.value,confirmed:false})}/></label>
          <label>Default site<input required maxLength={80} value={info.site}
            onChange={e=>update({site:e.target.value,confirmed:false})}/></label>
        </div>
        <button className="primary">Confirm location</button>
      </form>
    </div>
    <div className="setup-step">
      <h3>{info.football?<CheckCircle2/>:<Circle/>} {am?'ስፖርት':'Sports and activities'}</h3>
      <label className="check"><input type="checkbox" checked={info.football}
        onChange={e=>update({football:e.target.checked})}/>{am?'እግር ኳስ':'Football'}</label>
      <div className="sport-list">{sports.map((sport,index)=><label className="check" key={sport}>
        <input disabled type="checkbox"/>{am?amharic[index]:sport} · {am?'በቅርብ ቀን':'Coming soon'}
      </label>)}</div>
    </div>
    <div className="setup-step">
      <h3>Optional setup</h3>
      <label className="check"><input type="checkbox" checked={info.individual}
        onChange={e=>update({individual:e.target.checked})}/>Work with individual athletes</label>
      <p>{info.individual?'Teams are optional for individual athletes.':'You can set up teams and staff assignments later.'}</p>
    </div>
    <p role="status">{status}</p>
    <button className="primary" onClick={exit}>{count===2?'Return to workspace':'Finish later'}</button>
  </section>
}
