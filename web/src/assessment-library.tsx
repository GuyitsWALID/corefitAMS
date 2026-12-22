import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { ArrowLeft, BookOpen, Plus } from 'lucide-react'
import { tr } from './i18n'
import { isId } from './workspace'
import { readProblem, ReadProblem, type Problem } from './programme-records'
import './assessment-library.css'

type Metric = { code: string; unit: string; min?: number; max?: number }
type Definition = {
  name_en: string; name_am: string; category: string; purpose: string; eligibility: string
  apparatus: string; measurement_method: string; instructions_en: string; instructions_am: string
  attempt_limit: number; scoring_rule: string; improvement_direction: string
  designated_metric: string; metrics_schema: Metric[]
}
type Template = { template_key: string; source_revision: string; definition: Definition }
type RecordHeader = {
  protocol_id: string; version_id: string; version_number: number; scope: string
  status: 'draft' | 'published' | 'retired'
}
type Summary = RecordHeader & Pick<Definition, 'name_en' | 'name_am'>
type Version = RecordHeader & {
  draft_revision: number; definition: Definition; approval_reference: string | null; approval_date: string | null
  approval_authority: string | null; template_key: string | null
}
type Props = { api: SupabaseClient; am: boolean }
const blankMetric = { code: '', unit: '' }
const blank: Definition = {
  name_en: '', name_am: '', category: '', purpose: '', eligibility: '', apparatus: '',
  measurement_method: '', instructions_en: '', instructions_am: '', attempt_limit: 1,
  scoring_rule: '', improvement_direction: '', designated_metric: '', metrics_schema: [blankMetric]
}
const category: Record<string, string> = {
  speed: 'ፍጥነት', power: 'ኃይል', endurance: 'ጽናት', agility: 'ቅልጥፍና',
  mobility: 'ተንቀሳቃሽነት', anthropometry: 'የሰውነት ልኬት', tactical: 'ታክቲክ'
}
const scoring: Record<string, string> = {
  best_overall: 'ምርጥ አጠቃላይ', independent_best: 'ምርጥ በየመለኪያው', maximum: 'ከፍተኛ', minimum: 'ዝቅተኛ',
  mean: 'አማካይ', sum: 'ድምር', success_count: 'የስኬት ብዛት', bilateral_asymmetry: 'የሁለት ጎን ልዩነት'
}
const direction: Record<string, string> = {
  lower_is_better: 'ዝቅተኛ ይሻላል', higher_is_better: 'ከፍተኛ ይሻላል', smaller_gap_is_better: 'ትንሽ ልዩነት ይሻላል'
}
const states = { draft: 'ረቂቅ', published: 'የታተመ', retired: 'የተቋረጠ' }
function label(key: string, labels: Record<string, string>, am: boolean) {
  return am && labels[key] || key.replaceAll('_', ' ').replace(/^./, s => s.toUpperCase())
}
function validHeader(row: RecordHeader) {
  return row?.scope === 'shared' && isId(row.version_id) && isId(row.protocol_id) &&
    Number.isInteger(row.version_number) && Object.hasOwn(states, row.status)
}
function validShape(d: Definition) {
  return !!d && Object.keys(blank).every(key => key === 'metrics_schema' || key === 'attempt_limit' ||
    typeof d[key as keyof Definition] === 'string') && Number.isInteger(d.attempt_limit) &&
    Array.isArray(d.metrics_schema) && d.metrics_schema.length > 0 &&
    d.metrics_schema.every(m => m && typeof m.code === 'string' && typeof m.unit === 'string')
}

export default function AssessmentLibrary({ api, am }: Props) {
  const t = tr(am)
  const [rows, setRows] = useState<Summary[]>([])
  const [problem, setProblem] = useState<Problem | null>(null)
  const [loading, setLoading] = useState(true)
  const [revision, reload] = useState(0)
  const [templates, setTemplates] = useState<Template[] | null>(null)
  const [version, setVersion] = useState<Version | null>(null)
  const [source, setSource] = useState<string>()
  const [draft, setDraft] = useState<Definition | null>(null)
  const [conflict, setConflict] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [mode, setMode] = useState<'edit' | 'preview' | 'publish'>('edit')

  useEffect(() => {
    let active = true
    setLoading(true)
    setRows([])
    setProblem(null)
    void api.rpc('protocol_library_command', { payload: { operation: 'list_catalogue' } }).then(result => {
      if (!active) return
      setLoading(false)
      const issue = readProblem(result)
      if (issue) return setProblem(issue)
      const list = result.data.versions
      if (!Array.isArray(list) || !list.every((row: Summary) => validHeader(row) &&
        typeof row.name_en === 'string' && typeof row.name_am === 'string')) return setProblem('failed')
      setRows(list)
    })
    return () => { active = false }
  }, [api, revision])

  function start(definition: Definition, saved: Version | null, key?: string) {
    setConflict(false)
    setDraft(definition)
    setVersion(saved)
    setSource(key)
    setMode(saved && saved.status !== 'draft' ? 'preview' : 'edit')
    setError('')
    setMessage('')
    setTemplates(null)
  }

  async function command(operation: string, fields: Record<string, unknown> = {}) {
    if (busy || (conflict && operation !== 'get_version')) return
    setBusy(true)
    setMessage('')
    setError('')
    try {
      const result = await api.rpc('protocol_library_command', { payload: { operation, ...fields } })
      const data = result.data
      if (result.error) {
        if (result.status === 409 && result.error.message === 'draft_changed') {
          setConflict(true)
          return
        }
        if (result.status === 403) setError(t('Access denied for this scope.', 'ለዚህ ወሰን ፈቃድ የለዎትም።'))
        else if (result.status === 409 || result.status === 404) setError(t('This version changed or is unavailable. Reopen it from the library.', 'ስሪቱ ተቀይሯል ወይም አይገኝም። እንደገና ይክፈቱ።'))
        else if (result.status === 422) setError(t('Check the definition and approval details.', 'መግለጫውን እና የፈቃድ ዝርዝሮችን ያረጋግጡ።'))
        else throw Error()
        return
      }
      if (operation === 'list_templates') {
        if (!Array.isArray(data?.templates) || !data.templates.every((item: Template) =>
          item?.template_key && validShape(item.definition))) throw Error()
        setTemplates(data.templates)
        return
      }
      const creating = operation === 'new_version' || operation === 'create_shared_draft'
      if (!validHeader(data) || !validShape(data.definition) ||
        !Number.isInteger(data.draft_revision) || data.draft_revision < 1 ||
        (operation === 'edit_draft' && version && data.draft_revision <= version.draft_revision) ||
        (!creating && data.version_id !== fields.version_id) ||
        (operation === 'new_version' && (data.protocol_id !== version?.protocol_id || data.version_id === fields.version_id)) ||
        (operation !== 'get_version' && data.status !== (operation === 'publish_version' ? 'published' : 'draft')) ||
        (operation === 'publish_version' && (!data.approval_authority || !data.approval_reference || !data.approval_date))) throw Error()
      start(data.definition, data, data.template_key)
      if (operation !== 'get_version') {
        const differentEvidence = operation === 'publish_version' &&
          (data.approval_reference !== String(fields.approval_reference).trim() ||
           data.approval_authority !== String(fields.approval_authority).trim() ||
           data.approval_date !== fields.approval_date)
        setMessage(differentEvidence ? t('Already published. Original approval retained.', 'ቀድሞ ታትሟል። የመጀመሪያው ፈቃድ ተጠብቋል።') :
          operation === 'publish_version' ? t('Version published.', 'ስሪቱ ታትሟል።') : t('Draft saved.', 'ረቂቁ ተቀምጧል።'))
        reload(n => n + 1)
      }
    } catch {
      setError(t('Could not confirm this request. Check version history before retrying.', 'ጥያቄውን ማረጋገጥ አልተቻለም። የስሪት ታሪክን ይመልከቱ።'))
    } finally { setBusy(false) }
  }

  const feedback = <>{busy && <p role="status">{t('Working…', 'በሂደት ላይ…')}</p>}
    {message && <p role="status">{message}</p>}{error && <p role="alert">{error}</p>}</>
  const name = (d: Pick<Definition, 'name_en' | 'name_am'>) => am ? d.name_am : d.name_en
  if (!draft) {
    if (loading) return <p role="status">{t('Loading records…', 'መዝገቦችን በመጫን ላይ…')}</p>
    if (problem) return <><ReadProblem problem={problem} am={am}/>
      <button onClick={() => reload(n => n + 1)}>{t('Retry', 'እንደገና ይሞክሩ')}</button></>
    const groups = new Map<string, Summary[]>()
    for (const row of rows) groups.set(row.protocol_id, [...(groups.get(row.protocol_id) ?? []), row])
    return <div className="standards">
      <section className="panel">
        <h2>{t('Shared standards', 'የጋራ መስፈርቶች')}</h2>
        <p>{t('Define how to run a test. Choose who takes it and when in Assessment Cycles.', 'ሙከራውን እንዴት ማካሄድ እንደሚቻል ይግለጹ። ተሳታፊዎችንና ቀናትን በምዘና ዙሮች ይምረጡ።')}</p>
        <div className="actions">
          <button className="primary" disabled={busy} onClick={() => start(blank, null)}><Plus/>{t('Blank draft', 'ባዶ ረቂቅ')}</button>
          <button className="secondary" disabled={busy} onClick={() => templates ? setTemplates(null) : command('list_templates')}><BookOpen/>{t('Research templates', 'የጥናት አብነቶች')}</button>
        </div>
        {feedback}
        {templates && <div className="standard-grid">
          {!templates.length && <p>{t('No templates available.', 'አብነቶች አይገኙም።')}</p>}
          {templates.map(item => <button key={item.template_key} className="secondary" onClick={() => start(item.definition, null, item.template_key)}>
            {name(item.definition)} · {item.source_revision}</button>)}
        </div>}
      </section>
      <section className="panel">
        <h2>{t('Version history', 'የስሪት ታሪክ')}</h2>
        {!rows.length && <p role="status">{t('No shared standards yet.', 'የጋራ መስፈርቶች የሉም።')}</p>}
        {[...groups].map(([id, versions]) => <div key={id} className="standard-history">
          {versions.sort((a,b) => b.version_number - a.version_number).map(row =>
            <button key={row.version_id} disabled={busy} className="secondary" onClick={() => command('get_version', { version_id: row.version_id })}>
              <span>{name(row)} · v{row.version_number}</span><span className="pill">{label(row.status, states, am)}</span>
            </button>)}
        </div>)}
      </section>
    </div>
  }

  const editable = !version || version.status === 'draft'
  const dirty = draft !== version?.definition
  const metrics = draft.metrics_schema
  const bilateral = draft.scoring_rule === 'bilateral_asymmetry'
  const update = (changes: Partial<Definition>) => {
    setDraft({ ...draft, ...changes })
    setMessage('')
    setError('')
  }
  const metric = (index: number, changes: Partial<Metric>) => {
    const old = metrics[index]
    update({
      metrics_schema: metrics.map((m,i) => i === index ? { ...m, ...changes } : m),
      designated_metric: !bilateral && changes.code !== undefined && draft.designated_metric === old.code
        ? changes.code : draft.designated_metric
    })
  }
  const textField = (key: Exclude<keyof Definition, 'metrics_schema' | 'attempt_limit'>, title: string, long = false) => {
    const props = { required: true, value: draft[key], onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => update({ [key]: e.target.value }) }
    return <label>{title}{long ? <textarea rows={4} {...props}/> : <input {...props}/>}</label>
  }
  const options = (items: Record<string,string>) => <>
    <option value="">{t('Choose…', 'ይምረጡ…')}</option>
    {Object.keys(items).map(key => <option key={key} value={key}>{label(key, items, am)}</option>)}
  </>
  function save(event: React.FormEvent) {
    event.preventDefault()
    if (!draft || !editable || busy) return
    const codes = new Set(metrics.map(m => m.code))
    if (codes.size !== metrics.length || metrics.some(m => !m.unit.trim() || (m.min != null && m.max != null && m.min >= m.max))) {
      setError(t('Use unique metric codes, units and valid ranges.', 'የተለያዩ ኮዶች፣ አሃዶችና ትክክለኛ ገደቦች ያስገቡ።'))
      return
    }
    if (bilateral && (codes.size !== 2 || !codes.has('left_cm') || !codes.has('right_cm') || metrics.some(m => m.unit !== 'cm'))) {
      setError(t('Use left_cm and right_cm with cm units.', 'left_cm እና right_cm በ cm ይጠቀሙ።'))
      return
    }
    if (version) void command('edit_draft', { version_id: version.version_id, expected_revision: version.draft_revision, definition: draft })
    else void command('create_shared_draft', { definition: draft, ...(source ? { template_key: source } : {}) })
  }
  return <div className="standards">
    <div className="row-card-head">
      <button className="secondary" disabled={busy} onClick={() => {
        if (dirty && !window.confirm(t('Leave without saving your edits?', 'ለውጦቹን ሳያስቀምጡ ይውጡ?'))) return
        setConflict(false)
        setDraft(null)
        setError('')
        setMessage('')
        reload(n => n + 1)
      }}><ArrowLeft/>{t('Back to library', 'ወደ መጻሕፍት ተመለስ')}</button>
      <span className="pill">{version ? 'v' + version.version_number + ' · ' + label(version.status, states, am) : t('Unsaved draft', 'ያልተቀመጠ ረቂቅ')}</span>
    </div>
    {mode === 'edit' && editable ? <form onSubmit={save}>
      <fieldset disabled={busy}>
        <section className="panel">
          <h2>{t('General information', 'አጠቃላይ መረጃ')}</h2>
          <div className="standard-grid">
            {textField('name_en', t('Test name (English)', 'የሙከራ ስም (እንግሊዝኛ)'))}
            {textField('name_am', t('Test name (Amharic)', 'የሙከራ ስም (አማርኛ)'))}
            <label>{t('Category', 'ምድብ')}<select required value={draft.category} onChange={e => update({category:e.target.value})}>{options(category)}</select></label>
            {textField('purpose', t('Purpose', 'ዓላማ'))}
            {textField('eligibility', t('Eligibility guidance', 'የብቃት መመሪያ'))}
            {textField('apparatus', t('Equipment', 'መሣሪያዎች'))}
          </div>
        </section>
        <section className="panel">
          <h2>{t('Instructions and observations', 'መመሪያዎችና ምልከታዎች')}</h2>
          <p>{t('Include setup, what to observe and when to invalidate an attempt.', 'አዘገጃጀት፣ የሚታዩ ነጥቦችና ሙከራው የማይቆጠርበትን ሁኔታ ይጻፉ።')}</p>
          <div className="standard-grid">
            {textField('instructions_en', t('Instructions (English)', 'መመሪያዎች (እንግሊዝኛ)'), true)}
            {textField('instructions_am', t('Instructions (Amharic)', 'መመሪያዎች (አማርኛ)'), true)}
          </div>
        </section>
        <section className="panel">
          <h2>{t('Measurements and validation', 'ልኬቶች እና ማረጋገጫ')}</h2>
          <div className="standard-grid">
            {textField('measurement_method', t('Measurement method', 'የልኬት ዘዴ'))}
            <label>{t('Attempts allowed', 'የሙከራ ብዛት')}<input required type="number" min={1} max={20} value={draft.attempt_limit || ''} onChange={e => update({attempt_limit:Number(e.target.value)})}/></label>
          </div>
          {metrics.map((m,i) => <div className="standard-metric" key={i}>
            <label>{t('Metric code', 'የልኬት ኮድ')} {i+1}<input required pattern="[a-z][a-z0-9_]*" placeholder="time_s" value={m.code} onChange={e => metric(i,{code:e.target.value})}/></label>
            <label>{t('Unit', 'አሃድ')} {i+1}<input required value={m.unit} onChange={e => metric(i,{unit:e.target.value})}/></label>
            {(['min','max'] as const).map(k => <label key={k}>{k === 'min' ? t('Minimum', 'ዝቅተኛ') : t('Maximum', 'ከፍተኛ')} {i+1}
              <input type="number" step="any" placeholder={t('Optional','አማራጭ')} value={m[k] ?? ''} onChange={e => metric(i,{[k]:e.target.value === '' ? undefined : Number(e.target.value)})}/>
            </label>)}
            {metrics.length > 1 && <button className="secondary" type="button" onClick={() => update({
              metrics_schema: metrics.filter((_,j) => j !== i),
              designated_metric: m.code === draft.designated_metric ? '' : draft.designated_metric
            })}>{t('Remove metric', 'ልኬት አስወግድ')}</button>}
          </div>)}
          <button type="button" className="secondary" onClick={() => update({metrics_schema:[...metrics,blankMetric]})}><Plus/>{t('Add metric','ልኬት ጨምር')}</button>
          <div className="standard-grid">
            <label>{t('Scoring rule','የውጤት ሕግ')}<select required value={draft.scoring_rule} onChange={e => update({
              scoring_rule:e.target.value, designated_metric:e.target.value === 'bilateral_asymmetry' ? 'asymmetry_cm' : bilateral ? '' : draft.designated_metric
            })}>{options(scoring)}</select></label>
            <label>{t('Improvement direction','የለውጥ አቅጣጫ')}<select required value={draft.improvement_direction} onChange={e => update({improvement_direction:e.target.value})}>{options(direction)}</select></label>
            <label>{t('Primary metric','ዋና ልኬት')}<select required disabled={bilateral} value={draft.designated_metric} onChange={e => update({designated_metric:e.target.value})}>
              <option value="">{t('Choose…','ይምረጡ…')}</option>
              {bilateral ? <option value="asymmetry_cm">asymmetry_cm</option> : metrics.map((m,i) => m.code && <option key={i} value={m.code}>{m.code}</option>)}
            </select></label>
          </div>
        </section>
        <div className="actions">
          <button className="primary" type="submit" disabled={conflict || !dirty}>{t('Save draft','ረቂቅ አስቀምጥ')}</button>
          <button type="button" className="secondary" onClick={() => setMode('preview')}>{t('Coach preview','የአሰልጣኝ ቅድመ እይታ')}</button>
        </div>
      </fieldset>
    </form> : <section className="panel">
      <h2>{name(draft) || t('Coach preview','የአሰልጣኝ ቅድመ እይታ')}</h2>
      <p>{label(draft.category,category,am)} · {draft.purpose}</p>
      <p>{draft.eligibility}</p>
      <h3>{t('Equipment and setup','መሣሪያዎችና ዝግጅት')}</h3>
      <p>{draft.apparatus} · {draft.measurement_method}</p>
      <p style={{whiteSpace:'pre-wrap'}}>{am ? draft.instructions_am : draft.instructions_en}</p>
      <h3>{t('Attempts allowed','የሙከራ ብዛት')} · {draft.attempt_limit}</h3>
      {metrics.map((m,i) => <div className="row-card" key={i}><strong>{m.code} ({m.unit})</strong> · {m.min ?? '—'} – {m.max ?? '—'}</div>)}
      <p>{label(draft.scoring_rule,scoring,am)} · {draft.designated_metric} · {label(draft.improvement_direction,direction,am)}</p>
      {version?.approval_reference && <p>{version.approval_authority} · {version.approval_reference} · {version.approval_date}</p>}
      {mode === 'publish' && version && editable && !dirty ? <form onSubmit={e => {
        e.preventDefault()
        void command('publish_version',{version_id:version.version_id,expected_revision:version.draft_revision,...Object.fromEntries(new FormData(e.currentTarget))})
      }}>
        <fieldset disabled={busy}>
          <h3>{t('Government approval','የመንግሥት ፈቃድ')}</h3>
          <p>{t('Publishing locks this version. Changes require a new version.', 'ከህትመት በኋላ ለውጥ አዲስ ስሪት ይፈልጋል።')}</p>
          <div className="standard-grid">
            <label>{t('Approving authority','ፈቃድ ሰጪ አካል')}<input required name="approval_authority"/></label>
            <label>{t('Approval reference','የፈቃድ ማጣቀሻ')}<input required name="approval_reference"/></label>
            <label>{t('Approval date','የፈቃድ ቀን')}<input required type="date" max={new Date().toISOString().slice(0,10)} name="approval_date"/></label>
          </div>
          <div className="actions">
            <button className="primary" disabled={conflict}>{t('Publish version','ስሪት አትም')}</button>
            <button type="button" className="secondary" onClick={() => setMode('preview')}>{t('Cancel','ይቅር')}</button>
          </div>
        </fieldset>
      </form> : <div className="actions">
        {editable && <button className="secondary" disabled={busy} onClick={() => setMode('edit')}>{t('Edit draft','ረቂቅ አርም')}</button>}
        {editable && !dirty && !conflict && <button className="primary" disabled={busy} onClick={() => setMode('publish')}>{t('Review approval','ፈቃድ ይገምግሙ')}</button>}
        {version?.status === 'published' && <button className="primary" disabled={busy} onClick={() => command('new_version',{version_id:version.version_id})}>{t('Create new version','አዲስ ስሪት ፍጠር')}</button>}
      </div>}
    </section>}
    {conflict && version && <section className="panel">
      <p role="alert">{t('This draft changed elsewhere. Copy any edits you want to keep. Reloading replaces this form and requires a new review.', 'ይህ ረቂቅ ሌላ ቦታ ተቀይሯል። ለውጦችዎን ይቅዱ። እንደገና መጫን ይህን ቅጽ ይተካል፤ አዲስ ግምገማ ያስፈልጋል።')}</p>
      <button type="button" className="secondary" disabled={busy} onClick={() => command('get_version', { version_id: version.version_id })}>
        {t('Reload latest version','የቅርብ ጊዜውን ስሪት ጫን')}
      </button>
    </section>}
    {feedback}
  </div>
}
