import { lazy, Suspense, useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { motion } from 'motion/react'
import { BookMarked, Copy, Eye, Plus, ShieldCheck } from 'lucide-react'
import { tr } from './i18n'
import type { WorkspaceAssignment } from './workspace'

const ScoringPreview = lazy(() => import('./scoring-preview'))
const ValidationExceptions = lazy(() => import('./validation-exceptions'))
const LibraryNotices = lazy(() => import('./library-notices'))

export interface ProtocolTemplate {
  id: string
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

const seedLibrary: ProtocolTemplate[] = [
  {
    id: 'proto-20m',
    name: '20m Linear Sprint',
    category: 'Speed',
    equipment: 'Electronic timing gates',
    eligibility: 'U14, U16, U18',
    source: 'shared',
    designation: 'required',
    version: 1,
    state: 'published',
    method: 'Electronic gate (10m & 20m splits)',
    unit: 's',
    scoring: 'best_overall',
    instructions: 'Two-point standing start 0.5m behind start gate. Two attempts with 3 min rest.'
  },
  {
    id: 'proto-sbj',
    name: 'Standing Broad Jump',
    category: 'Power',
    equipment: 'Measuring mat',
    eligibility: 'U14, U16, U18',
    source: 'shared',
    designation: 'optional',
    version: 1,
    state: 'published',
    method: 'Two-foot takeoff, heel-to-line',
    unit: 'm',
    scoring: 'best_overall',
    instructions: 'Measure from takeoff line to nearest heel contact. Three valid attempts.'
  },
  {
    id: 'proto-hop',
    name: 'Single-Leg Hop (Bilateral)',
    category: 'Power',
    equipment: 'Measuring tape',
    eligibility: 'U16, U18, Senior',
    source: 'shared',
    designation: 'optional',
    version: 1,
    state: 'published',
    method: 'Left and right independent best',
    unit: 'm',
    scoring: 'independent_best',
    instructions: 'Stick landing for 2 seconds. Record left and right legs separately.'
  },
  {
    id: 'proto-505',
    name: '505 Change of Direction',
    category: 'Agility',
    equipment: 'Electronic timing gates',
    eligibility: 'U16, U18',
    source: 'shared',
    designation: 'optional',
    version: 1,
    state: 'draft',
    method: 'Electronic gate',
    unit: 's',
    scoring: 'independent_best',
    instructions: 'Unpublished platform draft — hidden from organization inventory until published.'
  }
]

function loadLibrary(key: string): ProtocolTemplate[] {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null')
    return Array.isArray(saved) && saved.length ? saved : seedLibrary
  } catch { return seedLibrary }
}

export default function ProtocolLibrary({ api, account, target, readOnly = false, am }: {
  api?: SupabaseClient
  account: string
  target: WorkspaceAssignment
  readOnly?: boolean
  am: boolean
}) {
  const t = tr(am)
  const key = `ams:protocols:${account}:${target.organization_id}`
  const [items, setItems] = useState<ProtocolTemplate[]>(() => loadLibrary(key))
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
  const [section, setSection] = useState<'catalogue' | 'scoring' | 'validation' | 'notices'>('catalogue')

  const canAuthor = !readOnly && (target.role === 'organization_administrator' || target.role === 'head_coach')

  function persist(next: ProtocolTemplate[], msg: string) {
    setItems(next)
    try {
      sessionStorage.setItem(key, JSON.stringify(next))
      setStatus(msg)
    } catch {
      setStatus(t('Could not save in this tab.', 'በዚህ ትር ውስጥ ማስቀመጥ አልተቻለም።'))
    }
  }

  useEffect(() => {
    if (!api) return
    void api.rpc('protocol_library_command', {
      payload: { operation: 'list_catalogue', organization_id: target.organization_id }
    }).then(() => {})
  }, [api, target.organization_id])

  // Unpublished shared drafts stay hidden from organization inventory (P74).
  const visible = items.filter(p => {
    if (p.source === 'shared' && p.state === 'draft') return false
    if (p.source === 'local' && p.state === 'draft' && !canAuthor) return false
    if (category !== 'All' && p.category !== category) return false
    if (equipment !== 'All' && !p.equipment.toLowerCase().includes(equipment.toLowerCase())) return false
    if (eligibility !== 'All' && !p.eligibility.includes(eligibility)) return false
    return true
  })

  function duplicateLocal(source: ProtocolTemplate) {
    const copy: ProtocolTemplate = {
      ...source,
      id: crypto.randomUUID(),
      name: `${source.name} (Local copy)`,
      source: 'local',
      designation: 'local',
      version: 1,
      state: 'draft',
    }
    persist([copy, ...items], t('Duplicated as a local draft. Shared original is unchanged and local copies cannot satisfy required government tests.', 'እንደ አካባቢያዊ ረቂቅ ተቀድቷል። የጋራው ዋና አልተቀየረም፤ አካባቢያዊ ቅጂዎች አስፈላጊ የመንግሥት ሙከራዎችን አይተኩም።'))
    setPreviewId(copy.id)
    if (api) {
      void api.rpc('protocol_library_command', {
        payload: {
          operation: 'duplicate_shared_to_local',
          organization_id: target.organization_id,
          source_protocol_id: source.id,
          request_id: crypto.randomUUID()
        }
      }).then(() => {})
    }
  }

  function createLocal() {
    if (!draftName.trim()) return setStatus(t('Enter a local protocol name.', 'የአካባቢያዊ ፕሮቶኮል ስም ያስገቡ።'))
    const created: ProtocolTemplate = {
      id: crypto.randomUUID(),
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
    persist([created, ...items], t('Local protocol draft created.', 'አካባቢያዊ የፕሮቶኮል ረቂቅ ተፈጥሯል።'))
    setDraftName('')
    setCreating(false)
    setPreviewId(created.id)
    if (api) {
      void api.rpc('protocol_library_command', {
        payload: {
          operation: 'create_local_draft',
          organization_id: target.organization_id,
          name: created.name,
          category: created.category,
          equipment: created.equipment,
          unit: created.unit,
          request_id: crypto.randomUUID()
        }
      }).then(() => {})
    }
  }

  function publishLocal(id: string) {
    persist(
      items.map(p => p.id === id ? { ...p, state: 'published' as const } : p),
      t('Local protocol published. Published rules are read-only; future edits start a new version.', 'አካባቢያዊ ፕሮቶኮል ታትሟል። የታተሙ ሕጎች ለንባብ ብቻ ናቸው፤ ወደፊት የሚደረጉ ለውጦች አዲስ ስሪት ይጀምራሉ።')
    )
    if (api) {
      void api.rpc('protocol_library_command', {
        payload: {
          operation: 'publish_version',
          organization_id: target.organization_id,
          protocol_id: id,
          request_id: crypto.randomUUID()
        }
      }).then(() => {})
    }
  }

  function startNewVersion(source: ProtocolTemplate) {
    const nextVer: ProtocolTemplate = {
      ...source,
      id: crypto.randomUUID(),
      version: source.version + 1,
      state: 'draft',
    }
    persist([nextVer, ...items], am ? `ስሪት v${nextVer.version} ረቂቅ ተፈጥሯል። v${source.version} እንደነበረ ይቆያል።` : `Draft v${nextVer.version} created. Published v${source.version} remains read-only.`)
    setPreviewId(nextVer.id)
    if (api) {
      void api.rpc('protocol_library_command', {
        payload: {
          operation: 'new_version',
          organization_id: target.organization_id,
          protocol_id: source.id,
          request_id: crypto.randomUUID()
        }
      }).then(() => {})
    }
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
          {canAuthor && (
            <button type="button" className="primary" style={{ marginTop: 0 }} onClick={() => setCreating(c => !c)}>
              <Plus aria-hidden="true"/>{t('Create local test', 'አካባቢያዊ ሙከራ ፍጠር')}
            </button>
          )}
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
              <button type="button" className="primary" onClick={createLocal}>{t('Save local draft', 'አካባቢያዊ ረቂቅ አስቀምጥ')}</button>
              <button type="button" className="secondary" onClick={() => setCreating(false)}>{t('Cancel', 'ሰርዝ')}</button>
            </div>
          </div>
        )}

        <p role="status">{status}</p>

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
                <button type="button" className="secondary" onClick={() => duplicateLocal(p)}>
                  <Copy aria-hidden="true"/>{t('Duplicate as local draft', 'እንደ አካባቢያዊ ረቂቅ ቅዳ')}
                </button>
              )}
              {canAuthor && p.source === 'local' && p.state === 'draft' && (
                <button type="button" className="primary" style={{ marginTop: 0 }} onClick={() => publishLocal(p.id)}>
                  <ShieldCheck aria-hidden="true"/>{t('Publish local protocol', 'አካባቢያዊ ፕሮቶኮል አትም')}
                </button>
              )}
              {canAuthor && p.source === 'local' && p.state === 'published' && (
                <button type="button" className="secondary" onClick={() => startNewVersion(p)}>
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
          <p>{t('Select View protocol on any template to inspect instructions, units, scoring rule, and sample station preview.', 'መመሪያዎችን፣ መለኪያዎችን፣ የውጤት ሕግን እና የጣቢያ ቅድመ-እይታን ለመመልከት በማንኛውም አብነት ላይ ፕሮቶኮል ይመልከቱ የሚለውን ይምረጡ።')}</p>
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
            <div className="row-card">
              <strong>{t('Sample station output', 'የናሙና የጣቢያ ውጤት')}</strong>
              <p>{t('Attempt 1', 'ሙከራ 1')}: 3.44 {preview.unit} · {t('Attempt 2', 'ሙከራ 2')}: 3.38 {preview.unit} → <strong>{t('Score', 'ውጤት')}: 3.38 {preview.unit}</strong></p>
            </div>
          </div>
        )}
      </section>
    </div>}
  </>
}
