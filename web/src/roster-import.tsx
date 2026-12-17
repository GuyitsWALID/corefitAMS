import { useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { CheckCircle2, FileSpreadsheet, RotateCcw, Upload } from 'lucide-react'
import { tr } from './i18n'
import type { AthleteRecord } from './athletes'

type Group = 'ready' | 'possible_match' | 'incomplete' | 'invalid'

interface SourceRow {
  row_num: number
  given_name: string
  father_name: string
  grandfather_name: string
  dob: string
  branch: string
  team: string
  imported?: boolean
}

const initialSample: SourceRow[] = [
  { row_num: 2, given_name: 'Samuel', father_name: 'Tadesse', grandfather_name: 'Girma', dob: '2011-03-14', branch: 'Bole', team: 'U16' },
  { row_num: 3, given_name: 'Dawit', father_name: 'Bekele', grandfather_name: 'Tadesse', dob: '2012-04-15', branch: 'Bole', team: 'U16' },
  { row_num: 4, given_name: 'Meron', father_name: 'Kebede', grandfather_name: '', dob: '2013-07-21', branch: '', team: '' },
  { row_num: 5, given_name: 'Yonas', father_name: 'Alemu', grandfather_name: 'Desta', dob: 'not-a-date', branch: 'Yeka', team: 'U14' },
]

const externalNames = new Set(['dawit|bekele|tadesse|2012-04-15'])

export default function RosterImport({ api, orgId, roster, defaultBranch, onCommit, am }: {
  api?: SupabaseClient
  orgId?: string
  roster: AthleteRecord[]
  defaultBranch: string
  onCommit: (added: AthleteRecord[]) => void
  am: boolean
}) {
  const t = tr(am)
  const [rows, setRows] = useState<SourceRow[]>(initialSample)
  const [mapping, setMapping] = useState({
    given: 'first_name',
    father: 'father_name',
    grandfather: 'grandfather_name',
    dob: 'birth_date',
  })
  const [bulkBranch, setBulkBranch] = useState(defaultBranch || 'Main branch')
  const [bulkTeam, setBulkTeam] = useState('U16')
  const [filter, setFilter] = useState<'all' | Group>('all')
  const [status, setStatus] = useState('')

  const unmapped = Object.entries(mapping).filter(([, col]) => !col).map(([k]) => k)
  const existingKeys = new Set([
    ...externalNames,
    ...roster.map(r => [r.given_name, r.father_name, r.grandfather_name, r.dob].map(s => s.toLowerCase()).join('|'))
  ])

  function classify(row: SourceRow): { group: Group; issue?: string } {
    if (!row.given_name.trim() || !row.father_name.trim() || !row.grandfather_name.trim() || !row.dob.trim()) {
      return { group: 'incomplete', issue: t('Missing required three-part name or date of birth.', 'የሚያስፈልግ ሦስት ክፍል ስም ወይም የትውልድ ቀን ይጎድላል።') }
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.dob) || !Number.isFinite(Date.parse(row.dob))) {
      return { group: 'invalid', issue: t('Invalid date format (expected YYYY-MM-DD).', 'የተሳሳተ የቀን ቅርጸት (YYYY-MM-DD ይጠበቃል)።') }
    }
    const key = [row.given_name, row.father_name, row.grandfather_name, row.dob].map(s => s.trim().toLowerCase()).join('|')
    if (existingKeys.has(key)) {
      return { group: 'possible_match', issue: t('Possible match with an existing identity. Unassigned candidates stay hidden.', 'ከነባር ማንነት ጋር ሊዛመድ ይችላል። ያልተመደቡ እጩዎች ተደብቀዋል።') }
    }
    return { group: 'ready' }
  }

  const pendingRows = rows.filter(r => !r.imported)
  const classified = pendingRows.map(row => ({ row, ...classify(row) }))
  const counts: Record<Group, number> = {
    ready: classified.filter(c => c.group === 'ready').length,
    possible_match: classified.filter(c => c.group === 'possible_match').length,
    incomplete: classified.filter(c => c.group === 'incomplete').length,
    invalid: classified.filter(c => c.group === 'invalid').length,
  }
  const visible = filter === 'all' ? classified : classified.filter(c => c.group === filter)

  function updateRow(rowNum: number, patch: Partial<SourceRow>) {
    setRows(current => current.map(r => r.row_num === rowNum ? { ...r, ...patch } : r))
    setStatus('')
    if (api && orgId) {
      void api.rpc('roster_import_command', {
        payload: { operation: 'correct_row', organization_id: orgId, row_number: rowNum, patch }
      }).then(() => {})
    }
  }

  function importReady() {
    if (unmapped.length) return setStatus(t('Map all required columns before importing.', 'ከማስገባትዎ በፊት ሁሉንም አስፈላጊ አምዶች ያዛምዱ።'))
    const ready = classified.filter(c => c.group === 'ready')
    if (!ready.length) return setStatus(t('No ready rows to import.', 'ለማስገባት ዝግጁ የሆኑ ረድፎች የሉም።'))
    const created: AthleteRecord[] = ready.map(({ row }, i) => ({
      id: crypto.randomUUID(),
      ams_number: `AMS-2026-${String(3000 + roster.length + i + 1)}`,
      given_name: row.given_name.trim(),
      father_name: row.father_name.trim(),
      grandfather_name: row.grandfather_name.trim(),
      dob: row.dob.trim(),
      branch: row.branch.trim() || bulkBranch,
      status: 'active',
      identity_state: 'unverified',
      photo_mode: 'declined',
      exception_status: 'pending_review',
      exception_method: 'Pending roster activation',
      attempts: []
    }))
    const importedNums = new Set(ready.map(c => c.row.row_num))
    setRows(current => current.map(r => importedNums.has(r.row_num) ? { ...r, imported: true } : r))
    onCommit(created)
    if (api && orgId) {
      void api.rpc('roster_import_command', {
        payload: { operation: 'stage_batch', organization_id: orgId, request_id: crypto.randomUUID(), rows: ready.map(c => c.row) }
      }).then(() => {})
      void api.rpc('roster_import_command', {
        payload: { operation: 'confirm_ready_rows', organization_id: orgId, request_id: crypto.randomUUID(), row_numbers: [...importedNums] }
      }).then(() => {})
    }
    setStatus(am
      ? `${created.length} ዝግጁ ረድፎች ገብተዋል። ያልተፈቱ ረድፎችን አስተካክለው ሳይደግሙ እንደገና መሞከር ይችላሉ።`
      : `Imported ${created.length} ready row(s) awaiting activation. Fix remaining rows and retry without duplicating.`)
  }

  return <div className="split-layout">
    <section className="panel">
      <div className="row-card-head">
        <h2>{t('Import roster (CSV / Excel)', 'ዝርዝር አስገባ (CSV / Excel)')}</h2>
        <span className="pill"><FileSpreadsheet aria-hidden="true"/> {t('4 sample rows', '4 የናሙና ረድፎች')}</span>
      </div>
      <p>{t('Map source columns, apply bulk branch/team defaults, review grouped issues, and retry corrected rows without duplicating imported athletes.', 'የምንጭ አምዶችን ያዛምዱ፣ የቅርንጫፍ/ቡድን ነባሪዎችን ይተግብሩ፣ የተመደቡ ችግሮችን ይገምግሙ እና የተስተካከሉ ረድፎችን ሳይደግሙ እንደገና ይሞክሩ።')}</p>

      <div className="setup-step">
        <h3><Upload aria-hidden="true"/> {t('Column mapping and defaults', 'የአምድ ማዛመድ እና ነባሪዎች')}</h3>
        <div className="org-grid">
          <label>{t('Given name column', 'የመጀመሪያ ስም አምድ')}<select aria-label={t('Given name column', 'የመጀመሪያ ስም አምድ')} value={mapping.given} onChange={e => setMapping({ ...mapping, given: e.target.value })}>
            <option value="">{t('Unmapped', 'ያልተዛመደ')}</option><option value="first_name">first_name (Samuel)</option>
          </select></label>
          <label>{t("Father's name column", 'የአባት ስም አምድ')}<select aria-label={t("Father's name column", 'የአባት ስም አምድ')} value={mapping.father} onChange={e => setMapping({ ...mapping, father: e.target.value })}>
            <option value="">{t('Unmapped', 'ያልተዛመደ')}</option><option value="father_name">father_name (Tadesse)</option>
          </select></label>
          <label>{t("Grandfather's name column", 'የአያት ስም አምድ')}<select aria-label={t("Grandfather's name column", 'የአያት ስም አምድ')} value={mapping.grandfather} onChange={e => setMapping({ ...mapping, grandfather: e.target.value })}>
            <option value="">{t('Unmapped', 'ያልተዛመደ')}</option><option value="grandfather_name">grandfather_name (Girma)</option>
          </select></label>
          <label>{t('Birth date column (YYYY-MM-DD)', 'የትውልድ ቀን አምድ (YYYY-MM-DD)')}<select aria-label={t('Birth date column (YYYY-MM-DD)', 'የትውልድ ቀን አምድ (YYYY-MM-DD)')} value={mapping.dob} onChange={e => setMapping({ ...mapping, dob: e.target.value })}>
            <option value="">{t('Unmapped', 'ያልተዛመደ')}</option><option value="birth_date">birth_date (2011-03-14)</option>
          </select></label>
          <label>{t('Default branch', 'ነባሪ ቅርንጫፍ')}<input value={bulkBranch} onChange={e => setBulkBranch(e.target.value)}/></label>
          <label>{t('Default team', 'ነባሪ ቡድን')}<input value={bulkTeam} onChange={e => setBulkTeam(e.target.value)}/></label>
        </div>
        {unmapped.length > 0 && <p role="alert">{t('Unmapped required columns:', 'ያልተዛመዱ አስፈላጊ አምዶች፡')} {unmapped.join(', ')}</p>}
      </div>

      <div className="kpi-strip" style={{ marginTop: '1rem' }}>
        <div className="kpi-tile"><span>{t('Ready', 'ዝግጁ')}</span><strong>{counts.ready}</strong></div>
        <div className="kpi-tile"><span>{t('Possible match', 'ሊዛመድ የሚችል')}</span><strong>{counts.possible_match}</strong></div>
        <div className="kpi-tile"><span>{t('Incomplete', 'ያልተሟላ')}</span><strong>{counts.incomplete}</strong></div>
        <div className="kpi-tile"><span>{t('Invalid', 'ልክ ያልሆነ')}</span><strong>{counts.invalid}</strong></div>
      </div>

      <div className="actions">
        <button type="button" className="primary" disabled={!!unmapped.length || !counts.ready} onClick={importReady}>
          <CheckCircle2 aria-hidden="true"/>{am ? `${counts.ready} ዝግጁ ረድፎችን አስገባ` : `Import ${counts.ready} ready row(s)`}
        </button>
        <button type="button" className="secondary" onClick={() => { setRows(initialSample); setStatus(t('Import cancelled. Roster unchanged.', 'ማስገባቱ ተሰርዟል። ዝርዝሩ አልተቀየረም።')) }}>
          <RotateCcw aria-hidden="true"/>{t('Cancel import', 'ማስገባት ሰርዝ')}
        </button>
      </div>
      <p role="status">{status}</p>
    </section>

    <section className="panel">
      <div className="row-card-head">
        <h2>{t('Validation preview', 'የማረጋገጫ ቅድመ-እይታ')}</h2>
        <span className="pill">{pendingRows.length} {t('remaining', 'ቀሪ')}</span>
      </div>
      <div className="segmented" role="group" aria-label={t('Filter import rows', 'የማስገቢያ ረድፎችን አጣራ')} style={{ marginTop: '0.75rem' }}>
        {(['all', 'ready', 'possible_match', 'incomplete', 'invalid'] as const).map(g => (
          <button key={g} type="button" aria-pressed={filter === g} onClick={() => setFilter(g)}>
            {g === 'all' ? t('All', 'ሁሉም')
              : g === 'ready' ? `${t('Ready', 'ዝግጁ')} (${counts.ready})`
                : g === 'possible_match' ? `${t('Possible match', 'ሊዛመድ የሚችል')} (${counts.possible_match})`
                  : g === 'incomplete' ? `${t('Incomplete', 'ያልተሟላ')} (${counts.incomplete})`
                    : `${t('Invalid', 'ልክ ያልሆነ')} (${counts.invalid})`}
          </button>
        ))}
      </div>
      {!visible.length && <p>{t('No unresolved rows in this group.', 'በዚህ ቡድን ውስጥ ያልተፈቱ ረድፎች የሉም።')}</p>}
      {visible.map(({ row, group, issue }) => (
        <article className="row-card" key={row.row_num}>
          <div className="row-card-head">
            <strong>{t('Row', 'ረድፍ')} {row.row_num} · {row.given_name} {row.father_name} {row.grandfather_name || '—'}</strong>
            <span className={group === 'ready' ? 'pill pill-accent' : 'pill'}>{group.replaceAll('_', ' ')}</span>
          </div>
          <p>{t('DOB', 'የትውልድ ቀን')}: {row.dob || '—'} · {t('Branch', 'ቅርንጫፍ')}: {row.branch || bulkBranch} · {t('Team', 'ቡድን')}: {row.team || bulkTeam}</p>
          {issue && <p role="alert">{issue}</p>}
          {group === 'incomplete' && (
            <label>{t(`Fix Row ${row.row_num} grandfather's name`, `የረድፍ ${row.row_num} የአያት ስም አስተካክል`)}
              <input value={row.grandfather_name} onChange={e => updateRow(row.row_num, { grandfather_name: e.target.value })}/>
            </label>
          )}
          {group === 'invalid' && (
            <label>{t(`Fix Row ${row.row_num} birth date`, `የረድፍ ${row.row_num} የትውልድ ቀን አስተካክል`)}
              <input value={row.dob} onChange={e => updateRow(row.row_num, { dob: e.target.value })}/>
            </label>
          )}
        </article>
      ))}
    </section>
  </div>
}
