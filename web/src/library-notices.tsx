import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { Bell, Lock, Megaphone, RefreshCw } from 'lucide-react'
import { tr } from './i18n'
import type { ProtocolTemplate } from './protocol-library'

interface ReleaseNotice {
  id: string
  protocol_id: string
  version: number
  title: string
  kind: 'mandatory' | 'optional'
  summaryEn: string
  summaryAm: string
  equipment: string
  eligibility: string
  deadline?: string
}

function parseReleaseRow(raw: unknown): ReleaseNotice | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const id = String(r.announcement_id ?? r.id ?? '')
  if (!id) return null
  const summaryEn = String(r.change_summary ?? r.summaryEn ?? 'Published protocol standard available in your library.')
  return {
    id,
    protocol_id: String(r.protocol_version_id ?? r.protocol_id ?? ''),
    version: typeof r.version === 'number' ? r.version : 1,
    title: String(r.title ?? 'Published Protocol Standard'),
    kind: r.is_required === true || r.kind === 'mandatory' ? 'mandatory' : 'optional',
    summaryEn,
    summaryAm: String(r.summaryAm ?? summaryEn),
    equipment: String(r.required_equipment ?? r.equipment ?? 'Standard equipment'),
    eligibility: String(r.applies_to ?? r.eligibility ?? 'Eligible cohorts'),
    deadline: typeof r.deadline_on === 'string' ? r.deadline_on : (typeof r.deadline === 'string' ? r.deadline : undefined),
  }
}

export default function LibraryNotices({ api, orgId, protocols, onOpenProtocol, am }: {
  api?: SupabaseClient
  orgId?: string
  protocols: ProtocolTemplate[]
  onOpenProtocol: (id: string) => void
  am: boolean
}) {
  const t = tr(am)
  const [notices, setNotices] = useState<ReleaseNotice[]>([])
  const [loading, setLoading] = useState(Boolean(api && orgId))
  const [loadError, setLoadError] = useState('')
  const [reloadTick, setReloadTick] = useState(0)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [errorMsg, setErrorMsg] = useState('')

  useEffect(() => {
    if (!api || !orgId) return
    let active = true
    setLoading(true)
    setLoadError('')
    void api.rpc('programme_window_command', {
      payload: { operation: 'list_releases', organization_id: orgId }
    }).then(res => {
      if (!active) return
      setLoading(false)
      if (res.error) {
        setLoadError(t('Could not load protocol release notices.', 'የፕሮቶኮል ሕትመት ማሳወቂያዎችን መጫን አልተቻለም።'))
        return
      }
      const raw = res.data && typeof res.data === 'object' ? (res.data as { releases?: unknown[] }).releases : []
      setNotices(Array.isArray(raw) ? raw.map(parseReleaseRow).filter((x): x is ReleaseNotice => Boolean(x)) : [])
    })
    return () => { active = false }
  }, [api, orgId, reloadTick])

  async function publishNotice(proto: ProtocolTemplate) {
    setErrorMsg('')
    setStatus('')
    if (proto.state !== 'published') {
      return setStatus(t('Unpublished drafts never generate release notices.', 'ያልታተሙ ረቂቆች የሕትመት ማሳወቂያ በፍጹም አያመነጩም።'))
    }
    if (api && orgId) {
      setBusy(true)
      try {
        const res = await api.rpc('programme_window_command', {
          payload: {
            operation: 'publish_announcement',
            organization_id: orgId,
            protocol_id: proto.id,
            version: proto.version,
            request_id: crypto.randomUUID()
          }
        })
        if (res.error) {
          setErrorMsg(t('Could not publish release notice on server.', 'የሕትመት ማሳወቂያውን በአገልጋዩ ላይ ማተም አልተቻለም።'))
          return
        }
      } finally {
        setBusy(false)
      }
    }
    const existing = notices.find(n => n.protocol_id === proto.id && n.version === proto.version)
    if (existing) {
      return setStatus(t('Release notice already issued for this published version. Retry produced no duplicate.', 'ለዚህ የታተመ ስሪት የሕትመት ማሳወቂያ ቀድሞ ተልኳል። እንደገና መሞከር ድግግሞሽ አላስከተለም።'))
    }
    const created: ReleaseNotice = {
      id: `rel-${proto.id}-v${proto.version}`,
      protocol_id: proto.id,
      version: proto.version,
      title: `${proto.name} · v${proto.version}`,
      kind: proto.designation === 'required' ? 'mandatory' : 'optional',
      summaryEn: `${proto.name} v${proto.version} is available in your assessment library. Review setup and equipment before adding it to an event.`,
      summaryAm: `${proto.name} v${proto.version} በምዘና ቤተ-መጻሕፍትዎ ውስጥ ይገኛል። ወደ ክስተት ከማከልዎ በፊት ዝግጅቱን እና መሣሪያውን ይገምግሙ።`,
      equipment: proto.equipment,
      eligibility: proto.eligibility,
      deadline: proto.designation === 'required' ? '2026-12-31' : undefined
    }
    setNotices(list => [created, ...list])
    setStatus(t('Scoped release notice published.', 'የተወሰነ የሕትመት ማሳወቂያ ታትሟል።'))
  }

  return <div className="split-layout">
    <section className="panel">
      <div className="row-card-head">
        <h2>{t('Library release notices', 'የቤተ-መጻሕፍት ሕትመት ማሳወቂያዎች')}</h2>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <span className="pill"><Bell aria-hidden="true"/> {notices.length} {t('published', 'የታተሙ')}</span>
          {api && orgId && (
            <button type="button" className="secondary" style={{ minHeight: 44 }} onClick={() => setReloadTick(n => n + 1)}>
              <RefreshCw aria-hidden="true"/>{t('Refresh', 'አድስ')}
            </button>
          )}
        </div>
      </div>
      <p>{t('Mandatory programme releases stay locked as essential notices. Optional templates follow staff notification preferences. Unpublished drafts are never announced.', 'አስፈላጊ የፕሮግራም ሕትመቶች እንደ አስፈላጊ ማሳወቂያ ተቆልፈው ይቆያሉ። አማራጭ አብነቶች የሠራተኞችን የማሳወቂያ ምርጫ ይከተላሉ። ያልታተሙ ረቂቆች በፍጹም አይታወጁም።')}</p>
      {loading && <p role="status">{t('Loading release notices…', 'የሕትመት ማሳወቂያዎች በመጫን ላይ…')}</p>}
      {loadError && <p role="alert">{loadError}</p>}
      {errorMsg && <p role="alert">{errorMsg}</p>}
      {status && <p role="status">{status}</p>}
      {!loading && !loadError && notices.length === 0 && (
        <p role="status">{t('No protocol release notices issued for this organization yet.', 'ለዚህ ድርጅት ገና ምንም የፕሮቶኮል ሕትመት ማሳወቂያዎች አልተላኩም።')}</p>
      )}

      {notices.map(n => (
        <article className="row-card" key={n.id}>
          <div className="row-card-head">
            <strong>{n.title}</strong>
            <span className={n.kind === 'mandatory' ? 'pill pill-accent' : 'pill'}>
              {n.kind === 'mandatory'
                ? <><Lock aria-hidden="true"/> {t('Mandatory programme test', 'አስፈላጊ የፕሮግራም ሙከራ')}</>
                : t('Optional template', 'አማራጭ አብነት')}
            </span>
          </div>
          <p>{am ? n.summaryAm : n.summaryEn}</p>
          <p><strong>{t('Equipment', 'መሣሪያ')}:</strong> {n.equipment} · <strong>{t('Applies to', 'የሚመለከታቸው')}:</strong> {n.eligibility}{n.deadline ? ` · ${t('Deadline', 'የመጨረሻ ቀን')}: ${n.deadline}` : ''}</p>
          <div className="actions">
            <button type="button" className="secondary" onClick={() => onOpenProtocol(n.protocol_id)}>
              {t('Open published version', 'የታተመውን ስሪት ክፈት')}
            </button>
          </div>
        </article>
      ))}
    </section>

    <section className="panel">
      <h2>{t('Idempotent release check', 'ያለ ድግግሞሽ የሕትመት ማረጋገጫ')}</h2>
      <p>{t('Retrying publication for a published version emits one scoped notice only. Drafts are blocked from generating notices.', 'ለታተመ ስሪት ሕትመትን እንደገና መሞከር አንድ የተወሰነ ማሳወቂያ ብቻ ያወጣል። ረቂቆች ማሳወቂያ እንዳያወጡ ታግደዋል።')}</p>
      {!protocols.length && <p role="status">{t('No protocols available to announce yet.', 'ገና ለማወጅ የሚገኙ ፕሮቶኮሎች የሉም።')}</p>}
      {protocols.map(p => (
        <div className="row-card" key={p.id}>
          <div className="row-card-head">
            <strong>{p.name} · v{p.version}</strong>
            <span className="pill">{p.state}</span>
          </div>
          <div className="actions">
            <button type="button" className="secondary" disabled={busy} onClick={() => { void publishNotice(p) }}>
              <Megaphone aria-hidden="true"/>{p.state === 'published' ? t('Retry release notice', 'የሕትመት ማሳወቂያ ሞክር') : t('Try announcing draft', 'ረቂቅ ለማወጅ ሞክር')}
            </button>
          </div>
        </div>
      ))}
    </section>
  </div>
}
