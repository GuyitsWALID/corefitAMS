import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { motion } from 'motion/react'
import { Archive, Lock, Plus, RefreshCw, RotateCcw, ShieldAlert, ShieldCheck, Trash2, Unlock, X } from 'lucide-react'
import { humanizeError, humanizeSlug, statusLabel, tr } from './i18n'
import { isId, type WorkspaceAssignment } from './workspace'

interface RetentionPolicy {
  id: string
  rawCategory: string
  category: string
  categoryAm?: string
  retention: string
  retentionDays?: number
  respectsHold?: boolean
  description?: string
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
  holdActive: boolean
  holdReason: string
  windowNote: string
  windowNoteAm?: string
  affectedCount: number
  status: 'pending' | 'restored' | 'executed'
}

const RETENTION_CATEGORY_LABELS: Record<string, [string, string]> = {
  verified_id_evidence: ['Verified ID evidence', 'የተረጋገጠ የመታወቂያ ማስረጃ'],
  temp_export_files: ['Temporary export files', 'ጊዜያዊ የመላኪያ ፋይሎች'],
  expired_invitations: ['Expired invitations', 'ጊዜያቸው ያለፈ ግብዣዎች'],
  sync_receipts: ['Offline sync receipts', 'ከመስመር ውጭ የማመሳሰል ደረሰኞች'],
  soft_deleted_records: ['Soft-deleted records', 'ለጊዜው የተሰረዙ መዝገቦች'],
}

const TARGET_TABLE_OPTIONS: Array<{ value: string; en: string; am: string }> = [
  { value: 'athletes', en: 'Athlete profiles', am: 'የአትሌት መገለጫዎች' },
  { value: 'assessment_events', en: 'Assessment records', am: 'የምዘና መዝገቦች' },
  { value: 'evidence_files', en: 'Identification & consent files', am: 'የመታወቂያ እና የፈቃድ ፋይሎች' },
  { value: 'report_exports', en: 'Temporary report exports', am: 'ጊዜያዊ የሪፖርት መላኪያዎች' },
  { value: 'staff_invitations', en: 'Staff invitations', am: 'የሠራተኛ ግብዣዎች' },
]

const FALLBACK_CATEGORIES = [
  'soft_deleted_records',
  'verified_id_evidence',
  'temp_export_files',
  'expired_invitations',
  'sync_receipts',
] as const

function asString(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : v == null ? fallback : String(v)
}

function asNumber(v: unknown, fallback = 0): number {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : fallback
}

function formatCategoryLabel(raw: string, am: boolean, explicitAm?: string): string {
  if (am && explicitAm) return explicitAm
  const key = raw.trim().toLowerCase()
  const known = RETENTION_CATEGORY_LABELS[key]
  if (known) return am ? known[1] : known[0]
  if (raw.includes('_')) return humanizeSlug(raw, am)
  return raw
}

function formatTableLabel(raw: string, am: boolean): string {
  const match = TARGET_TABLE_OPTIONS.find(opt => opt.value === raw)
  if (match) return am ? match.am : match.en
  if (raw.includes('_')) return humanizeSlug(raw, am)
  return raw
}

function normalizePolicy(raw: Record<string, unknown>, idx: number): RetentionPolicy {
  const rawCategory = asString(raw.category ?? raw.category_name, 'soft_deleted_records')
  const days = typeof raw.retention_days === 'number' ? raw.retention_days : undefined
  return {
    id: asString(raw.policy_id ?? raw.id ?? rawCategory, `pol-${idx}`),
    rawCategory,
    category: rawCategory,
    categoryAm: raw.categoryAm ? asString(raw.categoryAm) : (raw.category_am ? asString(raw.category_am) : undefined),
    retention: asString(raw.retention ?? (days != null ? `${days} ${days === 1 ? 'day' : 'days'}` : '—')),
    retentionDays: days,
    respectsHold: typeof raw.respects_hold === 'boolean' ? raw.respects_hold : undefined,
    description: typeof raw.description === 'string' && raw.description.trim() ? raw.description.trim() : undefined,
    scope: asString(raw.scope, 'Organization'),
    reviewDate: asString(raw.reviewDate ?? raw.review_date, '—'),
  }
}

function normalizeRequest(raw: Record<string, unknown>, idx: number): DeletionRequest {
  const rawAction = asString(raw.action_type ?? raw.actionType ?? raw.category).toLowerCase()
  const actionType: DeletionRequest['actionType'] =
    rawAction.includes('anonym') ? 'anonymize'
      : rawAction.includes('permanent') || rawAction.includes('purge') ? 'permanent_delete'
        : 'archive'
  const rawStatus = asString(raw.status, 'pending').toLowerCase()
  const status: DeletionRequest['status'] =
    rawStatus === 'restored' || Boolean(raw.restored_at) ? 'restored'
      : rawStatus === 'executed' || rawStatus === 'purged' || Boolean(raw.purged_at) ? 'executed'
        : 'pending'
  const recoverable = typeof raw.recoverable === 'boolean'
    ? raw.recoverable
    : (actionType === 'archive' && status === 'pending' && !raw.purged_at)
  const targetTable = asString(raw.target_table)
  const targetId = asString(raw.target_id)
  return {
    id: asString(raw.queue_id ?? raw.id, `del-${idx}`),
    record: asString(raw.record ?? (targetTable ? `${formatTableLabel(targetTable, false)} · ${targetId.slice(0, 8)}` : 'Queued item')),
    recordAm: raw.recordAm ? asString(raw.recordAm) : (targetTable && !raw.record ? `${formatTableLabel(targetTable, true)} · ${targetId.slice(0, 8)}` : undefined),
    category: asString(raw.category, 'soft_deleted_records'),
    actionType,
    recoverable,
    holdActive: Boolean(raw.hold_active ?? raw.holdActive),
    holdReason: asString(raw.hold_reason ?? raw.holdReason),
    windowNote: asString(raw.windowNote ?? raw.window_note ?? (raw.purge_after ? `Scheduled purge after ${asString(raw.purge_after).slice(0, 10)}` : '')),
    windowNoteAm: raw.windowNoteAm ? asString(raw.windowNoteAm) : undefined,
    affectedCount: asNumber(raw.affectedCount ?? raw.affected_count, 1),
    status,
  }
}

export default function RetentionDeletion({ api, target, am }: { api?: SupabaseClient; target: WorkspaceAssignment; am: boolean }) {
  const t = tr(am)
  const [policies, setPolicies] = useState<RetentionPolicy[]>([])
  const [requests, setRequests] = useState<DeletionRequest[]>([])
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')
  const [reason, setReason] = useState('')
  const [status, setStatus] = useState('')

  // New deletion request modal state
  const dialogRef = useRef<HTMLDialogElement>(null)
  const [modalOpen, setModalOpen] = useState(false)
  const [modalCategory, setModalCategory] = useState<string>('soft_deleted_records')
  const [modalActionType, setModalActionType] = useState<DeletionRequest['actionType']>('archive')
  const [modalTargetTable, setModalTargetTable] = useState<string>('athletes')
  const [modalRecordRef, setModalRecordRef] = useState('')
  const [modalReason, setModalReason] = useState('')
  const [confirmIrreversible, setConfirmIrreversible] = useState(false)
  const [modalError, setModalError] = useState('')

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
          },
        }),
        api.rpc('retention_command', {
          payload: {
            operation: 'list_deletion_requests',
            organization_id: target.organization_id,
          },
        }),
      ])
      if (polRes.error) {
        setErrorMsg(humanizeError(polRes.error, am, t('Unable to load retention policies.', 'የማቆያ ፖሊሲዎችን መጫን አልተቻለም።')))
        setPolicies([])
      } else {
        const rawPols = Array.isArray((polRes.data as { policies?: unknown[] } | null)?.policies)
          ? (polRes.data as { policies: Record<string, unknown>[] }).policies
          : []
        setPolicies(rawPols.map(normalizePolicy))
      }

      if (reqRes.error) {
        setErrorMsg(prev => prev || humanizeError(reqRes.error, am, t('Unable to load deletion requests.', 'የስረዛ ጥያቄዎችን መጫን አልተቻለም።')))
        setRequests([])
      } else {
        const rawReqs = Array.isArray((reqRes.data as { requests?: unknown[] } | null)?.requests)
          ? (reqRes.data as { requests: Record<string, unknown>[] }).requests
          : []
        setRequests(rawReqs.map(normalizeRequest))
      }
    } catch (err) {
      setErrorMsg(humanizeError(err instanceof Error ? err.message : undefined, am, t('Unable to load retention records.', 'የማቆያ መዝገቦችን መጫን አልተቻለም።')))
    } finally {
      setLoading(false)
    }
  }, [api, target.organization_id, am])

  useEffect(() => {
    void loadRetention()
  }, [loadRetention])

  useEffect(() => {
    const el = dialogRef.current
    if (!el) return
    if (modalOpen) {
      if (!el.open) el.showModal()
    } else if (el.open) {
      el.close()
    }
  }, [modalOpen])

  const formatRetention = (rule: RetentionPolicy) => {
    if (rule.retentionDays != null && am) {
      return `${rule.retentionDays} ${rule.retentionDays === 1 ? 'ቀን' : 'ቀናት'}`
    }
    return rule.retention
  }

  const categoryChoices = useMemo(() => {
    if (policies.length > 0) {
      return policies.map(p => ({
        value: p.rawCategory,
        label: `${formatCategoryLabel(p.category, am, p.categoryAm)} (${p.retentionDays != null && am ? `${p.retentionDays} ${p.retentionDays === 1 ? 'ቀን' : 'ቀናት'}` : p.retention})`,
      }))
    }
    return FALLBACK_CATEGORIES.map(key => ({
      value: key,
      label: formatCategoryLabel(key, am),
    }))
  }, [policies, am])

  const pendingCount = useMemo(() => requests.filter(r => r.status === 'pending').length, [requests])
  const recoverableCount = useMemo(() => requests.filter(r => r.status === 'pending' && r.recoverable).length, [requests])
  const holdCount = useMemo(() => requests.filter(r => r.status === 'pending' && r.holdActive).length, [requests])

  function actionLabel(a: DeletionRequest['actionType']) {
    if (a === 'archive') return t('Archive (recoverable)', 'ማህደር (ሊመለስ የሚችል)')
    if (a === 'anonymize') return t('Anonymization (irreversible)', 'ስም አልባ ማድረግ (የማይመለስ)')
    return t('Permanent deletion (irreversible)', 'ቋሚ ስረዛ (የማይመለስ)')
  }

  function requestStatusText(s: DeletionRequest['status']) {
    if (s === 'restored') return t('Restored', 'ተመልሷል')
    if (s === 'executed') return t('Executed', 'ተፈጽሟል')
    return statusLabel('pending', am)
  }

  function openRequestModal() {
    setModalError('')
    setModalCategory(categoryChoices[0]?.value ?? 'soft_deleted_records')
    setModalActionType('archive')
    setModalTargetTable('athletes')
    setModalRecordRef('')
    setModalReason('')
    setConfirmIrreversible(false)
    setModalOpen(true)
  }

  function closeRequestModal() {
    if (saving) return
    setModalOpen(false)
    setModalError('')
  }

  async function handleScheduleDeletion(e: React.FormEvent) {
    e.preventDefault()
    setModalError('')
    const trimmedRef = modalRecordRef.trim()
    const trimmedReason = modalReason.trim()
    if (!trimmedRef) {
      setModalError(t('Enter a record reference or ID to schedule this request.', 'ይህን ጥያቄ ለመመደብ የመዝገብ ማጣቀሻ ወይም መለያ ያስገቡ።'))
      return
    }
    if (!trimmedReason) {
      setModalError(t('Enter a decision reason for the audit log.', 'ለኦዲት መዝገቡ የውሳኔ ምክንያት ያስገቡ።'))
      return
    }
    if (modalActionType !== 'archive' && !confirmIrreversible) {
      setModalError(t('Confirm that you understand this irreversible action cannot be undone.', 'ይህ የማይመለስ ተግባር ሊቀለበስ እንደማይችል እንደተረዱ ያረጋግጡ።'))
      return
    }
    if (!api) {
      setModalError(t('Sign in with an active workspace to schedule deletion requests.', 'የስረዛ ጥያቄዎችን ለመመደብ በንቁ የሥራ ቦታ ይግቡ።'))
      return
    }

    setSaving(true)
    setErrorMsg('')
    setStatus('')
    try {
      const targetId = isId(trimmedRef) ? trimmedRef : crypto.randomUUID()
      const { data, error } = await api.rpc('retention_command', {
        payload: {
          operation: 'schedule_deletion',
          organization_id: target.organization_id,
          category: modalCategory || 'soft_deleted_records',
          target_table: modalTargetTable,
          target_id: targetId,
          action_type: modalActionType,
          record: trimmedRef,
          decision_reason: trimmedReason,
          request_id: crypto.randomUUID(),
        },
      })
      if (error) {
        setModalError(humanizeError(error, am, t('Unable to schedule deletion request.', 'የስረዛ ጥያቄውን መመደብ አልተቻለም።')))
        return
      }
      const resObj = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>
      const queueId = asString(resObj.queue_id, crypto.randomUUID())
      const purgeAfter = asString(resObj.purge_after)
      const isArchive = modalActionType === 'archive'
      const newItem: DeletionRequest = {
        id: queueId,
        record: trimmedRef,
        category: modalCategory || 'soft_deleted_records',
        actionType: modalActionType,
        recoverable: isArchive,
        holdActive: false,
        holdReason: '',
        windowNote: isArchive
          ? (purgeAfter
            ? `Scheduled purge after ${purgeAfter.slice(0, 10)}`
            : 'Before expiry · Within category recovery window')
          : modalActionType === 'anonymize'
            ? 'Queued for anonymization · Aggregate metrics preserved without personal identity'
            : 'Queued for permanent deletion · Irreversible after execution',
        windowNoteAm: isArchive
          ? (purgeAfter
            ? `ከ ${purgeAfter.slice(0, 10)} በኋላ ቋሚ ስረዛ ተይዟል`
            : 'ጊዜው ከማለፉ በፊት · በምድብ ማገገሚያ ጊዜ ውስጥ')
          : modalActionType === 'anonymize'
            ? 'ስም አልባ ለማድረግ በወረፋ ላይ · አጠቃላይ ስታቲስቲክስ ይጠበቃል'
            : 'ለቋሚ ስረዛ በወረፋ ላይ · ከተፈጸመ በኋላ አይመለስም',
        affectedCount: 1,
        status: 'pending',
      }
      setRequests(prev => [newItem, ...prev])
      setModalOpen(false)
      setStatus(t('Deletion request scheduled and logged in the audit trail.', 'የስረዛ ጥያቄው ተመድቦ በኦዲት መዝገብ ውስጥ ተመዝግቧል።'))
    } catch (err) {
      setModalError(humanizeError(err instanceof Error ? err.message : undefined, am, t('Unable to schedule deletion request.', 'የስረዛ ጥያቄውን መመደብ አልተቻለም።')))
    } finally {
      setSaving(false)
    }
  }

  async function restoreRecord(id: string) {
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
        },
      })
      if (error) {
        setErrorMsg(humanizeError(error, am, t('Unable to restore record.', 'መዝገቡን መመለስ አልተቻለም።')))
        return
      }
      setRequests(list => list.map(r => r.id !== id ? r : { ...r, status: 'restored', recoverable: false, holdActive: false }))
      setReason('')
      setStatus(t('Recoverable record restored before expiry with decision reason logged.', 'ሊመለስ የሚችል መዝገብ ጊዜው ከማለፉ በፊት ከውሳኔ ምክንያት ጋር ተመልሷል።'))
    } catch (err) {
      setErrorMsg(humanizeError(err instanceof Error ? err.message : undefined, am, t('Unable to restore record.', 'መዝገቡን መመለስ አልተቻለም።')))
    } finally {
      setSaving(false)
    }
  }

  async function toggleLegalHold(req: DeletionRequest) {
    const nextHold = !req.holdActive
    if (nextHold && !reason.trim()) {
      setStatus(t('Enter a decision reason before placing a legal hold.', 'የሕግ እገዳ ከማስቀመጥዎ በፊት የውሳኔ ምክንያት ያስገቡ።'))
      return
    }
    if (!api) {
      setErrorMsg(t('Sign in with an active workspace to update legal holds.', 'የሕግ እገዳዎችን ለማዘመን በንቁ የሥራ ቦታ ይግቡ።'))
      return
    }
    setSaving(true)
    setErrorMsg('')
    setStatus('')
    try {
      const { error } = await api.rpc('retention_command', {
        payload: {
          operation: 'set_legal_hold',
          organization_id: target.organization_id,
          queue_id: req.id,
          hold_active: nextHold,
          hold_reason: nextHold ? reason.trim() : null,
        },
      })
      if (error) {
        setErrorMsg(humanizeError(error, am, t('Unable to update legal hold.', 'የሕግ እገዳውን ማዘመን አልተቻለም።')))
        return
      }
      setRequests(list => list.map(r => r.id !== req.id ? r : {
        ...r,
        holdActive: nextHold,
        holdReason: nextHold ? reason.trim() : '',
      }))
      if (nextHold) setReason('')
      setStatus(nextHold
        ? t('Legal hold placed on queued deletion request.', 'በስረዛ ወረፋው ላይ የሕግ እገዳ ተቀምጧል።')
        : t('Legal hold released from queued deletion request.', 'ከስረዛ ወረፋው ላይ የሕግ እገዳው ተነስቷል።'))
    } catch (err) {
      setErrorMsg(humanizeError(err instanceof Error ? err.message : undefined, am, t('Unable to update legal hold.', 'የሕግ እገዳውን ማዘመን አልተቻለም።')))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="stack-col">
      {errorMsg && (
        <div className="callout" role="alert" style={{ marginTop: 0 }}>
          <span>{errorMsg}</span>
          <div className="actions" style={{ marginTop: '0.5rem' }}>
            <button type="button" className="secondary" onClick={() => void loadRetention()}>
              <RefreshCw aria-hidden="true" />{t('Retry', 'እንደገና ሞክር')}
            </button>
          </div>
        </div>
      )}

      <div className="kpi-strip" style={{ marginBottom: 0 }}>
        <div className="kpi-tile">
          <span>{t('Category rules', 'የምድብ ሕጎች')}</span>
          <strong>{policies.length}</strong>
        </div>
        <div className="kpi-tile">
          <span>{t('Pending requests', 'በመጠባበቅ ላይ')}</span>
          <strong>{pendingCount}</strong>
        </div>
        <div className="kpi-tile">
          <span>{t('Recoverable now', 'ሊመለሱ የሚችሉ')}</span>
          <strong>{recoverableCount}</strong>
        </div>
        <div className="kpi-tile">
          <span>{t('Active legal holds', 'ንቁ የሕግ እገዳዎች')}</span>
          <strong>{holdCount}</strong>
        </div>
      </div>

      <section className="panel" style={{ marginTop: 0 }}>
        <div className="row-card-head">
          <h2><ShieldCheck aria-hidden="true" />{t('Category retention rules', 'የምድብ ማቆያ ሕጎች')}</h2>
          <div className="actions" style={{ marginTop: 0 }}>
            <span className="pill">{target.organization_name}</span>
            <button type="button" className="secondary" disabled={loading || saving} onClick={() => void loadRetention()}>
              <RefreshCw aria-hidden="true" />{t('Refresh', 'አድስ')}
            </button>
          </div>
        </div>
        <p>
          {t(
            'Organizations see only permitted settings and their own records. Archive, anonymization and permanent deletion are handled distinctly.',
            'ድርጅቶች የተፈቀዱ ቅንብሮችን እና የራሳቸውን መዝገቦች ብቻ ይመለከታሉ። ማህደር፣ ስም አልባ ማድረግ እና ቋሚ ስረዛ በተለያየ መንገድ ይያዛሉ።'
          )}
        </p>

        {loading ? (
          <p role="status">{t('Loading retention rules…', 'የማቆያ ሕጎች በመጫን ላይ…')}</p>
        ) : policies.length === 0 ? (
          <div className="callout">
            {t('No retention rules returned for this scope yet.', 'ለዚህ ወሰን እስካሁን ምንም የማቆያ ሕግ አልተመለሰም።')}
          </div>
        ) : (
          <div className="chart-list">
            {policies.map(rule => (
              <div className="row-card" key={rule.id} style={{ marginTop: 0 }}>
                <div className="row-card-head">
                  <strong>{formatCategoryLabel(rule.category, am, rule.categoryAm)}</strong>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.375rem' }}>
                    <span className="pill pill-accent">{formatRetention(rule)}</span>
                    {rule.respectsHold !== undefined && (
                      <span className="pill">
                        {rule.respectsHold
                          ? t('Legal hold supported', 'የሕግ እገዳ ይደገፋል')
                          : t('Auto-expiring', 'በራስ-ሰር ያልፋል')}
                      </span>
                    )}
                  </div>
                </div>
                {rule.description && <p>{rule.description}</p>}
                <p>
                  {t('Scope', 'ወሰን')}: {rule.scope} · {t('Next review', 'ቀጣይ ግምገማ')}: {rule.reviewDate}
                </p>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="panel" style={{ marginTop: 0 }}>
        <div className="row-card-head">
          <h2><Archive aria-hidden="true" />{t('Deletion requests & recovery', 'የስረዛ ጥያቄዎች እና ማገገሚያ')}</h2>
          <div className="actions" style={{ marginTop: 0 }}>
            <span className="pill"><ShieldCheck aria-hidden="true" style={{ width: 13, height: 13 }} />{t('Audit logged', 'በኦዲት የተመዘገበ')}</span>
            <button type="button" className="primary" disabled={saving} onClick={openRequestModal}>
              <Plus aria-hidden="true" />{t('New deletion request', 'አዲስ የስረዛ ጥያቄ')}
            </button>
          </div>
        </div>

        <div className="setup-step">
          <label style={{ marginTop: 0 }}>
            {t('Decision reason (required for recovery actions)', 'የውሳኔ ምክንያት (ለማገገሚያ ተግባራት ያስፈልጋል)')}
            <input
              value={reason}
              onChange={e => setReason(e.target.value)}
              placeholder={t('Enter decision reason for recovery audit log', 'ለማገገሚያ ኦዲት መዝገብ የውሳኔ ምክንያት ያስገቡ')}
            />
          </label>
          <p style={{ marginBottom: 0 }}>
            {t(
              'Used when restoring a recoverable record before expiry or placing a legal hold.',
              'ሊመለስ የሚችል መዝገብ ጊዜው ከማለፉ በፊት ሲመለስ ወይም የሕግ እገዳ ሲቀመጥ ይመዘገባል።'
            )}
          </p>
        </div>

        {status && <p role="status">{status}</p>}

        {loading ? (
          <p role="status">{t('Loading deletion queue…', 'የስረዛ ወረፋ በመጫን ላይ…')}</p>
        ) : requests.length === 0 ? (
          <div className="callout">
            {t('No pending or historical deletion requests for this organization.', 'ለዚህ ድርጅት ምንም በመጠባበቅ ላይ ያለ ወይም ታሪካዊ የስረዛ ጥያቄ የለም።')}
          </div>
        ) : (
          <div className="chart-list">
            {requests.map(req => (
              <article className="row-card" key={req.id} style={{ marginTop: 0 }}>
                <div className="row-card-head">
                  <strong>{am && req.recordAm ? req.recordAm : req.record}</strong>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.375rem' }}>
                    {req.status === 'restored' ? (
                      <span className="pill pill-accent">{t('Restored', 'ተመልሷል')}</span>
                    ) : (
                      <>
                        <span className={req.status === 'pending' ? 'pill pill-accent' : 'pill'}>
                          {requestStatusText(req.status)}
                        </span>
                        <span className="pill">{actionLabel(req.actionType)}</span>
                      </>
                    )}
                    {req.holdActive && req.status === 'pending' && (
                      <span className="pill pill-accent">
                        <Lock aria-hidden="true" style={{ width: 13, height: 13 }} />{t('Legal hold active', 'የሕግ እገዳ ንቁ')}
                      </span>
                    )}
                  </div>
                </div>

                {req.windowNote && <p>{am && req.windowNoteAm ? req.windowNoteAm : req.windowNote}</p>}
                {req.holdActive && req.holdReason && (
                  <p>{t('Hold reason', 'የእገዳ ምክንያት')}: {req.holdReason}</p>
                )}
                <p>
                  {t('Affected records preview', 'የተጎዱ መዝገቦች ቅድመ እይታ')}: <strong>{req.affectedCount}</strong> · {formatCategoryLabel(req.category, am)}
                </p>

                {req.status === 'pending' && (
                  <div className="actions">
                    {req.recoverable && (
                      <button type="button" className="primary" disabled={saving} onClick={() => void restoreRecord(req.id)}>
                        <RotateCcw aria-hidden="true" />{t('Restore recoverable record', 'ሊመለስ የሚችል መዝገብ መልስ')}
                      </button>
                    )}
                    <button type="button" className="secondary" disabled={saving} onClick={() => void toggleLegalHold(req)}>
                      {req.holdActive ? (
                        <><Unlock aria-hidden="true" />{t('Release legal hold', 'የሕግ እገዳ አንሳ')}</>
                      ) : (
                        <><Lock aria-hidden="true" />{t('Place legal hold', 'የሕግ እገዳ አስቀምጥ')}</>
                      )}
                    </button>
                  </div>
                )}

                {!req.recoverable && req.status !== 'restored' && (
                  <div className="callout">
                    {req.actionType === 'permanent_delete' ? <Trash2 aria-hidden="true" /> : <ShieldAlert aria-hidden="true" />}
                    {' '}{t('Restoration unavailable — irreversible or past recovery expiry.', 'መመለስ አይቻልም — የማይመለስ ወይም የማገገሚያ ጊዜው ያለፈበት።')}
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </section>

      <dialog
        ref={dialogRef}
        className="modal-dialog"
        aria-labelledby="new-deletion-request-title"
        onCancel={e => { e.preventDefault(); closeRequestModal() }}
        onClick={e => { if (e.target === dialogRef.current) closeRequestModal() }}
        style={{ width: 'min(calc(100vw - 1.5rem), 540px)' }}
      >
        {modalOpen && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ type: 'spring', bounce: 0, duration: 0.24 }}
          >
            <div className="admin-gate-head" style={{ marginBottom: '0.75rem' }}>
              <h2 id="new-deletion-request-title">{t('New deletion request', 'አዲስ የስረዛ ጥያቄ')}</h2>
              <button
                type="button"
                className="admin-gate-close"
                aria-label={t('Close', 'ዝጋ')}
                disabled={saving}
                onClick={closeRequestModal}
              >
                <X aria-hidden="true" />
              </button>
            </div>
            <p style={{ marginTop: 0 }}>
              {t(
                'Schedule an archive, anonymization, or permanent deletion item under your organization retention policy.',
                'በድርጅትዎ የማቆያ ፖሊሲ መሠረት የማህደር፣ ስም አልባ ማድረግ ወይም ቋሚ ስረዛ ጥያቄ ይመድቡ።'
              )}
            </p>

            <form onSubmit={e => void handleScheduleDeletion(e)}>
              <div className="org-grid">
                <label>
                  {t('Retention category', 'የማቆያ ምድብ')}
                  <select
                    value={modalCategory}
                    disabled={saving}
                    onChange={e => setModalCategory(e.target.value)}
                  >
                    {categoryChoices.map(opt => (
                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                  </select>
                </label>

                <label>
                  {t('Action type', 'የተግባር ዓይነት')}
                  <select
                    value={modalActionType}
                    disabled={saving}
                    onChange={e => {
                      setModalActionType(e.target.value as DeletionRequest['actionType'])
                      setConfirmIrreversible(false)
                    }}
                  >
                    <option value="archive">{t('Archive (recoverable)', 'ማህደር (ሊመለስ የሚችል)')}</option>
                    <option value="anonymize">{t('Anonymization (irreversible)', 'ስም አልባ ማድረግ (የማይመለስ)')}</option>
                    <option value="permanent_delete">{t('Permanent deletion (irreversible)', 'ቋሚ ስረዛ (የማይመለስ)')}</option>
                  </select>
                </label>
              </div>

              <label>
                {t('Record group', 'የመዝገብ ቡድን')}
                <select
                  value={modalTargetTable}
                  disabled={saving}
                  onChange={e => setModalTargetTable(e.target.value)}
                >
                  {TARGET_TABLE_OPTIONS.map(opt => (
                    <option key={opt.value} value={opt.value}>{am ? opt.am : opt.en}</option>
                  ))}
                </select>
              </label>

              <label>
                {t('Record reference or ID', 'የመዝገብ ማጣቀሻ ወይም መለያ')}
                <input
                  required
                  disabled={saving}
                  value={modalRecordRef}
                  onChange={e => setModalRecordRef(e.target.value)}
                  placeholder={t('e.g. Archived athlete profile or record UUID', 'ለምሳሌ የተቀመጠ የአትሌት መገለጫ ወይም መለያ')}
                />
              </label>

              <label>
                {t('Decision reason', 'የውሳኔ ምክንያት')}
                <input
                  required
                  disabled={saving}
                  value={modalReason}
                  onChange={e => setModalReason(e.target.value)}
                  placeholder={t('Reason logged in the retention audit trail', 'በማቆያ ኦዲት መዝገብ የሚመዘገብ ምክንያት')}
                />
              </label>

              {modalActionType === 'archive' ? (
                <div className="callout">
                  <Archive aria-hidden="true" />
                  {t(
                    'Archived items remain recoverable until their retention window expires or a legal hold is released.',
                    'በማህደር የተቀመጡ መዝገቦች የማቆያ ጊዜያቸው እስኪያልፍ ድረስ ሊመለሱ ይችላሉ።'
                  )}
                </div>
              ) : (
                <label className="check-row" style={{ marginTop: '0.875rem' }}>
                  <input
                    type="checkbox"
                    checked={confirmIrreversible}
                    disabled={saving}
                    onChange={e => setConfirmIrreversible(e.target.checked)}
                  />
                  <span>
                    {t(
                      'I understand this irreversible action cannot be undone once executed.',
                      'ይህ የማይመለስ ተግባር ከተፈጸመ በኋላ ሊቀለበስ እንደማይችል ተረድቻለሁ።'
                    )}
                  </span>
                </label>
              )}

              {modalError && <p role="alert" style={{ marginTop: '0.75rem' }}>{modalError}</p>}

              <div className="actions" style={{ justifyContent: 'flex-end', marginTop: '1rem' }}>
                <button type="button" className="secondary" disabled={saving} onClick={closeRequestModal}>
                  {t('Cancel', 'ሰርዝ')}
                </button>
                <button type="submit" className="primary" disabled={saving}>
                  {t('Schedule deletion request', 'የስረዛ ጥያቄ መድብ')}
                </button>
              </div>
            </form>
          </motion.div>
        )}
      </dialog>
    </div>
  )
}
