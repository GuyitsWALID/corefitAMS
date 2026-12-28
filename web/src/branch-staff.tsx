import { useEffect, useMemo, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { CheckCircle2, Mail, RefreshCw, ShieldCheck, Users } from 'lucide-react'
import { humanizeError, roleLabel, tr } from './i18n'
import { scopeLabel, type WorkspaceAssignment } from './workspace'

interface BranchStaffMember {
  id: string
  name: string
  email: string
  role: string
  scope: string
  status: 'active' | 'revoked'
}

export default function BranchStaff({
  api,
  target,
  am,
}: {
  api?: SupabaseClient
  target: WorkspaceAssignment
  am: boolean
}) {
  const t = tr(am)
  const [rows, setRows] = useState<BranchStaffMember[]>([])
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [reloadTick, setReloadTick] = useState(0)
  const [query, setQuery] = useState('')
  const [roleFilter, setRoleFilter] = useState('all')

  useEffect(() => {
    if (!api) return
    let active = true
    setLoading(true)
    setLoadError('')
    void api.rpc('staff_permission_command', {
      payload: {
        operation: 'list_assignments',
        organization_id: target.organization_id,
        ...(target.branch_id ? { branch_id: target.branch_id } : {}),
      }
    }).then(res => {
      if (!active) return
      setLoading(false)
      if (res.error) {
        setLoadError(humanizeError(res.error, am, t('Could not load branch staff assignments. Try again.', 'የቅርንጫፍ ሠራተኛ ምደባዎችን መጫን አልተቻለም። እንደገና ይሞክሩ።')))
        setRows([])
        return
      }
      if (res.data && typeof res.data === 'object') {
        const list = (res.data as {
          assignments?: Array<{
            assignment_id?: string
            id?: string
            staff_name?: string
            full_name?: string
            email?: string
            role?: string
            scope_label?: string
            branch_name?: string
            status?: string
          }>
        }).assignments
        if (Array.isArray(list)) {
          setRows(list.map((item, idx) => ({
            id: item.assignment_id ?? item.id ?? `staff-${idx}`,
            name: item.staff_name ?? item.full_name ?? item.email ?? t('Staff member', 'ሠራተኛ'),
            email: item.email ?? '',
            role: item.role ?? 'performance_coach',
            scope: item.scope_label ?? item.branch_name ?? scopeLabel(target),
            status: item.status === 'revoked' ? 'revoked' : 'active',
          })))
        }
      }
    })
    return () => { active = false }
  }, [api, target.organization_id, target.branch_id, am, reloadTick])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return rows.filter(member => {
      if (roleFilter !== 'all' && member.role !== roleFilter) return false
      if (q && !member.name.toLowerCase().includes(q) && !member.email.toLowerCase().includes(q)) return false
      return true
    })
  }, [rows, query, roleFilter])

  return (
    <div className="stack">
      <section className="panel">
        <div className="row-card-head">
          <h2><Users aria-hidden="true" /> {t('Branch Staff Directory', 'የቅርንጫፍ ሠራተኞች ማውጫ')}</h2>
          <span className="pill"><CheckCircle2 aria-hidden="true" /> {t('Read-only', 'የሚነበብ ብቻ')}</span>
        </div>
        <p>
          {t(
            'Coaches and managers currently assigned to your branch. Contact your Organization Administrator to invite or modify staff assignments.',
            'በቅርንጫፍዎ ውስጥ የተመደቡ አሰልጣኞች እና ሥራ አስኪያጆች። የሠራተኛ ምደባዎችን ለመጋበዝ ወይም ለመቀየር የድርጅት አስተዳዳሪዎን ያነጋግሩ።'
          )}
        </p>

        <div className="org-grid" style={{ marginTop: '0.75rem', marginBottom: '1rem' }}>
          <label>
            {t('Search staff', 'ሠራተኛ ፈልግ')}
            <input
              type="search"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder={t('Name or email', 'ስም ወይም ኢሜይል')}
            />
          </label>
          <label>
            {t('Role', 'ሚና')}
            <select value={roleFilter} onChange={e => setRoleFilter(e.target.value)}>
              <option value="all">{t('All roles', 'ሁሉም ሚናዎች')}</option>
              <option value="branch_manager">{roleLabel('branch_manager', am)}</option>
              <option value="head_coach">{roleLabel('head_coach', am)}</option>
              <option value="performance_coach">{roleLabel('performance_coach', am)}</option>
            </select>
          </label>
        </div>

        {loading && <p role="status">{t('Loading branch staff…', 'የቅርንጫፍ ሠራተኞችን በመጫን ላይ…')}</p>}

        {loadError && (
          <div className="callout" role="alert" style={{ marginBottom: '1rem' }}>
            <span>{loadError}</span>
            <div className="actions" style={{ marginTop: '0.5rem' }}>
              <button type="button" className="secondary" onClick={() => setReloadTick(n => n + 1)}>
                <RefreshCw aria-hidden="true"/>{t('Retry', 'እንደገና ሞክር')}
              </button>
            </div>
          </div>
        )}

        {!loading && !loadError && !filtered.length ? (
          <p className="chart-empty">
            {t('No staff assignments found for this branch yet.', 'ለዚህ ቅርንጫፍ የተመደቡ ሠራተኞች ገና የሉም።')}
          </p>
        ) : (
          <div className="chart-list">
            {filtered.map(member => (
              <article className="row-card" key={member.id}>
                <div className="row-card-head">
                  <div>
                    <strong>{member.name}</strong>
                    {member.email && (
                      <p style={{ margin: '0.125rem 0 0', fontSize: '0.82rem', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                        <Mail aria-hidden="true" style={{ width: 13, height: 13 }} />
                        <span>{member.email}</span>
                      </p>
                    )}
                  </div>
                  <div className="benchmark-row-meta">
                    <span className="pill pill-accent">
                      <ShieldCheck aria-hidden="true" style={{ width: 13, height: 13 }} />
                      {roleLabel(member.role, am)}
                    </span>
                    <span className="pill">{member.scope}</span>
                    <span className={member.status === 'active' ? 'pill pill-accent' : 'pill'}>
                      {member.status === 'active' ? t('Active', 'ንቁ') : t('Revoked', 'ተሰርዟል')}
                    </span>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
