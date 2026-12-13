import { useState } from 'react'

const categories = ['Assessment reminders','Development reviews','Report updates'] as const
type Category = typeof categories[number]
type Schedule = 'Off' | 'Daily' | 'Weekly'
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

export function Notifications({ account }: { account:string }) {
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
      setMessage('Saved in this tab.')
    } catch { setMessage('Unable to save in this tab.') }
  }
  async function optIn() {
    setRequesting(true)
    try {
      const result = await Notification.requestPermission()
      setPermission(result)
      change({ push:result==='granted' })
    } catch { setMessage('Permission request unavailable. Email choices are unchanged.') }
    finally { setRequesting(false) }
  }
  return <section className="panel">
    <h2>Notification preferences</h2>
    <p>These settings apply to this tab. Account sync, email summaries and push delivery are not connected yet.</p>
    <label className="check"><input disabled checked type="checkbox" readOnly/>Security and administrative notices</label>
    <p>Essential notices stay on even when optional alerts are off.</p>
    <fieldset disabled={requesting}>
      <legend>Optional email alerts</legend>
      {categories.map(category=><label className="check" key={category}>
        <input type="checkbox" checked={choices.email.includes(category)} onChange={event=>
          change({email:event.target.checked ? [...choices.email,category] : choices.email.filter(c=>c!==category)})}/>
        {category}
      </label>)}
      <label>Email summary<select aria-label="Email summary" value={choices.summary}
        onChange={e=>change({summary:e.target.value as Schedule})}>
        {['Off','Daily','Weekly'].map(period=><option key={period}>{period}</option>)}
      </select></label>
      {permission==='unsupported' ? <p>Browser push is unavailable.</p> :
        permission==='denied' ? <p>Push blocked. Change browser permissions to opt in.</p> :
        choices.push && permission==='granted' ? <button onClick={()=>change({push:false})}>Turn off push preference</button>
          : <button onClick={optIn}>Allow browser notifications</button>}
    </fieldset>
    <p role="status">{message}</p>
  </section>
}
