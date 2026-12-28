import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { motion } from 'motion/react'
import { CheckCircle2, Circle, MapPin } from 'lucide-react'
import { tr } from './i18n'
import './organizations.css'

export interface SportCatalogItem {
  code: string
  name_en: string
  name_am: string
  selectable: boolean
  status: 'available' | 'coming_soon'
  enabled: boolean
}

const defaultSports: SportCatalogItem[] = [
  { code: 'football', name_en: 'Football', name_am: 'እግር ኳስ', selectable: true, status: 'available', enabled: false },
  { code: 'basketball', name_en: 'Basketball', name_am: 'ቅርጫት ኳስ', selectable: false, status: 'coming_soon', enabled: false },
  { code: 'athletics', name_en: 'Athletics', name_am: 'አትሌቲክስ', selectable: false, status: 'coming_soon', enabled: false },
  { code: 'volleyball', name_en: 'Volleyball', name_am: 'መረብ ኳስ', selectable: false, status: 'coming_soon', enabled: false },
  { code: 'swimming', name_en: 'Swimming', name_am: 'ዋና', selectable: false, status: 'coming_soon', enabled: false },
  { code: 'general_fitness', name_en: 'General fitness', name_am: 'አጠቃላይ የአካል ብቃት', selectable: false, status: 'coming_soon', enabled: false },
  { code: 'other', name_en: 'Other sports', name_am: 'ሌሎች ስፖርቶች', selectable: false, status: 'coming_soon', enabled: false },
]

interface Setup {
  branch: string
  site: string
  football: boolean
  individual: boolean
  confirmed: boolean
}

interface SetupSnapshot {
  default_branch_name?: string | null
  default_site_name?: string | null
  preferences?: {
    location_confirmed?: boolean
    individual_coaching?: boolean
    team_coaching?: boolean
  }
  sports?: SportCatalogItem[]
  checklist?: {
    location_confirmed?: boolean
    sport_configured?: boolean
  }
}

export function setupKey(account: string, org: string) {
  return 'ams:setup:' + account + ':' + org
}
export function loadSetup(key: string): Setup {
  const defaults: Setup = { branch: 'Main branch', site: 'Main site', football: false, individual: false, confirmed: false }
  try { return { ...defaults, ...JSON.parse(sessionStorage.getItem(key) ?? '{}') } }
  catch { return defaults }
}

function fromSnapshot(snap: SetupSnapshot, current: Setup): { setup: Setup, sports: SportCatalogItem[] } {
  const sports = Array.isArray(snap.sports) && snap.sports.length ? snap.sports : defaultSports
  const football = sports.some(s => s.code === 'football' && s.enabled) || Boolean(snap.checklist?.sport_configured)
  return {
    setup: {
      branch: snap.default_branch_name || current.branch || 'Main branch',
      site: snap.default_site_name || current.site || 'Main site',
      football,
      individual: Boolean(snap.preferences?.individual_coaching),
      confirmed: Boolean(snap.preferences?.location_confirmed ?? snap.checklist?.location_confirmed),
    },
    sports
  }
}

export default function SetupPanel({ api, organizationId, storageKey, name, am, exit, onOpenEvents }: {
  api: SupabaseClient, organizationId: string, storageKey: string, name: string, am: boolean, exit: () => void, onOpenEvents?: () => void
}) {
  const t = tr(am)
  const [info, setInfo] = useState(() => loadSetup(storageKey))
  const [sports, setSports] = useState<SportCatalogItem[]>(defaultSports)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const steps = [info.confirmed, info.football]
  const count = steps.filter(Boolean).length

  function cache(next: Setup) {
    try { sessionStorage.setItem(storageKey, JSON.stringify(next)) } catch { /* cache optional */ }
  }

  useEffect(() => {
    let active = true
    async function load() {
      const res = await api.rpc('organization_setup_command', {
        payload: { operation: 'get_setup', organization_id: organizationId }
      })
      if (!active || res.error || !res.data) return
      const mapped = fromSnapshot(res.data as SetupSnapshot, loadSetup(storageKey))
      setInfo(mapped.setup)
      setSports(mapped.sports)
      cache(mapped.setup)
    }
    void load()
    return () => { active = false }
  }, [api, organizationId, storageKey])

  async function runCommand(payload: Record<string, unknown>, savedMessage: string, optimistic?: Partial<Setup>) {
    const previous = info
    if (optimistic) {
      const next = { ...info, ...optimistic }
      setInfo(next)
      cache(next)
    }
    setBusy(true)
    try {
      const res = await api.rpc('organization_setup_command', {
        payload: { ...payload, organization_id: organizationId }
      })
      if (res.error) throw res.error
      if (res.data) {
        const mapped = fromSnapshot(res.data as SetupSnapshot, optimistic ? { ...info, ...optimistic } : info)
        setInfo(mapped.setup)
        setSports(mapped.sports)
        cache(mapped.setup)
      }
      setStatus(savedMessage)
    } catch {
      if (optimistic) {
        setInfo(previous)
        cache(previous)
      }
      setStatus(t('Could not save your progress. Try again.', 'ሂደትዎን ማስቀመጥ አልተቻለም። እንደገና ይሞክሩ።'))
    } finally {
      setBusy(false)
    }
  }

  const comingSoon = sports.filter(s => !s.selectable)

  return <section className="panel setup">
    <div className="setup-head">
      <div>
        <small>{name} · {t('Organization setup', 'የድርጅት ማዋቀር')}</small>
        <h2>{t('Finish setting up your workspace', 'የሥራ ቦታዎን ማዋቀር ያጠናቅቁ')}</h2>
        <p>{t('Continue where you left off. You can add staff and teams later.', 'ካቆሙበት ይቀጥሉ። ሠራተኞችን እና ቡድኖችን በኋላ ማከል ይችላሉ።')}</p>
      </div>
      <span className="pill pill-accent">{am ? `${count} ከ 2 ተጠናቋል` : `${count} of 2 complete`}</span>
    </div>
    <div className="progress-track" aria-hidden="true">
      <motion.div
        className="progress-fill"
        initial={false}
        animate={{ width: `${(count / 2) * 100}%` }}
        transition={{ type: 'spring', bounce: 0, duration: 0.4 }}
      />
    </div>
    <progress className="sr-only" aria-label={t('Setup progress', 'የማዋቀር ሂደት')} max={2} value={count}/>
    <div className="setup-step">
      <h3>{info.confirmed ? <CheckCircle2/> : <MapPin/>} {t('Your first location', 'የመጀመሪያ ቦታዎ')}</h3>
      <form className="org-form" onSubmit={e => {
        e.preventDefault()
        const branch = info.branch.trim()
        const site = info.site.trim()
        if (!branch || !site) return setStatus(t('Name both locations before confirming.', 'ከማረጋገጥዎ በፊት ሁለቱንም ቦታዎች ይሰይሙ።'))
        void runCommand(
          { operation: 'confirm_default_location', branch_name: branch, site_name: site },
          t('Default location confirmed.', 'ዋና ቦታው ተረጋግጧል።'),
          { branch, site, confirmed: true }
        )
      }}>
        <div className="org-grid">
          <label>{t('Default branch', 'ዋና ቅርንጫፍ')}<input required maxLength={80} value={info.branch}
            onChange={e => setInfo({ ...info, branch: e.target.value, confirmed: false })}/></label>
          <label>{t('Default site', 'ዋና ጣቢያ')}<input required maxLength={80} value={info.site}
            onChange={e => setInfo({ ...info, site: e.target.value, confirmed: false })}/></label>
        </div>
        <button className="primary" disabled={busy}>{t('Confirm location', 'ቦታውን አረጋግጥ')}</button>
      </form>
    </div>
    <div className="setup-step">
      <h3>{info.football ? <CheckCircle2/> : <Circle/>} {am ? 'ስፖርት' : 'Sports and activities'}</h3>
      <label className="check"><input type="checkbox" disabled={busy} checked={info.football}
        onChange={e => void runCommand(
          { operation: 'set_sports', sports: e.target.checked ? ['football'] : [] },
          t('Sport availability updated.', 'የስፖርት ምርጫ ተዘምኗል።'),
          { football: e.target.checked }
        )}/>{am ? 'እግር ኳስ' : 'Football'}</label>
      <div className="sport-list">{comingSoon.map(sport => <label className="check" key={sport.code}>
        <input disabled type="checkbox"/>{am ? sport.name_am : sport.name_en} · {am ? 'በቅርብ ቀን' : 'Coming soon'}
      </label>)}</div>
    </div>
    <div className="setup-step">
      <h3>{t('Optional setup', 'አማራጭ ማዋቀር')}</h3>
      <label className="check"><input type="checkbox" disabled={busy} checked={info.individual}
        onChange={e => void runCommand(
          { operation: 'update_preferences', individual_coaching: e.target.checked, team_coaching: true },
          t('Coaching preference saved.', 'የአሰልጣኝነት ምርጫ ተቀምጧል።'),
          { individual: e.target.checked }
        )}/>{t('Work with individual athletes', 'ከግለሰብ አትሌቶች ጋር ሥራ')}</label>
      <p>{info.individual ? t('Teams are optional for individual athletes.', 'ለግለሰብ አትሌቶች ቡድኖች አማራጭ ናቸው።') : t('You can set up teams and staff assignments later.', 'ቡድኖችን እና የሠራተኞች ምደባን በኋላ ማዋቀር ይችላሉ።')}</p>
      <div className="callout" style={{ marginTop: '0.75rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
          <span>{t('Import historical assessment results (optional) — bring in legacy Excel or CSV scores from Events & Capture.', 'ያለፉ የምዘና ውጤቶችን አስገባ (አማራጭ) — የቀድሞ የExcel ወይም CSV ውጤቶችን ከክስተቶች እና ምዝገባ ያስገቡ።')}</span>
          {onOpenEvents && (
            <button type="button" className="secondary" onClick={onOpenEvents}>
              {t('Open Events & Capture', 'ክስተቶች እና ምዝገባን ክፈት')}
            </button>
          )}
        </div>
      </div>
    </div>
    <p role="status">{status}</p>
    <button className="primary" onClick={exit}>{count === 2 ? t('Return to workspace', 'ወደ ሥራ ቦታ ተመለስ') : t('Finish later', 'በኋላ አጠናቅቅ')}</button>
  </section>
}
