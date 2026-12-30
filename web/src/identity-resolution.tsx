import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { CheckCircle2, GitMerge, RefreshCw, ShieldAlert } from 'lucide-react'
import { tr } from './i18n'
import type { EscalatedCase } from './identity-cases'

function parseEscalatedCase(raw: unknown): EscalatedCase | null {
  if (!raw || typeof raw !== 'object') return null
  const c = raw as Record<string, unknown>
  const id = String(c.case_id ?? c.id ?? '')
  if (!id) return null
  const stRaw = String(c.status ?? 'escalated')
  const status: EscalatedCase['status'] =
    stRaw === 'resolved_merged' || stRaw === 'merged' || stRaw === 'linked_existing'
      ? 'resolved_merged'
      : stRaw === 'resolved_distinct' || stRaw === 'distinct' || stRaw === 'confirmed_new'
        ? 'resolved_distinct'
        : 'escalated'
  return {
    id,
    athlete_id: String(c.provisional_athlete_id ?? c.athlete_id ?? id),
    athlete_name: String(c.provisional_name ?? c.athlete_name ?? 'Athlete'),
    organization_name: String(c.organization_name ?? ''),
    reason: String(c.decision_reason ?? c.reason ?? ''),
    status,
    provisional_attempts: typeof c.provisional_attempts === 'number' ? c.provisional_attempts : 0,
    decision_note: typeof c.decision_note === 'string' ? c.decision_note : undefined,
  }
}

export default function IdentityResolution({ api, am = false }: { api?: SupabaseClient; am?: boolean }) {
  const t = tr(am)
  const [cases, setCases] = useState<EscalatedCase[]>([])
  const [loading, setLoading] = useState(Boolean(api))
  const [loadError, setLoadError] = useState('')
  const [reloadTick, setReloadTick] = useState(0)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [errorMsg, setErrorMsg] = useState('')

  useEffect(() => {
    if (!api) return
    let active = true
    setLoading(true)
    setLoadError('')
    void api.rpc('identity_resolution_command', {
      payload: { operation: 'list_cases' }
    }).then(res => {
      if (!active) return
      setLoading(false)
      if (res.error) {
        setLoadError(t('Could not load disputed identity cases.', 'የተከራከሩ የማንነት ጉዳዮችን መጫን አልተቻለም።'))
        return
      }
      const raw = res.data && typeof res.data === 'object'
        ? ((res.data as { cases?: unknown[] }).cases ?? [])
        : []
      setCases(Array.isArray(raw) ? raw.map(parseEscalatedCase).filter((x): x is EscalatedCase => Boolean(x)) : [])
    })
    return () => { active = false }
  }, [api, reloadTick])

  async function decide(id: string, next: 'resolved_distinct' | 'resolved_merged') {
    setErrorMsg('')
    setStatus('')
    if (api) {
      setBusy(true)
      try {
        const res = await api.rpc('identity_resolution_command', {
          payload: {
            operation: next === 'resolved_merged' ? 'approve_merge' : 'resolve_confirm_new',
            case_id: id,
            request_id: crypto.randomUUID()
          }
        })
        if (res.error) {
          setErrorMsg(t('Could not record identity decision on server.', 'የማንነት ውሳኔውን በአገልጋዩ ላይ ማስቀመጥ አልተቻለም።'))
          return
        }
      } finally {
        setBusy(false)
      }
    }
    setCases(prev => prev.map(c => c.id !== id ? c : {
      ...c,
      status: next,
      decision_note: next === 'resolved_merged'
        ? t('Merged by System Administrator. Provisional attempts preserved.', 'በሲስተም አስተዳዳሪ ተዋህዷል። ጊዜያዊ ሙከራዎች ተጠብቀዋል።')
        : t('Confirmed distinct by System Administrator. New AMS identity authorized.', 'በሲስተም አስተዳዳሪ የተለየ መሆኑ ተረጋግጧል። አዲስ የ AMS ማንነት ተፈቅዷል።')
    }))
    setStatus(t('Identity case decision recorded.', 'የማንነት ጉዳይ ውሳኔ ተመዝግቧል።'))
  }

  return <section className="panel">
    <div className="row-card-head">
      <h2>{t('Identity resolution', 'የማንነት ውሳኔ')}</h2>
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
        <span className="pill">{cases.filter(c => c.status === 'escalated').length} {t('open', 'ክፍት')}</span>
        {api && (
          <button type="button" className="secondary" style={{ minHeight: 44 }} onClick={() => setReloadTick(n => n + 1)}>
            <RefreshCw aria-hidden="true"/>{t('Refresh', 'አድስ')}
          </button>
        )}
      </div>
    </div>
    <p>{t('System Administrator queue for disputed athlete identities escalated by organizations. Provisional attempts are preserved on every decision.', 'በድርጅቶች የተላኩ የተከራከሩ የአትሌት ማንነቶች የሲስተም አስተዳዳሪ ዝርዝር። ጊዜያዊ ሙከራዎች በሁሉም ውሳኔዎች ይጠበቃሉ።')}</p>
    {loading && <p role="status">{t('Loading identity cases…', 'የማንነት ጉዳዮች በመጫን ላይ…')}</p>}
    {loadError && <p role="alert">{loadError}</p>}
    {errorMsg && <p role="alert">{errorMsg}</p>}
    {status && <p role="status">{status}</p>}
    {!loading && !loadError && !cases.length && <p role="status">{t('No disputed identity cases escalated yet.', 'ገና የተላኩ የተከራከሩ የማንነት ጉዳዮች የሉም።')}</p>}
    {cases.map(item => <article className="row-card" key={item.id}>
      <div className="row-card-head">
        <strong><ShieldAlert aria-hidden="true"/> {item.athlete_name}</strong>
        <span className={item.status === 'escalated' ? 'pill pill-accent' : 'pill'}>
          {item.status === 'escalated'
            ? t('Escalated · Open', 'የተላከ · ክፍት')
            : item.status === 'resolved_merged'
              ? t('Resolved · Merged', 'ተፈቷል · ተዋህዷል')
              : t('Resolved · Distinct', 'ተፈቷል · የተለየ')}
        </span>
      </div>
      <p>{item.organization_name} · {t('Provisional attempts preserved', 'የተጠበቁ ጊዜያዊ ሙከራዎች')}: {item.provisional_attempts}</p>
      <p>{t('Reason', 'ምክንያት')}: {item.reason}</p>
      {item.decision_note && <div className="callout">{item.decision_note}</div>}
      {item.status === 'escalated' && <div className="actions">
        <button type="button" className="primary" disabled={busy} onClick={() => { void decide(item.id, 'resolved_distinct') }}>
          <CheckCircle2 aria-hidden="true"/>{t('Resolve as distinct', 'እንደ የተለየ ፍታ')}
        </button>
        <button type="button" className="secondary" disabled={busy} onClick={() => { void decide(item.id, 'resolved_merged') }}>
          <GitMerge aria-hidden="true"/>{t('Resolve as merged', 'በማዋሃድ ፍታ')}
        </button>
      </div>}
    </article>)}
  </section>
}
