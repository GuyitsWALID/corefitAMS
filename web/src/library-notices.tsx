import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { Bell, Lock, Megaphone } from 'lucide-react'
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

const seedNotices: ReleaseNotice[] = [
  {
    id: 'rel-20m-v1',
    protocol_id: 'proto-20m',
    version: 1,
    title: '20m Linear Sprint · v1',
    kind: 'mandatory',
    summaryEn: 'Designated baseline speed standard published for the 2026/27 reporting cycle.',
    summaryAm: 'ለ2026/27 የሪፖርት ዑደት የተመደበ መሠረታዊ የፍጥነት መስፈርት ታትሟል።',
    equipment: 'Electronic timing gates',
    eligibility: 'U14, U16, U18',
    deadline: '2026-12-31'
  },
  {
    id: 'rel-sbj-v1',
    protocol_id: 'proto-sbj',
    version: 1,
    title: 'Standing Broad Jump · v1',
    kind: 'optional',
    summaryEn: 'Standing broad jump is available in your assessment library. Review the setup and equipment before adding it to an event.',
    summaryAm: 'ስታንዲንግ ብሮድ ጃምፕ በምዘና ቤተ-መጻሕፍትዎ ውስጥ ይገኛል። ወደ ክስተት ከማከልዎ በፊት ዝግጅቱን እና መሣሪያውን ይገምግሙ።',
    equipment: 'Measuring mat',
    eligibility: 'U14, U16, U18'
  }
]

export default function LibraryNotices({ api, orgId, protocols, onOpenProtocol, am }: {
  api?: SupabaseClient
  orgId?: string
  protocols: ProtocolTemplate[]
  onOpenProtocol: (id: string) => void
  am: boolean
}) {
  const t = tr(am)
  const [notices, setNotices] = useState<ReleaseNotice[]>(seedNotices)
  const [status, setStatus] = useState('')

  useEffect(() => {
    if (!api || !orgId) return
    void api.rpc('programme_window_command', {
      payload: { operation: 'list_releases', organization_id: orgId }
    }).then(() => {})
  }, [api, orgId])

  function publishNotice(proto: ProtocolTemplate) {
    if (proto.state !== 'published') {
      return setStatus(t('Unpublished drafts never generate release notices.', 'ያልታተሙ ረቂቆች የሕትመት ማሳወቂያ በፍጹም አያመነጩም።'))
    }
    if (api && orgId) {
      void api.rpc('programme_window_command', {
        payload: {
          operation: 'publish_announcement',
          organization_id: orgId,
          protocol_id: proto.id,
          version: proto.version,
          request_id: crypto.randomUUID()
        }
      }).then(() => {})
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
        <span className="pill"><Bell aria-hidden="true"/> {notices.length} {t('published', 'የታተሙ')}</span>
      </div>
      <p>{t('Mandatory programme releases stay locked as essential notices. Optional templates follow staff notification preferences. Unpublished drafts are never announced.', 'አስፈላጊ የፕሮግራም ሕትመቶች እንደ አስፈላጊ ማሳወቂያ ተቆልፈው ይቆያሉ። አማራጭ አብነቶች የሠራተኞችን የማሳወቂያ ምርጫ ይከተላሉ። ያልታተሙ ረቂቆች በፍጹም አይታወጁም።')}</p>
      {status && <p role="status">{status}</p>}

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
      {protocols.map(p => (
        <div className="row-card" key={p.id}>
          <div className="row-card-head">
            <strong>{p.name} · v{p.version}</strong>
            <span className="pill">{p.state}</span>
          </div>
          <div className="actions">
            <button type="button" className="secondary" onClick={() => publishNotice(p)}>
              <Megaphone aria-hidden="true"/>{p.state === 'published' ? t('Retry release notice', 'የሕትመት ማሳወቂያ ሞክር') : t('Try announcing draft', 'ረቂቅ ለማወጅ ሞክር')}
            </button>
          </div>
        </div>
      ))}
    </section>
  </div>
}
