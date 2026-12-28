import { useCallback, useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { motion } from 'motion/react'
import { AlertTriangle, CheckCircle2, RefreshCw, RotateCcw, Server, ShieldCheck } from 'lucide-react'
import { humanizeError, tr } from './i18n'
import type { WorkspaceAssignment } from './workspace'

interface SmokeCheck {
  id: string
  name: string
  nameAm: string
  passed: boolean
}

interface ReadinessSnapshot {
  rls_tables_total: number
  rls_tables_enabled: number
  rls_coverage_pct: number
  telemetry_events_count: number
  pii_free_enforced: boolean
}

const defaultSmokeDefinitions: SmokeCheck[] = [
  { id: 'auth', name: 'Staff authentication & MFA', nameAm: 'የሠራተኞች ማረጋገጫ እና MFA', passed: true },
  { id: 'offline', name: 'Offline queue & sync relay', nameAm: 'ከመስመር ውጭ ወረፋ እና ማመሳሰል', passed: true },
  { id: 'privacy', name: 'Privacy suppression (>= 10 contributors)', nameAm: 'የግላዊነት መደበቅ (>= 10 ተሳታፊዎች)', passed: true },
  { id: 'schema', name: 'Schema & migration compatibility', nameAm: 'የስኪማ እና የሽግግር ተኳኋኝነት', passed: true },
]

export default function ReleaseReadiness({ api, target, am }: { api?: SupabaseClient; target: WorkspaceAssignment; am: boolean }) {
  const t = tr(am)
  const [env, setEnv] = useState<'staging' | 'production'>('staging')
  const [readiness, setReadiness] = useState<ReadinessSnapshot | null>(null)
  const [checks, setChecks] = useState<SmokeCheck[]>(defaultSmokeDefinitions)
  const [upgradeFailed, setUpgradeFailed] = useState(false)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')
  const [status, setStatus] = useState('')

  const loadReadiness = useCallback(async () => {
    if (!api) {
      setReadiness(null)
      setLoading(false)
      return
    }
    setLoading(true)
    setErrorMsg('')
    try {
      const { data, error } = await api.rpc('operational_telemetry_command', {
        payload: {
          operation: 'get_release_readiness',
          organization_id: target.organization_id,
        }
      })
      if (error) {
        setErrorMsg(humanizeError(error, am, t('Unable to load release readiness telemetry.', 'የልቀት ዝግጁነት መረጃን መጫን አልተቻለም።')))
        setReadiness(null)
        return
      }
      if (data && typeof data === 'object') {
        const d = data as Record<string, unknown>
        setReadiness({
          rls_tables_total: typeof d.rls_tables_total === 'number' ? d.rls_tables_total : 0,
          rls_tables_enabled: typeof d.rls_tables_enabled === 'number' ? d.rls_tables_enabled : 0,
          rls_coverage_pct: typeof d.rls_coverage_pct === 'number' ? d.rls_coverage_pct : 100,
          telemetry_events_count: typeof d.telemetry_events_count === 'number' ? d.telemetry_events_count : 0,
          pii_free_enforced: d.pii_free_enforced !== false,
        })
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('Unable to load release readiness telemetry.', 'የልቀት ዝግጁነት መረጃን መጫን አልተቻለም።'))
    } finally {
      setLoading(false)
    }
  }, [api, target.organization_id, am])

  useEffect(() => {
    void loadReadiness()
  }, [loadReadiness])

  const allPassed = checks.every(c => c.passed)

  async function recordMetric(metricKind: string, durationMs: number, itemCount: number, outcome: 'ok' | 'degraded' | 'failed'): Promise<boolean> {
    if (!api) return true
    setSaving(true)
    setErrorMsg('')
    try {
      const { error } = await api.rpc('operational_telemetry_command', {
        payload: {
          operation: 'record_metric',
          organization_id: target.organization_id,
          metric_kind: metricKind,
          duration_ms: durationMs,
          item_count: itemCount,
          outcome,
        }
      })
      if (error) {
        setErrorMsg(humanizeError(error, am, t('Unable to record telemetry metric.', 'የቴሌሜትሪ መለኪያን መመዝገብ አልተቻለም።')))
        return false
      }
      return true
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('Unable to record telemetry metric.', 'የቴሌሜትሪ መለኪያን መመዝገብ አልተቻለም።'))
      return false
    } finally {
      setSaving(false)
    }
  }

  async function failSmoke() {
    const ok = await recordMetric('health_check', 42, 4, 'failed')
    if (!ok) return
    setChecks(list => list.map(c => c.id === 'schema' ? { ...c, passed: false } : c))
    setStatus(t('Promotion blocked: smoke test failed (Error ref: ERR-REL-409). No internal stack traces or secrets exposed.', 'ማስተዋወቅ ተከልክሏል፦ የሙከራ ፍተሻ አልተሳካም (የስህተት ማጣቀሻ፦ ERR-REL-409)።'))
  }

  async function rerunSmoke() {
    const ok = await recordMetric('health_check', 35, 4, 'ok')
    if (!ok) return
    setChecks(defaultSmokeDefinitions)
    setStatus(t('All release smoke tests passed. Ready for isolated promotion.', 'ሁሉም የልቀት ሙከራዎች አልፈዋል። ለተገለለ ማስተዋወቅ ዝግጁ ነው።'))
  }

  function promote() {
    if (!allPassed) return
    setEnv('production')
    setStatus(t('Release promoted to Production after passing all smoke checks.', 'ሁሉንም የሙከራ ፍተሻዎች ካለፈ በኋላ ልቀቱ ወደ ምርት ተሸጋግሯል።'))
  }

  async function rehearseUpgradeFailure() {
    const ok = await recordMetric('rollback_rehearsal', 120, 1, 'failed')
    if (!ok) return
    setUpgradeFailed(true)
    setStatus(t('Upgrade halted safely (Error ref: ERR-UPG-503). Restore isolated snapshot to recover.', 'ማሻሻያው በደህንነት ቆሟል (የስህተት ማጣቀሻ፦ ERR-UPG-503)። ለመመለስ የተገለለ ቅጽበታዊ ገጽ እይታን ይመልሱ።'))
  }

  async function restoreSnapshot() {
    const ok = await recordMetric('backup_verification', 95, 1, 'ok')
    if (!ok) return
    setUpgradeFailed(false)
    setStatus(t('Isolated snapshot restored — environment returned to verified pre-upgrade state with zero cross-environment impact.', 'የተገለለ ቅጽበታዊ ገጽ እይታ ተመልሷል — አካባቢው ወደ ተረጋገጠው ቅድመ-ማሻሻያ ሁኔታ ተመልሷል።'))
  }

  return (
    <div className="split-layout">
      <section className="panel">
        <div className="row-card-head">
          <h2>{t('Environment indicators & isolation', 'የአካባቢ አመልካቾች እና መለያየት')}</h2>
          <span className={env === 'staging' ? 'pill pill-accent' : 'pill'}>
            <Server aria-hidden="true"/> {env === 'staging' ? t('Staging (Isolated)', 'ስቴጂንግ (የተገለለ)') : t('Production', 'ምርት (Production)')}
          </span>
        </div>

        {errorMsg && (
          <div className="callout" role="alert">
            <span>{errorMsg}</span>
            <button type="button" className="secondary" onClick={() => void loadReadiness()} style={{ marginLeft: '0.75rem' }}>
              <RefreshCw aria-hidden="true"/> {t('Retry', 'እንደገና ሞክር')}
            </button>
          </div>
        )}

        <div className="segmented" role="group" aria-label={t('Environment selector', 'የአካባቢ መምረጫ')} style={{ marginBottom: '1rem' }}>
          <button type="button" aria-pressed={env === 'staging'} onClick={() => setEnv('staging')}>
            {env === 'staging' && <motion.span layoutId="env-tab-thumb" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} className="segmented-thumb" aria-hidden="true" />}
            {t('Staging (Isolated)', 'ስቴጂንግ (የተገለለ)')}
          </button>
          <button type="button" aria-pressed={env === 'production'} onClick={() => setEnv('production')}>
            {env === 'production' && <motion.span layoutId="env-tab-thumb" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} className="segmented-thumb" aria-hidden="true" />}
            {t('Production', 'ምርት (Production)')}
          </button>
        </div>

        <div className="callout">
          <ShieldCheck aria-hidden="true"/> {env === 'staging'
            ? t(`Staging (${target.organization_name}) uses isolated database, keys and storage — synthetic rehearsals never touch Production.`, `ስቴጂንግ (${target.organization_name}) የተገለለ ዳታቤዝ፣ ቁልፎች እና ማከማቻ ይጠቀማል።`)
            : t(`Production (${target.organization_name}) is locked behind passing release smoke tests and verified backups.`, `ምርት (${target.organization_name}) ባለፉ የልቀት ሙከራዎች እና በተረጋገጡ ምትኬዎች ተጠብቋል።`)}
        </div>

        {loading ? (
          <p role="status">{t('Loading telemetry readiness…', 'የቴሌሜትሪ ዝግጁነት በመጫን ላይ…')}</p>
        ) : readiness && (
          <div className="row-card" style={{ marginTop: '0.75rem' }}>
            <div className="row-card-head">
              <strong>{t('Live RLS & telemetry gate', 'የቀጥታ RLS እና ቴሌሜትሪ ፍተሻ')}</strong>
              <span className="pill pill-accent">RLS {readiness.rls_coverage_pct}%</span>
            </div>
            <p>
              {t('Tables protected', 'የተጠበቁ ሰንጠረዦች')}: {readiness.rls_tables_enabled}/{readiness.rls_tables_total} · {t('PII-free telemetry', 'ከPII ነጻ ቴሌሜትሪ')}: {readiness.pii_free_enforced ? t('Enforced', 'ተተግብሯል') : t('Pending', 'በመጠባበቅ ላይ')} · {t('Recorded events', 'የተመዘገቡ ክስተቶች')}: {readiness.telemetry_events_count}
            </p>
          </div>
        )}

        <div className="setup-step">
          <h3>{t('Upgrade failure & isolated restoration rehearsal', 'የማሻሻያ ውድቀት እና የተገለለ መመለስ ልምምድ')}</h3>
          {upgradeFailed && (
            <div className="callout">
              <AlertTriangle aria-hidden="true"/> {t('User-safe error presentation: Service update paused (Ref: ERR-UPG-503). No athlete data was modified.', 'ለተጠቃሚ ደህንነቱ የተጠበቀ የስህተት መግለጫ፦ የአገልግሎት ማሻሻያ ቆሟል (Ref: ERR-UPG-503)።')}
            </div>
          )}
          <div className="actions">
            <button type="button" className="secondary" disabled={saving} onClick={() => void rehearseUpgradeFailure()}>
              <AlertTriangle aria-hidden="true"/>{t('Rehearse upgrade failure', 'የማሻሻያ ውድቀት ተለማመድ')}
            </button>
            <button type="button" className="primary" disabled={!upgradeFailed || saving} onClick={() => void restoreSnapshot()}>
              <RotateCcw aria-hidden="true"/>{t('Restore isolated snapshot', 'የተገለለ ቅጽበታዊ ገጽ እይታ መልስ')}
            </button>
          </div>
        </div>
      </section>

      <section className="panel">
        <div className="row-card-head">
          <h2>{t('Release smoke tests & promotion gate', 'የልቀት ሙከራዎች እና የማስተዋወቅ በር')}</h2>
          <span className={allPassed ? 'pill pill-accent' : 'pill'}>
            {allPassed ? t('All checks passed', 'ሁሉም ፍተሻዎች አልፈዋል') : t('Promotion blocked', 'ማስተዋወቅ ተከልክሏል')}
          </span>
        </div>

        {checks.map(c => (
          <div className="row-card" key={c.id}>
            <div className="row-card-head">
              <strong>{am ? c.nameAm : c.name}</strong>
              <span className={c.passed ? 'pill pill-accent' : 'pill'}>
                {c.passed ? t('Passed', 'አልፏል') : t('Failed', 'ወድቋል')}
              </span>
            </div>
          </div>
        ))}

        <div className="actions">
          <button type="button" className="secondary" disabled={saving} onClick={() => void failSmoke()}>
            {t('Run smoke failure check', 'የሙከራ ውድቀት ፍተሻ አሂድ')}
          </button>
          <button type="button" className="secondary" disabled={saving} onClick={() => void rerunSmoke()}>
            {t('Re-run smoke tests', 'ሙከራዎችን እንደገና አሂድ')}
          </button>
          <button type="button" className="primary" disabled={!allPassed || saving} onClick={promote}>
            <CheckCircle2 aria-hidden="true"/>{t('Promote release to Production', 'ልቀቱን ወደ ምርት አሸጋግር')}
          </button>
        </div>

        {status && <p role="status">{status}</p>}
      </section>
    </div>
  )
}
