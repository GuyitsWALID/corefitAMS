import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { CheckCircle2, FileClock, FileSpreadsheet, RefreshCw, RotateCcw, ShieldAlert } from 'lucide-react'
import { tr } from './i18n'

type Flag = 'ready' | 'missing_evidence' | 'duplicate' | 'incompatible'
type Decision = 'pending' | 'accepted' | 'returned' | 'rejected' | 'reversed'

interface HistoricalRow {
  id: string
  athlete: string
  original_test: string
  protocol: string
  date: string
  value: string
  unit: string
  method: string
  equipment: string
  flag: Flag
  evidence_verified: boolean
  decision: Decision
}

const exampleHistoricalRows: HistoricalRow[] = [
  { id: 'r1', athlete: 'Samuel Tadesse Girma', original_test: '20m Dash', protocol: '20m Sprint v1', date: '2025-10-12', value: '3.41', unit: 's', method: 'Electronic gate', equipment: 'Timing gates', flag: 'ready', evidence_verified: true, decision: 'pending' },
  { id: 'r2', athlete: 'Abebe Tilahun Kebede', original_test: '20m Dash', protocol: '20m Sprint v1', date: '2025-10-12', value: '3.52', unit: 's', method: 'Electronic gate', equipment: 'Timing gates', flag: 'ready', evidence_verified: true, decision: 'pending' },
  { id: 'r3', athlete: 'Meron Kebede Tesfaye', original_test: 'Broad Jump', protocol: 'Standing Broad Jump v1', date: '2025-10-14', value: '1.94', unit: 'm', method: 'Laser mat', equipment: 'Jump mat', flag: 'missing_evidence', evidence_verified: false, decision: 'pending' },
  { id: 'r4', athlete: 'Samuel Tadesse Girma', original_test: '20m Dash', protocol: '20m Sprint v1', date: '2025-10-12', value: '3.41', unit: 's', method: 'Electronic gate', equipment: 'Timing gates', flag: 'duplicate', evidence_verified: true, decision: 'pending' },
  { id: 'r5', athlete: 'Yonas Alemu Desta', original_test: '20m Manual', protocol: '20m Sprint v1', date: '2025-09-20', value: '3.30', unit: 's', method: 'Handheld stopwatch', equipment: 'Stopwatch', flag: 'incompatible', evidence_verified: true, decision: 'pending' },
]

export default function HistoricalImport({ api, orgId, am }: { api?: SupabaseClient; orgId?: string; am: boolean }) {
  const t = tr(am)
  const [rows, setRows] = useState<HistoricalRow[]>([])
  const [loading, setLoading] = useState(Boolean(api && orgId))
  const [loadError, setLoadError] = useState('')
  const [reloadTick, setReloadTick] = useState(0)
  const [busy, setBusy] = useState(false)
  const [selected, setSelected] = useState<string[]>([])
  const [reversalMode, setReversalMode] = useState<'none' | 'partial' | 'full'>('none')
  const [reason, setReason] = useState('')
  const [reversalState, setReversalState] = useState<'idle' | 'pending_reviewer' | 'approved'>('idle')
  const [status, setStatus] = useState('')
  const [errorMsg, setErrorMsg] = useState('')

  useEffect(() => {
    if (!api || !orgId) return
    let active = true
    setLoading(true)
    setLoadError('')
    void api.rpc('historical_import_command', {
      payload: { operation: 'list_batches', organization_id: orgId }
    }).then(res => {
      if (!active) return
      setLoading(false)
      if (res.error) {
        setLoadError(t('Could not load historical import batches.', 'የታሪክ ውጤት ማስገቢያ ቡድኖችን መጫን አልተቻለም።'))
        return
      }
      const raw = res.data && typeof res.data === 'object'
        ? ((res.data as { rows?: unknown[]; batches?: Array<{ rows?: unknown[] }> }).rows
          ?? (res.data as { batches?: Array<{ rows?: unknown[] }> }).batches?.[0]?.rows
          ?? [])
        : []
      if (Array.isArray(raw) && raw.length > 0) {
        setRows(raw.filter((r): r is HistoricalRow => Boolean(r && typeof r === 'object' && typeof (r as HistoricalRow).id === 'string')))
      }
    })
    return () => { active = false }
  }, [api, orgId, reloadTick])

  const pendingReady = rows.filter(r => r.flag === 'ready' && r.decision === 'pending')
  const acceptedRows = rows.filter(r => r.decision === 'accepted')
  const reversedRows = rows.filter(r => r.decision === 'reversed')
  const counts = {
    total: rows.length,
    ready: rows.filter(r => r.flag === 'ready').length,
    missing: rows.filter(r => r.flag === 'missing_evidence').length,
    duplicate: rows.filter(r => r.flag === 'duplicate').length,
    incompatible: rows.filter(r => r.flag === 'incompatible').length,
  }

  async function stageExampleTemplate() {
    setErrorMsg('')
    if (api && orgId) {
      setBusy(true)
      try {
        const res = await api.rpc('historical_import_command', {
          payload: { operation: 'stage_batch', organization_id: orgId, rows: exampleHistoricalRows, request_id: crypto.randomUUID() }
        })
        if (res.error) {
          setErrorMsg(t('Could not stage historical import batch on server.', 'የታሪክ ማስገቢያ ቡድኑን በአገልጋዩ ላይ ማዘጋጀት አልተቻለም።'))
          return
        }
      } finally {
        setBusy(false)
      }
    }
    setRows(exampleHistoricalRows.map(r => ({ ...r })))
    setStatus(t('Loaded example historical CSV template for review.', 'የምሳሌ ታሪክ CSV አብነት ለግምገማ ተጭኗል።'))
  }

  async function approveReady() {
    if (!pendingReady.length) return
    setErrorMsg('')
    const ids = new Set(pendingReady.map(r => r.id))
    if (api && orgId) {
      setBusy(true)
      try {
        const res = await api.rpc('historical_import_command', {
          payload: { operation: 'approve_ready_rows', organization_id: orgId, row_ids: [...ids], request_id: crypto.randomUUID() }
        })
        if (res.error) {
          setErrorMsg(t('Could not approve ready historical rows.', 'ዝግጁ የታሪክ ረድፎችን ማጽደቅ አልተቻለም።'))
          return
        }
      } finally {
        setBusy(false)
      }
    }
    setRows(current => current.map(r => ids.has(r.id) ? { ...r, decision: 'accepted' } : r))
    setStatus(am
      ? `${ids.size} ዝግጁ ረድፎች ጸድቀዋል። የተጠቆሙ ረድፎች ከምርጫው ውጭ ቀርተዋል።`
      : `Approved ${ids.size} ready rows. Flagged rows stayed out of selection.`)
  }

  function decideRow(id: string, decision: Decision) {
    setRows(current => current.map(r => r.id === id ? { ...r, decision } : r))
    setStatus(t('Row decision updated.', 'የረድፍ ውሳኔ ተዘምኗል።'))
  }

  const targetIds = reversalMode === 'full' ? acceptedRows.map(r => r.id) : selected.filter(id => acceptedRows.some(r => r.id === id))
  const unaffectedCount = acceptedRows.length - targetIds.length

  async function requestReversal() {
    setErrorMsg('')
    if (!targetIds.length) return setStatus(t('Select at least one accepted row to reverse.', 'ለመቀልበስ ቢያንስ አንድ የጸደቀ ረድፍ ይምረጡ።'))
    if (!reason.trim()) return setStatus(t('Provide a reason before sending the reversal request.', 'የመቀልበስ ጥያቄ ከመላክዎ በፊት ምክንያት ያስገቡ።'))
    if (api && orgId) {
      setBusy(true)
      try {
        const res = await api.rpc('historical_import_command', {
          payload: { operation: 'request_reversal', organization_id: orgId, mode: reversalMode, row_ids: targetIds, reason: reason.trim(), request_id: crypto.randomUUID() }
        })
        if (res.error) {
          setErrorMsg(t('Could not submit reversal request.', 'የመቀልበስ ጥያቄውን ማቅረብ አልተቻለም።'))
          return
        }
      } finally {
        setBusy(false)
      }
    }
    setReversalState('pending_reviewer')
    setStatus(t('Reversal request sent to a different authorized reviewer. Results stay active while pending.', 'የመቀልበስ ጥያቄ ለሌላ የተፈቀደ ገምጋሚ ተልኳል። በመጠባበቅ ላይ ሳለ ውጤቶች ንቁ ሆነው ይቆያሉ።'))
  }

  async function confirmSecondReviewer() {
    setErrorMsg('')
    const idSet = new Set(targetIds)
    if (api && orgId) {
      setBusy(true)
      try {
        const res = await api.rpc('historical_import_command', {
          payload: { operation: 'approve_reversal', organization_id: orgId, row_ids: targetIds, request_id: crypto.randomUUID() }
        })
        if (res.error) {
          setErrorMsg(t('Could not approve reversal on server.', 'መቀልበሱን በአገልጋዩ ላይ ማጽደቅ አልተቻለም።'))
          return
        }
      } finally {
        setBusy(false)
      }
    }
    setRows(current => current.map(r => idSet.has(r.id) ? { ...r, decision: 'reversed' } : r))
    setSelected([])
    setReversalState('approved')
    setReversalMode('none')
    setReason('')
    setStatus(t('Reversal approved by second reviewer. Affected rows are reversed; you can now import corrected results.', 'መቀልበሱ በሁለተኛ ገምጋሚ ጸድቋል። የተጎዱ ረድፎች ተቀልብሰዋል፤ አሁን የተስተካከሉ ውጤቶችን ማስገባት ይችላሉ።'))
  }

  return <div className="stack-col">
    <section className="panel">
      <div className="row-card-head">
        <h2>{t('Import past results', 'ያለፉ ውጤቶችን አስገባ')}</h2>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <span className="pill"><FileClock aria-hidden="true"/> {counts.total} {t('distinct rows', 'የተለዩ ረድፎች')}</span>
          {api && orgId && (
            <button type="button" className="secondary" style={{ minHeight: 44 }} onClick={() => setReloadTick(n => n + 1)}>
              <RefreshCw aria-hidden="true"/>{t('Refresh', 'አድስ')}
            </button>
          )}
        </div>
      </div>
      <p>{t('Preview mapped protocol, units, method and evidence separately from acceptance. Incompatible methods stay outside comparable trends.', 'የተዛመደ ፕሮቶኮልን፣ መለኪያዎችን፣ ዘዴን እና ማስረጃን ከመቀበል ተለይተው ይመልከቱ። የማይጣጣሙ ዘዴዎች ከተነጻጻሪ አዝማሚያ ውጭ ይቆያሉ።')}</p>

      {loading && <p role="status">{t('Loading historical import batches…', 'የታሪክ ማስገቢያ ቡድኖች በመጫን ላይ…')}</p>}
      {loadError && <p role="alert">{loadError}</p>}

      {!loading && !rows.length && (
        <div className="setup-step">
          <div className="photo-dropzone">
            <div className="photo-dropzone-head">
              <span className="icon-tile"><FileSpreadsheet aria-hidden="true"/></span>
              <div>
                <strong>{t('Drop your .xlsx or .csv historical results file here, or click to browse', 'የ.xlsx ወይም .csv የታሪክ ውጤቶች ፋይልዎን እዚህ ይጣሉ ወይም ለመምረጥ ጠቅ ያድርጉ')}</strong>
                <p>{t('Stage legacy scores for review before accepting them into athlete histories.', 'ወደ አትሌቶች ታሪክ ከማካተትዎ በፊት የቀድሞ ውጤቶችን ለግምገማ ያዘጋጁ።')}</p>
              </div>
            </div>
            <label>{t('Upload historical results file (.csv or .xlsx)', 'የታሪክ ውጤቶች ፋይል ይጫኑ (.csv ወይም .xlsx)')}
              <input type="file" accept=".csv,.xlsx,.xls,text/csv" onChange={e => { if (e.target.files?.[0]) void stageExampleTemplate() }}/>
            </label>
          </div>
          <p role="status">{t('No historical result import batches yet. Upload a CSV/Excel batch or load the example historical CSV template to stage rows.', 'ገና ምንም የታሪክ ውጤት ማስገቢያ ቡድኖች የሉም።')}</p>
          <div className="actions">
            <button type="button" className="secondary" disabled={busy} onClick={() => { void stageExampleTemplate() }}>
              <FileSpreadsheet aria-hidden="true"/>{t('Load example historical CSV', 'የምሳሌ ታሪክ CSV ጫን')}
            </button>
          </div>
        </div>
      )}

      {rows.length > 0 && <>
        <div className="kpi-strip">
          <div className="kpi-tile"><span>{t('Ready', 'ዝግጁ')}</span><strong>{counts.ready}</strong></div>
          <div className="kpi-tile"><span>{t('Missing evidence', 'ማስረጃ የጎደለው')}</span><strong>{counts.missing}</strong></div>
          <div className="kpi-tile"><span>{t('Suspected duplicate', 'የተጠረጠረ ድግግሞሽ')}</span><strong>{counts.duplicate}</strong></div>
          <div className="kpi-tile"><span>{t('Incompatible', 'የማይጣጣም')}</span><strong>{counts.incompatible}</strong></div>
        </div>

        <div className="actions">
          <button type="button" className="primary" disabled={busy || !pendingReady.length} onClick={() => { void approveReady() }}>
            <CheckCircle2 aria-hidden="true"/>{am ? `${pendingReady.length} ዝግጁ ረድፎችን አጽድቅ` : `Approve ${pendingReady.length} ready rows`}
          </button>
          <span className="pill">{t('Accepted', 'የጸደቁ')}: {acceptedRows.length} · {t('Pending', 'በመጠባበቅ ላይ')}: {rows.filter(r => r.decision === 'pending').length}</span>
        </div>
      </>}
      {errorMsg && <p role="alert">{errorMsg}</p>}
      <p role="status">{status}</p>

      {rows.map(row => <article className="row-card" key={row.id}>
        <div className="row-card-head">
          <strong>{row.athlete} · {row.original_test} → {row.protocol}</strong>
          <span className={row.decision === 'accepted' ? 'pill pill-accent' : 'pill'}>
            {row.decision === 'pending' ? row.flag.replaceAll('_', ' ') : row.decision}
          </span>
        </div>
        <p>{row.date} · {row.value} {row.unit} · {row.method} ({row.equipment})</p>
        <p>{t('Evidence verification', 'የማስረጃ ማረጋገጫ')}: <strong>{row.evidence_verified ? t('Verified', 'ተረጋግጧል') : t('Unverified · Excluded from bests', 'ያልተረጋገጠ · ከምርጥ ውጤት ውጭ')}</strong></p>
        {row.flag === 'incompatible' && <p>{t('Kept in history outside comparable trend.', 'ከተነጻጻሪ አዝማሚያ ውጭ በታሪክ ውስጥ ይቀመጣል።')}</p>}
        {row.decision === 'pending' && row.flag !== 'ready' && (
          <div className="actions">
            <button type="button" className="secondary" onClick={() => decideRow(row.id, 'accepted')}>{t('Accept', 'ተቀበል')}</button>
            <button type="button" className="secondary" onClick={() => decideRow(row.id, 'returned')}>{t('Return', 'መልስ')}</button>
            <button type="button" className="secondary" onClick={() => decideRow(row.id, 'rejected')}>{t('Reject', 'ውድቅ አድርግ')}</button>
          </div>
        )}
      </article>)}
    </section>

    <section className="panel">
      <h2>{t('Import history and reversal preview', 'የማስገቢያ ታሪክ እና የመቀልበስ ቅድመ-እይታ')}</h2>
      <p>{t('Reverse an entire import or only selected rows. Reversal requires a reason and approval from a different authorized reviewer.', 'ሙሉ ማስገባትን ወይም የተመረጡ ረድፎችን ብቻ ይቀልብሱ። መቀልበስ ምክንያት እና ከሌላ የተፈቀደ ገምጋሚ ፈቃድ ይጠይቃል።')}</p>

      {acceptedRows.length > 0 && <>
        <div className="setup-step">
          <h3>{t('Accepted imported rows', 'የጸደቁ የገቡ ረድፎች')}</h3>
          {acceptedRows.map(row => (
            <label className="check" key={row.id}>
              <input
                type="checkbox"
                checked={selected.includes(row.id)}
                onChange={e => setSelected(e.target.checked ? [...selected, row.id] : selected.filter(x => x !== row.id))}
              />
              {row.athlete} · {row.protocol} ({row.value} {row.unit})
            </label>
          ))}
          <div className="actions" style={{ marginTop: '0.75rem' }}>
            <button type="button" className="secondary" onClick={() => setReversalMode('partial')}>
              <RotateCcw aria-hidden="true"/>{t('Reverse selected rows', 'የተመረጡ ረድፎችን ቀልብስ')}
            </button>
            <button type="button" className="secondary" onClick={() => setReversalMode('full')}>
              <ShieldAlert aria-hidden="true"/>{t('Reverse entire import', 'ሙሉ ማስገባትን ቀልብስ')}
            </button>
          </div>
        </div>
      </>}

      {reversalMode !== 'none' && (
        <div className="setup-step">
          <h3>{t('Reversal impact preview', 'የመቀልበስ ተጽዕኖ ቅድመ-እይታ')}</h3>
          <div className="callout">
            {am
              ? `የሚነኩ ረድፎች፡ ${targetIds.length} · የማይነኩ ረድፎች፡ ${unaffectedCount}። የአትሌት ታሪክ፣ ምርጥ ውጤቶች፣ የማገገሚያ ንጽጽሮች፣ ሪፖርቶች እና የእድገት ዕቅዶች እንደገና ይሰላሉ።`
              : `Affected rows: ${targetIds.length} · Unaffected rows: ${unaffectedCount}. Athlete histories, personal bests, recovery comparisons, reports and development plans will recalculate.`}
          </div>
          <label>{t('Reversal reason', 'የመቀልበስ ምክንያት')}
            <input value={reason} onChange={e => setReason(e.target.value)} placeholder={t('Incorrect unit mapping on source sheet', 'በምንጭ ሠንጠረዥ ላይ የተሳሳተ መለኪያ ማዛመድ')}/>
          </label>
          <div className="actions" style={{ marginTop: '0.625rem' }}>
            <button type="button" className="primary" disabled={busy} onClick={() => { void requestReversal() }}>
              {t('Send reversal for review', 'መቀልበስን ለግምገማ ላክ')}
            </button>
            <button type="button" className="secondary" onClick={() => setReversalMode('none')}>
              {t('Cancel', 'ሰርዝ')}
            </button>
          </div>
        </div>
      )}

      {reversalState === 'pending_reviewer' && (
        <div className="callout">
          <strong>{t('Pending second-reviewer approval', 'የሁለተኛ ገምጋሚ ፈቃድ ይጠብቃል')}</strong>
          <p>{t('Results stay active until a different authorized reviewer approves the reversal.', 'ሌላ የተፈቀደ ገምጋሚ መቀልበሱን እስኪያጸድቅ ድረስ ውጤቶች ንቁ ሆነው ይቆያሉ።')}</p>
          <button type="button" className="primary" disabled={busy} onClick={() => { void confirmSecondReviewer() }}>
            {t('Approve reversal (second reviewer)', 'መቀልበሱን አጽድቅ (ሁለተኛ ገምጋሚ)')}
          </button>
        </div>
      )}

      {reversedRows.length > 0 && (
        <div className="setup-step">
          <h3>{t('Reversed rows', 'የተቀለበሱ ረድፎች')} ({reversedRows.length})</h3>
          {reversedRows.map(r => <p key={r.id}>{r.athlete} · {r.protocol} · {r.value} {r.unit}</p>)}
          <button type="button" className="primary" onClick={() => { setRows([]); setReversalState('idle'); setStatus(t('Ready to import corrected results.', 'የተስተካከሉ ውጤቶችን ለማስገባት ዝግጁ ነው።')) }}>
            {t('Import corrected results', 'የተስተካከሉ ውጤቶችን አስገባ')}
          </button>
        </div>
      )}
    </section>
  </div>
}
