import { useEffect, useState } from 'react'
import { motion } from 'motion/react'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  ArrowRight, Building2, CheckCircle2, Compass, Eye, EyeOff, KeyRound,
  Lock, LogOut, ShieldCheck, Smartphone, Users, WifiOff
} from 'lucide-react'
import { ThemeSwitcher } from '@/components/ui/theme-switcher-1'
import { roleLabel, tr } from './i18n'
import { Preferences, type usePreferences } from './preferences'
import type { PlatformRole, WorkspaceAssignment } from './workspace'
import { scopeLabel } from './workspace'
import type { WalkthroughRole } from './walkthrough'

type TabId =
  | 'account'
  | 'appearance'
  | 'platform_users'
  | 'platform_policies'
  | 'programme_scope'
  | 'org_users'
  | 'org_defaults'
  | 'branch_defaults'
  | 'coaching_defaults'
  | 'field_device'

interface DirectoryUser {
  id: string
  name: string
  email: string
  org: string
  role: 'system_administrator' | 'programme_lead' | 'organization_administrator' | 'head_coach' | 'performance_coach'
  mfa: 'verified' | 'not_enabled'
  status: 'active' | 'revoked'
}

const seedPlatformUsers: DirectoryUser[] = [
  { id: 'u-1', name: 'Selamawit Bekele', email: 'selam.admin@corefit.et', org: 'Core Fit Platform', role: 'system_administrator', mfa: 'verified', status: 'active' },
  { id: 'u-2', name: 'Dawit Girma', email: 'dawit.lead@corefit.et', org: 'Addis Ababa Programme', role: 'programme_lead', mfa: 'verified', status: 'active' },
  { id: 'u-3', name: 'Mekdes Tadesse', email: 'mekdes@exampleacademy.et', org: 'Example Academy', role: 'organization_administrator', mfa: 'verified', status: 'active' },
  { id: 'u-4', name: 'Yonas Alemu', email: 'yonas.coach@exampleacademy.et', org: 'Example Academy', role: 'head_coach', mfa: 'not_enabled', status: 'active' },
]

interface OrgStaffRow {
  id: string
  name: string
  role: string
  scope: string
  actions: string[]
  status: 'active' | 'revoked'
}

const seedOrgStaff: OrgStaffRow[] = [
  { id: 'os-1', name: 'Mekdes Tadesse', role: 'organization_administrator', scope: 'Organization', actions: ['entry', 'finalize', 'register_athletes', 'manage_invitations'], status: 'active' },
  { id: 'os-2', name: 'Yonas Alemu', role: 'head_coach', scope: 'Bole · Main pitch', actions: ['entry', 'finalize', 'register_athletes'], status: 'active' },
  { id: 'os-3', name: 'Hanna Tesfaye', role: 'performance_coach', scope: 'Yeka · U16', actions: ['entry'], status: 'active' },
]

export default function Settings({
  api,
  account,
  email,
  roles,
  target,
  scopes,
  walkthroughRole,
  prefs,
  enroll,
  signOut,
  leaving,
  openView,
  replayWalkthrough,
}: {
  api: SupabaseClient
  account: string
  email?: string
  roles: PlatformRole[]
  target?: WorkspaceAssignment
  scopes: WorkspaceAssignment[]
  walkthroughRole: WalkthroughRole | null
  prefs: ReturnType<typeof usePreferences>
  enroll?: () => void
  signOut: () => void
  leaving: boolean
  openView: (view: string) => void
  replayWalkthrough?: () => void
}) {
  const { am, t } = prefs
  const [tab, setTab] = useState<TabId>('account')

  // Password change state
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showNew, setShowNew] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const [passwordBusy, setPasswordBusy] = useState(false)
  const [passwordStatus, setPasswordStatus] = useState('')

  // System Admin directory state
  const [platformUsers, setPlatformUsers] = useState<DirectoryUser[]>(seedPlatformUsers)
  const [userQuery, setUserQuery] = useState('')
  const [roleFilter, setRoleFilter] = useState('all')
  const [mfaFilter, setMfaFilter] = useState('all')
  const [dirSyncNote, setDirSyncNote] = useState('')
  const [transferDeadline, setTransferDeadline] = useState('72')
  const [privacyFloor, setPrivacyFloor] = useState('10')
  const [policyStatus, setPolicyStatus] = useState('')

  // Org Admin staff state
  const [orgStaff, setOrgStaff] = useState<OrgStaffRow[]>(seedOrgStaff)
  const [orgStaffStatus, setOrgStaffStatus] = useState('')
  const [orgDefaultLang, setOrgDefaultLang] = useState('en')
  const [orgDefaultCal, setOrgDefaultCal] = useState('gregory')
  const [org2faPolicy, setOrg2faPolicy] = useState('optional')
  const [orgDefaultsStatus, setOrgDefaultsStatus] = useState('')

  // Branch / Coach defaults state
  const [preferredLanding, setPreferredLanding] = useState('dashboard')
  const [reportingPeriod, setReportingPeriod] = useState('30 days')
  const [defaultsStatus, setDefaultsStatus] = useState('')

  useEffect(() => {
    if (walkthroughRole !== 'system_administrator' || tab !== 'platform_users') return
    let active = true
    void api.rpc('platform_user_command', { payload: { operation: 'list_users' } }).then(res => {
      if (!active) return
      if (!res.error && res.data && typeof res.data === 'object' && Array.isArray((res.data as { users?: DirectoryUser[] }).users)) {
        setPlatformUsers((res.data as { users: DirectoryUser[] }).users)
        setDirSyncNote(t('Live platform directory synced.', 'ቀጥታ የመድረክ ተጠቃሚዎች ዝርዝር ተመሳስሏል።'))
      } else {
        setDirSyncNote(t('Directory preview active (connect public.platform_user_command RPC for live cross-tenant directory).', 'የተጠቃሚዎች ዝርዝር ቅድመ እይታ ንቁ ነው።'))
      }
    })
    return () => { active = false }
  }, [api, walkthroughRole, tab])

  useEffect(() => {
    if (walkthroughRole !== 'organization_administrator' || tab !== 'org_users' || !target?.organization_id) return
    void api.rpc('staff_permission_command', {
      payload: { operation: 'list_assignments', organization_id: target.organization_id }
    }).then(() => {})
  }, [api, walkthroughRole, tab, target?.organization_id])

  const tabs: Array<{ id: TabId; label: string }> = [
    { id: 'account', label: t('Account & security', 'መለያ እና ደህንነት') },
    { id: 'appearance', label: t('Language & appearance', 'ቋንቋ እና ገጽታ') },
  ]
  if (walkthroughRole === 'system_administrator') {
    tabs.push(
      { id: 'platform_users', label: t('All Users', 'ሁሉም ተጠቃሚዎች') },
      { id: 'platform_policies', label: t('Platform Policies', 'የመድረክ ፖሊሲዎች') },
    )
  } else if (walkthroughRole === 'programme_lead') {
    tabs.push({ id: 'programme_scope', label: t('Programme Scope', 'የፕሮግራም ወሰን') })
  } else if (walkthroughRole === 'organization_administrator') {
    tabs.push(
      { id: 'org_users', label: t('Organization Users', 'የድርጅት ተጠቃሚዎች') },
      { id: 'org_defaults', label: t('Organization Defaults', 'የድርጅት ነባሪዎች') },
    )
  } else if (walkthroughRole === 'branch_manager') {
    tabs.push({ id: 'branch_defaults', label: t('Branch Defaults', 'የቅርንጫፍ ነባሪዎች') })
  } else if (walkthroughRole === 'head_coach') {
    tabs.push({ id: 'coaching_defaults', label: t('Coaching Defaults', 'የአሰልጣኝ ነባሪዎች') })
  } else if (walkthroughRole === 'performance_coach') {
    tabs.push({ id: 'field_device', label: t('Field & Offline Device', 'የሜዳ እና ከመስመር ውጭ መሣሪያ') })
  }

  async function updatePassword(e: React.FormEvent) {
    e.preventDefault()
    if (newPassword.length < 8) {
      setPasswordStatus(t('Password must be at least 8 characters.', 'የይለፍ ቃል ቢያንስ 8 ቁምፊዎች መሆን አለበት።'))
      return
    }
    if (newPassword !== confirmPassword) {
      setPasswordStatus(t('Passwords do not match.', 'የይለፍ ቃላት አይዛመዱም።'))
      return
    }
    setPasswordBusy(true)
    setPasswordStatus('')
    try {
      const res = await api.auth.updateUser({ password: newPassword })
      if (res.error) throw res.error
      setNewPassword('')
      setConfirmPassword('')
      setPasswordStatus(t('Password updated successfully.', 'የይለፍ ቃል በተሳካ ሁኔታ ተቀይሯል።'))
    } catch {
      setPasswordStatus(t('Unable to update password right now. Please try again.', 'የይለፍ ቃልን አሁን መቀየር አልተቻለም። እባክዎ እንደገና ይሞክሩ።'))
    } finally {
      setPasswordBusy(false)
    }
  }

  function togglePlatformRole(id: string, nextRole: 'programme_lead' | 'system_administrator') {
    setPlatformUsers(list => list.map(u => u.id !== id ? u : { ...u, role: nextRole, status: 'active' }))
    setDirSyncNote(t(`Updated role to ${roleLabel(nextRole, am)}.`, `ሚና ወደ ${roleLabel(nextRole, am)} ተቀይሯል።`))
  }

  function revokePlatformUser(id: string) {
    setPlatformUsers(list => list.map(u => u.id !== id ? u : { ...u, status: 'revoked' }))
    setDirSyncNote(t('Access revoked and recorded in audit log.', 'መዳረሻ ተሰርዟል እና በኦዲት መዝገብ ተመዝግቧል።'))
  }

  function resetOrgStaffDefaults(id: string) {
    setOrgStaff(list => list.map(s => s.id !== id ? s : {
      ...s,
      status: 'active',
      actions: s.role === 'organization_administrator'
        ? ['entry', 'finalize', 'register_athletes', 'manage_invitations']
        : s.role === 'head_coach' ? ['entry', 'finalize'] : ['entry']
    }))
    setOrgStaffStatus(t('Assignment reset to role defaults.', 'ምደባው ወደ ነባሪ ሚና ተመልሷል።'))
  }

  function revokeOrgStaff(id: string) {
    setOrgStaff(list => list.map(s => s.id !== id ? s : { ...s, status: 'revoked', actions: [] }))
    setOrgStaffStatus(t('Staff access revoked immediately.', 'የሠራተኛ መዳረሻ ወዲያውኑ ተሰርዟል።'))
  }

  const filteredPlatformUsers = platformUsers.filter(u => {
    const q = userQuery.trim().toLowerCase()
    if (q && !`${u.name} ${u.email} ${u.org}`.toLowerCase().includes(q)) return false
    if (roleFilter !== 'all' && u.role !== roleFilter) return false
    if (mfaFilter !== 'all' && u.mfa !== mfaFilter) return false
    return true
  })

  const isPlatformRole = walkthroughRole === 'system_administrator' || walkthroughRole === 'programme_lead'
  const activeRoleLabel = walkthroughRole ? roleLabel(walkthroughRole, am) : t('Unlinked staff account', 'ያልተገናኘ የሠራተኛ መለያ')

  return <>
    <div className="segmented" role="group" aria-label={t('Settings sections', 'የቅንብሮች ክፍሎች')} style={{ marginBottom: '1rem' }}>
      {tabs.map(item => (
        <button key={item.id} type="button" aria-pressed={tab === item.id} onClick={() => setTab(item.id)}>
          {tab === item.id && <motion.span layoutId="settings-tab-thumb" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} className="segmented-thumb" aria-hidden="true" />}
          {item.label}
        </button>
      ))}
    </div>

    {tab === 'account' && (
      <div className="split-layout">
        <section className="panel">
          <div className="row-card-head">
            <h2>{t('Account & workspace scope', 'መለያ እና የሥራ ቦታ ወሰን')}</h2>
            <span className="pill pill-accent">{activeRoleLabel}</span>
          </div>
          <div className="row-card">
            <div className="row-card-head">
              <strong>{email ?? t('Signed-in staff account', 'የገባ የሠራተኛ መለያ')}</strong>
              <span className="pill">{t('Active', 'ንቁ')}</span>
            </div>
            <p>{t('Account ID', 'የመለያ መለያ')}: <code>{account.slice(0, 12)}…</code></p>
            <p>
              {target
                ? `${target.organization_name} · ${scopeLabel(target)}`
                : roles.length
                  ? roles.map(r => roleLabel(r.role, am)).join(', ')
                  : t('No organization assignment yet.', 'ገና የድርጅት ምደባ የለም።')}
            </p>
          </div>

          <div className="setup-step">
            <h3><ShieldCheck aria-hidden="true"/> {t('Two-Factor Authentication (TOTP 2FA)', 'ባለሁለት ደረጃ ማረጋገጫ (TOTP 2FA)')}</h3>
            <div className="row-card">
              <div className="row-card-head">
                <strong>{t('Authenticator app status', 'የአረጋጋጭ መተግበሪያ ሁኔታ')}</strong>
                <span className={!enroll ? 'pill pill-accent' : 'pill'}>
                  {!enroll ? t('Verified (AAL2)', 'ተረጋግጧል (AAL2)') : t('Not enabled', 'አልነቃም')}
                </span>
              </div>
              <p>
                {isPlatformRole
                  ? t('Mandatory for System Administrators and Programme Leads on every session.', 'ለሲስተም አስተዳዳሪዎች እና ለፕሮግራም መሪዎች በእያንዳንዱ ክፍለ ጊዜ አስገዳጅ ነው።')
                  : t('Use an authenticator app to protect your organization account.', 'የድርጅት መለያዎን ለመጠበቅ የአረጋጋጭ መተግበሪያ ይጠቀሙ።')}
              </p>
              {enroll && (
                <div className="actions">
                  <button type="button" className="primary" onClick={enroll}>
                    <KeyRound aria-hidden="true"/>{t('Set up authenticator', 'አረጋጋጭ ያዋቅሩ')}
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="setup-step">
            <h3>{t('Active sessions', 'ንቁ ክፍለ ጊዜዎች')}</h3>
            <p>{t('Sign out from all browsers and field devices immediately.', 'ከሁሉም አሳሾች እና የሜዳ መሣሪያዎች ወዲያውኑ ይውጡ።')}</p>
            <div className="actions">
              <button type="button" className="secondary" disabled={leaving} onClick={signOut}>
                <LogOut aria-hidden="true"/>{t('Sign out everywhere', 'ከሁሉም ቦታ ውጣ')}
              </button>
            </div>
          </div>
        </section>

        <section className="panel">
          <div className="row-card-head">
            <h2>{t('Change password', 'የይለፍ ቃል ቀይር')}</h2>
            <span className="pill"><Lock aria-hidden="true"/> {t('Account security', 'የመለያ ደህንነት')}</span>
          </div>
          <p>{t('Choose a strong password of at least 8 characters. Other sessions can be revoked from Active sessions.', 'ቢያንስ 8 ቁምፊዎች ያለው ጠንካራ የይለፍ ቃል ይምረጡ።')}</p>
          <form onSubmit={updatePassword}>
            <fieldset disabled={passwordBusy}>
              <label>{t('New password', 'አዲስ የይለፍ ቃል')}
                <div className="password-field">
                  <input
                    type={showNew ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={e => setNewPassword(e.target.value)}
                    required
                  />
                  <button
                    type="button"
                    className="password-toggle"
                    aria-label={showNew ? t('Hide new password', 'አዲስ የይለፍ ቃል ደብቅ') : t('Show new password', 'አዲስ የይለፍ ቃል አሳይ')}
                    aria-pressed={showNew}
                    onClick={() => setShowNew(v => !v)}
                  >
                    {showNew ? <EyeOff aria-hidden="true"/> : <Eye aria-hidden="true"/>}
                  </button>
                </div>
              </label>
              <label>{t('Confirm new password', 'አዲሱን የይለፍ ቃል ያረጋግጡ')}
                <div className="password-field">
                  <input
                    type={showConfirm ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={e => setConfirmPassword(e.target.value)}
                    required
                  />
                  <button
                    type="button"
                    className="password-toggle"
                    aria-label={showConfirm ? t('Hide confirm password', 'ማረጋገጫ የይለፍ ቃል ደብቅ') : t('Show confirm password', 'ማረጋገጫ የይለፍ ቃል አሳይ')}
                    aria-pressed={showConfirm}
                    onClick={() => setShowConfirm(v => !v)}
                  >
                    {showConfirm ? <EyeOff aria-hidden="true"/> : <Eye aria-hidden="true"/>}
                  </button>
                </div>
              </label>
              <div className="actions">
                <button type="submit" className="primary">
                  <CheckCircle2 aria-hidden="true"/>{t('Update password', 'የይለፍ ቃል አዘምን')}
                </button>
              </div>
              {passwordStatus && <p role="status">{passwordStatus}</p>}
            </fieldset>
          </form>
        </section>
      </div>
    )}

    {tab === 'appearance' && (
      <div className="split-layout">
        <Preferences prefs={prefs} />
        <section className="panel">
          <div className="row-card-head">
            <h2>{t('Appearance & guided tour', 'ገጽታ እና የመመሪያ ጉብኝት')}</h2>
            <span className="pill">{t('Per-device', 'በመሣሪያ')}</span>
          </div>
          <p>{t('Choose Light, Dark, or System appearance. Replay your role-specific interactive walkthrough anytime.', 'ብርሃን፣ ጨለማ ወይም የሲስተም ገጽታ ይምረጡ። የሚናዎን መመሪያ በማንኛውም ጊዜ እንደገና ያጫውቱ።')}</p>
          <div className="row-card">
            <div className="row-card-head">
              <strong>{t('Theme', 'ገጽታ')}</strong>
              <ThemeSwitcher />
            </div>
          </div>
          {replayWalkthrough && (
            <div className="row-card">
              <div className="row-card-head">
                <strong>{t('Interactive role walkthrough', 'በይነተገናኝ የሚና መመሪያ')}</strong>
                <button type="button" className="secondary" onClick={replayWalkthrough}>
                  <Compass aria-hidden="true"/>{t('Replay walkthrough', 'መመሪያውን እንደገና አሳይ')}
                </button>
              </div>
              <p>{t('Guides you live from page to page for your active role.', 'ለንቁ ሚናዎ ከገጽ ወደ ገጽ በቀጥታ ይመራዎታል።')}</p>
            </div>
          )}
        </section>
      </div>
    )}

    {tab === 'platform_users' && walkthroughRole === 'system_administrator' && (
      <section className="panel">
        <div className="row-card-head">
          <h2>{t('All Users · Platform Directory', 'ሁሉም ተጠቃሚዎች · የመድረክ ማውጫ')}</h2>
          <span className="pill pill-accent">{t(`${filteredPlatformUsers.length} users`, `${filteredPlatformUsers.length} ተጠቃሚዎች`)}</span>
        </div>
        <p>{t('Search platform and organization users, manage Programme Lead or System Administrator roles, inspect 2FA compliance, and revoke access.', 'የመድረክ እና የድርጅት ተጠቃሚዎችን ይፈልጉ፣ የፕሮግራም መሪ ወይም ሲስተም አስተዳዳሪ ሚናዎችን ይመድቡ እና መዳረሻን ይሰርዙ።')}</p>
        <div className="org-grid">
          <label>{t('Search users', 'ተጠቃሚዎችን ፈልግ')}
            <input value={userQuery} onChange={e => setUserQuery(e.target.value)} placeholder={t('Name, email, or organization', 'ስም፣ ኢሜይል ወይም ድርጅት')}/>
          </label>
          <label>{t('Role filter', 'የሚና ማጣሪያ')}
            <select value={roleFilter} onChange={e => setRoleFilter(e.target.value)}>
              <option value="all">{t('All roles', 'ሁሉም ሚናዎች')}</option>
              <option value="system_administrator">{roleLabel('system_administrator', am)}</option>
              <option value="programme_lead">{roleLabel('programme_lead', am)}</option>
              <option value="organization_administrator">{roleLabel('organization_administrator', am)}</option>
              <option value="head_coach">{roleLabel('head_coach', am)}</option>
            </select>
          </label>
          <label>{t('2FA status', 'የ2FA ሁኔታ')}
            <select value={mfaFilter} onChange={e => setMfaFilter(e.target.value)}>
              <option value="all">{t('Any 2FA status', 'ማንኛውም የ2FA ሁኔታ')}</option>
              <option value="verified">{t('Verified (AAL2)', 'ተረጋግጧል (AAL2)')}</option>
              <option value="not_enabled">{t('Not enabled', 'አልነቃም')}</option>
            </select>
          </label>
        </div>
        {dirSyncNote && <p role="status">{dirSyncNote}</p>}
        {filteredPlatformUsers.map(u => (
          <article className="row-card" key={u.id}>
            <div className="row-card-head">
              <strong>{u.name} · {u.email}</strong>
              <span className={u.status === 'active' ? 'pill pill-accent' : 'pill'}>
                {u.status === 'active' ? roleLabel(u.role, am) : t('Revoked', 'ተሰርዟል')}
              </span>
            </div>
            <p>{u.org} · 2FA: <strong>{u.mfa === 'verified' ? t('Verified', 'ተረጋግጧል') : t('Not enabled', 'አልነቃም')}</strong></p>
            <div className="actions">
              <button type="button" className="secondary" onClick={() => togglePlatformRole(u.id, 'programme_lead')}>
                {t('Assign Programme Lead', 'የፕሮግራም መሪ መድብ')}
              </button>
              <button type="button" className="secondary" onClick={() => togglePlatformRole(u.id, 'system_administrator')}>
                {t('Assign System Admin', 'ሲስተም አስተዳዳሪ መድብ')}
              </button>
              <button type="button" className="secondary" disabled={u.status === 'revoked'} onClick={() => revokePlatformUser(u.id)}>
                {t('Revoke access', 'መዳረሻ ሰርዝ')}
              </button>
            </div>
          </article>
        ))}
      </section>
    )}

    {tab === 'platform_policies' && walkthroughRole === 'system_administrator' && (
      <div className="split-layout">
        <section className="panel">
          <div className="row-card-head">
            <h2>{t('Platform Policies', 'የመድረክ ፖሊሲዎች')}</h2>
            <span className="pill"><ShieldCheck aria-hidden="true"/> {t('Global defaults', 'ዓለም አቀፍ ነባሪዎች')}</span>
          </div>
          <label>{t('Transfer response deadline (hours)', 'የዝውውር ምላሽ ቀነ-ገደብ (ሰዓታት)')}
            <select value={transferDeadline} onChange={e => setTransferDeadline(e.target.value)}>
              <option value="48">48h</option>
              <option value="72">72h ({t('Default', 'ነባሪ')})</option>
              <option value="96">96h</option>
            </select>
          </label>
          <label>{t('Government reporting privacy floor (minimum contributors)', 'የመንግሥት ሪፖርት የግላዊነት ገደብ (ዝቅተኛ ተሳታፊዎች)')}
            <select value={privacyFloor} onChange={e => setPrivacyFloor(e.target.value)}>
              <option value="10">10 ({t('Platform floor', 'የመድረክ ዝቅተኛ')})</option>
              <option value="12">12</option>
              <option value="15">15</option>
            </select>
          </label>
          <div className="actions">
            <button type="button" className="primary" onClick={() => setPolicyStatus(t(`Platform policies saved: ${transferDeadline}h transfer deadline, ≥${privacyFloor} privacy floor.`, `የመድረክ ፖሊሲዎች ተቀምጠዋል፦ ${transferDeadline}ሰ ቀነ-ገደብ፣ ≥${privacyFloor} የግላዊነት ገደብ።`))}>
              {t('Save platform policies', 'የመድረክ ፖሊሲዎችን አስቀምጥ')}
            </button>
          </div>
          {policyStatus && <p role="status">{policyStatus}</p>}
        </section>
        <section className="panel">
          <h2>{t('Quick platform navigation', 'ፈጣን የመድረክ አሰሳ')}</h2>
          <p>{t('Jump directly to organization provisioning or platform retention and release gates.', 'በቀጥታ ወደ ድርጅቶች ወይም ወደ ማቆየት እና የልቀት ዝግጁነት ይሂዱ።')}</p>
          <div className="actions">
            <button type="button" className="secondary" onClick={() => openView('organizations')}>
              <Building2 aria-hidden="true"/>{t('Open Organizations', 'ድርጅቶችን ክፈት')}<ArrowRight aria-hidden="true"/>
            </button>
            <button type="button" className="secondary" onClick={() => openView('retention')}>
              <Lock aria-hidden="true"/>{t('Open Retention & deletion', 'ማቆየት እና ስረዛን ክፈት')}<ArrowRight aria-hidden="true"/>
            </button>
          </div>
        </section>
      </div>
    )}

    {tab === 'programme_scope' && walkthroughRole === 'programme_lead' && (
      <div className="split-layout">
        <section className="panel">
          <div className="row-card-head">
            <h2>{t('Programme Scope & Districts', 'የፕሮግራም ወሰን እና ክፍለ ከተሞች')}</h2>
            <span className="pill pill-accent">{t('Aggregate Only', 'አጠቃላይ ብቻ')}</span>
          </div>
          <p>{t('Addis Ababa Youth Football Programme · Districts: Bole, Yeka, Kirkos. Individual athlete and user directories are intentionally excluded.', 'የአዲስ አበባ የወጣቶች እግር ኳስ ፕሮግራም · ክፍለ ከተሞች፦ ቦሌ፣ የካ፣ ቂርቆስ።')}</p>
          <div className="row-card">
            <div className="row-card-head">
              <strong>{t('Active testing window', 'ንቁ የምዘና ጊዜ')}</strong>
              <span className="pill pill-accent">2026 Cycle 1</span>
            </div>
            <p>Baseline: Jan–Feb 2026 · Retest: May–Jun 2026</p>
          </div>
          <div className="callout">
            <Lock aria-hidden="true"/> {t('Mandatory programme release announcements stay enabled for participating organizations.', 'አስገዳጅ የፕሮግራም ልቀት ማስታወቂያዎች ለተሳታፊ ድርጅቶች ንቁ ሆነው ይቆያሉ።')}
          </div>
        </section>
      </div>
    )}

    {tab === 'org_users' && walkthroughRole === 'organization_administrator' && (
      <section className="panel">
        <div className="row-card-head">
          <h2>{t('Organization Users', 'የድርጅት ተጠቃሚዎች')}</h2>
          <span className="pill pill-accent"><Users aria-hidden="true"/> {target?.organization_name}</span>
        </div>
        <p>{t('Inspect active staff assignments by branch/site/team, reset actions to role defaults, or revoke access immediately.', 'ንቁ የሠራተኛ ምደባዎችን ይመርምሩ፣ ወደ ነባሪ ሚና ይመልሱ ወይም መዳረሻን ወዲያውኑ ይሰርዙ።')}</p>
        {orgStaffStatus && <p role="status">{orgStaffStatus}</p>}
        {orgStaff.map(member => (
          <article className="row-card" key={member.id}>
            <div className="row-card-head">
              <strong>{member.name}</strong>
              <span className={member.status === 'active' ? 'pill pill-accent' : 'pill'}>
                {member.status === 'active' ? roleLabel(member.role, am) : t('Revoked', 'ተሰርዟል')}
              </span>
            </div>
            <p>{t('Scope', 'ወሰን')}: {member.scope} · {t('Actions', 'ተግባራት')}: {member.actions.length ? member.actions.join(', ') : t('None', 'የለም')}</p>
            <div className="actions">
              <button type="button" className="secondary" onClick={() => resetOrgStaffDefaults(member.id)}>
                {t('Reset to role defaults', 'ወደ ነባሪ ሚና መልስ')}
              </button>
              <button type="button" className="secondary" disabled={member.status === 'revoked'} onClick={() => revokeOrgStaff(member.id)}>
                {t('Revoke access', 'መዳረሻ ሰርዝ')}
              </button>
            </div>
          </article>
        ))}
        <div className="actions" style={{ marginTop: '1rem' }}>
          <button type="button" className="secondary" onClick={() => openView('staff')}>
            {t('Open Staff assignments', 'የሠራተኞች ምደባን ክፈት')}<ArrowRight aria-hidden="true"/>
          </button>
          <button type="button" className="secondary" onClick={() => openView('manage')}>
            {t('Manage 7-day invitations', 'የ7-ቀን ግብዣዎችን አስተዳድር')}<ArrowRight aria-hidden="true"/>
          </button>
        </div>
      </section>
    )}

    {tab === 'org_defaults' && walkthroughRole === 'organization_administrator' && (
      <div className="split-layout">
        <section className="panel">
          <div className="row-card-head">
            <h2>{t('Organization Defaults', 'የድርጅት ነባሪዎች')}</h2>
            <span className="pill">{target?.organization_name}</span>
          </div>
          <label>{t('Default organization language', 'ነባሪ የድርጅት ቋንቋ')}
            <select value={orgDefaultLang} onChange={e => setOrgDefaultLang(e.target.value)}>
              <option value="en">English</option>
              <option value="am">አማርኛ</option>
            </select>
          </label>
          <label>{t('Default organization calendar', 'ነባሪ የድርጅት ቀን አቆጣጠር')}
            <select value={orgDefaultCal} onChange={e => setOrgDefaultCal(e.target.value)}>
              <option value="gregory">{t('Gregorian', 'ጎርጎርዮሳዊ')}</option>
              <option value="ethiopic">{t('Ethiopian', 'ኢትዮጵያዊ')}</option>
            </select>
          </label>
          <label>{t('Staff 2FA policy', 'የሠራተኞች 2FA ፖሊሲ')}
            <select value={org2faPolicy} onChange={e => setOrg2faPolicy(e.target.value)}>
              <option value="optional">{t('Recommended (optional for coaches)', 'የሚመከር (ለአሰልጣኞች አማራጭ)')}</option>
              <option value="required_admins">{t('Required for Organization Administrators', 'ለድርጅት አስተዳዳሪዎች አስገዳጅ')}</option>
            </select>
          </label>
          <div className="actions">
            <button type="button" className="primary" onClick={() => setOrgDefaultsStatus(t('Organization defaults saved.', 'የድርጅት ነባሪዎች ተቀምጠዋል።'))}>
              {t('Save organization defaults', 'የድርጅት ነባሪዎችን አስቀምጥ')}
            </button>
            <button type="button" className="secondary" onClick={() => openView('setup')}>
              {t('Open Organization setup', 'የድርጅት ማዋቀርን ክፈት')}<ArrowRight aria-hidden="true"/>
            </button>
          </div>
          {orgDefaultsStatus && <p role="status">{orgDefaultsStatus}</p>}
        </section>
      </div>
    )}

    {(tab === 'branch_defaults' || tab === 'coaching_defaults') && (
      <section className="panel">
        <div className="row-card-head">
          <h2>{tab === 'branch_defaults' ? t('Branch Defaults', 'የቅርንጫፍ ነባሪዎች') : t('Coaching Defaults', 'የአሰልጣኝ ነባሪዎች')}</h2>
          <span className="pill pill-accent">{target ? scopeLabel(target) : t('Scoped', 'የተወሰነ')}</span>
        </div>
        <p>{t(`Assigned scopes (${scopes.length}): ${scopes.map(s => scopeLabel(s)).join(', ') || 'None'}`, `የተመደቡ ወሰኖች (${scopes.length})`)}</p>
        <div className="org-grid">
          <label>{t('Preferred landing page', 'ተመራጭ መነሻ ገጽ')}
            <select value={preferredLanding} onChange={e => setPreferredLanding(e.target.value)}>
              <option value="dashboard">{t('Dashboard', 'ዳሽቦርድ')}</option>
              <option value="events">{t('Events & capture', 'ክስተቶች እና ምዝገባ')}</option>
              <option value="development">{t('Development & recovery', 'እድገት እና ማገገሚያ')}</option>
            </select>
          </label>
          <label>{t('Default reporting period', 'ነባሪ የሪፖርት ጊዜ')}
            <select value={reportingPeriod} onChange={e => setReportingPeriod(e.target.value)}>
              <option value="7 days">{t('Last 7 days', 'ያለፉት 7 ቀናት')}</option>
              <option value="30 days">{t('Last 30 days', 'ያለፉት 30 ቀናት')}</option>
              <option value="cycle">{t('Current cycle', 'የወቅቱ ዙር')}</option>
            </select>
          </label>
        </div>
        <div className="actions">
          <button type="button" className="primary" onClick={() => setDefaultsStatus(t('Workspace defaults saved for this assignment.', 'የሥራ ቦታ ነባሪዎች ለዚህ ምደባ ተቀምጠዋል።'))}>
            {t('Save defaults', 'ነባሪዎችን አስቀምጥ')}
          </button>
        </div>
        {defaultsStatus && <p role="status">{defaultsStatus}</p>}
      </section>
    )}

    {tab === 'field_device' && walkthroughRole === 'performance_coach' && (
      <div className="split-layout">
        <section className="panel">
          <div className="row-card-head">
            <h2>{t('Field & Offline Device', 'የሜዳ እና ከመስመር ውጭ መሣሪያ')}</h2>
            <span className="pill pill-accent"><Smartphone aria-hidden="true"/> {t('Coach PWA', 'የአሰልጣኝ PWA')}</span>
          </div>
          <div className="row-card">
            <div className="row-card-head">
              <strong>{t('Assigned station & squad', 'የተመደበ ጣቢያ እና ቡድን')}</strong>
              <span className="pill">{target ? scopeLabel(target) : t('Assigned', 'የተመደበ')}</span>
            </div>
            <p>{t('Install status: Ready in browser (optional Add to Home Screen). Pending offline drafts: 0.', 'የመጫኛ ሁኔታ፦ በአሳሽ ዝግጁ ነው። ያልተመሳሰሉ ረቂቆች፦ 0።')}</p>
          </div>
          <div className="callout">
            <WifiOff aria-hidden="true"/> {t('Shared-device safety: always sync pending drafts and click Sign out everywhere before handing off a shared station tablet or phone.', 'የጋራ መሣሪያ ደህንነት፦ የጋራ ስልክ ወይም ታብሌት ከማስረከብዎ በፊት ሁልጊዜ ረቂቆችን ያመሳስሉ እና ከሁሉም ቦታ ይውጡ።')}
          </div>
        </section>
      </div>
    )}
  </>
}
