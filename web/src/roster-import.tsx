import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { CheckCircle2, FileSpreadsheet, RefreshCw, RotateCcw, Upload } from 'lucide-react'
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

const exampleTemplateRows: SourceRow[] = [
  { row_num: 2, given_name: 'Samuel', father_name: 'Tadesse', grandfather_name: 'Girma', dob: '2011-03-14', branch: 'Bole', team: 'U15' },
  { row_num: 3, given_name: 'Dawit', father_name: 'Bekele', grandfather_name: 'Tadesse', dob: '2012-04-15', branch: 'Bole', team: 'U15' },
  { row_num: 4, given_name: 'Meron', father_name: 'Kebede', grandfather_name: '', dob: '2013-07-21', branch: '', team: '' },
  { row_num: 5, given_name: 'Yonas', father_name: 'Alemu', grandfather_name: 'Desta', dob: 'not-a-date', branch: 'Yeka', team: 'U13' },
]

function parseCsvText(csv: string): SourceRow[] {
  return rowsFromMatrix(parseCsvMatrix(csv))
}

function parseCsvMatrix(raw: string): string[][] {
  const text = raw.replace(/^\uFEFF/, '')
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let inQuotes = false
  let closedQuote = false

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"'
          i++
        } else {
          inQuotes = false
          closedQuote = true
        }
      } else {
        cell += ch
      }
      continue
    }
    if (closedQuote) {
      if (ch === ',') {
        row.push(cell)
        cell = ''
        closedQuote = false
      } else if (ch === '\r' || ch === '\n') {
        if (ch === '\r' && text[i + 1] === '\n') i++
        row.push(cell)
        rows.push(row)
        row = []
        cell = ''
        closedQuote = false
      } else {
        throw new Error('malformed_csv_quote')
      }
      continue
    }
    if (ch === '"') {
      if (cell.length > 0) throw new Error('malformed_csv_quote')
      inQuotes = true
    } else if (ch === ',') {
      row.push(cell)
      cell = ''
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else {
      cell += ch
    }
  }
  if (inQuotes) throw new Error('unterminated_csv_quote')
  if (closedQuote || cell.length > 0 || row.length > 0) {
    row.push(cell)
    rows.push(row)
  }
  return rows.filter(r => r.some(c => c.trim().length > 0))
}

type ExcelDateParser = (serial: number, opts?: { date1904?: boolean }) => { y: number; m: number; d: number } | null

function normalizeDateCell(value: unknown, parseDateCode?: ExcelDateParser, date1904 = false): string {
  if (typeof value === 'number' && Number.isFinite(value) && parseDateCode) {
    const parsed = parseDateCode(value, { date1904 })
    if (parsed && parsed.y > 1900 && parsed.m >= 1 && parsed.m <= 12 && parsed.d >= 1 && parsed.d <= 31) {
      return `${String(parsed.y).padStart(4, '0')}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`
    }
  }
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    const y = value.getUTCFullYear()
    const m = String(value.getUTCMonth() + 1).padStart(2, '0')
    const d = String(value.getUTCDate()).padStart(2, '0')
    return `${y}-${m}-${d}`
  }
  return String(value ?? '').trim()
}

function rowsFromMatrix(matrix: unknown[][], parseDateCode?: ExcelDateParser, date1904 = false): SourceRow[] {
  if (matrix.length <= 1) return []
  const header = matrix[0].map(c => String(c ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_'))
  const aliasGroups = {
    given: ['given', 'given_name', 'first_name'],
    father: ['father', 'father_name'],
    grandfather: ['grandfather', 'grandfather_name'],
    dob: ['dob', 'date_of_birth', 'birth_date'],
    branch: ['branch', 'branch_name', 'branch_id'],
    team: ['team', 'team_name', 'team_id'],
  }
  const hasRecognizedHeader = header.some(h =>
    Object.values(aliasGroups).some(aliases => aliases.includes(h))
  )
  const findCol = (aliases: string[], fallback: number): number => {
    const idx = header.findIndex(h => aliases.includes(h))
    if (idx >= 0) return idx
    return hasRecognizedHeader ? -1 : fallback
  }
  const cGiven = findCol(aliasGroups.given, 0)
  const cFather = findCol(aliasGroups.father, 1)
  const cGrand = findCol(aliasGroups.grandfather, 2)
  const cDob = findCol(aliasGroups.dob, 3)
  const cBranch = findCol(aliasGroups.branch, 4)
  const cTeam = findCol(aliasGroups.team, 5)
  const pick = (cols: unknown[], idx: number): unknown => (idx >= 0 ? cols[idx] : '')

  const out: SourceRow[] = []
  for (let i = 1; i < matrix.length; i++) {
    const cols = matrix[i]
    if (!Array.isArray(cols) || !cols.some(c => String(c ?? '').trim().length > 0)) continue
    out.push({
      row_num: i + 1,
      given_name: String(pick(cols, cGiven) ?? '').trim(),
      father_name: String(pick(cols, cFather) ?? '').trim(),
      grandfather_name: String(pick(cols, cGrand) ?? '').trim(),
      dob: normalizeDateCell(pick(cols, cDob), parseDateCode, date1904),
      branch: String(pick(cols, cBranch) ?? '').trim(),
      team: String(pick(cols, cTeam) ?? '').trim(),
    })
  }
  return out
}

function isExcelUpload(fileName: string, bytes: Uint8Array): boolean {
  if (/\.(xlsx|xls)$/i.test(fileName)) return true
  const isZip = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04
  const isOle2 = bytes.length >= 4 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0
  return isZip || isOle2
}

export default function RosterImport({ api, orgId, roster, defaultBranch, onCommit, am }: {
  api?: SupabaseClient
  orgId?: string
  roster: AthleteRecord[]
  defaultBranch: string
  onCommit: (added: AthleteRecord[]) => void
  am: boolean
}) {
  const t = tr(am)
  const [rows, setRows] = useState<SourceRow[]>([])
  const [loading, setLoading] = useState(Boolean(api && orgId))
  const [loadError, setLoadError] = useState('')
  const [reloadTick, setReloadTick] = useState(0)
  const [busy, setBusy] = useState(false)
  const [mapping, setMapping] = useState({
    given: 'first_name',
    father: 'father_name',
    grandfather: 'grandfather_name',
    dob: 'birth_date',
  })
  const [bulkBranch, setBulkBranch] = useState(defaultBranch || 'Main branch')
  const [bulkTeam, setBulkTeam] = useState('U15')
  const [filter, setFilter] = useState<'all' | Group>('all')
  const [status, setStatus] = useState('')
  const [errorMsg, setErrorMsg] = useState('')
  const [dragOver, setDragOver] = useState(false)

  useEffect(() => {
    if (!api || !orgId) return
    let active = true
    setLoading(true)
    setLoadError('')
    void api.rpc('roster_import_command', {
      payload: { operation: 'list_batches', organization_id: orgId }
    }).then(res => {
      if (!active) return
      setLoading(false)
      if (res.error) {
        setLoadError(t('Could not load staged roster import batches.', 'የተዘጋጁ የዝርዝር ማስገቢያ ቡድኖችን መጫን አልተቻለም።'))
        return
      }
      const raw = res.data && typeof res.data === 'object'
        ? ((res.data as { rows?: unknown[]; batches?: Array<{ rows?: unknown[] }> }).rows
          ?? (res.data as { batches?: Array<{ rows?: unknown[] }> }).batches?.[0]?.rows
          ?? [])
        : []
      if (Array.isArray(raw) && raw.length > 0) {
        setRows(raw.filter((r): r is SourceRow => Boolean(r && typeof r === 'object' && typeof (r as SourceRow).row_num === 'number')))
      }
    })
    return () => { active = false }
  }, [api, orgId, reloadTick])

  const unmapped = Object.entries(mapping).filter(([, col]) => !col).map(([k]) => k)
  const existingKeys = new Set(
    roster.map(r => [r.given_name, r.father_name, r.grandfather_name, r.dob].map(s => s.toLowerCase()).join('|'))
  )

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

  async function handleFileUpload(file: File | null) {
    if (!file) return
    try {
      const buffer = await file.arrayBuffer()
      const bytes = new Uint8Array(buffer)
      let parsed: SourceRow[] = []
      const excel = isExcelUpload(file.name ?? '', bytes)
      if (excel) {
        const XLSX = await import('xlsx')
        const wb = XLSX.read(bytes, { type: 'array', cellDates: false })
        const firstSheet = wb.SheetNames[0]
        const date1904 = Boolean(wb.Workbook?.WBProps?.date1904)
        if (firstSheet && wb.Sheets[firstSheet]) {
          const matrix = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[firstSheet], {
            header: 1,
            raw: true,
            defval: '',
          })
          parsed = rowsFromMatrix(matrix, XLSX.SSF?.parse_date_code, date1904)
        }
      } else {
        const text = new TextDecoder('utf-8').decode(bytes)
        parsed = parseCsvText(text)
      }
      if (!parsed.length) {
        setErrorMsg(t(
          'File had no data rows. Expected header + rows (given, father, grandfather, dob, branch, team).',
          'ፋይሉ የውሂብ ረድፎች የሉትም። ራስጌ እና ረድፎች ይጠበቃሉ።'
        ))
        return
      }
      setErrorMsg('')
      setRows(parsed)
      setStatus(t(
        `Loaded ${parsed.length} row(s) from ${excel ? 'Excel' : 'CSV'} for validation.`,
        `${parsed.length} ረድፎች ከ${excel ? 'Excel' : 'CSV'} ለማረጋገጫ ተጭነዋል።`
      ))
    } catch {
      setErrorMsg(t(
        'Could not parse roster file. Upload a valid .csv or .xlsx workbook.',
        'የዝርዝር ፋይሉን ማንበብ አልተቻለም። ትክክለኛ .csv ወይም .xlsx ፋይል ይጫኑ።'
      ))
    }
  }

  async function updateRow(rowNum: number, patch: Partial<SourceRow>) {
    setRows(current => current.map(r => r.row_num === rowNum ? { ...r, ...patch } : r))
    setStatus('')
    setErrorMsg('')
    if (api && orgId) {
      const res = await api.rpc('roster_import_command', {
        payload: { operation: 'correct_row', organization_id: orgId, row_number: rowNum, patch }
      })
      if (res.error) {
        setErrorMsg(t('Could not save row correction on server.', 'የረድፍ ማስተካከያውን በአገልጋዩ ላይ ማስቀመጥ አልተቻለም።'))
      }
    }
  }

  async function importReady() {
    setErrorMsg('')
    setStatus('')
    if (unmapped.length) return setStatus(t('Map all required columns before importing.', 'ከማስገባትዎ በፊት ሁሉንም አስፈላጊ አምዶች ያዛምዱ።'))
    const ready = classified.filter(c => c.group === 'ready')
    if (!ready.length) return setStatus(t('No ready rows to import.', 'ለማስገባት ዝግጁ የሆኑ ረድፎች የሉም።'))
    const importedNums = new Set(ready.map(c => c.row.row_num))
    if (api && orgId) {
      setBusy(true)
      try {
        const stageRes = await api.rpc('roster_import_command', {
          payload: { operation: 'stage_batch', organization_id: orgId, request_id: crypto.randomUUID(), rows: ready.map(c => c.row) }
        })
        if (stageRes.error) {
          setErrorMsg(t('Could not stage roster import batch on server.', 'የዝርዝር ማስገቢያ ቡድኑን በአገልጋዩ ላይ ማዘጋጀት አልተቻለም።'))
          return
        }
        const batchId = stageRes.data && typeof stageRes.data === 'object' && typeof (stageRes.data as { batch_id?: unknown }).batch_id === 'string'
          ? (stageRes.data as { batch_id: string }).batch_id
          : undefined
        const confirmRes = await api.rpc('roster_import_command', {
          payload: {
            operation: 'confirm_ready_rows',
            organization_id: orgId,
            ...(batchId ? { batch_id: batchId } : {}),
            request_id: crypto.randomUUID(),
            row_numbers: [...importedNums]
          }
        })
        if (confirmRes.error) {
          setErrorMsg(t('Could not confirm ready roster rows on server.', 'ዝግጁ የዝርዝር ረድፎችን በአገልጋዩ ላይ ማረጋገጥ አልተቻለም።'))
          return
        }
      } finally {
        setBusy(false)
      }
    }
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
    setRows(current => current.map(r => importedNums.has(r.row_num) ? { ...r, imported: true } : r))
    onCommit(created)
    setStatus(am
      ? `${created.length} ዝግጁ ረድፎች ገብተዋል። ያልተፈቱ ረድፎችን አስተካክለው ሳይደግሙ እንደገና መሞከር ይችላሉ።`
      : `Imported ${created.length} ready row(s) awaiting activation. Fix remaining rows and retry without duplicating.`)
  }

  return <div className="stack-col">
    <section className="panel">
      <div className="row-card-head">
        <h2>{t('Import roster (CSV / Excel)', 'ዝርዝር አስገባ (CSV / Excel)')}</h2>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <span className="pill"><FileSpreadsheet aria-hidden="true"/> {rows.length} {t('rows', 'ረድፎች')}</span>
          {api && orgId && (
            <button type="button" className="secondary" style={{ minHeight: 44 }} onClick={() => setReloadTick(n => n + 1)}>
              <RefreshCw aria-hidden="true"/>{t('Refresh', 'አድስ')}
            </button>
          )}
        </div>
      </div>
      <p>{t('Upload a CSV roster, map source columns, apply bulk branch/team defaults, review grouped issues, and retry corrected rows without duplicating imported athletes.', 'የCSV ዝርዝር ይጫኑ፣ አምዶችን ያዛምዱ፣ የቅርንጫፍ/ቡድን ነባሪዎችን ይተግብሩ እና የተስተካከሉ ረድፎችን ሳይደግሙ እንደገና ይሞክሩ።')}</p>

      {loading && <p role="status">{t('Loading staged batches…', 'የተዘጋጁ ቡድኖች በመጫን ላይ…')}</p>}
      {loadError && <p role="alert">{loadError}</p>}

      <div className="setup-step">
        <h3><Upload aria-hidden="true"/> {t('Upload CSV or Excel roster', 'CSV ወይም Excel ዝርዝር ይጫኑ')}</h3>
        <div
          className="photo-dropzone"
          onDragOver={e => { e.preventDefault(); setDragOver(true) }}
          onDragLeave={() => setDragOver(false)}
          onDrop={e => {
            e.preventDefault()
            setDragOver(false)
            const file = e.dataTransfer.files?.[0] ?? null
            if (file) void handleFileUpload(file)
          }}
          style={{
            borderColor: dragOver ? 'var(--tint)' : undefined,
            background: dragOver ? 'var(--tint-soft)' : undefined,
          }}
        >
          <div className="photo-dropzone-head">
            <span className="icon-tile"><FileSpreadsheet aria-hidden="true"/></span>
            <div>
              <strong>{t('Drop your .xlsx or .csv roster file here, or click to browse', 'የ.xlsx ወይም .csv ዝርዝር ፋይልዎን እዚህ ይጣሉ ወይም ለመምረጥ ጠቅ ያድርጉ')}</strong>
              <p>{t('Columns are mapped automatically before any athlete records are created.', 'ማንኛውም የአትሌት መዝገብ ከመፈጠሩ በፊት አምዶች በራስ-ሰር ይዛመዳሉ።')}</p>
            </div>
          </div>
          <label>{t('Upload roster file (.csv or .xlsx)', 'የዝርዝር ፋይል ይጫኑ (.csv ወይም .xlsx)')}
            <input type="file" accept=".csv,.xlsx,.xls,text/csv" onChange={e => { void handleFileUpload(e.target.files?.[0] ?? null) }}/>
          </label>
        </div>
        <div className="actions" style={{ marginTop: '0.5rem' }}>
          <button type="button" className="secondary" onClick={() => { setRows(exampleTemplateRows.map(r => ({ ...r }))); setStatus(t('Loaded example CSV template (not yet saved to database).', 'የምሳሌ CSV አብነት ተጭኗል (ገና ወደ ዳታቤዝ አልተቀመጠም)።')) }}>
            <FileSpreadsheet aria-hidden="true"/>{t('Load example CSV template', 'የምሳሌ CSV አብነት ጫን')}
          </button>
        </div>
      </div>

      {rows.length > 0 && <>
        <div className="setup-step">
          <h3><Upload aria-hidden="true"/> {t('Column mapping and defaults', 'የአምድ ማዛመድ እና ነባሪዎች')}</h3>
          <div className="org-grid">
            <label>{t('Given name column', 'የመጀመሪያ ስም አምድ')}<select aria-label={t('Given name column', 'የመጀመሪያ ስም አምድ')} value={mapping.given} onChange={e => setMapping({ ...mapping, given: e.target.value })}>
              <option value="">{t('Unmapped', 'ያልተዛመደ')}</option><option value="first_name">first_name</option>
            </select></label>
            <label>{t("Father's name column", 'የአባት ስም አምድ')}<select aria-label={t("Father's name column", 'የአባት ስም አምድ')} value={mapping.father} onChange={e => setMapping({ ...mapping, father: e.target.value })}>
              <option value="">{t('Unmapped', 'ያልተዛመደ')}</option><option value="father_name">father_name</option>
            </select></label>
            <label>{t("Grandfather's name column", 'የአያት ስም አምድ')}<select aria-label={t("Grandfather's name column", 'የአያት ስም አምድ')} value={mapping.grandfather} onChange={e => setMapping({ ...mapping, grandfather: e.target.value })}>
              <option value="">{t('Unmapped', 'ያልተዛመደ')}</option><option value="grandfather_name">grandfather_name</option>
            </select></label>
            <label>{t('Birth date column (YYYY-MM-DD)', 'የትውልድ ቀን አምድ (YYYY-MM-DD)')}<select aria-label={t('Birth date column (YYYY-MM-DD)', 'የትውልድ ቀን አምድ (YYYY-MM-DD)')} value={mapping.dob} onChange={e => setMapping({ ...mapping, dob: e.target.value })}>
              <option value="">{t('Unmapped', 'ያልተዛመደ')}</option><option value="birth_date">birth_date</option>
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
          <button type="button" className="primary" disabled={busy || !!unmapped.length || !counts.ready} onClick={() => { void importReady() }}>
            <CheckCircle2 aria-hidden="true"/>{am ? `${counts.ready} ዝግጁ ረድፎችን አስገባ` : `Import ${counts.ready} ready row(s)`}
          </button>
          <button type="button" className="secondary" onClick={() => { setRows([]); setStatus(t('Import cancelled. Roster unchanged.', 'ማስገባቱ ተሰርዟል። ዝርዝሩ አልተቀየረም።')) }}>
            <RotateCcw aria-hidden="true"/>{t('Cancel import', 'ማስገባት ሰርዝ')}
          </button>
        </div>
      </>}
      {errorMsg && <p role="alert">{errorMsg}</p>}
      <p role="status">{status}</p>
    </section>

    <section className="panel">
      <div className="row-card-head">
        <h2>{t('Validation preview', 'የማረጋገጫ ቅድመ-እይታ')}</h2>
        <span className="pill">{pendingRows.length} {t('remaining', 'ቀሪ')}</span>
      </div>
      {!rows.length ? (
        <p role="status">{t('No staged roster import rows yet. Upload a CSV file or load the example CSV template to preview validation.', 'ገና የተዘጋጁ የዝርዝር ማስገቢያ ረድፎች የሉም። CSV ፋይል ይጫኑ ወይም የምሳሌ CSV አብነት ይጠቀሙ።')}</p>
      ) : <>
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
                <input value={row.grandfather_name} onChange={e => { void updateRow(row.row_num, { grandfather_name: e.target.value }) }}/>
              </label>
            )}
            {group === 'invalid' && (
              <label>{t(`Fix Row ${row.row_num} birth date`, `የረድፍ ${row.row_num} የትውልድ ቀን አስተካክል`)}
                <input value={row.dob} onChange={e => { void updateRow(row.row_num, { dob: e.target.value }) }}/>
              </label>
            )}
          </article>
        ))}
      </>}
    </section>
  </div>
}
