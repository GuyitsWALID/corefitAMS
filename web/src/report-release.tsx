import { useCallback, useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { AlertTriangle, CheckCircle2, History, RefreshCw } from 'lucide-react'
import { humanizeError, tr } from './i18n'
import type { WorkspaceAssignment } from './workspace'

interface ReleaseRecord {
  release_id: string
  snapshot_id: string
  cycle_id: string
  version: string
  releasedAt: string
  status: 'original' | 'replacement'
  supersedes?: string
  summaryLine: string
  citywideMedian: string
  pairs: number
  note: string
}

function asString(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : v == null ? fallback : String(v)
}

function asNumber(v: unknown, fallback = 0): number {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : fallback
}

function normalizeRelease(raw: Record<string, unknown>, idx: number): ReleaseRecord {
  const supersedes = raw.supersedes ? asString(raw.supersedes) : (raw.supersedes_version ? asString(raw.supersedes_version) : undefined)
  const isReplacement = raw.status === 'replacement' || Boolean(supersedes)
  return {
    release_id: asString(raw.release_id ?? raw.id, `rel-${idx}`),
    snapshot_id: asString(raw.snapshot_id),
    cycle_id: asString(raw.cycle_id),
    version: asString(raw.version ?? raw.version_label, `v1.${idx}`),
    releasedAt: asString(raw.releasedAt ?? raw.released_at ?? raw.approved_at).slice(0, 10) || '—',
    status: isReplacement ? 'replacement' : 'original',
    supersedes,
    summaryLine: asString(raw.summary_line ?? raw.summaryLine, ''),
    citywideMedian: asString(raw.citywideMedian ?? raw.citywide_median, '—'),
    pairs: asNumber(raw.pairs ?? raw.citywide_pairs, 0),
    note: asString(raw.note ?? raw.approval_note ?? raw.replacement_reason, ''),
  }
}

export default function ReportRelease({ api, target, am }: { api?: SupabaseClient; target: WorkspaceAssignment; am: boolean }) {
  const t = tr(am)
  const [history, setHistory] = useState<ReleaseRecord[]>([])
  const [correctionReason, setCorrectionReason] = useState('')
  const [correctionPending, setCorrectionPending] = useState(false)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')
  const [status, setStatus] = useState('')

  const loadReleases = useCallback(async () => {
    if (!api) {
      setHistory([])
      setLoading(false)
      return
    }
    setLoading(true)
    setErrorMsg('')
    try {
      const { data, error } = await api.rpc('programme_release_command', {
        payload: {
          operation: 'list_releases',
          organization_id: target.organization_id,
        }
      })
      if (error) {
        setErrorMsg(humanizeError(error, am, t('Unable to load release history.', 'የልቀት ታሪክን መጫን አልተቻለም።')))
        setHistory([])
        return
      }
      const rawList = Array.isArray((data as { releases?: unknown[] } | null)?.releases)
        ? (data as { releases: Record<string, unknown>[] }).releases
        : []
      setHistory(rawList.map(normalizeRelease))
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('Unable to load release history.', 'የልቀት ታሪክን መጫን አልተቻለም።'))
    } finally {
      setLoading(false)
    }
  }, [api, target.organization_id, am])

  useEffect(() => {
    void loadReleases()
  }, [loadReleases])

  const latest = history[0] ?? null
  const nextVersionLabel = `v1.${history.length}`

  async function recordCorrection() {
    if (!correctionReason.trim()) {
      setStatus(t('Enter a correction reason before flagging a source score correction.', 'የምንጭ ውጤት እርማት ከመመዝገብዎ በፊት ምክንያት ያስገቡ።'))
      return
    }
    if (!api) {
      setErrorMsg(t('Sign in with an active workspace to record a correction.', 'እርማትን ለመመዝገብ በንቁ የሥራ ቦታ ይግቡ።'))
      return
    }
    setSaving(true)
    setErrorMsg('')
    setStatus('')
    try {
      const { error } = await api.rpc('programme_snapshot_command', {
        payload: {
          operation: 'freeze_snapshot',
          organization_id: target.organization_id,
          cycle_id: latest?.cycle_id || undefined,
          request_id: crypto.randomUUID(),
        }
      })
      if (error) {
        setErrorMsg(humanizeError(error, am, t('Unable to freeze corrected snapshot.', 'የታረመውን ቅጽበታዊ ሪፖርት ማዘጋጀት አልተቻለም።')))
        return
      }
      setCorrectionPending(true)
      setStatus(t(`Source score correction recorded. Original release ${latest?.version ?? 'v1.0'} remains preserved; issue replacement ${nextVersionLabel} to publish updated aggregates.`, `የምንጭ ውጤት እርማት ተመዝግቧል። ዋናው ልቀት ${latest?.version ?? 'v1.0'} እንደተጠበቀ ይቆያል፤ የታደሱ ድምሮችን ለማተም ምትክ ${nextVersionLabel} ያውጡ።`))
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('Unable to freeze corrected snapshot.', 'የታረመውን ቅጽበታዊ ሪፖርት ማዘጋጀት አልተቻለም።'))
    } finally {
      setSaving(false)
    }
  }

  async function issueReplacement() {
    if (!correctionPending || !api) return
    const prevVersion = latest?.version ?? 'v1.0'
    const reasonText = correctionReason.trim()
    setSaving(true)
    setErrorMsg('')
    setStatus('')
    try {
      const { error } = await api.rpc('programme_release_command', {
        payload: {
          operation: 'approve_release',
          organization_id: target.organization_id,
          snapshot_id: latest?.snapshot_id || undefined,
          approval_note: `Replacement ${nextVersionLabel}`,
          replacement_reason: reasonText,
          request_id: crypto.randomUUID(),
        }
      })
      if (error) {
        setErrorMsg(humanizeError(error, am, t('Unable to issue replacement release.', 'ምትክ ልቀት ማውጣት አልተቻለም።')))
        return
      }
      setHistory(list => [{
        release_id: crypto.randomUUID(),
        snapshot_id: latest?.snapshot_id ?? '',
        cycle_id: latest?.cycle_id ?? '',
        version: nextVersionLabel,
        releasedAt: new Date().toISOString().slice(0, 10),
        status: 'replacement',
        supersedes: prevVersion,
        summaryLine: latest?.summaryLine ?? '',
        citywideMedian: latest?.citywideMedian ?? '—',
        pairs: latest?.pairs ?? 0,
        note: `Correction: ${reasonText}`,
      }, ...list])
      setCorrectionPending(false)
      setCorrectionReason('')
      setStatus(t(`Issued replacement release ${nextVersionLabel} (supersedes ${prevVersion}) while preserving ${prevVersion} unchanged.`, `ምትክ ልቀት ${nextVersionLabel} (ከ${prevVersion} በኋላ) ወጥቷል፤ ${prevVersion} ሳይቀየር ተጠብቋል።`))
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('Unable to issue replacement release.', 'ምትክ ልቀት ማውጣት አልተቻለም።'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="stack-col">
      <section className="panel">
        <div className="row-card-head">
          <h2>{t('Programme Lead review & corrections', 'የፕሮግራም መሪ ግምገማ እና እርማቶች')}</h2>
          <span className="pill">{target.organization_name}</span>
        </div>
        <p>{t('Review district comparisons, valid pairs, coverage and methods before authorized release. Government partners receive approved aggregates outside the AMS.', 'ከተፈቀደ ልቀት በፊት የክፍለ ከተማ ንጽጽሮችን፣ ትክክለኛ ጥንዶችን፣ ሽፋንን እና ዘዴዎችን ይገምግሙ። የመንግሥት አጋሮች የጸደቁ ድምሮችን ከAMS ውጭ ይቀበላሉ።')}</p>

        {errorMsg && (
          <div className="callout" role="alert">
            <span>{errorMsg}</span>
            <button type="button" className="secondary" onClick={() => void loadReleases()} style={{ marginLeft: '0.75rem' }}>
              <RefreshCw aria-hidden="true"/> {t('Retry', 'እንደገና ሞክር')}
            </button>
          </div>
        )}

        {loading ? (
          <p role="status">{t('Loading release review summary…', 'የልቀት ግምገማ ማጠቃለያ በመጫን ላይ…')}</p>
        ) : latest ? (
          <div className="setup-step">
            <h3>{t('Current review summary', 'የወቅቱ ግምገማ ማጠቃለያ')}</h3>
            <div className="row-card">
              <div className="row-card-head">
                <strong>{latest.summaryLine || `${latest.version} · ${latest.releasedAt}`}</strong>
                <span className="pill pill-accent">{t('Citywide', 'ከተማ አቀፍ')}: {latest.citywideMedian} ({latest.pairs} {t('pairs', 'ጥንዶች')})</span>
              </div>
              <p>{t('Suppression minimum: 10 contributors preserved in every view.', 'የ10 ተሳታፊዎች ዝቅተኛ ገደብ በሁሉም እይታ ተጠብቋል።')}</p>
            </div>
          </div>
        ) : (
          <div className="callout">
            {t('No authorized programme releases have been issued yet.', 'እስካሁን ምንም የተፈቀደ የፕሮግራም ልቀት አልወጣም።')}
          </div>
        )}

        {correctionPending && (
          <div className="callout">
            <AlertTriangle aria-hidden="true"/> <strong>{t('Correction indicator', 'የእርማት አመልካች')}:</strong> {t('Source score corrected — replacement release required. Original release is preserved untouched.', 'የምንጭ ውጤት ታርሟል — ምትክ ልቀት ያስፈልጋል። ዋናው ልቀት ሳይነካ ተጠብቋል።')}
          </div>
        )}

        {latest && (
          <div className="setup-step">
            <h3>{t('Source score correction & replacement release', 'የምንጭ ውጤት እርማት እና ምትክ ልቀት')}</h3>
            <label>{t('Correction reason', 'የእርማት ምክንያት')}
              <input
                value={correctionReason}
                onChange={e => setCorrectionReason(e.target.value)}
                placeholder={t('Describe the verified source score correction', 'የተረጋገጠውን የምንጭ ውጤት እርማት ይግለጹ')}
              />
            </label>
            <div className="actions">
              <button type="button" className="secondary" disabled={saving} onClick={() => void recordCorrection()}>
                <AlertTriangle aria-hidden="true"/>{t('Record source score correction', 'የምንጭ ውጤት እርማት መዝግብ')}
              </button>
              <button type="button" className="primary" disabled={!correctionPending || saving} onClick={() => void issueReplacement()}>
                <CheckCircle2 aria-hidden="true"/>{t(`Issue replacement release ${nextVersionLabel}`, `ምትክ ልቀት ${nextVersionLabel} አውጣ`)}
              </button>
            </div>
          </div>
        )}

        {status && <p role="status">{status}</p>}
      </section>

      <section className="panel">
        <div className="row-card-head">
          <h2>{t('Release history', 'የልቀት ታሪክ')}</h2>
          <span className="pill"><History aria-hidden="true"/> {t(`${history.length} version(s)`, `${history.length} ስሪት(ቶች)`)}</span>
        </div>
        <p>{t('Replacement reports are clearly identified without overwriting earlier released versions.', 'ምትክ ሪፖርቶች ቀደም ሲል የወጡ ስሪቶችን ሳይሰርዙ በግልጽ ይለያሉ።')}</p>

        {history.length === 0 ? (
          <div className="callout">
            {t('No releases recorded yet.', 'እስካሁን ምንም ልቀት አልተመዘገበም።')}
          </div>
        ) : history.map(item => (
          <article className="row-card" key={item.release_id}>
            <div className="row-card-head">
              <strong>{item.version} · {item.releasedAt}</strong>
              <span className={item.status === 'replacement' ? 'pill pill-accent' : 'pill'}>
                {item.status === 'replacement'
                  ? t(`Replacement · Supersedes ${item.supersedes}`, `ምትክ · ${item.supersedes}ን ይተካል`)
                  : t('Original · Preserved', 'ዋና · የተጠበቀ')}
              </span>
            </div>
            <p>{item.summaryLine ? `${item.summaryLine} · ` : ''}{t('Citywide', 'ከተማ አቀፍ')}: <strong>{item.citywideMedian}</strong> · {item.pairs} {t('pairs', 'ጥንዶች')}</p>
            {item.note && <p>{item.note}</p>}
          </article>
        ))}
      </section>
    </div>
  )
}
