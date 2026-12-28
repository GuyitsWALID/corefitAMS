import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { categoryLabel, tr } from './i18n'
import { isCycleNotice, type Notice } from './notices'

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

function confirmedChoices(data: unknown): Choices | null {
  if (!data || typeof data !== 'object' || !('optional_categories' in data) ||
      !Array.isArray(data.optional_categories) || !('push_enabled' in data) ||
      typeof data.push_enabled !== 'boolean' || !('summary' in data) ||
      !['none', 'daily', 'weekly'].includes(String(data.summary))) return null
  const selected = data.optional_categories
  return { email: categories.filter(c => selected.includes(c)), summary: fromBackendSummary(data.summary), push: data.push_enabled }
}

const labelsEn = {
  entry: 'Record attempts',
  finalize: 'Finalize results',
  manage_invitations: 'Staff invitations',
  view_cycle: 'Assessment cycle activated',
}
const labelsAm = {
  entry: 'ሙከራዎችን መዝግብ',
  finalize: 'ውጤቶችን አጠናቅቅ',
  manage_invitations: 'የሠራተኞች ግብዣዎች',
  view_cycle: 'የምዘና ዙር ነቅቷል',
}
interface Props {
  api?: SupabaseClient
  account: string
  items: Notice[]
  connected: boolean
  read: Set<string>
  mark: (id:string) => void
  open: (item:Notice) => void
  am?: boolean
}

function toBackendSummary(s: Schedule): 'none' | 'daily' | 'weekly' {
  return s === 'Daily' ? 'daily' : s === 'Weekly' ? 'weekly' : 'none'
}

function fromBackendSummary(s: unknown): Schedule {
  return s === 'daily' ? 'Daily' : s === 'weekly' ? 'Weekly' : 'Off'
}

export default function Notifications({ api, account, items, connected, read, mark, open, am = false }: Props) {
  const t = tr(am)
  const labels = am ? labelsAm : labelsEn
  const [choices, setChoices] = useState<Choices>({ email: [], summary: 'Off', push: false })
  const [state, setState] = useState<'loading' | 'ready' | 'saving' | 'failed'>('loading')
  const [permission, setPermission] = useState(() =>
    'Notification' in window && 'PushManager' in window ? Notification.permission : 'unsupported')
  const [requesting, setRequesting] = useState(false)
  const [message, setMessage] = useState('')

  useEffect(() => {
    if (!api) return
    let active = true
    async function loadPrefs() {
      const res = await api!.rpc('staff_notice_command', { payload: { operation: 'get_preferences' } })
      if (!active) return
      const next = !res.error && confirmedChoices(res.data)
      if (!next) return setState('failed')
      setChoices(next)
      setState('ready')
    }
    void loadPrefs()
    return () => { active = false }
  }, [api, account])

  async function change(update: Partial<Choices>) {
    if (!api || state !== 'ready') return
    const next = {...choices,...update}
    setState('saving')
    setMessage('')
    const res = await api.rpc('staff_notice_command', {
      payload: {
        operation: 'save_preferences',
        optional_enabled: next.email.length > 0,
        optional_categories: next.email,
        push_enabled: next.push,
        summary: toBackendSummary(next.summary)
      }
    })
    const saved = !res.error && confirmedChoices(res.data)
    setState('ready')
    if (!saved) return setMessage(t('Could not save preferences.', 'ምርጫዎችን ማስቀመጥ አልተቻለም።'))
    setChoices(saved)
    setMessage(t('Preferences saved to your account.', 'ምርጫዎች ወደ መለያዎ ተቀምጠዋል።'))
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
  return <div className="notifications-layout">
  <section className="panel">
    <div className="row-card-head">
      <h2>{t('History', 'ታሪክ')}</h2>
      {connected && <span className="pill" role="status">{am ? `${unread.length} ያልተነበቡ · ${items.length} ጠቅላላ` : `${unread.length} unread · ${items.length} total`}</span>}
    </div>
    {!connected && <p>{t('Notification history is not connected yet.', 'የማሳወቂያ ታሪክ ገና አልተገናኘም።')}</p>}
    {connected && !items.length && <p>{t('No notifications in this workspace.', 'በዚህ የሥራ ቦታ ውስጥ ማሳወቂያ የለም።')}</p>}
    {items.map(item => {
      const cycleNotice = isCycleNotice(item)
      const heading = item.title
        ? item.title
        : cycleNotice
          ? t('Assessment cycle activated', 'የምዘና ዙር ነቅቷል')
          : labels[item.required_action]
      return <div className="row-card" key={item.id}>
      <div className="row-card-head">
        <strong>{!(item.read_at || read.has(item.id)) && <span className="unread-dot" aria-hidden="true"/>}{heading}</strong>
        {item.read_at || read.has(item.id) ? <span className="pill">{t('Read', 'ተነቧል')}</span> : <span className="pill pill-accent">{t('Unread', 'ያልተነበበ')}</span>}
      </div>
      <p>{categoryLabel(item.category, am)} · {t('Due', 'የመጨረሻ ቀን')} <time dateTime={item.due_at}>{new Date(item.due_at).toUTCString()}</time></p>
      <div className="actions">
        <button className="secondary" onClick={()=>open(item)}>
          {cycleNotice ? t('View cycle requirements', 'የዙር መስፈርቶችን ይመልከቱ') : t('Open workspace task', 'የሥራ ቦታ ተግባር ክፈት')}
        </button>
        {!(item.read_at || read.has(item.id)) && <button onClick={()=>mark(item.id)}>{t('Mark as read', 'እንደተነበበ ምልክት አድርግ')}</button>}
      </div>
    </div>})}
  </section>
  <section className="panel notifications-prefs-panel">
    <h2>{t('Notification preferences', 'የማሳወቂያ ምርጫዎች')}</h2>
    <p>{t('Preferences sync to your staff account. Mandatory security and administrative notices always remain active.', 'ምርጫዎች ከሠራተኛ መለያዎ ጋር ይመሳሰላሉ። አስገዳጅ የደህንነት እና የአስተዳደር ማሳወቂያዎች ሁልጊዜ ንቁ ሆነው ይቆያሉ።')}</p>
    <div className="callout">
      <label className="check"><input disabled checked type="checkbox" readOnly/>{t('Security and administrative notices', 'የደህንነት እና የአስተዳደር ማሳወቂያዎች')}</label>
      <p>{t('Essential notices stay on even when optional alerts are off.', 'አማራጭ ማሳወቂያዎች ቢዘጉም አስፈላጊ ማሳወቂያዎች ክፍት ሆነው ይቆያሉ።')}</p>
    </div>
    {state === 'failed' ? <p role="alert">{t('Could not load preferences.', 'ምርጫዎችን መጫን አልተቻለም።')}</p> :
      state === 'loading' ? <p role="status">{t('Loading preferences…', 'ምርጫዎችን በመጫን ላይ…')}</p> :
    <fieldset className="setup-step" disabled={requesting || state === 'saving'}>
      <legend>{t('Optional email alerts', 'አማራጭ የኢሜይል ማሳወቂያዎች')}</legend>
      <div className="notifications-checks">
        {categories.map(category=><label className="check" key={category}>
          <input type="checkbox" checked={choices.email.includes(category)} onChange={event=>
            change({email:event.target.checked ? [...choices.email,category] : choices.email.filter(c=>c!==category)})}/>
          {am ? categoriesAm[category] : category}
        </label>)}
      </div>
      <label>{t('Email summary', 'የኢሜይል ማጠቃለያ')}<select aria-label={t('Email summary', 'የኢሜይል ማጠቃለያ')} value={choices.summary}
        onChange={e=>change({summary:e.target.value as Schedule})}>
        {(['Off','Daily','Weekly'] as const).map(period=><option key={period} value={period}>{am ? scheduleAm[period] : period}</option>)}
      </select></label>
      {choices.summary !== 'Off' && <div className="callout">{am ? scheduleAm[choices.summary] : choices.summary} {t('summary preview', 'የማጠቃለያ ቅድመ-እይታ')} · {choices.email.length
        ? choices.email.map(c => am ? categoriesAm[c] : c).join(', ') : t('No optional alerts selected', 'ምንም አማራጭ ማሳወቂያ አልተመረጠም')}. {t('Essential notices stay separate.', 'አስፈላጊ ማሳወቂያዎች ተለይተው ይቆያሉ።')}</div>}
      <div className="actions">
        {permission==='unsupported' ? <p>{t('Browser push is unavailable.', 'የአሳሽ ማሳወቂያ አይገኝም።')}</p> :
          permission==='denied' ? <p>{t('Push blocked. Change browser permissions to opt in.', 'ማሳወቂያ ታግዷል። ለማንቃት የአሳሽ ፈቃዶችን ይቀይሩ።')}</p> :
          choices.push && permission==='granted' ? <button type="button" className="secondary" onClick={()=>change({push:false})}>{t('Turn off push preference', 'የፑሽ ማሳወቂያ አጥፋ')}</button>
            : <button type="button" className="primary" onClick={optIn}>{t('Allow browser notifications', 'የአሳሽ ማሳወቂያዎችን ፍቀድ')}</button>}
      </div>
    </fieldset>}
    {message && <p role="status">{message}</p>}
  </section></div>
}
