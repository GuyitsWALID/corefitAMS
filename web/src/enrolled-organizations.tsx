import { ReadProblem, readProblem, type Problem } from './programme-records'
import { useEffect, useMemo, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { Building2, CheckCircle2, Clock, SlidersHorizontal } from 'lucide-react'
import { tr } from './i18n'

export interface EnrolledOrgRow {
  organization_id: string
  organization_name: string
  district: string | null
  branch_count: number
  n_eligible: number
  n_baseline: number
  n_retested: number
  baseline_pct: number
  retest_pct: number
  last_assessment_at: string | null
  status: 'on_track' | 'behind' | 'no_activity'
  missing_required_count?: number
  incompatible_method_count?: number
}

export default function EnrolledOrganizations({
  api,
  programmeId,
  am,
}: {
  api?: SupabaseClient
  programmeId?: string | null
  am: boolean
}) {
  const t = tr(am)
  const [problem, setProblem] = useState<Problem | null>(null)
  const [loading, setLoading] = useState(Boolean(api))
  const [rows, setRows] = useState<EnrolledOrgRow[]>([])
  const [districtFilter, setDistrictFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')
  const [query, setQuery] = useState('')

  useEffect(() => {
    if (!api) return
    let active = true
    setProblem(null)
    setRows([])
    setLoading(true)
    void api.rpc('system_outlook_command', {
      p_action: 'enrolled_organizations',
      p_payload: {
        ...(programmeId ? { programme_id: programmeId } : {}),
        ...(districtFilter !== 'all' ? { district: districtFilter } : {}),
        ...(statusFilter !== 'all' ? { status: statusFilter } : {}),
      },
    }).then(res => {
      if (!active) return
      setLoading(false)
      const issue = readProblem(res)
      if (issue) return setProblem(issue)
      const list = res.data.rows
      if (!Array.isArray(list) || !list.every(row =>
        row && typeof row.organization_id === 'string' && typeof row.organization_name === 'string' &&
        ['on_track', 'behind', 'no_activity'].includes(row.status) &&
        [row.branch_count, row.n_eligible, row.n_baseline, row.n_retested, row.baseline_pct, row.retest_pct].every(Number.isFinite)
      )) return setProblem('failed')
      setRows(list)
    })
    return () => { active = false }
  }, [api, programmeId, districtFilter, statusFilter])

  const normalized = useMemo(() => rows.map(r => ({
    id: r.organization_id,
    name: r.organization_name,
    district: r.district ?? t('Unassigned', 'ያልተመደበ'),
    branches: r.branch_count,
    eligible: r.n_eligible,
    baseline: r.n_baseline,
    retest: r.n_retested,
    baselinePct: r.baseline_pct,
    retestPct: r.retest_pct,
    lastActivity: r.last_assessment_at,
    status: r.status,
    missingRequired: typeof r.missing_required_count === 'number' ? r.missing_required_count : null,
    incompatibleMethod: typeof r.incompatible_method_count === 'number' ? r.incompatible_method_count : null,
  })), [rows, t])

  const districts = useMemo(() => [...new Set(normalized.map(r => r.district).filter(Boolean))], [normalized])

  const filtered = useMemo(() => normalized.filter(r => {
    if (districtFilter !== 'all' && r.district !== districtFilter) return false
    if (statusFilter !== 'all' && r.status !== statusFilter) return false
    const q = query.trim().toLowerCase()
    if (q && !`${r.name} ${r.district}`.toLowerCase().includes(q)) return false
    return true
  }), [normalized, districtFilter, statusFilter, query])

  function statusLabel(st: string) {
    if (st === 'on_track') return t('On track', 'በመስመር ላይ')
    if (st === 'behind') return t('Behind', 'ወደ ኋላ የቀረ')
    return t('No activity', 'እንቅስቃሴ የለም')
  }

  return (
    <div className="exec-dash">
      <section className="panel">
        <div className="row-card-head">
          <h2><SlidersHorizontal aria-hidden="true" /> {t('Compliance & Participation Filters', 'የተሳትፎ እና ሽፋን ማጣሪያዎች')}</h2>
          <span className="pill pill-accent">{filtered.length} {t('organizations', 'ድርጅቶች')}</span>
        </div>
        <p>{t('Read-only compliance overview across enrolled organizations. Individual athlete identities remain concealed.', 'በተመዘገቡ ድርጅቶች ላይ የሚነበብ ብቻ የሽፋን ማጠቃለያ። የግል አትሌቶች ማንነት እንደተደበቀ ይቆያል።')}</p>
        <div className="org-grid">
          <label>{t('Search organization', 'ድርጅት ፈልግ')}
            <input value={query} onChange={e => setQuery(e.target.value)} placeholder={t('Organization or district', 'ድርጅት ወይም ክፍለ ከተማ')} />
          </label>
          <label>{t('District', 'ክፍለ ከተማ')}
            <select value={districtFilter} onChange={e => setDistrictFilter(e.target.value)}>
              <option value="all">{t('All districts', 'ሁሉም ክፍለ ከተሞች')}</option>
              {districts.map(d => <option key={d} value={d}>{d}</option>)}
            </select>
          </label>
          <label>{t('Status', 'ሁኔታ')}
            <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
              <option value="all">{t('All statuses', 'ሁሉም ሁኔታዎች')}</option>
              <option value="on_track">{t('On track', 'በመስመር ላይ')}</option>
              <option value="behind">{t('Behind', 'ወደ ኋላ የቀረ')}</option>
              <option value="no_activity">{t('No activity', 'እንቅስቃሴ የለም')}</option>
            </select>
          </label>
        </div>
      </section>

      <section className="panel">
        <div className="row-card-head">
          <h2><Building2 aria-hidden="true" /> {t('Enrolled Organizations', 'የተመዘገቡ ድርጅቶች')}</h2>
          <span className="pill"><CheckCircle2 aria-hidden="true" /> {t('Read-only', 'የሚነበብ ብቻ')}</span>
        </div>

        {loading && <p role="status">{t('Loading enrolled organizations…', 'የተመዘገቡ ድርጅቶችን በመጫን ላይ…')}</p>}

        {problem ? <ReadProblem problem={problem} am={am}/> : !loading && !filtered.length ? (
          <p className="chart-empty">{t('No enrolled organizations match the selected filters yet.', 'ከተመረጡት ማጣሪያዎች ጋር የሚዛመዱ ድርጅቶች ገና የሉም።')}</p>
        ) : (
          <div className="chart-list">
            {filtered.map(org => (
              <article className="benchmark-row" key={org.id}>
                <div className="benchmark-row-head">
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '0.25rem 0.5rem', minWidth: 0 }}>
                    <strong>{org.name}</strong>
                    <span style={{ color: 'var(--ink-muted)', fontSize: '0.8rem' }}>
                      {org.district} · {org.branches} {t('branches', 'ቅርንጫፎች')}
                    </span>
                  </div>
                  <div className="benchmark-row-meta">
                    <span className={org.status === 'on_track' ? 'pill pill-accent' : 'pill'}>
                      {statusLabel(org.status)}
                    </span>
                    <span className="pill">{t('Eligible', 'ብቁ')}: {org.eligible}</span>
                    <span className="pill">{t('Baseline', 'መነሻ')}: {org.baseline} ({org.baselinePct}%)</span>
                    <span className="pill pill-accent">{t('Retest', 'ድጋሚ')}: {org.retest} ({org.retestPct}%)</span>
                    {org.missingRequired !== null && org.missingRequired > 0 && (
                      <span className="pill">{t('Missing required', 'የጎደሉ አስገዳጅ')}: {org.missingRequired}</span>
                    )}
                    {org.incompatibleMethod !== null && org.incompatibleMethod > 0 && (
                      <span className="pill">{t('Incompatible method', 'የማይጣጣም ዘዴ')}: {org.incompatibleMethod}</span>
                    )}
                  </div>
                </div>
                <div className="funnel-track" aria-label={`${org.name} ${org.baselinePct}% / ${org.retestPct}%`}>
                  <div className="funnel-bar base" style={{ width: `${org.baselinePct}%` }} />
                  <div className="funnel-bar retest" style={{ width: `${org.retestPct}%` }} />
                </div>
                <p style={{ margin: 0, fontSize: '0.78rem', color: 'var(--ink-muted)' }}>
                  <Clock aria-hidden="true" style={{ width: 13, height: 13, marginRight: 4 }} />
                  {org.lastActivity
                    ? `${t('Last activity', 'የመጨረሻ እንቅስቃሴ')}: ${new Date(org.lastActivity).toLocaleDateString()}`
                    : t('No recorded assessment activity yet.', 'የተመዘገበ የምዘና እንቅስቃሴ ገና የለም።')}
                </p>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
