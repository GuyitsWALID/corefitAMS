import { lazy, Suspense, useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { motion } from 'motion/react'
import { BookMarked, Copy, Eye, Plus, RefreshCw, ShieldCheck } from 'lucide-react'
import { tr } from './i18n'
import type { WorkspaceAssignment } from './workspace'

const ScoringPreview = lazy(() => import('./scoring-preview'))
const ValidationExceptions = lazy(() => import('./validation-exceptions'))
const LibraryNotices = lazy(() => import('./library-notices'))

export interface ProtocolTemplate {
  id: string
  protocol_id?: string
  name: string
  category: 'Speed' | 'Power' | 'Agility' | 'Endurance'
  equipment: string
  eligibility: string
  source: 'shared' | 'local'
  designation: 'required' | 'optional' | 'local'
  version: number
  state: 'published' | 'draft'
  method: string
  unit: string
  scoring: 'best_overall' | 'independent_best'
  instructions: string
}

function normalizeCategory(raw: unknown): ProtocolTemplate['category'] {
  const s = String(raw ?? 'Speed').toLowerCase()
  if (s.includes('power') || s.includes('jump')) return 'Power'
  if (s.includes('agil')) return 'Agility'
  if (s.includes('endur') || s.includes('yo')) return 'Endurance'
  return 'Speed'
}

function parseCatalogueItem(raw: unknown, am: boolean): ProtocolTemplate | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const def = (r.definition && typeof r.definition === 'object' ? r.definition : {}) as Record<string, unknown>
  const id = String(r.version_id ?? r.id ?? r.protocol_id ?? '')
  if (!id) return null
  const nameEn = String(r.name_en ?? def.name_en ?? r.name ?? '')
  const nameAm = String(r.name_am ?? def.name_am ?? '')
  const name = (am && nameAm) ? nameAm : (nameEn || 'Protocol')
  const source: 'shared' | 'local' = r.scope === 'local' || r.source === 'local' ? 'local' : 'shared'
  const state: 'published' | 'draft' = r.status === 'draft' || r.state === 'draft' ? 'draft' : 'published'
  const designation: ProtocolTemplate['designation'] = source === 'local'
    ? 'local'
    : (r.reporting_designated === true || r.designation === 'required' ? 'required' : 'optional')
  const scoringRaw = String(r.scoring_rule ?? def.scoring_rule ?? r.scoring ?? 'best_overall')
  const scoring: ProtocolTemplate['scoring'] = scoringRaw.includes('independent') ? 'independent_best' : 'best_overall'
  return {
    id,
    protocol_id: typeof r.protocol_id === 'string' ? r.protocol_id : undefined,
    name,
    category: normalizeCategory(r.category ?? def.category),
    equipment: String(r.apparatus ?? def.apparatus ?? r.equipment ?? 'Standard equipment'),
    eligibility: String(r.eligibility ?? def.eligibility ?? 'U14, U16, U18'),
    source,
    designation,
    version: typeof r.version_number === 'number' ? r.version_number : (typeof r.version === 'number' ? r.version : 1),
    state,
    method: String(r.measurement_method ?? def.measurement_method ?? r.method ?? 'Standard method'),
    unit: String(r.unit ?? def.unit ?? 's'),
    scoring,
    instructions: String((am ? (r.instructions_am ?? def.instructions_am) : null) ?? r.instructions_en ?? def.instructions_en ?? r.instructions ?? ''),
  }
}

export default function ProtocolLibrary({ api, target, readOnly = false, am }: {
  api?: SupabaseClient
  account: string
  target: WorkspaceAssignment
  readOnly?: boolean
  am: boolean
}) {
  const t = tr(am)
  const [items, setItems] = useState<ProtocolTemplate[]>([])
  const [loading, setLoading] = useState(Boolean(api))
  const [loadError, setLoadError] = useState('')
  const [reloadTick, setReloadTick] = useState(0)
  const [busy, setBusy] = useState(false)

  const [category, setCategory] = useState('All')
  const [equipment, setEquipment] = useState('All')
  const [eligibility, setEligibility] = useState('All')
  const [previewId, setPreviewId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [draftName, setDraftName] = useState('')
  const [draftCategory, setDraftCategory] = useState<ProtocolTemplate['category']>('Speed')
  const [draftEquipment, setDraftEquipment] = useState('Cones & stopwatch')
  const [draftUnit, setDraftUnit] = useState('s')
  const [status, setStatus] = useState('')
  const [errorMsg, setErrorMsg] = useState('')
  const [section, setSection] = useState<'catalogue' | 'scoring' | 'validation' | 'notices'>('catalogue')

  const canAuthor = !readOnly && (target.role === 'organization_administrator' || target.role === 'head_coach')

  useEffect(() => {
    if (!api) return
    let active = true
    setLoading(true)
    setLoadError('')
    void api.rpc('protocol_library_command', {
      payload: { operation: 'list_catalogue', organization_id: target.organization_id }
    }).then(res => {
      if (!active) return
      setLoading(false)
      if (res.error) {
        setLoadError(t('Could not load protocol library. Check permissions and retry.', 'የፕሮቶኮል ቤተ-መጻሕፍትን መጫን አልተቻለም። እንደገና ይሞክሩ።'))
        return
      }
      const raw = res.data && typeof res.data === 'object'
        ? ((res.data as { versions?: unknown[]; protocols?: unknown[] }).versions
          ?? (res.data as { protocols?: unknown[] }).protocols
          ?? [])
        : []
      const parsed = Array.isArray(raw)
        ? raw.map(row => parseCatalogueItem(row, am)).filter((x): x is ProtocolTemplate => Boolean(x))
        : []
      setItems(parsed)
    })
    return () => { active = false }
  }, [api, target.organization_id, am, reloadTick])

  // Unpublished shared drafts stay hidden from organization inventory (P74).
  const visible = items.filter(p => {
    if (p.source === 'shared' && p.state === 'draft') return false
    if (p.source === 'local' && p.state === 'draft' && !canAuthor) return false
    if (category !== 'All' && p.category !== category) return false
    if (equipment !== 'All' && !p.equipment.toLowerCase().includes(equipment.toLowerCase())) return false
    if (eligibility !== 'All' && !p.eligibility.includes(eligibility)) return false
    return true
  })

  async function duplicateLocal(source: ProtocolTemplate) {
    setErrorMsg('')
    setStatus('')
    let newId: string = crypto.randomUUID()
    if (api) {
      setBusy(true)
      try {
        const res = await api.rpc('protocol_library_command', {
          payload: {
            operation: 'duplicate_shared_to_local',
            organization_id: target.organization_id,
            source_protocol_id: source.protocol_id ?? source.id,
            source_version_id: source.id,
            request_id: crypto.randomUUID()
          }
        })
        if (res.error) {
          setErrorMsg(t('Could not duplicate protocol as local draft.', 'ፕሮቶኮሉን እንደ አካባቢያዊ ረቂቅ መቅዳት አልተቻለም።'))
          return
        }
        const data = (res.data && typeof res.data === 'object' ? res.data : {}) as Record<string, unknown>
        if (typeof data.version_id === 'string') newId = data.version_id
        else if (typeof data.id === 'string') newId = data.id
      } finally {
        setBusy(false)
      }
    }
    const copy: ProtocolTemplate = {
      ...source,
      id: newId,
      name: `${source.name} (Local copy)`,
      source: 'local',
      designation: 'local',
      version: 1,
      state: 'draft',
    }
    setItems(prev => [copy, ...prev.filter(x => x.id !== copy.id)])
    setPreviewId(copy.id)
    setStatus(t('Duplicated as a local draft. Shared original is unchanged and local copies cannot satisfy required government tests.', 'እንደ አካባቢያዊ ረቂቅ ተቀድቷል። የጋራው ዋና አልተቀየረም፤ አካባቢያዊ ቅጂዎች አስፈላጊ የመንግሥት ሙከራዎችን አይተኩም።'))
  }

  async function createLocal() {
    setErrorMsg('')
    setStatus('')
    if (!draftName.trim()) return setStatus(t('Enter a local protocol name.', 'የአካባቢያዊ ፕሮቶኮል ስም ያስገቡ።'))
    let newId: string = crypto.randomUUID()
    if (api) {
      setBusy(true)
      try {
        const res = await api.rpc('protocol_library_command', {
          payload: {
            operation: 'create_local_draft',
            organization_id: target.organization_id,
            name: draftName.trim(),
            category: draftCategory,
            equipment: draftEquipment.trim() || 'Standard equipment',
            unit: draftUnit.trim() || 's',
            request_id: crypto.randomUUID()
          }
        })
        if (res.error) {
          setErrorMsg(t('Could not create local protocol draft.', 'አካባቢያዊ የፕሮቶኮል ረቂቅ መፍጠር አልተቻለም።'))
          return
        }
        const data = (res.data && typeof res.data === 'object' ? res.data : {}) as Record<string, unknown>
        if (typeof data.version_id === 'string') newId = data.version_id
        else if (typeof data.id === 'string') newId = data.id
      } finally {
        setBusy(false)
      }
    }
    const created: ProtocolTemplate = {
      id: newId,
      name: draftName.trim(),
      category: draftCategory,
      equipment: draftEquipment.trim() || 'Standard equipment',
      eligibility: 'U16, U18',
      source: 'local',
      designation: 'local',
      version: 1,
      state: 'draft',
      method: 'Organization local standard',
      unit: draftUnit.trim() || 's',
      scoring: 'best_overall',
      instructions: 'Local academy protocol. Excluded from government reporting.'
    }
    setItems(prev => [created, ...prev])
    setDraftName('')
    setCreating(false)
    setPreviewId(created.id)
    setStatus(t('Local protocol draft created.', 'አካባቢያዊ የፕሮቶኮል ረቂቅ ተፈጥሯል።'))
  }

  async function publishLocal(id: string) {
    setErrorMsg('')
    setStatus('')
    if (api) {
      setBusy(true)
      try {
        const res = await api.rpc('protocol_library_command', {
          payload: {
            operation: 'publish_version',
            organization_id: target.organization_id,
            version_id: id,
            protocol_id: id,
            request_id: crypto.randomUUID()
          }
        })
        if (res.error) {
          setErrorMsg(t('Could not publish local protocol.', 'አካባቢያዊ ፕሮቶኮሉን ማተም አልተቻለም።'))
          return
        }
      } finally {
        setBusy(false)
      }
    }
    setItems(prev => prev.map(p => p.id === id ? { ...p, state: 'published' as const } : p))
    setStatus(t('Local protocol published. Published rules are read-only; future edits start a new version.', 'አካባቢያዊ ፕሮቶኮል ታትሟል። የታተሙ ሕጎች ለንባብ ብቻ ናቸው፤ ወደፊት የሚደረጉ ለውጦች አዲስ ስሪት ይጀምራሉ።'))
  }

  async function startNewVersion(source: ProtocolTemplate) {
    setErrorMsg('')
    setStatus('')
    let newId: string = crypto.randomUUID()
    if (api) {
      setBusy(true)
      try {
        const res = await api.rpc('protocol_library_command', {
          payload: {
            operation: 'new_version',
            organization_id: target.organization_id,
            version_id: source.id,
            protocol_id: source.protocol_id ?? source.id,
            request_id: crypto.randomUUID()
          }
        })
        if (res.error) {
          setErrorMsg(t('Could not start a new protocol version.', 'አዲስ የፕሮቶኮል ስሪት መጀመር አልተቻለም።'))
          return
        }
        const data = (res.data && typeof res.data === 'object' ? res.data : {}) as Record<string, unknown>
        if (typeof data.version_id === 'string') newId = data.version_id
        else if (typeof data.id === 'string') newId = data.id
      } finally {
        setBusy(false)
      }
    }
    const nextVer: ProtocolTemplate = {
      ...source,
      id: newId,
      version: source.version + 1,
      state: 'draft',
    }
    setItems(prev => [nextVer, ...prev])
    setPreviewId(nextVer.id)
    setStatus(am
      ? `ስሪት v${nextVer.version} ረቂቅ ተፈጥሯል። v${source.version} እንደነበረ ይቆያል።`
      : `Draft v${nextVer.version} created. Published v${source.version} remains read-only.`)
  }

  const preview = items.find(p => p.id === previewId)

  const fieldReference = readOnly && target.role === 'performance_coach'
  const tabs: Array<['catalogue' | 'scoring' | 'validation' | 'notices', string]> = [
    ['catalogue', t('Protocol library', 'የፕሮቶኮል ቤተ-መጻሕፍት')],
    ['scoring', t('Structured entry & scoring', 'የተደራጀ ምዝገባ እና ውጤት')],
    ['validation', t('Validation & exceptions', 'ማረጋገጫ እና ልዩ ፈቃዶች')],
    ['notices', t('Release notices', 'የሕትመት ማሳወቂያዎች')],
  ]

  return <>
    {!fieldReference && <div className="segmented" role="group" aria-label={t('Protocol library sections', 'የፕሮቶኮል ቤተ-መጻሕፍት ክፍሎች')} style={{ marginBottom: '1rem' }}>
      {tabs.map(([id, label]) => (
        <button key={id} type="button" aria-pressed={section === id} onClick={() => setSection(id)}>
          {section === id && <motion.span layoutId="protocol-tab-thumb" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} className="segmented-thumb" aria-hidden="true" />}
          {label}
        </button>
      ))}
    </div>}

    {!fieldReference && section === 'scoring' ? (
      <Suspense fallback={<p>{t('Loading scoring preview…', 'የውጤት ቅድመ-እይታ በመጫን ላይ…')}</p>}>
        <ScoringPreview api={api} orgId={target.organization_id} am={am} />
      </Suspense>
    ) : !fieldReference && section === 'validation' ? (
      <Suspense fallback={<p>{t('Loading validation…', 'ማረጋገጫ በመጫን ላይ…')}</p>}>
        <ValidationExceptions api={api} orgId={target.organization_id} canReview={canAuthor || target.actions.includes('finalize')} am={am} />
      </Suspense>
    ) : !fieldReference && section === 'notices' ? (
      <Suspense fallback={<p>{t('Loading release notices…', 'የሕትመት ማሳወቂያዎች በመጫን ላይ…')}</p>}>
        <LibraryNotices api={api} orgId={target.organization_id} protocols={items} am={am} onOpenProtocol={id => { setPreviewId(id); setSection('catalogue') }} />
      </Suspense>
    ) : <div className="split-layout">
      <section className="panel">
        {readOnly && (
          <div className="callout" style={{ marginBottom: '1rem' }}>
            <div className="row-card-head" style={{ marginBottom: '0.25rem' }}>
              <strong>
                <BookMarked aria-hidden="true" style={{ width: 15, height: 15, marginRight: 6, verticalAlign: 'text-bottom' }} />
                {target.role === 'performance_coach'
                  ? t('Field Testing Reference (Read-Only)', 'የሜዳ ምዘና ማጣቀሻ (የሚነበብ ብቻ)')
                  : t('Branch Testing Reference (Read-Only)', 'የቅርንጫፍ የምዘና ማጣቀሻ (የሚነበብ ብቻ)')}
              </strong>
              <span className="pill">{t('Read-only', 'የሚነበብ ብቻ')}</span>
            </div>
            <p style={{ margin: 0 }}>
              {target.role === 'performance_coach'
                ? t(
                  'Use this field guide to verify exact test distances, equipment setup rules, and attempt instructions trackside. Creating or editing protocols is managed by Organization Administrators and Head Coaches.',
                  'በሜዳ ላይ ትክክለኛ የሙከራ ርቀቶችን፣ የመሣሪያ ዝግጅት ሕጎችን እና የሙከራ መመሪያዎችን ለማረጋገጥ ይህንን መመሪያ ይጠቀሙ።'
                )
                : t(
                  'Use this reference to verify required programme protocols, equipment checklists, and station setup instructions for your branch. Creating or editing protocols is managed by Organization Administrators and Head Coaches.',
                  'በቅርንጫፍዎ ውስጥ የሚያስፈልጉ የፕሮግራም ፕሮቶኮሎችን፣ የመሣሪያ ዝርዝሮችን እና የጣቢያ ዝግጅት መመሪያዎችን ለማረጋገጥ ይህንን ማጣቀሻ ይጠቀሙ። ፕሮቶኮሎችን መፍጠር ወይም ማስተካከል በድርጅት አስተዳዳሪዎች እና ዋና አሰልጣኞች ይከናወናል።'
                )}
            </p>
          </div>
        )}
        <div className="row-card-head">
          <h2>{t('Shared and local protocols', 'የጋራ እና አካባቢያዊ ፕሮቶኮሎች')}</h2>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
            {api && (
              <button type="button" className="secondary" style={{ minHeight: 44 }} onClick={() => setReloadTick(n => n + 1)}>
                <RefreshCw aria-hidden="true"/>{t('Refresh', 'አድስ')}
              </button>
            )}
            {canAuthor && (
              <button type="button" className="primary" style={{ marginTop: 0 }} onClick={() => setCreating(c => !c)}>
                <Plus aria-hidden="true"/>{t('Create local test', 'አካባቢያዊ ሙከራ ፍጠር')}
              </button>
            )}
          </div>
        </div>
        <p>{t('Government-approved shared standards and academy-local protocols in one library. Local copies cannot satisfy required programme tests.', 'በመንግሥት የጸደቁ የጋራ መስፈርቶች እና አካባቢያዊ ፕሮቶኮሎች በአንድ ቤተ-መጻሕፍት ውስጥ። አካባቢያዊ ቅጂዎች አስፈላጊ የፕሮግራም ሙከራዎችን አያሟሉም።')}</p>

        <div className="org-grid" style={{ marginBottom: '0.75rem' }}>
          <label>{t('Category', 'ምድብ')}<select aria-label={t('Category', 'ምድብ')} value={category} onChange={e => setCategory(e.target.value)}>
            {['All', 'Speed', 'Power', 'Agility', 'Endurance'].map(c => <option key={c} value={c}>{c}</option>)}
          </select></label>
          <label>{t('Equipment', 'መሣሪያ')}<select aria-label={t('Equipment', 'መሣሪያ')} value={equipment} onChange={e => setEquipment(e.target.value)}>
            <option value="All">{t('All equipment', 'ሁሉም መሣሪያዎች')}</option>
            <option value="Electronic timing gates">Electronic timing gates</option>
            <option value="Measuring mat">Measuring mat</option>
            <option value="Measuring tape">Measuring tape</option>
          </select></label>
          <label>{t('Eligibility', 'ብቁነት')}<select aria-label={t('Eligibility', 'ብቁነት')} value={eligibility} onChange={e => setEligibility(e.target.value)}>
            {['All', 'U14', 'U16', 'U18', 'Senior'].map(g => <option key={g} value={g}>{g}</option>)}
          </select></label>
        </div>

        {canAuthor && creating && (
          <div className="setup-step">
            <h3><BookMarked aria-hidden="true"/> {t('New local protocol draft', 'አዲስ አካባቢያዊ የፕሮቶኮል ረቂቅ')}</h3>
            <div className="org-grid">
              <label>{t('Protocol name', 'የፕሮቶኮል ስም')}<input value={draftName} onChange={e => setDraftName(e.target.value)} placeholder="10m Acceleration"/></label>
              <label>{t('Category', 'ምድብ')}<select value={draftCategory} onChange={e => setDraftCategory(e.target.value as ProtocolTemplate['category'])}>
                {(['Speed', 'Power', 'Agility', 'Endurance'] as const).map(c => <option key={c}>{c}</option>)}
              </select></label>
              <label>{t('Equipment', 'መሣሪያ')}<input value={draftEquipment} onChange={e => setDraftEquipment(e.target.value)}/></label>
              <label>{t('Unit', 'መለኪያ')}<input value={draftUnit} onChange={e => setDraftUnit(e.target.value)}/></label>
            </div>
            <div className="actions" style={{ marginTop: '0.75rem' }}>
              <button type="button" className="primary" disabled={busy} onClick={() => { void createLocal() }}>{t('Save local draft', 'አካባቢያዊ ረቂቅ አስቀምጥ')}</button>
              <button type="button" className="secondary" onClick={() => setCreating(false)}>{t('Cancel', 'ሰርዝ')}</button>
            </div>
          </div>
        )}

        {loading && <p role="status">{t('Loading protocol library…', 'የፕሮቶኮል ቤተ-መጻሕፍት በመጫን ላይ…')}</p>}
        {loadError && (
          <div className="callout" role="alert">
            {loadError}
            <div className="actions" style={{ marginTop: '0.5rem' }}>
              <button type="button" className="secondary" onClick={() => setReloadTick(n => n + 1)}>{t('Try again', 'እንደገና ሞክር')}</button>
            </div>
          </div>
        )}
        {errorMsg && <p role="alert">{errorMsg}</p>}
        <p role="status">{status}</p>

        {!loading && !loadError && visible.length === 0 && (
          <p role="status">
            {t('No published shared or local protocols match your filters yet.', 'ከማጣሪያዎችዎ ጋር የሚዛመዱ የታተሙ የጋራ ወይም አካባቢያዊ ፕሮቶኮሎች ገና የሉም።')}
          </p>
        )}

        {visible.map(p => (
          <article className="row-card" key={p.id}>
            <div className="row-card-head">
              <strong>{p.name} · v{p.version}</strong>
              <span className={p.designation === 'required' ? 'pill pill-accent' : 'pill'}>
                {p.designation === 'required'
                  ? t('Required for your programme', 'ለፕሮግራምዎ አስፈላጊ')
                  : p.designation === 'optional'
                    ? t('Optional template', 'አማራጭ አብነት')
                    : t('Local · Outside government reporting', 'አካባቢያዊ · ከመንግሥት ሪፖርት ውጭ')}
              </span>
            </div>
            <p>{p.category} · {p.equipment} · {p.eligibility} · {p.state === 'published' ? t('Published (read-only)', 'የታተመ (ለንባብ ብቻ)') : t('Draft', 'ረቂቅ')}</p>
            <div className="actions">
              <button type="button" className="secondary" onClick={() => setPreviewId(p.id)}>
                <Eye aria-hidden="true"/>{t('View protocol', 'ፕሮቶኮል ይመልከቱ')}
              </button>
              {canAuthor && p.source === 'shared' && (
                <button type="button" className="secondary" disabled={busy} onClick={() => { void duplicateLocal(p) }}>
                  <Copy aria-hidden="true"/>{t('Duplicate as local draft', 'እንደ አካባቢያዊ ረቂቅ ቅዳ')}
                </button>
              )}
              {canAuthor && p.source === 'local' && p.state === 'draft' && (
                <button type="button" className="primary" style={{ marginTop: 0 }} disabled={busy} onClick={() => { void publishLocal(p.id) }}>
                  <ShieldCheck aria-hidden="true"/>{t('Publish local protocol', 'አካባቢያዊ ፕሮቶኮል አትም')}
                </button>
              )}
              {canAuthor && p.source === 'local' && p.state === 'published' && (
                <button type="button" className="secondary" disabled={busy} onClick={() => { void startNewVersion(p) }}>
                  {t('Start new version', 'አዲስ ስሪት ጀምር')}
                </button>
              )}
            </div>
          </article>
        ))}
      </section>

      <section className="panel">
        <h2>{t('Publication & station preview', 'የሕትመት እና የጣቢያ ቅድመ-እይታ')}</h2>
        {!preview ? (
          <p>{t('Select View protocol on any template to inspect instructions, units, scoring rule, and station preview.', 'መመሪያዎችን፣ መለኪያዎችን፣ የውጤት ሕግን እና የጣቢያ ቅድመ-እይታን ለመመልከት በማንኛውም አብነት ላይ ፕሮቶኮል ይመልከቱ የሚለውን ይምረጡ።')}</p>
        ) : (
          <div className="setup-step">
            <div className="row-card-head">
              <h3>{preview.name} (v{preview.version})</h3>
              <span className="pill">{preview.state}</span>
            </div>
            <p>{preview.instructions}</p>
            <p><strong>{t('Method', 'ዘዴ')}:</strong> {preview.method} · <strong>{t('Unit', 'መለኪያ')}:</strong> {preview.unit}</p>
            <p><strong>{t('Scoring rule', 'የውጤት ሕግ')}:</strong> {preview.scoring === 'best_overall' ? t('Best overall attempt', 'ምርጥ አጠቃላይ ሙከራ') : t('Independent best values', 'ገለልተኛ ምርጥ እሴቶች')}</p>
            {preview.source === 'local' && (
              <div className="callout">{t('Local copy — has its own identity and cannot satisfy a required government reporting test.', 'አካባቢያዊ ቅጂ — የራሱ ማንነት አለው፤ አስፈላጊ የመንግሥት ሪፖርት ሙከራን አያሟላም።')}</div>
            )}
          </div>
        )}
      </section>
    </div>}
  </>
}
