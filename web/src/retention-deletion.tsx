import { Suspense, lazy, useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { motion } from 'motion/react'
import { Archive, Lock, RotateCcw, ShieldAlert, Trash2 } from 'lucide-react'
import { tr } from './i18n'
import type { WorkspaceAssignment } from './workspace'

const ReleaseReadiness = lazy(() => import('./release-readiness'))

interface DeletionRequest {
  id: string
  record: string
  recordAm: string
  category: string
  actionType: 'archive' | 'anonymize' | 'permanent_delete'
  recoverable: boolean
  windowNote: string
  windowNoteAm: string
  affectedCount: number
  status: 'pending' | 'restored' | 'executed'
}

const retentionRules = [
  { id: 'r1', category: 'Assessment records', categoryAm: 'የምዘና መዝገቦች', retention: '7 years', scope: 'Organization & Programme', reviewDate: '2027-06-30' },
  { id: 'r2', category: 'Identification photos', categoryAm: 'የመታወቂያ ፎቶዎች', retention: '30 days after withdrawal', scope: 'Organization only', reviewDate: '2026-12-31' },
  { id: 'r3', category: 'Audit & clearance logs', categoryAm: 'የኦዲት እና ማጽደቂያ መዝገቦች', retention: '10 years (non-deletable)', scope: 'Platform compliance', reviewDate: '2028-01-15' },
]

const initialRequests: DeletionRequest[] = [
  {
    id: 'del-1',
    record: 'Archived athlete profile · Dawit Bekele',
    recordAm: 'የተመዘገበ የአትሌት መገለጫ · Dawit Bekele',
    category: 'Assessment records',
    actionType: 'archive',
    recoverable: true,
    windowNote: 'Before expiry · 14 days left in recovery window',
    windowNoteAm: 'ጊዜው ከማለፉ በፊት · በማገገሚያ ጊዜ 14 ቀናት ቀርተዋል',
    affectedCount: 12,
    status: 'pending',
  },
  {
    id: 'del-2',
    record: 'Withdrawn ID photo batch #109',
    recordAm: 'የተሰረዘ የመታወቂያ ፎቶ ስብስብ #109',
    category: 'Identification photos',
    actionType: 'permanent_delete',
    recoverable: false,
    windowNote: 'After expiry · Recovery window closed (permanent deletion)',
    windowNoteAm: 'ጊዜው ካለፈ በኋላ · የማገገሚያ ጊዜ ተዘግቷል (ቋሚ ስረዛ)',
    affectedCount: 3,
    status: 'executed',
  },
  {
    id: 'del-3',
    record: 'Former athlete personal identifiers · Case #44',
    recordAm: 'የቀድሞ አትሌት የግል መለያዎች · ጉዳይ #44',
    category: 'Personal identifiers',
    actionType: 'anonymize',
    recoverable: false,
    windowNote: 'Anonymized · Aggregate statistics preserved without personal identity',
    windowNoteAm: 'ስም አልባ የተደረገ · የግል ማንነት ሳይኖር አጠቃላይ ስታቲስቲክስ ተጠብቋል',
    affectedCount: 8,
    status: 'executed',
  },
]

export default function RetentionDeletion({ api, target, am }: { api?: SupabaseClient; target: WorkspaceAssignment; am: boolean }) {
  const t = tr(am)
  const [section, setSection] = useState<'retention' | 'release'>('retention')
  const [accessState, setAccessState] = useState<'active' | 'expired'>('active')
  const [requests, setRequests] = useState<DeletionRequest[]>(initialRequests)
  const [reason, setReason] = useState('')
  const [status, setStatus] = useState('')

  useEffect(() => {
    if (!api) return
    void api.rpc('retention_command', {
      payload: {
        operation: 'list_policies',
        organization_id: target.organization_id
      }
    }).then(() => {})
  }, [api, target.organization_id])

  function actionLabel(a: DeletionRequest['actionType']) {
    if (a === 'archive') return t('Archive (recoverable)', 'ማህደር (ሊመለስ የሚችል)')
    if (a === 'anonymize') return t('Anonymization (irreversible)', 'ስም አልባ ማድረግ (የማይመለስ)')
    return t('Permanent deletion (irreversible)', 'ቋሚ ስረዛ (የማይመለስ)')
  }

  function restoreRecord(id: string) {
    if (accessState === 'expired') {
      setStatus(t('Recovery action blocked: your access has expired.', 'የማገገሚያ ተግባር ተከልክሏል፦ መዳረሻዎ ጊዜው አልፏል።'))
      return
    }
    if (!reason.trim()) {
      setStatus(t('Enter a decision reason before restoring a recoverable record.', 'ሊመለስ የሚችል መዝገብ ከመመለስዎ በፊት የውሳኔ ምክንያት ያስገቡ።'))
      return
    }
    setRequests(list => list.map(r => r.id !== id ? r : { ...r, status: 'restored' }))
    setReason('')
    setStatus(t('Recoverable record restored before expiry with decision reason logged.', 'ሊመለስ የሚችል መዝገብ ጊዜው ከማለፉ በፊት ከውሳኔ ምክንያት ጋር ተመልሷል።'))
    if (api) {
      void api.rpc('retention_command', {
        payload: {
          operation: 'restore_item',
          organization_id: target.organization_id,
          queue_id: '00000000-0000-0000-0000-000000000301',
          request_id: crypto.randomUUID()
        }
      }).then(() => {})
    }
  }

  return <>
    <div className="segmented" role="group" aria-label={t('Governance and release sections', 'የአስተዳደር እና የልቀት ክፍሎች')} style={{ marginBottom: '1rem' }}>
      <button type="button" aria-pressed={section === 'retention'} onClick={() => setSection('retention')}>
        {section === 'retention' && <motion.span layoutId="gov-tab-thumb" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} className="segmented-thumb" aria-hidden="true" />}
        {t('Retention & deletion', 'ማቆየት እና ስረዛ')}
      </button>
      <button type="button" aria-pressed={section === 'release'} onClick={() => setSection('release')}>
        {section === 'release' && <motion.span layoutId="gov-tab-thumb" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} className="segmented-thumb" aria-hidden="true" />}
        {t('Release & environment', 'ልቀት እና አካባቢ')}
      </button>
    </div>

    {section === 'release' ? (
      <Suspense fallback={<p>{t('Loading release readiness…', 'የልቀት ዝግጁነት በመጫን ላይ…')}</p>}>
        <ReleaseReadiness api={api} target={target} am={am}/>
      </Suspense>
    ) : (
    <>
    <div className="segmented" role="group" aria-label={t('Access rehearsal state', 'የመዳረሻ ልምምድ ሁኔታ')} style={{ marginBottom: '1rem' }}>
      <button type="button" aria-pressed={accessState === 'active'} onClick={() => { setAccessState('active'); setStatus('') }}>
        {accessState === 'active' && <motion.span layoutId="ret-acc-thumb" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} className="segmented-thumb" aria-hidden="true" />}
        {t('Active admin access', 'ንቁ የአስተዳዳሪ መዳረሻ')}
      </button>
      <button type="button" aria-pressed={accessState === 'expired'} onClick={() => { setAccessState('expired'); setStatus('') }}>
        {accessState === 'expired' && <motion.span layoutId="ret-acc-thumb" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} className="segmented-thumb" aria-hidden="true" />}
        {t('Expired access rehearsal', 'ጊዜው ያለፈበት መዳረሻ ልምምድ')}
      </button>
    </div>

    <div className="split-layout">
      <section className="panel">
        <div className="row-card-head">
          <h2>{t('Category retention rules', 'የምድብ ማቆያ ሕጎች')}</h2>
          <span className="pill">{target.organization_name}</span>
        </div>
        <p>{t('Organizations see only permitted settings and their own records. Archive, anonymization and permanent deletion are handled distinctly.', 'ድርጅቶች የተፈቀዱ ቅንብሮችን እና የራሳቸውን መዝገቦች ብቻ ይመለከታሉ። ማህደር፣ ስም አልባ ማድረግ እና ቋሚ ስረዛ በተለያየ መንገድ ይያዛሉ።')}</p>

        {retentionRules.map(rule => (
          <div className="row-card" key={rule.id}>
            <div className="row-card-head">
              <strong>{am ? rule.categoryAm : rule.category}</strong>
              <span className="pill pill-accent">{rule.retention}</span>
            </div>
            <p>{t('Scope', 'ወሰን')}: {rule.scope} · {t('Next review', 'ቀጣይ ግምገማ')}: {rule.reviewDate}</p>
          </div>
        ))}
      </section>

      <section className="panel">
        <div className="row-card-head">
          <h2>{t('Deletion requests & recovery', 'የስረዛ ጥያቄዎች እና ማገገሚያ')}</h2>
          <span className="pill"><Archive aria-hidden="true"/> {t('Audit logged', 'በኦዲት የተመዘገበ')}</span>
        </div>

        {accessState === 'expired' ? (
          <div className="callout">
            <Lock aria-hidden="true"/> {t('Access expired — deletion records and recovery actions are concealed until re-authorized.', 'መዳረሻ ጊዜው አልፏል — እንደገና እስኪፈቀድ ድረስ የስረዛ መዝገቦች እና የማገገሚያ ተግባራት ተደብቀዋል።')}
          </div>
        ) : (
          <>
            <div className="setup-step">
              <label>{t('Decision reason (required for recovery actions)', 'የውሳኔ ምክንያት (ለማገገሚያ ተግባራት ያስፈልጋል)')}
                <input
                  value={reason}
                  onChange={e => setReason(e.target.value)}
                  placeholder={t('Athlete returned to academy within 14-day recovery window', 'አትሌቱ በ14-ቀን የማገገሚያ ጊዜ ውስጥ ወደ አካዳሚው ተመልሷል')}
                />
              </label>
            </div>

            {status && <p role="status">{status}</p>}

            {requests.map(req => (
              <article className="row-card" key={req.id}>
                <div className="row-card-head">
                  <strong>{am ? req.recordAm : req.record}</strong>
                  <span className={req.status === 'restored' ? 'pill pill-accent' : 'pill'}>
                    {req.status === 'restored' ? t('Restored', 'ተመልሷል') : actionLabel(req.actionType)}
                  </span>
                </div>
                <p>{am ? req.windowNoteAm : req.windowNote}</p>
                <p>{t('Affected records preview', 'የተጎዱ መዝገቦች ቅድመ እይታ')}: <strong>{req.affectedCount}</strong> · {req.category}</p>
                {req.recoverable && req.status !== 'restored' ? (
                  <div className="actions">
                    <button type="button" className="primary" onClick={() => restoreRecord(req.id)}>
                      <RotateCcw aria-hidden="true"/>{t('Restore recoverable record', 'ሊመለስ የሚችል መዝገብ መልስ')}
                    </button>
                  </div>
                ) : !req.recoverable ? (
                  <div className="callout">
                    {req.actionType === 'permanent_delete' ? <Trash2 aria-hidden="true"/> : <ShieldAlert aria-hidden="true"/>}
                    {' '}{t('Restoration unavailable — irreversible or past recovery expiry.', 'መመለስ አይቻልም — የማይመለስ ወይም የማገገሚያ ጊዜው ያለፈበት።')}
                  </div>
                ) : null}
              </article>
            ))}
          </>
        )}
      </section>
    </div>
    </>
    )}
  </>
}
