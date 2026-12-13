// Each action must be authorized within the scope of the same assignment.
export interface WorkspaceContext {
  assignments: WorkspaceAssignment[]
}
export interface WorkspaceAssignment {
    assignment_id: string
    organization_id: string
    organization_name: string
    role: string
    branch_id: string | null
    site_id: string | null
    team_id: string | null
    actions: string[]
}

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i
export const isId = (id: unknown) => typeof id === 'string' && uuid.test(id)
export function parseWorkspace(value: unknown): WorkspaceContext {
  if (!value || typeof value !== 'object' || !('assignments' in value) || !Array.isArray(value.assignments))
    throw Error('Invalid workspace')
  const ids = new Set<string>()
  for (const row of value.assignments) {
    if (!row || !isId(row.assignment_id) || ids.has(row.assignment_id) || !isId(row.organization_id)
      || typeof row.organization_name !== 'string' || !row.organization_name.trim()
      || !['organization_administrator','branch_manager','head_coach','performance_coach'].includes(row.role)
      || ![row.branch_id,row.site_id,row.team_id].every(id => id === null || isId(id))
      || !Array.isArray(row.actions) || !row.actions.every((a: unknown) => typeof a === 'string'))
      throw Error('Invalid assignment')
    ids.add(row.assignment_id)
  }
  return { assignments: value.assignments }
}

export interface PlatformRole {
  role: 'programme_lead' | 'system_administrator'
  programme_id: string | null
}
export function parsePlatform(value: unknown): PlatformRole[] {
  if (!value || typeof value !== 'object' || !('roles' in value) || !Array.isArray(value.roles)
    || !value.roles.every(r => r && ['programme_lead','system_administrator'].includes(r.role)
      && (isId(r.programme_id) || (r.role === 'system_administrator' && r.programme_id === null))))
    throw Error('Invalid platform role')
  return value.roles
}

export function available(rows: WorkspaceAssignment[], target: WorkspaceAssignment, action: string) {
  return rows.some(row => row.organization_id === target.organization_id && row.actions.includes(action)
    && (row.branch_id === null || row.branch_id === target.branch_id)
    && (row.site_id === null || row.site_id === target.site_id)
    && (row.team_id === null || row.team_id === target.team_id))
}

export function scopeLabel(row: Pick<WorkspaceAssignment,'branch_id'|'site_id'|'team_id'>) {
  return [['Branch',row.branch_id],['Site',row.site_id],['Team',row.team_id]]
    .filter(([,id]) => id).map(([label,id]) => label+' '+id).join(' · ') || 'Organization'
}
