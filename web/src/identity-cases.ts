export type IdentityState = 'unverified' | 'pending_review' | 'verified' | 'disputed'

export interface ProvisionalAttempt {
  id: string
  test: string
  value: string
  status: 'pending' | 'official'
}

export interface EscalatedCase {
  id: string
  athlete_id: string
  athlete_name: string
  organization_name: string
  reason: string
  status: 'escalated' | 'resolved_distinct' | 'resolved_merged'
  provisional_attempts: number
  decision_note?: string
}

const key = 'ams:preview:identity-cases'

export function loadCases(): EscalatedCase[] {
  try {
    const parsed = JSON.parse(sessionStorage.getItem(key) ?? '[]')
    return Array.isArray(parsed) ? parsed : []
  } catch { return [] }
}

export function saveCases(next: EscalatedCase[]) {
  sessionStorage.setItem(key, JSON.stringify(next))
  return next
}
