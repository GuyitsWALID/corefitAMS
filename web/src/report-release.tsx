import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { AlertTriangle, CheckCircle2, History } from 'lucide-react'
import { tr } from './i18n'
import type { WorkspaceAssignment } from './workspace'

interface ReleaseRecord {
  version: string
  releasedAt: string
  status: 'original' | 'replacement'
  supersedes?: string
  boleMedian: string
  citywideMedian: string
  pairs: number
  note: string
}

const initialHistory: ReleaseRecord[] = [
  {
    version: 'v1.0',
    releasedAt: '2026-06-22',
    status: 'original',
    boleMedian: '-0.16 s',
    citywideMedian: '-0.14 s',
    pairs: 58,
    note: 'Authorized Cycle 1 government release (20m Sprint · Electronic gate).',
  },
]

export default function ReportRelease({ api, target, am }: { api?: SupabaseClient; target: WorkspaceAssignment; am: boolean }) {
  const t = tr(am)
  const [history, setHistory] = useState<ReleaseRecord[]>(initialHistory)
  const [correctionReason, setCorrectionReason] = useState('')
  const [correctionPending, setCorrectionPending] = useState(false)
  const [status, setStatus] = useState('')

  useEffect(() => {
    if (!api) return
    void api.rpc('programme_release_command', {
      payload: {
        operation: 'list_releases',
        organization_id: target.organization_id,
        cycle_id: '00000000-0000-0000-0000-000000000201'
      }
    }).then(() => {})
  }, [api, target.organization_id])

  const activeBole = correctionPending || history.length > 1 ? '-0.15 s' : '-0.16 s'
  const activeCity = correctionPending || history.length > 1 ? '-0.13 s' : '-0.14 s'

  function recordCorrection() {
    if (!correctionReason.trim()) {
      setStatus(t('Enter a correction reason before flagging a source score correction.', 'የምንጭ ውጤት እርማት ከመመዝገብዎ በፊት ምክንያት ያስገቡ።'))
      return
    }
    setCorrectionPending(true)
    setStatus(t('Source score correction recorded. Original release v1.0 remains preserved; issue replacement v1.1 to publish updated aggregates.', 'የምንጭ ውጤት እርማት ተመዝግቧል። ዋናው ልቀት v1.0 እንደተጠበቀ ይቆያል፤ የታደሱ ድምሮችን ለማተም ምትክ v1.1 ያውጡ።'))
    if (api) {
      void api.rpc('programme_snapshot_command', {
        payload: {
          operation: 'freeze_snapshot',
          organization_id: target.organization_id,
          cycle_id: '00000000-0000-0000-0000-000000000201',
          request_id: crypto.randomUUID()
        }
      }).then(() => {})
    }
  }

  function issueReplacement() {
    if (!correctionPending) return
    const nextVersion = `v1.${history.length}`
    const prevVersion = history[0].version
    const reasonText = correctionReason.trim()
    setHistory(list => [{
      version: nextVersion,
      releasedAt: new Date().toISOString().slice(0, 10),
      status: 'replacement',
      supersedes: prevVersion,
      boleMedian: '-0.15 s',
      citywideMedian: '-0.13 s',
      pairs: 58,
      note: `Correction: ${reasonText}`,
    }, ...list])
    setCorrectionPending(false)
    setCorrectionReason('')
    setStatus(t(`Issued replacement release ${nextVersion} (supersedes ${prevVersion}) while preserving v1.0 unchanged.`, `ምትክ ልቀት ${nextVersion} (ከ${prevVersion} በኋላ) ወጥቷል፤ v1.0 ሳይቀየር ተጠብቋል።`))
    if (api) {
      void api.rpc('programme_release_command', {
        payload: {
          operation: 'approve_release',
          organization_id: target.organization_id,
          snapshot_id: '00000000-0000-0000-0000-000000000101',
          approval_note: `Replacement ${nextVersion}`,
          replacement_reason: reasonText,
          request_id: crypto.randomUUID()
        }
      }).then(() => {})
    }
  }

  return (
    <div className="split-layout">
      <section className="panel">
        <div className="row-card-head">
          <h2>{t('Programme Lead review & corrections', 'የፕሮግራም መሪ ግምገማ እና እርማቶች')}</h2>
          <span className="pill">{target.organization_name}</span>
        </div>
        <p>{t('Review district comparisons, valid pairs, coverage and methods before authorized release. Government partners receive approved aggregates outside the AMS.', 'ከተፈቀደ ልቀት በፊት የክፍለ ከተማ ንጽጽሮችን፣ ትክክለኛ ጥንዶችን፣ ሽፋንን እና ዘዴዎችን ይገምግሙ። የመንግሥት አጋሮች የጸደቁ ድምሮችን ከAMS ውጭ ይቀበላሉ።')}</p>

        <div className="setup-step">
          <h3>{t('Current review summary · 2026 Cycle 1', 'የወቅቱ ግምገማ ማጠቃለያ · 2026 ዙር 1')}</h3>
          <div className="row-card">
            <div className="row-card-head">
              <strong>{t('Bole', 'ቦሌ')}: {activeBole} · {t('Yeka', 'የካ')}: -0.12 s · {t('Kirkos', 'ቂርቆስ')}: -0.13 s</strong>
              <span className="pill pill-accent">{t('Citywide', 'ከተማ አቀፍ')}: {activeCity} (58 {t('pairs', 'ጥንዶች')})</span>
            </div>
            <p>{t('Method: Electronic gate · 20m Sprint · Suppression minimum: 10 contributors preserved in every view.', 'ዘዴ፦ ኤሌክትሮኒክ በር · 20m Sprint · የ10 ተሳታፊዎች ዝቅተኛ ገደብ በሁሉም እይታ ተጠብቋል።')}</p>
          </div>
        </div>

        {correctionPending && (
          <div className="callout">
            <AlertTriangle aria-hidden="true"/> <strong>{t('Correction indicator', 'የእርማት አመልካች')}:</strong> {t('Source score corrected — replacement release required. Original v1.0 is preserved untouched.', 'የምንጭ ውጤት ታርሟል — ምትክ ልቀት ያስፈልጋል። ዋናው v1.0 ሳይነካ ተጠብቋል።')}
          </div>
        )}

        <div className="setup-step">
          <h3>{t('Source score correction & replacement release', 'የምንጭ ውጤት እርማት እና ምትክ ልቀት')}</h3>
          <label>{t('Correction reason', 'የእርማት ምክንያት')}
            <input
              value={correctionReason}
              onChange={e => setCorrectionReason(e.target.value)}
              placeholder={t('Corrected Bole timing gate calibration on 1 finalized sprint', 'በ1 የተጠናቀቀ ስፕሪንት ላይ የቦሌ የጊዜ በር ማስተካከያ ታርሟል')}
            />
          </label>
          <div className="actions">
            <button type="button" className="secondary" onClick={recordCorrection}>
              <AlertTriangle aria-hidden="true"/>{t('Record source score correction', 'የምንጭ ውጤት እርማት መዝግብ')}
            </button>
            <button type="button" className="primary" disabled={!correctionPending} onClick={issueReplacement}>
              <CheckCircle2 aria-hidden="true"/>{t('Issue replacement release v1.1', 'ምትክ ልቀት v1.1 አውጣ')}
            </button>
          </div>
        </div>

        {status && <p role="status">{status}</p>}
      </section>

      <section className="panel">
        <div className="row-card-head">
          <h2>{t('Release history', 'የልቀት ታሪክ')}</h2>
          <span className="pill"><History aria-hidden="true"/> {t(`${history.length} version(s)`, `${history.length} ስሪት(ቶች)`)}</span>
        </div>
        <p>{t('Replacement reports are clearly identified without overwriting earlier released versions.', 'ምትክ ሪፖርቶች ቀደም ሲል የወጡ ስሪቶችን ሳይሰርዙ በግልጽ ይለያሉ።')}</p>

        {history.map(item => (
          <article className="row-card" key={item.version}>
            <div className="row-card-head">
              <strong>{item.version} · {item.releasedAt}</strong>
              <span className={item.status === 'replacement' ? 'pill pill-accent' : 'pill'}>
                {item.status === 'replacement'
                  ? t(`Replacement · Supersedes ${item.supersedes}`, `ምትክ · ${item.supersedes}ን ይተካል`)
                  : t('Original · Preserved', 'ዋና · የተጠበቀ')}
              </span>
            </div>
            <p>{t('Bole', 'ቦሌ')}: <strong>{item.boleMedian}</strong> · {t('Citywide', 'ከተማ አቀፍ')}: <strong>{item.citywideMedian}</strong> · {item.pairs} {t('pairs', 'ጥንዶች')}</p>
            <p>{item.note}</p>
          </article>
        ))}
      </section>
    </div>
  )
}
