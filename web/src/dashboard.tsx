import { useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { ArrowUp, ArrowDown, CalendarDays, ClipboardCheck, ChartColumn, Users, History, Zap, SlidersHorizontal, X } from 'lucide-react'
import { defaults, library, loadLayout, scopeKey, widgets, type Layout, type Widget } from './layout'
import { scopeLabel, type WorkspaceAssignment } from './workspace'
import './dashboard.css'

const icons = {calendar:CalendarDays,pending:ClipboardCheck,coverage:ChartColumn,overview:Users,activity:History,shortcuts:Zap}
const empty = {
  calendar:'No upcoming events scheduled in this reporting window.',
  pending:'All pending tasks and approvals are up to date.',
  coverage:'No completed assessments recorded for this period yet.',
  overview:'No athlete records loaded for the selected scope.',
  activity:'No recent activity in this assignment scope.',
  shortcuts:'Choose an available task to get started.'
}
const spring = { type: 'spring' as const, bounce: 0, duration: 0.35 }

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
      <div>
        <h2>{scopes[0].organization_name}</h2>
        <p>{row ? scopeLabel(row) : 'Choose an available scope'} · {layout.period}</p>
      </div>
      <button className="primary" aria-expanded={editing} onClick={()=>edit(!editing)}>
        <SlidersHorizontal aria-hidden="true" />
        {editing ? 'Done' : 'Customize dashboard'}
      </button>
    </div>

    <div className="kpi-strip">
      <div className="kpi-tile">
        <span>Active scope</span>
        <strong>{row ? scopeLabel(row) : 'Unavailable'}</strong>
      </div>
      <div className="kpi-tile">
        <span>Reporting period</span>
        <strong>{layout.period}</strong>
      </div>
      <div className="kpi-tile">
        <span>Visible widgets</span>
        <strong>{shown.length} / {order.length}</strong>
      </div>
      <div className="kpi-tile">
        <span>Role</span>
        <strong>{row ? row.role.replaceAll('_', ' ') : '—'}</strong>
      </div>
    </div>

    {layout.scope && !row && <div className="callout" role="alert">Your saved scope is unavailable. Choose another scope to show widgets.</div>}

    <AnimatePresence>
      {editing && <>
        <motion.div
          className="sheet-scrim"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          onClick={() => edit(false)}
        />
        <motion.section
          className="sheet-panel"
          aria-label="Dashboard preferences"
          initial={{ x: '100%' }}
          animate={{ x: 0 }}
          exit={{ x: '100%' }}
          transition={spring}
        >
          <div className="sheet-header">
            <div>
              <h2>Dashboard preferences</h2>
              <p>Reorder, resize, or hide widgets for this workspace.</p>
            </div>
            <button className="secondary" onClick={() => edit(false)} aria-label="Done"><X aria-hidden="true"/>Done</button>
          </div>
          <div className="sheet-controls">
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
          <h3 className="sheet-section-title">Widget library</h3>
          <div className="widget-list">
            {order.map((id,index)=><div className="widget-row" key={id}>
              <label className="check"><input type="checkbox" checked={!layout.hidden.includes(id)} onChange={()=>toggle('hidden',id)}/>{widgets[id]}</label>
              <div className="actions">
                <button className="secondary" aria-pressed={layout.wide.includes(id)} aria-label={'Full width '+widgets[id]} onClick={()=>toggle('wide',id)}>Full width</button>
                <button className="secondary" aria-label={'Move up '+widgets[id]} disabled={index===0} onClick={()=>move(index,-1)}><ArrowUp/></button>
                <button className="secondary" aria-label={'Move down '+widgets[id]} disabled={index===order.length-1} onClick={()=>move(index,1)}><ArrowDown/></button>
              </div>
            </div>)}
          </div>
          <div className="sheet-footer">
            <button className="secondary" onClick={()=>save(defaults())}>Reset to role defaults</button>
            <p role="status">{feedback}</p>
          </div>
        </motion.section>
      </>}
    </AnimatePresence>

    <div className="widget-grid">
      {shown.map(id=>{
        const Icon=icons[id]
        return <motion.section layout transition={spring} key={id} className={layout.wide.includes(id)?'wide':''}>
          <div className="widget-card-head">
            <span className="icon-tile"><Icon/></span>
            <div>
              <h3>{widgets[id]}</h3>
              <small>{row ? scopeLabel(row) : 'Scope'} · {layout.period}</small>
            </div>
          </div>
          <div className="widget-body">
            {id==='shortcuts' && row===target && links.length ? <div className="actions">
              {links.map(([action,label])=>
                <button className="secondary" key={action} onClick={()=>open(action)}>{label}</button>)}
            </div>
              : <p>{id==='shortcuts' && row!==target?'Select this assignment in the header to use shortcuts.':empty[id]}</p>}
          </div>
        </motion.section>
      })}
    </div>
    {row && !shown.length && <div className="callout">{order.length?'All widgets are hidden.':'No widgets available for this assignment.'}</div>}
  </div>
}
