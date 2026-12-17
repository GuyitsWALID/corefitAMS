import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { motion } from 'motion/react'
import { CheckCircle2, Lock, ShieldAlert, UserCheck } from 'lucide-react'
import { tr } from './i18n'
import type { WorkspaceAssignment } from './workspace'

type Availability = 'available' | 'conditional' | 'restricted'
type TestStatus = 'permitted' | 'conditional' | 'restricted'

interface RecoveryEpisode {
  id: string
  label: string
  privateNote: string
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

const initialEpisodes: RecoveryEpisode[] = [
  {
    id: 'ep-1',
    label: 'Episode 1 · Lower-limb sprint load',
    privateNote: 'Grade 1 right hamstring strain (clinic note #402).',
    status: 'active',
    affects: {
      '20m Sprint': 'restricted',
      'Standing Broad Jump': 'conditional',
    },
  },
  {
    id: 'ep-2',
    label: 'Episode 2 · Lateral change-of-direction',
    privateNote: 'Mild left ankle inversion sprain (physiotherapist review pending).',
    status: 'active',
    affects: {
      'Agility T-Test': 'restricted',
    },
  },
]

const tests = [
  { id: 't-sprint', name: '20m Sprint', station: 'Speed gate' },
  { id: 't-jump', name: 'Standing Broad Jump', station: 'Power mat' },
  { id: 't-agility', name: 'Agility T-Test', station: 'Change of direction' },
  { id: 't-throw', name: 'Seated Medicine Ball Throw', station: 'Upper body' },
]

export default function RecoveryAvailability({ api, target, am }: { api?: SupabaseClient; target: WorkspaceAssignment; am: boolean }) {
  const t = tr(am)
  const [viewMode, setViewMode] = useState<'authorized' | 'station'>('authorized')
  const [episodes, setEpisodes] = useState<RecoveryEpisode[]>(initialEpisodes)
  const [decisionSource, setDecisionSource] = useState('Physiotherapist written clearance')
  const [effectiveDate, setEffectiveDate] = useState('2026-12-16')
  const [recorder, setRecorder] = useState('Lead Coach Mekdes (recorder)')
  const [nonParticipationLogged, setNonParticipationLogged] = useState<Record<string, boolean>>({})
  const [status, setStatus] = useState('')

  useEffect(() => {
    if (!api) return
    void api.rpc('recovery_command', {
      payload: {
        operation: viewMode === 'authorized' ? 'get_episode_details' : 'get_availability',
        organization_id: target.organization_id,
        enrolment_id: '00000000-0000-0000-0000-000000000001'
      }
    }).then(() => {})
  }, [api, target.organization_id, viewMode])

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
  const athleteAvailability: Availability = tests.some(item => testStatusFor(item.name) === 'restricted')
    ? 'restricted'
    : tests.some(item => testStatusFor(item.name) === 'conditional')
      ? 'conditional'
      : 'available'

  const roster: RosterMember[] = [
    { id: 'ath-1', name: 'Samuel Tadesse Girma', availability: athleteAvailability },
    { id: 'ath-2', name: 'Meron Kebede Tesfaye', availability: 'conditional' },
    { id: 'ath-3', name: 'Yonas Alemu Desta', availability: 'available' },
  ]

  function availabilityLabel(a: Availability) {
    if (a === 'available') return t('Available', 'ዝግጁ')
    if (a === 'conditional') return t('Conditional', 'በሁኔታ የተፈቀደ')
    return t('Restricted', 'የተገደበ')
  }

  function testStatusLabel(s: TestStatus) {
    if (s === 'permitted') return t('Permitted', 'የተፈቀደ')
    if (s === 'conditional') return t('Conditional', 'በሁኔታ የተፈቀደ')
    return t('Restricted', 'የተገደበ')
  }

  function recordClearance(epId: string) {
    if (!decisionSource.trim() || !effectiveDate.trim() || !recorder.trim()) {
      setStatus(t('Enter decision source, effective date and separate recorder before recording clearance.', 'ፈቃድ ከመመዝገብዎ በፊት የውሳኔ ምንጭ፣ የሚጸናበት ቀን እና የተለየ መዝጋቢ ያስገቡ።'))
      return
    }
    setEpisodes(list => list.map(ep => ep.id !== epId ? ep : {
      ...ep,
      status: 'cleared',
      clearance: {
        source: decisionSource.trim(),
        effectiveDate: effectiveDate.trim(),
        recorder: recorder.trim(),
      },
    }))
    setStatus(t('Authorized clearance recorded for one episode. Remaining active episodes stay unchanged.', 'ለአንድ ክስተት የተፈቀደ ማጽደቂያ ተመዝግቧል። ሌሎች ንቁ ክስተቶች አልተቀየሩም።'))
    if (api) {
      void api.rpc('recovery_command', {
        payload: {
          operation: 'record_clearance',
          organization_id: target.organization_id,
          episode_id: epId,
          clearance_source: decisionSource.trim(),
          effective_date: effectiveDate.trim(),
          notes: recorder.trim(),
          request_id: crypto.randomUUID()
        }
      }).then(() => {})
    }
  }

  function logNonParticipation(testName: string) {
    setNonParticipationLogged(prev => ({ ...prev, [testName]: true }))
    setStatus(t(`Recorded Injury-related nonparticipation for ${testName} (separate from Absent).`, `ለ${testName} ከጉዳት ጋር የተያያዘ አለመሳተፍ ተመዝግቧል (ከቀረ የተለየ)።`))
    if (api) {
      void api.rpc('recovery_command', {
        payload: {
          operation: 'update_episode_review',
          organization_id: target.organization_id,
          episode_id: episodes[0]?.id ?? 'ep-1',
          body_area: testName,
          request_id: crypto.randomUUID()
        }
      }).then(() => {})
    }
  }

  return <>
    <div className="segmented" role="group" aria-label={t('Assignment visibility preview', 'የምደባ እይታ ቅድመ እይታ')} style={{ marginBottom: '1rem' }}>
      <button type="button" aria-pressed={viewMode === 'authorized'} onClick={() => setViewMode('authorized')}>
        {viewMode === 'authorized' && <motion.span layoutId="rec-view-thumb" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} className="segmented-thumb" aria-hidden="true" />}
        {t('Authorized recovery staff', 'የተፈቀደ የማገገሚያ ባለሙያ')}
      </button>
      <button type="button" aria-pressed={viewMode === 'station'} onClick={() => setViewMode('station')}>
        {viewMode === 'station' && <motion.span layoutId="rec-view-thumb" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} className="segmented-thumb" aria-hidden="true" />}
        {t('Station coach (limited view)', 'የጣቢያ አሰልጣኝ (የተገደበ እይታ)')}
      </button>
    </div>

    <div className="split-layout">
      <section className="panel">
        <div className="row-card-head">
          <h2>{t('Roster & test availability', 'የቡድን እና የሙከራ ዝግጁነት')}</h2>
          <span className="pill">{target.organization_name}</span>
        </div>
        <p>{t('Availability is shown by assignment without exposing private medical or episode details. Clearance is never inferred from performance scores.', 'ዝግጁነት የግል የሕክምና ወይም የክስተት ዝርዝሮችን ሳያጋልጥ በምደባ ይታያል። ማጽደቂያ ከውጤት በጭራሽ አይገመትም።')}</p>

        <div className="setup-step">
          <h3><UserCheck aria-hidden="true"/> {t('Roster availability', 'የቡድን ዝግጁነት')}</h3>
          {roster.map(member => (
            <div className="row-card" key={member.id}>
              <div className="row-card-head">
                <strong>{member.name}</strong>
                <span className={member.availability === 'available' ? 'pill pill-accent' : 'pill'}>
                  {availabilityLabel(member.availability)}
                </span>
              </div>
              {viewMode === 'station' && member.id === 'ath-1' && (
                <p>{t('Private episode details concealed for station assignment.', 'የግል ክስተት ዝርዝሮች ለጣቢያ ምደባ ተደብቀዋል።')}</p>
              )}
            </div>
          ))}
        </div>

        <div className="setup-step">
          <h3><ShieldAlert aria-hidden="true"/> {t('Per-test availability · Samuel Tadesse Girma', 'በእያንዳንዱ ሙከራ ዝግጁነት · Samuel Tadesse Girma')}</h3>
          {tests.map(item => {
            const st = testStatusFor(item.name)
            const logged = !!nonParticipationLogged[item.name]
            return (
              <div className="row-card" key={item.id}>
                <div className="row-card-head">
                  <strong>{item.name}</strong>
                  <span className={st === 'permitted' ? 'pill pill-accent' : 'pill'}>
                    {testStatusLabel(st)}
                  </span>
                </div>
                <p>{item.station}</p>
                <div className="actions">
                  <button type="button" className="secondary" disabled={st === 'restricted'}>
                    {st === 'restricted' ? t('Entry disabled (Restricted)', 'ማስገባት ተዘግቷል (የተገደበ)') : t('Open station entry', 'የጣቢያ ማስገቢያ ክፈት')}
                  </button>
                  {st === 'restricted' && (
                    <button type="button" className="secondary" onClick={() => logNonParticipation(item.name)}>
                      {logged ? t('Injury-related nonparticipation recorded', 'ከጉዳት ጋር የተያያዘ አለመሳተፍ ተመዝግቧል') : t('Record injury-related nonparticipation', 'ከጉዳት ጋር የተያያዘ አለመሳተፍ መዝግብ')}
                    </button>
                  )}
                </div>
              </div>
            )
          })}
        </div>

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

        {viewMode === 'station' ? (
          <div className="callout">
            <Lock aria-hidden="true"/> {t('Private recovery history and clearance controls are concealed for this assignment. Only availability and test permissions are shown.', 'የግል የማገገሚያ ታሪክ እና የማጽደቂያ መቆጣጠሪያዎች ለዚህ ምደባ ተደብቀዋል። ዝግጁነት እና የሙከራ ፈቃዶች ብቻ ይታያሉ።')}
          </div>
        ) : (
          <>
            <div className="setup-step">
              <h3>{t('Authorized clearance details', 'የተፈቀደ ማጽደቂያ ዝርዝሮች')}</h3>
              <label>{t('Decision source', 'የውሳኔ ምንጭ')}
                <input value={decisionSource} onChange={e => setDecisionSource(e.target.value)}/>
              </label>
              <label>{t('Effective date', 'የሚጸናበት ቀን')}
                <input value={effectiveDate} onChange={e => setEffectiveDate(e.target.value)}/>
              </label>
              <label>{t('Recorded by (separate recorder)', 'የመዘገበው (የተለየ መዝጋቢ)')}
                <input value={recorder} onChange={e => setRecorder(e.target.value)}/>
              </label>
            </div>

            {episodes.map(ep => (
              <article className="row-card" key={ep.id}>
                <div className="row-card-head">
                  <strong>{ep.label}</strong>
                  <span className={ep.status === 'cleared' ? 'pill pill-accent' : 'pill'}>
                    {ep.status === 'cleared' ? t('Cleared', 'ጸድቋል') : t('Active episode', 'ንቁ ክስተት')}
                  </span>
                </div>
                <p>{ep.privateNote}</p>
                {ep.clearance ? (
                  <div className="callout">
                    {t('Cleared', 'ጸድቋል')} · {ep.clearance.source} · {ep.clearance.effectiveDate} · {ep.clearance.recorder}
                  </div>
                ) : (
                  <div className="actions">
                    <button type="button" className="primary" onClick={() => recordClearance(ep.id)}>
                      <CheckCircle2 aria-hidden="true"/>{t('Record authorized clearance', 'የተፈቀደ ማጽደቂያ መዝግብ')}
                    </button>
                  </div>
                )}
              </article>
            ))}
          </>
        )}
      </section>
    </div>
  </>
}
