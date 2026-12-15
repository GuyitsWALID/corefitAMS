import { useState } from 'react'
import { motion } from 'motion/react'
import { CheckCircle2, Circle, MapPin } from 'lucide-react'
import { tr } from './i18n'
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
  const t = tr(am)
  const [info, setInfo] = useState(()=>loadSetup(storageKey))
  const [status, setStatus] = useState('')
  const steps = [info.confirmed,info.football]
  const count = steps.filter(Boolean).length
  function update(change:Partial<Setup>) {
    const next = {...info,...change}
    setInfo(next)
    try {
      sessionStorage.setItem(storageKey,JSON.stringify(next))
      setStatus(t('Progress saved in this tab.', 'ሂደቱ በዚህ ትር ውስጥ ተቀምጧል።'))
    } catch { setStatus(t('Could not save your progress.', 'ሂደትዎን ማስቀመጥ አልተቻለም።')) }
  }
  return <section className="panel setup">
    <div className="setup-head">
      <div>
        <small>{name} · {t('Local preview', 'አካባቢያዊ ቅድመ-እይታ')}</small>
        <h2>{t('Finish setting up your workspace', 'የሥራ ቦታዎን ማዋቀር ያጠናቅቁ')}</h2>
        <p>{t('Continue where you left off. You can add staff and teams later.', 'ካቆሙበት ይቀጥሉ። ሠራተኞችን እና ቡድኖችን በኋላ ማከል ይችላሉ።')}</p>
      </div>
      <span className="pill pill-accent">{am ? `${count} ከ 2 ተጠናቋል` : `${count} of 2 complete`}</span>
    </div>
    <div className="progress-track" aria-hidden="true">
      <motion.div
        className="progress-fill"
        initial={false}
        animate={{ width: `${(count / 2) * 100}%` }}
        transition={{ type: 'spring', bounce: 0, duration: 0.4 }}
      />
    </div>
    <progress className="sr-only" aria-label={t('Setup progress', 'የማዋቀር ሂደት')} max={2} value={count}/>
    <div className="setup-step">
      <h3>{info.confirmed ? <CheckCircle2/> : <MapPin/>} {t('Your first location', 'የመጀመሪያ ቦታዎ')}</h3>
      <form className="org-form" onSubmit={e=>{
        e.preventDefault()
        if (!info.branch.trim() || !info.site.trim()) return setStatus(t('Name both locations before confirming.', 'ከማረጋገጥዎ በፊት ሁለቱንም ቦታዎች ይሰይሙ።'))
        update({confirmed:true,branch:info.branch.trim(),site:info.site.trim()})
      }}>
        <div className="org-grid">
          <label>{t('Default branch', 'ዋና ቅርንጫፍ')}<input required maxLength={80} value={info.branch}
            onChange={e=>update({branch:e.target.value,confirmed:false})}/></label>
          <label>{t('Default site', 'ዋና ጣቢያ')}<input required maxLength={80} value={info.site}
            onChange={e=>update({site:e.target.value,confirmed:false})}/></label>
        </div>
        <button className="primary">{t('Confirm location', 'ቦታውን አረጋግጥ')}</button>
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
      <h3>{t('Optional setup', 'አማራጭ ማዋቀር')}</h3>
      <label className="check"><input type="checkbox" checked={info.individual}
        onChange={e=>update({individual:e.target.checked})}/>{t('Work with individual athletes', 'ከግለሰብ አትሌቶች ጋር ሥራ')}</label>
      <p>{info.individual ? t('Teams are optional for individual athletes.', 'ለግለሰብ አትሌቶች ቡድኖች አማራጭ ናቸው።') : t('You can set up teams and staff assignments later.', 'ቡድኖችን እና የሠራተኞች ምደባን በኋላ ማዋቀር ይችላሉ።')}</p>
    </div>
    <p role="status">{status}</p>
    <button className="primary" onClick={exit}>{count===2 ? t('Return to workspace', 'ወደ ሥራ ቦታ ተመለስ') : t('Finish later', 'በኋላ አጠናቅቅ')}</button>
  </section>
}
