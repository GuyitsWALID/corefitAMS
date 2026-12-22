import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { ArrowLeft, CalendarClock, CheckCircle2, Plus, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react'
import { tr } from './i18n'
import { isId } from './workspace'
import { readProblem, ReadProblem, type Problem } from './programme-records'
import './assessment-cycles.css'

export interface CycleWindow {
  window_id?: string | null
  starts_on: string
  ends_on: string
}

export interface CycleRequirement {
  protocol_id?: string
  protocol_version_id: string
  version_number: number
  name_en: string
  name_am?: string
  category?: string
  is_required: boolean
  approval_reference?: string | null
  approval_authority?: string | null
  approval_date?: string | null
}

export interface CycleRecord {
  cycle_id: string
  programme_id: string
  title: string
  sport_code: string
  age_groups: string[]
  baseline_window: CycleWindow
  retest_window: CycleWindow
  organizations: Array<{ organization_id: string; organization_name: string }>
  requirements: CycleRequirement[]
  status: 'draft' | 'active' | 'closed'
  draft_revision: number
  activation_request_id?: string | null
  activated_at?: string | null
  created_at?: string
  updated_at?: string
}

interface CycleFormState {
  title: string
  sport_code: string
  age_groups: string[]
  organization_ids: string[]
  baseline_starts_on: string
  baseline_ends_on: string
  retest_starts_on: string
  retest_ends_on: string
  requirements: Array<{ protocol_version_id: string; is_required: boolean }>
}

interface EnrolledOrg {
  organization_id: string
  organization_name: string
  district?: string
}

interface PublishedSharedProtocol {
  version_id: string
  protocol_id: string
  version_number: number
  name_en: string
  name_am: string
  scope: string
  status: string
}

const AGE_GROUPS = ['U12', 'U14', 'U16', 'U18', 'U21', 'Senior']
const SPORTS: Array<[string, string, string]> = [
  ['football', 'Football', 'እግር ኳስ'],
  ['athletics', 'Athletics', 'አትሌቲክስ'],
  ['basketball', 'Basketball', 'ቅርጫት ኳስ'],
  ['volleyball', 'Volleyball', 'መረብ ኳስ'],
  ['swimming', 'Swimming', 'ዋና'],
  ['tennis', 'Tennis', 'ቴኒስ'],
]

const blankForm = (): CycleFormState => ({
  title: '',
  sport_code: 'football',
  age_groups: ['U14', 'U16'],
  organization_ids: [],
  baseline_starts_on: '',
  baseline_ends_on: '',
  retest_starts_on: '',
  retest_ends_on: '',
  requirements: [],
})

function validWindow(w: unknown): w is CycleWindow {
  if (!w || typeof w !== 'object') return false
  const win = w as Partial<CycleWindow>
  return typeof win.starts_on === 'string' && typeof win.ends_on === 'string'
}

function validCycle(row: unknown, programmeId: string): row is CycleRecord {
  if (!row || typeof row !== 'object') return false
  const c = row as Partial<CycleRecord>
  return isId(c.cycle_id ?? '') &&
    c.programme_id === programmeId &&
    typeof c.title === 'string' &&
    typeof c.sport_code === 'string' &&
    typeof c.status === 'string' &&
    ['draft', 'active', 'closed'].includes(c.status) &&
    Number.isInteger(c.draft_revision) && (c.draft_revision ?? 0) >= 1 &&
    Array.isArray(c.age_groups) &&
    validWindow(c.baseline_window) &&
    validWindow(c.retest_window) &&
    Array.isArray(c.organizations) &&
    Array.isArray(c.requirements)
}

function cycleToForm(c: CycleRecord): CycleFormState {
  return {
    title: c.title,
    sport_code: c.sport_code || 'football',
    age_groups: [...c.age_groups],
    organization_ids: c.organizations.map(o => o.organization_id),
    baseline_starts_on: c.baseline_window.starts_on || '',
    baseline_ends_on: c.baseline_window.ends_on || '',
    retest_starts_on: c.retest_window.starts_on || '',
    retest_ends_on: c.retest_window.ends_on || '',
    requirements: c.requirements.map(item => ({
      protocol_version_id: item.protocol_version_id,
      is_required: Boolean(item.is_required),
    })),
  }
}

export default function AssessmentCycles({
  api,
  programmeId,
  am,
  onNavigate,
}: {
  api: SupabaseClient
  programmeId: string
  am: boolean
  onNavigate?: (view: string) => void
}) {
  const t = tr(am)
  const [cycles, setCycles] = useState<CycleRecord[]>([])
  const [orgs, setOrgs] = useState<EnrolledOrg[]>([])
  const [protocols, setProtocols] = useState<PublishedSharedProtocol[]>([])
  const [loading, setLoading] = useState(true)
  const [problem, setProblem] = useState<Problem | null>(null)
  const [reloadTick, setReloadTick] = useState(0)

  // Editor state
  const [editing, setEditing] = useState(false)
  const [current, setCurrent] = useState<CycleRecord | null>(null)
  const [form, setForm] = useState<CycleFormState>(blankForm)
  const [selectedProtocolId, setSelectedProtocolId] = useState('')
  const [conflict, setConflict] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [activateRequestId, setActivateRequestId] = useState(() => crypto.randomUUID())

  useEffect(() => {
    let active = true
    setLoading(true)
    setProblem(null)
    setCycles([])
    setOrgs([])
    setProtocols([])

    void Promise.all([
      api.rpc('programme_cycle_command', { payload: { operation: 'list_cycles', programme_id: programmeId } }),
      api.rpc('system_outlook_command', { p_action: 'enrolled_organizations', p_payload: { programme_id: programmeId } }),
      api.rpc('protocol_library_command', { payload: { operation: 'list_catalogue' } }),
    ]).then(([cycleRes, orgRes, protoRes]) => {
      if (!active) return
      setLoading(false)

      const cycleIssue = readProblem(cycleRes)
      if (cycleIssue) return setProblem(cycleIssue)

      const rawCycles = (cycleRes.data as { cycles?: unknown[] })?.cycles
      if (!Array.isArray(rawCycles) || !rawCycles.every(row => validCycle(row, programmeId))) {
        return setProblem('failed')
      }
      setCycles(rawCycles)

      if (!orgRes.error && orgRes.data && typeof orgRes.data === 'object') {
        const rawOrgs = (orgRes.data as { rows?: unknown[]; organizations?: unknown[] }).rows
          ?? (orgRes.data as { organizations?: unknown[] }).organizations
          ?? []
        if (Array.isArray(rawOrgs)) {
          setOrgs(rawOrgs
            .filter((o): o is Record<string, unknown> => Boolean(o && typeof o === 'object'))
            .map(o => ({
              organization_id: String(o.organization_id ?? o.id ?? ''),
              organization_name: String(o.organization_name ?? o.name ?? ''),
              district: typeof o.district === 'string' ? o.district : undefined,
            }))
            .filter(o => isId(o.organization_id) && o.organization_name.length > 0))
        }
      }

      if (!protoRes.error && protoRes.data && typeof protoRes.data === 'object') {
        const rawProtos = (protoRes.data as { versions?: unknown[] }).versions ?? []
        if (Array.isArray(rawProtos)) {
          // Only approved published shared standards can be pinned in a cycle (no drafts or local copies).
          const eligible = rawProtos.filter((p): p is PublishedSharedProtocol => {
            if (!p || typeof p !== 'object') return false
            const v = p as Partial<PublishedSharedProtocol>
            return v.scope === 'shared' &&
              v.status === 'published' &&
              isId(v.version_id ?? '') &&
              Number.isInteger(v.version_number) &&
              typeof v.name_en === 'string'
          })
          setProtocols(eligible)
        }
      }
    })

    return () => { active = false }
  }, [api, programmeId, reloadTick])

  function mapServerError(err: { code?: string; message?: string }, status: number): string {
    const msg = err.message ?? ''
    if (status === 403 || err.code === 'PT403') return t('Access denied for this programme.', 'ለዚህ ፕሮግራም ፈቃድ የለዎትም።')
    if (msg === 'invalid_window_dates') return t('Baseline and retest window dates must be ordered with retest starting after baseline ends.', 'የመነሻ እና የድጋሚ ሙከራ ቀናት በቅደም ተከተል መሆን አለባቸው።')
    if (msg === 'organization_not_enrolled') return t('One or more selected organizations are not enrolled in this programme.', 'ከተመረጡት ድርጅቶች አንዱ ወይም ከዚያ በላይ በዚህ ፕሮግራም አልተመዘገቡም።')
    if (msg === 'approved_shared_version_required') return t('Only approved published shared protocol versions can be attached. Drafts and local copies are not permitted.', 'የጸደቁ የታተሙ የጋራ ፕሮቶኮሎች ብቻ ሊያያዙ ይችላሉ። ረቂቆች እና አካባቢያዊ ቅጂዎች አይፈቀዱም።')
    if (msg === 'duplicate_requirement') return t('Each protocol version can only be pinned once per cycle.', 'እያንዳንዱ የፕሮቶኮል ስሪት በዙር ውስጥ አንድ ጊዜ ብቻ ሊያያዝ ይችላል።')
    if (msg === 'organizations_required') return t('Select at least one enrolled organization before activating.', 'ከማንቃትዎ በፊት ቢያንስ አንድ የተመዘገበ ድርጅት ይምረጡ።')
    if (msg === 'requirements_required') return t('Pin at least one published shared protocol version before activating.', 'ከማንቃትዎ በፊት ቢያንስ አንድ የታተመ የጋራ ፕሮቶኮል ያያይዙ።')
    if (msg === 'sport_unavailable') return t('The selected sport is currently unavailable for this programme.', 'የተመረጠው ስፖርት ለዚህ ፕሮግራም አይገኝም።')
    if (msg === 'cycle_already_active') return t('This assessment cycle is already active and locked.', 'ይህ የምዘና ዙር አስቀድሞ ነቅቷል እና ተቆልፏል።')
    if (msg === 'request_id_conflict') return t('A different activation request already completed for this cycle. Reload to inspect.', 'ለዚህ ዙር ሌላ የማንቃት ጥያቄ ተጠናቋል። ለማየት እንደገና ይጫኑ።')
    if (status === 422 || err.code === 'PT422') return t('Check cycle dates, enrolled organizations, and published shared protocols.', 'የዙር ቀናትን፣ የተመዘገቡ ድርጅቶችን እና የታተሙ የጋራ ፕሮቶኮሎችን ያረጋግጡ።')
    return t('Could not complete this request. Try again.', 'ጥያቄውን ማጠናቀቅ አልተቻለም። እንደገና ይሞክሩ።')
  }

  function openNewCycle() {
    setCurrent(null)
    setForm(blankForm())
    setSelectedProtocolId('')
    setConflict(false)
    setError('')
    setMessage('')
    setActivateRequestId(crypto.randomUUID())
    setEditing(true)
  }

  async function openCycle(cycleId: string) {
    if (busy) return
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const res = await api.rpc('programme_cycle_command', {
        payload: { operation: 'get_cycle', programme_id: programmeId, cycle_id: cycleId }
      })
      if (res.error) {
        setError(mapServerError(res.error, res.status))
        return
      }
      if (!validCycle(res.data, programmeId)) {
        setError(t('Could not load cycle details. Try again.', 'የዙር ዝርዝሮችን መጫን አልተቻለም።'))
        return
      }
      setCurrent(res.data)
      setForm(cycleToForm(res.data))
      setSelectedProtocolId('')
      setConflict(false)
      setActivateRequestId(crypto.randomUUID())
      setEditing(true)
    } catch {
      setError(t('Could not open cycle details. Try again.', 'የዙር ዝርዝሮችን መክፈት አልተቻለም። እንደገና ይሞክሩ።'))
    } finally {
      setBusy(false)
    }
  }

  function validateForm(state: CycleFormState, forActivation: boolean): string | null {
    if (!state.title.trim()) {
      return t('Enter a cycle name.', 'የዙር ስም ያስገቡ።')
    }
    if (!state.age_groups.length) {
      return t('Select at least one eligible age group.', 'ቢያንስ አንድ የዕድሜ ቡድን ይምረጡ።')
    }
    if (!state.baseline_starts_on || !state.baseline_ends_on || !state.retest_starts_on || !state.retest_ends_on) {
      return t('Enter start and end dates for both Baseline and Retest windows.', 'ለመነሻ እና ለድጋሚ ሙከራ ጊዜያት መጀመሪያና መጨረሻ ቀናትን ያስገቡ።')
    }
    if (state.baseline_ends_on < state.baseline_starts_on) {
      return t('Baseline end date must be on or after the baseline start date.', 'የመነሻ መጨረሻ ቀን ከመጀመሪያው ቀን በኋላ ወይም እኩል መሆን አለበት።')
    }
    if (state.retest_starts_on <= state.baseline_ends_on) {
      return t('Retest window must start after the baseline window ends.', 'የድጋሚ ሙከራ ጊዜ ከመነሻ ጊዜ ማብቂያ በኋላ መጀመር አለበት።')
    }
    if (state.retest_ends_on < state.retest_starts_on) {
      return t('Retest end date must be on or after the retest start date.', 'የድጋሚ ሙከራ መጨረሻ ቀን ከመጀመሪያው ቀን በኋላ ወይም እኩል መሆን አለበት።')
    }
    if (forActivation && !state.organization_ids.length) {
      return t('Select at least one enrolled organization before activating.', 'ከማንቃትዎ በፊት ቢያንስ አንድ የተመዘገበ ድርጅት ይምረጡ።')
    }
    if (forActivation && !state.requirements.length) {
      return t('Pin at least one published shared protocol version before activating.', 'ከማንቃትዎ በፊት ቢያንስ አንድ የታተመ የጋራ ፕሮቶኮል ያያይዙ።')
    }
    const allowedVersionIds = new Set(protocols.map(p => p.version_id))
    if (state.requirements.some(item => !allowedVersionIds.has(item.protocol_version_id))) {
      return t('Only approved published shared protocol versions can be attached. Drafts and local copies are not permitted.', 'የጸደቁ የታተሙ የጋራ ፕሮቶኮሎች ብቻ ሊያያዙ ይችላሉ። ረቂቆች እና አካባቢያዊ ቅጂዎች አይፈቀዱም።')
    }
    return null
  }

  function toggleAgeGroup(group: string) {
    setForm(prev => ({
      ...prev,
      age_groups: prev.age_groups.includes(group)
        ? prev.age_groups.filter(g => g !== group)
        : [...prev.age_groups, group],
    }))
    setError('')
  }

  function toggleOrg(orgId: string) {
    setForm(prev => ({
      ...prev,
      organization_ids: prev.organization_ids.includes(orgId)
        ? prev.organization_ids.filter(id => id !== orgId)
        : [...prev.organization_ids, orgId],
    }))
    setError('')
  }

  function addProtocolVersion() {
    if (!selectedProtocolId) return
    const match = protocols.find(p => p.version_id === selectedProtocolId)
    if (!match) {
      setError(t('Only approved published shared protocol versions can be attached.', 'የጸደቁ የታተሙ የጋራ ፕሮቶኮሎች ብቻ ሊያያዙ ይችላሉ።'))
      return
    }
    if (form.requirements.some(item => item.protocol_version_id === match.version_id)) return
    setForm(prev => ({
      ...prev,
      requirements: [...prev.requirements, { protocol_version_id: match.version_id, is_required: true }],
    }))
    setSelectedProtocolId('')
    setError('')
  }

  function toggleRequired(versionId: string, required: boolean) {
    setForm(prev => ({
      ...prev,
      requirements: prev.requirements.map(item => item.protocol_version_id === versionId ? { ...item, is_required: required } : item),
    }))
  }

  function removeProtocolVersion(versionId: string) {
    setForm(prev => ({
      ...prev,
      requirements: prev.requirements.filter(item => item.protocol_version_id !== versionId),
    }))
  }

  async function saveDraft() {
    if (busy || conflict) return
    const validationError = validateForm(form, false)
    if (validationError) {
      setError(validationError)
      return
    }
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const isNew = !current
      const baseFields = {
        programme_id: programmeId,
        title: form.title.trim(),
        sport_code: form.sport_code,
        age_groups: form.age_groups,
        organization_ids: form.organization_ids,
        baseline_window: { starts_on: form.baseline_starts_on, ends_on: form.baseline_ends_on },
        retest_window: { starts_on: form.retest_starts_on, ends_on: form.retest_ends_on },
        requirements: form.requirements,
      }
      const payload = isNew
        ? { operation: 'create_cycle_draft', ...baseFields }
        : { operation: 'edit_cycle_draft', cycle_id: current.cycle_id, expected_revision: current.draft_revision, ...baseFields }

      const res = await api.rpc('programme_cycle_command', { payload })
      if (res.error) {
        if ((res.status === 409 || res.error.code === 'PT409') && res.error.message === 'draft_changed') {
          setConflict(true)
          return
        }
        if ([403, 409, 422].includes(res.status) || ['PT403', 'PT409', 'PT422'].includes(res.error.code ?? '')) {
          setError(mapServerError(res.error, res.status))
          return
        }
        throw Error()
      }
      if (!validCycle(res.data, programmeId)) throw Error()
      if (!isNew && res.data.draft_revision <= current.draft_revision) throw Error()
      setCurrent(res.data)
      setForm(cycleToForm(res.data))
      setConflict(false)
      setCycles(prev => [res.data, ...prev.filter(c => c.cycle_id !== res.data.cycle_id)])
      setMessage(isNew
        ? t('Cycle draft saved.', 'የዙር ረቂቅ ተቀምጧል።')
        : t('Cycle draft updated.', 'የዙር ረቂቅ ተዘምኗል።'))
    } catch {
      setError(t('Could not save cycle draft. Your edits are preserved — try again.', 'የዙር ረቂቁን ማስቀመጥ አልተቻለም። ለውጦችዎ ተጠብቀዋል — እንደገና ይሞክሩ።'))
    } finally {
      setBusy(false)
    }
  }

  async function activateCycle() {
    if (busy || conflict || !current) return
    const validationError = validateForm(form, true)
    if (validationError) {
      setError(validationError)
      return
    }
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const res = await api.rpc('programme_cycle_command', {
        payload: {
          operation: 'activate_cycle',
          programme_id: programmeId,
          cycle_id: current.cycle_id,
          expected_revision: current.draft_revision,
          request_id: activateRequestId,
        }
      })
      if (res.error) {
        if ((res.status === 409 || res.error.code === 'PT409') && res.error.message === 'draft_changed') {
          setConflict(true)
          return
        }
        if ([403, 409, 422].includes(res.status) || ['PT403', 'PT409', 'PT422'].includes(res.error.code ?? '')) {
          setError(mapServerError(res.error, res.status))
          return
        }
        throw Error()
      }
      if (!validCycle(res.data, programmeId) || res.data.status !== 'active') throw Error()
      setCurrent(res.data)
      setForm(cycleToForm(res.data))
      setConflict(false)
      setCycles(prev => [res.data, ...prev.filter(c => c.cycle_id !== res.data.cycle_id)])
      setMessage(t('Assessment cycle activated. Pinned shared protocol versions are now locked for participating organizations.', 'የምዘና ዙሩ ነቅቷል። የተያያዙ የጋራ ፕሮቶኮሎች ለተሳታፊ ድርጅቶች ተቆልፈዋል።'))
    } catch {
      setError(t('Activation did not confirm. Retry safely using the same request to avoid duplicates.', 'ማንቃት አልተረጋገጠም። ድግግሞሽን ለማስቀረት በተመሳሳይ ጥያቄ እንደገና ይሞክሩ።'))
    } finally {
      setBusy(false)
    }
  }

  function protocolLabel(versionId: string): { name: string; version: number | null } {
    const found = protocols.find(p => p.version_id === versionId)
    if (found) return { name: am && found.name_am ? found.name_am : found.name_en, version: found.version_number }
    const fromCurrent = current?.requirements.find(item => item.protocol_version_id === versionId)
    if (fromCurrent) return { name: am && fromCurrent.name_am ? fromCurrent.name_am : fromCurrent.name_en, version: fromCurrent.version_number }
    return { name: versionId, version: null }
  }

  const isReadOnly = current?.status === 'active' || current?.status === 'closed'
  const availableProtocols = protocols.filter(p => !form.requirements.some(item => item.protocol_version_id === p.version_id))

  if (loading) {
    return <section className="panel cycles"><p role="status">{t('Loading assessment cycles…', 'የምዘና ዙሮችን በመጫን ላይ…')}</p></section>
  }

  if (problem) {
    return (
      <section className="panel cycles">
        <ReadProblem problem={problem} am={am} />
        {problem === 'failed' && (
          <div className="actions">
            <button type="button" className="secondary" onClick={() => setReloadTick(n => n + 1)}>
              <RefreshCw aria-hidden="true" />{t('Retry', 'እንደገና ይሞክሩ')}
            </button>
          </div>
        )}
      </section>
    )
  }

  if (editing) {
    return (
      <div className="cycles">
        <div className="actions" style={{ marginTop: 0 }}>
          <button type="button" className="secondary" onClick={() => { setEditing(false); setError(''); setMessage(''); setConflict(false) }}>
            <ArrowLeft aria-hidden="true" />{t('Back to cycles', 'ወደ ዙሮች ተመለስ')}
          </button>
        </div>

        <section className="panel">
          <div className="row-card-head">
            <div>
              <h2>{current ? current.title : t('New Assessment Cycle', 'አዲስ የምዘና ዙር')}</h2>
              <p style={{ margin: '0.25rem 0 0' }}>
                {isReadOnly
                  ? t('Active cycles lock pinned shared protocol versions, windows, and cohorts.', 'ንቁ ዙሮች የተያያዙ የጋራ ፕሮቶኮሎችን፣ ቀናትን እና ቡድኖችን ይቆልፋሉ።')
                  : t('Configure participating organizations, ordered baseline/retest windows, and pinned published shared protocols.', 'ተሳታፊ ድርጅቶችን፣ የመነሻና ድጋሚ ሙከራ ቀናትን እና የታተሙ የጋራ ፕሮቶኮሎችን ያዋቅሩ።')}
              </p>
            </div>
            <span className={current?.status === 'active' ? 'pill pill-accent' : 'pill'}>
              {current?.status === 'active'
                ? t('Active', 'ንቁ')
                : current?.status === 'closed'
                  ? t('Closed', 'ተዘግቷል')
                  : t('Draft', 'ረቂቅ')}
              {current ? ` · rev ${current.draft_revision}` : ''}
            </span>
          </div>

          {conflict && current && (
            <div className="callout" role="alert" style={{ marginTop: '1rem' }}>
              <strong>{t('Cycle draft changed in another session.', 'የዙሩ ረቂቅ በሌላ ክፍለ ጊዜ ተቀይሯል።')}</strong>
              <p>{t('Your unsaved edits are preserved below. Reload the latest saved revision and review before saving or activating.', 'ያልተቀመጡ ለውጦችዎ ከታች ተጠብቀዋል። ከማስቀመጥ ወይም ከማንቃት በፊት የቅርብ ጊዜውን ስሪት ይጫኑ።')}</p>
              <div className="actions">
                <button type="button" className="primary" onClick={() => { void openCycle(current.cycle_id) }}>
                  <RefreshCw aria-hidden="true" />{t('Reload latest cycle', 'የቅርብ ጊዜውን ዙር ጫን')}
                </button>
              </div>
            </div>
          )}

          <fieldset disabled={busy || isReadOnly} style={{ marginTop: '1rem' }}>
            <div className="cycle-grid">
              <label>
                {t('Cycle name', 'የዙር ስም')}
                <input
                  required
                  value={form.title}
                  placeholder={t('e.g. 2026 Youth Football Cycle 1', 'ምሳሌ፦ 2026 የወጣቶች እግር ኳስ ዙር 1')}
                  onChange={e => { setForm(prev => ({ ...prev, title: e.target.value })); setError('') }}
                />
              </label>
              <label>
                {t('Sport', 'ስፖርት')}
                <select value={form.sport_code} onChange={e => setForm(prev => ({ ...prev, sport_code: e.target.value }))}>
                  {SPORTS.map(([value, enLabel, amLabel]) => (
                    <option key={value} value={value}>{am ? amLabel : enLabel}</option>
                  ))}
                </select>
              </label>
            </div>

            <div className="setup-step">
              <h3>{t('Eligible age groups / cohorts', 'ብቁ የዕድሜ ቡድኖች')}</h3>
              <div className="cycle-checks">
                {AGE_GROUPS.map(group => (
                  <label key={group} className="cycle-check">
                    <input
                      type="checkbox"
                      checked={form.age_groups.includes(group)}
                      onChange={() => toggleAgeGroup(group)}
                    />
                    <span>{group}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="setup-step">
              <div className="row-card-head">
                <h3>{t('Participating enrolled organizations', 'ተሳታፊ የተመዘገቡ ድርጅቶች')}</h3>
                <span className="pill">{form.organization_ids.length} / {orgs.length}</span>
              </div>
              {!orgs.length ? (
                <div>
                  <p>{t('No organizations are enrolled in this programme yet.', 'በዚህ ፕሮግራም ውስጥ ገና የተመዘገቡ ድርጅቶች የሉም።')}</p>
                  {onNavigate && (
                    <button type="button" className="secondary" onClick={() => onNavigate('enrolled_orgs')}>
                      {t('Open Organizations', 'ድርጅቶችን ክፈት')}
                    </button>
                  )}
                </div>
              ) : (
                <div className="cycle-checks">
                  {orgs.map(org => (
                    <label key={org.organization_id} className="cycle-check">
                      <input
                        type="checkbox"
                        checked={form.organization_ids.includes(org.organization_id)}
                        onChange={() => toggleOrg(org.organization_id)}
                      />
                      <span>{org.organization_name}{org.district ? ` · ${org.district}` : ''}</span>
                    </label>
                  ))}
                </div>
              )}
            </div>

            <div className="setup-step">
              <h3><CalendarClock aria-hidden="true" /> {t('Ordered Baseline & Retest Windows', 'የመነሻ እና ድጋሚ ሙከራ ቀናት')}</h3>
              <div className="cycle-grid">
                <label>
                  {t('Baseline start date', 'የመነሻ መጀመሪያ ቀን')}
                  <input
                    type="date"
                    value={form.baseline_starts_on}
                    onChange={e => { setForm(prev => ({ ...prev, baseline_starts_on: e.target.value })); setError('') }}
                  />
                </label>
                <label>
                  {t('Baseline end date', 'የመነሻ መጨረሻ ቀን')}
                  <input
                    type="date"
                    value={form.baseline_ends_on}
                    onChange={e => { setForm(prev => ({ ...prev, baseline_ends_on: e.target.value })); setError('') }}
                  />
                </label>
                <label>
                  {t('Retest start date', 'የድጋሚ ሙከራ መጀመሪያ ቀን')}
                  <input
                    type="date"
                    value={form.retest_starts_on}
                    onChange={e => { setForm(prev => ({ ...prev, retest_starts_on: e.target.value })); setError('') }}
                  />
                </label>
                <label>
                  {t('Retest end date', 'የድጋሚ ሙከራ መጨረሻ ቀን')}
                  <input
                    type="date"
                    value={form.retest_ends_on}
                    onChange={e => { setForm(prev => ({ ...prev, retest_ends_on: e.target.value })); setError('') }}
                  />
                </label>
              </div>
            </div>

            <div className="setup-step">
              <div className="row-card-head">
                <h3><ShieldCheck aria-hidden="true" /> {t('Pinned Approved Shared Protocol Versions', 'የተያያዙ የታተሙ የጋራ ፕሮቶኮሎች')}</h3>
                <span className="pill">{t('Published shared only', 'የታተሙ የጋራ ብቻ')}</span>
              </div>
              <p>{t('Only government-approved published shared versions can be pinned to a cycle. Unpublished drafts and organization local copies are excluded.', 'በመንግሥት የጸደቁ የታተሙ የጋራ ስሪቶች ብቻ ሊያያዙ ይችላሉ። ረቂቆች እና አካባቢያዊ ቅጂዎች አይካተቱም።')}</p>

              {!isReadOnly && (
                !protocols.length ? (
                  <div className="actions">
                    <p style={{ margin: 0 }}>{t('No published shared protocols are available yet.', 'የታተሙ የጋራ ፕሮቶኮሎች ገና የሉም።')}</p>
                    {onNavigate && (
                      <button type="button" className="secondary" onClick={() => onNavigate('protocols')}>
                        {t('Open Assessment Library', 'የምዘና መጻሕፍት ክፈት')}
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="cycle-grid" style={{ alignItems: 'end', marginBottom: '0.75rem' }}>
                    <label>
                      {t('Add published shared protocol', 'የታተመ የጋራ ፕሮቶኮል ያክሉ')}
                      <select
                        aria-label={t('Add published shared protocol', 'የታተመ የጋራ ፕሮቶኮል ያክሉ')}
                        value={selectedProtocolId}
                        onChange={e => setSelectedProtocolId(e.target.value)}
                      >
                        <option value="">{t('Choose a published standard…', 'የታተመ መስፈርት ይምረጡ…')}</option>
                        {availableProtocols.map(p => (
                          <option key={p.version_id} value={p.version_id}>
                            {(am && p.name_am ? p.name_am : p.name_en)} · v{p.version_number}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button type="button" className="secondary" disabled={!selectedProtocolId} onClick={addProtocolVersion}>
                      <Plus aria-hidden="true" />{t('Pin version', 'ስሪት አያይዝ')}
                    </button>
                  </div>
                )
              )}

              {!form.requirements.length ? (
                <p className="chart-empty">{t('No protocol versions pinned to this cycle yet.', 'ለዚህ ዙር የተያያዙ ፕሮቶኮሎች ገና የሉም።')}</p>
              ) : (
                <div className="cycle-list">
                  {form.requirements.map(item => {
                    const meta = protocolLabel(item.protocol_version_id)
                    return (
                      <div className="cycle-test-row" key={item.protocol_version_id}>
                        <div className="cycle-test-meta">
                          <strong>{meta.name}</strong>
                          {meta.version !== null && <span className="pill pill-accent">v{meta.version}</span>}
                          <span className="pill">
                            {item.is_required ? t('Required', 'አስገዳጅ') : t('Optional', 'አማራጭ')}
                          </span>
                        </div>
                        {!isReadOnly && (
                          <div className="cycle-test-actions">
                            <div className="segmented" role="group" aria-label={`${meta.name} ${t('requirement', 'ግዴታ')}`}>
                              <button
                                type="button"
                                aria-pressed={item.is_required}
                                onClick={() => toggleRequired(item.protocol_version_id, true)}
                              >
                                {t('Required', 'አስገዳጅ')}
                              </button>
                              <button
                                type="button"
                                aria-pressed={!item.is_required}
                                onClick={() => toggleRequired(item.protocol_version_id, false)}
                              >
                                {t('Optional', 'አማራጭ')}
                              </button>
                            </div>
                            <button
                              type="button"
                              className="secondary"
                              aria-label={t(`Remove ${meta.name}`, `${meta.name} አስወግድ`)}
                              onClick={() => removeProtocolVersion(item.protocol_version_id)}
                            >
                              <Trash2 aria-hidden="true" />
                            </button>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </fieldset>

          {error && <p role="alert" style={{ marginTop: '0.75rem' }}>{error}</p>}
          {message && <p role="status" style={{ marginTop: '0.75rem' }}>{message}</p>}

          {!isReadOnly && (
            <div className="actions">
              <button type="button" className="secondary" disabled={busy || conflict} onClick={() => { void saveDraft() }}>
                {current ? t('Save cycle draft', 'የዙር ረቂቅ አስቀምጥ') : t('Create draft cycle', 'የዙር ረቂቅ ፍጠር')}
              </button>
              {current && (
                <button type="button" className="primary" disabled={busy || conflict} onClick={() => { void activateCycle() }}>
                  <CheckCircle2 aria-hidden="true" />{t('Activate cycle', 'ዙሩን አንቃ')}
                </button>
              )}
            </div>
          )}
        </section>
      </div>
    )
  }

  return (
    <div className="cycles">
      <section className="panel">
        <div className="row-card-head">
          <div>
            <h2><CalendarClock aria-hidden="true" /> {t('Assessment Cycles', 'የምዘና ዙሮች')}</h2>
            <p style={{ margin: '0.25rem 0 0' }}>
              {t('Define who participates, when baseline and retest windows run, and which published shared standards are required or optional.', 'ማን እንደሚሳተፍ፣ የመነሻና ድጋሚ ሙከራ ቀናትን እና የታተሙ የጋራ መስፈርቶችን ይወስኑ።')}
            </p>
          </div>
          <button type="button" className="primary" style={{ marginTop: 0 }} onClick={openNewCycle}>
            <Plus aria-hidden="true" />{t('New cycle', 'አዲስ ዙር')}
          </button>
        </div>

        {error && <p role="alert" style={{ marginTop: '0.75rem' }}>{error}</p>}

        {!cycles.length ? (
          <div className="empty" style={{ paddingBlock: '2.5rem' }}>
            <h3>{t('No assessment cycles configured yet', 'የምዘና ዙሮች ገና አልተዋቀሩም')}</h3>
            <p>{t('Create your first cycle to assign enrolled organizations, ordered baseline/retest dates, and pinned published shared standards.', 'የተመዘገቡ ድርጅቶችን፣ የመነሻ/ድጋሚ ቀናትን እና የታተሙ የጋራ ፕሮቶኮሎችን ለመመደብ የመጀመሪያውን ዙር ይፍጠሩ።')}</p>
            <button type="button" className="primary" onClick={openNewCycle}>
              <Plus aria-hidden="true" />{t('Create first assessment cycle', 'የመጀመሪያውን የምዘና ዙር ፍጠር')}
            </button>
          </div>
        ) : (
          <div className="cycle-list" style={{ marginTop: '1rem' }}>
            {cycles.map(c => (
              <button
                key={c.cycle_id}
                type="button"
                className="cycle-card"
                onClick={() => { void openCycle(c.cycle_id) }}
              >
                <div className="cycle-card-meta">
                  <strong>{c.title}</strong>
                  <small>
                    {t('Baseline', 'መነሻ')}: {c.baseline_window.starts_on} → {c.baseline_window.ends_on} · {t('Retest', 'ድጋሚ')}: {c.retest_window.starts_on} → {c.retest_window.ends_on}
                  </small>
                  <small>
                    {c.age_groups.join(', ')} · {c.organizations.length} {t('organizations', 'ድርጅቶች')} · {c.requirements.length} {t('pinned tests', 'የተያያዙ ሙከራዎች')}
                  </small>
                </div>
                <span className={c.status === 'active' ? 'pill pill-accent' : 'pill'}>
                  {c.status === 'active' ? t('Active', 'ንቁ') : c.status === 'closed' ? t('Closed', 'ተዘግቷል') : t('Draft', 'ረቂቅ')}
                </span>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
