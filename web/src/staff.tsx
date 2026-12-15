import { useState } from 'react'
import { actionLabel, roleLabel, tr } from './i18n'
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

export default function StaffEditor({ account, target, am = false }: {account:string,target:WorkspaceAssignment,am?:boolean}) {
  const t = tr(am)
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
    const kindAm = kind==='Branch' ? 'ቅርንጫፍ' : kind==='Site' ? 'ጣቢያ' : 'ቡድን'
    return <form onSubmit={event=>{
      event.preventDefault()
      const name = String(new FormData(event.currentTarget).get('name')).trim()
      const names = kind==='Branch'?directory.branches:kind==='Site'?sites.map(s=>s.name):directory.teams
      if (!name || names.some(n=>n.toLowerCase()===name.toLowerCase())) return setMessage(t('Choose a unique name.', 'የተለየ ስም ይምረጡ።'))
      const next = {...directory}
      if (kind==='Branch') next.branches=[...directory.branches,name]
      if (kind==='Site') next.sites=[...directory.sites,{branch:draft.branch,name}]
      if (kind==='Team') next.teams=[...directory.teams,name]
      if (persist(next, am ? `${kindAm} ታክሏል።` : kind+' added.')) {
        setDraft({...draft,...(kind==='Branch'?{branch:name,site:''}:kind==='Site'?{site:name}:{team:name})})
        event.currentTarget.reset()
      }
    }}>
      <label>{am ? `አዲስ ${kindAm}` : `New ${kind.toLowerCase()}`}<input required name="name" maxLength={64}/></label>
      <button>{am ? `${kindAm} አክል` : `Add ${kind.toLowerCase()}`}</button>
    </form>
  }
  return <section className="panel">
    <h2>{target.organization_name} · {t('Staff assignments', 'የሠራተኞች ምደባ')}</h2>
    <p>{t('Local preview · Use synthetic names. Changes here grant no account access.', 'አካባቢያዊ ቅድመ-እይታ · የሙከራ ስሞችን ይጠቀሙ። እዚህ የሚደረጉ ለውጦች የመለያ መዳረሻ አይሰጡም።')}</p>
    <div className="actions">
      {directory.assignments.map(item=><button key={item.id} aria-pressed={item.id===draft.id}
        onClick={()=>{setDraft(item);setMessage('')}}>{item.name} · {item.branch}</button>)}
      <button onClick={()=>{setDraft(fresh());setMessage('')}}>{t('New assignment', 'አዲስ ምደባ')}</button>
    </div>
    <form className="org-form" onSubmit={event=>{
      event.preventDefault()
      if (!draft.name.trim() || !directory.branches.includes(draft.branch) ||
          !sites.some(item=>item.name===draft.site) || (draft.team && !directory.teams.includes(draft.team)) ||
          (target.branch_id && draft.branch!==target.branch_id) || (target.site_id && draft.site!==target.site_id) ||
          (target.team_id && draft.team!==target.team_id) || !Object.hasOwn(templates,draft.role) ||
          draft.actions.some(action=>!allowed(draft.role,action))) return setMessage(t('Check the scope and permissions.', 'ወሰኑን እና ፈቃዶችን ያረጋግጡ።'))
      const saved = {...draft,name:draft.name.trim()}
      persist({...directory,assignments:[...directory.assignments.filter(a=>a.id!==draft.id),saved]},t('Assignment saved in this tab.', 'ምደባው በዚህ ትር ውስጥ ተቀምጧል።'))
    }}>
      <div className="org-grid">
        <label>{t('Staff name', 'የሠራተኛ ስም')}<input required maxLength={100} value={draft.name} onChange={e=>change({name:e.target.value})}/></label>
        <label>{t('Role template', 'የሚና አብነት')}<select aria-label={t('Role template', 'የሚና አብነት')} value={draft.role} onChange={e=>{
          const role=e.target.value as Role
          change({role,actions:defaults(role)})
        }}>{Object.keys(templates).map(role=><option key={role} value={role}>{am ? roleLabel(role, true) : title(role)}</option>)}</select></label>
        <label>{t('Branch', 'ቅርንጫፍ')}<select aria-label={t('Branch', 'ቅርንጫፍ')} disabled={!!target.branch_id} value={draft.branch}
          onChange={e=>change({branch:e.target.value,site:directory.sites.find(s=>s.branch===e.target.value)?.name??''})}>
          {directory.branches.map(name=><option key={name}>{name}</option>)}</select></label>
        <label>{t('Site', 'ጣቢያ')}<select required aria-label={t('Site', 'ጣቢያ')} disabled={!!target.site_id} value={draft.site} onChange={e=>change({site:e.target.value})}>
          <option value="" disabled>{t('Add a site below', 'ከታች ጣቢያ ያክሉ')}</option>{sites.map(s=><option key={s.name}>{s.name}</option>)}</select></label>
        <label>{t('Team', 'ቡድን')}<select aria-label={t('Team', 'ቡድን')} disabled={!!target.team_id} value={draft.team} onChange={e=>change({team:e.target.value})}>
          <option value="">{t('All teams at this site', 'በዚህ ጣቢያ ያሉ ሁሉም ቡድኖች')}</option>{directory.teams.map(team=><option key={team}>{team}</option>)}</select></label>
      </div>
      <h3>{t('Permissions', 'ፈቃዶች')}</h3>
      <p>{t('Locked actions fall outside your assignment or the selected role.', 'የተቆለፉ ተግባራት ከምደባዎ ወይም ከተመረጠው ሚና ውጭ ናቸው።')}</p>
      <div className="permissions-grid">
      {Object.entries(permissions).map(([action,label])=><label className="check" key={action}>
        <input type="checkbox" disabled={!allowed(draft.role,action)} checked={draft.actions.includes(action)}
          onChange={e=>change({actions:e.target.checked?[...draft.actions,action]:draft.actions.filter(a=>a!==action)})}/>{am ? actionLabel(action, true) : label}
      </label>)}
      </div>
      <button className="secondary" type="button" onClick={()=>change({actions:defaults(draft.role)})}>{t('Reset permissions', 'ፈቃዶችን መልስ')}</button>
      <div className="callout">{t('Preview', 'ቅድመ-እይታ')} · {am ? roleLabel(draft.role, true) : title(draft.role)} · {draft.branch} / {draft.site || t('Choose site', 'ጣቢያ ይምረጡ')} / {draft.team || t('All teams at this site', 'በዚህ ጣቢያ ያሉ ሁሉም ቡድኖች')}</div>
      <div className="actions"><button className="primary">{t('Save assignment', 'ምደባን አስቀምጥ')}</button>
        {directory.assignments.some(a=>a.id===draft.id) && <button className="secondary" type="button" onClick={()=>{
          if (persist({...directory,assignments:directory.assignments.filter(a=>a.id!==draft.id)},t('Assignment revoked.', 'ምደባው ተሰርዟል።'))) setDraft(fresh())
        }}>{t('Revoke assignment', 'ምደባን ሰርዝ')}</button>}</div>
    </form>
    <p role="status">{message}</p>
    <article><h3>{t('Locations and teams', 'ቦታዎች እና ቡድኖች')}</h3>
      <p>{am ? `አዲስ ጣቢያዎች ለ ${draft.branch} ይመደባሉ። ቡድኖች ከአንድ በላይ ቦታ መጠቀም ይችላሉ።` : `New sites belong to ${draft.branch}. Teams can use more than one location.`}</p>
      <div className="locations-grid">
        {!target.branch_id && add('Branch')}
        {!target.site_id && add('Site')}
        {!target.team_id && add('Team')}
      </div>
    </article>
  </section>
}
