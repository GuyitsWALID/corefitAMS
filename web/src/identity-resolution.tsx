import { useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { CheckCircle2, GitMerge, ShieldAlert } from 'lucide-react'
import { tr } from './i18n'
import { loadCases, saveCases, type EscalatedCase } from './identity-cases'

export default function IdentityResolution({ api, am = false }: { api?: SupabaseClient; am?: boolean }) {
  const t = tr(am)
  const [cases, setCases] = useState<EscalatedCase[]>(loadCases)
  const [status, setStatus] = useState('')

  function decide(id: string, next: 'resolved_distinct' | 'resolved_merged') {
    const updated = cases.map(c => c.id !== id ? c : {
      ...c,
      status: next,
      decision_note: next === 'resolved_merged'
        ? t('Merged by System Administrator. Provisional attempts preserved.', 'በሲስተም አስተዳዳሪ ተዋህዷል። ጊዜያዊ ሙከራዎች ተጠብቀዋል።')
        : t('Confirmed distinct by System Administrator. New AMS identity authorized.', 'በሲስተም አስተዳዳሪ የተለየ መሆኑ ተረጋግጧል። አዲስ የ AMS ማንነት ተፈቅዷል።')
    })
    saveCases(updated)
    setCases(updated)
    setStatus(t('Identity case decision recorded in this tab.', 'የማንነት ጉዳይ ውሳኔ በዚህ ትር ውስጥ ተመዝግቧል።'))
    if (api) {
      void api.rpc('identity_resolution_command', {
        payload: {
          operation: next === 'resolved_merged' ? 'approve_merge' : 'resolve_confirm_new',
          case_id: id,
          request_id: crypto.randomUUID()
        }
      }).then(() => {})
    }
  }

  return <section className="panel">
    <div className="row-card-head">
      <h2>{t('Identity resolution', 'የማንነት ውሳኔ')}</h2>
      <span className="pill">{cases.filter(c => c.status === 'escalated').length} {t('open', 'ክፍት')}</span>
    </div>
    <p>{t('System Administrator queue for disputed athlete identities escalated by organizations. Provisional attempts are preserved on every decision.', 'በድርጅቶች የተላኩ የተከራከሩ የአትሌት ማንነቶች የሲስተም አስተዳዳሪ ዝርዝር። ጊዜያዊ ሙከራዎች በሁሉም ውሳኔዎች ይጠበቃሉ።')}</p>
    {status && <p role="status">{status}</p>}
    {!cases.length && <p>{t('No disputed identity cases escalated in this preview tab.', 'በዚህ ቅድመ-እይታ ትር ውስጥ የተላኩ የተከራከሩ የማንነት ጉዳዮች የሉም።')}</p>}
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
        <button type="button" className="primary" onClick={() => decide(item.id, 'resolved_distinct')}>
          <CheckCircle2 aria-hidden="true"/>{t('Resolve as distinct', 'እንደ የተለየ ፍታ')}
        </button>
        <button type="button" className="secondary" onClick={() => decide(item.id, 'resolved_merged')}>
          <GitMerge aria-hidden="true"/>{t('Resolve as merged', 'በማዋሃድ ፍታ')}
        </button>
      </div>}
    </article>)}
  </section>
}
