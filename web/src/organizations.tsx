import { useCallback, useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { motion } from 'motion/react'
import { Building2, Plus, CheckCircle2 } from 'lucide-react'
import { tr } from './i18n'
import './organizations.css'

const orgTypes = [
  ['academy', 'Academy'],
  ['club', 'Club'],
  ['school', 'School'],
  ['gym', 'Gym'],
  ['federation', 'Federation'],
  ['multi_sport_provider', 'Multi-sport provider'],
  ['other', 'Other'],
] as const

const typeLabel = (code: string) => orgTypes.find(([value]) => value === code)?.[1] ?? code

interface Profile {
  name: string
  type: string
  location: string
  email: string
  administrator: string
  adminEmail: string
}
interface Application extends Profile {
  id: string
  source: 'direct' | 'application'
  decision: 'pending' | 'declined' | 'approved'
  provision?: { organization: string, branch: string, site: string, invitation: string }
}

interface RawApplication {
  application_id: string
  name: string
  org_type: string
  location: string
  contact_email: string
  primary_admin_name: string
  primary_admin_email: string
  source: 'direct' | 'application'
  decision: 'pending' | 'declined' | 'approved'
  organization_id?: string | null
  branch_id?: string | null
  site_id?: string | null
  invitation_id?: string | null
}

function mapApplication(raw: RawApplication): Application {
  return {
    id: raw.application_id,
    name: raw.name,
    type: raw.org_type,
    location: raw.location,
    email: raw.contact_email,
    administrator: raw.primary_admin_name,
    adminEmail: raw.primary_admin_email,
    source: raw.source,
    decision: raw.decision,
    provision: raw.organization_id && raw.branch_id && raw.site_id && raw.invitation_id
      ? { organization: raw.organization_id, branch: raw.branch_id, site: raw.site_id, invitation: raw.invitation_id }
      : undefined
  }
}

function ProfileForm({ api, direct, existing = [], done, cancel, am = false }: {
  api?: SupabaseClient
  direct: boolean
  existing?: Application[]
  done: () => void
  cancel: () => void
  am?: boolean
}) {
  const t = tr(am)
  const [id] = useState(() => crypto.randomUUID())
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  return <form className="org-form" onSubmit={async event => {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const field = (key: string) => String(data.get(key) ?? '').trim()
    const profile = {
      name: field('name'),
      type: field('type'),
      location: field('location'),
      email: field('email'),
      administrator: field('administrator'),
      adminEmail: field('adminEmail')
    }
    if (!Object.values(profile).every(Boolean)) {
      return setError(t('Complete each required field.', 'እያንዳንዱን አስፈላጊ መስክ ይሙሉ።'))
    }
    if (existing.some(item => item.id !== id && item.decision !== 'declined' &&
      item.name.toLowerCase() === profile.name.toLowerCase() &&
      item.location.toLowerCase() === profile.location.toLowerCase())) {
      return setError(t('Unable to add this request. Check the organization details.', 'ይህን ጥያቄ ማከል አልተቻለም። የድርጅቱን ዝርዝር ያረጋግጡ።'))
    }
    if (!api) {
      return setError(t('Service connection is unavailable. Try again later.', 'የአገልግሎት ግንኙነት አይገኝም። ቆይተው ይሞክሩ።'))
    }
    setBusy(true)
    setError('')
    try {
      const payload = {
        ...(direct ? { operation: 'create_direct' } : {}),
        request_id: id,
        name: profile.name,
        org_type: profile.type,
        location: profile.location,
        contact_email: profile.email,
        primary_admin_name: profile.administrator,
        primary_admin_email: profile.adminEmail
      }
      const res = direct
        ? await api.rpc('organization_provisioning_command', { payload })
        : await api.rpc('submit_organization_application', { payload })
      if (res.error) throw res.error
      done()
    } catch {
      setError(t('Unable to save this request. Check the organization details and try again.', 'ይህን ጥያቄ ማስቀመጥ አልተቻለም። የድርጅቱን ዝርዝር ያረጋግጡና እንደገና ይሞክሩ።'))
    } finally {
      setBusy(false)
    }
  }}>
    <h2>{direct ? t('Create organization', 'ድርጅት ፍጠር') : t('Apply for a workspace', 'ለሥራ ቦታ ያመልክቱ')}</h2>
    <p>{direct
      ? t('Provision an organization, default branch and site, and initial administrator invitation.', 'ድርጅት፣ ዋና ቅርንጫፍ እና ጣቢያ እንዲሁም የመጀመሪያ አስተዳዳሪ ግብዣ ያዘጋጁ።')
      : t('Submit your organization details for Core Fit System Administrator review.', 'ለ Core Fit ሲስተም አስተዳዳሪ ግምገማ የድርጅትዎን ዝርዝር ያስገቡ።')}</p>
    <fieldset disabled={busy}>
      <div className="org-grid">
        <label>{t('Organization name', 'የድርጅት ስም')}<input required name="name" maxLength={100}/></label>
        <label>{t('Organization type', 'የድርጅት ዓይነት')}<select name="type" required defaultValue="">
          <option value="" disabled>{t('Select type', 'ዓይነት ይምረጡ')}</option>
          {orgTypes.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <label>{t('Location', 'ቦታ')}<input required name="location" maxLength={120}/></label>
        <label>{t('Organization contact email', 'የድርጅቱ የመገናኛ ኢሜይል')}<input required type="email" name="email" placeholder="info@organization.org"/></label>
        <label>{t('Primary administrator name', 'የዋና አስተዳዳሪ ስም')}<input required name="administrator" maxLength={100} placeholder={t('Full name', 'ሙሉ ስም')}/></label>
        <label>{t('Administrator email', 'የአስተዳዳሪ ኢሜይል')}<input required name="adminEmail" type="email" placeholder="admin@organization.org"/></label>
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="actions"><button className="primary">{direct ? t('Create and prepare invitation', 'ፍጠርና ግብዣ አዘጋጅ') : t('Submit application', 'ማመልከቻ ላክ')}</button>
        <button type="button" onClick={cancel}>{t('Cancel', 'ሰርዝ')}</button></div>
    </fieldset>
  </form>
}

export function Apply({ api, close }: { api?: SupabaseClient, close: () => void }) {
  const [sent, setSent] = useState(false)
  return <main className="org-public">
    <div className="brand"><img alt="" src="/corefit-192.png" width="36"/>Core Fit AMS</div>
    <section className="panel">{sent ? <>
      <CheckCircle2/><h2>Application pending review</h2>
      <p>Your application has been submitted. Access requires approval and an accepted invitation.</p>
      <button className="primary" onClick={close}>Back to sign-in</button>
    </> : <ProfileForm api={api} direct={false} done={() => setSent(true)} cancel={close}/>}</section>
  </main>
}

export default function Organizations({ api, am = false }: { api: SupabaseClient, am?: boolean }) {
  const t = tr(am)
  const [rows, setRows] = useState<Application[]>([])
  const [loading, setLoading] = useState(true)
  const [adding, setAdding] = useState(false)
  const [tab, setTab] = useState<'approved' | 'pending' | 'declined'>('pending')
  const [error, setError] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const res = await api.rpc('organization_provisioning_command', {
        payload: { operation: 'list_applications' }
      })
      if (res.error) throw res.error
      const list = Array.isArray(res.data?.applications) ? res.data.applications as RawApplication[] : []
      setRows(list.map(mapApplication))
      setError(false)
    } catch {
      setError(true)
    } finally {
      setLoading(false)
    }
  }, [api])

  useEffect(() => { void refresh() }, [refresh])

  const visible = rows.filter(row => row.decision === tab)
  async function decide(row: Application, next: 'approved' | 'declined') {
    setBusyId(row.id)
    setError(false)
    try {
      const res = await api.rpc('organization_provisioning_command', {
        payload: {
          operation: next === 'approved' ? 'approve_application' : 'decline_application',
          request_id: crypto.randomUUID(),
          application_id: row.id
        }
      })
      if (res.error) throw res.error
      await refresh()
      setTab(next)
    } catch {
      setError(true)
    } finally {
      setBusyId(null)
    }
  }

  if (adding) return <section className="panel"><ProfileForm api={api} direct existing={rows} am={am} cancel={() => setAdding(false)}
    done={() => { setAdding(false); void refresh(); setTab('approved') }}/></section>
  const tabLabels = am
    ? { pending: 'ማመልከቻዎች', approved: 'ድርጅቶች', declined: 'ውድቅ የተደረጉ' }
    : { pending: 'Applications', approved: 'Organizations', declined: 'Declined' }
  return <>
    <div className="org-toolbar"><p>{t('System administrator provisioning · Approvals create the default branch, site, and initial administrator invitation.', 'የሲስተም አስተዳዳሪ አቅርቦት · ማጽደቂያዎች ዋና ቅርንጫፍ፣ ጣቢያ እና የመጀመሪያ አስተዳዳሪ ግብዣ ይፈጥራሉ።')}</p>
      <button onClick={() => setAdding(true)} className="primary"><Plus/>{t('New organization', 'አዲስ ድርጅት')}</button></div>
    <section className="panel">
      <div className="segmented" role="group" aria-label={t('Organization status filter', 'የድርጅት ሁኔታ ማጣሪያ')}>{(['pending', 'approved', 'declined'] as const).map(state =>
        <button key={state} aria-pressed={tab === state} onClick={() => setTab(state)}>
          {tab === state && <motion.span layoutId="org-tab-thumb" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} className="segmented-thumb" aria-hidden="true" />}
          {tabLabels[state]} ({rows.filter(row => row.decision === state).length})
        </button>)}</div>
      {error && <p role="alert">{t('Could not save this decision. Try again.', 'ይህን ውሳኔ ማስቀመጥ አልተቻለም። እንደገና ይሞክሩ።')}</p>}
      {loading && !rows.length && <p role="status">{t('Loading organizations…', 'ድርጅቶች በመጫን ላይ…')}</p>}
      {!loading && !visible.length && <p>{am ? 'በዚህ ትር ውስጥ ምንም መዝገብ የለም።' : `No ${tab} records in this tab.`}</p>}
      {visible.map(row => <article className="row-card" key={row.id}>
        <div className="row-card-head">
          <h2><Building2/> {row.name}</h2>
          <span className="pill">{typeLabel(row.type)} · {row.location}</span>
        </div>
        <p>{t('Contact', 'መገናኛ')} · {row.email}</p>
        <p>{t('Primary administrator', 'ዋና አስተዳዳሪ')} · {row.administrator} ({row.adminEmail})</p>
        {row.provision && <div className="callout">{t('Main branch · Main site · Administrator invitation prepared', 'ዋና ቅርንጫፍ · ዋና ጣቢያ · የአስተዳዳሪ ግብዣ ተዘጋጅቷል')}</div>}
        {row.decision === 'pending' && <div className="actions">
          <button className="primary" disabled={busyId === row.id} onClick={() => void decide(row, 'approved')}>{t('Approve application', 'ማመልከቻውን አጽድቅ')}</button>
          <button className="secondary" disabled={busyId === row.id} onClick={() => void decide(row, 'declined')}>{t('Decline', 'ውድቅ አድርግ')}</button>
        </div>}
      </article>)}
    </section>
  </>
}
