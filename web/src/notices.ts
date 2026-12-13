import type { WorkspaceAssignment } from './workspace'

export type Notice = Pick<WorkspaceAssignment, 'organization_id'|'assignment_id'|'branch_id'|'site_id'|'team_id'> & {
  id: string
  recipient: string
  required_action: 'entry'|'finalize'|'manage_invitations'
  category: 'security'|'administrative'|'optional'
  due_at: string
  read_at: string | null
  channel: 'in_app'|'email'|'push'
  state: 'pending'|'delivered'|'cancelled'|'failed'
}

export function coversNotice(row: WorkspaceAssignment, notice: Notice) {
  return row.assignment_id === notice.assignment_id && row.organization_id === notice.organization_id
    && row.actions.includes(notice.required_action)
    && (row.branch_id === null || row.branch_id === notice.branch_id)
    && (row.site_id === null || row.site_id === notice.site_id)
    && (row.team_id === null || row.team_id === notice.team_id)
    && (notice.required_action !== 'manage_invitations' || row.role === 'organization_administrator')
}

export function history(items: readonly Notice[], account: string, row?: WorkspaceAssignment) {
  if (!row) return []
  return items.filter(item => item.recipient === account && item.channel === 'in_app'
    && item.state === 'delivered' && coversNotice(row,item) && Number.isFinite(Date.parse(item.due_at)))
    .sort((a,b) => Date.parse(b.due_at) - Date.parse(a.due_at))
}
