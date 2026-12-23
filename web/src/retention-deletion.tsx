import { Suspense, lazy, useCallback, useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { motion } from 'motion/react'
import { Archive, Lock, RefreshCw, RotateCcw, ShieldAlert, Trash2 } from 'lucide-react'
import { tr } from './i18n'
import type { WorkspaceAssignment } from './workspace'

const ReleaseReadiness = lazy(() => import('./release-readiness'))

interface RetentionPolicy {
  id: string
  category: string
  categoryAm?: string
  retention: string
  scope: string
  reviewDate: string
}

interface DeletionRequest {
  id: string
  record: string
  recordAm?: string
  category: string
  actionType: 'archive' | 'anonymize' | 'permanent_delete'
  recoverable: boolean
  windowNote: string
  windowNoteAm?: string
  affectedCount: number
  status: 'pending' | 'restored' | 'executed'
}

function asString(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : v == null ? fallback : String(v)
}

function asNumber(v: unknown, fallback = 0): number {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : fallback
}

function normalizePolicy(raw: Record<string, unknown>, idx: number): RetentionPolicy {
  return {
    id: asString(raw.policy_id ?? raw.id, `pol-${idx}`),
    category: asString(raw.category ?? raw.category_name, 'Category'),
    categoryAm: raw.categoryAm ? asString(raw.categoryAm) : (raw.category_am ? asString(raw.category_am) : undefined),
    retention: asString(raw.retention ?? (raw.retention_days != null ? `${raw.retention_days} days` : '—')),
    scope: asString(raw.scope, 'Organization'),
    reviewDate: asString(raw.reviewDate ?? raw.review_date, '—'),
  }
}

function normalizeRequest(raw: Record<string, unknown>, idx: number): DeletionRequest {
  const rawAction = asString(raw.action_type ?? raw.actionType ?? raw.category)
  const actionType: DeletionRequest['actionType'] =
    rawAction.includes('anonym') ? 'anonymize'
      : rawAction.includes('permanent') || rawAction.includes('purge') ? 'permanent_delete'
        : 'archive'
  const rawStatus = asString(raw.status, 'pending')
  const status: DeletionRequest['status'] =
    rawStatus === 'restored' || Boolean(raw.restored_at) ? 'restored'
      : rawStatus === 'executed' || rawStatus === 'purged' || Boolean(raw.purged_at) ? 'executed'
        : 'pending'
  const recoverable = typeof raw.recoverable === 'boolean'
    ? raw.recoverable
    : (actionType === 'archive' && status === 'pending' && !raw.purged_at)
  return {
    id: asString(raw.queue_id ?? raw.id, `del-${idx}`),
    record: asString(raw.record ?? (raw.target_table ? `${raw.target_table} · ${asString(raw.target_id).slice(0, 8)}` : 'Queued item')),
    recordAm: raw.recordAm ? asString(raw.recordAm) : undefined,
    category: asString(raw.category, 'Records'),
    actionType,
    recoverable,
    windowNote: asString(raw.windowNote ?? raw.window_note ?? (raw.purge_after ? `Scheduled purge after ${asString(raw.purge_after).slice(0, 10)}` : '')),
    windowNoteAm: raw.windowNoteAm ? asString(raw.windowNoteAm) : undefined,
    affectedCount: asNumber(raw.affectedCount ?? raw.affected_count, 1),
    status,
  }
}

export default function RetentionDeletion({ api, target, am }: { api?: SupabaseClient; target: WorkspaceAssignment; am: boolean }) {
  const t = tr(am)
  const [section, setSection] = useState<'retention' | 'release'>('retention')
  const [accessState, setAccessState] = useState<'active' | 'expired'>('active')
  const [policies, setPolicies] = useState<RetentionPolicy[]>([])
  const [requests, setRequests] = useState<DeletionRequest[]>([])
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')
  const [reason, setReason] = useState('')
  const [status, setStatus] = useState('')

  const loadRetention = useCallback(async () => {
    if (!api) {
      setPolicies([])
      setRequests([])
      setLoading(false)
      return
    }
    setLoading(true)
    setErrorMsg('')
    try {
      const [polRes, reqRes] = await Promise.all([
        api.rpc('retention_command', {
          payload: {
            operation: 'list_policies',
            organization_id: target.organization_id,
          }
        }),
        api.rpc('retention_command', {
          payload: {
            operation: 'list_deletion_requests',
            organization_id: target.organization_id,
          }
        }),
      ])
      if (polRes.error) {
        setErrorMsg(polRes.error.message || t('Unable to load retention policies.', 'የማቆያ ፖሊሲዎችን መጫን አልተቻለም።'))
        setPolicies([])
      } else {
        const rawPols = Array.isArray((polRes.data as { policies?: unknown[] } | null)?.policies)
          ? (polRes.data as { policies: Record<string, unknown>[] }).policies
          : []
        setPolicies(rawPols.map(normalizePolicy))
      }

      if (reqRes.error) {
        setErrorMsg(prev => prev || reqRes.error?.message || t('Unable to load deletion requests.', 'የስረዛ ጥያቄዎችን መጫን አልተቻለም።'))
        setRequests([])
      } else {
        const rawReqs = Array.isArray((reqRes.data as { requests?: unknown[] } | null)?.requests)
          ? (reqRes.data as { requests: Record<string, unknown>[] }).requests
          : []
        setRequests(rawReqs.map(normalizeRequest))
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('Unable to load retention records.', 'የማቆያ መዝገቦችን መጫን አልተቻለም።'))
    } finally {
      setLoading(false)
    }
  }, [api, target.organization_id, am])

  useEffect(() => {
    void loadRetention()
  }, [loadRetention])

  function actionLabel(a: DeletionRequest['actionType']) {
    if (a === 'archive') return t('Archive (recoverable)', 'ማህደር (ሊመለስ የሚችል)')
    if (a === 'anonymize') return t('Anonymization (irreversible)', 'ስም አልባ ማድረግ (የማይመለስ)')
    return t('Permanent deletion (irreversible)', 'ቋሚ ስረዛ (የማይመለስ)')
  }

  async function restoreRecord(id: string) {
    if (accessState === 'expired') {
      setStatus(t('Recovery action blocked: your access has expired.', 'የማገገሚያ ተግባር ተከልክሏል፦ መዳረሻዎ ጊዜው አልፏል።'))
      return
    }
    if (!reason.trim()) {
      setStatus(t('Enter a decision reason before restoring a recoverable record.', 'ሊመለስ የሚችል መዝገብ ከመመለስዎ በፊት የውሳኔ ምክንያት ያስገቡ።'))
      return
    }
    if (!api) {
      setErrorMsg(t('Sign in with an active workspace to restore records.', 'መዝገቦችን ለመመለስ በንቁ የሥራ ቦታ ይግቡ።'))
      return
    }
    setSaving(true)
    setErrorMsg('')
    setStatus('')
    try {
      const { error } = await api.rpc('retention_command', {
        payload: {
          operation: 'restore_item',
          organization_id: target.organization_id,
          queue_id: id,
          decision_reason: reason.trim(),
          request_id: crypto.randomUUID(),
        }
      })
      if (error) {
        setErrorMsg(error.message || t('Unable to restore record.', 'መዝገቡን መመለስ አልተቻለም።'))
        return
      }
      setRequests(list => list.map(r => r.id !== id ? r : { ...r, status: 'restored', recoverable: false }))
      setReason('')
      setStatus(t('Recoverable record restored before expiry with decision reason logged.', 'ሊመለስ የሚችል መዝገብ ጊዜው ከማለፉ በፊት ከውሳኔ ምክንያት ጋር ተመልሷል።'))
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('Unable to restore record.', 'መዝገቡን መመለስ አልተቻለም።'))
    } finally {
      setSaving(false)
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

    {errorMsg && (
      <div className="callout" role="alert" style={{ marginBottom: '1rem' }}>
        <span>{errorMsg}</span>
        <button type="button" className="secondary" onClick={() => void loadRetention()} style={{ marginLeft: '0.75rem' }}>
          <RefreshCw aria-hidden="true"/> {t('Retry', 'እንደገና ሞክር')}
        </button>
      </div>
    )}

    <div className="split-layout">
      <section className="panel">
        <div className="row-card-head">
          <h2>{t('Category retention rules', 'የምድብ ማቆያ ሕጎች')}</h2>
          <span className="pill">{target.organization_name}</span>
        </div>
        <p>{t('Organizations see only permitted settings and their own records. Archive, anonymization and permanent deletion are handled distinctly.', 'ድርጅቶች የተፈቀዱ ቅንብሮችን እና የራሳቸውን መዝገቦች ብቻ ይመለከታሉ። ማህደር፣ ስም አልባ ማድረግ እና ቋሚ ስረዛ በተለያየ መንገድ ይያዛሉ።')}</p>

        {loading ? (
          <p role="status">{t('Loading retention rules…', 'የማቆያ ሕጎች በመጫን ላይ…')}</p>
        ) : policies.length === 0 ? (
          <div className="callout">
            {t('No retention rules returned for this scope yet.', 'ለዚህ ወሰን እስካሁን ምንም የማቆያ ሕግ አልተመለሰም።')}
          </div>
        ) : policies.map(rule => (
          <div className="row-card" key={rule.id}>
            <div className="row-card-head">
              <strong>{am && rule.categoryAm ? rule.categoryAm : rule.category}</strong>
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
                  placeholder={t('Enter decision reason for recovery audit log', 'ለማገገሚያ ኦዲት መዝገብ የውሳኔ ምክንያት ያስገቡ')}
                />
              </label>
            </div>

            {status && <p role="status">{status}</p>}

            {loading ? (
              <p role="status">{t('Loading deletion queue…', 'የስረዛ ወረፋ በመጫን ላይ…')}</p>
            ) : requests.length === 0 ? (
              <div className="callout">
                {t('No pending or historical deletion requests for this organization.', 'ለዚህ ድርጅት ምንም በመጠባበቅ ላይ ያለ ወይም ታሪካዊ የስረዛ ጥያቄ የለም።')}
              </div>
            ) : requests.map(req => (
              <article className="row-card" key={req.id}>
                <div className="row-card-head">
                  <strong>{am && req.recordAm ? req.recordAm : req.record}</strong>
                  <span className={req.status === 'restored' ? 'pill pill-accent' : 'pill'}>
                    {req.status === 'restored' ? t('Restored', 'ተመልሷል') : actionLabel(req.actionType)}
                  </span>
                </div>
                {req.windowNote && <p>{am && req.windowNoteAm ? req.windowNoteAm : req.windowNote}</p>}
                <p>{t('Affected records preview', 'የተጎዱ መዝገቦች ቅድመ እይታ')}: <strong>{req.affectedCount}</strong> · {req.category}</p>
                {req.recoverable && req.status !== 'restored' ? (
                  <div className="actions">
                    <button type="button" className="primary" disabled={saving} onClick={() => void restoreRecord(req.id)}>
                      <RotateCcw aria-hidden="true"/>{t('Restore recoverable record', 'ሊመለስ የሚችል መዝገብ መልስ')}
                    </button>
                  </div>
                ) : !req.recoverable && req.status !== 'restored' ? (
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
