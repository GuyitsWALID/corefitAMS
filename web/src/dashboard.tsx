import { useState } from 'react'
import { ArrowUp, ArrowDown, CalendarDays, ClipboardCheck, ChartColumn, Users, History, Zap } from 'lucide-react'
import { defaults, library, loadLayout, scopeKey, widgets, type Layout, type Widget } from './layout'
import { scopeLabel, type WorkspaceAssignment } from './workspace'
import './dashboard.css'

const icons = {calendar:CalendarDays,pending:ClipboardCheck,coverage:ChartColumn,overview:Users,activity:History,shortcuts:Zap}
const empty = {
  calendar:'No upcoming events.', pending:'No tasks loaded.', coverage:'No completed assessments.',
  overview:'No athlete records loaded.', activity:'No recent activity.', shortcuts:'Choose an available task.'
}

export default function Dashboard({storageKey,scopes,target,open}:{
  storageKey:string, scopes:WorkspaceAssignment[], target?:WorkspaceAssignment, open:(id:string)=>void
}) {
  const [layout,setLayout] = useState(()=>loadLayout(storageKey))
  const [editing,edit] = useState(false)
  const [feedback,report] = useState('')
  const row = layout.scope ? scopes.find(r=>scopeKey(r)===layout.scope) : target
  const permitted = library(row)
  const order = [...new Set([...layout.order,...permitted])].filter(id=>permitted.includes(id))
  const shown = order.filter(id=>!layout.hidden.includes(id))
  const links = [['entry','Record attempts'],['finalize','Finalize results']].filter(([id])=>row?.actions.includes(id))
  if (row?.role==='organization_administrator' && row.actions.includes('manage_invitations')) links.push(['manage','Invitations'])
  function save(next:Layout) {
    setLayout(next)
    try {
      localStorage.setItem(storageKey,JSON.stringify(next))
      report('Saved on this device.')
    } catch { report('Changes apply until you leave this page.') }
  }
  function move(index:number,offset:number) {
    const next = [...order]
    next.splice(index+offset,0,...next.splice(index,1))
    save({...layout,order:next})
  }
  function toggle(key:'wide'|'hidden',id:Widget) {
    const list=layout[key]
    save({...layout,[key]:list.includes(id)?list.filter(item=>item!==id):[...list,id]})
  }
  return <div className="dashboard">
    <div className="dash-head">
      <div><h2>{scopes[0].organization_name}</h2><p>{row ? scopeLabel(row) : 'Choose an available scope'} · {layout.period}</p></div>
      <button className="primary" aria-expanded={editing} onClick={()=>edit(!editing)}>{editing?'Done':'Customize dashboard'}</button>
    </div>
    {layout.scope && !row && <p role="alert">Your saved scope is unavailable. Choose another scope to show widgets.</p>}
    {editing && <section className="panel">
      <h2>Dashboard preferences</h2>
      <div className="switchers">
        <label>Preferred scope<select aria-label="Preferred scope" value={layout.scope}
          onChange={e=>save({...layout,scope:e.target.value})}>
          <option value="">Use active assignment</option>
          {layout.scope && !row && <option disabled value={layout.scope}>Unavailable</option>}
          {scopes.map(item=><option key={item.assignment_id} value={scopeKey(item)}>{scopeLabel(item)} · {item.role.replaceAll('_',' ')}</option>)}
        </select></label>
        <label>Reporting period<select aria-label="Reporting period" value={layout.period} onChange={e=>save({...layout,period:e.target.value})}>
          {['7 days','30 days','90 days'].map(p=><option key={p}>{p}</option>)}
        </select></label>
        <label>Landing page<select aria-label="Landing page" value={layout.landing} onChange={e=>save({...layout,landing:e.target.value})}>
          <option value="">Assessments</option><option value="dashboard">Dashboard</option><option value="notifications">Notifications</option>
        </select></label>
      </div>
      <h3>Widget library</h3>
      {order.map((id,index)=><div className="widget-row" key={id}>
        <label className="check"><input type="checkbox" checked={!layout.hidden.includes(id)} onChange={()=>toggle('hidden',id)}/>{widgets[id]}</label>
        <div className="actions">
          <button aria-pressed={layout.wide.includes(id)} aria-label={'Full width '+widgets[id]} onClick={()=>toggle('wide',id)}>Full width</button>
          <button aria-label={'Move up '+widgets[id]} disabled={index===0} onClick={()=>move(index,-1)}><ArrowUp/></button>
          <button aria-label={'Move down '+widgets[id]} disabled={index===order.length-1} onClick={()=>move(index,1)}><ArrowDown/></button>
        </div>
      </div>)}
      <button onClick={()=>save(defaults())}>Reset to role defaults</button>
      <p role="status">{feedback}</p>
    </section>}
    <div className="widget-grid">
      {shown.map(id=>{
        const Icon=icons[id]
        return <section key={id} className={layout.wide.includes(id)?'wide':''}>
          <Icon/><h3>{widgets[id]}</h3>
          {id==='shortcuts' && row===target && links.length ? links.map(([action,label])=>
            <button key={action} onClick={()=>open(action)}>{label}</button>)
            : <p>{id==='shortcuts' && row!==target?'Select this assignment in the header to use shortcuts.':empty[id]}</p>}
        </section>
      })}
    </div>
    {row && !shown.length && <p>{order.length?'All widgets are hidden.':'No widgets available for this assignment.'}</p>}
  </div>
}
