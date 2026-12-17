import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { actionLabel, roleLabel, tr } from './i18n'
import { loadSetup, setupKey } from './setup'
import type { WorkspaceAssignment } from './workspace'

interface RoleTemplate {
  role: Role
  default_actions: string[]
  allowed_actions: string[]
}

const fallbackTemplates: Record<Role, { default_actions: string[], allowed_actions: string[] }> = {
  performance_coach: { default_actions: ['entry'], allowed_actions: ['entry', 'finalize', 'register_athletes'] },
  head_coach: { default_actions: ['entry', 'finalize'], allowed_actions: ['entry', 'finalize', 'register_athletes', 'approve_corrections'] },
  branch_manager: { default_actions: ['entry'], allowed_actions: ['entry', 'finalize', 'register_athletes'] },
  organization_administrator: {
    default_actions: ['entry', 'finalize', 'register_athletes', 'manage_invitations'],
    allowed_actions: ['entry', 'finalize', 'register_athletes', 'manage_invitations', 'approve_corrections']
  }
}

type Role = 'performance_coach' | 'head_coach' | 'branch_manager' | 'organization_administrator'
const roleKeys: Role[] = ['performance_coach', 'head_coach', 'branch_manager', 'organization_administrator']
const permissions = {
  entry: 'Record attempts',
  finalize: 'Finalize results',
  register_athletes: 'Register athletes',
  manage_invitations: 'Manage invitations'
}

interface Assignment {
  id: string
  name: string
  role: Role
  branch: string
  site: string
  team: string
  actions: string[]
}
interface Directory {
  branches: string[]
  branchIds?: Record<string, string>
  sites: { branch: string, name: string, id?: string }[]
  teams: string[]
  teamIds?: Record<string, string>
  assignments: Assignment[]
}
const title = (value: string) => value.replaceAll('_', ' ').replace(/\b\w/g, c => c.toUpperCase())

export default function StaffEditor({ api, account, target, am = false }: {
  api: SupabaseClient, account: string, target: WorkspaceAssignment, am?: boolean
}) {
  const t = tr(am)
  const setup = loadSetup(setupKey(account, target.organization_id))
  const key = ['ams:staff', account, target.organization_id, target.assignment_id, target.branch_id, target.site_id, target.team_id].join(':')
  const branch = target.branch_id || setup.branch || 'Main branch'
  const site = target.site_id || setup.site || 'Main site'
  const [roleTemplates, setRoleTemplates] = useState(fallbackTemplates)
  const [directory, setDirectory] = useState<Directory>(() => JSON.parse(sessionStorage.getItem(key) ?? 'null') ??
    { branches: [branch], branchIds: {}, sites: [{ branch, name: site }], teams: target.team_id ? [target.team_id] : [], teamIds: {}, assignments: [] })
  const [busy, setBusy] = useState(false)

  const allowed = (role: Role, action: string) => target.actions.includes(action)
    && roleTemplates[role].allowed_actions.includes(action)
    && (action !== 'manage_invitations' || role === 'organization_administrator')
  const defaults = (role: Role) => roleTemplates[role].default_actions.filter(action => allowed(role, action))
  const fresh = (): Assignment => ({
    id: crypto.randomUUID(), name: '', role: 'performance_coach', branch, site,
    team: target.team_id ?? '', actions: defaults('performance_coach')
  })
  const [draft, setDraft] = useState(fresh)
  const [message, setMessage] = useState('')
  const sites = directory.sites.filter(item => item.branch === draft.branch)
  const change = (patch: Partial<Assignment>) => { setDraft({ ...draft, ...patch }); setMessage('') }

  useEffect(() => {
    let active = true
    async function loadTemplates() {
      const res = await api.rpc('staff_permission_command', {
        payload: { operation: 'list_templates' }
      })
      if (!active || res.error || !Array.isArray(res.data?.templates)) return
      const next = { ...fallbackTemplates }
      for (const tpl of res.data.templates as RoleTemplate[]) {
        if (roleKeys.includes(tpl.role)) {
          next[tpl.role] = {
            default_actions: Array.isArray(tpl.default_actions) ? tpl.default_actions : fallbackTemplates[tpl.role].default_actions,
            allowed_actions: Array.isArray(tpl.allowed_actions) ? tpl.allowed_actions : fallbackTemplates[tpl.role].allowed_actions
          }
        }
      }
      setRoleTemplates(next)
    }
    void loadTemplates()
    return () => { active = false }
  }, [api])

  useEffect(() => {
    if (target.branch_id) return
    let active = true
    async function loadOrgDefaults() {
      const res = await api.rpc('organization_setup_command', {
        payload: { operation: 'get_setup', organization_id: target.organization_id }
      })
      if (!active || res.error || !res.data) return
      const defaultBranchId = typeof res.data.default_branch_id === 'string' ? res.data.default_branch_id : undefined
      const defaultBranchName = typeof res.data.default_branch_name === 'string' ? res.data.default_branch_name : undefined
      if (defaultBranchId && defaultBranchName) {
        setDirectory(prev => {
          const branchIds = { ...(prev.branchIds ?? {}), [defaultBranchName]: defaultBranchId }
          return { ...prev, branchIds }
        })
      }
    }
    void loadOrgDefaults()
    return () => { active = false }
  }, [api, target.branch_id, target.organization_id])

  function persist(next: Directory, msg: string) {
    try {
      sessionStorage.setItem(key, JSON.stringify(next))
      setDirectory(next)
      setMessage(msg)
      return true
    } catch { setMessage('Could not save in this tab.'); return false }
  }

  function add(kind: 'Branch' | 'Site' | 'Team') {
    const kindAm = kind === 'Branch' ? 'ቅርንጫፍ' : kind === 'Site' ? 'ጣቢያ' : 'ቡድን'
    return <form onSubmit={async event => {
      event.preventDefault()
      const form = event.currentTarget
      const name = String(new FormData(form).get('name')).trim()
      const names = kind === 'Branch' ? directory.branches : kind === 'Site' ? sites.map(s => s.name) : directory.teams
      if (!name || names.some(n => n.toLowerCase() === name.toLowerCase())) return setMessage(t('Choose a unique name.', 'የተለየ ስም ይምረጡ።'))
      setBusy(true)
      try {
        const next: Directory = {
          ...directory,
          branchIds: { ...(directory.branchIds ?? {}) },
          teamIds: { ...(directory.teamIds ?? {}) }
        }
        if (kind === 'Branch') {
          const res = await api.rpc('organization_setup_command', {
            payload: { operation: 'add_branch', organization_id: target.organization_id, name }
          })
          if (res.error) throw res.error
          next.branches = [...directory.branches, name]
          if (typeof res.data?.branch_id === 'string') next.branchIds![name] = res.data.branch_id
        } else if (kind === 'Site') {
          const branchId = directory.branchIds?.[draft.branch] ?? target.branch_id ?? crypto.randomUUID()
          const res = await api.rpc('organization_setup_command', {
            payload: { operation: 'add_site', organization_id: target.organization_id, branch_id: branchId, name }
          })
          if (res.error) throw res.error
          next.sites = [...directory.sites, { branch: draft.branch, name, id: typeof res.data?.site_id === 'string' ? res.data.site_id : undefined }]
        } else {
          const res = await api.rpc('organization_setup_command', {
            payload: { operation: 'add_team', organization_id: target.organization_id, name }
          })
          if (res.error) throw res.error
          next.teams = [...directory.teams, name]
          if (typeof res.data?.team_id === 'string') next.teamIds![name] = res.data.team_id
        }
        if (persist(next, am ? `${kindAm} ታክሏል።` : kind + ' added.')) {
          setDraft({ ...draft, ...(kind === 'Branch' ? { branch: name, site: '' } : kind === 'Site' ? { site: name } : { team: name }) })
          form.reset()
        }
      } catch {
        setMessage(t('Could not save this location. Try again.', 'ይህን ቦታ ማስቀመጥ አልተቻለም። እንደገና ይሞክሩ።'))
      } finally {
        setBusy(false)
      }
    }}>
      <label>{am ? `አዲስ ${kindAm}` : `New ${kind.toLowerCase()}`}<input required name="name" maxLength={64}/></label>
      <button disabled={busy}>{am ? `${kindAm} አክል` : `Add ${kind.toLowerCase()}`}</button>
    </form>
  }

  const isExisting = directory.assignments.some(a => a.id === draft.id)

  return <section className="panel">
    <h2>{target.organization_name} · {t('Staff assignments', 'የሠራተኞች ምደባ')}</h2>
    <p>{t('Manage bounded role permissions and branch, site, and team scopes within your authority.', 'በሥልጣንዎ ወሰን ውስጥ የሚና ፈቃዶችን እና የቅርንጫፍ፣ የጣቢያ እና የቡድን ወሰኖችን ያስተዳድሩ።')}</p>
    <div className="actions">
      {directory.assignments.map(item => <button key={item.id} aria-pressed={item.id === draft.id}
        onClick={() => { setDraft(item); setMessage('') }}>{item.name} · {item.branch}</button>)}
      <button onClick={() => { setDraft(fresh()); setMessage('') }}>{t('New assignment', 'አዲስ ምደባ')}</button>
    </div>
    <form className="org-form" onSubmit={async event => {
      event.preventDefault()
      if (!draft.name.trim() || !directory.branches.includes(draft.branch) ||
          !sites.some(item => item.name === draft.site) || (draft.team && !directory.teams.includes(draft.team)) ||
          (target.branch_id && draft.branch !== target.branch_id) || (target.site_id && draft.site !== target.site_id) ||
          (target.team_id && draft.team !== target.team_id) || !roleKeys.includes(draft.role) ||
          draft.actions.some(action => !allowed(draft.role, action))) return setMessage(t('Check the scope and permissions.', 'ወሰኑን እና ፈቃዶችን ያረጋግጡ።'))
      setBusy(true)
      try {
        const res = await api.rpc('staff_permission_command', {
          payload: {
            operation: 'set_actions',
            assignment_id: draft.id,
            actions: draft.actions
          }
        })
        if (res.error) throw res.error
        const savedActions = Array.isArray(res.data?.actions) ? (res.data.actions as string[]) : draft.actions
        const saved = { ...draft, name: draft.name.trim(), actions: savedActions }
        persist({ ...directory, assignments: [...directory.assignments.filter(a => a.id !== draft.id), saved] }, t('Assignment saved.', 'ምደባው ተቀምጧል።'))
      } catch {
        setMessage(t('Could not save permissions. Check your authority and try again.', 'ፈቃዶችን ማስቀመጥ አልተቻለም። ሥልጣንዎን ያረጋግጡና እንደገና ይሞክሩ።'))
      } finally {
        setBusy(false)
      }
    }}>
      <div className="org-grid">
        <label>{t('Staff name', 'የሠራተኛ ስም')}<input required maxLength={100} value={draft.name} onChange={e => change({ name: e.target.value })}/></label>
        <label>{t('Role template', 'የሚና አብነት')}<select aria-label={t('Role template', 'የሚና አብነት')} value={draft.role} onChange={e => {
          const role = e.target.value as Role
          change({ role, actions: defaults(role) })
        }}>{roleKeys.map(role => <option key={role} value={role}>{am ? roleLabel(role, true) : title(role)}</option>)}</select></label>
        <label>{t('Branch', 'ቅርንጫፍ')}<select aria-label={t('Branch', 'ቅርንጫፍ')} disabled={!!target.branch_id} value={draft.branch}
          onChange={e => change({ branch: e.target.value, site: directory.sites.find(s => s.branch === e.target.value)?.name ?? '' })}>
          {directory.branches.map(name => <option key={name}>{name}</option>)}</select></label>
        <label>{t('Site', 'ጣቢያ')}<select required aria-label={t('Site', 'ጣቢያ')} disabled={!!target.site_id} value={draft.site} onChange={e => change({ site: e.target.value })}>
          <option value="" disabled>{t('Add a site below', 'ከታች ጣቢያ ያክሉ')}</option>{sites.map(s => <option key={s.name}>{s.name}</option>)}</select></label>
        <label>{t('Team', 'ቡድን')}<select aria-label={t('Team', 'ቡድን')} disabled={!!target.team_id} value={draft.team} onChange={e => change({ team: e.target.value })}>
          <option value="">{t('All teams at this site', 'በዚህ ጣቢያ ያሉ ሁሉም ቡድኖች')}</option>{directory.teams.map(team => <option key={team}>{team}</option>)}</select></label>
      </div>
      <h3>{t('Permissions', 'ፈቃዶች')}</h3>
      <p>{t('Locked actions fall outside your assignment or the selected role.', 'የተቆለፉ ተግባራት ከምደባዎ ወይም ከተመረጠው ሚና ውጭ ናቸው።')}</p>
      <div className="permissions-grid">
      {Object.entries(permissions).map(([action, label]) => <label className="check" key={action}>
        <input type="checkbox" disabled={!allowed(draft.role, action)} checked={draft.actions.includes(action)}
          onChange={e => change({ actions: e.target.checked ? [...draft.actions, action] : draft.actions.filter(a => a !== action) })}/>{am ? actionLabel(action, true) : label}
      </label>)}
      </div>
      <button className="secondary" type="button" disabled={busy} onClick={async () => {
        if (!isExisting) return change({ actions: defaults(draft.role) })
        setBusy(true)
        try {
          const res = await api.rpc('staff_permission_command', {
            payload: { operation: 'reset_to_default', assignment_id: draft.id }
          })
          if (res.error) throw res.error
          const nextActions = Array.isArray(res.data?.actions)
            ? (res.data.actions as string[]).filter(a => allowed(draft.role, a))
            : defaults(draft.role)
          const updated = { ...draft, actions: nextActions }
          setDraft(updated)
          persist({ ...directory, assignments: directory.assignments.map(a => a.id === draft.id ? updated : a) }, t('Permissions reset to role defaults.', 'ፈቃዶች ወደ ሚናው ነባሪ ተመልሰዋል።'))
        } catch {
          setMessage(t('Could not reset permissions.', 'ፈቃዶችን መመለስ አልተቻለም።'))
        } finally {
          setBusy(false)
        }
      }}>{t('Reset permissions', 'ፈቃዶችን መልስ')}</button>
      <div className="callout">{t('Preview', 'ቅድመ-እይታ')} · {am ? roleLabel(draft.role, true) : title(draft.role)} · {draft.branch} / {draft.site || t('Choose site', 'ጣቢያ ይምረጡ')} / {draft.team || t('All teams at this site', 'በዚህ ጣቢያ ያሉ ሁሉም ቡድኖች')}</div>
      <div className="actions"><button className="primary" disabled={busy}>{t('Save assignment', 'ምደባን አስቀምጥ')}</button>
        {isExisting && <button className="secondary" type="button" disabled={busy} onClick={async () => {
          setBusy(true)
          try {
            const res = await api.rpc('staff_permission_command', {
              payload: { operation: 'revoke_assignment', assignment_id: draft.id }
            })
            if (res.error) throw res.error
            if (persist({ ...directory, assignments: directory.assignments.filter(a => a.id !== draft.id) }, t('Assignment revoked.', 'ምደባው ተሰርዟል።'))) setDraft(fresh())
          } catch {
            setMessage(t('Could not revoke assignment.', 'ምደባውን መሰረዝ አልተቻለም።'))
          } finally {
            setBusy(false)
          }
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
