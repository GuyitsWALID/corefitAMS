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
