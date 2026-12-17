import { useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { CheckCircle2, Lock, ShieldCheck, UserCheck, XCircle } from 'lucide-react'
import { tr } from './i18n'
import type { WorkspaceAssignment } from './workspace'

type AccessStatus = 'birthday_no_auto' | 'requested' | 'rejected' | 'verified'

export default function AthletePortal({ api, target, am }: { api?: SupabaseClient; target: WorkspaceAssignment; am: boolean }) {
  const t = tr(am)
  const [accessStatus, setAccessStatus] = useState<AccessStatus>('birthday_no_auto')
  const [verificationCode, setVerificationCode] = useState('ID-VER-2026-8841')
  const [status, setStatus] = useState('')

  function submitRequest() {
    if (!verificationCode.trim()) {
      setStatus(t('Enter an identity verification reference to request personal access.', 'የግል መዳረሻ ለመጠየቅ የማንነት ማረጋገጫ ኮድ ያስገቡ።'))
      return
    }
    setAccessStatus('requested')
    setStatus(t('Personal access request submitted. Pending staff identity verification.', 'የግል መዳረሻ ጥያቄ ቀርቧል። የሠራተኛ ማንነት ማረጋገጫ በመጠባበቅ ላይ ነው።'))
    if (api) {
      void api.rpc('athlete_access_command', {
        payload: {
          operation: 'request_binding',
          organization_id: target.organization_id,
          athlete_id: '00000000-0000-0000-0000-000000000401',
          binding_role: 'adult_athlete',
          request_id: crypto.randomUUID()
        }
      }).then(() => {})
    }
  }

  function rejectRequest() {
    setAccessStatus('rejected')
    setStatus(t('Request rejected: identity mismatch. Personal access remains closed.', 'ጥያቄው ውድቅ ተደርጓል፦ የማንነት አለመዛመድ። የግል መዳረሻ እንደተዘጋ ይቆያል።'))
    if (api) {
      void api.rpc('athlete_access_command', {
        payload: {
          operation: 'decide_request',
          organization_id: target.organization_id,
          request_id: '00000000-0000-0000-0000-000000000402',
          decision: 'rejected',
          verification_note: 'Identity mismatch'
        }
      }).then(() => {})
    }
  }

  function approveTransition() {
    setAccessStatus('verified')
    setStatus(t('Verified transition completed. Read-only personal summary unlocked for Samuel Tadesse Girma only; sibling records remain isolated.', 'የተረጋገጠ ሽግግር ተጠናቋል። ለSamuel Tadesse Girma ብቻ የሚነበብ ማጠቃለያ ተከፍቷል፤ የእህት/ወንድም መዝገቦች እንደተለዩ ይቆያሉ።'))
    if (api) {
      void api.rpc('athlete_access_command', {
        payload: {
          operation: 'decide_request',
          organization_id: target.organization_id,
          request_id: '00000000-0000-0000-0000-000000000402',
          decision: 'approved',
          verification_note: verificationCode.trim() || 'ID-VER-2026-8841'
        }
      }).then(() => {})
      void api.rpc('athlete_access_command', {
        payload: {
          operation: 'get_my_athlete_view',
          organization_id: target.organization_id,
          athlete_id: '00000000-0000-0000-0000-000000000401'
        }
      }).then(() => {})
    }
  }

  return (
    <div className="split-layout">
      <section className="panel">
        <div className="row-card-head">
          <h2>{t('Personal access request (Phase 2)', 'የግል መዳረሻ ጥያቄ (ምዕራፍ 2)')}</h2>
          <span className="pill">{target.organization_name}</span>
        </div>
        <p>{t('Turning 18 never grants automatic account access. A verified identity transition is required, and siblings in the same household remain strictly isolated.', '18 ዓመት መሙላት በራስ-ሰር የመለያ መዳረሻ አይሰጥም። የተረጋገጠ የማንነት ሽግግር ያስፈልጋል፤ በአንድ ቤተሰብ ውስጥ ያሉ እህትማማቾች/ወንድማማቾች በጥብቅ የተለዩ ናቸው።')}</p>

        <div className="setup-step">
          <h3><UserCheck aria-hidden="true"/> {t('Household sibling records (isolated)', 'የቤተሰብ እህት/ወንድም መዝገቦች (የተለዩ)')}</h3>
          <div className="row-card">
            <div className="row-card-head">
              <strong>Samuel Tadesse Girma · 18th birthday reached (2026-12-01)</strong>
              <span className={accessStatus === 'verified' ? 'pill pill-accent' : 'pill'}>
                {accessStatus === 'birthday_no_auto' ? t('No automatic access', 'ራስ-ሰር መዳረሻ የለም')
                  : accessStatus === 'requested' ? t('Pending verification', 'ማረጋገጫ በመጠባበቅ ላይ')
                  : accessStatus === 'rejected' ? t('Rejected', 'ውድቅ የተደረገ')
                  : t('Verified transition', 'የተረጋገጠ ሽግግር')}
              </span>
            </div>
            <p>{t('18th birthday does not automatically enable login. Requires verified personal access request.', '18ኛ ልደት በራስ-ሰር መግባትን አያነቃም። የተረጋገጠ የግል መዳረሻ ጥያቄ ያስፈልጋል።')}</p>
          </div>
          <div className="row-card">
            <div className="row-card-head">
              <strong>Hanna Tadesse Girma · {t('Sibling (Age 15)', 'እህት (ዕድሜ 15)')}</strong>
              <span className="pill"><Lock aria-hidden="true"/> {t('Sibling isolated', 'የተለየ እህት/ወንድም')}</span>
            </div>
            <p>{t('Ineligible and strictly isolated from Samuel’s personal access flow.', 'ብቁ አይደለችም እና ከSamuel የግል መዳረሻ በጥብቅ የተለየች ናት።')}</p>
          </div>
        </div>

        <div className="setup-step">
          <h3>{t('Request & verification transition', 'ጥያቄ እና የማረጋገጫ ሽግግር')}</h3>
          <label>{t('Identity verification reference', 'የማንነት ማረጋገጫ ማጣቀሻ')}
            <input value={verificationCode} onChange={e => setVerificationCode(e.target.value)}/>
          </label>
          <div className="actions">
            <button type="button" className="secondary" onClick={submitRequest}>
              {t('Submit personal access request', 'የግል መዳረሻ ጥያቄ አቅርብ')}
            </button>
            <button type="button" className="secondary" onClick={rejectRequest}>
              <XCircle aria-hidden="true"/>{t('Reject request', 'ጥያቄን ውድቅ አድርግ')}
            </button>
            <button type="button" className="primary" onClick={approveTransition}>
              <CheckCircle2 aria-hidden="true"/>{t('Verify identity & approve transition', 'ማንነትን አረጋግጥ እና ሽግግርን ፍቀድ')}
            </button>
          </div>
        </div>

        {status && <p role="status">{status}</p>}
      </section>

      <section className="panel">
        <div className="row-card-head">
          <h2>{t('Athlete read-only summary', 'የአትሌት የሚነበብ ብቻ ማጠቃለያ')}</h2>
          <span className="pill"><ShieldCheck aria-hidden="true"/> {t('Read-only', 'የሚነበብ ብቻ')}</span>
        </div>

        {accessStatus !== 'verified' ? (
          <div className="callout">
            <Lock aria-hidden="true"/> {accessStatus === 'rejected'
              ? t('Personal access request was rejected. Read-only summary remains locked.', 'የግል መዳረሻ ጥያቄ ውድቅ ተደርጓል። የሚነበብ ማጠቃለያ እንደተቆለፈ ይቆያል።')
              : t('Read-only summary locked until verified identity transition is approved. Turning 18 grants no automatic access.', 'የተረጋገጠ የማንነት ሽግግር እስኪጸድቅ ድረስ የሚነበብ ማጠቃለያ ተቆልፏል። 18 ዓመት መሙላት ራስ-ሰር መዳረሻ አይሰጥም።')}
          </div>
        ) : (
          <div className="setup-step">
            <div className="row-card">
              <div className="row-card-head">
                <strong>Samuel Tadesse Girma · 20m Sprint</strong>
                <span className="pill pill-accent">3.34 s (2026-06-12)</span>
              </div>
              <p>{t('Personal Best', 'የግል ምርጥ')}: <strong>3.30 s</strong> · {t('Next retest', 'ቀጣይ ሙከራ')}: <strong>2026-12-28</strong></p>
              <p>{t('Development focus: Improve 0–10m shin angle and first-step drive.', 'የልማት ትኩረት፦ የ0–10ሜ የእግር አንግል እና የመጀመሪያ እርምጃ ማሻሻል።')}</p>
            </div>
            <div className="callout">
              <Lock aria-hidden="true"/> {t('Read-only summary only — editing controls, internal staff notes and sibling (Hanna Tadesse Girma) data are excluded.', 'የሚነበብ ማጠቃለያ ብቻ — የማስተካከያ መቆጣጠሪያዎች፣ የውስጥ ሠራተኞች ማስታወሻዎች እና የእህት (Hanna Tadesse Girma) መረጃዎች ተገለዋል።')}
            </div>
          </div>
        )}
      </section>
    </div>
  )
}
