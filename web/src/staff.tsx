import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { motion } from 'motion/react'
import { Mail, Pencil, RefreshCw, ShieldCheck, Trash2, UserPlus, Users, X } from 'lucide-react'
import { actionLabel, roleLabel, tr } from './i18n'
import type { WorkspaceAssignment } from './workspace'

type Role = 'performance_coach' | 'head_coach' | 'branch_manager' | 'organization_administrator'

interface RoleTemplate {
  role: Role
  default_actions: string[]
  allowed_actions: string[]
}

interface BranchOption {
  branch_id: string
  name: string
}

interface SiteOption {
  site_id: string
  branch_id: string | null
  name: string
}

interface TeamOption {
  team_id: string
  branch_id: string | null
  name: string
}

interface StaffAssignmentRow {
  assignment_id: string
  user_id: string
  email: string
  display_name: string
  role: Role
  branch_id: string | null
  branch_name: string | null
  site_id: string | null
  site_name: string | null
  team_id: string | null
  team_name: string | null
  actions: string[]
  mfa_enrolled: boolean
  status: 'active' | 'revoked'
  revoked_at: string | null
}

const roleKeys: Role[] = ['performance_coach', 'head_coach', 'branch_manager', 'organization_administrator']

const fallbackTemplates: Record<Role, { default_actions: string[]; allowed_actions: string[] }> = {
  performance_coach: { default_actions: ['entry'], allowed_actions: ['entry', 'finalize', 'register_athletes'] },
  head_coach: { default_actions: ['entry', 'finalize'], allowed_actions: ['entry', 'finalize', 'register_athletes', 'approve_corrections'] },
  branch_manager: { default_actions: ['entry'], allowed_actions: ['entry', 'finalize', 'register_athletes'] },
  organization_administrator: {
    default_actions: ['entry', 'finalize', 'register_athletes', 'manage_invitations'],
    allowed_actions: ['entry', 'finalize', 'register_athletes', 'manage_invitations', 'approve_corrections'],
  },
}

const permissionItems: Array<{ key: string; labelEn: string }> = [
  { key: 'entry', labelEn: 'Record attempts' },
  { key: 'finalize', labelEn: 'Finalize results' },
  { key: 'register_athletes', labelEn: 'Register athletes' },
  { key: 'manage_invitations', labelEn: 'Manage invitations' },
]

function asString(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : v == null ? fallback : String(v)
}

function normalizeRole(raw: unknown): Role {
  const s = asString(raw)
  return roleKeys.includes(s as Role) ? (s as Role) : 'performance_coach'
}

function normalizeAssignment(raw: Record<string, unknown>, idx: number): StaffAssignmentRow {
  const email = asString(raw.email)
  const displayName = asString(raw.display_name ?? raw.staff_name ?? raw.full_name) || email || 'Staff member'
  const revokedAt = typeof raw.revoked_at === 'string' ? raw.revoked_at : null
  const status: 'active' | 'revoked' = raw.status === 'revoked' || Boolean(revokedAt) ? 'revoked' : 'active'
  const actions = Array.isArray(raw.actions) ? raw.actions.map(String) : []
  return {
    assignment_id: asString(raw.assignment_id ?? raw.id, `assign-${idx}`),
    user_id: asString(raw.user_id ?? raw.account_id ?? raw.assignment_id ?? raw.id, `user-${idx}`),
    email,
    display_name: displayName,
    role: normalizeRole(raw.role),
    branch_id: typeof raw.branch_id === 'string' && raw.branch_id ? raw.branch_id : null,
    branch_name: typeof raw.branch_name === 'string' && raw.branch_name
      ? raw.branch_name
      : (typeof raw.scope_label === 'string' && raw.scope_label ? raw.scope_label : null),
    site_id: typeof raw.site_id === 'string' && raw.site_id ? raw.site_id : null,
    site_name: typeof raw.site_name === 'string' && raw.site_name ? raw.site_name : null,
    team_id: typeof raw.team_id === 'string' && raw.team_id ? raw.team_id : null,
    team_name: typeof raw.team_name === 'string' && raw.team_name ? raw.team_name : null,
    actions,
    mfa_enrolled: Boolean(raw.mfa_enrolled),
    status,
    revoked_at: revokedAt,
  }
}

export default function StaffEditor({
  api,
  target,
  am = false,
  onOpenInvitations,
}: {
  api: SupabaseClient
  account: string
  target: WorkspaceAssignment
  am?: boolean
  onOpenInvitations?: () => void
}) {
  const t = tr(am)
  const [roleTemplates, setRoleTemplates] = useState(fallbackTemplates)
  const [assignments, setAssignments] = useState<StaffAssignmentRow[]>([])
  const [branches, setBranches] = useState<BranchOption[]>([])
  const [sites, setSites] = useState<SiteOption[]>([])
  const [teams, setTeams] = useState<TeamOption[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [actionError, setActionError] = useState('')
  const [statusMessage, setStatusMessage] = useState('')
  const [busy, setBusy] = useState(false)

  const [query, setQuery] = useState('')
  const [roleFilter, setRoleFilter] = useState('all')
  const [showRevoked, setShowRevoked] = useState(false)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)

  // Modal state (Assign role OR Edit assignment)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const [modalMode, setModalMode] = useState<'assign' | 'edit' | null>(null)
  const [editingRow, setEditingRow] = useState<StaffAssignmentRow | null>(null)
  const [selectedUserId, setSelectedUserId] = useState('')
  const [formRole, setFormRole] = useState<Role>('performance_coach')
  const [formBranchId, setFormBranchId] = useState<string>(target.branch_id ?? '')
  const [formSiteId, setFormSiteId] = useState<string>(target.site_id ?? '')
  const [formTeamId, setFormTeamId] = useState<string>(target.team_id ?? '')
  const [formActions, setFormActions] = useState<string[]>(['entry'])
  const [formReason, setFormReason] = useState('')
  const [modalError, setModalError] = useState('')

  const allowed = useCallback(
    (role: Role, action: string) =>
      target.actions.includes(action)
      && roleTemplates[role].allowed_actions.includes(action)
      && (action !== 'manage_invitations' || role === 'organization_administrator'),
    [roleTemplates, target.actions]
  )

  const defaults = useCallback(
    (role: Role) => roleTemplates[role].default_actions.filter(a => allowed(role, a)),
    [roleTemplates, allowed]
  )

  const loadDirectory = useCallback(async () => {
    setLoading(true)
    setLoadError('')
    try {
      const [assignRes, tplRes] = await Promise.all([
        api.rpc('staff_permission_command', {
          payload: {
            operation: 'list_assignments',
            organization_id: target.organization_id,
          },
        }),
        api.rpc('staff_permission_command', {
          payload: { operation: 'list_templates' },
        }),
      ])

      if (!tplRes.error && Array.isArray((tplRes.data as { templates?: unknown[] } | null)?.templates)) {
        const next = { ...fallbackTemplates }
        for (const tpl of (tplRes.data as { templates: RoleTemplate[] }).templates) {
          if (roleKeys.includes(tpl.role)) {
            next[tpl.role] = {
              default_actions: Array.isArray(tpl.default_actions) ? tpl.default_actions : fallbackTemplates[tpl.role].default_actions,
              allowed_actions: Array.isArray(tpl.allowed_actions) ? tpl.allowed_actions : fallbackTemplates[tpl.role].allowed_actions,
            }
          }
        }
        setRoleTemplates(next)
      }

      if (assignRes.error) {
        setLoadError(assignRes.error.message || t('Could not load staff assignments. Try again.', 'የሠራተኛ ምደባዎችን መጫን አልተቻለም። እንደገና ይሞክሩ።'))
        setAssignments([])
        return
      }

      const data = (assignRes.data && typeof assignRes.data === 'object' ? assignRes.data : {}) as Record<string, unknown>
      const rawAssignments = Array.isArray(data.assignments) ? (data.assignments as Record<string, unknown>[]) : []
      setAssignments(rawAssignments.map(normalizeAssignment))

      const rawBranches = Array.isArray(data.branches) ? (data.branches as Record<string, unknown>[]) : []
      setBranches(
        rawBranches
          .map(b => ({ branch_id: asString(b.branch_id ?? b.id), name: asString(b.name) }))
          .filter(b => b.branch_id && b.name)
      )

      const rawSites = Array.isArray(data.sites) ? (data.sites as Record<string, unknown>[]) : []
      setSites(
        rawSites
          .map(s => ({
            site_id: asString(s.site_id ?? s.id),
            branch_id: typeof s.branch_id === 'string' && s.branch_id ? s.branch_id : null,
            name: asString(s.name),
          }))
          .filter(s => s.site_id && s.name)
      )

      const rawTeams = Array.isArray(data.teams) ? (data.teams as Record<string, unknown>[]) : []
      setTeams(
        rawTeams
          .map(tm => ({
            team_id: asString(tm.team_id ?? tm.id),
            branch_id: typeof tm.branch_id === 'string' && tm.branch_id ? tm.branch_id : null,
            name: asString(tm.name),
          }))
          .filter(tm => tm.team_id && tm.name)
      )
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : t('Could not load staff assignments. Try again.', 'የሠራተኛ ምደባዎችን መጫን አልተቻለም። እንደገና ይሞክሩ።'))
      setAssignments([])
    } finally {
      setLoading(false)
    }
  }, [api, target.organization_id, am])

  useEffect(() => {
    void loadDirectory()
  }, [loadDirectory])

  useEffect(() => {
    const el = dialogRef.current
    if (!el) return
    if (modalMode) {
      if (!el.open) el.showModal()
    } else if (el.open) {
      el.close()
    }
  }, [modalMode])

  const uniqueActiveMembers = useMemo(() => {
    const byUser = new Map<string, { user_id: string; display_name: string; email: string }>()
    for (const row of assignments) {
      if (row.status !== 'active') continue
      if (!byUser.has(row.user_id)) {
        byUser.set(row.user_id, { user_id: row.user_id, display_name: row.display_name, email: row.email })
      }
    }
    return Array.from(byUser.values())
  }, [assignments])

  const activeCount = useMemo(() => assignments.filter(a => a.status === 'active').length, [assignments])

  const filteredAssignments = useMemo(() => {
    const q = query.trim().toLowerCase()
    return assignments.filter(row => {
      if (!showRevoked && row.status === 'revoked') return false
      if (roleFilter !== 'all' && row.role !== roleFilter) return false
      if (q && !row.display_name.toLowerCase().includes(q) && !row.email.toLowerCase().includes(q)) return false
      return true
    })
  }, [assignments, showRevoked, roleFilter, query])

  const filteredSites = useMemo(
    () => (formBranchId ? sites.filter(s => !s.branch_id || s.branch_id === formBranchId) : sites),
    [sites, formBranchId]
  )

  const filteredTeams = useMemo(
    () => (formBranchId ? teams.filter(tm => !tm.branch_id || tm.branch_id === formBranchId) : teams),
    [teams, formBranchId]
  )

  function openAssignModal() {
    setActionError('')
    setStatusMessage('')
    setModalError('')
    setEditingRow(null)
    setSelectedUserId(uniqueActiveMembers[0]?.user_id ?? '')
    const initialRole: Role = 'performance_coach'
    setFormRole(initialRole)
    setFormBranchId(target.branch_id ?? branches[0]?.branch_id ?? '')
    setFormSiteId(target.site_id ?? '')
    setFormTeamId(target.team_id ?? '')
    setFormActions(defaults(initialRole))
    setFormReason('')
    setModalMode('assign')
  }

  function openEditModal(row: StaffAssignmentRow) {
    setActionError('')
    setStatusMessage('')
    setModalError('')
    setEditingRow(row)
    setSelectedUserId(row.user_id)
    setFormRole(row.role)
    setFormBranchId(target.branch_id ?? row.branch_id ?? '')
    setFormSiteId(target.site_id ?? row.site_id ?? '')
    setFormTeamId(target.team_id ?? row.team_id ?? '')
    setFormActions(row.actions.length ? row.actions.filter(a => allowed(row.role, a)) : defaults(row.role))
    setFormReason('')
    setModalMode('edit')
  }

  function closeModal() {
    setModalMode(null)
    setEditingRow(null)
    setModalError('')
  }

  function handleRoleChange(nextRole: Role) {
    setFormRole(nextRole)
    setFormActions(defaults(nextRole))
    if (nextRole === 'branch_manager' && !formBranchId && branches.length > 0) {
      setFormBranchId(branches[0].branch_id)
    }
  }

  async function handleModalSubmit(e: React.FormEvent) {
    e.preventDefault()
    setModalError('')

    if (modalMode === 'assign' && !selectedUserId) {
      setModalError(t('Select an existing staff member, or invite a new member from the Invitations tab.', 'ነባር ሠራተኛ ይምረጡ ወይም ከግብዣዎች ትር አዲስ ሠራተኛ ይጋብዙ።'))
      return
    }
    if (formRole === 'branch_manager' && !formBranchId) {
      setModalError(t('Select a branch for a Branch Manager assignment.', 'ለቅርንጫፍ ሥራ አስኪያጅ ምደባ ቅርንጫፍ ይምረጡ።'))
      return
    }

    const boundedActions = formActions.filter(a => allowed(formRole, a))
    setBusy(true)
    try {
      const payload = modalMode === 'edit' && editingRow
        ? {
            operation: 'update_assignment',
            organization_id: target.organization_id,
            assignment_id: editingRow.assignment_id,
            role: formRole,
            branch_id: formBranchId || null,
            site_id: formSiteId || null,
            team_id: formTeamId || null,
            actions: boundedActions,
            ...(formReason.trim() ? { reason: formReason.trim() } : {}),
          }
        : {
            operation: 'assign_role',
            organization_id: target.organization_id,
            user_id: selectedUserId,
            role: formRole,
            branch_id: formBranchId || null,
            site_id: formSiteId || null,
            team_id: formTeamId || null,
            actions: boundedActions,
            ...(formReason.trim() ? { reason: formReason.trim() } : {}),
          }

      const res = await api.rpc('staff_permission_command', { payload })
      if (res.error) {
        const msg = res.error.message || ''
        if (/last_org_admin/i.test(msg)) {
          setModalError(t('Cannot downgrade the last active Organization Administrator. Assign another Organization Administrator first.', 'የመጨረሻውን ንቁ የድርጅት አስተዳዳሪ ሚና መቀየር አይቻልም። መጀመሪያ ሌላ የድርጅት አስተዳዳሪ ይመድቡ።'))
        } else {
          setModalError(msg || t('Could not save role assignment. Check permissions and try again.', 'የሚና ምደባውን ማስቀመጥ አልተቻለም። ፈቃዶችን አረጋግጠው እንደገና ይሞክሩ።'))
        }
        return
      }

      closeModal()
      setStatusMessage(
        modalMode === 'edit'
          ? t('Role assignment updated.', 'የሚና ምደባው ተዘምኗል።')
          : t('Role assigned successfully.', 'ሚናው በተሳካ ሁኔታ ተመድቧል።')
      )
      await loadDirectory()
    } catch (err) {
      setModalError(err instanceof Error ? err.message : t('Could not save role assignment.', 'የሚና ምደባውን ማስቀመጥ አልተቻለም።'))
    } finally {
      setBusy(false)
    }
  }

  async function handleConfirmDelete(row: StaffAssignmentRow) {
    setBusy(true)
    setActionError('')
    setStatusMessage('')
    try {
      const res = await api.rpc('staff_permission_command', {
        payload: {
          operation: 'revoke_assignment',
          organization_id: target.organization_id,
          assignment_id: row.assignment_id,
        },
      })
      if (res.error) {
        const msg = res.error.message || ''
        if (/last_org_admin/i.test(msg) || (res.error as { code?: string }).code === 'PT409') {
          setActionError(t('Cannot remove the last active Organization Administrator. Assign another Organization Administrator first.', 'የመጨረሻውን ንቁ የድርጅት አስተዳዳሪ ማስወገድ አይቻልም። መጀመሪያ ሌላ የድርጅት አስተዳዳሪ ይመድቡ።'))
        } else {
          setActionError(msg || t('Could not remove role assignment. Try again.', 'የሚና ምደባውን ማስወገድ አልተቻለም። እንደገና ይሞክሩ።'))
        }
        return
      }
      setConfirmDeleteId(null)
      setStatusMessage(t('Role assignment removed.', 'የሚና ምደባው ተወግዷል።'))
      await loadDirectory()
    } catch (err) {
      setActionError(err instanceof Error ? err.message : t('Could not remove role assignment.', 'የሚና ምደባውን ማስወገድ አልተቻለም።'))
    } finally {
      setBusy(false)
    }
  }

  function formatScope(row: StaffAssignmentRow): string {
    const parts = [row.branch_name, row.site_name, row.team_name].filter(Boolean)
    return parts.length ? parts.join(' · ') : t('All branches', 'ሁሉም ቅርንጫፎች')
  }

  return (
    <div className="stack-col">
      <section className="panel">
        <div className="row-card-head" style={{ flexWrap: 'wrap', gap: '0.75rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.625rem', flexWrap: 'wrap' }}>
            <h2><Users aria-hidden="true" style={{ width: 18, height: 18, marginRight: 6, verticalAlign: 'text-bottom' }} />{t('Staff & Roles', 'ሠራተኞች እና ሚናዎች')}</h2>
            <span className="pill pill-accent">{activeCount} {t('active', 'ንቁ')}</span>
          </div>
          <div className="actions" style={{ marginTop: 0 }}>
            <button type="button" className="secondary" disabled={loading || busy} onClick={() => void loadDirectory()}>
              <RefreshCw aria-hidden="true" />{t('Refresh', 'አድስ')}
            </button>
            <button type="button" className="primary" disabled={busy} onClick={openAssignModal}>
              <UserPlus aria-hidden="true" />{t('Assign role', 'ሚና መድብ')}
            </button>
          </div>
        </div>
        <p>
          {t(
            'Active staff members, assigned roles, branch scopes, and bounded permissions. Manage locations and teams in Organization Setup.',
            'ንቁ ሠራተኞች፣ የተመደቡ ሚናዎች፣ የቅርንጫፍ ወሰኖች እና ፈቃዶች። ቅርንጫፎችን እና ቡድኖችን በድርጅት ማዋቀር ያስተዳድሩ።'
          )}
        </p>

        <div className="org-grid" style={{ marginTop: '0.75rem', marginBottom: '0.75rem' }}>
          <label>
            {t('Search staff', 'ሠራተኛ ፈልግ')}
            <input
              type="search"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder={t('Search by name or email', 'በስም ወይም በኢሜይል ፈልግ')}
            />
          </label>
          <label>
            {t('Role', 'ሚና')}
            <select aria-label={t('Filter by role', 'በሚና አጣራ')} value={roleFilter} onChange={e => setRoleFilter(e.target.value)}>
              <option value="all">{t('All roles', 'ሁሉም ሚናዎች')}</option>
              {roleKeys.map(r => (
                <option key={r} value={r}>{roleLabel(r, am)}</option>
              ))}
            </select>
          </label>
          <label className="check-row" style={{ alignSelf: 'end' }}>
            <input type="checkbox" checked={showRevoked} onChange={e => setShowRevoked(e.target.checked)} />
            <span>{t('Show revoked', 'የተሰረዙትን አሳይ')}</span>
          </label>
        </div>

        {loadError && (
          <div className="callout" role="alert" style={{ marginBottom: '0.75rem' }}>
            <span>{loadError}</span>
            <div className="actions" style={{ marginTop: '0.5rem' }}>
              <button type="button" className="secondary" onClick={() => void loadDirectory()}>
                <RefreshCw aria-hidden="true" />{t('Retry', 'እንደገና ሞክር')}
              </button>
            </div>
          </div>
        )}

        {actionError && <div className="callout" role="alert" style={{ marginBottom: '0.75rem' }}>{actionError}</div>}
        {statusMessage && <p role="status">{statusMessage}</p>}

        {loading ? (
          <p role="status">{t('Loading staff assignments…', 'የሠራተኛ ምደባዎች በመጫን ላይ…')}</p>
        ) : !loadError && filteredAssignments.length === 0 ? (
          <div className="callout">
            {t('No staff assignments match your filters yet. Use the Invitations tab to invite new staff.', 'ከማጣሪያዎ ጋር የሚዛመዱ የሠራተኛ ምደባዎች የሉም። አዲስ ሠራተኛ ለመጋበዝ የግብዣዎች ትርን ይጠቀሙ።')}
          </div>
        ) : (
          <div className="chart-list">
            {filteredAssignments.map(row => (
              <article className="row-card" key={row.assignment_id}>
                <div className="row-card-head" style={{ flexWrap: 'wrap', gap: '0.75rem' }}>
                  <div>
                    <strong>{row.display_name}</strong>
                    {row.email && (
                      <p style={{ margin: '0.125rem 0 0', fontSize: '0.82rem', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                        <Mail aria-hidden="true" style={{ width: 13, height: 13 }} />
                        <span>{row.email}</span>
                      </p>
                    )}
                  </div>
                  <div className="benchmark-row-meta" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
                    <span className="pill pill-accent">
                      <ShieldCheck aria-hidden="true" style={{ width: 13, height: 13 }} />
                      {roleLabel(row.role, am)}
                    </span>
                    <span className="pill">{formatScope(row)}</span>
                    {row.mfa_enrolled && <span className="pill">2FA</span>}
                    {row.status === 'revoked' && <span className="pill">{t('Revoked', 'ተሰርዟል')}</span>}
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.75rem', marginTop: '0.625rem' }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.375rem' }}>
                    {row.actions.length > 0
                      ? row.actions.map(action => (
                          <span className="pill" key={action}>
                            {am ? actionLabel(action, true) : (permissionItems.find(p => p.key === action)?.labelEn ?? actionLabel(action, false))}
                          </span>
                        ))
                      : <span className="pill">{t('Default permissions', 'ነባሪ ፈቃዶች')}</span>}
                  </div>

                  {row.status === 'active' && (
                    <div className="actions" style={{ marginTop: 0 }}>
                      <button
                        type="button"
                        className="secondary"
                        aria-label={`${t('Edit', 'አርትዕ')} ${row.display_name}`}
                        disabled={busy}
                        onClick={() => openEditModal(row)}
                      >
                        <Pencil aria-hidden="true" />{t('Edit', 'አርትዕ')}
                      </button>
                      <button
                        type="button"
                        className="secondary"
                        aria-label={`${t('Delete', 'አስወግድ')} ${row.display_name}`}
                        disabled={busy}
                        onClick={() => { setActionError(''); setConfirmDeleteId(row.assignment_id) }}
                      >
                        <Trash2 aria-hidden="true" />{t('Delete', 'አስወግድ')}
                      </button>
                    </div>
                  )}
                </div>

                {confirmDeleteId === row.assignment_id && (
                  <div className="callout" role="alert" style={{ marginTop: '0.75rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
                      <span>
                        {t(
                          `Remove ${roleLabel(row.role, false)} assignment for ${row.display_name}?`,
                          `ለ ${row.display_name} የተሰጠውን የ${roleLabel(row.role, true)} ምደባ ማስወገድ ይፈልጋሉ?`
                        )}
                      </span>
                      <div className="actions" style={{ marginTop: 0 }}>
                        <button type="button" className="secondary" disabled={busy} onClick={() => setConfirmDeleteId(null)}>
                          {t('Cancel', 'ሰርዝ')}
                        </button>
                        <button type="button" className="primary" disabled={busy} onClick={() => void handleConfirmDelete(row)}>
                          {t('Confirm delete', 'ማስወገድን አረጋግጥ')}
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </section>

      <dialog
        ref={dialogRef}
        className="modal-dialog"
        aria-labelledby="staff-role-modal-title"
        onCancel={e => { e.preventDefault(); closeModal() }}
        onClick={e => { if (e.target === dialogRef.current) closeModal() }}
        style={{ maxWidth: 580, width: 'calc(100% - 2rem)' }}
      >
        {modalMode && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ type: 'spring', bounce: 0, duration: 0.24 }}
          >
            <div className="admin-gate-head" style={{ marginBottom: '0.75rem' }}>
              <h2 id="staff-role-modal-title">
                {modalMode === 'edit' ? t('Edit role assignment', 'የሚና ምደባን አርትዕ') : t('Assign role', 'ሚና መድብ')}
              </h2>
              <button type="button" className="admin-gate-close" aria-label={t('Close', 'ዝጋ')} onClick={closeModal}>
                <X aria-hidden="true" />
              </button>
            </div>

            <form className="org-form" onSubmit={e => void handleModalSubmit(e)}>
              {modalMode === 'assign' ? (
                <>
                  <label>
                    {t('Staff member', 'ሠራተኛ')}
                    <select
                      aria-label={t('Staff member', 'ሠራተኛ')}
                      value={selectedUserId}
                      onChange={e => setSelectedUserId(e.target.value)}
                      required
                    >
                      {uniqueActiveMembers.length === 0 ? (
                        <option value="">{t('No existing staff members yet', 'ገና ነባር ሠራተኞች የሉም')}</option>
                      ) : (
                        uniqueActiveMembers.map(member => (
                          <option key={member.user_id} value={member.user_id}>
                            {member.display_name}{member.email ? ` (${member.email})` : ''}
                          </option>
                        ))
                      )}
                    </select>
                  </label>
                  <p style={{ marginTop: '0.25rem' }}>
                    {t('Need to add someone new? Use the Invitations tab.', 'አዲስ ሰው ማከል ይፈልጋሉ? የግብዣዎች ትርን ይጠቀሙ።')}{' '}
                    {onOpenInvitations && (
                      <button
                        type="button"
                        className="secondary"
                        style={{ display: 'inline-flex', marginLeft: '0.35rem', padding: '0.25rem 0.6rem' }}
                        onClick={() => { closeModal(); onOpenInvitations() }}
                      >
                        {t('Open Invitations', 'ግብዣዎችን ክፈት')}
                      </button>
                    )}
                  </p>
                </>
              ) : editingRow ? (
                <div className="callout" style={{ marginBottom: '0.75rem' }}>
                  <strong>{editingRow.display_name}</strong>
                  {editingRow.email ? ` · ${editingRow.email}` : ''}
                </div>
              ) : null}

              <div className="org-grid">
                <label>
                  {t('Role', 'ሚና')}
                  <select
                    aria-label={t('Role template', 'የሚና አብነት')}
                    value={formRole}
                    onChange={e => handleRoleChange(e.target.value as Role)}
                  >
                    {roleKeys.map(r => (
                      <option key={r} value={r}>{roleLabel(r, am)}</option>
                    ))}
                  </select>
                </label>

                <label>
                  {t('Branch', 'ቅርንጫፍ')}
                  <select
                    aria-label={t('Branch', 'ቅርንጫፍ')}
                    disabled={!!target.branch_id}
                    required={formRole === 'branch_manager'}
                    value={formBranchId}
                    onChange={e => { setFormBranchId(e.target.value); setFormSiteId(''); setFormTeamId('') }}
                  >
                    {formRole !== 'branch_manager' && (
                      <option value="">{t('All branches', 'ሁሉም ቅርንጫፎች')}</option>
                    )}
                    {formRole === 'branch_manager' && branches.length === 0 && (
                      <option value="">{t('Select a branch', 'ቅርንጫፍ ይምረጡ')}</option>
                    )}
                    {branches.map(b => (
                      <option key={b.branch_id} value={b.branch_id}>{b.name}</option>
                    ))}
                  </select>
                </label>

                <label>
                  {t('Site', 'ጣቢያ')}
                  <select
                    aria-label={t('Site', 'ጣቢያ')}
                    disabled={!!target.site_id}
                    value={formSiteId}
                    onChange={e => setFormSiteId(e.target.value)}
                  >
                    <option value="">{t('All sites', 'ሁሉም ጣቢያዎች')}</option>
                    {filteredSites.map(s => (
                      <option key={s.site_id} value={s.site_id}>{s.name}</option>
                    ))}
                  </select>
                </label>

                <label>
                  {t('Team', 'ቡድን')}
                  <select
                    aria-label={t('Team', 'ቡድን')}
                    disabled={!!target.team_id}
                    value={formTeamId}
                    onChange={e => setFormTeamId(e.target.value)}
                  >
                    <option value="">{t('All teams', 'ሁሉም ቡድኖች')}</option>
                    {filteredTeams.map(tm => (
                      <option key={tm.team_id} value={tm.team_id}>{tm.name}</option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="setup-step" style={{ marginTop: '0.75rem' }}>
                <div className="row-card-head">
                  <h3>{t('Permissions', 'ፈቃዶች')}</h3>
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    onClick={() => setFormActions(defaults(formRole))}
                  >
                    {t('Reset to defaults', 'ወደ ነባሪ መልስ')}
                  </button>
                </div>
                <p>{t('Locked actions fall outside your assignment or the selected role.', 'የተቆለፉ ተግባራት ከምደባዎ ወይም ከተመረጠው ሚና ውጭ ናቸው።')}</p>
                <div className="permissions-grid">
                  {permissionItems.map(({ key, labelEn }) => (
                    <label className="check" key={key}>
                      <input
                        type="checkbox"
                        disabled={!allowed(formRole, key)}
                        checked={formActions.includes(key)}
                        onChange={e => setFormActions(prev => (
                          e.target.checked ? [...prev, key] : prev.filter(a => a !== key)
                        ))}
                      />
                      <span>{am ? actionLabel(key, true) : labelEn}</span>
                    </label>
                  ))}
                </div>
              </div>

              <label>
                {t('Reason (optional)', 'ምክንያት (አማራጭ)')}
                <input
                  maxLength={200}
                  value={formReason}
                  onChange={e => setFormReason(e.target.value)}
                  placeholder={t('e.g. Covering Bole U17 training block', 'ለምሳሌ የቦሌ U17 ስልጠና ሽፋን')}
                />
              </label>

              {modalError && <p role="alert">{modalError}</p>}

              <div className="actions" style={{ justifyContent: 'flex-end', marginTop: '1rem' }}>
                <button type="button" className="secondary" disabled={busy} onClick={closeModal}>
                  {t('Cancel', 'ሰርዝ')}
                </button>
                <button type="submit" className="primary" disabled={busy || (modalMode === 'assign' && !selectedUserId)}>
                  {modalMode === 'edit' ? t('Save changes', 'ለውጦችን አስቀምጥ') : t('Assign role', 'ሚና መድብ')}
                </button>
              </div>
            </form>
          </motion.div>
        )}
      </dialog>
    </div>
  )
}
