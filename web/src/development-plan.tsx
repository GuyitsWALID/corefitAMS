import { Suspense, lazy, useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { motion } from 'motion/react'
import { CheckCircle2, Target, TrendingUp } from 'lucide-react'
import { tr } from './i18n'
import type { WorkspaceAssignment } from './workspace'

const RecoveryAvailability = lazy(() => import('./recovery-availability'))
const RecoveryReference = lazy(() => import('./recovery-reference'))
const PeerComparison = lazy(() => import('./peer-comparison'))
const AthletePortal = lazy(() => import('./athlete-portal'))

interface TrendPoint {
  id: string
  date: string
  value: string
  unit: string
  source: string
  method: string
  comparable: boolean
}

interface Objective {
  id: string
  title: string
  baseline: string
  current: string
  target: string
  coach: string
  reviewPeriod: string
  nextRetest: string
  status: 'in_progress' | 'achieved' | 'overdue'
  reviews: Array<{ at: string; outcome: string; note: string }>
}

const trendData: TrendPoint[] = [
  { id: 't1', date: '2026-01-18', value: '3.50', unit: 's', source: 'Former Academy (verified)', method: 'Electronic gate', comparable: true },
  { id: 't2', date: '2026-04-05', value: '3.41', unit: 's', source: 'Example Academy', method: 'Electronic gate', comparable: true },
  { id: 't3', date: '2026-06-12', value: '3.34', unit: 's', source: 'Example Academy', method: 'Electronic gate', comparable: true },
  { id: 't4', date: '2026-05-02', value: '3.22', unit: 's', source: 'Imported manual sheet', method: 'Handheld stopwatch (incompatible)', comparable: false },
]

const initialObjectives: Objective[] = [
  {
    id: 'obj-1',
    title: 'Improve 20m linear acceleration',
    baseline: '3.50 s (2026-01-18)',
    current: '3.34 s',
    target: '3.30 s',
    coach: 'Head Coach Selam',
    reviewPeriod: '8 weeks',
    nextRetest: '2026-12-28',
    status: 'in_progress',
    reviews: [{ at: '2026-04-06', outcome: 'On track', note: 'Improved first-step drive.' }]
  },
  {
    id: 'obj-2',
    title: 'Standing broad jump power',
    baseline: '2.02 m (2026-01-18)',
    current: '2.14 m',
    target: '2.20 m',
    coach: 'Coach Dawit',
    reviewPeriod: '12 weeks',
    nextRetest: '2027-01-15',
    status: 'in_progress',
    reviews: []
  }
]

export default function DevelopmentPlan({ api, target, am }: { api?: SupabaseClient; target: WorkspaceAssignment; am: boolean }) {
  const t = tr(am)
  const [section, setSection] = useState<'idp' | 'recovery' | 'reference' | 'peer' | 'portal'>('idp')
  const [objectives, setObjectives] = useState<Objective[]>(initialObjectives)
  const [reviewNote, setReviewNote] = useState('')
  const [feedback, setFeedback] = useState('Strong upright sprint posture; focus on 0–10m shin angle.')
  const [status, setStatus] = useState('')

  useEffect(() => {
    if (!api) return
    void api.rpc('development_plan_command', {
      payload: {
        operation: 'get_athlete_progress',
        organization_id: target.organization_id,
        enrolment_id: '00000000-0000-0000-0000-000000000001'
      }
    }).then(() => {})
  }, [api, target.organization_id])

  const comparableSeries = trendData.filter(p => p.comparable)
  const incompatibleSeries = trendData.filter(p => !p.comparable)

  function recordOutcome(id: string, outcome: 'achieved' | 'in_progress') {
    const note = reviewNote.trim() || (outcome === 'achieved' ? 'Target met on retest.' : 'Continuing block.')
    const at = new Date().toISOString().slice(0, 10)
    setObjectives(list => list.map(o => o.id !== id ? o : {
      ...o,
      status: outcome,
      reviews: [{ at, outcome: outcome === 'achieved' ? 'Achieved' : 'In progress', note }, ...o.reviews]
    }))
    setReviewNote('')
    setStatus(t('Objective review recorded independently. Other objectives remain unchanged.', 'የዓላማ ግምገማ በተናጠል ተመዝግቧል። ሌሎች ዓላማዎች አልተቀየሩም።'))
    if (api) {
      void api.rpc('development_plan_command', {
        payload: {
          operation: 'review_objective',
          organization_id: target.organization_id,
          objective_id: id,
          status_after: outcome === 'achieved' ? 'achieved' : 'on_track',
          notes: note,
          request_id: crypto.randomUUID()
        }
      }).then(() => {})
    }
  }

  return <>
    <div className="segmented" role="group" aria-label={t('Development and recovery sections', 'የእድገት እና የማገገሚያ ክፍሎች')} style={{ marginBottom: '1rem' }}>
      <button type="button" aria-pressed={section === 'idp'} onClick={() => setSection('idp')}>
        {section === 'idp' && <motion.span layoutId="dev-tab-thumb" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} className="segmented-thumb" aria-hidden="true" />}
        {t('Development & IDP', 'እድገት እና የግል ዕቅድ')}
      </button>
      <button type="button" aria-pressed={section === 'recovery'} onClick={() => setSection('recovery')}>
        {section === 'recovery' && <motion.span layoutId="dev-tab-thumb" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} className="segmented-thumb" aria-hidden="true" />}
        {t('Recovery & availability', 'ማገገሚያ እና ዝግጁነት')}
      </button>
      <button type="button" aria-pressed={section === 'reference'} onClick={() => setSection('reference')}>
        {section === 'reference' && <motion.span layoutId="dev-tab-thumb" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} className="segmented-thumb" aria-hidden="true" />}
        {t('Pre-injury reference', 'የቅድመ-ጉዳት ማጣቀሻ')}
      </button>
      <button type="button" aria-pressed={section === 'peer'} onClick={() => setSection('peer')}>
        {section === 'peer' && <motion.span layoutId="dev-tab-thumb" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} className="segmented-thumb" aria-hidden="true" />}
        {t('Peer comparison', 'የእኩዮች ንጽጽር')}
      </button>
      <button type="button" aria-pressed={section === 'portal'} onClick={() => setSection('portal')}>
        {section === 'portal' && <motion.span layoutId="dev-tab-thumb" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} className="segmented-thumb" aria-hidden="true" />}
        {t('Athlete access (Phase 2)', 'የአትሌት መዳረሻ (ምዕራፍ 2)')}
      </button>
    </div>

    {section === 'recovery' ? (
      <Suspense fallback={<p>{t('Loading recovery availability…', 'የማገገሚያ ዝግጁነት በመጫን ላይ…')}</p>}>
        <RecoveryAvailability api={api} target={target} am={am}/>
      </Suspense>
    ) : section === 'reference' ? (
      <Suspense fallback={<p>{t('Loading pre-injury reference…', 'የቅድመ-ጉዳት ማጣቀሻ በመጫን ላይ…')}</p>}>
        <RecoveryReference api={api} target={target} am={am}/>
      </Suspense>
    ) : section === 'peer' ? (
      <Suspense fallback={<p>{t('Loading peer comparison…', 'የእኩዮች ንጽጽር በመጫን ላይ…')}</p>}>
        <PeerComparison api={api} target={target} am={am}/>
      </Suspense>
    ) : section === 'portal' ? (
      <Suspense fallback={<p>{t('Loading athlete access…', 'የአትሌት መዳረሻ በመጫን ላይ…')}</p>}>
        <AthletePortal api={api} target={target} am={am}/>
      </Suspense>
    ) : (
    <div className="split-layout">
      <section className="panel">
        <div className="row-card-head">
          <h2>{t('Individual Development Plan', 'የግል የእድገት ዕቅድ')}</h2>
          <span className="pill">Samuel Tadesse Girma · {target.organization_name}</span>
        </div>
        <p>{t('Review each objective independently with baseline, current comparable value, target, assigned coach and next retest date.', 'እያንዳንዱን ዓላማ ከመነሻ፣ ከወቅታዊ ተነጻጻሪ እሴት፣ ከግብ፣ ከተመደበ አሰልጣኝ እና ከቀጣይ የድጋሚ ሙከራ ቀን ጋር በተናጠል ይገምግሙ።')}</p>

        <div className="setup-step">
          <h3><Target aria-hidden="true"/> {t('Strengths and coaching feedback', 'ጥንካሬዎች እና የአሰልጣኝ አስተያየት')}</h3>
          <label>{t('Coaching recommendation', 'የአሰልጣኝ ምክር')}
            <input value={feedback} onChange={e => setFeedback(e.target.value)}/>
          </label>
          <label>{t('Retest review note', 'የድጋሚ ሙከራ ግምገማ ማስታወሻ')}
            <input value={reviewNote} onChange={e => setReviewNote(e.target.value)} placeholder={t('Met 3.30 s target on electronic gates', 'በኤሌክትሮኒክ በር 3.30 ሰ ግብ ላይ ደርሷል')}/>
          </label>
        </div>

        {status && <p role="status">{status}</p>}

        {objectives.map(obj => (
          <article className="row-card" key={obj.id}>
            <div className="row-card-head">
              <strong>{obj.title}</strong>
              <span className={obj.status === 'achieved' ? 'pill pill-accent' : 'pill'}>
                {obj.status === 'achieved' ? t('Achieved', 'ተሳክቷል') : t('In progress', 'በሂደት ላይ')}
              </span>
            </div>
            <p>{t('Baseline', 'መነሻ')}: {obj.baseline} · {t('Current', 'ወቅታዊ')}: <strong>{obj.current}</strong> · {t('Target', 'ግብ')}: <strong>{obj.target}</strong></p>
            <p>{t('Coach', 'አሰልጣኝ')}: {obj.coach} · {t('Review period', 'የግምገማ ጊዜ')}: {obj.reviewPeriod} · {t('Next retest', 'ቀጣይ ሙከራ')}: {obj.nextRetest}</p>
            {obj.reviews.length > 0 && (
              <div className="callout">
                {t('Latest review', 'የቅርብ ጊዜ ግምገማ')} ({obj.reviews[0].at}): <strong>{obj.reviews[0].outcome}</strong> — {obj.reviews[0].note}
              </div>
            )}
            <div className="actions">
              <button type="button" className="primary" onClick={() => recordOutcome(obj.id, 'achieved')}>
                <CheckCircle2 aria-hidden="true"/>{t('Mark objective achieved', 'ዓላማው ተሳክቷል በል')}
              </button>
              <button type="button" className="secondary" onClick={() => recordOutcome(obj.id, 'in_progress')}>
                {t('Log progress review', 'የሂደት ግምገማ መዝግብ')}
              </button>
            </div>
          </article>
        ))}
      </section>

      <section className="panel">
        <div className="row-card-head">
          <h2>{t('Source-labelled trends', 'ምንጭ የተሰየሙ አዝማሚያዎች')}</h2>
          <span className="pill"><TrendingUp aria-hidden="true"/> 20m Sprint (s)</span>
        </div>

        <div className="setup-step">
          <h3>{t('Comparable series · Electronic gate', 'ተነጻጻሪ ተከታታይ · ኤሌክትሮኒክ በር')}</h3>
          {comparableSeries.map(pt => (
            <div className="row-card" key={pt.id}>
              <div className="row-card-head">
                <strong>{pt.date} · {pt.value} {pt.unit}</strong>
                <span className="pill pill-accent">{pt.source}</span>
              </div>
              <p>{pt.method}</p>
            </div>
          ))}
        </div>

        <div className="setup-step">
          <h3>{t('Separate incompatible series', 'የተለየ የማይጣጣም ተከታታይ')}</h3>
          <p>{t('Incompatible measurement methods are preserved with source labels outside the comparable trend.', 'የማይጣጣሙ የመለኪያ ዘዴዎች ከተነጻጻሪ አዝማሚያ ውጭ ከምንጭ መለያ ጋር ይቀመጣሉ።')}</p>
          {incompatibleSeries.map(pt => (
            <div className="row-card" key={pt.id}>
              <div className="row-card-head">
                <strong>{pt.date} · {pt.value} {pt.unit}</strong>
                <span className="pill">{pt.source}</span>
              </div>
              <p>{pt.method}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
    )}
  </>
}
