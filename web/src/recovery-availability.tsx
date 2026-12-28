import { Suspense, lazy, useCallback, useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { CheckCircle2, ChevronDown, Lock, RefreshCw, Scale, ShieldAlert, UserCheck } from 'lucide-react'
import { humanizeError, statusLabel, tr } from './i18n'
import type { WorkspaceAssignment } from './workspace'

const RecoveryReference = lazy(() => import('./recovery-reference'))

type Availability = 'available' | 'conditional' | 'restricted'
type TestStatus = 'permitted' | 'conditional' | 'restricted'

interface RecoveryEpisode {
  id: string
  athlete_id: string
  athlete_name: string
  enrolment_id: string
  label: string
  privateNote: string | null
  status: 'active' | 'cleared'
  affects: Record<string, TestStatus>
  clearance?: {
    source: string
    effectiveDate: string
    recorder: string
  }
}

interface RosterMember {
  id: string
  name: string
  availability: Availability
}

interface TestEntry {
  id: string
  name: string
  station: string
}

function asString(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : v == null ? fallback : String(v)
}

function normalizeEpisode(raw: Record<string, unknown>, idx: number): RecoveryEpisode {
  const rawAffects: Record<string, TestStatus> = {}
  if (raw.affects && typeof raw.affects === 'object' && !Array.isArray(raw.affects)) {
    for (const [k, v] of Object.entries(raw.affects as Record<string, unknown>)) {
      if (v === 'restricted' || v === 'conditional' || v === 'permitted') rawAffects[k] = v
    }
  }
  if (Array.isArray(raw.active_restrictions)) {
    for (const item of raw.active_restrictions) {
      const r = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>
      const testName = asString(r.test_name ?? r.protocol_name ?? r.protocol_code ?? r.target_code)
      const level = asString(r.restriction_level ?? r.status, 'restricted')
      if (testName) {
        rawAffects[testName] = level === 'conditional' ? 'conditional' : level === 'permitted' ? 'permitted' : 'restricted'
      }
    }
  }
  const clearances = Array.isArray(raw.clearances) ? raw.clearances : []
  const latestClearance = clearances.length > 0 && typeof clearances[0] === 'object' && clearances[0]
    ? clearances[0] as Record<string, unknown>
    : null
  const isCleared = raw.status === 'cleared' || Boolean(raw.cleared_at) || Boolean(latestClearance)
  return {
    id: asString(raw.episode_id ?? raw.id, `ep-${idx}`),
    athlete_id: asString(raw.athlete_id),
    athlete_name: asString(raw.athlete_name, 'Athlete'),
    enrolment_id: asString(raw.enrolment_id),
    label: asString(raw.episode_label ?? raw.label, 'Recovery episode'),
    privateNote: raw.restricted_details != null ? asString(raw.restricted_details) : null,
    status: isCleared ? 'cleared' : 'active',
    affects: rawAffects,
    clearance: latestClearance ? {
      source: asString(latestClearance.clearance_source ?? latestClearance.source, 'Authorized clearance'),
      effectiveDate: asString(latestClearance.effective_date).slice(0, 10) || '—',
      recorder: asString(latestClearance.notes ?? latestClearance.recorder, 'Authorized staff'),
    } : undefined,
  }
}

export default function RecoveryAvailability({ api, target, am }: { api?: SupabaseClient; target: WorkspaceAssignment; am: boolean }) {
  const t = tr(am)
  const roleRestrictedAccess = target.role === 'organization_administrator' || target.role === 'head_coach' || target.actions.includes('view_restricted_recovery')
  const [episodes, setEpisodes] = useState<RecoveryEpisode[]>([])
  const [roster, setRoster] = useState<RosterMember[]>([])
  const [tests, setTests] = useState<TestEntry[]>([])
  const [serverRestrictedAccess, setServerRestrictedAccess] = useState<boolean>(roleRestrictedAccess)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')
  const [decisionSource, setDecisionSource] = useState('')
  const [effectiveDate, setEffectiveDate] = useState(new Date().toISOString().slice(0, 10))
  const [recorder, setRecorder] = useState('')
  const [nonParticipationLogged, setNonParticipationLogged] = useState<Record<string, boolean>>({})
  const [referenceOpen, setReferenceOpen] = useState(false)
  const [status, setStatus] = useState('')

  const loadRecovery = useCallback(async () => {
    if (!api) {
      setEpisodes([])
      setRoster([])
      setTests([])
      setLoading(false)
      return
    }
    setLoading(true)
    setErrorMsg('')
    try {
      const { data, error } = await api.rpc('recovery_command', {
        payload: {
          operation: roleRestrictedAccess ? 'list_episodes' : 'get_availability',
          organization_id: target.organization_id,
        }
      })
      if (error) {
        setErrorMsg(humanizeError(error, am, t('Unable to load recovery records.', 'የማገገሚያ መዝገቦችን መጫን አልተቻለም።')))
        setEpisodes([])
        setRoster([])
        setTests([])
        return
      }
      const payload = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>
      setServerRestrictedAccess(payload.restricted_access !== false && roleRestrictedAccess)
      const rawEps = Array.isArray(payload.episodes) ? payload.episodes as Record<string, unknown>[] : []
      const normalizedEps = rawEps.map(normalizeEpisode)
      setEpisodes(normalizedEps)

      if (Array.isArray(payload.tests)) {
        setTests((payload.tests as Record<string, unknown>[]).map((item, i) => ({
          id: asString(item.id, `t-${i}`),
          name: asString(item.name, 'Test'),
          station: asString(item.station, 'Assessment station'),
        })))
      } else {
        const testNames = Array.from(new Set(normalizedEps.flatMap(ep => Object.keys(ep.affects))))
        setTests(testNames.map((name, i) => ({ id: `t-${i}`, name, station: t('Assessment station', 'የምዘና ጣቢያ') })))
      }

      if (Array.isArray(payload.roster)) {
        setRoster((payload.roster as Record<string, unknown>[]).map((r, i) => ({
          id: asString(r.athlete_id ?? r.id, `ath-${i}`),
          name: asString(r.name ?? r.athlete_name, 'Athlete'),
          availability: (r.availability === 'restricted' || r.availability === 'conditional') ? r.availability : 'available',
        })))
      } else {
        const byAthlete = new Map<string, RosterMember>()
        for (const ep of normalizedEps) {
          const prev = byAthlete.get(ep.athlete_id || ep.athlete_name)
          const epAvail: Availability = ep.status !== 'active'
            ? 'available'
            : Object.values(ep.affects).includes('restricted')
              ? 'restricted'
              : Object.values(ep.affects).includes('conditional')
                ? 'conditional'
                : 'restricted'
          const merged: Availability = prev?.availability === 'restricted' || epAvail === 'restricted'
            ? 'restricted'
            : prev?.availability === 'conditional' || epAvail === 'conditional'
              ? 'conditional'
              : 'available'
          byAthlete.set(ep.athlete_id || ep.athlete_name, {
            id: ep.athlete_id || ep.id,
            name: ep.athlete_name,
            availability: merged,
          })
        }
        setRoster(Array.from(byAthlete.values()))
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('Unable to load recovery records.', 'የማገገሚያ መዝገቦችን መጫን አልተቻለም።'))
    } finally {
      setLoading(false)
    }
  }, [api, target.organization_id, roleRestrictedAccess, am])

  useEffect(() => {
    void loadRecovery()
  }, [loadRecovery])

  function testStatusFor(testName: string): TestStatus {
    let result: TestStatus = 'permitted'
    for (const ep of episodes) {
      if (ep.status !== 'active') continue
      const effect = ep.affects[testName]
      if (effect === 'restricted') return 'restricted'
      if (effect === 'conditional') result = 'conditional'
    }
    return result
  }

  const activeCount = episodes.filter(e => e.status === 'active').length
  const primaryAthleteName = episodes[0]?.athlete_name ?? roster[0]?.name ?? ''
  const showRestrictedDetails = roleRestrictedAccess && serverRestrictedAccess

  async function recordClearance(epId: string) {
    if (!api) {
      setErrorMsg(t('Sign in with an active workspace to record clearance.', 'ማጽደቂያን ለመመዝገብ በንቁ የሥራ ቦታ ይግቡ።'))
      return
    }
    const sourceText = decisionSource.trim() || t('Authorized written clearance', 'የተፈቀደ የጽሑፍ ማጽደቂያ')
    const dateText = effectiveDate.trim() || new Date().toISOString().slice(0, 10)
    const recorderText = recorder.trim() || t('Authorized staff recorder', 'የተፈቀደ ሰራተኛ መዝጋቢ')
    setSaving(true)
    setErrorMsg('')
    setStatus('')
    try {
      const { error } = await api.rpc('recovery_command', {
        payload: {
          operation: 'record_clearance',
          organization_id: target.organization_id,
          episode_id: epId,
          clearance_source: sourceText,
          effective_date: dateText,
          notes: recorderText,
          request_id: crypto.randomUUID(),
        }
      })
      if (error) {
        setErrorMsg(humanizeError(error, am, t('Unable to record clearance.', 'ማጽደቂያን መመዝገብ አልተቻለም።')))
        return
      }
      setEpisodes(list => list.map(ep => ep.id !== epId ? ep : {
        ...ep,
        status: 'cleared',
        clearance: { source: sourceText, effectiveDate: dateText, recorder: recorderText },
      }))
      setStatus(t('Authorized clearance recorded for one episode. Remaining active episodes stay unchanged.', 'ለአንድ ክስተት የተፈቀደ ማጽደቂያ ተመዝግቧል። ሌሎች ንቁ ክስተቶች አልተቀየሩም።'))
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('Unable to record clearance.', 'ማጽደቂያን መመዝገብ አልተቻለም።'))
    } finally {
      setSaving(false)
    }
  }

  async function logNonParticipation(testName: string) {
    if (!api || episodes.length === 0) return
    setSaving(true)
    setErrorMsg('')
    setStatus('')
    try {
      const { error } = await api.rpc('recovery_command', {
        payload: {
          operation: 'update_episode_review',
          organization_id: target.organization_id,
          episode_id: episodes[0].id,
          body_area: testName,
          request_id: crypto.randomUUID(),
        }
      })
      if (error) {
        setErrorMsg(humanizeError(error, am, t('Unable to log nonparticipation.', 'አለመሳተፍን መመዝገብ አልተቻለም።')))
        return
      }
      setNonParticipationLogged(prev => ({ ...prev, [testName]: true }))
      setStatus(t(`Recorded Injury-related nonparticipation for ${testName} (separate from Absent).`, `ለ${testName} ከጉዳት ጋር የተያያዘ አለመሳተፍ ተመዝግቧል (ከቀረ የተለየ)።`))
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('Unable to log nonparticipation.', 'አለመሳተፍን መመዝገብ አልተቻለም።'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="stack-col">
      {errorMsg && (
        <div className="callout" role="alert">
          <span>{errorMsg}</span>
          <div className="actions" style={{ marginTop: '0.5rem' }}>
            <button type="button" className="secondary" style={{ minHeight: 44 }} onClick={() => void loadRecovery()}>
              <RefreshCw aria-hidden="true"/> {t('Retry', 'እንደገና ሞክር')}
            </button>
          </div>
        </div>
      )}

      <section className="panel">
        <div className="row-card-head">
          <h2>{t('Roster & test availability', 'የቡድን እና የሙከራ ዝግጁነት')}</h2>
          <span className="pill">{target.organization_name}</span>
        </div>
        <p>{t('Availability is shown by assignment without exposing private medical or episode details. Clearance is never inferred from performance scores.', 'ዝግጁነት የግል የሕክምና ወይም የክስተት ዝርዝሮችን ሳያጋልጥ በምደባ ይታያል። ማጽደቂያ ከውጤት በጭራሽ አይገመትም።')}</p>

        {loading ? (
          <p role="status">{t('Loading recovery availability…', 'የማገገሚያ ዝግጁነት በመጫን ላይ…')}</p>
        ) : roster.length === 0 && tests.length === 0 ? (
          <div className="callout">
            {t('No active recovery episodes or test restrictions recorded for this scope.', 'ለዚህ ወሰን ምንም ንቁ የማገገሚያ ክስተት ወይም የሙከራ ገደብ አልተመዘገበም።')}
          </div>
        ) : (
          <>
            <div className="setup-step">
              <h3><UserCheck aria-hidden="true"/> {t('Roster availability', 'የቡድን ዝግጁነት')}</h3>
              {roster.map(member => (
                <div className="row-card" key={member.id}>
                  <div className="row-card-head">
                    <strong>{member.name}</strong>
                    <span className={member.availability === 'available' ? 'pill pill-accent' : 'pill'}>
                      {statusLabel(member.availability, am)}
                    </span>
                  </div>
                  {!showRestrictedDetails && member.availability !== 'available' && (
                    <p>{t('Private episode details concealed for station assignment.', 'የግል ክስተት ዝርዝሮች ለጣቢያ ምደባ ተደብቀዋል።')}</p>
                  )}
                </div>
              ))}
            </div>

            {tests.length > 0 && (
              <div className="setup-step">
                <h3><ShieldAlert aria-hidden="true"/> {t('Per-test availability', 'በእያንዳንዱ ሙከራ ዝግጁነት')}{primaryAthleteName ? ` · ${primaryAthleteName}` : ''}</h3>
                {tests.map(item => {
                  const st = testStatusFor(item.name)
                  const logged = !!nonParticipationLogged[item.name]
                  return (
                    <div className="row-card" key={item.id}>
                      <div className="row-card-head">
                        <strong>{item.name}</strong>
                        <span className={st === 'permitted' ? 'pill pill-accent' : 'pill'}>
                          {statusLabel(st, am)}
                        </span>
                      </div>
                      <p>{item.station}</p>
                      <div className="actions">
                        <button type="button" className="secondary" style={{ minHeight: 44 }} disabled={st === 'restricted'}>
                          {st === 'restricted' ? t('Entry disabled (Restricted)', 'ማስገባት ተዘግቷል (የተገደበ)') : t('Open station entry', 'የጣቢያ ማስገቢያ ክፈት')}
                        </button>
                        {st === 'restricted' && (
                          <button type="button" className="secondary" style={{ minHeight: 44 }} disabled={saving} onClick={() => void logNonParticipation(item.name)}>
                            {logged ? t('Injury-related nonparticipation recorded', 'ከጉዳት ጋር የተያያዘ አለመሳተፍ ተመዝግቧል') : t('Record injury-related nonparticipation', 'ከጉዳት ጋር የተያያዘ አለመሳተፍ መዝግብ')}
                          </button>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </>
        )}

        <div className="callout">
          <Lock aria-hidden="true"/> {t('No combined recovery percentage is displayed and clearance is never inferred from performance results.', 'የተጣመረ የማገገም መቶኛ አይታይም፤ ማጽደቂያም ከውጤት አይገመትም።')}
        </div>
      </section>

      <section className="panel">
        <div className="row-card-head">
          <h2>{t('Recovery episodes & clearance', 'የማገገሚያ ክስተቶች እና ማጽደቂያ')}</h2>
          <span className="pill">{t(`${activeCount} active`, `${activeCount} ንቁ`)}</span>
        </div>

        {status && <p role="status">{status}</p>}

        {!showRestrictedDetails ? (
          <div className="callout">
            <Lock aria-hidden="true"/> {t('Private recovery history and clearance controls are concealed for this assignment. Only availability and test permissions are shown.', 'የግል የማገገሚያ ታሪክ እና የማጽደቂያ መቆጣጠሪያዎች ለዚህ ምደባ ተደብቀዋል። ዝግጁነት እና የሙከራ ፈቃዶች ብቻ ይታያሉ።')}
          </div>
        ) : episodes.length === 0 ? (
          <div className="callout">
            {t('No recovery episodes recorded yet.', 'እስካሁን ምንም የማገገሚያ ክስተት አልተመዘገበም።')}
          </div>
        ) : (
          <>
            <div className="setup-step">
              <h3>{t('Authorized clearance details', 'የተፈቀደ ማጽደቂያ ዝርዝሮች')}</h3>
              <div className="org-grid">
                <label>{t('Decision source', 'የውሳኔ ምንጭ')}
                  <input value={decisionSource} onChange={e => setDecisionSource(e.target.value)} placeholder={t('Physiotherapist written clearance', 'የፊዚዮቴራፒስት የጽሑፍ ማጽደቂያ')}/>
                </label>
                <label>{t('Effective date', 'የሚጸናበት ቀን')}
                  <input type="date" value={effectiveDate} onChange={e => setEffectiveDate(e.target.value)}/>
                </label>
                <label>{t('Recorded by (separate recorder)', 'የመዘገበው (የተለየ መዝጋቢ)')}
                  <input value={recorder} onChange={e => setRecorder(e.target.value)} placeholder={t('Authorized staff name', 'የተፈቀደ ሰራተኛ ስም')}/>
                </label>
              </div>
            </div>

            {episodes.map(ep => (
              <article className="row-card" key={ep.id}>
                <div className="row-card-head">
                  <strong>{ep.label}</strong>
                  <span className={ep.status === 'cleared' ? 'pill pill-accent' : 'pill'}>
                    {ep.status === 'cleared' ? t('Cleared', 'ጸድቋል') : t('Active episode', 'ንቁ ክስተት')}
                  </span>
                </div>
                {ep.privateNote && <p>{ep.privateNote}</p>}
                {ep.clearance ? (
                  <div className="callout">
                    {t('Cleared', 'ጸድቋል')} · {ep.clearance.source} · {ep.clearance.effectiveDate} · {ep.clearance.recorder}
                  </div>
                ) : (
                  <div className="actions">
                    <button type="button" className="primary" style={{ minHeight: 44 }} disabled={saving} onClick={() => void recordClearance(ep.id)}>
                      <CheckCircle2 aria-hidden="true"/>{t('Record authorized clearance', 'የተፈቀደ ማጽደቂያ መዝግብ')}
                    </button>
                  </div>
                )}
              </article>
            ))}
          </>
        )}
      </section>

      {showRestrictedDetails && (
        <section className="panel">
          <div className="row-card-head">
            <div>
              <h2><Scale aria-hidden="true"/> {t('Pre-injury reference baseline', 'የቅድመ-ጉዳት ማጣቀሻ መነሻ')}</h2>
              <p style={{ margin: '0.25rem 0 0' }}>
                {t(
                  'Confirm a comparable pre-injury baseline inside recovery tracking while excluding incompatible methods.',
                  'የማይጣጣሙ ዘዴዎችን በመገለል በማገገሚያ ክትትል ውስጥ ተነጻጻሪ የቅድመ-ጉዳት መነሻ ያረጋግጡ።'
                )}
              </p>
            </div>
            <button
              type="button"
              className="secondary"
              aria-expanded={referenceOpen}
              aria-controls="pre-injury-reference-panel"
              style={{ minHeight: 44 }}
              onClick={() => setReferenceOpen(open => !open)}
            >
              <Scale aria-hidden="true"/>
              <span>{t('Pre-injury reference baseline', 'የቅድመ-ጉዳት ማጣቀሻ መነሻ')}</span>
              <ChevronDown
                aria-hidden="true"
                style={{
                  transition: 'transform 180ms ease',
                  transform: referenceOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                }}
              />
            </button>
          </div>

          {referenceOpen && (
            <div id="pre-injury-reference-panel" style={{ marginTop: '1rem' }}>
              <Suspense fallback={<p role="status">{t('Loading pre-injury reference…', 'የቅድመ-ጉዳት ማጣቀሻ በመጫን ላይ…')}</p>}>
                <RecoveryReference api={api} target={target} am={am} embedded />
              </Suspense>
            </div>
          )}
        </section>
      )}
    </div>
  )
}
