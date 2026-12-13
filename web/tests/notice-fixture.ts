import type { Notice } from '../src/notices'
import fixture from '../../contracts/staff-access.json'

const row = fixture.get_workspace_context.assignments[0]
const delivered: Notice = {
  ...row, id: crypto.randomUUID(), recipient:'10000000-0000-4000-8000-000000000001',
  required_action:'entry', category:'optional', channel:'in_app', state:'delivered',
  due_at:'2026-12-10T12:00:00Z', read_at:null
}
const variant = (patch:Partial<Notice>): Notice => ({...delivered,id:crypto.randomUUID(),...patch})
export const notices = [
  delivered, variant({state:'cancelled'}), variant({recipient:crypto.randomUUID()}),
  variant({channel:'email'}), variant({branch_id:crypto.randomUUID()}),
  variant({assignment_id:crypto.randomUUID()}), variant({required_action:'finalize'})
]
