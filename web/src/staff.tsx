import { useState } from 'react'
import { loadSetup, setupKey } from './setup'
import type { WorkspaceAssignment } from './workspace'

const templates = {
  performance_coach:['entry'],
  head_coach:['entry','finalize'],
  branch_manager:['entry'],
  organization_administrator:['manage_invitations']
}
type Role = keyof typeof templates
const permissions = {entry:'Record attempts', finalize:'Finalize results', register_athletes:'Register athletes', manage_invitations:'Manage invitations'}
interface Assignment {
  id:string
  name:string
  role:Role
  branch:string
  site:string
  team:string
  actions:string[]
}
interface Directory {
  branches:string[]
  sites:{branch:string,name:string}[]
  teams:string[]
  assignments:Assignment[]
}
const title = (value:string) => value.replaceAll('_',' ').replace(/\b\w/g,c=>c.toUpperCase())

export default function StaffEditor({ account, target }: {account:string,target:WorkspaceAssignment}) {
  const setup = loadSetup(setupKey(account,target.organization_id))
  const key = ['ams:staff',account,target.organization_id,target.assignment_id,target.branch_id,target.site_id,target.team_id].join(':')
  const branch = target.branch_id || setup.branch || 'Main branch'
  const site = target.site_id || setup.site || 'Main site'
  const [directory, setDirectory] = useState<Directory>(()=>JSON.parse(sessionStorage.getItem(key) ?? 'null') ??
    {branches:[branch],sites:[{branch,name:site}],teams:target.team_id?[target.team_id]:[],assignments:[]})
  const allowed = (role:Role, action:string) => target.actions.includes(action)
    && (action!=='manage_invitations' || role==='organization_administrator')
  const defaults = (role:Role) => templates[role].filter(action=>allowed(role,action))
  const fresh = ():Assignment=>({id:crypto.randomUUID(),name:'',role:'performance_coach',branch,site,
    team:target.team_id ?? '',actions:defaults('performance_coach')})
  const [draft, setDraft] = useState(fresh)
  const [message, setMessage] = useState('')
  const sites = directory.sites.filter(item=>item.branch===draft.branch)
  const change = (patch:Partial<Assignment>)=>{ setDraft({...draft,...patch}); setMessage('') }
  function persist(next:Directory, message:string) {
    try {
      sessionStorage.setItem(key,JSON.stringify(next))
      setDirectory(next)
      setMessage(message)
      return true
    } catch { setMessage('Could not save in this tab.'); return false }
  }
  function add(kind:'Branch'|'Site'|'Team') {
    return <form onSubmit={event=>{
      event.preventDefault()
      const name = String(new FormData(event.currentTarget).get('name')).trim()
      const names = kind==='Branch'?directory.branches:kind==='Site'?sites.map(s=>s.name):directory.teams
      if (!name || names.some(n=>n.toLowerCase()===name.toLowerCase())) return setMessage('Choose a unique name.')
      const next = {...directory}
      if (kind==='Branch') next.branches=[...directory.branches,name]
      if (kind==='Site') next.sites=[...directory.sites,{branch:draft.branch,name}]
      if (kind==='Team') next.teams=[...directory.teams,name]
      if (persist(next,kind+' added.')) {
        setDraft({...draft,...(kind==='Branch'?{branch:name,site:''}:kind==='Site'?{site:name}:{team:name})})
        event.currentTarget.reset()
      }
    }}>
      <label>New {kind.toLowerCase()}<input required name="name" maxLength={64}/></label>
      <button>Add {kind.toLowerCase()}</button>
    </form>
  }
  return <section className="panel">
    <h2>{target.organization_name} · Staff assignments</h2>
    <p>Local preview · Use synthetic names. Changes here grant no account access.</p>
    <div className="actions">
      {directory.assignments.map(item=><button key={item.id} aria-pressed={item.id===draft.id}
        onClick={()=>{setDraft(item);setMessage('')}}>{item.name} · {item.branch}</button>)}
      <button onClick={()=>{setDraft(fresh());setMessage('')}}>New assignment</button>
    </div>
    <form className="org-form" onSubmit={event=>{
      event.preventDefault()
      if (!draft.name.trim() || !directory.branches.includes(draft.branch) ||
          !sites.some(item=>item.name===draft.site) || (draft.team && !directory.teams.includes(draft.team)) ||
          (target.branch_id && draft.branch!==target.branch_id) || (target.site_id && draft.site!==target.site_id) ||
          (target.team_id && draft.team!==target.team_id) || !Object.hasOwn(templates,draft.role) ||
          draft.actions.some(action=>!allowed(draft.role,action))) return setMessage('Check the scope and permissions.')
      const saved = {...draft,name:draft.name.trim()}
      persist({...directory,assignments:[...directory.assignments.filter(a=>a.id!==draft.id),saved]},'Assignment saved in this tab.')
    }}>
      <div className="org-grid">
        <label>Staff name<input required maxLength={100} value={draft.name} onChange={e=>change({name:e.target.value})}/></label>
        <label>Role template<select aria-label="Role template" value={draft.role} onChange={e=>{
          const role=e.target.value as Role
          change({role,actions:defaults(role)})
        }}>{Object.keys(templates).map(role=><option key={role} value={role}>{title(role)}</option>)}</select></label>
        <label>Branch<select aria-label="Branch" disabled={!!target.branch_id} value={draft.branch}
          onChange={e=>change({branch:e.target.value,site:directory.sites.find(s=>s.branch===e.target.value)?.name??''})}>
          {directory.branches.map(name=><option key={name}>{name}</option>)}</select></label>
        <label>Site<select required aria-label="Site" disabled={!!target.site_id} value={draft.site} onChange={e=>change({site:e.target.value})}>
          <option value="" disabled>Add a site below</option>{sites.map(s=><option key={s.name}>{s.name}</option>)}</select></label>
        <label>Team<select aria-label="Team" disabled={!!target.team_id} value={draft.team} onChange={e=>change({team:e.target.value})}>
          <option value="">All teams at this site</option>{directory.teams.map(team=><option key={team}>{team}</option>)}</select></label>
      </div>
      <h3>Permissions</h3>
      <p>Locked actions fall outside your assignment or the selected role.</p>
      <div className="permissions-grid">
      {Object.entries(permissions).map(([action,label])=><label className="check" key={action}>
        <input type="checkbox" disabled={!allowed(draft.role,action)} checked={draft.actions.includes(action)}
          onChange={e=>change({actions:e.target.checked?[...draft.actions,action]:draft.actions.filter(a=>a!==action)})}/>{label}
      </label>)}
      </div>
      <button className="secondary" type="button" onClick={()=>change({actions:defaults(draft.role)})}>Reset permissions</button>
      <div className="callout">Preview · {title(draft.role)} · {draft.branch} / {draft.site || 'Choose site'} / {draft.team || 'All teams at this site'}</div>
      <div className="actions"><button className="primary">Save assignment</button>
        {directory.assignments.some(a=>a.id===draft.id) && <button className="secondary" type="button" onClick={()=>{
          if (persist({...directory,assignments:directory.assignments.filter(a=>a.id!==draft.id)},'Assignment revoked.')) setDraft(fresh())
        }}>Revoke assignment</button>}</div>
    </form>
    <p role="status">{message}</p>
    <article><h3>Locations and teams</h3>
      <p>New sites belong to {draft.branch}. Teams can use more than one location.</p>
      <div className="locations-grid">
        {!target.branch_id && add('Branch')}
        {!target.site_id && add('Site')}
        {!target.team_id && add('Team')}
      </div>
    </article>
  </section>
}
