import { useEffect, useState } from 'react'
import { motion } from 'motion/react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { MailPlus, Users } from 'lucide-react'
import { tr } from './i18n'
import type { WorkspaceAssignment } from './workspace'
import StaffEditor from './staff'
import { Invitations } from './invitations'

export type StaffInvitationsTab = 'staff' | 'invitations'

export default function StaffInvitations({
  api,
  account,
  target,
  am = false,
  initialTab = 'staff',
}: {
  api: SupabaseClient
  account: string
  target: WorkspaceAssignment
  am?: boolean
  initialTab?: StaffInvitationsTab
}) {
  const t = tr(am)
  const [tab, setTab] = useState<StaffInvitationsTab>(initialTab)

  useEffect(() => {
    setTab(initialTab)
  }, [initialTab])

  const tabs: Array<{ id: StaffInvitationsTab; label: string; icon: typeof Users }> = [
    { id: 'staff', label: t('Staff & Roles', 'ሠራተኞች እና ሚናዎች'), icon: Users },
    { id: 'invitations', label: t('Invitations', 'ግብዣዎች'), icon: MailPlus },
  ]

  return (
    <div className="stack">
      <div className="segmented" role="tablist" aria-label={t('Staff & Invitations', 'ሠራተኞች እና ግብዣዎች')}>
        {tabs.map(item => {
          const Icon = item.icon
          const active = tab === item.id
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              aria-pressed={active}
              onClick={() => setTab(item.id)}
            >
              {active && (
                <motion.span
                  layoutId="staff-invites-tab-thumb"
                  transition={{ type: 'spring', bounce: 0, duration: 0.3 }}
                  className="segmented-thumb"
                  aria-hidden="true"
                />
              )}
              <Icon aria-hidden="true" />
              <span>{item.label}</span>
            </button>
          )
        })}
      </div>

      <motion.div
        key={tab}
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ type: 'spring', bounce: 0, duration: 0.28 }}
      >
        {tab === 'staff'
          ? <StaffEditor api={api} account={account} target={target} am={am} onOpenInvitations={() => setTab('invitations')} />
          : <Invitations api={api} target={target} am={am} />}
      </motion.div>
    </div>
  )
}
