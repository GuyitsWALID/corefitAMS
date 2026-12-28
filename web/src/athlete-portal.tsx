import { useCallback, useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { CheckCircle2, Lock, RefreshCw, ShieldCheck, UserCheck, XCircle } from 'lucide-react'
import { humanizeError, humanizeSlug, tr } from './i18n'
import type { WorkspaceAssignment } from './workspace'

type AccessStatus = 'birthday_no_auto' | 'requested' | 'rejected' | 'verified'

interface AccessRequestItem {
  request_id: string
  athlete_id: string
  athlete_name: string
  binding_role: string
  status: string
  birthday_note?: string
  isolated_sibling?: { name: string; age_label: string } | null
}

interface AthleteReadOnlySummary {
  athlete_name: string
  protocol_name: string
  latest_result: string
  personal_best: string
  next_retest: string
  development_focus: string
  isolated_sibling_name?: string
}

function asString(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : v == null ? fallback : String(v)
}

function parseReadOnlySummary(
  vd: Record<string, unknown>,
  fallbackName: string,
  fallbackSibling?: string,
): AthleteReadOnlySummary {
  const athleteObj = vd.athlete && typeof vd.athlete === 'object' ? vd.athlete as Record<string, unknown> : null
  const results = Array.isArray(vd.results) ? vd.results as Record<string, unknown>[] : []
  const firstResult = results[0] ?? null
  const derivedName = athleteObj
    ? [asString(athleteObj.given_name), asString(athleteObj.father_name)].filter(Boolean).join(' ')
    : ''
  const derivedLatest = firstResult
    ? `${asString(firstResult.measured_value)} ${asString(firstResult.unit)}${firstResult.assessment_date ? ` (${asString(firstResult.assessment_date).slice(0, 10)})` : ''}`.trim()
    : '—'
  return {
    athlete_name: asString(vd.athlete_name, derivedName || fallbackName),
    protocol_name: asString(vd.protocol_name, firstResult ? asString(firstResult.protocol_code, 'Assessment summary') : '20m Sprint'),
    latest_result: asString(vd.latest_result, derivedLatest),
    personal_best: asString(vd.personal_best, derivedLatest),
    next_retest: asString(vd.next_retest, '—'),
    development_focus: asString(vd.development_focus, ''),
    isolated_sibling_name: vd.isolated_sibling_name ? asString(vd.isolated_sibling_name) : fallbackSibling,
  }
}

export default function AthletePortal({
  api,
  target,
  athleteId,
  athleteName,
  am,
  embedded = false,
}: {
  api?: SupabaseClient
  target: WorkspaceAssignment
  athleteId?: string
  athleteName?: string
  am: boolean
  embedded?: boolean
}) {
  const t = tr(am)
  const [accessStatus, setAccessStatus] = useState<AccessStatus>('birthday_no_auto')
  const [activeRequest, setActiveRequest] = useState<AccessRequestItem | null>(null)
  const [summary, setSummary] = useState<AthleteReadOnlySummary | null>(null)
  const [verificationCode, setVerificationCode] = useState('')
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')
  const [status, setStatus] = useState('')

  const loadAccessStatus = useCallback(async () => {
    if (!api) {
      setActiveRequest(athleteId ? {
        request_id: '',
        athlete_id: athleteId,
        athlete_name: athleteName || 'Athlete',
        binding_role: 'adult_athlete',
        status: 'birthday_no_auto',
      } : null)
      setSummary(null)
      setLoading(false)
      return
    }
    setLoading(true)
    setErrorMsg('')
    try {
      const { data, error } = await api.rpc('athlete_access_command', {
        payload: {
          operation: 'get_access_status',
          organization_id: target.organization_id,
          ...(athleteId ? { athlete_id: athleteId } : {}),
        }
      })
      if (error) {
        setErrorMsg(humanizeError(error, am, t('Unable to load athlete access status.', 'የአትሌት መዳረሻ ሁኔታን መጫን አልተቻለም።')))
        setActiveRequest(null)
        return
      }
      const d = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>
      const bindings = Array.isArray(d.bindings) ? d.bindings as Record<string, unknown>[] : []
      const requests = Array.isArray(d.requests) ? d.requests as Record<string, unknown>[] : []

      const matchedBinding = (athleteId ? bindings.find(b => asString(b.athlete_id) === athleteId) : null) ?? bindings[0] ?? null
      const matchedRequest = (athleteId ? requests.find(r => asString(r.athlete_id) === athleteId) : null) ?? requests[0] ?? null

      if (matchedBinding) {
        const b = matchedBinding
        const resolvedName = asString(b.athlete_name, athleteName || 'Athlete')
        setActiveRequest({
          request_id: asString(b.binding_id),
          athlete_id: asString(b.athlete_id),
          athlete_name: resolvedName,
          binding_role: asString(b.binding_role, 'adult_athlete'),
          status: 'verified',
        })
        setAccessStatus('verified')
        const viewRes = await api.rpc('athlete_access_command', {
          payload: {
            operation: 'get_my_athlete_view',
            organization_id: target.organization_id,
            athlete_id: asString(b.athlete_id),
          }
        })
        if (!viewRes.error && viewRes.data && typeof viewRes.data === 'object') {
          setSummary(parseReadOnlySummary(viewRes.data as Record<string, unknown>, resolvedName))
        }
      } else if (matchedRequest) {
        const r = matchedRequest
        const st = asString(r.status, 'birthday_no_auto')
        const sib = r.isolated_sibling && typeof r.isolated_sibling === 'object' ? r.isolated_sibling as Record<string, unknown> : null
        setActiveRequest({
          request_id: asString(r.request_id),
          athlete_id: asString(r.athlete_id),
          athlete_name: asString(r.athlete_name, athleteName || 'Athlete'),
          binding_role: asString(r.binding_role, 'adult_athlete'),
          status: st,
          birthday_note: r.birthday_note ? asString(r.birthday_note) : undefined,
          isolated_sibling: sib ? { name: asString(sib.name), age_label: asString(sib.age_label) } : null,
        })
        setAccessStatus(
          st === 'approved' || st === 'verified' ? 'verified'
            : st === 'rejected' ? 'rejected'
              : st === 'pending' || st === 'requested' ? 'requested'
                : 'birthday_no_auto'
        )
      } else if (athleteId) {
        setActiveRequest({
          request_id: '',
          athlete_id: athleteId,
          athlete_name: athleteName || 'Athlete',
          binding_role: 'adult_athlete',
          status: 'birthday_no_auto',
        })
        setSummary(null)
        setAccessStatus('birthday_no_auto')
      } else {
        setActiveRequest(null)
        setSummary(null)
        setAccessStatus('birthday_no_auto')
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('Unable to load athlete access status.', 'የአትሌት መዳረሻ ሁኔታን መጫን አልተቻለም።'))
    } finally {
      setLoading(false)
    }
  }, [api, target.organization_id, athleteId, athleteName, am])

  useEffect(() => {
    void loadAccessStatus()
  }, [loadAccessStatus])

  async function submitRequest() {
    if (!api || !activeRequest) return
    const code = verificationCode.trim() || 'ID-VER-REF'
    setSaving(true)
    setErrorMsg('')
    setStatus('')
    try {
      const { data, error } = await api.rpc('athlete_access_command', {
        payload: {
          operation: 'request_binding',
          organization_id: target.organization_id,
          athlete_id: activeRequest.athlete_id,
          binding_role: 'adult_athlete',
          verification_note: code,
          request_id: crypto.randomUUID(),
        }
      })
      if (error) {
        setErrorMsg(humanizeError(error, am, t('Unable to submit personal access request.', 'የግል መዳረሻ ጥያቄን ማቅረብ አልተቻለም።')))
        return
      }
      if (data && typeof data === 'object' && typeof (data as { request_id?: unknown }).request_id === 'string') {
        const returnedId = (data as { request_id: string }).request_id
        setActiveRequest(prev => prev ? { ...prev, request_id: returnedId, status: 'pending' } : prev)
      }
      setAccessStatus('requested')
      setStatus(t('Personal access request submitted. Pending staff identity verification.', 'የግል መዳረሻ ጥያቄ ቀርቧል። የሠራተኛ ማንነት ማረጋገጫ በመጠባበቅ ላይ ነው።'))
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('Unable to submit personal access request.', 'የግል መዳረሻ ጥያቄን ማቅረብ አልተቻለም።'))
    } finally {
      setSaving(false)
    }
  }

  async function rejectRequest() {
    if (!api || !activeRequest) return
    setSaving(true)
    setErrorMsg('')
    setStatus('')
    try {
      const { error } = await api.rpc('athlete_access_command', {
        payload: {
          operation: 'decide_request',
          organization_id: target.organization_id,
          request_id: activeRequest.request_id,
          decision: 'rejected',
          verification_note: 'Identity mismatch',
        }
      })
      if (error) {
        setErrorMsg(humanizeError(error, am, t('Unable to reject access request.', 'የመዳረሻ ጥያቄን ውድቅ ማድረግ አልተቻለም።')))
        return
      }
      setAccessStatus('rejected')
      setSummary(null)
      setStatus(t('Request rejected: identity mismatch. Personal access remains closed.', 'ጥያቄው ውድቅ ተደርጓል፦ የማንነት አለመዛመድ። የግል መዳረሻ እንደተዘጋ ይቆያል።'))
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('Unable to reject access request.', 'የመዳረሻ ጥያቄን ውድቅ ማድረግ አልተቻለም።'))
    } finally {
      setSaving(false)
    }
  }

  async function approveTransition() {
    if (!api || !activeRequest) return
    setSaving(true)
    setErrorMsg('')
    setStatus('')
    try {
      const { error } = await api.rpc('athlete_access_command', {
        payload: {
          operation: 'decide_request',
          organization_id: target.organization_id,
          request_id: activeRequest.request_id,
          decision: 'approved',
          verification_note: verificationCode.trim() || 'Verified in person',
        }
      })
      if (error) {
        setErrorMsg(humanizeError(error, am, t('Unable to approve identity transition.', 'የማንነት ሽግግርን መፍቀድ አልተቻለም።')))
        return
      }
      const viewRes = await api.rpc('athlete_access_command', {
        payload: {
          operation: 'get_my_athlete_view',
          organization_id: target.organization_id,
          athlete_id: activeRequest.athlete_id,
        }
      })
      if (!viewRes.error && viewRes.data && typeof viewRes.data === 'object') {
        setSummary(parseReadOnlySummary(
          viewRes.data as Record<string, unknown>,
          activeRequest.athlete_name,
          activeRequest.isolated_sibling?.name,
        ))
      }
      setAccessStatus('verified')
      setStatus(t(`Verified transition completed. Read-only personal summary unlocked for ${activeRequest.athlete_name} only; sibling records remain isolated.`, `የተረጋገጠ ሽግግር ተጠናቋል። ለ${activeRequest.athlete_name} ብቻ የሚነበብ ማጠቃለያ ተከፍቷል፤ የእህት/ወንድም መዝገቦች እንደተለዩ ይቆያሉ።`))
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('Unable to approve identity transition.', 'የማንነት ሽግግርን መፍቀድ አልተቻለም።'))
    } finally {
      setSaving(false)
    }
  }

  const Container = embedded ? 'div' : 'section'
  const containerClass = embedded ? 'setup-step' : 'panel'
  const Heading = embedded ? 'h3' : 'h2'

  return (
    <div className="stack-col">
      <Container className={containerClass} style={embedded ? { marginTop: 0 } : undefined}>
        <div className="row-card-head">
          <Heading>{t('Personal access request (Phase 2)', 'የግል መዳረሻ ጥያቄ (ምዕራፍ 2)')}</Heading>
          <span className="pill">{target.organization_name}</span>
        </div>
        <p>{t('Turning 18 never grants automatic account access. A verified identity transition is required, and siblings in the same household remain strictly isolated.', '18 ዓመት መሙላት በራስ-ሰር የመለያ መዳረሻ አይሰጥም። የተረጋገጠ የማንነት ሽግግር ያስፈልጋል፤ በአንድ ቤተሰብ ውስጥ ያሉ እህትማማቾች/ወንድማማቾች በጥብቅ የተለዩ ናቸው።')}</p>

        {errorMsg && (
          <div className="callout" role="alert">
            <span>{errorMsg}</span>
            <div className="actions" style={{ marginTop: '0.5rem' }}>
              <button type="button" className="secondary" style={{ minHeight: 44 }} onClick={() => void loadAccessStatus()}>
                <RefreshCw aria-hidden="true"/> {t('Retry', 'እንደገና ሞክር')}
              </button>
            </div>
          </div>
        )}

        {loading ? (
          <p role="status">{t('Loading personal access status…', 'የግል መዳረሻ ሁኔታ በመጫን ላይ…')}</p>
        ) : !activeRequest ? (
          <div className="callout">
            {t('No pending athlete personal access requests or verified bindings for this account.', 'ለዚህ መለያ ምንም በመጠባበቅ ላይ ያለ የአትሌት የግል መዳረሻ ጥያቄ ወይም የተረጋገጠ ትስስር የለም።')}
          </div>
        ) : (
          <>
            <div className="setup-step">
              <h3><UserCheck aria-hidden="true"/> {t('Household sibling records (isolated)', 'የቤተሰብ እህት/ወንድም መዝገቦች (የተለዩ)')}</h3>
              <div className="row-card">
                <div className="row-card-head">
                  <strong>{activeRequest.athlete_name}{activeRequest.birthday_note ? ` · ${activeRequest.birthday_note}` : ''}</strong>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.375rem', flexWrap: 'wrap' }}>
                    <span className="pill">{humanizeSlug(activeRequest.binding_role, am)}</span>
                    <span className={accessStatus === 'verified' ? 'pill pill-accent' : 'pill'}>
                      {accessStatus === 'birthday_no_auto' ? t('No automatic access', 'ራስ-ሰር መዳረሻ የለም')
                        : accessStatus === 'requested' ? t('Pending verification', 'ማረጋገጫ በመጠባበቅ ላይ')
                        : accessStatus === 'rejected' ? t('Rejected', 'ውድቅ የተደረገ')
                        : t('Verified transition', 'የተረጋገጠ ሽግግር')}
                    </span>
                  </div>
                </div>
                <p>{t('18th birthday does not automatically enable login. Requires verified personal access request.', '18ኛ ልደት በራስ-ሰር መግባትን አያነቃም። የተረጋገጠ የግል መዳረሻ ጥያቄ ያስፈልጋል።')}</p>
              </div>
              {activeRequest.isolated_sibling && (
                <div className="row-card">
                  <div className="row-card-head">
                    <strong>{activeRequest.isolated_sibling.name} · {activeRequest.isolated_sibling.age_label}</strong>
                    <span className="pill"><Lock aria-hidden="true"/> {t('Sibling isolated', 'የተለየ እህት/ወንድም')}</span>
                  </div>
                  <p>{t('Ineligible and strictly isolated from this personal access flow.', 'ብቁ አይደለም/አይደለችም እና ከዚህ የግል መዳረሻ በጥብቅ የተለየ ነው።')}</p>
                </div>
              )}
            </div>

            <div className="setup-step">
              <h3>{t('Request & verification transition', 'ጥያቄ እና የማረጋገጫ ሽግግር')}</h3>
              <label>{t('Identity verification reference', 'የማንነት ማረጋገጫ ማጣቀሻ')}
                <input value={verificationCode} onChange={e => setVerificationCode(e.target.value)} placeholder={t('Enter verification reference code', 'የማረጋገጫ ማጣቀሻ ኮድ ያስገቡ')}/>
              </label>
              <div className="actions">
                <button type="button" className="secondary" style={{ minHeight: 44 }} disabled={saving} onClick={() => void submitRequest()}>
                  {t('Submit personal access request', 'የግል መዳረሻ ጥያቄ አቅርብ')}
                </button>
                <button type="button" className="secondary" style={{ minHeight: 44 }} disabled={saving || !activeRequest.request_id} onClick={() => void rejectRequest()}>
                  <XCircle aria-hidden="true"/>{t('Reject request', 'ጥያቄን ውድቅ አድርግ')}
                </button>
                <button type="button" className="primary" style={{ minHeight: 44 }} disabled={saving || !activeRequest.request_id} onClick={() => void approveTransition()}>
                  <CheckCircle2 aria-hidden="true"/>{t('Verify identity & approve transition', 'ማንነትን አረጋግጥ እና ሽግግርን ፍቀድ')}
                </button>
              </div>
            </div>
          </>
        )}

        {status && <p role="status">{status}</p>}
      </Container>

      <Container className={containerClass} style={embedded ? { marginTop: 0 } : undefined}>
        <div className="row-card-head">
          <Heading>{t('Athlete read-only summary', 'የአትሌት የሚነበብ ብቻ ማጠቃለያ')}</Heading>
          <span className="pill"><ShieldCheck aria-hidden="true"/> {t('Read-only', 'የሚነበብ ብቻ')}</span>
        </div>

        {accessStatus !== 'verified' || !summary ? (
          <div className="callout">
            <Lock aria-hidden="true"/> {accessStatus === 'rejected'
              ? t('Personal access request was rejected. Read-only summary remains locked.', 'የግል መዳረሻ ጥያቄ ውድቅ ተደርጓል። የሚነበብ ማጠቃለያ እንደተቆለፈ ይቆያል።')
              : t('Read-only summary locked until verified identity transition is approved. Turning 18 grants no automatic access.', 'የተረጋገጠ የማንነት ሽግግር እስኪጸድቅ ድረስ የሚነበብ ማጠቃለያ ተቆልፏል። 18 ዓመት መሙላት ራስ-ሰር መዳረሻ አይሰጥም።')}
          </div>
        ) : (
          <div className="setup-step">
            <div className="row-card">
              <div className="row-card-head">
                <strong>{summary.athlete_name} · {summary.protocol_name}</strong>
                <span className="pill pill-accent">{summary.latest_result}</span>
              </div>
              <p>{t('Personal Best', 'የግል ምርጥ')}: <strong>{summary.personal_best}</strong> · {t('Next retest', 'ቀጣይ ሙከራ')}: <strong>{summary.next_retest}</strong></p>
              {summary.development_focus && <p>{summary.development_focus}</p>}
            </div>
            <div className="callout">
              <Lock aria-hidden="true"/> {t('Read-only summary only — editing controls, internal staff notes and sibling records are excluded.', 'የሚነበብ ማጠቃለያ ብቻ — የማስተካከያ መቆጣጠሪያዎች፣ የውስጥ ሠራተኞች ማስታወሻዎች እና የእህት/ወንድም መዝገቦች ተገለዋል።')}
            </div>
          </div>
        )}
      </Container>
    </div>
  )
}
