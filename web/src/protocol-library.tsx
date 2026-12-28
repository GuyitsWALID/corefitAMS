import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { motion } from 'motion/react'
import {
  BookMarked,
  ChevronDown,
  ChevronUp,
  Copy,
  Eye,
  GitBranch,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react'
import { humanizeError, methodLabel, statusLabel, tr } from './i18n'
import type { ValidationCounts } from './validation-exceptions'
import type { WorkspaceAssignment } from './workspace'

const ScoringPreview = lazy(() => import('./scoring-preview'))
const ValidationExceptions = lazy(() => import('./validation-exceptions'))

export type ProtocolCategory = 'Speed' | 'Power' | 'Agility' | 'Endurance' | 'Mobility' | 'Anthropometry' | 'Tactical'
export type ScoringRule =
  | 'best_overall'
  | 'independent_best'
  | 'maximum'
  | 'minimum'
  | 'mean'
  | 'sum'
  | 'success_count'
  | 'bilateral_asymmetry'
export type ImprovementDirection = 'lower_is_better' | 'higher_is_better' | 'smaller_gap_is_better'

export interface ProtocolMetric {
  code: string
  unit: string
  min?: number
  max?: number
}

export interface ProtocolTemplate {
  id: string
  protocol_id?: string
  name: string
  nameEn?: string
  nameAm?: string
  category: ProtocolCategory
  equipment: string
  eligibility: string
  source: 'shared' | 'local'
  designation: 'required' | 'optional' | 'local'
  version: number
  state: 'published' | 'draft' | 'retired'
  method: string
  unit: string
  scoring: ScoringRule
  improvementDirection?: ImprovementDirection
  designatedMetric?: string
  attemptLimit?: number
  purpose?: string
  metricsSchema?: ProtocolMetric[]
  instructions: string
}

interface DraftMetricRow {
  code: string
  unit: string
  min: string
  max: string
}

type ActiveModal = null | 'create' | 'validation'

const CANONICAL_AGE_BANDS = ['U13', 'U15', 'U17', 'U19', 'Senior'] as const

const CATEGORY_OPTIONS: Array<[ProtocolCategory, string, string, string]> = [
  ['Speed', 'speed', 'Speed', 'ፍጥነት'],
  ['Power', 'power', 'Power', 'ኃይል'],
  ['Agility', 'agility', 'Agility', 'ቅልጥፍና'],
  ['Endurance', 'endurance', 'Endurance', 'ጽናት'],
  ['Mobility', 'mobility', 'Mobility', 'ተንቀሳቃሽነት'],
  ['Anthropometry', 'anthropometry', 'Anthropometry', 'የሰውነት ልኬት'],
  ['Tactical', 'tactical', 'Tactical', 'ታክቲክ'],
]

const METHOD_OPTIONS = [
  'timing_gate',
  'manual_stopwatch',
  'jump_mat',
  'tape_measure',
  'photocell',
  'force_plate',
  'optical_sensor',
  'other',
] as const

const SCORING_OPTIONS: Array<[ScoringRule, string, string]> = [
  ['best_overall', 'Best overall attempt', 'ምርጥ አጠቃላይ ሙከራ'],
  ['independent_best', 'Independent best values', 'ገለልተኛ ምርጥ እሴቶች'],
  ['maximum', 'Maximum value', 'ከፍተኛ እሴት'],
  ['minimum', 'Minimum value', 'ዝቅተኛ እሴት'],
  ['mean', 'Mean (average)', 'አማካይ'],
  ['sum', 'Sum of valid attempts', 'የትክክለኛ ሙከራዎች ድምር'],
  ['success_count', 'Success count', 'የስኬት ብዛት'],
  ['bilateral_asymmetry', 'Bilateral asymmetry (L/R)', 'የሁለት ጎን ልዩነት'],
]

const DIRECTION_OPTIONS: Array<[ImprovementDirection, string, string]> = [
  ['lower_is_better', 'Lower is better', 'ዝቅተኛ ይሻላል'],
  ['higher_is_better', 'Higher is better', 'ከፍተኛ ይሻላል'],
  ['smaller_gap_is_better', 'Smaller gap is better', 'ትንሽ ልዩነት ይሻላል'],
]

function normalizeCategory(raw: unknown): ProtocolCategory {
  const s = String(raw ?? 'Speed').toLowerCase()
  if (s.includes('power') || s.includes('jump')) return 'Power'
  if (s.includes('agil')) return 'Agility'
  if (s.includes('endur') || s.includes('yo')) return 'Endurance'
  if (s.includes('mobil') || s.includes('flex')) return 'Mobility'
  if (s.includes('anthro') || s.includes('height') || s.includes('mass')) return 'Anthropometry'
  if (s.includes('tact')) return 'Tactical'
  return 'Speed'
}

function normalizeScoringRule(raw: unknown): ScoringRule {
  const s = String(raw ?? 'best_overall').trim().toLowerCase()
  const match = SCORING_OPTIONS.find(([code]) => code === s)
  if (match) return match[0]
  if (s.includes('independent')) return 'independent_best'
  if (s.includes('bilateral')) return 'bilateral_asymmetry'
  if (s.includes('max')) return 'maximum'
  if (s.includes('min')) return 'minimum'
  if (s.includes('mean')) return 'mean'
  if (s.includes('sum')) return 'sum'
  if (s.includes('success')) return 'success_count'
  return 'best_overall'
}

function normalizeDirection(raw: unknown): ImprovementDirection | undefined {
  const s = String(raw ?? '').trim().toLowerCase()
  if (s === 'lower_is_better' || s === 'higher_is_better' || s === 'smaller_gap_is_better') return s
  return undefined
}

function categoryDisplayLabel(cat: ProtocolCategory, am: boolean): string {
  const row = CATEGORY_OPTIONS.find(([key]) => key === cat)
  return row ? (am ? row[3] : row[2]) : cat
}

function scoringDisplayLabel(rule: ScoringRule, am: boolean): string {
  const row = SCORING_OPTIONS.find(([key]) => key === rule)
  return row ? (am ? row[2] : row[1]) : rule
}

function directionDisplayLabel(dir: ImprovementDirection, am: boolean): string {
  const row = DIRECTION_OPTIONS.find(([key]) => key === dir)
  return row ? (am ? row[2] : row[1]) : dir
}

function formatMethod(raw: string, am: boolean): string {
  const trimmed = raw.trim()
  if (!trimmed) return am ? 'መደበኛ ዘዴ' : 'Standard method'
  if (/^[a-z0-9_]+$/i.test(trimmed)) {
    const key = trimmed.toLowerCase()
    if (key === 'stopwatch') return methodLabel('manual_stopwatch', am)
    if (key === 'shuttle_audio') return am ? 'የድምፅ ሩጫ ምልክት' : 'Audio shuttle cue'
    return methodLabel(key, am)
  }
  return trimmed
}

function parseMetricsSchema(raw: unknown): ProtocolMetric[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const rows: ProtocolMetric[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const r = item as Record<string, unknown>
    const code = typeof r.code === 'string' ? r.code.trim() : ''
    const unit = typeof r.unit === 'string' ? r.unit.trim() : ''
    if (!code || !unit) continue
    rows.push({
      code,
      unit,
      ...(typeof r.min === 'number' && Number.isFinite(r.min) ? { min: r.min } : {}),
      ...(typeof r.max === 'number' && Number.isFinite(r.max) ? { max: r.max } : {}),
    })
  }
  return rows.length > 0 ? rows : undefined
}

function parseCatalogueItem(raw: unknown, am: boolean): ProtocolTemplate | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const def = (r.definition && typeof r.definition === 'object' ? r.definition : {}) as Record<string, unknown>
  const id = String(r.version_id ?? r.id ?? r.protocol_id ?? '')
  if (!id) return null
  const nameEn = String(r.name_en ?? def.name_en ?? r.name ?? '').trim()
  const nameAm = String(r.name_am ?? def.name_am ?? '').trim()
  const name = (am && nameAm) ? nameAm : (nameEn || 'Protocol')
  const source: 'shared' | 'local' = r.scope === 'local' || r.source === 'local' ? 'local' : 'shared'
  const rawState = String(r.status ?? r.state ?? 'published').toLowerCase()
  const state: ProtocolTemplate['state'] = rawState === 'draft' ? 'draft' : rawState === 'retired' ? 'retired' : 'published'
  const designation: ProtocolTemplate['designation'] = source === 'local'
    ? 'local'
    : (r.reporting_designated === true || r.designation === 'required' ? 'required' : 'optional')
  const metricsSchema = parseMetricsSchema(r.metrics_schema ?? def.metrics_schema)
  const inferredUnit = String(r.unit ?? def.unit ?? metricsSchema?.[0]?.unit ?? 's')
  return {
    id,
    protocol_id: typeof r.protocol_id === 'string' ? r.protocol_id : undefined,
    name,
    nameEn: nameEn || name,
    nameAm: nameAm || nameEn || name,
    category: normalizeCategory(r.category ?? def.category),
    equipment: String(r.apparatus ?? def.apparatus ?? r.equipment ?? 'Standard equipment'),
    eligibility: String(r.eligibility ?? def.eligibility ?? 'U13, U15, U17, U19, Senior'),
    source,
    designation,
    version: typeof r.version_number === 'number' ? r.version_number : (typeof r.version === 'number' ? r.version : 1),
    state,
    method: String(r.measurement_method ?? def.measurement_method ?? r.method ?? 'Standard method'),
    unit: inferredUnit,
    scoring: normalizeScoringRule(r.scoring_rule ?? def.scoring_rule ?? r.scoring),
    improvementDirection: normalizeDirection(r.improvement_direction ?? def.improvement_direction),
    designatedMetric: typeof (r.designated_metric ?? def.designated_metric) === 'string'
      ? String(r.designated_metric ?? def.designated_metric)
      : undefined,
    attemptLimit: typeof (r.attempt_limit ?? def.attempt_limit) === 'number'
      ? Number(r.attempt_limit ?? def.attempt_limit)
      : undefined,
    purpose: typeof (r.purpose ?? def.purpose) === 'string' ? String(r.purpose ?? def.purpose) : undefined,
    metricsSchema,
    instructions: String((am ? (r.instructions_am ?? def.instructions_am) : null) ?? r.instructions_en ?? def.instructions_en ?? r.instructions ?? ''),
  }
}

function countActiveExceptions(rawRows: unknown[]): number {
  let count = 0
  for (const raw of rawRows) {
    if (!raw || typeof raw !== 'object') continue
    const r = raw as Record<string, unknown>
    const vs = String(r.validity_status ?? r.outcome ?? 'valid').toLowerCase()
    const isException = vs !== 'valid' || r.method_compatible === false || r.material_deviation === true
    if (isException) count++
  }
  return count
}

function matchesAgeBand(eligibilityText: string, band: string): boolean {
  if (band === 'All') return true
  const normalized = eligibilityText.toLowerCase()
  if (normalized.includes('all')) return true
  return normalized.includes(band.toLowerCase())
}

const defaultMetricRow = (): DraftMetricRow => ({ code: 'time_s', unit: 's', min: '', max: '' })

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

  // Search & filter controls
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('All')
  const [sourceFilter, setSourceFilter] = useState<'all' | 'shared' | 'local'>('all')
  const [ageBand, setAgeBand] = useState('All')

  // Expanded inline card detail & modals
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [activeModal, setActiveModal] = useState<ActiveModal>(null)
  const dialogRef = useRef<HTMLDialogElement>(null)

  // Live validation exception count for header badge
  const [exceptionCount, setExceptionCount] = useState(0)

  // New local protocol modal form state
  const [draftNameEn, setDraftNameEn] = useState('')
  const [draftNameAm, setDraftNameAm] = useState('')
  const [draftCategory, setDraftCategory] = useState<ProtocolCategory>('Speed')
  const [draftPurpose, setDraftPurpose] = useState('')
  const [draftAgeBands, setDraftAgeBands] = useState<string[]>(['U15', 'U17'])
  const [draftApparatus, setDraftApparatus] = useState('Cones & stopwatch')
  const [draftMethod, setDraftMethod] = useState<string>('manual_stopwatch')
  const [draftAttemptLimit, setDraftAttemptLimit] = useState('3')
  const [draftScoringRule, setDraftScoringRule] = useState<ScoringRule>('best_overall')
  const [draftDirection, setDraftDirection] = useState<ImprovementDirection>('lower_is_better')
  const [draftMetrics, setDraftMetrics] = useState<DraftMetricRow[]>([defaultMetricRow()])
  const [draftDesignatedMetric, setDraftDesignatedMetric] = useState('time_s')
  const [draftInstructions, setDraftInstructions] = useState('')
  const [modalError, setModalError] = useState('')

  const [status, setStatus] = useState('')
  const [errorMsg, setErrorMsg] = useState('')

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
        setLoadError(humanizeError(res.error, am, t('Could not load protocol library. Check permissions and retry.', 'የፕሮቶኮል ቤተ-መጻሕፍትን መጫን አልተቻለም። እንደገና ይሞክሩ።')))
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

  useEffect(() => {
    if (!api || !canAuthor) {
      setExceptionCount(0)
      return
    }
    let active = true
    void api.rpc('protocol_validation_command', {
      payload: { operation: 'list_exceptions', organization_id: target.organization_id }
    }).then(res => {
      if (!active || res.error || !res.data || typeof res.data !== 'object') return
      const raw = (res.data as { validations?: unknown[] }).validations
      if (!Array.isArray(raw)) return
      setExceptionCount(countActiveExceptions(raw))
    })
    return () => { active = false }
  }, [api, canAuthor, target.organization_id, reloadTick])

  useEffect(() => {
    const el = dialogRef.current
    if (!el) return
    if (activeModal) {
      if (!el.open) el.showModal()
    } else if (el.open) {
      el.close()
    }
  }, [activeModal])

  const handleValidationCounts = useCallback((counts: ValidationCounts) => {
    setExceptionCount(counts.exceptions)
  }, [])

  // Unpublished shared drafts stay hidden from organization inventory (P74).
  const authorizedItems = useMemo(() => items.filter(p => {
    if (p.source === 'shared' && p.state === 'draft') return false
    if (p.source === 'local' && p.state === 'draft' && !canAuthor) return false
    return true
  }), [items, canAuthor])

  const publishedCount = useMemo(
    () => authorizedItems.filter(p => p.state === 'published').length,
    [authorizedItems]
  )

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return authorizedItems.filter(p => {
      if (q) {
        const hay = `${p.name} ${p.nameEn ?? ''} ${p.nameAm ?? ''}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      if (category !== 'All' && p.category !== category) return false
      if (sourceFilter !== 'all' && p.source !== sourceFilter) return false
      if (!matchesAgeBand(p.eligibility, ageBand)) return false
      return true
    })
  }, [authorizedItems, query, category, sourceFilter, ageBand])

  const hasActiveFilters = query.trim() !== '' || category !== 'All' || sourceFilter !== 'all' || ageBand !== 'All'

  function resetCreateForm() {
    setDraftNameEn('')
    setDraftNameAm('')
    setDraftCategory('Speed')
    setDraftPurpose('')
    setDraftAgeBands(['U15', 'U17'])
    setDraftApparatus('Cones & stopwatch')
    setDraftMethod('manual_stopwatch')
    setDraftAttemptLimit('3')
    setDraftScoringRule('best_overall')
    setDraftDirection('lower_is_better')
    setDraftMetrics([defaultMetricRow()])
    setDraftDesignatedMetric('time_s')
    setDraftInstructions('')
    setModalError('')
  }

  function openCreateModal() {
    setErrorMsg('')
    setStatus('')
    resetCreateForm()
    setActiveModal('create')
  }

  function toggleAgeBand(band: string) {
    setDraftAgeBands(prev => (
      prev.includes(band) ? prev.filter(b => b !== band) : [...prev, band]
    ))
  }

  function handleScoringRuleChange(nextRule: ScoringRule) {
    setDraftScoringRule(nextRule)
    if (nextRule === 'bilateral_asymmetry') {
      setDraftMetrics([
        { code: 'left_cm', unit: 'cm', min: '0', max: '30' },
        { code: 'right_cm', unit: 'cm', min: '0', max: '30' },
      ])
      setDraftDesignatedMetric('asymmetry_cm')
      setDraftDirection('smaller_gap_is_better')
    } else if (draftDesignatedMetric === 'asymmetry_cm') {
      setDraftDesignatedMetric(draftMetrics[0]?.code ?? '')
    }
  }

  function updateMetricRow(index: number, patch: Partial<DraftMetricRow>) {
    setDraftMetrics(prev => {
      const oldCode = prev[index]?.code ?? ''
      const next = prev.map((row, idx) => idx === index ? { ...row, ...patch } : row)
      if (draftScoringRule !== 'bilateral_asymmetry' && patch.code !== undefined && draftDesignatedMetric === oldCode) {
        setDraftDesignatedMetric(patch.code)
      }
      return next
    })
  }

  function removeMetricRow(index: number) {
    setDraftMetrics(prev => {
      if (prev.length <= 1) return prev
      const removed = prev[index]
      const next = prev.filter((_, idx) => idx !== index)
      if (draftScoringRule !== 'bilateral_asymmetry' && removed && draftDesignatedMetric === removed.code) {
        setDraftDesignatedMetric(next[0]?.code ?? '')
      }
      return next
    })
  }

  async function submitLocalProtocol(publishImmediately: boolean) {
    setModalError('')
    setErrorMsg('')
    setStatus('')

    const nameEn = draftNameEn.trim()
    if (!nameEn) {
      setModalError(t('Enter a local protocol name.', 'የአካባቢያዊ ፕሮቶኮል ስም ያስገቡ።'))
      return
    }
    if (draftAgeBands.length === 0) {
      setModalError(t('Select at least one eligible age band.', 'ቢያንስ አንድ ብቁ የዕድሜ ቡድን ይምረጡ።'))
      return
    }
    const apparatus = draftApparatus.trim()
    if (!apparatus) {
      setModalError(t('Enter the apparatus or equipment required.', 'የሚያስፈልገውን መሣሪያ ያስገቡ።'))
      return
    }
    const attemptLimit = Number(draftAttemptLimit)
    if (!Number.isInteger(attemptLimit) || attemptLimit < 1 || attemptLimit > 20) {
      setModalError(t('Attempts allowed must be a whole number between 1 and 20.', 'የተፈቀዱ ሙከራዎች ከ1 እስከ 20 መሆን አለባቸው።'))
      return
    }

    const parsedMetrics: ProtocolMetric[] = []
    const seenCodes = new Set<string>()
    for (const row of draftMetrics) {
      const code = row.code.trim().toLowerCase()
      const unit = row.unit.trim()
      if (!/^[a-z][a-z0-9_]*$/.test(code) || seenCodes.has(code) || !unit) {
        setModalError(t(
          'Each metric needs a unique code (lowercase letters, numbers, underscores) and a unit.',
          'እያንዳንዱ ልኬት ልዩ ኮድ (ትንሽ ፊደላት፣ ቁጥሮች፣ _) እና መለኪያ አሃድ ያስፈልገዋል።'
        ))
        return
      }
      const minVal = row.min.trim() !== '' ? Number(row.min) : undefined
      const maxVal = row.max.trim() !== '' ? Number(row.max) : undefined
      if ((minVal !== undefined && !Number.isFinite(minVal)) || (maxVal !== undefined && !Number.isFinite(maxVal))) {
        setModalError(t('Metric bounds must be valid numbers.', 'የልኬት ገደቦች ትክክለኛ ቁጥሮች መሆን አለባቸው።'))
        return
      }
      if (minVal !== undefined && maxVal !== undefined && minVal >= maxVal) {
        setModalError(t('Metric minimum must be less than maximum.', 'ዝቅተኛው የልኬት ገደብ ከከፍተኛው ማነስ አለበት።'))
        return
      }
      seenCodes.add(code)
      parsedMetrics.push({
        code,
        unit,
        ...(minVal !== undefined ? { min: minVal } : {}),
        ...(maxVal !== undefined ? { max: maxVal } : {}),
      })
    }

    if (draftScoringRule === 'bilateral_asymmetry') {
      if (parsedMetrics.length !== 2 || !seenCodes.has('left_cm') || !seenCodes.has('right_cm') || parsedMetrics.some(m => m.unit !== 'cm')) {
        setModalError(t('Bilateral asymmetry requires left_cm and right_cm metrics in cm.', 'የሁለት ጎን ልዩነት left_cm እና right_cm በ cm ይፈልጋል።'))
        return
      }
    }

    const designatedMetric = draftScoringRule === 'bilateral_asymmetry'
      ? 'asymmetry_cm'
      : (draftDesignatedMetric.trim().toLowerCase() || parsedMetrics[0].code)
    if (draftScoringRule !== 'bilateral_asymmetry' && !seenCodes.has(designatedMetric)) {
      setModalError(t('Select a primary metric from the defined metrics list.', 'ከተገለጹት ልኬቶች ውስጥ ዋና ልኬት ይምረጡ።'))
      return
    }

    const nameAm = draftNameAm.trim() || nameEn
    const eligibilityText = CANONICAL_AGE_BANDS.filter(b => draftAgeBands.includes(b)).join(', ')
    const categoryRow = CATEGORY_OPTIONS.find(([key]) => key === draftCategory)
    const categorySlug = categoryRow ? categoryRow[1] : 'speed'
    const purposeText = draftPurpose.trim() || 'Local academy assessment'
    const instructionsEn = draftInstructions.trim() || 'Local academy protocol. Excluded from government reporting.'
    const instructionsAm = draftInstructions.trim() || 'አካባቢያዊ የአካዳሚ ፕሮቶኮል። ከመንግሥት ሪፖርት ውጭ ነው።'
    const primaryUnit = parsedMetrics.find(m => m.code === designatedMetric)?.unit ?? parsedMetrics[0].unit

    let newVersionId: string = crypto.randomUUID()
    let newProtocolId: string = newVersionId
    let finalState: 'draft' | 'published' = publishImmediately ? 'published' : 'draft'

    if (api) {
      setBusy(true)
      try {
        const res = await api.rpc('protocol_library_command', {
          payload: {
            operation: 'create_local_draft',
            organization_id: target.organization_id,
            name: nameEn,
            name_en: nameEn,
            name_am: nameAm,
            category: categorySlug,
            purpose: purposeText,
            eligibility: eligibilityText,
            equipment: apparatus,
            apparatus,
            measurement_method: draftMethod,
            attempt_limit: attemptLimit,
            scoring_rule: draftScoringRule,
            improvement_direction: draftDirection,
            designated_metric: designatedMetric,
            metrics_schema: parsedMetrics,
            unit: primaryUnit,
            instructions_en: instructionsEn,
            instructions_am: instructionsAm,
            request_id: crypto.randomUUID(),
          }
        })
        if (res.error) {
          setModalError(humanizeError(res.error, am, t('Could not create local protocol draft.', 'አካባቢያዊ የፕሮቶኮል ረቂቅ መፍጠር አልተቻለም።')))
          return
        }
        const data = (res.data && typeof res.data === 'object' ? res.data : {}) as Record<string, unknown>
        if (typeof data.version_id === 'string') newVersionId = data.version_id
        else if (typeof data.id === 'string') newVersionId = data.id
        if (typeof data.protocol_id === 'string') newProtocolId = data.protocol_id
        else newProtocolId = newVersionId

        if (publishImmediately) {
          const pubRes = await api.rpc('protocol_library_command', {
            payload: {
              operation: 'publish_version',
              organization_id: target.organization_id,
              version_id: newVersionId,
              protocol_id: newProtocolId,
              request_id: crypto.randomUUID(),
            }
          })
          if (pubRes.error) {
            finalState = 'draft'
            setErrorMsg(humanizeError(pubRes.error, am, t('Draft saved, but publication failed. Publish from the catalogue card.', 'ረቂቁ ተቀምጧል፣ ነገር ግን ማተም አልተቻለም። ከካታሎጉ ካርድ ላይ ያትሙ።')))
          }
        }
      } finally {
        setBusy(false)
      }
    }

    const created: ProtocolTemplate = {
      id: newVersionId,
      protocol_id: newProtocolId,
      name: am ? nameAm : nameEn,
      nameEn,
      nameAm,
      category: draftCategory,
      equipment: apparatus,
      eligibility: eligibilityText,
      source: 'local',
      designation: 'local',
      version: 1,
      state: finalState,
      method: draftMethod,
      unit: primaryUnit,
      scoring: draftScoringRule,
      improvementDirection: draftDirection,
      designatedMetric,
      attemptLimit,
      purpose: purposeText,
      metricsSchema: parsedMetrics,
      instructions: am ? instructionsAm : instructionsEn,
    }
    setItems(prev => [created, ...prev.filter(x => x.id !== created.id)])
    setSourceFilter('all')
    setExpandedId(created.id)
    setActiveModal(null)
    resetCreateForm()
    setStatus(finalState === 'published'
      ? t('Local protocol published. Published rules are read-only; future edits start a new version.', 'አካባቢያዊ ፕሮቶኮል ታትሟል። የታተሙ ሕጎች ለንባብ ብቻ ናቸው፤ ወደፊት የሚደረጉ ለውጦች አዲስ ስሪት ይጀምራሉ።')
      : t('Local protocol draft created.', 'አካባቢያዊ የፕሮቶኮል ረቂቅ ተፈጥሯል።'))
  }

  async function duplicateLocal(source: ProtocolTemplate) {
    setErrorMsg('')
    setStatus('')
    let newId: string = crypto.randomUUID()
    let newProtocolId: string = newId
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
          setErrorMsg(humanizeError(res.error, am, t('Could not duplicate protocol as local draft.', 'ፕሮቶኮሉን እንደ አካባቢያዊ ረቂቅ መቅዳት አልተቻለም።')))
          return
        }
        const data = (res.data && typeof res.data === 'object' ? res.data : {}) as Record<string, unknown>
        if (typeof data.version_id === 'string') newId = data.version_id
        else if (typeof data.id === 'string') newId = data.id
        if (typeof data.protocol_id === 'string') newProtocolId = data.protocol_id
        else newProtocolId = newId
      } finally {
        setBusy(false)
      }
    }
    const copyName = `${source.name} (Local copy)`
    const copy: ProtocolTemplate = {
      ...source,
      id: newId,
      protocol_id: newProtocolId,
      name: copyName,
      nameEn: `${source.nameEn ?? source.name} (Local copy)`,
      nameAm: source.nameAm ?? copyName,
      source: 'local',
      designation: 'local',
      version: 1,
      state: 'draft',
    }
    setItems(prev => [copy, ...prev.filter(x => x.id !== copy.id)])
    setSourceFilter('all')
    setExpandedId(copy.id)
    setStatus(t(
      'Duplicated as a local draft. Shared original is unchanged and local copies cannot satisfy required government tests.',
      'እንደ አካባቢያዊ ረቂቅ ተቀድቷል። የጋራው ዋና አልተቀየረም፤ አካባቢያዊ ቅጂዎች አስፈላጊ የመንግሥት ሙከራዎችን አይተኩም።'
    ))
  }

  async function publishLocal(item: ProtocolTemplate) {
    setErrorMsg('')
    setStatus('')
    if (api) {
      setBusy(true)
      try {
        const res = await api.rpc('protocol_library_command', {
          payload: {
            operation: 'publish_version',
            organization_id: target.organization_id,
            version_id: item.id,
            protocol_id: item.protocol_id ?? item.id,
            request_id: crypto.randomUUID()
          }
        })
        if (res.error) {
          setErrorMsg(humanizeError(res.error, am, t('Could not publish local protocol.', 'አካባቢያዊ ፕሮቶኮሉን ማተም አልተቻለም።')))
          return
        }
      } finally {
        setBusy(false)
      }
    }
    setItems(prev => prev.map(p => p.id === item.id ? { ...p, state: 'published' as const } : p))
    setStatus(t(
      'Local protocol published. Published rules are read-only; future edits start a new version.',
      'አካባቢያዊ ፕሮቶኮል ታትሟል። የታተሙ ሕጎች ለንባብ ብቻ ናቸው፤ ወደፊት የሚደረጉ ለውጦች አዲስ ስሪት ይጀምራሉ።'
    ))
  }

  async function startNewVersion(source: ProtocolTemplate) {
    setErrorMsg('')
    setStatus('')
    let newId: string = crypto.randomUUID()
    let nextVerNumber = source.version + 1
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
          setErrorMsg(humanizeError(res.error, am, t('Could not start a new protocol version.', 'አዲስ የፕሮቶኮል ስሪት መጀመር አልተቻለም።')))
          return
        }
        const data = (res.data && typeof res.data === 'object' ? res.data : {}) as Record<string, unknown>
        if (typeof data.version_id === 'string') newId = data.version_id
        else if (typeof data.id === 'string') newId = data.id
        if (typeof data.version_number === 'number') nextVerNumber = data.version_number
      } finally {
        setBusy(false)
      }
    }
    const nextVer: ProtocolTemplate = {
      ...source,
      id: newId,
      version: nextVerNumber,
      state: 'draft',
    }
    setItems(prev => [nextVer, ...prev])
    setExpandedId(nextVer.id)
    setStatus(am
      ? `ስሪት v${nextVer.version} ረቂቅ ተፈጥሯል። v${source.version} እንደነበረ ይቆያል።`
      : `Draft v${nextVer.version} created. Published v${source.version} remains read-only.`)
  }

  const bilateralSelected = draftScoringRule === 'bilateral_asymmetry'

  return (
    <div className="stack-col">
      <section className="panel">
        <div className="row-card-head" style={{ gap: '0.75rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.625rem', flexWrap: 'wrap', minWidth: 0 }}>
            <h2>
              <BookMarked aria-hidden="true" />
              {t('Protocol Library', 'የፕሮቶኮል ቤተ-መጻሕፍት')}
            </h2>
            <span className="pill pill-accent">
              {am ? `${publishedCount} የታተሙ` : `${publishedCount} published`}
            </span>
            {readOnly && (
              <span className="pill">
                {t('Read-only field guide', 'የሚነበብ ብቻ የሜዳ መመሪያ')}
              </span>
            )}
          </div>

          <div className="actions" style={{ marginTop: 0 }}>
            {api && (
              <button
                type="button"
                className="secondary"
                style={{ minHeight: 44 }}
                onClick={() => setReloadTick(n => n + 1)}
              >
                <RefreshCw aria-hidden="true" />
                {t('Refresh', 'አድስ')}
              </button>
            )}
            {canAuthor && (
              <>
                <button
                  type="button"
                  className="secondary"
                  style={{ minHeight: 44 }}
                  onClick={() => setActiveModal('validation')}
                >
                  <ShieldAlert aria-hidden="true" />
                  <span>{t('Validation exceptions', 'የማረጋገጫ ልዩነቶች')}</span>
                  {exceptionCount > 0 && (
                    <span className="pill pill-accent" style={{ marginLeft: '0.125rem' }}>
                      {exceptionCount}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  className="primary"
                  style={{ minHeight: 44, marginTop: 0 }}
                  onClick={openCreateModal}
                >
                  <Plus aria-hidden="true" />
                  {t('New local protocol', 'አዲስ አካባቢያዊ ፕሮቶኮል')}
                </button>
              </>
            )}
          </div>
        </div>

        <p>
          {t(
            'Government-approved shared standards and academy-local protocols in one catalogue. Local copies cannot satisfy required programme tests.',
            'በመንግሥት የጸደቁ የጋራ መስፈርቶች እና የአካዳሚ አካባቢያዊ ፕሮቶኮሎች በአንድ ዝርዝር ውስጥ። አካባቢያዊ ቅጂዎች አስፈላጊ የፕሮግራም ሙከራዎችን አያሟሉም።'
          )}
        </p>

        {readOnly && (
          <div className="callout" role="status" style={{ marginBottom: '0.75rem' }}>
            <div className="row-card-head" style={{ marginBottom: '0.25rem' }}>
              <strong>
                <BookMarked aria-hidden="true" />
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

        <div className="org-grid" style={{ marginTop: '0.75rem', marginBottom: '0.875rem' }}>
          <label>
            {t('Search protocols', 'ፕሮቶኮሎችን ፈልግ')}
            <input
              type="search"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder={t('Search by protocol name…', 'በፕሮቶኮል ስም ይፈልጉ…')}
            />
          </label>
          <label>
            {t('Category', 'ምድብ')}
            <select aria-label={t('Category', 'ምድብ')} value={category} onChange={e => setCategory(e.target.value)}>
              <option value="All">{t('All', 'ሁሉም')}</option>
              {CATEGORY_OPTIONS.map(([key, , labelEn, labelAm]) => (
                <option key={key} value={key}>{am ? labelAm : labelEn}</option>
              ))}
            </select>
          </label>
          <label>
            {t('Source', 'ምንጭ')}
            <select
              aria-label={t('Source', 'ምንጭ')}
              value={sourceFilter}
              onChange={e => setSourceFilter(e.target.value as 'all' | 'shared' | 'local')}
            >
              <option value="all">{t('All', 'ሁሉም')}</option>
              <option value="shared">{t('Shared Standards', 'የጋራ መስፈርቶች')}</option>
              <option value="local">{t('Local Academy', 'የአካዳሚ አካባቢያዊ')}</option>
            </select>
          </label>
          <label>
            {t('Age band', 'የዕድሜ ቡድን')}
            <select aria-label={t('Age band', 'የዕድሜ ቡድን')} value={ageBand} onChange={e => setAgeBand(e.target.value)}>
              <option value="All">{t('All', 'ሁሉም')}</option>
              {CANONICAL_AGE_BANDS.map(band => (
                <option key={band} value={band}>{band}</option>
              ))}
            </select>
          </label>
        </div>

        {loading && <p role="status">{t('Loading protocol library…', 'የፕሮቶኮል ቤተ-መጻሕፍት በመጫን ላይ…')}</p>}
        {loadError && (
          <div className="callout" role="alert">
            {loadError}
            <div className="actions" style={{ marginTop: '0.5rem' }}>
              <button type="button" className="secondary" style={{ minHeight: 44 }} onClick={() => setReloadTick(n => n + 1)}>
                {t('Try again', 'እንደገና ሞክር')}
              </button>
            </div>
          </div>
        )}
        {errorMsg && <p role="alert">{errorMsg}</p>}
        {status && <p role="status">{status}</p>}

        {!loading && !loadError && visible.length === 0 && (
          <div className="callout" style={{ textAlign: 'center', padding: '1.75rem 1.25rem' }}>
            <p role="status" style={{ marginBottom: hasActiveFilters || canAuthor ? '0.875rem' : 0 }}>
              {hasActiveFilters
                ? t('No protocols match your current search and filters.', 'ከአሁኑ ፍለጋ እና ማጣሪያዎችዎ ጋር የሚዛመዱ ፕሮቶኮሎች የሉም።')
                : t('No published shared or local protocols available yet.', 'ገና የተመዘገቡ የታተሙ የጋራ ወይም አካባቢያዊ ፕሮቶኮሎች የሉም።')}
            </p>
            <div className="actions" style={{ justifyContent: 'center' }}>
              {hasActiveFilters && (
                <button
                  type="button"
                  className="secondary"
                  style={{ minHeight: 44 }}
                  onClick={() => { setQuery(''); setCategory('All'); setSourceFilter('all'); setAgeBand('All') }}
                >
                  {t('Clear filters', 'ማጣሪያዎችን አጽዳ')}
                </button>
              )}
              {canAuthor && !hasActiveFilters && (
                <button type="button" className="primary" style={{ minHeight: 44 }} onClick={openCreateModal}>
                  <Plus aria-hidden="true" />
                  {t('New local protocol', 'አዲስ አካባቢያዊ ፕሮቶኮል')}
                </button>
              )}
            </div>
          </div>
        )}

        {visible.length > 0 && (
          <div className="chart-list" style={{ marginTop: '0.5rem' }}>
            {visible.map(p => {
              const isExpanded = expandedId === p.id
              const methodDisplay = formatMethod(p.method, am)
              const scoringRuleForPreview: 'best_overall' | 'independent_best' =
                p.scoring === 'independent_best' ? 'independent_best' : 'best_overall'

              return (
                <article className="row-card" key={p.id} style={{ marginTop: 0 }}>
                  <div className="row-card-head" style={{ gap: '0.625rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', minWidth: 0 }}>
                      <strong style={{ fontSize: '0.95rem', color: 'var(--ink)' }}>{p.name}</strong>
                      <span className="pill">v{p.version}</span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.375rem', flexWrap: 'wrap' }}>
                      <span className="pill">
                        {p.source === 'shared'
                          ? t('Shared Standard', 'የጋራ መስፈርት')
                          : t('Local Academy', 'የአካዳሚ አካባቢያዊ')}
                      </span>
                      <span className={p.state === 'published' ? 'pill pill-accent' : 'pill'}>
                        {statusLabel(p.state, am)}
                      </span>
                      {p.designation === 'required' && (
                        <span className="pill pill-accent">
                          {t('Required for programme', 'ለፕሮግራሙ አስፈላጊ')}
                        </span>
                      )}
                    </div>
                  </div>

                  <p>
                    <strong>{categoryDisplayLabel(p.category, am)}</strong> · {p.equipment} · {methodDisplay}
                  </p>
                  <p>
                    <span>{t('Eligible cohorts', 'ብቁ የዕድሜ ቡድኖች')}: </span>
                    <strong>{p.eligibility}</strong>
                    {' · '}
                    <span>{t('Scoring', 'የውጤት ሕግ')}: </span>
                    <span>{scoringDisplayLabel(p.scoring, am)}</span>
                    {p.unit ? ` · ${t('Unit', 'መለኪያ')}: ${p.unit}` : ''}
                  </p>

                  <div className="actions" style={{ marginTop: '0.5rem' }}>
                    <button
                      type="button"
                      className="secondary"
                      style={{ minHeight: 44 }}
                      aria-expanded={isExpanded}
                      onClick={() => setExpandedId(curr => curr === p.id ? null : p.id)}
                    >
                      <Eye aria-hidden="true" />
                      {isExpanded
                        ? t('Hide details', 'ዝርዝሮችን ደብቅ')
                        : t('View details & scoring preview', 'ዝርዝሮችን እና የውጤት ቅድመ-እይታን ይመልከቱ')}
                      {isExpanded ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
                    </button>

                    {canAuthor && p.source === 'shared' && (
                      <button
                        type="button"
                        className="secondary"
                        style={{ minHeight: 44 }}
                        disabled={busy}
                        onClick={() => { void duplicateLocal(p) }}
                      >
                        <Copy aria-hidden="true" />
                        {t('Duplicate to local', 'ወደ አካባቢያዊ ቅዳ')}
                      </button>
                    )}

                    {canAuthor && p.source === 'local' && p.state === 'draft' && (
                      <button
                        type="button"
                        className="primary"
                        style={{ minHeight: 44, marginTop: 0 }}
                        disabled={busy}
                        onClick={() => { void publishLocal(p) }}
                      >
                        <ShieldCheck aria-hidden="true" />
                        {t('Publish version', 'ስሪት አትም')}
                      </button>
                    )}

                    {canAuthor && p.source === 'local' && p.state === 'published' && (
                      <button
                        type="button"
                        className="secondary"
                        style={{ minHeight: 44 }}
                        disabled={busy}
                        onClick={() => { void startNewVersion(p) }}
                      >
                        <GitBranch aria-hidden="true" />
                        {t('Create new version', 'አዲስ ስሪት ፍጠር')}
                      </button>
                    )}
                  </div>

                  {isExpanded && (
                    <motion.div
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ type: 'spring', bounce: 0, duration: 0.24 }}
                      style={{
                        marginTop: '0.875rem',
                        paddingTop: '1rem',
                        borderTop: '1px solid var(--line)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '0.875rem',
                      }}
                    >
                      <div className="setup-step" style={{ marginTop: 0 }}>
                        <div className="row-card-head">
                          <h3>{p.name} · v{p.version}</h3>
                          <span className={p.state === 'published' ? 'pill pill-accent' : 'pill'}>
                            {statusLabel(p.state, am)}
                          </span>
                        </div>

                        {p.purpose && (
                          <p style={{ marginTop: '0.375rem' }}>
                            <strong>{t('Purpose', 'ዓላማ')}:</strong> {p.purpose}
                          </p>
                        )}

                        {p.instructions && (
                          <p style={{ marginTop: '0.375rem', whiteSpace: 'pre-wrap' }}>
                            <strong>{t('Station instructions', 'የጣቢያ መመሪያዎች')}:</strong> {p.instructions}
                          </p>
                        )}

                        <div className="org-grid" style={{ marginTop: '0.75rem' }}>
                          <div>
                            <small>{t('Apparatus', 'መሣሪያ')}</small>
                            <div style={{ fontWeight: 600, fontSize: '0.875rem', color: 'var(--ink)' }}>{p.equipment}</div>
                          </div>
                          <div>
                            <small>{t('Measurement method', 'የልኬት ዘዴ')}</small>
                            <div style={{ fontWeight: 600, fontSize: '0.875rem', color: 'var(--ink)' }}>{methodDisplay}</div>
                          </div>
                          <div>
                            <small>{t('Scoring rule', 'የውጤት ሕግ')}</small>
                            <div style={{ fontWeight: 600, fontSize: '0.875rem', color: 'var(--ink)' }}>
                              {scoringDisplayLabel(p.scoring, am)}
                              {p.improvementDirection ? ` · ${directionDisplayLabel(p.improvementDirection, am)}` : ''}
                            </div>
                          </div>
                          <div>
                            <small>{t('Unit & attempts', 'መለኪያ እና ሙከራዎች')}</small>
                            <div style={{ fontWeight: 600, fontSize: '0.875rem', color: 'var(--ink)' }}>
                              {p.unit}{p.attemptLimit ? ` · ${p.attemptLimit} ${t('attempts', 'ሙከራዎች')}` : ''}
                            </div>
                          </div>
                        </div>

                        {p.metricsSchema && p.metricsSchema.length > 0 && (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.375rem', marginTop: '0.75rem' }}>
                            {p.metricsSchema.map(m => (
                              <span className="pill" key={m.code}>
                                {m.code} ({m.unit})
                                {m.min !== undefined || m.max !== undefined
                                  ? ` · ${m.min ?? '—'}–${m.max ?? '—'}`
                                  : ''}
                              </span>
                            ))}
                          </div>
                        )}

                        {p.source === 'local' && (
                          <div className="callout">
                            {t(
                              'Local copy — has its own identity and cannot satisfy a required government reporting test.',
                              'አካባቢያዊ ቅጂ — የራሱ ማንነት አለው፤ አስፈላጊ የመንግሥት ሪፖርት ሙከራን አያሟላም።'
                            )}
                          </div>
                        )}
                      </div>

                      <Suspense fallback={<p role="status">{t('Loading scoring preview…', 'የውጤት ቅድመ-እይታ በመጫን ላይ…')}</p>}>
                        <ScoringPreview
                          api={api}
                          orgId={target.organization_id}
                          initialRule={scoringRuleForPreview}
                          protocolName={p.name}
                          readOnly={readOnly}
                          embedded
                          am={am}
                        />
                      </Suspense>
                    </motion.div>
                  )}
                </article>
              )
            })}
          </div>
        )}
      </section>

      <dialog
        ref={dialogRef}
        className="modal-dialog"
        aria-labelledby="protocol-modal-title"
        onCancel={e => {
          e.preventDefault()
          if (!busy) setActiveModal(null)
        }}
        onClick={e => {
          if (e.target === dialogRef.current && !busy) setActiveModal(null)
        }}
        style={{
          width: activeModal === 'create'
            ? 'min(calc(100vw - 1.5rem), 720px)'
            : 'min(calc(100vw - 1.5rem), 860px)',
          maxHeight: '90dvh',
          overflowY: 'auto',
        }}
      >
        {activeModal && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ type: 'spring', bounce: 0, duration: 0.24 }}
          >
            <div className="admin-gate-head" style={{ marginBottom: '0.75rem' }}>
              <h2 id="protocol-modal-title">
                {activeModal === 'create'
                  ? t('New local protocol', 'አዲስ አካባቢያዊ ፕሮቶኮል')
                  : t('Validation exceptions', 'የማረጋገጫ ልዩነቶች')}
              </h2>
              <button
                type="button"
                className="admin-gate-close"
                style={{ minWidth: 44, minHeight: 44 }}
                aria-label={t('Close', 'ዝጋ')}
                disabled={busy}
                onClick={() => setActiveModal(null)}
              >
                <X aria-hidden="true" />
              </button>
            </div>

            {activeModal === 'create' && (
              <form
                onSubmit={e => {
                  e.preventDefault()
                  void submitLocalProtocol(false)
                }}
              >
                <p style={{ marginTop: 0 }}>
                  {t(
                    'Define a local academy protocol with canonical age-band eligibility, typed metrics, apparatus, measurement method, and scoring rule.',
                    'የአካዳሚ አካባቢያዊ ፕሮቶኮልን ከመደበኛ የዕድሜ ቡድን ብቁነት፣ የተዋቀሩ ልኬቶች፣ መሣሪያ፣ የልኬት ዘዴ እና የውጤት ሕግ ጋር ያዘጋጁ።'
                  )}
                </p>

                <fieldset disabled={busy}>
                  <div className="org-grid">
                    <label>
                      {t('Protocol name', 'የፕሮቶኮል ስም')}
                      <input
                        required
                        maxLength={120}
                        value={draftNameEn}
                        onChange={e => setDraftNameEn(e.target.value)}
                        placeholder={t('e.g. 10m Acceleration Sprint', 'ለምሳሌ፡ 10ሜ ፍጥነት ሩጫ')}
                      />
                    </label>
                    <label>
                      {t('Protocol name (Amharic, optional)', 'የፕሮቶኮል ስም (አማርኛ፣ አማራጭ)')}
                      <input
                        maxLength={120}
                        value={draftNameAm}
                        onChange={e => setDraftNameAm(e.target.value)}
                        placeholder={t('Optional Amharic title', 'አማራጭ የአማርኛ ስም')}
                      />
                    </label>
                    <label>
                      {t('Category', 'ምድብ')}
                      <select
                        value={draftCategory}
                        onChange={e => setDraftCategory(e.target.value as ProtocolCategory)}
                      >
                        {CATEGORY_OPTIONS.map(([key, , labelEn, labelAm]) => (
                          <option key={key} value={key}>{am ? labelAm : labelEn}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      {t('Purpose (optional)', 'ዓላማ (አማራጭ)')}
                      <input
                        maxLength={200}
                        value={draftPurpose}
                        onChange={e => setDraftPurpose(e.target.value)}
                        placeholder={t('Linear acceleration over 10m', 'በ10 ሜትር የፍጥነት ጅማሬ')}
                      />
                    </label>
                  </div>

                  <div className="setup-step" style={{ marginTop: '1rem' }}>
                    <fieldset>
                      <legend>{t('Eligible age bands', 'ብቁ የዕድሜ ቡድኖች')}</legend>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.25rem 1rem' }}>
                        {CANONICAL_AGE_BANDS.map(band => (
                          <label className="check" key={band} style={{ marginTop: 0 }}>
                            <input
                              type="checkbox"
                              checked={draftAgeBands.includes(band)}
                              onChange={() => toggleAgeBand(band)}
                            />
                            <span>{band}</span>
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  </div>

                  <div className="org-grid" style={{ marginTop: '1rem' }}>
                    <label>
                      {t('Apparatus / equipment', 'መሣሪያ')}
                      <input
                        required
                        maxLength={140}
                        value={draftApparatus}
                        onChange={e => setDraftApparatus(e.target.value)}
                        placeholder={t('Dual-beam timing gates', 'የኤሌክትሮኒክ የጊዜ በሮች')}
                      />
                    </label>
                    <label>
                      {t('Measurement method', 'የልኬት ዘዴ')}
                      <select value={draftMethod} onChange={e => setDraftMethod(e.target.value)}>
                        {METHOD_OPTIONS.map(code => (
                          <option key={code} value={code}>{methodLabel(code, am)}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      {t('Attempts allowed', 'የተፈቀዱ ሙከራዎች')}
                      <input
                        type="number"
                        min={1}
                        max={20}
                        required
                        value={draftAttemptLimit}
                        onChange={e => setDraftAttemptLimit(e.target.value)}
                      />
                    </label>
                    <label>
                      {t('Scoring rule', 'የውጤት ሕግ')}
                      <select
                        value={draftScoringRule}
                        onChange={e => handleScoringRuleChange(e.target.value as ScoringRule)}
                      >
                        {SCORING_OPTIONS.map(([code, labelEn, labelAm]) => (
                          <option key={code} value={code}>{am ? labelAm : labelEn}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      {t('Improvement direction', 'የለውጥ አቅጣጫ')}
                      <select
                        value={draftDirection}
                        onChange={e => setDraftDirection(e.target.value as ImprovementDirection)}
                      >
                        {DIRECTION_OPTIONS.map(([code, labelEn, labelAm]) => (
                          <option key={code} value={code}>{am ? labelAm : labelEn}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      {t('Primary metric', 'ዋና ልኬት')}
                      <select
                        disabled={bilateralSelected}
                        value={bilateralSelected ? 'asymmetry_cm' : draftDesignatedMetric}
                        onChange={e => setDraftDesignatedMetric(e.target.value)}
                      >
                        {bilateralSelected ? (
                          <option value="asymmetry_cm">asymmetry_cm</option>
                        ) : (
                          draftMetrics.map((m, idx) => (
                            m.code.trim() ? (
                              <option key={`${m.code}-${idx}`} value={m.code.trim().toLowerCase()}>
                                {m.code.trim().toLowerCase()}
                              </option>
                            ) : null
                          ))
                        )}
                      </select>
                    </label>
                  </div>

                  <div className="setup-step" style={{ marginTop: '1rem' }}>
                    <div className="row-card-head" style={{ marginBottom: '0.5rem' }}>
                      <h3 style={{ margin: 0 }}>{t('Typed metrics & units', 'የተዋቀሩ ልኬቶች እና መለኪያ አሃዶች')}</h3>
                      {!bilateralSelected && (
                        <button
                          type="button"
                          className="secondary"
                          style={{ minHeight: 44 }}
                          onClick={() => setDraftMetrics(prev => [...prev, { code: '', unit: 's', min: '', max: '' }])}
                        >
                          <Plus aria-hidden="true" />
                          {t('Add metric', 'ልኬት ጨምር')}
                        </button>
                      )}
                    </div>

                    {draftMetrics.map((row, index) => (
                      <div
                        key={index}
                        style={{
                          paddingTop: index > 0 ? '0.75rem' : 0,
                          marginTop: index > 0 ? '0.75rem' : 0,
                          borderTop: index > 0 ? '1px solid var(--line)' : undefined,
                        }}
                      >
                        <div className="org-grid">
                          <label>
                            {t(`Metric code ${index + 1}`, `የልኬት ኮድ ${index + 1}`)}
                            <input
                              required
                              disabled={bilateralSelected}
                              value={row.code}
                              onChange={e => updateMetricRow(index, { code: e.target.value })}
                              placeholder="time_s"
                            />
                          </label>
                          <label>
                            {t(`Unit ${index + 1}`, `መለኪያ ${index + 1}`)}
                            <input
                              required
                              disabled={bilateralSelected}
                              value={row.unit}
                              onChange={e => updateMetricRow(index, { unit: e.target.value })}
                              placeholder="s"
                            />
                          </label>
                          <label>
                            {t('Min (optional)', 'ዝቅተኛ (አማራጭ)')}
                            <input
                              type="number"
                              step="any"
                              value={row.min}
                              onChange={e => updateMetricRow(index, { min: e.target.value })}
                              placeholder="—"
                            />
                          </label>
                          <label>
                            {t('Max (optional)', 'ከፍተኛ (አማራጭ)')}
                            <input
                              type="number"
                              step="any"
                              value={row.max}
                              onChange={e => updateMetricRow(index, { max: e.target.value })}
                              placeholder="—"
                            />
                          </label>
                        </div>
                        {!bilateralSelected && draftMetrics.length > 1 && (
                          <div className="actions" style={{ marginTop: '0.5rem' }}>
                            <button
                              type="button"
                              className="secondary"
                              style={{ minHeight: 44 }}
                              onClick={() => removeMetricRow(index)}
                            >
                              <Trash2 aria-hidden="true" />
                              {t('Remove metric', 'ልኬት አስወግድ')}
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>

                  <label style={{ marginTop: '1rem' }}>
                    {t('Station instructions (optional)', 'የጣቢያ መመሪያዎች (አማራጭ)')}
                    <textarea
                      rows={2}
                      value={draftInstructions}
                      onChange={e => setDraftInstructions(e.target.value)}
                      placeholder={t(
                        'Describe setup, starting position, rest interval, and invalid attempt rules.',
                        'ዝግጅትን፣ የመነሻ አቋምን፣ የእረፍት ጊዜን እና ልክ ያልሆኑ ሙከራዎችን ሕግ ይግለጹ።'
                      )}
                    />
                  </label>

                  <div className="callout">
                    {t(
                      'Local academy protocols have their own identity and cannot satisfy required government reporting tests.',
                      'የአካዳሚ አካባቢያዊ ፕሮቶኮሎች የራሳቸው ማንነት አላቸው፤ አስፈላጊ የመንግሥት ሪፖርት ሙከራዎችን አያሟሉም።'
                    )}
                  </div>

                  {modalError && <p role="alert" style={{ marginTop: '0.75rem' }}>{modalError}</p>}

                  <div className="actions" style={{ justifyContent: 'flex-end', marginTop: '1rem' }}>
                    <button
                      type="button"
                      className="secondary"
                      style={{ minHeight: 44 }}
                      onClick={() => setActiveModal(null)}
                    >
                      {t('Cancel', 'ሰርዝ')}
                    </button>
                    <button
                      type="submit"
                      className="secondary"
                      style={{ minHeight: 44 }}
                    >
                      {t('Save draft', 'ረቂቅ አስቀምጥ')}
                    </button>
                    <button
                      type="button"
                      className="primary"
                      style={{ minHeight: 44, marginTop: 0 }}
                      onClick={() => { void submitLocalProtocol(true) }}
                    >
                      <ShieldCheck aria-hidden="true" />
                      {t('Publish', 'አትም')}
                    </button>
                  </div>
                </fieldset>
              </form>
            )}

            {activeModal === 'validation' && (
              <Suspense fallback={<p role="status">{t('Loading validation…', 'ማረጋገጫ በመጫን ላይ…')}</p>}>
                <ValidationExceptions
                  api={api}
                  orgId={target.organization_id}
                  canReview={canAuthor || target.actions.includes('finalize')}
                  embedded
                  onCountChange={handleValidationCounts}
                  am={am}
                />
              </Suspense>
            )}
          </motion.div>
        )}
      </dialog>
    </div>
  )
}
