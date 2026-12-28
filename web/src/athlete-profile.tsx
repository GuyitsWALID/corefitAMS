import { Suspense, lazy, useEffect, useMemo, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { motion } from 'motion/react'
import {
  Activity, ArrowLeft, CheckCircle2, HeartPulse, Lock, Plus, ShieldCheck,
  Trash2, UserRound, Users
} from 'lucide-react'
import { humanizeError, statusLabel, tr } from './i18n'
import { fetchSignedMediaUrl, uploadPrivateMedia } from './storage-media'
import type { AthleteRecord } from './athletes'
import type { WorkspaceAssignment } from './workspace'

const PeerComparison = lazy(() => import('./peer-comparison'))
const AthletePortal = lazy(() => import('./athlete-portal'))

export type GuardianRelationship = 'mother' | 'father' | 'legal_guardian' | 'other'
export type DominantFoot = 'right' | 'left' | 'both'
export type BloodGroup = 'A+' | 'A-' | 'B+' | 'B-' | 'AB+' | 'AB-' | 'O+' | 'O-'
export type BaselineCategory = 'speed' | 'power' | 'agility' | 'endurance' | 'strength' | 'mobility' | 'anthropometry'
export type MeasurementMethod = 'manual_stopwatch' | 'timing_gate' | 'tape_measure' | 'force_plate' | 'jump_mat' | 'optical_sensor' | 'other'

export interface Guardian {
  id: string
  full_name: string
  relationship: GuardianRelationship
  phone: string
  email?: string | null
  emergency_phone?: string | null
  address?: string | null
  is_primary?: boolean
}

export interface HealthContext {
  height_cm?: number | null
  weight_kg?: number | null
  dominant_foot?: DominantFoot | '' | null
  primary_position?: string | null
  blood_group?: BloodGroup | '' | null
  allergies?: string | null
  medical_notes?: string | null
  dietary_notes?: string | null
  misc_notes?: string | null
}

export interface InitialBaseline {
  id: string
  category: BaselineCategory
  test_name: string
  metric_name: string
  value: number
  unit: string
  method: MeasurementMethod
  equipment?: string | null
  assessed_date: string
  notes?: string | null
}

type ProfileTab = 'identity' | 'guardians' | 'health' | 'baselines' | 'benchmarks' | 'access'

const METHOD_LABELS: Record<MeasurementMethod, [string, string, boolean]> = {
  timing_gate: ['Timing gate', 'የጊዜ በር (Timing gate)', true],
  force_plate: ['Force plate', 'ፎርስ ፕሌት (Force plate)', true],
  jump_mat: ['Jump mat', 'የዝላይ ምንጣፍ (Jump mat)', true],
  optical_sensor: ['Optical sensor', 'ኦፕቲካል ሴንሰር', true],
  tape_measure: ['Tape measure', 'መለኪያ ቴፕ', false],
  manual_stopwatch: ['Manual stopwatch', 'የእጅ ሰዓት (Manual stopwatch)', false],
  other: ['Other method', 'ሌላ ዘዴ', false],
}

const RELATIONSHIP_LABELS: Record<GuardianRelationship, [string, string]> = {
  mother: ['Mother', 'እናት'],
  father: ['Father', 'አባት'],
  legal_guardian: ['Legal guardian', 'ህጋዊ አሳዳጊ'],
  other: ['Other', 'ሌላ'],
}

const CATEGORY_LABELS: Record<BaselineCategory, [string, string]> = {
  speed: ['Speed', 'ፍጥነት'],
  power: ['Power', 'ኃይል'],
  agility: ['Agility', 'ቅልጥፍና'],
  endurance: ['Endurance', 'ጽናት'],
  strength: ['Strength', 'ጥንካሬ'],
  mobility: ['Mobility', 'መተጣጠፍ'],
  anthropometry: ['Anthropometry', 'የሰውነት መለኪያ'],
}

export default function AthleteProfile({
  api,
  orgId,
  target,
  athlete,
  am,
  onBack,
}: {
  api?: SupabaseClient
  orgId: string
  target?: WorkspaceAssignment
  athlete: AthleteRecord
  am: boolean
  onBack: () => void
}) {
  const t = tr(am)
  const resolvedTarget: WorkspaceAssignment = useMemo(() => target ?? {
    assignment_id: '',
    organization_id: orgId,
    organization_name: athlete.branch || t('Organization', 'ድርጅት'),
    role: 'head_coach',
    branch_id: null,
    site_id: null,
    team_id: null,
    actions: [],
  }, [target, orgId, athlete.branch, am])

  const [signedPhotoUrl, setSignedPhotoUrl] = useState<string | null>(null)
  const [photoUploading, setPhotoUploading] = useState(false)

  useEffect(() => {
    let active = true
    if (!api || athlete.photo_mode === 'declined' || !athlete.photo_name) {
      setSignedPhotoUrl(null)
      return () => { active = false }
    }
    void fetchSignedMediaUrl(api, {
      organizationId: orgId,
      athleteId: athlete.id,
      bucket: 'athlete-photos',
      objectPath: athlete.photo_name,
    }).then(url => {
      if (active) setSignedPhotoUrl(url)
    })
    return () => { active = false }
  }, [api, orgId, athlete.id, athlete.photo_mode, athlete.photo_name])

  const [tab, setTab] = useState<ProfileTab>('identity')
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')

  const [guardians, setGuardians] = useState<Guardian[]>([])
  const [editingGuardianId, setEditingGuardianId] = useState<string | null>(null)
  const [gName, setGName] = useState('')
  const [gRel, setGRel] = useState<GuardianRelationship>('mother')
  const [gPhone, setGPhone] = useState('')
  const [gEmergency, setGEmergency] = useState('')
  const [gEmail, setGEmail] = useState('')
  const [gAddress, setGAddress] = useState('')
  const [gPrimary, setGPrimary] = useState(true)

  const [heightCm, setHeightCm] = useState('')
  const [weightKg, setWeightKg] = useState('')
  const [dominantFoot, setDominantFoot] = useState<DominantFoot | ''>('right')
  const [primaryPosition, setPrimaryPosition] = useState('')
  const [bloodGroup, setBloodGroup] = useState<BloodGroup | ''>('')
  const [allergies, setAllergies] = useState('')
  const [medicalNotes, setMedicalNotes] = useState('')
  const [dietaryNotes, setDietaryNotes] = useState('')
  const [miscNotes, setMiscNotes] = useState('')

  const [baselines, setBaselines] = useState<InitialBaseline[]>([])
  const [bCat, setBCat] = useState<BaselineCategory>('speed')
  const [bTest, setBTest] = useState('20m Sprint')
  const [bMetric, setBMetric] = useState('20m total time')
  const [bValue, setBValue] = useState('')
  const [bUnit, setBUnit] = useState('s')
  const [bMethod, setBMethod] = useState<MeasurementMethod>('timing_gate')
  const [bEquipment, setBEquipment] = useState('')
  const [bDate, setBDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [bNotes, setBNotes] = useState('')

  function applyHealth(hc: HealthContext | null | undefined) {
    if (!hc) return
    setHeightCm(hc.height_cm != null ? String(hc.height_cm) : '')
    setWeightKg(hc.weight_kg != null ? String(hc.weight_kg) : '')
    setDominantFoot((hc.dominant_foot as DominantFoot) || '')
    setPrimaryPosition(hc.primary_position ?? '')
    setBloodGroup((hc.blood_group as BloodGroup) || '')
    setAllergies(hc.allergies ?? '')
    setMedicalNotes(hc.medical_notes ?? '')
    setDietaryNotes(hc.dietary_notes ?? '')
    setMiscNotes(hc.misc_notes ?? '')
  }

  useEffect(() => {
    let active = true
    setError('')
    setStatus('')
    if (!api) return
    setLoading(true)
    void api.rpc('athlete_profile_command', {
      payload: {
        organization_id: orgId,
        athlete_id: athlete.id,
        operation: 'get_profile',
      },
    }).then(res => {
      if (!active) return
      setLoading(false)
      if (res.error) {
        setError(humanizeError(res.error, am, t('Could not load extended profile from server. Changes will retry on save.', 'የተራዘመ መገለጫን ከሰርቨር መጫን አልተቻለም።')))
        return
      }
      const data = res.data as {
        guardians?: Guardian[]
        health_context?: HealthContext | null
        initial_baselines?: InitialBaseline[]
      } | null
      if (data) {
        if (Array.isArray(data.guardians)) setGuardians(data.guardians)
        applyHealth(data.health_context)
        if (Array.isArray(data.initial_baselines)) setBaselines(data.initial_baselines)
      }
    })
    return () => { active = false }
  }, [api, orgId, athlete.id])

  function startEditGuardian(g: Guardian) {
    setEditingGuardianId(g.id)
    setGName(g.full_name)
    setGRel(g.relationship)
    setGPhone(g.phone)
    setGEmergency(g.emergency_phone ?? '')
    setGEmail(g.email ?? '')
    setGAddress(g.address ?? '')
    setGPrimary(Boolean(g.is_primary))
  }

  function resetGuardianForm() {
    setEditingGuardianId(null)
    setGName('')
    setGRel('mother')
    setGPhone('')
    setGEmergency('')
    setGEmail('')
    setGAddress('')
    setGPrimary(guardians.length === 0)
  }

  async function saveGuardian(e: React.FormEvent) {
    e.preventDefault()
    if (!gName.trim() || !gPhone.trim()) {
      setError(t('Guardian full name and primary phone are required.', 'የአሳዳጊ ሙሉ ስም እና ዋና ስልክ ያስፈልጋሉ።'))
      return
    }
    setSaving(true)
    setError('')
    setStatus('')
    const localId = editingGuardianId ?? crypto.randomUUID()
    const entry: Guardian = {
      id: localId,
      full_name: gName.trim(),
      relationship: gRel,
      phone: gPhone.trim(),
      emergency_phone: gEmergency.trim() || undefined,
      email: gEmail.trim() || undefined,
      address: gAddress.trim() || undefined,
      is_primary: gPrimary,
    }
    if (api) {
      const res = await api.rpc('athlete_profile_command', {
        payload: {
          organization_id: orgId,
          athlete_id: athlete.id,
          operation: 'upsert_guardian',
          ...(editingGuardianId ? { id: editingGuardianId } : {}),
          full_name: entry.full_name,
          relationship: entry.relationship,
          phone: entry.phone,
          email: entry.email ?? null,
          emergency_phone: entry.emergency_phone ?? null,
          address: entry.address ?? null,
          is_primary: Boolean(entry.is_primary),
        },
      })
      setSaving(false)
      if (res.error) {
        setError(humanizeError(res.error, am, t('Failed to save guardian. Please try again.', 'አሳዳጊን ማስቀመጥ አልተቻለም። እባክዎ እንደገና ይሞክሩ።')))
        return
      }
      const returned = res.data as { guardians?: Guardian[]; guardian?: Guardian } | null
      if (Array.isArray(returned?.guardians)) {
        setGuardians(returned.guardians)
      } else {
        const saved = returned?.guardian ?? entry
        setGuardians(list => {
          const base = saved.is_primary ? list.map(x => ({ ...x, is_primary: false })) : list
          const exists = base.some(x => x.id === saved.id)
          return exists ? base.map(x => x.id === saved.id ? saved : x) : [saved, ...base]
        })
      }
    } else {
      setSaving(false)
      setGuardians(list => {
        const base = entry.is_primary ? list.map(x => ({ ...x, is_primary: false })) : list
        const exists = base.some(x => x.id === entry.id)
        return exists ? base.map(x => x.id === entry.id ? entry : x) : [entry, ...base]
      })
    }
    resetGuardianForm()
    setStatus(t('Guardian details saved privately to organization.', 'የአሳዳጊ ዝርዝሮች በድርጅቱ ውስጥ በግል ተቀምጠዋል።'))
  }

  async function removeGuardian(id: string) {
    setSaving(true)
    setError('')
    if (api) {
      const res = await api.rpc('athlete_profile_command', {
        payload: {
          organization_id: orgId,
          athlete_id: athlete.id,
          operation: 'remove_guardian',
          guardian_id: id,
        },
      })
      setSaving(false)
      if (res.error) {
        setError(humanizeError(res.error, am, t('Could not remove guardian.', 'አሳዳጊን ማስወገድ አልተቻለም።')))
        return
      }
    } else {
      setSaving(false)
    }
    setGuardians(list => list.filter(g => g.id !== id))
    setStatus(t('Guardian removed.', 'አሳዳጊ ተወግዷል።'))
  }

  async function saveHealth(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError('')
    setStatus('')
    const payload = {
      organization_id: orgId,
      athlete_id: athlete.id,
      operation: 'upsert_health_context',
      height_cm: heightCm.trim() ? Number(heightCm) : null,
      weight_kg: weightKg.trim() ? Number(weightKg) : null,
      dominant_foot: dominantFoot || null,
      primary_position: primaryPosition.trim() || null,
      blood_group: bloodGroup || null,
      allergies: allergies.trim() || null,
      medical_notes: medicalNotes.trim() || null,
      dietary_notes: dietaryNotes.trim() || null,
      misc_notes: miscNotes.trim() || null,
    }
    if (api) {
      const res = await api.rpc('athlete_profile_command', { payload })
      setSaving(false)
      if (res.error) {
        setError(humanizeError(res.error, am, t('Failed to save health and dietary context.', 'የጤና እና አመጋገብ መረጃን ማስቀመጥ አልተቻለም።')))
        return
      }
    } else {
      setSaving(false)
    }
    setStatus(t('Health, diet and context saved (organization-only).', 'የጤና፣ አመጋገብ እና ዐውድ መረጃ ተቀምጧል (ለድርጅቱ ብቻ)።'))
  }

  async function saveBaseline(e: React.FormEvent) {
    e.preventDefault()
    const num = Number(bValue)
    if (!bTest.trim() || !bMetric.trim() || !bUnit.trim() || Number.isNaN(num) || !bValue.trim()) {
      setError(t('Complete test name, metric, numeric value and unit.', 'የሙከራ ስም፣ መለኪያ፣ ቁጥራዊ እሴት እና አሃድ ይሙሉ።'))
      return
    }
    setSaving(true)
    setError('')
    setStatus('')
    const entry: InitialBaseline = {
      id: crypto.randomUUID(),
      category: bCat,
      test_name: bTest.trim(),
      metric_name: bMetric.trim(),
      value: num,
      unit: bUnit.trim(),
      method: bMethod,
      equipment: bEquipment.trim() || undefined,
      assessed_date: bDate,
      notes: bNotes.trim() || undefined,
    }
    if (api) {
      const res = await api.rpc('athlete_profile_command', {
        payload: {
          organization_id: orgId,
          athlete_id: athlete.id,
          operation: 'record_initial_baseline',
          category: entry.category,
          test_name: entry.test_name,
          metric_name: entry.metric_name,
          value: entry.value,
          unit: entry.unit,
          method: entry.method,
          equipment: entry.equipment ?? null,
          assessed_date: entry.assessed_date,
          notes: entry.notes ?? null,
        },
      })
      setSaving(false)
      if (res.error) {
        setError(humanizeError(res.error, am, t('Failed to record initial baseline.', 'የመጀመሪያ መነሻ ውጤትን መመዝገብ አልተቻለም።')))
        return
      }
      const returned = res.data as { initial_baselines?: InitialBaseline[]; baseline?: InitialBaseline } | null
      if (Array.isArray(returned?.initial_baselines)) {
        setBaselines(returned.initial_baselines)
      } else {
        setBaselines(list => [returned?.baseline ?? entry, ...list])
      }
    } else {
      setSaving(false)
      setBaselines(list => [entry, ...list])
    }
    setBValue('')
    setBNotes('')
    setStatus(t('Initial baseline recorded with measurement method.', 'የመጀመሪያ መነሻ ውጤት ከመለኪያ ዘዴ ጋር ተመዝግቧል።'))
  }

  async function removeBaseline(id: string) {
    setSaving(true)
    setError('')
    if (api) {
      const res = await api.rpc('athlete_profile_command', {
        payload: {
          organization_id: orgId,
          athlete_id: athlete.id,
          operation: 'remove_initial_baseline',
          baseline_id: id,
        },
      })
      setSaving(false)
      if (res.error) {
        setError(humanizeError(res.error, am, t('Could not remove baseline entry.', 'የመነሻ ውጤትን ማስወገድ አልተቻለም።')))
        return
      }
    } else {
      setSaving(false)
    }
    setBaselines(list => list.filter(b => b.id !== id))
    setStatus(t('Initial baseline removed.', 'የመጀመሪያ መነሻ ውጤት ተወግዷል።'))
  }

  const fullName = `${athlete.given_name} ${athlete.father_name} ${athlete.grandfather_name}`.trim()
  const profileTabs: Array<[ProfileTab, string]> = [
    ['identity', t('Identity & Enrolment', 'ማንነት እና ምዝገባ')],
    ['guardians', t('Parent & Guardian', 'ወላጅ እና አሳዳጊ')],
    ['health', t('Health, Diet & Context', 'ጤና፣ አመጋገብ እና ዐውድ')],
    ['baselines', t('Initial Baseline Tests', 'የመጀመሪያ መነሻ ሙከራዎች')],
    ['benchmarks', t('Peer Benchmarks', 'የእኩዮች መለኪያ')],
    ['access', t('Athlete Access', 'የአትሌት መዳረሻ')],
  ]

  return (
    <div className="stack-col">
      <section className="panel">
        <div className="row-card-head" style={{ marginBottom: '0.75rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
            <button type="button" className="secondary" style={{ minHeight: 44 }} onClick={onBack}>
              <ArrowLeft aria-hidden="true"/>{t('Back to roster', 'ወደ ዝርዝር ተመለስ')}
            </button>
            {athlete.photo_mode === 'granted' && signedPhotoUrl ? (
              <img
                src={signedPhotoUrl}
                alt={t('Signed athlete photo preview', 'የተፈረመ የአትሌት ፎቶ ቅድመ እይታ')}
                style={{ width: 44, height: 44, borderRadius: 12, objectFit: 'cover', border: '1px solid var(--line-strong)' }}
              />
            ) : (
              <span className="icon-tile" aria-label={t('Neutral avatar', 'ገለልተኛ አምሳያ')}><UserRound aria-hidden="true"/></span>
            )}
            <div>
              <h2 style={{ margin: 0 }}>{fullName}</h2>
              <p style={{ margin: '0.125rem 0 0' }}>{athlete.ams_number ?? t('Provisional enrolment', 'ጊዜያዊ ምዝገባ')} · {athlete.branch}</p>
            </div>
            {athlete.photo_mode === 'granted' && api && (
              <label className="secondary" style={{ minHeight: 44, display: 'inline-flex', alignItems: 'center', padding: '0 0.75rem', cursor: 'pointer', borderRadius: 10, marginTop: 0 }}>
                {photoUploading ? t('Uploading…', 'በመጫን ላይ…') : t('Update photo', 'ፎቶ አዘምን')}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  aria-label={t('Update athlete profile photo', 'የአትሌት መገለጫ ፎቶ አዘምን')}
                  style={{ display: 'none' }}
                  disabled={photoUploading}
                  onChange={async e => {
                    const file = e.target.files?.[0]
                    if (!file) return
                    setPhotoUploading(true)
                    const res = await uploadPrivateMedia(api, {
                      organizationId: orgId,
                      athleteId: athlete.id,
                      kind: 'athlete_photo',
                      file,
                    })
                    setPhotoUploading(false)
                    if (res.data?.signedUrl) setSignedPhotoUrl(res.data.signedUrl)
                  }}
                />
              </label>
            )}
          </div>
          <span className={athlete.status === 'provisional' ? 'pill' : 'pill pill-accent'}>
            {athlete.status === 'provisional' ? t('Provisional', 'ጊዜያዊ') : t('Active profile', 'ንቁ መገለጫ')}
          </span>
        </div>

        <div className="segmented" role="group" aria-label={t('Athlete profile sections', 'የአትሌት መገለጫ ክፍሎች')} style={{ marginBottom: '1rem' }}>
          {profileTabs.map(([id, label]) => (
            <button key={id} type="button" aria-pressed={tab === id} style={{ minHeight: 44 }} onClick={() => { setTab(id); setError(''); setStatus('') }}>
              {tab === id && <motion.span layoutId="profile-tab-thumb" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} className="segmented-thumb" aria-hidden="true"/>}
              {label}
            </button>
          ))}
        </div>

        {loading && <p role="status">{t('Loading athlete profile…', 'የአትሌት መገለጫ በመጫን ላይ…')}</p>}
        {error && <p role="alert">{error}</p>}
        {status && <p role="status">{status}</p>}

        {tab === 'identity' && (
          <div className="setup-step" style={{ marginTop: 0 }}>
            <h3><UserRound aria-hidden="true"/> {t('Identity & Enrolment', 'ማንነት እና ምዝገባ')}</h3>
            <div className="row-card">
              <div className="row-card-head">
                <strong>{fullName}</strong>
                <span className="pill pill-accent">{athlete.ams_number ?? t('Pending AMS', 'AMS ይጠብቃል')}</span>
              </div>
              <p>{t('Date of birth', 'የትውልድ ቀን')}: <strong>{athlete.dob}</strong> · {t('Branch', 'ቅርንጫፍ')}: {athlete.branch}</p>
              <p>{t('Identity state', 'የማንነት ሁኔታ')}: <strong>{statusLabel(athlete.identity_state, am)}</strong></p>
              <p>
                {athlete.photo_mode === 'granted'
                  ? `${t('Identification photo', 'የመታወቂያ ፎቶ')}: ${athlete.photo_name ?? t('Uploaded', 'ተጭኗል')}`
                  : `${t('Neutral avatar · Photo exception', 'ገለልተኛ አምሳያ · የፎቶ ልዩ ፈቃድ')} (${statusLabel(athlete.exception_status, am)})${athlete.exception_method ? ` · ${athlete.exception_method}` : ''}`}
              </p>
            </div>
          </div>
        )}

        {tab === 'guardians' && (
          <div className="stack-col">
            <div className="setup-step" style={{ marginTop: 0 }}>
              <h3><Users aria-hidden="true"/> {editingGuardianId ? t('Edit guardian', 'አሳዳጊ አርትዕ') : t('Add parent or guardian', 'ወላጅ ወይም አሳዳጊ ያክሉ')}</h3>
              <div className="callout">
                <Lock aria-hidden="true"/> {t('Guardian contact details remain private to authorized organization staff and are never exposed in government reports.', 'የአሳዳጊ አድራሻ መረጃዎች ለተፈቀዱ የድርጅት ሠራተኞች ብቻ የግል ሆነው ይቆያሉ።')}
              </div>
              <form onSubmit={saveGuardian}>
                <fieldset disabled={saving}>
                  <div className="org-grid">
                    <label>{t('Guardian full name', 'የአሳዳጊ ሙሉ ስም')}
                      <input required value={gName} onChange={e => setGName(e.target.value)} placeholder={t('e.g. Tigist Bekele', 'ለምሳሌ ትግስት በቀለ')}/>
                    </label>
                    <label>{t('Relationship', 'ዝምድና')}
                      <select value={gRel} onChange={e => setGRel(e.target.value as GuardianRelationship)}>
                        {(Object.keys(RELATIONSHIP_LABELS) as GuardianRelationship[]).map(rel => (
                          <option key={rel} value={rel}>{am ? RELATIONSHIP_LABELS[rel][1] : RELATIONSHIP_LABELS[rel][0]}</option>
                        ))}
                      </select>
                    </label>
                    <label>{t('Primary phone', 'ዋና ስልክ')}
                      <input required value={gPhone} onChange={e => setGPhone(e.target.value)} placeholder="+251 911 000 000"/>
                    </label>
                    <label>{t('Emergency phone (optional)', 'የአደጋ ጊዜ ስልክ (አማራጭ)')}
                      <input value={gEmergency} onChange={e => setGEmergency(e.target.value)} placeholder="+251 912 000 000"/>
                    </label>
                    <label>{t('Email (optional)', 'ኢሜይል (አማራጭ)')}
                      <input type="email" value={gEmail} onChange={e => setGEmail(e.target.value)} placeholder="guardian@example.org"/>
                    </label>
                    <label>{t('Sub-city / Woreda address', 'ክፍለ ከተማ / ወረዳ አድራሻ')}
                      <input value={gAddress} onChange={e => setGAddress(e.target.value)} placeholder={t('Bole Sub-city, Woreda 03', 'ቦሌ ክፍለ ከተማ፣ ወረዳ 03')}/>
                    </label>
                  </div>
                  <label className="check-row" style={{ marginTop: '0.75rem' }}>
                    <input type="checkbox" checked={gPrimary} onChange={e => setGPrimary(e.target.checked)}/>
                    <span>{t('Set as primary guardian', 'እንደ ዋና አሳዳጊ መድብ')}</span>
                  </label>
                  <div className="actions">
                    <button type="submit" className="primary" style={{ minHeight: 44 }}>
                      <Plus aria-hidden="true"/>{editingGuardianId ? t('Save guardian changes', 'የአሳዳጊ ለውጦችን አስቀምጥ') : t('Save guardian', 'አሳዳጊ አስቀምጥ')}
                    </button>
                    {editingGuardianId && (
                      <button type="button" className="secondary" style={{ minHeight: 44 }} onClick={resetGuardianForm}>{t('Cancel', 'ሰርዝ')}</button>
                    )}
                  </div>
                </fieldset>
              </form>
            </div>

            <div className="setup-step" style={{ marginTop: 0 }}>
              <h3><ShieldCheck aria-hidden="true"/> {t('Recorded guardians', 'የተመዘገቡ አሳዳጊዎች')} ({guardians.length})</h3>
              {!guardians.length ? (
                <p>{t('No guardians recorded for this athlete yet.', 'ለዚህ አትሌት ገና ምንም አሳዳጊ አልተመዘገበም።')}</p>
              ) : guardians.map(g => (
                <article className="row-card" key={g.id}>
                  <div className="row-card-head">
                    <strong>{g.full_name}</strong>
                    <span className={g.is_primary ? 'pill pill-accent' : 'pill'}>
                      {g.is_primary ? t('Primary guardian', 'ዋና አሳዳጊ') : (am ? RELATIONSHIP_LABELS[g.relationship][1] : RELATIONSHIP_LABELS[g.relationship][0])}
                    </span>
                  </div>
                  <p>{am ? RELATIONSHIP_LABELS[g.relationship][1] : RELATIONSHIP_LABELS[g.relationship][0]} · {g.phone}{g.emergency_phone ? ` · ${t('Emergency', 'አደጋ ጊዜ')}: ${g.emergency_phone}` : ''}</p>
                  {(g.email || g.address) && <p>{[g.email, g.address].filter(Boolean).join(' · ')}</p>}
                  <div className="actions">
                    <button type="button" className="secondary" style={{ minHeight: 44 }} onClick={() => startEditGuardian(g)}>{t('Edit', 'አርትዕ')}</button>
                    <button type="button" className="secondary" style={{ minHeight: 44 }} onClick={() => void removeGuardian(g.id)}>
                      <Trash2 aria-hidden="true"/>{t('Remove', 'አስወግድ')}
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </div>
        )}

        {tab === 'health' && (
          <div className="setup-step" style={{ marginTop: 0 }}>
            <h3><HeartPulse aria-hidden="true"/> {t('Health, Diet & Context', 'ጤና፣ አመጋገብ እና ዐውድ')}</h3>
            <div className="callout">
              <Lock aria-hidden="true"/> {t('Organization-only context — strictly private to authorized staff and excluded from government programme reports.', 'ለድርጅቱ ብቻ የተወሰነ ዐውድ — ለተፈቀዱ ሠራተኞች ብቻ የግል እና ከመንግሥት ፕሮግራም ሪፖርቶች የተገለለ።')}
            </div>
            <form onSubmit={saveHealth}>
              <fieldset disabled={saving}>
                <div className="org-grid">
                  <label>{t('Height (cm)', 'ቁመት (ሴ.ሜ)')}
                    <input type="number" step="0.1" value={heightCm} onChange={e => setHeightCm(e.target.value)} placeholder="168"/>
                  </label>
                  <label>{t('Weight (kg)', 'ክብደት (ኪ.ግ)')}
                    <input type="number" step="0.1" value={weightKg} onChange={e => setWeightKg(e.target.value)} placeholder="58.5"/>
                  </label>
                  <label>{t('Dominant foot', 'ዋና እግር')}
                    <select value={dominantFoot} onChange={e => setDominantFoot(e.target.value as DominantFoot | '')}>
                      <option value="">{t('Not specified', 'አልተገለጸም')}</option>
                      <option value="right">{t('Right', 'ቀኝ')}</option>
                      <option value="left">{t('Left', 'ግራ')}</option>
                      <option value="both">{t('Both', 'ሁለቱም')}</option>
                    </select>
                  </label>
                  <label>{t('Primary position', 'ዋና የጨዋታ ቦታ')}
                    <input value={primaryPosition} onChange={e => setPrimaryPosition(e.target.value)} placeholder={t('Central Midfielder', 'መሃል ሜዳ')}/>
                  </label>
                  <label>{t('Blood group (optional)', 'የደም ዓይነት (አማራጭ)')}
                    <select value={bloodGroup} onChange={e => setBloodGroup(e.target.value as BloodGroup | '')}>
                      <option value="">{t('Not recorded', 'አልተመዘገበም')}</option>
                      {(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'] as BloodGroup[]).map(bg => (
                        <option key={bg} value={bg}>{bg}</option>
                      ))}
                    </select>
                  </label>
                  <label>{t('Allergies', 'አለርጂዎች')}
                    <input value={allergies} onChange={e => setAllergies(e.target.value)} placeholder={t('None known / Peanuts', 'የታወቀ የለም')}/>
                  </label>
                </div>
                <div className="org-grid" style={{ marginTop: '0.75rem' }}>
                  <label>{t('Non-clinical medical precautions', 'ክሊኒካዊ ያልሆኑ የጤና ጥንቃቄዎች')}
                    <input value={medicalNotes} onChange={e => setMedicalNotes(e.target.value)} placeholder={t('Asthma inhaler kept in kit bag', 'የአስም መድኃኒት በቦርሳ ውስጥ')}/>
                  </label>
                  <label>{t('Dietary notes', 'የአመጋገብ ማስታወሻዎች')}
                    <input value={dietaryNotes} onChange={e => setDietaryNotes(e.target.value)} placeholder={t('Fasting days · High-hydration plan', 'የጾም ቀናት · ከፍተኛ ውሃ')}/>
                  </label>
                  <label>{t('Miscellaneous notes', 'ተጨማሪ ማስታወሻዎች')}
                    <input value={miscNotes} onChange={e => setMiscNotes(e.target.value)} placeholder={t('Morning school shift', 'የጠዋት ትምህርት ፈረቃ')}/>
                  </label>
                </div>
                <div className="actions">
                  <button type="submit" className="primary" style={{ minHeight: 44 }}>
                    <CheckCircle2 aria-hidden="true"/>{t('Save health & diet context', 'የጤና እና አመጋገብ መረጃ አስቀምጥ')}
                  </button>
                </div>
              </fieldset>
            </form>
          </div>
        )}

        {tab === 'baselines' && (
          <div className="stack-col">
            <div className="setup-step" style={{ marginTop: 0 }}>
              <h3><Activity aria-hidden="true"/> {t('Record initial baseline test', 'የመጀመሪያ መነሻ ሙከራ መዝግብ')}</h3>
              <p>{t('Always tag the exact measurement method so timing-gate readings stay separated from manual stopwatch baselines.', 'የጊዜ በር ውጤቶች ከእጅ ሰዓት እንዲለዩ ሁልጊዜ ትክክለኛውን የመለኪያ ዘዴ ይምረጡ።')}</p>
              <form onSubmit={saveBaseline}>
                <fieldset disabled={saving}>
                  <div className="org-grid">
                    <label>{t('Category', 'ምድብ')}
                      <select value={bCat} onChange={e => setBCat(e.target.value as BaselineCategory)}>
                        {(Object.keys(CATEGORY_LABELS) as BaselineCategory[]).map(cat => (
                          <option key={cat} value={cat}>{am ? CATEGORY_LABELS[cat][1] : CATEGORY_LABELS[cat][0]}</option>
                        ))}
                      </select>
                    </label>
                    <label>{t('Test name', 'የሙከራ ስም')}
                      <input required value={bTest} onChange={e => setBTest(e.target.value)} placeholder="20m Sprint"/>
                    </label>
                    <label>{t('Metric', 'መለኪያ')}
                      <input required value={bMetric} onChange={e => setBMetric(e.target.value)} placeholder="20m total time"/>
                    </label>
                    <label>{t('Value', 'እሴት')}
                      <input required type="number" step="0.01" value={bValue} onChange={e => setBValue(e.target.value)} placeholder="3.38"/>
                    </label>
                    <label>{t('Unit', 'አሃድ')}
                      <input required value={bUnit} onChange={e => setBUnit(e.target.value)} placeholder="s"/>
                    </label>
                    <label>{t('Measurement method', 'የመለኪያ ዘዴ')}
                      <select value={bMethod} onChange={e => setBMethod(e.target.value as MeasurementMethod)}>
                        {(Object.keys(METHOD_LABELS) as MeasurementMethod[]).map(m => (
                          <option key={m} value={m}>{am ? METHOD_LABELS[m][1] : METHOD_LABELS[m][0]}</option>
                        ))}
                      </select>
                    </label>
                    <label>{t('Equipment (optional)', 'መሣሪያ (አማራጭ)')}
                      <input value={bEquipment} onChange={e => setBEquipment(e.target.value)} placeholder="Brower TCi"/>
                    </label>
                    <label>{t('Assessed date', 'የምዘና ቀን')}
                      <input type="date" required value={bDate} onChange={e => setBDate(e.target.value)}/>
                    </label>
                  </div>
                  <label style={{ marginTop: '0.75rem' }}>{t('Notes (optional)', 'ማስታወሻ (አማራጭ)')}
                    <input value={bNotes} onChange={e => setBNotes(e.target.value)} placeholder={t('Dry artificial turf · outdoor', 'ደረቅ ሰው ሠራሽ ሜዳ')}/>
                  </label>
                  <div className="actions">
                    <button type="submit" className="primary" style={{ minHeight: 44 }}>
                      <Plus aria-hidden="true"/>{t('Record baseline', 'መነሻ መዝግብ')}
                    </button>
                  </div>
                </fieldset>
              </form>
            </div>

            <div className="setup-step" style={{ marginTop: 0 }}>
              <h3><Activity aria-hidden="true"/> {t('Onboarding baselines', 'የመጀመሪያ መነሻ ውጤቶች')} ({baselines.length})</h3>
              {!baselines.length ? (
                <p>{t('No onboarding baselines recorded yet.', 'ገና ምንም የመጀመሪያ መነሻ ውጤት አልተመዘገበም።')}</p>
              ) : baselines.map(b => {
                const [enMethod, amMethod, objective] = METHOD_LABELS[b.method] ?? METHOD_LABELS.other
                return (
                  <article className="row-card" key={b.id}>
                    <div className="row-card-head">
                      <strong>{b.test_name} · {b.value} {b.unit}</strong>
                      <span className={objective ? 'pill pill-accent' : 'pill'}>
                        {am ? amMethod : enMethod}
                      </span>
                    </div>
                    <p>{am ? CATEGORY_LABELS[b.category][1] : CATEGORY_LABELS[b.category][0]} · {b.metric_name} · {b.assessed_date}{b.equipment ? ` · ${b.equipment}` : ''}</p>
                    {b.notes && <p>{b.notes}</p>}
                    <div className="actions">
                      <button type="button" className="secondary" style={{ minHeight: 44 }} onClick={() => void removeBaseline(b.id)}>
                        <Trash2 aria-hidden="true"/>{t('Remove', 'አስወግድ')}
                      </button>
                    </div>
                  </article>
                )
              })}
            </div>
          </div>
        )}

        {tab === 'benchmarks' && (
          <Suspense fallback={<p role="status">{t('Loading peer benchmarks…', 'የእኩዮች መለኪያ በመጫን ላይ…')}</p>}>
            <PeerComparison
              api={api}
              target={resolvedTarget}
              athleteId={athlete.id}
              athleteName={fullName}
              am={am}
              embedded
            />
          </Suspense>
        )}

        {tab === 'access' && (
          <Suspense fallback={<p role="status">{t('Loading athlete access…', 'የአትሌት መዳረሻ በመጫን ላይ…')}</p>}>
            <AthletePortal
              api={api}
              target={resolvedTarget}
              athleteId={athlete.id}
              athleteName={fullName}
              am={am}
              embedded
            />
          </Suspense>
        )}
      </section>
    </div>
  )
}
