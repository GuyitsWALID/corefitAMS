import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { ArrowLeft, CalendarClock, CheckCircle2, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react'
import { tr } from './i18n'
import { isId, type WorkspaceAssignment } from './workspace'
import { readProblem, ReadProblem, type Problem } from './programme-records'
import type { CycleRecord, CycleRequirement } from './assessment-cycles'
import './assessment-cycles.css'

export interface OrgCycleSummary {
  cycle_id: string
  programme_id?: string
  programme_name?: string
  title: string
  sport_code: string
  age_groups: string[]
  baseline_window: { window_id?: string | null; starts_on: string; ends_on: string }
  retest_window: { window_id?: string | null; starts_on: string; ends_on: string }
  requirements: CycleRequirement[]
  status: 'active' | 'closed' | 'draft'
  activated_at?: string | null
}

function validOrgCycle(row: unknown): row is OrgCycleSummary {
  if (!row || typeof row !== 'object') return false
  const c = row as Partial<OrgCycleSummary>
  return isId(c.cycle_id ?? '') &&
    typeof c.title === 'string' &&
    typeof c.sport_code === 'string' &&
    Array.isArray(c.age_groups) &&
    Boolean(c.baseline_window && typeof c.baseline_window.starts_on === 'string' && typeof c.baseline_window.ends_on === 'string') &&
    Boolean(c.retest_window && typeof c.retest_window.starts_on === 'string' && typeof c.retest_window.ends_on === 'string') &&
    Array.isArray(c.requirements)
}

export async function fetchAuthorizedOrgCycles(
  api: SupabaseClient,
  organizationId: string,
): Promise<{ cycles: OrgCycleSummary[]; problem: Problem | null }> {
  const res = await api.rpc('programme_cycle_command', {
    payload: { operation: 'list_org_cycles', organization_id: organizationId }
  })
  if (res.error) return { cycles: [], problem: readProblem(res) }
  const data = res.data as { cycles?: unknown[] } | null
  if (!data || !Array.isArray(data.cycles)) return { cycles: [], problem: 'failed' }
  return { cycles: data.cycles.filter(validOrgCycle), problem: null }
}

export async function fetchAuthorizedOrgCycle(
  api: SupabaseClient,
  organizationId: string,
  cycleId: string,
): Promise<{ cycle: OrgCycleSummary | null; problem: Problem | null }> {
  const res = await api.rpc('programme_cycle_command', {
    payload: { operation: 'get_org_cycle', organization_id: organizationId, cycle_id: cycleId }
  })
  if (res.error) return { cycle: null, problem: readProblem(res) }
  const raw = (res.data && typeof res.data === 'object' && 'cycle' in res.data)
    ? (res.data as { cycle: unknown }).cycle
    : res.data
  if (!validOrgCycle(raw)) return { cycle: null, problem: 'failed' }
  return { cycle: raw, problem: null }
}

export function fromCycleRecord(c: CycleRecord): OrgCycleSummary {
  return {
    cycle_id: c.cycle_id,
    programme_id: c.programme_id,
    title: c.title,
    sport_code: c.sport_code,
    age_groups: c.age_groups,
    baseline_window: c.baseline_window,
    retest_window: c.retest_window,
    requirements: c.requirements,
    status: c.status,
    activated_at: c.activated_at,
  }
}

export default function OrgCycles({
  api,
  target,
  cycleId,
  am,
  onBack,
  onOpenEvents,
}: {
  api: SupabaseClient
  target: WorkspaceAssignment
  cycleId?: string | null
  am: boolean
  onBack?: () => void
  onOpenEvents?: (cycle: OrgCycleSummary) => void
}) {
  const t = tr(am)
  const [cycles, setCycles] = useState<OrgCycleSummary[]>([])
  const [selected, setSelected] = useState<OrgCycleSummary | null>(null)
  const [loading, setLoading] = useState(true)
  const [problem, setProblem] = useState<Problem | null>(null)
  const [reloadTick, setReloadTick] = useState(0)

  useEffect(() => {
    let active = true
    setLoading(true)
    setProblem(null)
    setSelected(null)
    setCycles([])

    async function load() {
      if (cycleId && isId(cycleId)) {
        const res = await fetchAuthorizedOrgCycle(api, target.organization_id, cycleId)
        if (!active) return
        if (res.problem) {
          setProblem(res.problem)
          setLoading(false)
          return
        }
        if (res.cycle) {
          setSelected(res.cycle)
          setCycles([res.cycle])
        }
        setLoading(false)
        return
      }
      const res = await fetchAuthorizedOrgCycles(api, target.organization_id)
      if (!active) return
      if (res.problem) {
        setProblem(res.problem)
        setLoading(false)
        return
      }
      setCycles(res.cycles)
      setSelected(res.cycles[0] ?? null)
      setLoading(false)
    }

    void load()
    return () => { active = false }
  }, [api, target.organization_id, cycleId, reloadTick])

  const canOpenEvents = target.actions.includes('entry') || target.actions.includes('finalize') || target.role === 'branch_manager'

  return (
    <div className="cycles">
      <div className="actions" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        {onBack && (
          <button type="button" className="secondary" onClick={onBack}>
            <ArrowLeft aria-hidden="true" />
            {t('Back to Notifications', 'ወደ ማሳወቂያዎች ተመለስ')}
          </button>
        )}
        <button type="button" className="secondary" onClick={() => setReloadTick(n => n + 1)}>
          <RefreshCw aria-hidden="true" />
          {t('Refresh requirements', 'መስፈርቶችን አድስ')}
        </button>
      </div>

      {loading && (
        <section className="panel">
          <p role="status">{t('Loading authorized assessment cycle requirements…', 'የተፈቀዱ የምዘና ዙር መስፈርቶች በመጫን ላይ…')}</p>
        </section>
      )}

      {!loading && problem && (
        <section className="panel">
          <ReadProblem problem={problem} am={am} />
          <div className="actions" style={{ marginTop: '0.75rem' }}>
            <button type="button" className="secondary" onClick={() => setReloadTick(n => n + 1)}>
              <RefreshCw aria-hidden="true" />
              {t('Try again', 'እንደገና ሞክር')}
            </button>
          </div>
          {problem === 'denied' && (
            <p className="field-hint">
              {t(
                'Your organization is not participating in this assessment cycle or access has been revoked.',
                'ድርጅትዎ በዚህ የምዘና ዙር ውስጥ አይሳተፍም ወይም መዳረሻው ተሰርዟል።'
              )}
            </p>
          )}
        </section>
      )}

      {!loading && !problem && !selected && (
        <section className="panel">
          <h2>{t('No active assessment cycles', 'ምንም ንቁ የምዘና ዙሮች የሉም')}</h2>
          <p>
            {t(
              'No active programme assessment cycles are currently assigned to this organization.',
              'በአሁኑ ጊዜ ለዚህ ድርጅት የተመደቡ ንቁ የፕሮግራም ምዘና ዙሮች የሉም።'
            )}
          </p>
        </section>
      )}

      {!loading && !problem && selected && (
        <>
          {cycles.length > 1 && (
            <section className="panel">
              <label>
                {t('Active assessment cycle', 'ንቁ የምዘና ዙር')}
                <select
                  aria-label={t('Active assessment cycle', 'ንቁ የምዘና ዙር')}
                  value={selected.cycle_id}
                  onChange={e => {
                    const found = cycles.find(c => c.cycle_id === e.target.value)
                    if (found) setSelected(found)
                  }}
                >
                  {cycles.map(c => (
                    <option key={c.cycle_id} value={c.cycle_id}>
                      {c.title} ({c.sport_code})
                    </option>
                  ))}
                </select>
              </label>
            </section>
          )}

          <section className="panel">
            <div className="row-card-head">
              <div>
                <span className="pill pill-accent">
                  <CalendarClock aria-hidden="true" />{' '}
                  {selected.status === 'active'
                    ? t('Active Cycle', 'ንቁ ዙር')
                    : selected.status === 'closed'
                      ? t('Closed Cycle', 'የተዘጋ ዙር')
                      : t('Draft', 'ረቂቅ')}
                </span>
                <h2 style={{ marginTop: '0.5rem' }}>{selected.title}</h2>
                {selected.programme_name && <p className="field-hint">{selected.programme_name}</p>}
              </div>
              {canOpenEvents && onOpenEvents && (
                <button type="button" className="primary" onClick={() => onOpenEvents(selected)}>
                  <CheckCircle2 aria-hidden="true" />
                  {t('Open in Events & Capture', 'በክስተቶች እና ምዝገባ ክፈት')}
                </button>
              )}
            </div>

            <div className="cycle-summary-grid" style={{ marginTop: '1rem' }}>
              <div className="kpi-tile">
                <span>{t('Sport', 'ስፖርት')}</span>
                <strong style={{ textTransform: 'capitalize' }}>{selected.sport_code}</strong>
              </div>
              <div className="kpi-tile">
                <span>{t('Eligible cohorts', 'ብቁ የዕድሜ ቡድኖች')}</span>
                <strong>{selected.age_groups.join(', ') || '—'}</strong>
              </div>
              <div className="kpi-tile">
                <span>{t('Baseline window', 'የመጀመሪያ መስኮት')}</span>
                <strong>{selected.baseline_window.starts_on} → {selected.baseline_window.ends_on}</strong>
              </div>
              <div className="kpi-tile">
                <span>{t('Retest window', 'የድጋሚ ምዘና መስኮት')}</span>
                <strong>{selected.retest_window.starts_on} → {selected.retest_window.ends_on}</strong>
              </div>
            </div>
          </section>

          <section className="panel">
            <div className="row-card-head">
              <h2>{t('Pinned approved shared protocols', 'የተሰኩ የጸደቁ የጋራ ፕሮቶኮሎች')}</h2>
              <span className="pill">{selected.requirements.length}</span>
            </div>
            <div className="callout" style={{ marginBottom: '0.875rem' }}>
              <ShieldAlert aria-hidden="true" />{' '}
              {t(
                'Only these pinned approved shared protocol versions satisfy required cycle tests. Local protocol copies cannot satisfy required government cycle tests.',
                'አስገዳጅ የዙር ፈተናዎችን የሚያሟሉት እነዚህ የተሰኩ የጸደቁ የጋራ ፕሮቶኮል ስሪቶች ብቻ ናቸው። አካባቢያዊ ቅጂዎች አስገዳጅ የመንግሥት ዙር ፈተናዎችን አያሟሉም።'
              )}
            </div>

            {selected.requirements.length === 0 ? (
              <p>{t('No protocol requirements pinned to this cycle.', 'በዚህ ዙር ላይ የተሰኩ የፕሮቶኮል መስፈርቶች የሉም።')}</p>
            ) : (
              <div className="cycle-list">
                {selected.requirements.map(req => (
                  <article className="cycle-test-row" key={req.protocol_version_id}>
                    <div className="cycle-test-meta">
                      <strong>{am && req.name_am ? req.name_am : req.name_en}</strong>
                      <span className="pill">v{req.version_number}</span>
                      <span className={req.is_required ? 'pill pill-accent' : 'pill'}>
                        {req.is_required ? t('Required', 'አስገዳጅ') : t('Optional', 'አማራጭ')}
                      </span>
                      {req.approval_reference && (
                        <span className="pill">
                          <ShieldCheck aria-hidden="true" /> {req.approval_reference}
                          {req.approval_authority ? ` · ${req.approval_authority}` : ''}
                        </span>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  )
}
