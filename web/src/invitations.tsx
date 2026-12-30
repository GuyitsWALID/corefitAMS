import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { actionDescription, actionLabel, deliveryLabel, roleLabel, statusLabel, tr } from './i18n'
import { isId, scopeLabel, type WorkspaceAssignment } from './workspace'

type Grant = Pick<WorkspaceAssignment, 'organization_id' | 'branch_id' | 'site_id' | 'team_id' | 'role' | 'actions'>
type Invitation = Grant & {
  invitation_id: string
  email: string
  expires_at: string
  state: 'pending' | 'accepted' | 'expired' | 'revoked' | 'superseded'
  delivery_status: 'queued' | 'sent' | 'failed' | 'cancelled'
}
type Command =
  | { operation: 'list'; organization_id: string }
  | { operation: 'accept'; secret: string }
  | ({ operation: 'issue'; email: string } & Grant)
  | { operation: 'resend' | 'revoke'; invitation_id: string }

interface BranchOption {
  branch_id: string
  name: string
}

async function send(api: SupabaseClient, command: Command, signal: AbortSignal) {
  const body = { ...command, request_id: crypto.randomUUID() }
  for (let attempt = 0; attempt < 2; attempt++) {
    signal.throwIfAborted()
    const { data, error } = await api.functions.invoke('staff-invitations', { body, signal })
    if (!error) return data
    const status = error.context?.status
    if (status && ![429, 503].includes(status)) throw new Error(status === 404 ? 'unavailable' : 'denied')
    // An acceptance may already have committed. Read assignments instead of replaying.
    if (command.operation === 'accept' || attempt) throw new Error('uncertain')
    await new Promise(resolve => setTimeout(resolve, 350))
  }
}

function useLifetime() {
  const [controller] = useState(() => new AbortController())
  useEffect(() => () => controller.abort(), [controller])
  return controller.signal
}

export function Accept({ api, finished, am = false }: { api: SupabaseClient; finished: (message: string) => void; am?: boolean }) {
  const t = tr(am)
  const signal = useLifetime()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  return (
    <section className="panel">
      <h2>{t('Accept an invitation', 'ግብዣ ይቀበሉ')}</h2>
      <p>{t('Sign in with the invited email. Enter the private code from your invitation.', 'በተጋበዙበት ኢሜይል ይግቡ። ከግብዣዎ ያገኙትን የግል ኮድ ያስገቡ።')}</p>
      <form
        onSubmit={async event => {
          event.preventDefault()
          const secret = String(new FormData(event.currentTarget).get('secret')).trim()
          event.currentTarget.reset()
          setBusy(true)
          setError(false)
          try {
            if (!isId(secret)) throw Error('unavailable')
            const result = await send(api, { operation: 'accept', secret }, signal)
            if (result?.accepted !== true) throw Error('uncertain')
            if (!signal.aborted) finished(t('Invitation accepted. Check your workspaces.', 'ግብዣው ተቀባይነት አግኝቷል። የሥራ ቦታዎችዎን ያረጋግጡ።'))
          } catch (e) {
            if (signal.aborted) return
            if (e instanceof Error && e.message === 'uncertain') {
              finished(t('Acceptance was not confirmed. Check your refreshed workspaces before retrying.', 'መቀበሉ አልተረጋገጠም። እንደገና ከመሞከርዎ በፊት የሥራ ቦታዎችዎን ያድሱ።'))
            } else {
              setError(true)
              setBusy(false)
            }
          }
        }}
      >
        <label>
          {t('Invitation code', 'የግብዣ ኮድ')}
          <input type="password" autoComplete="off" required name="secret" />
        </label>
        {error && <p role="alert">{t('Invitation unavailable. Check the account or request a fresh invitation.', 'ግብዣው አይገኝም። መለያዎን ያረጋግጡ ወይም አዲስ ግብዣ ይጠይቁ።')}</p>}
        <button className="primary" disabled={busy}>{t('Accept invitation', 'ግብዣውን ተቀበል')}</button>
      </form>
    </section>
  )
}

export function Invitations({ api, target, am = false }: { api: SupabaseClient; target: WorkspaceAssignment; am?: boolean }) {
  const t = tr(am)
  const { organization_id, branch_id, site_id, team_id } = target
  const [rows, setRows] = useState<Invitation[]>([])
  const [branches, setBranches] = useState<BranchOption[]>([])
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState(false)
  const [formError, setFormError] = useState('')
  const [role, setRole] = useState('performance_coach')
  const [selectedBranchId, setSelectedBranchId] = useState<string>(branch_id ?? '')
  const [filter, setFilter] = useState('all')
  const signal = useLifetime()

  useEffect(() => {
    setSelectedBranchId(branch_id ?? '')
  }, [branch_id])

  useEffect(() => {
    let active = true
    void api.rpc('staff_permission_command', {
      payload: { operation: 'list_assignments', organization_id },
    }).then(res => {
      if (!active || res.error || !res.data || typeof res.data !== 'object') return
      const rawBranches = Array.isArray((res.data as { branches?: unknown[] }).branches)
        ? ((res.data as { branches: Record<string, unknown>[] }).branches)
        : []
      const parsed = rawBranches
        .map(b => ({
          branch_id: typeof b.branch_id === 'string' ? b.branch_id : (typeof b.id === 'string' ? b.id : ''),
          name: typeof b.name === 'string' ? b.name : '',
        }))
        .filter(b => b.branch_id && b.name)
      setBranches(parsed)
    })
    return () => { active = false }
  }, [api, organization_id])

  async function run(command?: Command) {
    setBusy(true)
    setRows([])
    setError(false)
    try {
      if (command) await send(api, command, signal)
      const result = await send(api, { operation: 'list', organization_id }, signal)
      if (!Array.isArray(result?.invitations)) throw Error()
      const visible = result.invitations.filter(
        (row: Invitation) =>
          row
          && isId(row.invitation_id)
          && row.organization_id === organization_id
          && (!branch_id || row.branch_id === branch_id)
          && (!site_id || row.site_id === site_id)
          && (!team_id || row.team_id === team_id)
          && typeof row.email === 'string'
          && typeof row.role === 'string'
          && Array.isArray(row.actions)
          && row.actions.every(action => target.actions.includes(action))
          && ['pending', 'accepted', 'expired', 'revoked', 'superseded'].includes(row.state)
          && ['queued', 'sent', 'failed', 'cancelled'].includes(row.delivery_status)
          && Number.isFinite(Date.parse(row.expires_at))
      )
      if (!signal.aborted) setRows(visible)
    } catch {
      if (!signal.aborted) setError(true)
    } finally {
      if (!signal.aborted) setBusy(false)
    }
  }

  useEffect(() => {
    void run()
  }, [target])

  const options = ['performance_coach', 'head_coach', 'branch_manager', 'organization_administrator']

  function branchNameFor(id: string | null): string | null {
    if (!id) return null
    return branches.find(b => b.branch_id === id)?.name ?? null
  }

  return (
    <div className="stack-col">
      <section className="panel">
        <h2>{t('Staff invitations', 'የሠራተኞች ግብዣዎች')}</h2>
        <p>{target.organization_name} · {scopeLabel(target)}</p>
        <div className="callout">
          {t(
            'Pending invitations receive one reminder after three days and expire after seven. Resending replaces the previous code.',
            'በመጠባበቅ ላይ ያሉ ግብዣዎች ከሦስት ቀን በኋላ አንድ ማስታወሻ ይደርሳቸዋል፤ ከሰባት ቀን በኋላም ያበቃሉ። እንደገና መላክ የቀድሞውን ኮድ ይተካል።'
          )}
        </div>
        <form
          onSubmit={event => {
            event.preventDefault()
            setFormError('')
            const effectiveBranchId = branch_id ?? (selectedBranchId || null)
            if (role === 'branch_manager' && !effectiveBranchId) {
              setFormError(t('Select a branch before inviting a Branch Manager.', 'የቅርንጫፍ ሥራ አስኪያጅ ከመጋበዝዎ በፊት ቅርንጫፍ ይምረጡ።'))
              return
            }
            const data = new FormData(event.currentTarget)
            const selectedActions = data.getAll('action').map(String).filter(Boolean)
            if (selectedActions.length === 0) {
              setFormError(t('Select at least one permitted action before issuing an invitation.', 'ግብዣ ከመላክዎ በፊት ቢያንስ አንድ የተፈቀደ ተግባር ይምረጡ።'))
              return
            }
            event.currentTarget.reset()
            void run({
              operation: 'issue',
              organization_id,
              branch_id: effectiveBranchId,
              site_id,
              team_id,
              role,
              email: String(data.get('email')).trim(),
              actions: selectedActions,
            })
          }}
        >
          <fieldset disabled={busy || error}>
            <div className="org-grid">
              <label>
                {t('Recipient email', 'የተቀባይ ኢሜይል')}
                <input type="email" name="email" required maxLength={254} />
              </label>
              <label>
                {t('Staff role', 'የሠራተኛ ሚና')}
                <select
                  aria-label={t('Staff role', 'የሠራተኛ ሚና')}
                  value={role}
                  onChange={e => {
                    const nextRole = e.target.value
                    setRole(nextRole)
                    setFormError('')
                    if (nextRole === 'branch_manager' && !branch_id && !selectedBranchId && branches.length > 0) {
                      setSelectedBranchId(branches[0].branch_id)
                    }
                  }}
                >
                  {options.map(name => (
                    <option key={name} value={name}>{roleLabel(name, am)}</option>
                  ))}
                </select>
              </label>
              <label>
                {t('Branch', 'ቅርንጫፍ')}
                <select
                  aria-label={t('Invitation branch', 'የግብዣ ቅርንጫፍ')}
                  disabled={!!branch_id}
                  required={role === 'branch_manager'}
                  value={branch_id ?? selectedBranchId}
                  onChange={e => { setSelectedBranchId(e.target.value); setFormError('') }}
                >
                  {!branch_id && role !== 'branch_manager' && (
                    <option value="">{t('All branches (organization-wide)', 'ሁሉም ቅርንጫፎች (ድርጅት አቀፍ)')}</option>
                  )}
                  {!branch_id && role === 'branch_manager' && branches.length === 0 && (
                    <option value="">{t('Create a branch in Organization Setup first', 'መጀመሪያ በድርጅት ማዋቀር ቅርንጫፍ ይፍጠሩ')}</option>
                  )}
                  {branch_id && !branches.some(b => b.branch_id === branch_id) && (
                    <option value={branch_id}>{scopeLabel(target)}</option>
                  )}
                  {branches.map(b => (
                    <option key={b.branch_id} value={b.branch_id}>{b.name}</option>
                  ))}
                </select>
              </label>
            </div>
            <div className="permissions-grid">
              {['entry', 'finalize', 'register_athletes', 'manage_invitations']
                .filter(a => target.actions.includes(a) && (a !== 'manage_invitations' || role === 'organization_administrator'))
                .map(a => {
                  const desc = actionDescription(a, am)
                  return (
                    <label className="check" key={a} style={{ alignItems: 'flex-start' }}>
                      <input type="checkbox" name="action" value={a} defaultChecked={a === 'entry'} style={{ marginTop: 2 }} />
                      <span>
                        <span style={{ display: 'block', fontWeight: 550 }}>{actionLabel(a, am)}</span>
                        {desc && <span style={{ display: 'block', fontSize: '0.78rem', color: 'var(--ink-muted)', fontWeight: 400 }}>{desc}</span>}
                      </span>
                    </label>
                  )
                })}
            </div>
            {formError && <p role="alert">{formError}</p>}
            <button className="primary">{t('Issue invitation', 'ግብዣ ላክ')}</button>
          </fieldset>
        </form>
      </section>

      <section className="panel">
        <div className="row-card-head">
          <h2>{t('Invitation list', 'የግብዣዎች ዝርዝር')}</h2>
          <button className="secondary" disabled={busy} onClick={() => run()}>
            {t('Refresh invitations', 'ግብዣዎችን አድስ')}
          </button>
        </div>
        {busy && <p role="status">{t('Checking invitations…', 'ግብዣዎች በመፈተሽ ላይ…')}</p>}
        {error && (
          <p role="alert">
            {t(
              'Unable to confirm the change. Refresh invitation status before retrying.',
              'ለውጡን ማረጋገጥ አልተቻለም። እንደገና ከመሞከርዎ በፊት የግብዣ ሁኔታን ያድሱ።'
            )}
          </p>
        )}
        <label>
          {t('Show', 'አሳይ')}
          <select value={filter} onChange={e => setFilter(e.target.value)}>
            {(['all', 'pending', 'accepted', 'expired', 'revoked', 'superseded', 'failed delivery'] as const).map(s => (
              <option key={s} value={s}>
                {s === 'all'
                  ? t('All', 'ሁሉም')
                  : s === 'failed delivery'
                    ? t('Failed Delivery', 'ያልተላከ')
                    : statusLabel(s, am)}
              </option>
            ))}
          </select>
        </label>
        {!busy && !error && !rows.length && <p>{t('No invitations in this scope.', 'በዚህ ወሰን ውስጥ ግብዣዎች የሉም።')}</p>}
        {rows
          .filter(row => filter === 'all' || filter === row.state || (filter === 'failed delivery' && row.delivery_status === 'failed'))
          .map(row => {
            const bName = branchNameFor(row.branch_id)
            const stateText = statusLabel(row.state, am)
            const deliveryText = deliveryLabel(row.delivery_status, am)
            return (
              <div className="row-card" key={row.invitation_id}>
                <div className="row-card-head">
                  <strong>{row.email}</strong>
                  <span className="pill">{stateText} · {deliveryText}</span>
                </div>
                <p>
                  {roleLabel(row.role, am)}
                  {bName ? ` · ${bName}` : ''}
                  {row.actions.length ? ` · ${row.actions.map(a => actionLabel(a, am)).join(', ')}` : ''}
                </p>
                <p>{t('Status', 'ሁኔታ')}: {stateText} · {t('Delivery', 'ማድረስ')}: {deliveryText}</p>
                <p>{t('Expiry (UTC)', 'የማብቂያ ጊዜ (UTC)')} {row.expires_at}</p>
                {row.state === 'pending' && (
                  <div className="actions">
                    {(['resend', 'revoke'] as const).map(operation => (
                      <button
                        className="secondary"
                        key={operation}
                        disabled={busy}
                        onClick={() => run({ operation, invitation_id: row.invitation_id })}
                      >
                        {operation === 'resend' ? t('Resend', 'እንደገና ላክ') : t('Revoke', 'ሰርዝ')}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )
          })}
      </section>
    </div>
  )
}
