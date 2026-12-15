import type { WorkspaceAssignment } from './workspace'

export const widgets = {
  calendar:'Assessment calendar', pending:'Pending tasks', coverage:'Assessment coverage',
  overview:'Athlete overview', activity:'Recent activity', shortcuts:'Quick actions'
}
export type Widget = keyof typeof widgets
export interface Layout {
  scope:string
  landing:string
  period:string
  order:Widget[]
  hidden:Widget[]
  wide:Widget[]
}
export const keyFor = (account:string,org:string) => 'ams:layout:'+account+':'+org
export const scopeKey = (row:WorkspaceAssignment) =>
  [row.assignment_id,row.branch_id,row.site_id,row.team_id].join('/')
export function library(row?:WorkspaceAssignment) {
  const choices:Widget[] = []
  if (!row) return choices
  if (row.actions.includes('entry')) choices.push('calendar')
  if (row.actions.includes('finalize')) choices.push('coverage')
  if (row.actions.includes('register_athletes')) choices.push('overview')
  if (row.actions.includes('manage_invitations') && row.role==='organization_administrator') choices.push('pending')
  if (choices.length) choices.push('activity','shortcuts')
  return choices
}

export function defaults():Layout {
  return {scope:'',landing:'',period:'30 days',order:[],hidden:[],wide:[]}
}
export function loadLayout(key:string):Layout {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (value && ['7 days','30 days','90 days'].includes(value.period)
      && [value.order,value.hidden,value.wide].every(Array.isArray)
      && typeof value.scope==='string' && typeof value.landing==='string') return value
  } catch { /* Local preferences are optional. */ }
  return defaults()
}
