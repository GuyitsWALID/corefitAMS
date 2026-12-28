import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { AlertTriangle, CheckCircle2, GitMerge, ListOrdered, Lock, ShieldAlert, ShieldCheck, Timer } from 'lucide-react'
import { humanizeError, statusLabel, tr } from './i18n'
import { loadPhysicalAttempts, savePhysicalAttempts } from './offline-db'
import type { AthleteAttendance, PinnedProtocolInfo } from './assessment-events'

interface RunAttempt {
  id: string
  request_id: string
  order: number
  athlete: string
  value: string
  source: string
  recorded_at: string
  kind: 'single' | 'agreed_same_run' | 'separate_ordered'
  protocolVersion?: string
}

interface AmbiguousPair {
  request_id: string
  athlete: string
  first: { source: string; time: string; value: string }
  second: { source: string; time: string; value: string }
}

const defaultAthletes: AthleteAttendance[] = [
  { id: 'a1', name: 'Samuel Tadesse Girma', ageGroup: 'U17', consentActive: true, restrictionStatus: 'clear', attendance: 'present' },
  { id: 'a2', name: 'Abebe Tilahun Kebede', ageGroup: 'U17', consentActive: true, restrictionStatus: 'conditional', attendance: 'present', restriction: 'Conditional · Sprint cleared' },
  { id: 'a3', name: 'Meron Kebede Tesfaye', ageGroup: 'U17', consentActive: true, restrictionStatus: 'restricted', attendance: 'present_deferred', restriction: 'Hamstring tightness — restricted' },
  { id: 'a4', name: 'Yonas Alemu Desta', ageGroup: 'U19', consentActive: false, restrictionStatus: 'clear', attendance: 'absent', restriction: 'Assessment consent not active' },
]

export default function PhysicalAttempts({
  api,
  orgId,
  eventId,
  roster,
  pinnedProtocol,
  eligibleCohorts,
  cycleTitle,
  isFinalized = false,
  onAttemptSaved,
  am,
}: {
  api?: SupabaseClient
  orgId?: string
  eventId?: string
  roster?: AthleteAttendance[]
  pinnedProtocol?: PinnedProtocolInfo | null
  eligibleCohorts?: string[]
  cycleTitle?: string
  isFinalized?: boolean
  onAttemptSaved?: () => void
  am: boolean
}) {
  const t = tr(am)
  const scopeKey = `${orgId ?? 'default'}:${eventId ?? 'active'}`
  const athletes = roster && roster.length ? roster : defaultAthletes
  const [athlete, setAthlete] = useState(() => athletes[0].name)
  const [value, setValue] = useState('3.38')
  const [runs, setRuns] = useState<RunAttempt[]>([])
  const [ambiguous, setAmbiguous] = useState<AmbiguousPair | null>(null)
  const [lastRequestId, setLastRequestId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [blockError, setBlockError] = useState('')

  useEffect(() => {
    if (athletes.length > 0 && !athletes.some(a => a.name === athlete)) {
      setAthlete(athletes[0].name)
    }
  }, [athletes.map(a => a.name).join('|'), athlete])

  useEffect(() => {
    let active = true
    setRuns([])
    void loadPhysicalAttempts(scopeKey).then(stored => {
      if (!active || stored.length === 0) return
      setRuns(stored.map(s => ({
        id: s.id,
        request_id: s.request_id,
        order: s.order,
        athlete: s.athlete,
        value: s.value,
        source: s.source,
        recorded_at: s.recorded_at,
        kind: s.kind,
        protocolVersion: s.protocolVersion,
      })))
    })
    return () => { active = false }
  }, [scopeKey])

  function persistRuns(next: RunAttempt[]) {
    setRuns(next)
    void savePhysicalAttempts(
      scopeKey,
      next.map(r => ({ ...r, scopeKey, synced: true }))
    )
  }

  const selectedAthlete = athletes.find(a => a.name === athlete) ?? athletes[0]
  const isRestricted = selectedAthlete?.restrictionStatus === 'restricted'
  const consentMissing = selectedAthlete?.consentActive === false
  const cohortIneligible = Boolean(
    eligibleCohorts && eligibleCohorts.length > 0 && selectedAthlete?.ageGroup && !eligibleCohorts.includes(selectedAthlete.ageGroup)
  )
  const eligibilityBlockReason = isRestricted
    ? t(
        'Recording blocked: athlete has an active participation restriction. Record a deferral in Attendance & Offline Prep instead.',
        'ምዝገባ ታግዷል፡ አትሌቱ ንቁ የተሳትፎ ገደብ አለበት። በምትኩ በመገኘት እና ከመስመር ውጭ ዝግጅት ውስጥ ማዘግየት ይመዝግቡ።'
      )
    : consentMissing
      ? t(
          'Recording blocked: active assessment consent is required before recording official cycle attempts.',
          'ምዝገባ ታግዷል፡ ኦፊሴላዊ የዙር ሙከራዎችን ከመመዝገብዎ በፊት ንቁ የምዘና ፈቃድ ያስፈልጋል።'
        )
      : cohortIneligible
        ? t(
            `Recording blocked: athlete cohort (${selectedAthlete?.ageGroup}) is outside eligible cycle cohorts (${eligibleCohorts?.join(', ')}).`,
            `ምዝገባ ታግዷል፡ የአትሌቱ የዕድሜ ቡድን (${selectedAthlete?.ageGroup}) ከተፈቀዱት የዙር ቡድኖች (${eligibleCohorts?.join(', ')}) ውጭ ነው።`
          )
        : null

  async function saveNormal() {
    setBlockError('')
    if (isFinalized) return
    if (eligibilityBlockReason) {
      setBlockError(eligibilityBlockReason)
      return
    }
    if (!value.trim()) return setStatus(t('Enter a valid reading.', 'ትክክለኛ ንባብ ያስገቡ።'))
    const reqId = crypto.randomUUID()
    setBusy(true)
    try {
      if (api && orgId) {
        const res = await api.rpc('attempt_capture_command', {
          payload: {
            operation: 'record_capture',
            organization_id: orgId,
            event_id: eventId,
            athlete,
            athlete_id: selectedAthlete?.id,
            protocol_version_id: pinnedProtocol?.protocol_version_id ?? null,
            value: `${value.trim()} s`,
            request_id: reqId,
          }
        })
        if (res.error) {
          const errCode = (res.error as { code?: string; message?: string }).code ?? ''
          const errMsg = res.error.message ?? ''
          if (errCode === 'PT409' || /conflict|ambiguous|collision/i.test(errMsg)) {
            const nowTime = new Date().toISOString().slice(11, 19) + ' UTC'
            setAmbiguous({
              request_id: reqId,
              athlete,
              first: { source: t('Existing server capture', 'ነባር የአገልጋይ ምዝገባ'), time: nowTime, value: `${value.trim()} s` },
              second: { source: t('This device', 'ይህ መሣሪያ'), time: nowTime, value: `${value.trim()} s` },
            })
            setStatus(t('Ambiguous save detected from two devices. Choose Same run or Separate runs.', 'ከሁለት መሣሪያዎች አሻሚ ምዝገባ ተገኝቷል። ተመሳሳይ ሩጫ ወይም የተለያዩ ሩጫዎች የሚለውን ይምረጡ።'))
            return
          }
          setBlockError(humanizeError(res.error, am, t('Server rejected this attempt. Verify athlete eligibility, consent, and active restrictions.', 'አገልጋዩ ይህን ሙከራ ውድቅ አድርጓል። የአትሌቱን ብቁነት፣ ፈቃድ እና ንቁ ገደቦችን ያረጋግጡ።')))
          return
        }
        if (res.data && typeof res.data === 'object' && (res.data as { collision?: boolean; ambiguous?: boolean }).collision) {
          const d = res.data as { first?: { source: string; time: string; value: string }; second?: { source: string; time: string; value: string } }
          const nowTime = new Date().toISOString().slice(11, 19) + ' UTC'
          setAmbiguous({
            request_id: reqId,
            athlete,
            first: d.first ?? { source: t('Existing server capture', 'ነባር የአገልጋይ ምዝገባ'), time: nowTime, value: `${value.trim()} s` },
            second: d.second ?? { source: t('This device', 'ይህ መሣሪያ'), time: nowTime, value: `${value.trim()} s` },
          })
          setStatus(t('Ambiguous save detected from two devices. Choose Same run or Separate runs.', 'ከሁለት መሣሪያዎች አሻሚ ምዝገባ ተገኝቷል። ተመሳሳይ ሩጫ ወይም የተለያዩ ሩጫዎች የሚለውን ይምረጡ።'))
          return
        }
      }
      const entry: RunAttempt = {
        id: crypto.randomUUID(),
        request_id: reqId,
        order: runs.length + 1,
        athlete,
        value: `${value.trim()} s`,
        source: t('Coach device', 'የአሰልጣኝ መሣሪያ'),
        recorded_at: new Date().toISOString().slice(11, 19) + ' UTC',
        kind: 'single',
        protocolVersion: pinnedProtocol ? `${pinnedProtocol.name} v${pinnedProtocol.version_number}` : undefined,
      }
      persistRuns([...runs, entry])
      setLastRequestId(reqId)
      onAttemptSaved?.()
      setStatus(t('Attempt saved directly. No disambiguation needed for an unambiguous save.', 'ሙከራው በቀጥታ ተቀምጧል። ለግልጽ ምዝገባ ማጣሪያ አያስፈልግም።'))
    } finally {
      setBusy(false)
    }
  }

  async function resolve(choice: 'same' | 'separate') {
    if (!ambiguous) return
    setBusy(true)
    try {
      if (api && orgId) {
        const res = await api.rpc('attempt_capture_command', {
          payload: { operation: 'resolve_collision', organization_id: orgId, event_id: eventId, resolution: choice, request_id: ambiguous.request_id }
        })
        if (res.error) {
          setBlockError(humanizeError(res.error, am, t('Could not confirm collision resolution on server.', 'የግጭት ውሳኔውን በአገልጋዩ ላይ ማረጋገጥ አልተቻለም።')))
          return
        }
      }
      if (choice === 'same') {
        const entry: RunAttempt = {
          id: crypto.randomUUID(),
          request_id: ambiguous.request_id,
          order: runs.length + 1,
          athlete: ambiguous.athlete,
          value: ambiguous.first.value,
          source: `${ambiguous.first.source} + ${ambiguous.second.source}`,
          recorded_at: ambiguous.first.time,
          kind: 'agreed_same_run',
          protocolVersion: pinnedProtocol ? `${pinnedProtocol.name} v${pinnedProtocol.version_number}` : undefined,
        }
        persistRuns([...runs, entry])
        setLastRequestId(ambiguous.request_id)
        setAmbiguous(null)
        onAttemptSaved?.()
        setStatus(t('Confirmed as one agreed physical run.', 'እንደ አንድ የተስማሙበት ሩጫ ተረጋግጧል።'))
      } else {
        const r1: RunAttempt = {
          id: crypto.randomUUID(),
          request_id: `${ambiguous.request_id}:1`,
          order: runs.length + 1,
          athlete: ambiguous.athlete,
          value: ambiguous.first.value,
          source: ambiguous.first.source,
          recorded_at: ambiguous.first.time,
          kind: 'separate_ordered',
          protocolVersion: pinnedProtocol ? `${pinnedProtocol.name} v${pinnedProtocol.version_number}` : undefined,
        }
        const r2: RunAttempt = {
          id: crypto.randomUUID(),
          request_id: `${ambiguous.request_id}:2`,
          order: runs.length + 2,
          athlete: ambiguous.athlete,
          value: ambiguous.second.value,
          source: ambiguous.second.source,
          recorded_at: ambiguous.second.time,
          kind: 'separate_ordered',
          protocolVersion: pinnedProtocol ? `${pinnedProtocol.name} v${pinnedProtocol.version_number}` : undefined,
        }
        persistRuns([...runs, r1, r2])
        setLastRequestId(r2.request_id)
        setAmbiguous(null)
        onAttemptSaved?.()
        setStatus(t('Recorded as two separate physical runs in chronological performance order.', 'በጊዜ ቅደም ተከተል እንደ ሁለት የተለያዩ ሩጫዎች ተመዝግበዋል።'))
      }
    } finally {
      setBusy(false)
    }
  }

  async function retryLast() {
    if (!lastRequestId || isFinalized) return
    setBusy(true)
    try {
      if (api && orgId) {
        await api.rpc('attempt_capture_command', {
          payload: { operation: 'record_capture', organization_id: orgId, event_id: eventId, request_id: lastRequestId }
        })
      }
      if (runs.some(r => r.request_id === lastRequestId)) {
        setStatus(t('Retry acknowledged with same request ID — no duplicate attempt created.', 'እንደገና መሞከር በተመሳሳይ መለያ ተረጋግጧል — ድግግሞሽ ሙከራ አልተፈጠረም።'))
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="stack-col">
      <section className="panel">
        <div className="row-card-head">
          <h2>{t('Record Attempts', 'ሙከራዎችን መዝግብ')}</h2>
          <span className="pill">
            <Timer aria-hidden="true" />{' '}
            {pinnedProtocol
              ? `${pinnedProtocol.name} · v${pinnedProtocol.version_number} (${pinnedProtocol.is_required ? t('Required', 'አስገዳጅ') : t('Optional', 'አማራጭ')})`
              : '20m Linear Sprint (s)'}
          </span>
        </div>

        {isFinalized && (
          <div className="callout" role="status" style={{ marginBottom: '0.75rem' }}>
            <Lock aria-hidden="true" />{' '}
            {t(
              'This event is finalized. Official attempts are locked; authorized staff can request an audited correction in Review & Finalize.',
              'ይህ ክስተት ተጠናቋል። ኦፊሴላዊ ሙከራዎች ተቆልፈዋል፤ የተፈቀደላቸው ሠራተኞች በግምገማ እና ማጠናቀቂያ ውስጥ የኦዲት ማስተካከያ መጠየቅ ይችላሉ።'
            )}
          </div>
        )}

        {cycleTitle && (
          <div className="callout" style={{ marginBottom: '0.75rem' }}>
            <ShieldCheck aria-hidden="true" />{' '}
            <span>
              <strong>{cycleTitle}</strong> · {t('Approved shared version pinned', 'የጸደቀ የጋራ ስሪት ተሰክቷል')}
              {eligibleCohorts?.length ? ` · ${t('Cohorts', 'ቡድኖች')}: ${eligibleCohorts.join(', ')}` : ''}
            </span>
          </div>
        )}
        <p>{t('One physical run produces one agreed result. Separate runs stay distinct in performance order, even with equal times. Disambiguation appears only for ambiguous saves.', 'አንድ ሩጫ አንድ የተስማሙበት ውጤት ያመጣል። የተለያዩ ሩጫዎች ተመሳሳይ ጊዜ ቢኖራቸውም በቅደም ተከተል ይቀመጣሉ። ማጣሪያ የሚታየው ለአሻሚ ምዝገባ ብቻ ነው።')}</p>

        <div className="setup-step">
          <div className="org-grid">
            <label>{t('Athlete', 'አትሌት')}
              <select
                aria-label={t('Run athlete', 'አትሌት')}
                value={athlete}
                disabled={isFinalized}
                onChange={e => { setAthlete(e.target.value); setBlockError('') }}
              >
                {athletes.map(a => (
                  <option key={a.id} value={a.name}>
                    {a.name}{a.ageGroup ? ` (${a.ageGroup})` : ''}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {pinnedProtocol
                ? `${pinnedProtocol.name} ${t('reading (s)', 'ንባብ (ሰ)')}`
                : t('20m sprint reading (s)', 'የ20ሜ ሩጫ ንባብ (ሰ)')}
              <input value={value} disabled={isFinalized} onChange={e => setValue(e.target.value)} />
            </label>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.375rem', marginTop: '0.625rem' }}>
            <span className={consentMissing ? 'pill' : 'pill pill-accent'}>
              {consentMissing ? t('Consent missing', 'ፈቃድ የለም') : t('Consent active', 'ፈቃድ ንቁ ነው')}
            </span>
            <span className={isRestricted ? 'pill' : 'pill pill-accent'}>
              {isRestricted
                ? statusLabel('restricted', am)
                : selectedAthlete?.restrictionStatus === 'conditional'
                  ? statusLabel('conditional', am)
                  : statusLabel('permitted', am)}
            </span>
            {selectedAthlete?.ageGroup && (
              <span className={cohortIneligible ? 'pill' : 'pill pill-accent'}>
                {selectedAthlete.ageGroup} · {cohortIneligible ? t('Ineligible cohort', 'ብቁ ያልሆነ ቡድን') : t('Eligible', 'ብቁ')}
              </span>
            )}
          </div>

          {eligibilityBlockReason && (
            <div className="callout" role="alert" style={{ marginTop: '0.75rem' }}>
              <ShieldAlert aria-hidden="true" /> {eligibilityBlockReason}
            </div>
          )}

          {!isFinalized && (
            <div className="actions">
              <button
                type="button"
                className="primary"
                style={{ minHeight: 44 }}
                disabled={Boolean(eligibilityBlockReason) || busy}
                onClick={() => { void saveNormal() }}
              >
                <CheckCircle2 aria-hidden="true" />{t('Save attempt', 'ሙከራ አስቀምጥ')}
              </button>
              {lastRequestId && (
                <button
                  type="button"
                  className="secondary"
                  style={{ minHeight: 44 }}
                  disabled={busy}
                  onClick={() => { void retryLast() }}
                >
                  {t('Retry last submission', 'የመጨረሻውን ምዝገባ እንደገና ሞክር')}
                </button>
              )}
            </div>
          )}
        </div>

        {ambiguous && (
          <div className="setup-step">
            <h3><AlertTriangle aria-hidden="true" /> {t('Ambiguous save — confirm physical runs', 'አሻሚ ምዝገባ — ሩጫዎችን ያረጋግጡ')}</h3>
            <div className="row-card">
              <p><strong>{ambiguous.first.source}</strong> · {ambiguous.first.time} · <strong>{ambiguous.first.value}</strong></p>
              <p><strong>{ambiguous.second.source}</strong> · {ambiguous.second.time} · <strong>{ambiguous.second.value}</strong></p>
            </div>
            <div className="actions">
              <button type="button" className="primary" style={{ minHeight: 44 }} disabled={busy} onClick={() => { void resolve('same') }}>
                <GitMerge aria-hidden="true" />{t('Same run', 'ተመሳሳይ ሩጫ')}
              </button>
              <button type="button" className="secondary" style={{ minHeight: 44 }} disabled={busy} onClick={() => { void resolve('separate') }}>
                <ListOrdered aria-hidden="true" />{t('Separate runs', 'የተለያዩ ሩጫዎች')}
              </button>
            </div>
          </div>
        )}

        {blockError && <p role="alert">{blockError}</p>}
        {status && <p role="status">{status}</p>}
      </section>

      <section className="panel">
        <div className="row-card-head">
          <h2>{t('Recorded attempts in order', 'በቅደም ተከተል የተመዘገቡ ሙከራዎች')}</h2>
          <span className="pill">{runs.length}</span>
        </div>
        {!runs.length && <p>{t('No attempts saved at this station yet.', 'በዚህ ጣቢያ ገና ምንም ሙከራ አልተቀመጠም።')}</p>}
        {runs.map(r => (
          <article className="row-card" key={r.id}>
            <div className="row-card-head">
              <strong>#{r.order} · {r.athlete} · {r.value}</strong>
              <span className="pill">
                {r.kind === 'agreed_same_run'
                  ? t('Agreed same run', 'የተስማሙበት ሩጫ')
                  : r.kind === 'separate_ordered'
                    ? t('Separate run', 'የተለየ ሩጫ')
                    : t('Direct save', 'ቀጥታ ምዝገባ')}
              </span>
            </div>
            <p>{r.source} · {r.recorded_at}{r.protocolVersion ? ` · ${r.protocolVersion}` : ''}</p>
          </article>
        ))}
      </section>
    </div>
  )
}
