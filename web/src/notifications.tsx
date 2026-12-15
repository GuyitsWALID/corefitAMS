import { useState } from 'react'
import { tr } from './i18n'
import type { Notice } from './notices'

const categories = ['Assessment reminders','Development reviews','Report updates'] as const
const categoriesAm: Record<Category, string> = {
  'Assessment reminders': 'የምዘና ማስታወሻዎች',
  'Development reviews': 'የእድገት ግምገማዎች',
  'Report updates': 'የሪፖርት ማሻሻያዎች'
}
type Category = typeof categories[number]
type Schedule = 'Off' | 'Daily' | 'Weekly'
const scheduleAm: Record<Schedule, string> = { Off: 'ዝግ', Daily: 'ዕለታዊ', Weekly: 'ሳምንታዊ' }
interface Choices {
  email: Category[]
  summary: Schedule
  push: boolean
}

function readChoices(key: string): Choices {
  const fallback: Choices = { email: [], summary:'Off', push:false }
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null')
    if (saved && Array.isArray(saved.email) && ['Off','Daily','Weekly'].includes(saved.summary))
      return { email: categories.filter(c=>saved.email.includes(c)), summary:saved.summary, push:saved.push===true }
  } catch { return fallback }
  return fallback
}

const labelsEn = {entry:'Record attempts', finalize:'Finalize results', manage_invitations:'Staff invitations'}
const labelsAm = {entry:'ሙከራዎችን መዝግብ', finalize:'ውጤቶችን አጠናቅቅ', manage_invitations:'የሠራተኞች ግብዣዎች'}
interface Props {
  account: string
  items: Notice[]
  connected: boolean
  read: Set<string>
  mark: (id:string) => void
  open: (item:Notice) => void
  am?: boolean
}

export default function Notifications({ account, items, connected, read, mark, open, am = false }: Props) {
  const t = tr(am)
  const labels = am ? labelsAm : labelsEn
  const key = 'ams:notifications:' + account
  const [choices, setChoices] = useState(() => readChoices(key))
  const [permission, setPermission] = useState(() =>
    'Notification' in window && 'PushManager' in window ? Notification.permission : 'unsupported')
  const [requesting, setRequesting] = useState(false)
  const [message, setMessage] = useState('')
  function change(update: Partial<Choices>) {
    const next = {...choices,...update}
    setChoices(next)
    try {
      sessionStorage.setItem(key,JSON.stringify(next))
      setMessage(t('Saved in this tab.', 'በዚህ ትር ውስጥ ተቀምጧል።'))
    } catch { setMessage(t('Unable to save in this tab.', 'በዚህ ትር ውስጥ ማስቀመጥ አልተቻለም።')) }
  }
  async function optIn() {
    setRequesting(true)
    try {
      const result = await Notification.requestPermission()
      setPermission(result)
      change({ push:result==='granted' })
    } catch { setMessage(t('Permission request unavailable. Email choices are unchanged.', 'የፈቃድ ጥያቄ አይገኝም። የኢሜይል ምርጫዎች አልተቀየሩም።')) }
    finally { setRequesting(false) }
  }
  const unread = items.filter(item=>!item.read_at && !read.has(item.id))
  return <div className="split-layout">
  <section className="panel">
    <div className="row-card-head">
      <h2>{t('History', 'ታሪክ')}</h2>
      {connected && <span className="pill" role="status">{am ? `${unread.length} ያልተነበቡ · ${items.length} ጠቅላላ` : `${unread.length} unread · ${items.length} total`}</span>}
    </div>
    {!connected && <p>{t('Notification history is not connected yet.', 'የማሳወቂያ ታሪክ ገና አልተገናኘም።')}</p>}
    {connected && !items.length && <p>{t('No notifications in this workspace.', 'በዚህ የሥራ ቦታ ውስጥ ማሳወቂያ የለም።')}</p>}
    {items.map(item=><div className="row-card" key={item.id}>
      <div className="row-card-head">
        <strong>{!(item.read_at || read.has(item.id)) && <span className="unread-dot" aria-hidden="true"/>}{labels[item.required_action]}</strong>
        {item.read_at || read.has(item.id) ? <span className="pill">{t('Read', 'ተነቧል')}</span> : <span className="pill pill-accent">{t('Unread', 'ያልተነበበ')}</span>}
      </div>
      <p>{item.category} · {t('Due', 'የመጨረሻ ቀን')} <time dateTime={item.due_at}>{new Date(item.due_at).toUTCString()}</time></p>
      <div className="actions">
        <button className="secondary" onClick={()=>open(item)}>{t('Open workspace task', 'የሥራ ቦታ ተግባር ክፈት')}</button>
        {!(item.read_at || read.has(item.id)) && <button onClick={()=>mark(item.id)}>{t('Mark as read', 'እንደተነበበ ምልክት አድርግ')}</button>}
      </div>
    </div>)}
  </section>
  <section className="panel">
    <h2>{t('Notification preferences', 'የማሳወቂያ ምርጫዎች')}</h2>
    <p>{t('These settings apply to this tab. Account sync, email summaries and push delivery are not connected yet.', 'እነዚህ ቅንብሮች ለዚህ ትር ብቻ ይሠራሉ። የመለያ ማመሳሰል፣ የኢሜይል ማጠቃለያ እና የፑሽ ማሳወቂያ ገና አልተገናኙም።')}</p>
    <div className="callout">
      <label className="check"><input disabled checked type="checkbox" readOnly/>{t('Security and administrative notices', 'የደህንነት እና የአስተዳደር ማሳወቂያዎች')}</label>
      <p>{t('Essential notices stay on even when optional alerts are off.', 'አማራጭ ማሳወቂያዎች ቢዘጉም አስፈላጊ ማሳወቂያዎች ክፍት ሆነው ይቆያሉ።')}</p>
    </div>
    <fieldset disabled={requesting}>
      <legend>{t('Optional email alerts', 'አማራጭ የኢሜይል ማሳወቂያዎች')}</legend>
      {categories.map(category=><label className="check" key={category}>
        <input type="checkbox" checked={choices.email.includes(category)} onChange={event=>
          change({email:event.target.checked ? [...choices.email,category] : choices.email.filter(c=>c!==category)})}/>
        {am ? categoriesAm[category] : category}
      </label>)}
      <label>{t('Email summary', 'የኢሜይል ማጠቃለያ')}<select aria-label={t('Email summary', 'የኢሜይል ማጠቃለያ')} value={choices.summary}
        onChange={e=>change({summary:e.target.value as Schedule})}>
        {(['Off','Daily','Weekly'] as const).map(period=><option key={period} value={period}>{am ? scheduleAm[period] : period}</option>)}
      </select></label>
      {choices.summary !== 'Off' && <div className="callout">{am ? scheduleAm[choices.summary] : choices.summary} {t('summary preview', 'የማጠቃለያ ቅድመ-እይታ')} · {choices.email.length
        ? choices.email.map(c => am ? categoriesAm[c] : c).join(', ') : t('No optional alerts selected', 'ምንም አማራጭ ማሳወቂያ አልተመረጠም')}. {t('Essential notices stay separate.', 'አስፈላጊ ማሳወቂያዎች ተለይተው ይቆያሉ።')}</div>}
      {permission==='unsupported' ? <p>{t('Browser push is unavailable.', 'የአሳሽ ማሳወቂያ አይገኝም።')}</p> :
        permission==='denied' ? <p>{t('Push blocked. Change browser permissions to opt in.', 'ማሳወቂያ ታግዷል። ለማንቃት የአሳሽ ፈቃዶችን ይቀይሩ።')}</p> :
        choices.push && permission==='granted' ? <button className="secondary" onClick={()=>change({push:false})}>{t('Turn off push preference', 'የፑሽ ማሳወቂያ አጥፋ')}</button>
          : <button className="primary" onClick={optIn}>{t('Allow browser notifications', 'የአሳሽ ማሳወቂያዎችን ፍቀድ')}</button>}
    </fieldset>
    <p role="status">{message}</p>
  </section></div>
}
