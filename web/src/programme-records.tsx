import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { tr } from './i18n'
import { isId } from './workspace'

export type Problem = 'selection' | 'denied' | 'failed' | 'suppressed'

export function readProblem(result: { status: number; error: { code: string } | null; data: unknown }): Problem | null {
  if (result.error?.code === 'PT422' || result.status === 422) return 'selection'
  if ([401, 403].includes(result.status) || ['PT403', '42501'].includes(result.error?.code ?? '')) return 'denied'
  if (result.error || !result.data || typeof result.data !== 'object') return 'failed'
  if ('suppressed' in result.data && result.data.suppressed === true) return 'suppressed'
  return null
}

export function ReadProblem({ problem, am }: { problem: Problem; am: boolean }) {
  const t = tr(am)
  return <p role={problem === 'suppressed' ? 'status' : 'alert'}>
    {problem === 'selection' ? t('Check your programme selection and try again.', 'የፕሮግራም ምርጫዎን ያረጋግጡ።')
      : problem === 'suppressed' ? t('Results withheld for privacy.', 'ለግላዊነት ጥበቃ ውጤቶች ተደብቀዋል።')
      : problem === 'denied' ? t('Access denied for this scope.', 'ለዚህ ወሰን ፈቃድ የለዎትም።')
      : t('Could not load records. Try again.', 'መዝገቦችን መጫን አልተቻለም። እንደገና ይሞክሩ።')}
  </p>
}

type Entry = { id: string; title: string; status: string }
type Props = { api: SupabaseClient; programmeId: string; view: 'reports' | 'protocols'; am: boolean }

export function ProgrammeRecords({ api, programmeId, view, am }: Props) {
  const t = tr(am)
  const library = view === 'protocols'
  const [records, setRecords] = useState<Entry[] | Problem | null>(null)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    let active = true
    setRecords(null)
    async function load(): Promise<Entry[] | Problem> {
      const result = library
        ? await api.rpc('protocol_library_command', { payload: { operation: 'list_catalogue' } })
        : await api.rpc('programme_snapshot_command', { payload: { operation: 'list_cycles_and_snapshots', programme_id: programmeId } })
      const problem = readProblem(result)
      if (problem) return problem
      const rows = library ? result.data.versions : result.data.cycles
      if (!Array.isArray(rows)) return 'failed'
      return rows.map(row => {
        const id = library ? row.version_id : row.cycle_id
        const name = library ? (am && row.name_am || row.name_en) : row.cycle_label
        if (!isId(id) || typeof name !== 'string' || typeof row.status !== 'string' ||
          (library ? row.scope !== 'shared' || !Number.isInteger(row.version_number) : row.programme_id !== programmeId)) {
          throw Error('Invalid scope or record')
        }
        return { id, title: library ? name + ' · v' + row.version_number : name, status: row.status }
      })
    }
    void load().catch(() => 'failed' as const).then(value => { if (active) setRecords(value) })
    return () => { active = false }
  }, [api, programmeId, library, am, attempt])

  return <section className="panel">
    <h2>{library ? t('Shared standards', 'የጋራ መስፈርቶች') : t('Reporting cycles', 'የሪፖርት ዙሮች')}</h2>
    {records === null ? <p role="status">{t('Loading records…', 'መዝገቦችን በመጫን ላይ…')}</p>
      : typeof records === 'string' ? <><ReadProblem problem={records} am={am}/>
        {records === 'failed' && <button style={{ minHeight: 44 }} onClick={() => retry(n => n + 1)}>{t('Retry', 'እንደገና ይሞክሩ')}</button>}</>
      : <>
        {!records.length && <p role="status">{library ? t('No shared standards yet.', 'የጋራ መስፈርቶች የሉም።') : t('No reporting cycles yet.', 'የሪፖርት ዙሮች የሉም።')}</p>}
        {records.map(row => <article key={row.id} className="row-card-head" style={{ flexWrap: 'wrap', overflowWrap: 'anywhere' }}>
          <strong>{row.title}</strong><span className="pill">{row.status}</span>
        </article>)}
        <p>{library ? t('Shared draft creation is unavailable.', 'የጋራ ረቂቅ መፍጠር አይቻልም።') : t('Privacy-reviewed report details are unavailable.', 'የተገመገሙ የሪፖርት ዝርዝሮች አይገኙም።')}</p>
      </>}
  </section>
}

export function ProgrammeScope({ api, programmeId, am }: Omit<Props, 'view'>) {
  const t = tr(am)
  const [scope, setScope] = useState<{ name: string } | Problem | null>(null)
  useEffect(() => {
    let active = true
    setScope(null)
    void api.rpc('system_outlook_command', {
      p_action: 'enrolled_organizations', p_payload: { programme_id: programmeId }
    }).then(res => {
      if (!active) return
      const issue = readProblem(res)
      if (issue) return setScope(issue)
      const match = Array.isArray(res.data.programmes) && res.data.programmes.find(
        (row: { programme_id: string }) => row?.programme_id === programmeId)
      setScope({ name: typeof match?.name === 'string' && match.name.trim() ? match.name : programmeId })
    })
    return () => { active = false }
  }, [api, programmeId])
  if (scope === null) return <p role="status">{t('Loading programme…', 'ፕሮግራም በመጫን ላይ…')}</p>
  if (typeof scope === 'string') return <ReadProblem problem={scope} am={am}/>
  return <p style={{ overflowWrap: 'anywhere' }}>{t('Selected programme', 'የተመረጠ ፕሮግራም')} · {scope.name}</p>
}
