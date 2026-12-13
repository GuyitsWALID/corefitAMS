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
const isId = (id: unknown) => typeof id === 'string' && uuid.test(id)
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
