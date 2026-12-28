import { useCallback, useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { BarChart3, Lock, RefreshCw, ShieldCheck } from 'lucide-react'
import { humanizeError, humanizeSlug, tr } from './i18n'
import type { WorkspaceAssignment } from './workspace'

interface AthleteSummary {
  athlete_name: string
  protocol_label: string
  result_value: string
  assessment_date: string
  personal_best: string
  change_label: string
  objective_label: string
}

interface CohortResult {
  sufficient: boolean
  contributors?: number
  median?: string
  band?: string
  population: string
  dateRange: string
  bandVersion: string
}

interface BandHistoryItem {
  id: string
  date: string
  value: string
  band: string
  version: string
  population: string
  dateRange: string
}

function asString(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : v == null ? fallback : String(v)
}

function displayLabel(raw: string, am: boolean): string {
  const trimmed = raw.trim()
  if (!trimmed || trimmed === '—') return '—'
  if (/^[a-z0-9]+_[a-z0-9_]+$/.test(trimmed)) return humanizeSlug(trimmed, am)
  return trimmed
}

export default function PeerComparison({
  api,
  target,
  athleteId,
  athleteName,
  am,
  embedded = false,
}: {
  api?: SupabaseClient
  target: WorkspaceAssignment
  athleteId?: string
  athleteName?: string
  am: boolean
  embedded?: boolean
}) {
  const t = tr(am)
  const [ageGroup, setAgeGroup] = useState<'u17_boys' | 'u17_small'>('u17_boys')
  const [position, setPosition] = useState<'all' | 'goalkeepers'>('all')
  const [scope, setScope] = useState<'programme' | 'branch'>('programme')
  const [athleteSummary, setAthleteSummary] = useState<AthleteSummary | null>(null)
  const [cohort, setCohort] = useState<CohortResult | null>(null)
  const [historicalBands, setHistoricalBands] = useState<BandHistoryItem[]>([])
  const [loading, setLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')

  const loadComparison = useCallback(async () => {
    if (!api) {
      setAthleteSummary(null)
      setCohort(null)
      setHistoricalBands([])
      setLoading(false)
      return
    }
    setLoading(true)
    setErrorMsg('')
    try {
      const [peerRes, bandsRes] = await Promise.all([
        api.rpc('benchmark_command', {
          payload: {
            operation: 'peer_comparison',
            organization_id: target.organization_id,
            ...(athleteId ? { athlete_id: athleteId } : {}),
            protocol_code: 'sprint_20m',
            metric_code: 'time_s',
            method: 'electronic_gate',
            branch_id: scope === 'branch' ? target.branch_id : null,
            scope,
            age_group: ageGroup,
            position,
            min_age_years: 15,
            max_age_years: 17,
          }
        }),
        api.rpc('benchmark_command', {
          payload: {
            operation: 'list_band_versions',
            protocol_code: 'sprint_20m',
          }
        }),
      ])

      if (peerRes.error) {
        setErrorMsg(humanizeError(peerRes.error, am, t('Unable to load peer comparison.', 'የእኩዮች ንጽጽርን መጫን አልተቻለም።')))
        setCohort(null)
      } else if (peerRes.data && typeof peerRes.data === 'object') {
        const d = peerRes.data as Record<string, unknown>
        if (d.athlete && typeof d.athlete === 'object') {
          const a = d.athlete as Record<string, unknown>
          setAthleteSummary({
            athlete_name: asString(a.athlete_name, athleteName || 'Athlete'),
            protocol_label: asString(a.protocol_label, '20m Sprint (s)'),
            result_value: asString(a.result_value),
            assessment_date: asString(a.assessment_date),
            personal_best: asString(a.personal_best),
            change_label: asString(a.change_label),
            objective_label: asString(a.objective_label),
          })
        } else {
          setAthleteSummary(null)
        }

        const stats = d.stats && typeof d.stats === 'object' ? d.stats as Record<string, unknown> : null
        const count = typeof d.contributor_count === 'number'
          ? d.contributor_count
          : typeof d.contributors === 'number'
            ? d.contributors
            : typeof d.cohort_size === 'number'
              ? d.cohort_size
              : null
        const suppressed = d.suppressed === true || d.sufficient === false || (count !== null && count < 10)
        if (d.status === 'empty' && !d.suppressed) {
          setCohort(null)
        } else {
          const rawMedian = d.median ?? d.cohort_median ?? stats?.median
          setCohort({
            sufficient: !suppressed,
            contributors: suppressed ? undefined : (count ?? undefined),
            median: suppressed ? undefined : (rawMedian != null ? asString(rawMedian) : undefined),
            band: suppressed ? undefined : asString(d.band ?? d.performance_band, t('Approved cohort band', 'የጸደቀ የቡድን ደረጃ')),
            population: asString(d.population ?? d.reference_population, target.organization_name),
            dateRange: asString(d.date_range ?? d.dateRange, '—'),
            bandVersion: asString(d.band_version ?? d.bandVersion, '—'),
          })
        }
      }

      if (bandsRes.error) {
        setErrorMsg(prev => prev || humanizeError(bandsRes.error, am, t('Unable to load band versions.', 'የደረጃ ስሪቶችን መጫን አልተቻለም።')))
        setHistoricalBands([])
      } else {
        const rawStandards = Array.isArray((bandsRes.data as { standards?: unknown[] } | null)?.standards)
          ? (bandsRes.data as { standards: Record<string, unknown>[] }).standards
          : []
        setHistoricalBands(rawStandards.map((s, idx) => ({
          id: asString(s.standard_id ?? s.id, `hb-${idx}`),
          date: asString(s.assessment_date ?? s.published_at).slice(0, 10) || '—',
          value: asString(s.value ?? s.measured_value),
          band: asString(s.band_label ?? s.band ?? s.status),
          version: asString(s.version_label ?? (s.version_number != null ? `Band Version v${s.version_number}` : 'Preserved')),
          population: asString(s.source_population ?? s.population_key, '—'),
          dateRange: asString(s.date_range, '—'),
        })))
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('Unable to load peer comparison.', 'የእኩዮች ንጽጽርን መጫን አልተቻለም።'))
    } finally {
      setLoading(false)
    }
  }, [api, target.organization_id, target.branch_id, target.organization_name, athleteId, athleteName, ageGroup, position, scope, am])

  useEffect(() => {
    void loadComparison()
  }, [loadComparison])

  const Container = embedded ? 'div' : 'section'
  const containerClass = embedded ? 'setup-step' : 'panel'
  const Heading = embedded ? 'h3' : 'h2'

  return (
    <div className="stack-col">
      <Container className={containerClass} style={embedded ? { marginTop: 0 } : undefined}>
        <div className="row-card-head">
          <Heading>{t('Athlete result & peer context', 'የአትሌት ውጤት እና የእኩዮች ንጽጽር')}</Heading>
          <span className="pill"><BarChart3 aria-hidden="true"/> {athleteSummary?.protocol_label || t('Protocol benchmark', 'የፕሮቶኮል መለኪያ')}</span>
        </div>

        {errorMsg && (
          <div className="callout" role="alert">
            <span>{errorMsg}</span>
            <div className="actions" style={{ marginTop: '0.5rem' }}>
              <button type="button" className="secondary" style={{ minHeight: 44 }} onClick={() => void loadComparison()}>
                <RefreshCw aria-hidden="true"/> {t('Retry', 'እንደገና ሞክር')}
              </button>
            </div>
          </div>
        )}

        <div className="setup-step">
          <h3>{t('Athlete own performance (primary)', 'የአትሌቱ የራሱ አፈጻጸም (ቀዳሚ)')}</h3>
          {loading ? (
            <p role="status">{t('Loading athlete benchmark context…', 'የአትሌት መለኪያ ንጽጽር በመጫን ላይ…')}</p>
          ) : athleteSummary ? (
            <div className="row-card">
              <div className="row-card-head">
                <strong>{athleteSummary.athlete_name} · {athleteSummary.result_value}</strong>
                <span className="pill pill-accent">{athleteSummary.assessment_date}</span>
              </div>
              <p>
                {t('Personal Best', 'የግል ምርጥ')}: <strong>{athleteSummary.personal_best}</strong> · {t('Change', 'ለውጥ')}: <strong>{athleteSummary.change_label}</strong> · {t('Objective', 'ዓላማ')}: <strong>{athleteSummary.objective_label}</strong>
              </p>
            </div>
          ) : (
            <p>{t('No finalized athlete results available for peer comparison yet.', 'ለእኩዮች ንጽጽር የተጠናቀቀ የአትሌት ውጤት እስካሁን የለም።')}</p>
          )}
        </div>

        <div className="setup-step">
          <h3>{t('Permitted peer filters', 'የተፈቀዱ የእኩዮች ማጣሪያዎች')}</h3>
          <div className="org-grid">
            <label>{t('Age group', 'የዕድሜ ቡድን')}
              <select value={ageGroup} onChange={e => setAgeGroup(e.target.value as 'u17_boys' | 'u17_small')}>
                <option value="u17_boys">{t('U17 Boys', 'ከ17 ዓመት በታች ወንዶች')}</option>
                <option value="u17_small">{t('U17 Regional Trialists (small)', 'ከ17 ዓመት በታች ክልላዊ (ትንሽ ቡድን)')}</option>
              </select>
            </label>
            <label>{t('Position', 'ቦታ')}
              <select value={position} onChange={e => setPosition(e.target.value as 'all' | 'goalkeepers')}>
                <option value="all">{t('All positions', 'ሁሉም ቦታዎች')}</option>
                <option value="goalkeepers">{t('Goalkeepers', 'ግብ ጠባቂዎች')}</option>
              </select>
            </label>
            <label>{t('Comparison scope', 'የንጽጽር ወሰን')}
              <select value={scope} onChange={e => setScope(e.target.value as 'programme' | 'branch')}>
                <option value="programme">{t('Programme-wide', 'በፕሮግራም ደረጃ')}</option>
                <option value="branch">{t('Branch only', 'በቅርንጫፍ ብቻ')}</option>
              </select>
            </label>
          </div>
        </div>

        {!loading && cohort && (
          cohort.sufficient ? (
            <div className="row-card">
              <div className="row-card-head">
                <strong>{t('Approved performance band', 'የጸደቀ የአፈጻጸም ደረጃ')}: {displayLabel(cohort.band ?? '', am)}</strong>
                <span className="pill pill-accent">{cohort.bandVersion}</span>
              </div>
              <p>{t('Reference population', 'የማጣቀሻ ህዝብ')}: <strong>{cohort.population}</strong></p>
              <p>{t('Date range', 'የቀን ክልል')}: {cohort.dateRange}{cohort.median ? <> · {t('Cohort median', 'የቡድን መካከለኛ')}: <strong>{cohort.median}</strong></> : null}{cohort.contributors != null ? ` · n = ${cohort.contributors}` : ''}</p>
            </div>
          ) : (
            <div className="callout">
              <Lock aria-hidden="true"/> <strong>{t('Insufficient sample', 'በቂ ናሙና የለም')}</strong> — {t('Peer comparison and performance bands are suppressed when fewer than 10 contributors match the selected filters. Underlying counts and talent scores are never shown.', 'ከተመረጡት ማጣሪያዎች ጋር የሚዛመዱ ተሳታፊዎች ከ10 በታች ሲሆኑ የእኩዮች ንጽጽር እና የአፈጻጸም ደረጃዎች ይደበቃሉ። ትክክለኛ ብዛት እና የተሰጥኦ ነጥብ በጭራሽ አይታይም።')}
            </div>
          )
        )}
      </Container>

      <Container className={containerClass} style={embedded ? { marginTop: 0 } : undefined}>
        <div className="row-card-head">
          <Heading>{t('Preserved historical band versions', 'የተጠበቁ ታሪካዊ የደረጃ ስሪቶች')}</Heading>
          <span className="pill"><ShieldCheck aria-hidden="true"/> {t('Immutable history', 'የማይቀየር ታሪክ')}</span>
        </div>
        <p>{t('Past assessments retain the approved performance band version active at the time of assessment. No composite talent score is generated.', 'ያለፉ ምዘናዎች በምዘናው ወቅት የጸደቀውን የአፈጻጸም ደረጃ ስሪት ይይዛሉ። የተጣመረ የተሰጥኦ ነጥብ አይፈጠርም።')}</p>

        {historicalBands.length === 0 ? (
          <div className="callout">
            {t('No published performance band versions recorded yet.', 'እስካሁን ምንም የታተመ የአፈጻጸም ደረጃ ስሪት አልተመዘገበም።')}
          </div>
        ) : historicalBands.map(item => (
          <article className="row-card" key={item.id}>
            <div className="row-card-head">
              <strong>{[item.date, item.value, displayLabel(item.band, am)].filter(Boolean).join(' · ')}</strong>
              <span className="pill">{item.version}</span>
            </div>
            <p>{t('Reference population', 'የማጣቀሻ ህዝብ')}: {displayLabel(item.population, am)}</p>
            <p>{t('Date range', 'የቀን ክልል')}: {item.dateRange}</p>
          </article>
        ))}
      </Container>
    </div>
  )
}
