import { resolve } from 'node:path'
import { existsSync, readdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { build } from 'vite'
import * as XLSX from 'xlsx'

const browser = await chromium.launch({channel: process.env.BROWSER_CHANNEL || 'chrome'})
const email = 'staff@example.test'
const user = {id:'10000000-0000-4000-8000-000000000001', email, factors:[], aud:'authenticated'}
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
const fixtures=JSON.parse(readFileSync('../contracts/staff-access.json'))
const rpcBoundaries=JSON.parse(readFileSync('../contracts/rpc-boundaries.json', 'utf8'))
const UUID_RE = /^[a-f0-9-]{36}$/i
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const boundaryChecks = { total: 0, byRpcOp: {} }
let failNextRecordConsent = false
let failNextPhotoUpload = false
let failNextRegisterEvidence = false
let failListEscalations = false
let failArchivedAthletes = false
let failAuthorizedHistory = false
let routeNextSyncAsLateReview = false
let conflictNextSyncEntry = false
let includeServerFinalizationFixtures = true
let mockConsentHistoryOverride = null
let mockEvidenceFilesOverride = null
let mockPartialConfirmNext = false
let restoreBatchRows = []
const mockOrgRoster = []
const stagedBatches = new Map()
const activeIdentityCases = new Map()
const recordedCalls = []

const ALLOWED_NON_BOUNDARY_OPS = {
  staff_invitation_command: new Set(['list', 'resend', 'revoke', 'accept']),
  consent_evidence_command: new Set(['list_consents', 'get_athlete_consents', 'check_consent', 'register_evidence', 'verify_and_purge_id']),
  athlete_registry_command: new Set(['list_roster']),
  identity_resolution_command: new Set(['list_cases', 'register_with_dedup', 'record_provisional_attempt', 'resolve_link_existing', 'resolve_confirm_new', 'dispute_case', 'approve_merge']),
  storage_media_command: new Set(['confirm_upload', 'list_athlete_media', 'queue_purge']),
  roster_import_command: new Set(['correct_row']),
  transfer_command: new Set(['list_transfers', 'list_archived_athletes', 'approve_transfer', 'dispute_transfer']),
  offline_sync_command: new Set(['prepare_offline_bundle']),
  event_finalization_command: new Set(['confirm_station', 'finalize_event', 'approve_correction']),
  recovery_command: new Set(['create_episode', 'add_restriction', 'record_clearance', 'get_episode_details', 'compute_recovery_gap']),
  report_export_command: new Set(['list_templates', 'list_exports', 'save_template', 'download_export']),
}

const STRICT_ALLOWED_KEYS = {
  'staff_invitation_command.issue': new Set(['operation', 'organization_id', 'branch_id', 'site_id', 'team_id', 'role', 'email', 'actions', 'request_id']),
  'athlete_registry_command.resolve_reference': new Set(['operation', 'organization_id', 'ams_number', 'qr_token']),
  'athlete_registry_command.register': new Set(['operation', 'organization_id', 'branch_id', 'team_id', 'request_id', 'given_name', 'father_name', 'grandfather_name', 'date_of_birth', 'photo_ref', 'photo_exception', 'photo_exception_reason']),
  'identity_resolution_command.register_with_dedup': new Set(['operation', 'organization_id', 'branch_id', 'team_id', 'request_id', 'given_name', 'father_name', 'grandfather_name', 'date_of_birth', 'photo_ref', 'photo_exception', 'photo_exception_reason']),
  'identity_resolution_command.record_provisional_attempt': new Set(['operation', 'enrolment_id', 'metric_code', 'measured_value']),
  'identity_resolution_command.dispute_case': new Set(['operation', 'case_id', 'reason', 'evidence_type']),
  'identity_resolution_command.resolve_link_existing': new Set(['operation', 'case_id', 'reason', 'evidence_type']),
  'storage_media_command.prepare_upload': new Set(['operation', 'organization_id', 'athlete_id', 'purpose', 'mime_type', 'size_bytes', 'file_name', 'request_id']),
  'consent_evidence_command.record_consent': new Set(['operation', 'organization_id', 'athlete_id', 'purpose', 'status', 'method', 'authorized_by_name', 'wording_version', 'reason', 'expires_at', 'request_id']),
  'consent_evidence_command.request_photo_replacement': new Set(['operation', 'organization_id', 'athlete_id', 'proposed_file_ref', 'request_id']),
  'consent_evidence_command.approve_photo_replacement': new Set(['operation', 'organization_id', 'replacement_id', 'request_id']),
  'consent_evidence_command.place_evidence_hold': new Set(['operation', 'organization_id', 'evidence_file_id', 'basis', 'request_id']),
  'consent_evidence_command.verify_and_purge_id': new Set(['operation', 'organization_id', 'evidence_file_id', 'verification_method', 'request_id']),
  'roster_import_command.list_batches': new Set(['operation', 'organization_id', 'batch_id']),
  'roster_import_command.stage_batch': new Set(['operation', 'organization_id', 'request_id', 'source_calendar', 'rows']),
  'roster_import_command.correct_row': new Set(['operation', 'organization_id', 'row_id', 'photo_ref', 'photo_exception', 'consent_recorded', 'branch_id', 'team_id']),
  'roster_import_command.confirm_ready_rows': new Set(['operation', 'organization_id', 'batch_id', 'confirm_request_id']),
  'transfer_command.request_transfer': new Set(['operation', 'request_id', 'athlete_id', 'to_organization_id', 'to_branch_id', 'from_enrolment_id', 'kind', 'supplementary_flags']),
  'transfer_command.get_authorized_history': new Set(['operation', 'organization_id', 'athlete_id']),
  'transfer_command.list_escalations': new Set(['operation']),
  'offline_sync_command.record_concern': new Set(['operation', 'organization_id', 'event_id', 'athlete_id', 'concern', 'request_id']),
  'offline_sync_command.sync_entry': new Set(['operation', 'organization_id', 'event_id', 'event_protocol_id', 'enrolment_id', 'request_id', 'entry_status', 'readings', 'defer_reason', 'expected_revision']),
  'event_finalization_command.confirm_station': new Set(['operation', 'organization_id', 'event_id', 'station_id', 'event_protocol_id', 'request_id']),
  'event_finalization_command.review_late_sync': new Set(['operation', 'organization_id', 'event_id', 'late_review_id', 'decision', 'reason', 'request_id']),
  'event_finalization_command.request_correction': new Set(['operation', 'organization_id', 'event_id', 'result_id', 'new_value', 'reason', 'request_id']),
  'recovery_command.list_episodes': new Set(['operation', 'organization_id', 'enrolment_id']),
  'recovery_command.get_availability': new Set(['operation', 'organization_id', 'enrolment_id']),
  'report_export_command.generate_export': new Set(['operation', 'organization_id', 'enrolment_id', 'template_key', 'period', 'format', 'sections', 'include_logo', 'request_id']),
}

function assertMatchesRpcBoundary(rpcName, payload) {
  assert(payload && typeof payload === 'object', `${rpcName} payload must be an object`)
  const op = payload.operation
  assert(typeof op === 'string' && op.length > 0, `${rpcName} payload missing string operation`)

  // Validate UUID syntax on every non-null *_id field across all contracted RPCs (no exemptions)
  for (const [k, v] of Object.entries(payload)) {
    if (k.endsWith('_id') && v !== null && v !== undefined) {
      assert.match(String(v), UUID_RE, `Contract violation: ${rpcName}.${op} field "${k}" must be a valid UUID, got ${JSON.stringify(v)}`)
    }
  }

  // Enforce strict allowed keysets where SQL rejects/ignores undeclared fields
  const strictKey = `${rpcName}.${op}`
  if (STRICT_ALLOWED_KEYS[strictKey]) {
    for (const k of Object.keys(payload)) {
      assert(STRICT_ALLOWED_KEYS[strictKey].has(k), `Contract violation: undeclared key "${k}" in ${strictKey}`)
    }
  }

  // Validate non-fixture SQL-aligned helper operations explicitly
  if (rpcName === 'roster_import_command' && op === 'correct_row') {
    assert(typeof payload.row_id === 'string' && UUID_RE.test(payload.row_id), 'correct_row requires row_id UUID')
    assert(!('row_number' in payload) && !('patch' in payload), 'correct_row forbids row_number/patch')
  }
  if (rpcName === 'consent_evidence_command' && op === 'verify_and_purge_id') {
    assert(typeof payload.evidence_file_id === 'string' && UUID_RE.test(payload.evidence_file_id), 'verify_and_purge_id requires evidence_file_id UUID')
  }
  if (rpcName === 'offline_sync_command' && op === 'sync_entry') {
    assert(typeof payload.expected_revision === 'number' && Number.isInteger(payload.expected_revision) && payload.expected_revision >= 0, 'sync_entry must pass non-negative integer expected_revision')
  }

  const candidates = rpcBoundaries.boundaries.filter(b => b.rpc === rpcName && b.operation === op)
  if (!candidates.length) {
    assert(
      ALLOWED_NON_BOUNDARY_OPS[rpcName]?.has(op),
      `Contract violation: unexpected/unmatched operation "${op}" on contracted RPC "${rpcName}"`
    )
    return
  }
  let spec = candidates[0]
  if (candidates.length > 1) {
    if (rpcName === 'consent_evidence_command' && op === 'record_consent') {
      spec = candidates.find(b => (payload.status === 'withdrawn' ? b.id === 'consent_withdraw' : b.id === 'consent_record')) ?? spec
    } else if (rpcName === 'recovery_command' && op === 'get_availability') {
      spec = candidates.find(b => ('enrolment_id' in payload && payload.enrolment_id ? b.id.endsWith('_enrolment') : b.id.endsWith('_org'))) ?? spec
    } else if (rpcName === 'report_export_command' && op === 'generate_export') {
      spec = candidates.find(b => ('enrolment_id' in payload && payload.enrolment_id ? b.id.endsWith('_enrolment') : b.id.endsWith('_org'))) ?? spec
    } else if (rpcName === 'offline_sync_command' && op === 'sync_entry') {
      spec = candidates.find(b => (payload.entry_status === 'completed' ? b.id.endsWith('_completed') : b.id.endsWith('_deferred'))) ?? spec
    }
  }
  const schema = spec.request_schema ?? {}
  const nullable = new Set(schema.nullable_keys ?? [])
  if (rpcName === 'athlete_registry_command' && op === 'register') {
    nullable.add('branch_id')
    if (payload.photo_exception === true) nullable.add('photo_ref')
  }
  for (const fk of (schema.forbidden_keys ?? [])) {
    assert(!(fk in payload), `Contract violation [${spec.id}]: forbidden key "${fk}" in ${rpcName}.${op}`)
  }
  for (const rk of (schema.required_keys ?? [])) {
    assert(rk in payload, `Contract violation [${spec.id}]: missing required key "${rk}" in ${rpcName}.${op}`)
    if (!nullable.has(rk)) {
      assert(payload[rk] !== null && payload[rk] !== undefined && payload[rk] !== '', `Contract violation [${spec.id}]: null/empty required key "${rk}" in ${rpcName}.${op}`)
    }
  }
  for (const [ek, allowed] of Object.entries(schema.enum_values ?? {})) {
    if (ek in payload && payload[ek] !== null && payload[ek] !== undefined) {
      assert(allowed.includes(payload[ek]), `Contract violation [${spec.id}]: invalid enum ${ek}=${JSON.stringify(payload[ek])} (allowed: ${allowed.join(', ')})`)
    }
  }
  for (const cond of (schema.conditional_required ?? [])) {
    if (cond.in.includes(payload[cond.if_key])) {
      for (const reqKey of cond.require_keys) {
        assert(reqKey in payload && payload[reqKey] !== null && payload[reqKey] !== undefined && payload[reqKey] !== '', `Contract violation [${spec.id}]: conditional required key "${reqKey}" missing when ${cond.if_key}=${payload[cond.if_key]}`)
      }
    }
  }
  if (schema.nested_item_schema) {
    const arr = payload[schema.nested_item_schema.array_key]
    assert(Array.isArray(arr) && arr.length > 0, `Contract violation [${spec.id}]: "${schema.nested_item_schema.array_key}" must be a non-empty array`)
    for (const item of arr) {
      assert(item && typeof item === 'object', `Contract violation [${spec.id}]: nested item must be an object`)
      for (const fk of (schema.nested_item_schema.forbidden_keys ?? [])) {
        assert(!(fk in item), `Contract violation [${spec.id}]: forbidden nested key "${fk}" in ${rpcName}.${op}`)
      }
      for (const rk of (schema.nested_item_schema.required_keys ?? [])) {
        assert(rk in item && item[rk] !== null && item[rk] !== undefined && item[rk] !== '', `Contract violation [${spec.id}]: missing nested key "${rk}" in ${rpcName}.${op}`)
      }
      if ('date_of_birth' in item) {
        assert.match(String(item.date_of_birth), ISO_DATE_RE, `Contract violation [${spec.id}]: nested date_of_birth must be YYYY-MM-DD`)
      }
      if ('consent_recorded' in item) {
        assert(typeof item.consent_recorded === 'boolean', `Contract violation [${spec.id}]: nested consent_recorded must be boolean`)
      }
      if ('branch_id' in item && item.branch_id !== null && item.branch_id !== undefined) {
        assert.match(String(item.branch_id), UUID_RE, `Contract violation [${spec.id}]: nested branch_id must be UUID`)
      }
    }
  }
  if (rpcName === 'event_finalization_command' && op === 'request_correction') {
    assert(typeof payload.new_value === 'number' && Number.isFinite(payload.new_value), 'Contract violation: request_correction new_value must be finite number')
    assert.match(String(payload.result_id), UUID_RE, 'Contract violation: request_correction result_id must be UUID')
  }
  if (rpcName === 'transfer_command' && op === 'request_transfer') {
    assert.match(String(payload.to_organization_id), UUID_RE, 'Contract violation: request_transfer to_organization_id must be UUID')
    assert.match(String(payload.athlete_id), UUID_RE, 'Contract violation: request_transfer athlete_id must be UUID')
  }
  if (rpcName === 'storage_media_command' && op === 'prepare_upload') {
    assert.match(String(payload.athlete_id), UUID_RE, 'Contract violation: prepare_upload athlete_id must be a non-null UUID')
  }
  boundaryChecks.total++
  const key = `${rpcName}.${op}`
  boundaryChecks.byRpcOp[key] = (boundaryChecks.byRpcOp[key] ?? 0) + 1
}
const [issue,list,resend,revoke,accept]=fixtures['staff-invitations']
let invites=[]
let acceptance='denied'
let issueRetry
let attempts=0
let recoverCalls = 0, passwordUpdateCalls = 0
let invitePreviewCalls = 0, inviteRegisterCalls = 0, inviteAutoAcceptCalls = 0
let platform={roles:[]}
const leadCalls = []
let catalogueState = 'empty'
const sharedVersions = []
const sharedOps = []
const assessmentCycles = []
const cycleRequestIds = new Map()
const activateRequestIds = new Map()
let denyCycleProgramme = false
let loseCycleActivation = false
let failShared = false
let losePublicationReceipt = false
const sampleTest = {
  name_en:'Synthetic sprint', name_am:'የፍጥነት ሙከራ', category:'speed', purpose:'Acceleration',
  eligibility:'Ready to train', apparatus:'Gates', measurement_method:'Electronic',
  instructions_en:'Watch the start', instructions_am:'መነሻውን ይመልከቱ',
  attempt_limit:2, scoring_rule:'minimum', improvement_direction:'lower_is_better',
  designated_metric:'time_s',metrics_schema:[{code:'time_s',unit:'s',min:1,max:10}]
}
let releaseCatalogue
let required=false
let verified=false
let context = {assignments:[]}
let expired = false
let otp
let failLogout = false
const rpcCalls = {
  staff_notice_command: 0,
  submit_organization_application: 0,
  organization_provisioning_command: 0,
  organization_setup_command: 0,
  staff_permission_command: 0,
  workspace_preferences_command: 0,
  athlete_registry_command: 0,
  athlete_profile_command: 0,
  identity_resolution_command: 0,
  consent_evidence_command: 0,
  transfer_command: 0,
  roster_import_command: 0,
  historical_import_command: 0,
  protocol_library_command: 0,
  assessment_scoring_command: 0,
  protocol_validation_command: 0,
  programme_window_command: 0,
  programme_cycle_command: 0,
  cycle_report_command: 0,
  assessment_event_command: 0,
  offline_sync_command: 0,
  attempt_capture_command: 0,
  event_finalization_command: 0,
  development_plan_command: 0,
  recovery_command: 0,
  recovery_reference_command: 0,
  benchmark_command: 0,
  programme_snapshot_command: 0,
  report_export_command: 0,
  government_privacy_command: 0,
  programme_release_command: 0,
  retention_command: 0,
  operational_telemetry_command: 0,
  athlete_access_command: 0,
  system_outlook_command: 0,
  platform_user_command: 0,
  audit_log_command: 0,
  system_health_command: 0,
  storage_media_command: 0
}
const applications = []
const disputedCases = []
const registeredAthletes = new Map()
const orgLocalProtocols = [
  {
    version_id: '77777777-7777-4777-8777-777777777771',
    protocol_id: '77777777-7777-4777-8777-777777777770',
    version_number: 1,
    scope: 'local',
    status: 'published',
    name_en: 'Local 20m Sprint Copy',
    name_am: 'አካባቢያዊ 20ሜ ሩጫ ቅጂ',
    category: 'Speed',
    apparatus: 'Electronic timing gates',
    eligibility: 'U14, U16, U18',
    measurement_method: 'Electronic gate',
    unit: 's',
    scoring_rule: 'best_overall',
  }
]
const orgEvents = []
const orgSetups = new Map()
const workspacePrefs = new Map()
let emptyEnrolment = false
let emptyOutlook = false
let assignedLead = false
let failPreferenceSave = false
let cp6Reports = new Map()
let cp6Releases = []
let cp6TalentCalls = 0
const noticePrefs = new Map()
const noticeRow = fixtures.get_workspace_context.assignments[0]
const noticeSeed = [{
  ...noticeRow,
  id: crypto.randomUUID(),
  occurrence_id: crypto.randomUUID(),
  target_id: crypto.randomUUID(),
  recipient: '10000000-0000-4000-8000-000000000001',
  required_action: 'entry',
  category: 'optional',
  channel: 'in_app',
  state: 'delivered',
  due_at: '2026-12-10T12:00:00Z',
  read_at: null
}]
const roleTemplates = [
  { role: 'organization_administrator', default_actions: ['entry', 'finalize', 'register_athletes', 'manage_invitations'], allowed_actions: ['entry', 'finalize', 'register_athletes', 'manage_invitations', 'approve_corrections'] },
  { role: 'branch_manager', default_actions: ['entry'], allowed_actions: ['entry', 'finalize', 'register_athletes'] },
  { role: 'head_coach', default_actions: ['entry', 'finalize'], allowed_actions: ['entry', 'finalize', 'register_athletes', 'approve_corrections'] },
  { role: 'performance_coach', default_actions: ['entry'], allowed_actions: ['entry', 'finalize', 'register_athletes'] }
]
const getOrgSetup = (orgId) => {
  if (!orgSetups.has(orgId)) {
    orgSetups.set(orgId, {
      organization_id: orgId,
      name: 'Gym B',
      org_type: 'gym',
      location: 'Addis Ababa',
      contact_email: 'contact@example.invalid',
      default_branch_id: crypto.randomUUID(),
      default_branch_name: 'Main branch',
      default_site_id: crypto.randomUUID(),
      default_site_name: 'Main site',
      preferences: { location_confirmed: false, individual_coaching: false, team_coaching: true },
      sports: [
        { code: 'football', name_en: 'Football', name_am: 'እግር ኳስ', selectable: true, status: 'available', enabled: false },
        { code: 'basketball', name_en: 'Basketball', name_am: 'ቅርጫት ኳስ', selectable: false, status: 'coming_soon', enabled: false },
        { code: 'athletics', name_en: 'Athletics', name_am: 'አትሌቲክስ', selectable: false, status: 'coming_soon', enabled: false },
        { code: 'volleyball', name_en: 'Volleyball', name_am: 'መረብ ኳስ', selectable: false, status: 'coming_soon', enabled: false },
        { code: 'swimming', name_en: 'Swimming', name_am: 'ዋና', selectable: false, status: 'coming_soon', enabled: false },
        { code: 'general_fitness', name_en: 'General fitness', name_am: 'አጠቃላይ የአካል ብቃት', selectable: false, status: 'coming_soon', enabled: false },
        { code: 'other', name_en: 'Other sports', name_am: 'ሌሎች ስፖርቶች', selectable: false, status: 'coming_soon', enabled: false }
      ],
      checklist: { location_confirmed: false, sport_configured: false, teams_count: 0, branches_count: 1, sites_count: 1, staff_invitations_count: 0, essential_complete: false }
    })
  }
  return orgSetups.get(orgId)
}

  const {output} = await build({
    envFile:false, logLevel:'error',
    resolve:{alias:{'./notice-source':resolve('tests/notice-fixture.ts')}},
    define:{
      'import.meta.env.VITE_SUPABASE_URL':JSON.stringify('https://api.test'),
      'import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY':JSON.stringify('sb_publishable_fixture')
    },
    build:{write:false,minify:false}
  })
async function open(configured) {
  const page = await browser.newPage({viewport:{width:360,height:760}})
  page.setDefaultTimeout(10000)
  page.on('pageerror',e=>console.error(e.message))
  await page.route('**/*',async route=>{
    const request = route.request()
    const {hostname,pathname} = new URL(request.url())
    if(hostname === 'ams.test'){
      const file = output.find(f=>f.fileName === (pathname==='/' || pathname==='/invite' ? 'index.html' : pathname.slice(1)))
      if (file) {
        const body = file.code
          ? (configured ? file.code : file.code.replaceAll('https://api.test',''))
          : (typeof file.source === 'string' ? file.source : Buffer.from(file.source))
        const contentType = (pathname==='/' || pathname==='/invite') ? 'text/html'
          : pathname.endsWith('.js') ? 'text/javascript'
          : pathname.endsWith('.css') ? 'text/css'
          : pathname.endsWith('.ttf') ? 'font/ttf'
          : pathname.endsWith('.woff2') ? 'font/woff2'
          : pathname.endsWith('.json') ? 'application/json'
          : 'application/octet-stream'
        return route.fulfill({ body, contentType })
      }
      return route.fulfill({path:'public'+pathname})
    }
    const reply = (json,status=200)=>route.fulfill({json,status,headers:{'access-control-allow-origin':'*'}})
    if(hostname !== 'api.test') return route.abort()
    if(pathname==='/auth/v1/authorize'){
      assert.equal(new URL(request.url()).searchParams.get('provider'),'google')
      return route.fulfill({status:302,headers:{location:'https://ams.test/?code=fixture'}})
    }
    if(pathname==='/auth/v1/otp'){otp=request.postDataJSON();return reply({})}
    if(pathname==='/auth/v1/recover'){recoverCalls++;return reply({})}
    if(pathname==='/functions/v1/staff-invitations'){
      const body=request.postDataJSON()
      const {operation,request_id}=body
      if (operation === 'preview') {
        invitePreviewCalls++
        if (body.secret === 'new-user-secret') {
          return reply({ invited_email: email, organization_name: 'Addis Youth FC', role: 'head_coach', account_exists: false })
        }
        if (body.secret === 'existing-user-secret') {
          return reply({ invited_email: email, organization_name: 'Addis Youth FC', role: 'performance_coach', account_exists: true })
        }
        return reply(fixtures.error, 404)
      }
      if (operation === 'register_and_accept') {
        inviteRegisterCalls++
        assert.equal(body.secret, 'new-user-secret')
        assert(typeof body.password === 'string' && body.password.length >= 8)
        context = {
          assignments: [{
            assignment_id: crypto.randomUUID(),
            organization_id: '22222222-2222-4222-8222-222222222222',
            organization_name: 'Addis Youth FC',
            role: 'head_coach',
            branch_id: '33333333-3333-4333-8333-333333333333',
            site_id: null,
            team_id: null,
            actions: ['entry', 'finalize'],
          }]
        }
        return reply({ ok: true, invited_email: email, organization_name: 'Addis Youth FC' })
      }
      if (operation === 'accept' && (body.secret === 'new-user-secret' || body.secret === 'existing-user-secret')) {
        inviteAutoAcceptCalls++
        context = {
          assignments: [{
            assignment_id: crypto.randomUUID(),
            organization_id: '22222222-2222-4222-8222-222222222222',
            organization_name: 'Addis Youth FC',
            role: body.secret === 'new-user-secret' ? 'head_coach' : 'performance_coach',
            branch_id: '33333333-3333-4333-8333-333333333333',
            site_id: null,
            team_id: null,
            actions: body.secret === 'new-user-secret' ? ['entry', 'finalize'] : ['entry'],
          }]
        }
        return reply({ ok: true, accepted: true })
      }
      assert.match(request_id,/^[a-f0-9-]{36}$/)
      if (operation === 'issue') {
        assertMatchesRpcBoundary('staff_invitation_command', body)
      }
      if (operation === 'issue' && body.role === 'branch_manager') {
        const created = {
          invitation_id: crypto.randomUUID(),
          organization_id: body.organization_id,
          branch_id: body.branch_id,
          site_id: body.site_id ?? null,
          team_id: body.team_id ?? null,
          role: body.role,
          email: body.email,
          actions: Array.isArray(body.actions) ? body.actions : [],
          state: 'pending',
          delivery_status: 'sent',
          expires_at: '2026-12-31T23:59:59Z',
        }
        invites = [created, ...invites]
        return reply(created)
      }
      const example=fixtures['staff-invitations'].find(item=>item.request.operation===operation)
      assert.deepEqual({...body,request_id:example.request.request_id},example.request)
      if(operation==='list') return reply({invitations:invites})
      if(operation==='accept'){
        attempts++
        if(acceptance==='denied') return reply(fixtures.error,404)
        context=fixtures.get_workspace_context
        if(acceptance==='lost') return reply({},503)
        return reply(accept.response)
      }
      if(operation==='issue'){
        if(!issueRetry){issueRetry=request_id;return reply({},503)}
        assert.equal(request_id,issueRetry)
        invites=[{...list.response.invitations[0],delivery_status:'failed'},
          {...issue.response,invitation_id:crypto.randomUUID(),state:'expired',delivery_status:'cancelled'},
          {...issue.response,branch_id:crypto.randomUUID(),email:'hidden@example.invalid'}]
      }else invites=[example.response]
      return reply(example.response)
    }
    if(pathname==='/rest/v1/rpc/get_platform_context') return required && !verified ? reply({message:'mfa_required'},403) : reply(platform)
    if(pathname==='/auth/v1/factors') return reply({id:'factor',type:'totp',totp:{qr_code:'<svg xmlns="http://www.w3.org/2000/svg"/>'}})
    if(pathname.endsWith('/challenge')) return reply({id:'challenge'})
    if(pathname.endsWith('/factor/verify')) {
      if(request.postDataJSON().code==='000000') return reply({message:'Invalid TOTP code'},422)
      verified=true
      user.factors=[{id:'factor',status:'verified',factor_type:'totp'}]
    }
    if(pathname.endsWith('/factor/verify') || pathname==='/auth/v1/token' || pathname==='/auth/v1/verify'){
      if(request.postDataJSON().password==='bad') return reply({message:'invalid'},400)
      const exp=Math.floor(Date.now()/1000)+(expired?600:3600)
      const access_token=[encode({alg:'HS256'}),encode({sub:user.id,aal:verified?'aal2':'aal1',exp}),encode('fixture')].join('.')
      return reply({user,access_token,refresh_token:'fixture',expires_in:3600,expires_at:exp,token_type:'bearer'})
    }
    if(pathname==='/auth/v1/user'){
      if(request.method()==='PUT'){
        const body = request.postDataJSON()
        assert(typeof body?.password === 'string' && body.password.length >= 8)
        passwordUpdateCalls++
      }
      return reply(user)
    }
    if(pathname==='/auth/v1/logout') return reply({},failLogout?400:200)
    if(pathname==='/rest/v1/rpc/get_workspace_context') return reply(context)
    if(pathname==='/rest/v1/rpc/staff_notice_command'){
      rpcCalls.staff_notice_command++
      const { payload } = request.postDataJSON()
      const activeFor = (n) => context.assignments.some(a =>
        a.assignment_id === n.assignment_id && a.organization_id === n.organization_id
        && a.actions.includes(n.required_action)
        && (a.branch_id === null || a.branch_id === n.branch_id)
        && (a.site_id === null || a.site_id === n.site_id)
        && (a.team_id === null || a.team_id === n.team_id)
      )
      if (payload.operation === 'list_notices') {
        const visible = noticeSeed.filter(n =>
          n.recipient === user.id && n.channel === 'in_app' && n.state === 'delivered' && activeFor(n)
          && (!payload.organization_id || n.organization_id === payload.organization_id)
          && (!payload.assignment_id || n.assignment_id === payload.assignment_id)
        )
        return reply({ notices: visible, unread_count: visible.filter(n => !n.read_at).length })
      }
      if (payload.operation === 'mark_read') {
        assert.match(payload.notice_id, /^[a-f0-9-]{36}$/)
        const row = noticeSeed.find(n => n.id === payload.notice_id && n.recipient === user.id && activeFor(n))
        if (!row) return reply({ message: 'forbidden' }, 403)
        row.read_at = row.read_at ?? new Date().toISOString()
        return reply({ notice_id: row.id, read_at: row.read_at })
      }
      if (payload.operation === 'open_link') {
        assert.match(payload.notice_id, /^[a-f0-9-]{36}$/)
        const row = noticeSeed.find(n => n.id === payload.notice_id && n.recipient === user.id && activeFor(n))
        if (!row) return reply({ message: 'forbidden' }, 403)
        return reply({ authorized: true, notice_id: row.id, target_id: row.target_id, target_kind: row.target_kind ?? null, organization_id: row.organization_id, assignment_id: row.assignment_id, required_action: row.required_action, category: row.category })
      }
      if (payload.operation === 'get_preferences') {
        const saved = noticePrefs.get(user.id) ?? { mandatory_enabled: true, optional_enabled: true, optional_categories: [], push_enabled: false, summary: 'none' }
        return reply(saved)
      }
      if (payload.operation === 'save_preferences') {
        if (failPreferenceSave) return reply({message: 'forbidden'}, 403)
        assert.notEqual(payload.mandatory_enabled, false)
        assert(['none', 'daily', 'weekly'].includes(payload.summary))
        const saved = {
          mandatory_enabled: true,
          optional_enabled: Boolean(payload.optional_enabled),
          optional_categories: Array.isArray(payload.optional_categories) ? payload.optional_categories : [],
          push_enabled: Boolean(payload.push_enabled),
          summary: payload.summary
        }
        noticePrefs.set(user.id, saved)
        return reply(saved)
      }
      return reply({ message: 'validation_failed' }, 422)
    }
    if(pathname==='/rest/v1/rpc/athlete_registry_command'){
      rpcCalls.athlete_registry_command++
      const { payload } = request.postDataJSON()
      assert.match(payload.organization_id, /^[a-f0-9-]{36}$/)
      assert(['list_roster', 'resolve_reference', 'register'].includes(payload.operation))
      assertMatchesRpcBoundary('athlete_registry_command', payload)
      recordedCalls.push({ rpc: 'athlete_registry_command', payload })
      if (payload.operation === 'list_roster') {
        return reply({ athletes: mockOrgRoster.filter(a => a.organization_id === payload.organization_id) })
      }
      if (payload.operation === 'resolve_reference') {
        if (payload.ams_number === 'AMS-2026-0101') {
          return reply({ status: 'authorized', athlete_id: '40000000-0000-4000-8000-000000000501', ams_number: 'AMS-2026-0101' })
        }
        if (payload.ams_number === 'AMS-2026-9991') {
          return reply({ status: 'match_requires_review' })
        }
        return reply({ status: 'not_found' })
      }
      const newId = crypto.randomUUID()
      const newEnrId = crypto.randomUUID()
      const amsNumber = payload.ams_number ?? `AMS-2026-${String(1000 + mockOrgRoster.length + 1).slice(-4)}`
      registeredAthletes.set(newId, `${payload.given_name ?? ''} ${payload.father_name ?? ''} ${payload.grandfather_name ?? ''}`.trim())
      mockOrgRoster.unshift({
        organization_id: payload.organization_id,
        athlete_id: newId,
        enrolment_id: newEnrId,
        ams_number: amsNumber,
        given_name: payload.given_name,
        father_name: payload.father_name,
        grandfather_name: payload.grandfather_name,
        date_of_birth: payload.date_of_birth,
        photo_ref: payload.photo_ref ?? null,
        photo_exception_approved: payload.photo_exception === true,
        status: 'active',
        identity_status: 'unverified',
        assessment_consent_active: false,
      })
      return reply({ ok: true, operation: payload.operation, athlete_id: newId, enrolment_id: newEnrId, ams_number: amsNumber })
    }
    if(pathname==='/rest/v1/rpc/athlete_profile_command'){
      rpcCalls.athlete_profile_command++
      const { payload } = request.postDataJSON()
      assert.match(payload.organization_id, /^[a-f0-9-]{36}$/)
      assert.match(payload.athlete_id, /^[a-f0-9-]{36}$/)
      assert(['get_profile', 'upsert_guardian', 'remove_guardian', 'upsert_health_context', 'record_initial_baseline', 'remove_initial_baseline'].includes(payload.operation))
      if (payload.operation === 'get_profile') {
        return reply({ athlete_id: payload.athlete_id, guardians: [], health_context: null, initial_baselines: [] })
      }
      if (payload.operation === 'upsert_guardian') {
        assert.ok(payload.full_name && payload.phone)
        assert(['mother', 'father', 'legal_guardian', 'other'].includes(payload.relationship))
        return reply({ guardian: { id: payload.id ?? crypto.randomUUID(), ...payload } })
      }
      if (payload.operation === 'record_initial_baseline') {
        assert(['speed', 'power', 'agility', 'endurance', 'strength', 'mobility', 'anthropometry'].includes(payload.category))
        assert(['manual_stopwatch', 'timing_gate', 'tape_measure', 'force_plate', 'jump_mat', 'optical_sensor', 'other'].includes(payload.method))
        return reply({ baseline: { id: crypto.randomUUID(), ...payload } })
      }
      return reply({ ok: true, operation: payload.operation })
    }
    if(pathname==='/rest/v1/rpc/identity_resolution_command'){
      rpcCalls.identity_resolution_command++
      const { payload } = request.postDataJSON()
      assert(['list_cases', 'register_with_dedup', 'record_provisional_attempt', 'resolve_link_existing', 'resolve_confirm_new', 'dispute_case', 'approve_merge'].includes(payload.operation))
      assertMatchesRpcBoundary('identity_resolution_command', payload)
      recordedCalls.push({ rpc: 'identity_resolution_command', payload })
      if (payload.operation === 'register_with_dedup') {
        assert(!('photo_declined' in payload) && !('exception_method' in payload), 'register_with_dedup forbids legacy photo_declined/exception_method keys')
        const hasPhoto = typeof payload.photo_ref === 'string' && payload.photo_ref.trim().length > 0
        const hasExc = payload.photo_exception === true && typeof payload.photo_exception_reason === 'string' && payload.photo_exception_reason.trim().length > 0
        assert(hasPhoto || hasExc, 'register_with_dedup requires photo_ref or photo_exception + photo_exception_reason')
        const newAthleteId = crypto.randomUUID()
        const newEnrId = crypto.randomUUID()
        const newCaseId = crypto.randomUUID()
        const fullName = `${payload.given_name ?? ''} ${payload.father_name ?? ''} ${payload.grandfather_name ?? ''}`.trim()
        registeredAthletes.set(newAthleteId, fullName)
        activeIdentityCases.set(newCaseId, {
          case_id: newCaseId,
          organization_id: payload.organization_id,
          organization_name: 'Gym B',
          provisional_athlete_id: newAthleteId,
          provisional_name: fullName,
          cross_organization: false,
          status: 'pending_review',
          decision_reason: '',
          provisional_attempts: 0,
        })
        // Live SQL list_roster omits case_id; keep mockOrgRoster faithful to SQL so list_cases hydrates case_id after reload
        mockOrgRoster.unshift({
          organization_id: payload.organization_id,
          athlete_id: newAthleteId,
          enrolment_id: newEnrId,
          ams_number: null,
          given_name: payload.given_name,
          father_name: payload.father_name,
          grandfather_name: payload.grandfather_name,
          date_of_birth: payload.date_of_birth,
          status: 'provisional',
          is_provisional: true,
          identity_status: 'pending_review',
        })
        return reply({ ok: true, operation: payload.operation, athlete_id: newAthleteId, enrolment_id: newEnrId, case_id: newCaseId, identity_status: 'pending_review' })
      }
      if (payload.operation === 'record_provisional_attempt') {
        assert.match(String(payload.enrolment_id), UUID_RE, 'record_provisional_attempt requires enrolment_id UUID')
        assert(typeof payload.metric_code === 'string' && payload.metric_code.trim().length > 0, 'record_provisional_attempt requires metric_code')
        assert(typeof payload.measured_value === 'number' && Number.isFinite(payload.measured_value), 'record_provisional_attempt requires numeric measured_value')
        return reply({ attempt_id: crypto.randomUUID(), status: 'pending' })
      }
      if (payload.operation === 'list_cases') {
        // Mirror SQL 20261213005300:133-134 exactly:
        // Org callers receive ALL org cases (including resolved linked_existing / confirmed_new);
        // SysAdmin callers (organization_id omitted) receive disputed, cross_organization, or pending_review cases.
        if (payload.organization_id) {
          const orgCases = [...activeIdentityCases.values()].filter(c => c.organization_id === payload.organization_id)
          return reply({ cases: orgCases, merges: [] })
        }
        const sysCases = [...activeIdentityCases.values()].filter(c =>
          c.status === 'disputed' || c.cross_organization === true || c.status === 'pending_review'
        )
        return reply({ cases: sysCases, merges: [] })
      }
      if (payload.operation === 'dispute_case') {
        const existingCase = activeIdentityCases.get(payload.case_id)
        assert(existingCase, `dispute_case must pass an authoritative case_id, got ${payload.case_id}`)
        assert(typeof payload.reason === 'string' && payload.reason.trim().length > 0, 'dispute_case requires non-blank reason')
        existingCase.status = 'disputed'
        existingCase.decision_reason = payload.reason
        return reply({ case_id: existingCase.case_id, status: 'disputed' })
      }
      if (payload.operation === 'resolve_link_existing') {
        const existingCase = activeIdentityCases.get(payload.case_id)
        assert(existingCase, `resolve_link_existing must pass an authoritative case_id, got ${payload.case_id}`)
        assert(typeof payload.reason === 'string' && payload.reason.trim().length > 0, 'resolve_link_existing requires non-blank reason')
        existingCase.status = 'linked_existing'
        existingCase.decision_reason = payload.reason
        return reply({ case_id: existingCase.case_id, status: 'linked_existing', resolved_athlete_id: existingCase.provisional_athlete_id, ams_number: 'AMS-2026-0101' })
      }
      if (payload.operation === 'resolve_confirm_new') {
        const existingCase = activeIdentityCases.get(payload.case_id)
        if (existingCase) existingCase.status = 'confirmed_new'
        return reply({ case_id: payload.case_id, status: 'confirmed_new' })
      }
      return reply({ ok: true, operation: payload.operation, athlete_id: crypto.randomUUID() })
    }
    if(pathname==='/rest/v1/rpc/consent_evidence_command'){
      rpcCalls.consent_evidence_command++
      const { payload } = request.postDataJSON()
      assert.match(payload.organization_id, /^[a-f0-9-]{36}$/)
      assert(['list_consents', 'get_athlete_consents', 'record_consent', 'check_consent', 'register_evidence', 'request_photo_replacement', 'approve_photo_replacement', 'place_evidence_hold', 'verify_and_purge_id'].includes(payload.operation))
      assertMatchesRpcBoundary('consent_evidence_command', payload)
      recordedCalls.push({ rpc: 'consent_evidence_command', payload })
      if (payload.operation === 'record_consent' && failNextRecordConsent) {
        failNextRecordConsent = false
        return reply({ code: 'PT403', message: 'forbidden' }, 403)
      }
      if (payload.operation === 'list_consents' || payload.operation === 'get_athlete_consents') {
        return reply({
          consents: mockConsentHistoryOverride ?? [],
          photo_replacements: [],
          // Matches SQL 000400:1442 canonical column name `evidence_id`
          evidence_files: mockEvidenceFilesOverride ?? [{ evidence_id: '80000000-0000-4000-8000-000000000501', evidence_kind: 'profile_photo', is_current: true }],
        })
      }
      if (payload.operation === 'register_evidence') {
        if (failNextRegisterEvidence) {
          failNextRegisterEvidence = false
          return reply({ code: 'PT422', message: 'media_reference_invalid' }, 422)
        }
        return reply({ evidence_file_id: crypto.randomUUID(), evidence_kind: payload.evidence_kind })
      }
      if (payload.operation === 'request_photo_replacement') {
        return reply({ replacement_id: crypto.randomUUID(), status: 'pending' })
      }
      if (payload.operation === 'approve_photo_replacement') {
        return reply({ replacement_id: payload.replacement_id, status: 'approved', new_file_id: crypto.randomUUID() })
      }
      if (payload.operation === 'place_evidence_hold') {
        return reply({ evidence_file_id: payload.evidence_file_id, hold_active: true })
      }
      if (payload.operation === 'record_consent') {
        if (payload.purpose === 'assessment' && payload.status === 'granted') {
          const ath = mockOrgRoster.find(a => a.athlete_id === payload.athlete_id)
          if (ath) ath.assessment_consent_active = true
        }
        return reply({ consent_id: crypto.randomUUID(), purpose: payload.purpose, status: payload.status, assessment_allowed: payload.status === 'granted' })
      }
      return reply({ ok: true, operation: payload.operation })
    }
    if(pathname==='/rest/v1/rpc/transfer_command'){
      rpcCalls.transfer_command++
      const { payload } = request.postDataJSON()
      assert(['list_transfers', 'list_archived_athletes', 'request_transfer', 'approve_transfer', 'dispute_transfer', 'get_authorized_history', 'list_escalations'].includes(payload.operation))
      if (payload.organization_id !== undefined) {
        assert.match(payload.organization_id, /^[a-f0-9-]{36}$/)
      }
      if (payload.operation === 'dispute_transfer') {
        assert(typeof payload.reason === 'string' && payload.reason.trim().length > 0, 'dispute_transfer requires non-blank reason')
      }
      assertMatchesRpcBoundary('transfer_command', payload)
      recordedCalls.push({ rpc: 'transfer_command', payload })
      if (payload.operation === 'list_transfers') return reply({ transfer_response_hours: 72, transfers: [] })
      if (payload.operation === 'list_archived_athletes') {
        if (failArchivedAthletes) {
          failArchivedAthletes = false
          return reply({ code: 'PT403', message: 'forbidden' }, 403)
        }
        return reply({ athletes: [] })
      }
      if (payload.operation === 'get_authorized_history') {
        if (failAuthorizedHistory) {
          failAuthorizedHistory = false
          return reply({ code: 'PT403', message: 'forbidden' }, 403)
        }
        return reply({
          results: [
            { result_id: '70000000-0000-4000-8000-000000000601', source_organization_id: '20000000-0000-4000-8000-000000000501', assessment_date: '2026-01-18', verified_date: '2026-04-04', protocol_code: '20m Sprint', metric_code: 'time_s', measured_value: 3.35, unit: 's', source: 'Former Academy', method: 'Electronic gate', comparable: true, post_transfer: false },
            { result_id: '70000000-0000-4000-8000-000000000602', source_organization_id: '20000000-0000-4000-8000-000000000501', assessment_date: '2026-02-12', verified_date: '2026-02-14', protocol_code: 'Standing Broad Jump', metric_code: 'distance_m', measured_value: 2.10, unit: 'm', source: 'Former Academy', method: 'Manual tape (incompatible)', comparable: false, post_transfer: false },
            { result_id: '70000000-0000-4000-8000-000000000603', source_organization_id: '20000000-0000-4000-8000-000000000501', assessment_date: '2026-04-12', verified_date: '2026-04-13', protocol_code: '20m Sprint', metric_code: 'time_s', measured_value: 3.29, unit: 's', source: 'Former Academy', method: 'Electronic gate', comparable: true, post_transfer: true },
          ]
        })
      }
      if (payload.operation === 'list_escalations') {
        if (failListEscalations) {
          return reply({ code: 'PT403', message: 'mfa_required' }, 403)
        }
        return reply({ escalations: [{ transfer_id: '80000000-0000-4000-8000-000000000505', athlete_label: 'AMS-2026-0101', from_org: 'Bole Academy', to_org: 'Yeka FC', hours_pending: 78, state: 'overdue_72h', reason: 'Awaiting release confirmation' }] })
      }
      if (payload.operation === 'dispute_transfer') {
        return reply({ transfer_id: payload.transfer_id, status: 'disputed' })
      }
      if (payload.operation === 'approve_transfer') {
        return reply({ transfer_id: payload.transfer_id, status: 'approved' })
      }
      return reply({ ok: true, operation: payload.operation, transfer_id: crypto.randomUUID(), status: 'pending', deadline_at: '2026-12-31T23:59:59Z' })
    }
    if(pathname==='/rest/v1/rpc/system_outlook_command'){
      rpcCalls.system_outlook_command++
      const { p_action, p_payload } = request.postDataJSON()
      if (p_payload?.programme_id) {
        leadCalls.push([p_action, p_payload.programme_id])
        if (['talent_quadrant', 'talent_shortlist', 'athlete_zscore_profile'].includes(p_action)) cp6TalentCalls++
      }
      assert(['executive_kpis', 'benchmark_ranking', 'paired_dumbbell', 'coverage_funnel', 'talent_quadrant', 'athlete_zscore_profile', 'talent_shortlist', 'enrolled_organizations'].includes(p_action))
      if (p_action === 'enrolled_organizations') {
        const programmes = [{programme_id:p_payload.programme_id, name:'Assigned programme'}]
        if (emptyEnrolment) return reply({programmes, rows:[]})
        return reply({
          programmes,
          rows: [
            { organization_id: '44444444-4444-4444-4444-444444444444', organization_name: 'Bole Youth Academy', district: 'Bole', branch_count: 2, n_eligible: 30, n_baseline: 28, n_retested: 24, baseline_pct: 93, retest_pct: 80, last_assessment_at: new Date().toISOString(), status: 'on_track' },
            { organization_id: '55555555-5555-5555-5555-555555555555', organization_name: 'Yeka FC', district: 'Yeka', branch_count: 1, n_eligible: 20, n_baseline: 8, n_retested: 2, baseline_pct: 40, retest_pct: 10, last_assessment_at: null, status: 'behind' }
          ]
        })
      }
      if (p_action === 'executive_kpis') {
        return reply({
          kpis: [
            { id: 'athletes', label: 'Active Athletes', value: 142, delta: '+12%', sparkline: [98, 110, 124, 142] },
            { id: 'tested', label: 'Assessed This Cycle', value: 118, delta: '+8%', sparkline: [72, 88, 102, 118] },
            { id: 'retest', label: 'Paired Retest Coverage', value: '81%', sparkline: [65, 70, 76, 81] },
            { id: 'orgs', label: p_payload?.organization_id ? 'Active Branches' : 'Active Organizations', value: 6, sparkline: [4, 5, 5, 6] }
          ],
          activity_trend: [{ month: 'Jan', count: 32 }, { month: 'Feb', count: 48 }, { month: 'Mar', count: 64 }],
          action_queue: [{ id: 'q1', kind: 'transfer_escalation', label: 'Overdue >72h transfers', count: 1 }]
        })
      }
      if (p_action === 'benchmark_ranking') {
        if (emptyOutlook) return reply({ benchmark_median: null, unit: 's', direction: 'lower_better', method_label: 'timing_gate', rows: [] })
        return reply({
          benchmark_median: 3.38, unit: 's', direction: 'lower_better', method_label: 'timing_gate',
          rows: [
            { group_id: 'g1', group_label: 'Bole', value: 3.34, n_tested: 28, suppressed: false, low_sample: false },
            { group_id: 'g2', group_label: 'Small Cohort', value: null, n_tested: 6, suppressed: true, low_sample: true }
          ]
        })
      }
      if (p_action === 'paired_dumbbell') {
        if (emptyOutlook) return reply({ unit: 's', direction: 'lower_better', method_label: 'timing_gate', rows: [] })
        return reply({
          unit: 's', direction: 'lower_better', method_label: 'timing_gate',
          rows: [{ group_id: 'g1', group_label: 'Bole', baseline_median: 3.48, retest_median: 3.34, delta: -0.14, n_paired: 24, suppressed: false }]
        })
      }
      if (p_action === 'coverage_funnel') {
        if (emptyOutlook) return reply({ rows: [] })
        return reply({
          rows: [{ group_id: 'g1', group_label: 'Bole', n_registered: 30, n_baseline: 28, n_retested: 24, baseline_pct: 93, retest_pct: 80, suppressed: false }]
        })
      }
      if (p_action === 'talent_quadrant') {
        const revealed = Boolean(p_payload?.reveal_names)
        return reply({
          unit: 's', direction: 'lower_better', method_label: 'Timing gate', median_x_zscore: 0, median_y_delta: -0.1,
          points: [{ athlete_id: '11111111-1111-1111-1111-111111111111', display_name: revealed ? 'Samuel Tadesse' : 'ATH-0412', district: 'Bole', age_band: 'U16', birth_quarter: 'Q3', x_zscore: 1.45, y_delta: -0.18, raw_baseline: 3.48, raw_latest: 3.30, quadrant: 'high_improver' }]
        })
      }
      if (p_action === 'talent_shortlist') {
        const revealed = Boolean(p_payload?.reveal_names)
        return reply({
          total_count: 1, unit: 's', direction: 'lower_better', method_label: 'Timing gate',
          rows: [{ athlete_id: '11111111-1111-1111-1111-111111111111', display_name: revealed ? 'Samuel Tadesse' : 'ATH-0412', district: 'Bole', age_band: 'U16', birth_quarter: 'Q3', raw_value: 3.30, unit: 's', z_score: 1.45, delta: -0.18, method_label: 'Timing gate' }]
        })
      }
      if (p_action === 'athlete_zscore_profile') {
        return reply({
          athlete: { athlete_id: p_payload.athlete_id },
          metrics: [{ protocol_id: 'p1', metric_name: '20m Sprint', domain: 'Speed', raw_value: 3.30, unit: 's', direction: 'lower_better', z_score: 1.45, percentile: 92, method_label: 'Timing gate' }]
        })
      }
      return reply({ ok: true })
    }
    if(pathname==='/rest/v1/rpc/platform_user_command'){
      rpcCalls.platform_user_command++
      const { p_action } = request.postDataJSON()
      assert(['list_users', 'grant_platform_role', 'revoke_platform_role', 'list_programmes_and_leads', 'assign_programme_lead', 'remove_programme_lead'].includes(p_action))
      if (p_action === 'list_users') {
        return reply({ users: [{ user_id: '22222222-2222-2222-2222-222222222222', email: 'lead@corefit.et', display_name: 'Dawit Girma', organization_name: 'Core Fit Platform', roles: ['programme_lead'], mfa_enabled: true, active: true }] })
      }
      const programme_id = '33333333-3333-4333-8333-333333333333'
      const user_id = '22222222-2222-4222-8222-222222222222'
      const assignment_id = '55555555-5555-4555-8555-555555555555'
      const role = 'programme_lead'
      const {p_payload} = request.postDataJSON()
      if (p_action === 'list_programmes_and_leads') {
        return reply({ programmes: [{ programme_id, active:true, name:'Addis Ababa Youth Football', enrolled_organizations:6,
          leads: assignedLead ? [{ assignment_id, user_id, email:'lead@example.test', display_name:'Assigned Lead' }] : [] }] })
      }
      if (p_action === 'assign_programme_lead') {
        assert.deepEqual(p_payload,{programme_id,email:'lead@example.test'})
        assignedLead = true
        return reply({programme_id,user_id,assignment_id,role,granted:true})
      }
      if (p_action === 'remove_programme_lead') {
        assert.deepEqual(p_payload,{programme_id,user_id})
        assignedLead = false
        return reply({programme_id,user_id,role,revoked:true})
      }
      assert.notEqual(p_payload.role,role)
      return reply({ ok: true })
    }
    if(pathname==='/rest/v1/rpc/audit_log_command'){
      rpcCalls.audit_log_command++
      const { p_action } = request.postDataJSON()
      assert(['list_events', 'summary_pulse'].includes(p_action))
      if (p_action === 'summary_pulse') return reply({ count_24h: 7, count_7d: 42 })
      return reply({ events: [{ id: 'ev-1', occurred_at: new Date().toISOString(), action: 'reveal_talent_names', actor_label: 'System Admin', severity: 'privileged', summary: 'Audited AAL2 reveal for U16 shortlist' }] })
    }
    if(pathname==='/rest/v1/rpc/system_health_command'){
      rpcCalls.system_health_command++
      return reply({
        rls_coverage_pct: 100,
        latest_migration: '20261213004200',
        notification_queue_pending: 0,
        staff_2fa_adoption_pct: 92,
        latency_ms_series: [42, 38, 45, 36],
        error_rate_series: [0.1, 0.0, 0.0, 0.0],
        recent_privileged_events: [{ id: 'ev-1', action: 'grant_platform_role', occurred_at: new Date().toISOString(), summary: 'Granted Programme Lead' }]
      })
    }
    if(pathname==='/rest/v1/rpc/roster_import_command'){
      rpcCalls.roster_import_command++
      const { payload } = request.postDataJSON()
      assert.match(payload.organization_id, /^[a-f0-9-]{36}$/)
      assert(['list_batches', 'stage_batch', 'confirm_ready_rows', 'correct_row'].includes(payload.operation))
      assertMatchesRpcBoundary('roster_import_command', payload)
      recordedCalls.push({ rpc: 'roster_import_command', payload })
      if (payload.operation === 'list_batches') {
        return reply({
          batches: restoreBatchRows.length
            ? [{ batch_id: '80000000-0000-4000-8000-000000000504', counts: { ready: restoreBatchRows.filter(r => r.validation_status === 'ready').length }, rows: restoreBatchRows }]
            : []
        })
      }
      if (payload.operation === 'correct_row') {
        const target = restoreBatchRows.find(r => r.row_id === payload.row_id)
        if (target) {
          if (payload.photo_ref !== undefined) target.photo_ref = payload.photo_ref
          if (payload.photo_exception !== undefined) target.photo_exception = payload.photo_exception
          if (payload.consent_recorded !== undefined) target.consent_recorded = payload.consent_recorded
          const ready = Boolean(target.consent_recorded && (target.photo_ref || target.photo_exception))
          target.validation_status = ready ? 'ready' : 'incomplete'
          target.validation_reason = ready ? null : 'missing_consent_or_photo'
          return reply({ row_id: target.row_id, validation_status: target.validation_status, validation_reason: target.validation_reason })
        }
        return reply({ row_id: payload.row_id, validation_status: 'ready', validation_reason: null })
      }
      if (payload.operation === 'stage_batch') {
        const batchId = crypto.randomUUID()
        // Mirror SQL 001900:110 strictly — rows without consent_recorded=true AND (photo_ref or photo_exception) are classified incomplete.
        const staged = payload.rows.map((r, idx) => {
          const hasPhoto = (typeof r.photo_ref === 'string' && r.photo_ref.trim().length > 0) || r.photo_exception === true
          const ready = r.consent_recorded === true && hasPhoto
          return {
            row_id: crypto.randomUUID(),
            row_number: idx + 1,
            ...r,
            validation_status: ready ? 'ready' : 'incomplete',
            validation_reason: ready ? null : 'missing_consent_or_photo',
          }
        })
        stagedBatches.set(batchId, { organization_id: payload.organization_id, rows: staged })
        const readyCnt = staged.filter(r => r.validation_status === 'ready').length
        const incCnt = staged.filter(r => r.validation_status === 'incomplete').length
        return reply({
          ok: true,
          batch_id: batchId,
          counts: { ready: readyCnt, invalid: 0, incomplete: incCnt, possible_match: 0, confirmed: 0 }
        })
      }
      if (payload.operation === 'confirm_ready_rows') {
        const batch = stagedBatches.get(payload.batch_id) ?? (
          payload.batch_id === '80000000-0000-4000-8000-000000000504' && restoreBatchRows.length
            ? { organization_id: payload.organization_id, rows: restoreBatchRows }
            : null
        )
        const readyRows = batch ? batch.rows.filter(r => r.validation_status === 'ready') : []
        const confirmSlice = (mockPartialConfirmNext && readyRows.length > 1) ? readyRows.slice(0, 1) : readyRows
        const skippedRows = (mockPartialConfirmNext && readyRows.length > 1) ? readyRows.slice(1) : []
        if (mockPartialConfirmNext) mockPartialConfirmNext = false
        for (const row of confirmSlice) {
          row.validation_status = 'confirmed'
          const aid = crypto.randomUUID()
          const eid = crypto.randomUUID()
          mockOrgRoster.unshift({
            organization_id: batch.organization_id,
            athlete_id: aid,
            enrolment_id: eid,
            ams_number: `AMS-2026-${String(3000 + mockOrgRoster.length + 1).slice(-4)}`,
            given_name: row.given_name,
            father_name: row.father_name,
            grandfather_name: row.grandfather_name,
            date_of_birth: row.date_of_birth,
            primary_branch_name: row.branch_name ?? 'Bole',
            photo_ref: row.photo_ref ?? null,
            status: 'active',
            identity_status: 'unverified',
            assessment_consent_active: true,
          })
        }
        if (skippedRows.length > 0) {
          // Mirror live SQL list_batches row shape (omitting photo_ref & consent_recorded) for reloaded partial batch state
          restoreBatchRows = batch.rows.map(r => ({
            row_id: r.row_id,
            row_number: r.row_number,
            given_name: r.given_name,
            father_name: r.father_name,
            grandfather_name: r.grandfather_name,
            date_of_birth: r.date_of_birth,
            branch_id: r.branch_id ?? null,
            team_id: r.team_id ?? null,
            validation_status: r.validation_status,
            validation_reason: r.validation_status === 'confirmed' ? null : 'requires_recheck',
          }))
        }
        const skippedCount = (batch ? batch.rows.length : 0) - confirmSlice.length
        return reply({ batch_id: payload.batch_id, confirmed_count: confirmSlice.length, skipped_count: skippedCount, replayed: false })
      }
      return reply({ ok: true, operation: payload.operation, batch_id: crypto.randomUUID() })
    }
    if(pathname==='/rest/v1/rpc/historical_import_command'){
      rpcCalls.historical_import_command++
      const { payload } = request.postDataJSON()
      assert.match(payload.organization_id, /^[a-f0-9-]{36}$/)
      assert(['list_batches', 'stage_batch', 'approve_ready_rows', 'request_reversal', 'approve_reversal'].includes(payload.operation))
      if (payload.operation === 'list_batches') return reply({ batches: [], reversals: [] })
      return reply({ ok: true, operation: payload.operation, batch_id: crypto.randomUUID() })
    }
    if(pathname==='/rest/v1/rpc/protocol_library_command'){
      rpcCalls.protocol_library_command++
      const { payload } = request.postDataJSON()
      if (payload.operation === 'list_catalogue' && !('organization_id' in payload)) {
        assert.deepEqual(payload, { operation: 'list_catalogue' })
        if (catalogueState === 'empty') return reply({ versions: [] })
        if (catalogueState === 'selection') return reply({code:'PT422',message:'programme_selection_required'},422)
        if (catalogueState === 'denied') return reply({ message: 'forbidden' }, 403)
        if (catalogueState === 'failed') return reply({ message: 'unavailable' }, 500)
        if (catalogueState === 'suppressed') return reply({ suppressed: true })
        if (catalogueState === 'pending') await new Promise(resolve => { releaseCatalogue = resolve })
        return reply({versions:sharedVersions.map(({definition,...v})=>({...v,name_en:definition.name_en,name_am:definition.name_am}))})
      }
      if (!('organization_id' in payload)) {
        const {operation,version_id,definition} = payload
        sharedOps.push(operation)
        assert(!('programme_id' in payload))
        if (operation === 'list_templates') return reply({templates:[{template_key:'sprint',source_revision:'research',definition:sampleTest}]})
        if (failShared) return reply({message:'validation_failed'},422)
        const saved = sharedVersions.find(v => v.version_id === version_id)
        if (operation === 'create_shared_draft' || operation === 'new_version') {
          if (operation === 'new_version') assert.equal(saved.status,'published')
          const row = {scope:'shared',version_id:crypto.randomUUID(),protocol_id:saved?.protocol_id ?? crypto.randomUUID(),
            status:'draft',draft_revision:1,version_number:(saved?.version_number ?? 0)+1,definition:definition ?? saved.definition,
            template_key:payload.template_key ?? saved?.template_key ?? null,reporting_designated:false,
            approval_reference:null,approval_authority:null,approval_date:null}
          assert(!('mandatory' in row.definition))
          sharedVersions.push(row)
          return reply(row)
        }
        assert(saved)
        if (operation === 'get_version') return reply(saved)
        if (operation === 'publish_version' && saved.status === 'published') return reply(saved)
        assert.equal(saved.status,'draft')
        if (payload.expected_revision !== saved.draft_revision) return reply({code:'PT409',message:'draft_changed'},409)
        if (operation === 'edit_draft') {
          saved.definition = definition
          saved.draft_revision++
        }
        else {
          assert.equal(operation,'publish_version')
          const {approval_reference,approval_date,approval_authority} = payload
          assert(approval_reference && approval_date && approval_authority)
          Object.assign(saved,{approval_reference,approval_date,approval_authority,status:'published'})
          if (losePublicationReceipt) return reply({message:'receipt_unavailable'},500)
        }
        return reply(saved)
      }
      assert.match(payload.organization_id, /^[a-f0-9-]{36}$/)
      assert(['list_catalogue', 'create_local_draft', 'duplicate_shared_to_local', 'publish_version', 'new_version'].includes(payload.operation))
      const orgSharedCatalogue = [
        {
          version_id: 'proto-20m',
          protocol_id: 'proto-20m',
          version_number: 1,
          scope: 'shared',
          status: 'published',
          reporting_designated: true,
          name_en: '20m Linear Sprint',
          name_am: '20ሜ ሩጫ',
          category: 'Speed',
          apparatus: 'Electronic timing gates',
          eligibility: 'U14, U16, U18',
          measurement_method: 'Electronic gate (10m & 20m splits)',
          unit: 's',
          scoring_rule: 'best_overall',
          instructions_en: 'Two-point standing start 0.5m behind start gate. Two attempts with 3 min rest.',
        },
        {
          version_id: 'proto-sbj',
          protocol_id: 'proto-sbj',
          version_number: 1,
          scope: 'shared',
          status: 'published',
          reporting_designated: false,
          name_en: 'Standing Broad Jump',
          name_am: 'ስታንዲንግ ብሮድ ጃምፕ',
          category: 'Power',
          apparatus: 'Measuring mat',
          eligibility: 'U14, U16, U18',
          measurement_method: 'Two-foot takeoff, heel-to-line',
          unit: 'm',
          scoring_rule: 'best_overall',
          instructions_en: 'Measure from takeoff line to nearest heel contact. Three valid attempts.',
        },
        ...sharedVersions.filter(v => v.status === 'published').map(({ definition, ...v }) => ({
          ...v,
          name_en: definition.name_en,
          name_am: definition.name_am,
          category: definition.category,
        })),
      ]
      if (payload.operation === 'list_catalogue') {
        return reply({
          ok: true,
          operation: payload.operation,
          versions: [...orgSharedCatalogue, ...orgLocalProtocols]
        })
      }
      if (payload.operation === 'duplicate_shared_to_local') {
        const src = orgSharedCatalogue.find(v => v.version_id === payload.source_version_id || v.protocol_id === payload.source_protocol_id)
        const id = crypto.randomUUID()
        orgLocalProtocols.unshift({
          version_id: id,
          protocol_id: id,
          version_number: 1,
          scope: 'local',
          status: 'draft',
          name_en: `${src?.name_en ?? 'Protocol'} (Local copy)`,
          category: src?.category ?? 'Speed',
          apparatus: src?.apparatus ?? 'Standard equipment',
          eligibility: src?.eligibility ?? 'U14, U16, U18',
          measurement_method: src?.measurement_method ?? 'Standard method',
          unit: src?.unit ?? 's',
          scoring_rule: src?.scoring_rule ?? 'best_overall',
        })
        return reply({ ok: true, version_id: id })
      }
      if (payload.operation === 'create_local_draft') {
        const id = crypto.randomUUID()
        orgLocalProtocols.unshift({
          version_id: id,
          protocol_id: id,
          version_number: 1,
          scope: 'local',
          status: 'draft',
          name_en: payload.name,
          category: payload.category ?? 'Speed',
          apparatus: payload.equipment ?? 'Standard equipment',
          eligibility: 'U16, U18',
          measurement_method: 'Organization local standard',
          unit: payload.unit ?? 's',
          scoring_rule: 'best_overall',
        })
        return reply({ ok: true, version_id: id })
      }
      if (payload.operation === 'publish_version') {
        const targetLocal = orgLocalProtocols.find(v => v.version_id === payload.version_id || v.version_id === payload.protocol_id)
        if (targetLocal) targetLocal.status = 'published'
        return reply({ ok: true, version_id: payload.version_id ?? payload.protocol_id })
      }
      if (payload.operation === 'new_version') {
        const targetLocal = orgLocalProtocols.find(v => v.version_id === payload.version_id || v.protocol_id === payload.protocol_id)
        const id = crypto.randomUUID()
        if (targetLocal) {
          orgLocalProtocols.unshift({
            ...targetLocal,
            version_id: id,
            version_number: targetLocal.version_number + 1,
            status: 'draft',
          })
        }
        return reply({ ok: true, version_id: id })
      }
      return reply({ ok: true, operation: payload.operation })
    }
    if(pathname==='/rest/v1/rpc/assessment_scoring_command'){
      rpcCalls.assessment_scoring_command++
      const { payload } = request.postDataJSON()
      assert.match(payload.organization_id, /^[a-f0-9-]{36}$/)
      assert(['list_sessions', 'get_session', 'open_session', 'record_attempt', 'score_session', 'correct_attempt_and_rescore'].includes(payload.operation))
      if (payload.operation === 'list_sessions') return reply({ sessions: [] })
      return reply({ ok: true, operation: payload.operation })
    }
    if(pathname==='/rest/v1/rpc/protocol_validation_command'){
      rpcCalls.protocol_validation_command++
      const { payload } = request.postDataJSON()
      assert.match(payload.organization_id, /^[a-f0-9-]{36}$/)
      assert(['list_validations', 'list_exceptions', 'evaluate_session', 'review_outlier_exception'].includes(payload.operation))
      if (payload.operation === 'list_validations' || payload.operation === 'list_exceptions') {
        return reply({
          validations: [
            { validation_id: 'v1', athlete_name: 'Samuel Tadesse Girma', reading: '3.38 s', actual_method: 'Electronic gate', distance: '20m', validity_status: 'valid', method_compatible: true },
            { validation_id: 'v2', athlete_name: 'Abebe Tilahun Kebede', reading: '2.74 s', actual_method: 'Electronic gate', distance: '20m', validity_status: 'suspicious_pending', method_compatible: true },
            { validation_id: 'v3', athlete_name: 'Meron Kebede Tesfaye', reading: '3.40 s', actual_method: 'Handheld stopwatch', distance: '20m', validity_status: 'valid', method_compatible: false },
            { validation_id: 'v4', athlete_name: 'Yonas Alemu Desta', reading: '2.61 s', actual_method: 'Electronic gate', distance: '15m', validity_status: 'protocol_deviation', material_deviation: true, method_compatible: true },
            { validation_id: 'v5', athlete_name: 'Dawit Bekele Tadesse', reading: '0.42 s', actual_method: 'Electronic gate', distance: '20m', validity_status: 'invalid', method_compatible: true },
            { validation_id: 'v6', athlete_name: 'Hanna Girma Alemu', reading: '1.90 s (10m only)', actual_method: 'Electronic gate', distance: '20m', validity_status: 'incomplete', method_compatible: true },
          ]
        })
      }
      return reply({ ok: true, operation: payload.operation })
    }
    if(pathname==='/rest/v1/rpc/programme_cycle_command'){
      rpcCalls.programme_cycle_command++
      const { payload } = request.postDataJSON()
      if (payload.operation === 'list_org_cycles') {
        assert.match(payload.organization_id, /^[a-f0-9-]{36}$/)
        if (denyCycleProgramme) return reply({ code: 'PT403', message: 'forbidden' }, 403)
        const matching = assessmentCycles.filter(c =>
          c.status === 'active' && c.organizations.some(o => o.organization_id === payload.organization_id)
        )
        return reply({ organization_id: payload.organization_id, cycles: matching })
      }
      if (payload.operation === 'get_org_cycle') {
        assert.match(payload.organization_id, /^[a-f0-9-]{36}$/)
        assert.match(payload.cycle_id, /^[a-f0-9-]{36}$/)
        if (denyCycleProgramme) return reply({ code: 'PT403', message: 'forbidden' }, 403)
        const found = assessmentCycles.find(c =>
          c.cycle_id === payload.cycle_id &&
          c.status === 'active' &&
          c.organizations.some(o => o.organization_id === payload.organization_id)
        )
        if (!found) return reply({ code: 'PT403', message: 'forbidden' }, 403)
        return reply(found)
      }
      assert.match(payload.programme_id, /^[a-f0-9-]{36}$/)
      if (denyCycleProgramme) return reply({ code: 'PT403', message: 'forbidden' }, 403)
      const orgCatalog = [
        { organization_id: '44444444-4444-4444-4444-444444444444', organization_name: 'Bole Youth Academy' },
        { organization_id: '55555555-5555-5555-5555-555555555555', organization_name: 'Yeka FC' },
      ]
      const buildRequirements = (reqs = []) => {
        const published = sharedVersions.filter(v => v.scope === 'shared' && v.status === 'published')
        const seen = new Set()
        const out = []
        for (const r of reqs) {
          if (seen.has(r.protocol_version_id)) return { error: 'duplicate_requirement' }
          seen.add(r.protocol_version_id)
          const v = published.find(item => item.version_id === r.protocol_version_id)
          if (!v) return { error: 'approved_shared_version_required' }
          out.push({
            protocol_id: v.protocol_id,
            protocol_version_id: v.version_id,
            version_number: v.version_number,
            name_en: v.definition.name_en,
            name_am: v.definition.name_am,
            category: v.definition.category,
            is_required: Boolean(r.is_required),
            approval_reference: v.approval_reference,
            approval_authority: v.approval_authority,
            approval_date: v.approval_date,
          })
        }
        return { requirements: out }
      }
      if (payload.operation === 'list_cycles') {
        return reply({ programme_id: payload.programme_id, cycles: assessmentCycles.filter(c => c.programme_id === payload.programme_id) })
      }
      if (payload.operation === 'get_cycle') {
        const found = assessmentCycles.find(c => c.cycle_id === payload.cycle_id && c.programme_id === payload.programme_id)
        if (!found) return reply({ code: 'PT403', message: 'forbidden' }, 403)
        return reply(found)
      }
      if (payload.operation === 'create_cycle_draft') {
        if (!payload.title?.trim() || !payload.baseline_window?.starts_on || !payload.retest_window?.starts_on || payload.retest_window.starts_on <= payload.baseline_window.ends_on) {
          return reply({ code: 'PT422', message: 'invalid_window_dates' }, 422)
        }
        const built = buildRequirements(payload.requirements ?? [])
        if (built.error) return reply({ code: 'PT422', message: built.error }, 422)
        const organizations = (payload.organization_ids ?? []).map(id => orgCatalog.find(o => o.organization_id === id)).filter(Boolean)
        if (organizations.length !== (payload.organization_ids ?? []).length) {
          return reply({ code: 'PT422', message: 'organization_not_enrolled' }, 422)
        }
        const now = new Date().toISOString()
        const created = {
          cycle_id: crypto.randomUUID(),
          programme_id: payload.programme_id,
          title: payload.title.trim(),
          sport_code: payload.sport_code,
          age_groups: payload.age_groups,
          baseline_window: { window_id: null, starts_on: payload.baseline_window.starts_on, ends_on: payload.baseline_window.ends_on },
          retest_window: { window_id: null, starts_on: payload.retest_window.starts_on, ends_on: payload.retest_window.ends_on },
          organizations,
          requirements: built.requirements,
          status: 'draft',
          draft_revision: 1,
          activation_request_id: null,
          activated_at: null,
          created_at: now,
          updated_at: now,
        }
        assessmentCycles.unshift(created)
        return reply(created)
      }
      if (payload.operation === 'edit_cycle_draft') {
        const found = assessmentCycles.find(c => c.cycle_id === payload.cycle_id && c.programme_id === payload.programme_id)
        if (!found) return reply({ code: 'PT403', message: 'forbidden' }, 403)
        if (found.status !== 'draft') return reply({ code: 'PT409', message: 'cycle_already_active' }, 409)
        if (payload.expected_revision !== found.draft_revision) return reply({ code: 'PT409', message: 'draft_changed' }, 409)
        const built = buildRequirements(payload.requirements ?? [])
        if (built.error) return reply({ code: 'PT422', message: built.error }, 422)
        const organizations = (payload.organization_ids ?? []).map(id => orgCatalog.find(o => o.organization_id === id)).filter(Boolean)
        found.draft_revision++
        found.title = payload.title.trim()
        found.sport_code = payload.sport_code
        found.age_groups = payload.age_groups
        found.baseline_window = { window_id: null, starts_on: payload.baseline_window.starts_on, ends_on: payload.baseline_window.ends_on }
        found.retest_window = { window_id: null, starts_on: payload.retest_window.starts_on, ends_on: payload.retest_window.ends_on }
        found.organizations = organizations
        found.requirements = built.requirements
        found.updated_at = new Date().toISOString()
        return reply(found)
      }
      if (payload.operation === 'activate_cycle') {
        assert.match(payload.request_id, /^[a-f0-9-]{36}$/)
        if (activateRequestIds.has(payload.request_id)) return reply(activateRequestIds.get(payload.request_id))
        const found = assessmentCycles.find(c => c.cycle_id === payload.cycle_id && c.programme_id === payload.programme_id)
        if (!found) return reply({ code: 'PT403', message: 'forbidden' }, 403)
        if (found.status === 'active') return reply({ code: 'PT409', message: 'request_id_conflict' }, 409)
        if (payload.expected_revision !== found.draft_revision) return reply({ code: 'PT409', message: 'draft_changed' }, 409)
        if (!found.organizations.length) return reply({ code: 'PT422', message: 'organizations_required' }, 422)
        if (!found.requirements.length) return reply({ code: 'PT422', message: 'requirements_required' }, 422)
        found.status = 'active'
        found.baseline_window.window_id = crypto.randomUUID()
        found.retest_window.window_id = crypto.randomUUID()
        found.activation_request_id = payload.request_id
        found.activated_at = new Date().toISOString()
        activateRequestIds.set(payload.request_id, found)
        if (loseCycleActivation) return reply({ message: 'network_lost' }, 503)
        return reply(found)
      }
      return reply({ code: 'PT422', message: 'validation_failed' }, 422)
    }
    if(pathname==='/rest/v1/rpc/programme_window_command'){
      rpcCalls.programme_window_command++
      const { payload } = request.postDataJSON()
      assert.match(payload.organization_id, /^[a-f0-9-]{36}$/)
      assert(['list_releases', 'publish_announcement', 'check_window_completion'].includes(payload.operation))
      if (payload.operation === 'list_releases') {
        return reply({
          releases: [
            { announcement_id: 'rel-20m-v1', protocol_version_id: 'proto-20m', version: 1, title: '20m Linear Sprint · v1', is_required: true, change_summary: 'Designated baseline speed standard published for the 2026/27 reporting cycle.', required_equipment: 'Electronic timing gates', applies_to: 'U14, U16, U18', deadline_on: '2026-12-31' },
            { announcement_id: 'rel-sbj-v1', protocol_version_id: 'proto-sbj', version: 1, title: 'Standing Broad Jump · v1', is_required: false, change_summary: 'Standing broad jump is available in your assessment library. Review the setup and equipment before adding it to an event.', required_equipment: 'Measuring mat', applies_to: 'U14, U16, U18' },
          ]
        })
      }
      return reply({ ok: true, operation: payload.operation })
    }
    if(pathname==='/rest/v1/rpc/assessment_event_command'){
      rpcCalls.assessment_event_command++
      const { payload } = request.postDataJSON()
      assert.match(payload.organization_id, /^[a-f0-9-]{36}$/)
      assert(['list_events', 'get_event', 'create_event', 'pin_protocol', 'add_roster', 'set_attendance', 'save_station_entry', 'get_event_progress'].includes(payload.operation))
      if (payload.operation === 'list_events') {
        return reply({ events: orgEvents.filter(e => e.organization_id === payload.organization_id) })
      }
      if (payload.operation === 'get_event') {
        const found = orgEvents.find(e => e.event_id === payload.event_id)
        if (!found) return reply({ event_id: payload.event_id, stations: [], roster: [] })
        if (!includeServerFinalizationFixtures) {
          // Exact live SQL 20261229000300:181-228 get_event shape (no results, no late_reviews)
          const { late_reviews: _lr, results: _rs, ...sqlShape } = found
          return reply(sqlShape)
        }
        return reply(found)
      }
      if (payload.operation === 'create_event') {
        const id = crypto.randomUUID()
        orgEvents.unshift({
          event_id: id,
          organization_id: payload.organization_id,
          title: payload.title,
          mode: payload.mode,
          lead: payload.lead,
          cycle_id: payload.cycle_id ?? null,
          cycle_window_id: payload.cycle_window_id ?? null,
          roster: [
            { athlete_id: '40000000-0000-4000-8000-000000000501', enrolment_id: '50000000-0000-4000-8000-000000000501', result_id: '70000000-0000-4000-8000-000000000503', given_name: 'Samuel', father_name: 'Tadesse Girma', age_group: 'U17', consent_active: true, restriction_status: 'clear', attendance: 'present' },
            { athlete_id: '40000000-0000-4000-8000-000000000502', enrolment_id: '50000000-0000-4000-8000-000000000502', result_id: '70000000-0000-4000-8000-000000000513', given_name: 'Abebe', father_name: 'Tilahun Kebede', age_group: 'U17', consent_active: true, restriction_status: 'conditional', attendance: 'present', restriction: 'Conditional · Sprint cleared' },
            { athlete_id: '40000000-0000-4000-8000-000000000503', enrolment_id: '50000000-0000-4000-8000-000000000503', given_name: 'Meron', father_name: 'Kebede Tesfaye', age_group: 'U17', consent_active: true, restriction_status: 'restricted', attendance: 'present_deferred', restriction: 'Hamstring tightness — restricted' },
            { athlete_id: '40000000-0000-4000-8000-000000000504', enrolment_id: '50000000-0000-4000-8000-000000000504', given_name: 'Yonas', father_name: 'Alemu Desta', age_group: 'U19', consent_active: false, restriction_status: 'clear', attendance: 'absent', restriction: 'Assessment consent not active' },
          ],
          stations: [],
          late_reviews: [
            { late_review_id: '70000000-0000-4000-8000-000000000504', athlete: 'Abebe Tilahun Kebede', station: '20m Linear Sprint', value: '3.41 s', status: 'pending_review' },
          ],
          results: [
            { result_id: '70000000-0000-4000-8000-000000000503', athlete: 'Samuel Tadesse Girma', protocol: '20m Linear Sprint', value: '3.38 s' },
            { result_id: '70000000-0000-4000-8000-000000000513', athlete: 'Abebe Tilahun Kebede', protocol: '20m Linear Sprint', value: '3.41 s' },
          ],
        })
        return reply({ ok: true, operation: 'create_event', event_id: id })
      }
      if (payload.operation === 'pin_protocol') {
        return reply({ ok: true, operation: 'pin_protocol', event_protocol_id: crypto.randomUUID() })
      }
      return reply({ ok: true, operation: payload.operation })
    }
    if(pathname==='/rest/v1/rpc/offline_sync_command'){
      rpcCalls.offline_sync_command++
      const { payload } = request.postDataJSON()
      assert.match(payload.organization_id, /^[a-f0-9-]{36}$/)
      assert(['prepare_offline_bundle', 'record_concern', 'sync_entry'].includes(payload.operation))
      assertMatchesRpcBoundary('offline_sync_command', payload)
      recordedCalls.push({ rpc: 'offline_sync_command', payload })
      if (payload.operation === 'record_concern') {
        return reply({ concern_id: crypto.randomUUID(), relayed_by_lead: true })
      }
      if (payload.operation === 'sync_entry') {
        if (conflictNextSyncEntry) {
          conflictNextSyncEntry = false
          return reply({ code: 'PT409', message: 'stale_revision' }, 409)
        }
        if (routeNextSyncAsLateReview) {
          routeNextSyncAsLateReview = false
          return reply({ request_id: payload.request_id, outcome: 'routed_late_review', target_id: crypto.randomUUID(), replayed: false })
        }
        return reply({ request_id: payload.request_id, outcome: 'applied', target_id: crypto.randomUUID(), revision: (payload.expected_revision ?? 0) + 1, replayed: false })
      }
      return reply({ ok: true, operation: payload.operation })
    }
    if(pathname==='/rest/v1/rpc/attempt_capture_command'){
      rpcCalls.attempt_capture_command++
      const { payload } = request.postDataJSON()
      assert.match(payload.organization_id, /^[a-f0-9-]{36}$/)
      assert(['record_capture', 'resolve_collision'].includes(payload.operation))
      return reply({ ok: true, operation: payload.operation })
    }
    if(pathname==='/rest/v1/rpc/event_finalization_command'){
      rpcCalls.event_finalization_command++
      const { payload } = request.postDataJSON()
      assert.match(payload.organization_id, /^[a-f0-9-]{36}$/)
      assert(['confirm_station', 'finalize_event', 'review_late_sync', 'request_correction', 'approve_correction'].includes(payload.operation))
      assertMatchesRpcBoundary('event_finalization_command', payload)
      recordedCalls.push({ rpc: 'event_finalization_command', payload })
      if (payload.operation === 'review_late_sync') {
        return reply({ late_review_id: payload.late_review_id, status: payload.decision })
      }
      if (payload.operation === 'request_correction') {
        return reply({ correction_id: crypto.randomUUID(), status: 'pending_approval' })
      }
      return reply({ ok: true, operation: payload.operation })
    }
    if(pathname==='/rest/v1/rpc/development_plan_command'){
      rpcCalls.development_plan_command++
      const { payload } = request.postDataJSON()
      assert.match(payload.organization_id, /^[a-f0-9-]{36}$/)
      assert(['list_plans', 'get_plan', 'upsert_plan', 'create_objective', 'review_objective', 'get_athlete_progress'].includes(payload.operation))
      if (payload.operation === 'list_plans' || payload.operation === 'get_plan') {
        return reply({
          plans: [{
            plan_id: '00000000-0000-0000-0000-000000000701',
            organization_id: payload.organization_id,
            enrolment_id: '00000000-0000-0000-0000-000000000001',
            athlete_id: '00000000-0000-0000-0000-000000000011',
            athlete_name: 'Samuel Tadesse Girma',
            strengths: 'Upright sprint posture',
            improvement_areas: '0-10m shin angle',
            recommendations: 'Strong upright sprint posture; focus on 0–10m shin angle.',
            objectives: [
              {
                objective_id: 'obj-1',
                title: 'Improve 20m linear acceleration',
                baseline: '3.50 s (2026-01-18)',
                current: '3.34 s',
                target: '3.30 s',
                coach_name: 'Head Coach Selam',
                review_period: '8 weeks',
                retest_date: '2026-12-28',
                status: 'in_progress',
                reviews: [{ at: '2026-04-06', outcome: 'On track', note: 'Improved first-step drive.' }],
              },
              {
                objective_id: 'obj-2',
                title: 'Standing broad jump power',
                baseline: '2.02 m (2026-01-18)',
                current: '2.14 m',
                target: '2.20 m',
                coach_name: 'Coach Dawit',
                review_period: '12 weeks',
                retest_date: '2027-01-15',
                status: 'in_progress',
                reviews: [],
              },
            ],
          }],
        })
      }
      if (payload.operation === 'get_athlete_progress') {
        return reply({
          protocol_label: '20m Sprint (s)',
          trends: [
            { id: 't1', date: '2026-01-18', value: '3.50', unit: 's', source: 'Former Academy (verified)', method: 'Electronic gate', comparable: true },
            { id: 't2', date: '2026-04-05', value: '3.41', unit: 's', source: 'Example Academy', method: 'Electronic gate', comparable: true },
            { id: 't3', date: '2026-06-12', value: '3.34', unit: 's', source: 'Example Academy', method: 'Electronic gate', comparable: true },
            { id: 't4', date: '2026-05-02', value: '3.22', unit: 's', source: 'Imported manual sheet', method: 'Handheld stopwatch (incompatible)', comparable: false },
          ],
        })
      }
      return reply({ ok: true, operation: payload.operation })
    }
    if(pathname==='/rest/v1/rpc/recovery_command'){
      rpcCalls.recovery_command++
      const { payload } = request.postDataJSON()
      assert.match(payload.organization_id, /^[a-f0-9-]{36}$/)
      assert(['list_episodes', 'create_episode', 'add_restriction', 'update_episode_review', 'record_clearance', 'get_availability', 'get_episode_details', 'compute_recovery_gap'].includes(payload.operation))
      assertMatchesRpcBoundary('recovery_command', payload)
      recordedCalls.push({ rpc: 'recovery_command', payload })
      if (payload.operation === 'list_episodes' || payload.operation === 'get_availability') {
        const restrictedAccess = payload.operation === 'list_episodes'
        return reply({
          organization_id: payload.organization_id,
          restricted_access: restrictedAccess,
          roster: [
            { athlete_id: '40000000-0000-4000-8000-000000000501', enrolment_id: '50000000-0000-4000-8000-000000000501', name: 'Samuel Tadesse Girma', availability: 'restricted' },
            { athlete_id: '40000000-0000-4000-8000-000000000502', enrolment_id: '50000000-0000-4000-8000-000000000502', name: 'Meron Kebede Tesfaye', availability: 'conditional' },
            { athlete_id: '40000000-0000-4000-8000-000000000503', enrolment_id: '50000000-0000-4000-8000-000000000503', name: 'Yonas Alemu Desta', availability: 'available' },
          ],
          tests: [
            { id: 't-sprint', name: '20m Sprint', station: 'Speed gate' },
            { id: 't-jump', name: 'Standing Broad Jump', station: 'Power mat' },
            { id: 't-agility', name: 'Agility T-Test', station: 'Change of direction' },
            { id: 't-throw', name: 'Seated Medicine Ball Throw', station: 'Upper body' },
          ],
          episodes: [
            {
              episode_id: '80000000-0000-4000-8000-000000000501',
              organization_id: payload.organization_id,
              enrolment_id: '50000000-0000-4000-8000-000000000501',
              athlete_id: '40000000-0000-4000-8000-000000000501',
              athlete_name: 'Samuel Tadesse Girma',
              episode_label: restrictedAccess ? 'Episode 1 · Lower-limb sprint load' : 'Restricted',
              restricted_details: restrictedAccess ? 'Grade 1 right hamstring strain (clinic note #402).' : null,
              status: 'active',
              affects: { '20m Sprint': 'restricted', 'Standing Broad Jump': 'conditional' },
              restrictions: [{ scope_kind: 'protocol', target_code: '20m Sprint', conditional_protocols: [] }],
              clearances: [],
            },
            {
              episode_id: '80000000-0000-4000-8000-000000000502',
              organization_id: payload.organization_id,
              enrolment_id: '50000000-0000-4000-8000-000000000501',
              athlete_id: '40000000-0000-4000-8000-000000000501',
              athlete_name: 'Samuel Tadesse Girma',
              episode_label: restrictedAccess ? 'Episode 2 · Lateral change-of-direction' : 'Restricted',
              restricted_details: restrictedAccess ? 'Mild left ankle inversion sprain (physiotherapist review pending).' : null,
              status: 'active',
              affects: { 'Agility T-Test': 'restricted' },
              restrictions: [{ scope_kind: 'protocol', target_code: 'Agility T-Test', conditional_protocols: [] }],
              clearances: [],
            },
          ],
        })
      }
      return reply({ ok: true, operation: payload.operation })
    }
    if(pathname==='/rest/v1/rpc/recovery_reference_command'){
      rpcCalls.recovery_reference_command++
      const { payload } = request.postDataJSON()
      assert.match(payload.organization_id, /^[a-f0-9-]{36}$/)
      assert(['list_references', 'suggest_reference', 'confirm_reference', 'get_reference_history'].includes(payload.operation))
      if (payload.operation === 'list_references') {
        return reply({
          references: [{
            reference_id: 'ref-1',
            episode_id: '00000000-0000-0000-0000-000000000011',
            athlete_id: 'ath-1',
            athlete_name: 'Samuel Tadesse Girma',
            protocol_code: '20m Sprint',
            metric_code: 'time_s',
            method: 'electronic_gate',
            unit: 's',
            comparable_candidates: [
              { id: 'c1', date: '2026-06-12', value: 3.34, unit: 's', method: 'Electronic gate' },
              { id: 'c2', date: '2026-04-05', value: 3.41, unit: 's', method: 'Electronic gate' },
              { id: 'c3', date: '2026-01-18', value: 3.30, unit: 's', method: 'Electronic gate' },
            ],
            incompatible_excluded: [
              { date: '2026-05-02', value: 3.19, unit: 's', method: 'Handheld stopwatch (imported · incompatible)' },
            ],
            first_recovery: { date: '2026-12-10', value: 3.52, unit: 's', method: 'Electronic gate (first authorized recovery assessment)' },
          }],
        })
      }
      return reply({ ok: true, operation: payload.operation })
    }
    if(pathname==='/rest/v1/rpc/benchmark_command'){
      rpcCalls.benchmark_command++
      const { payload } = request.postDataJSON()
      assert(['list_band_versions', 'publish_standard', 'interpret_result', 'peer_comparison'].includes(payload.operation))
      if (payload.operation === 'list_band_versions') {
        return reply({
          standards: [
            { standard_id: 'hb-1', assessment_date: '2026-01-18', value: '3.50 s', band_label: 'Foundation Band', version_label: 'Band Version v1.0 (Preserved)', source_population: 'Addis Ababa U17 Football Programme', date_range: '2025-07-01 to 2025-12-31' },
            { standard_id: 'hb-2', assessment_date: '2026-04-05', value: '3.41 s', band_label: 'Developing Band', version_label: 'Band Version v2.0 (Preserved)', source_population: 'Addis Ababa U17 Football Programme', date_range: '2026-01-01 to 2026-03-31' },
          ],
        })
      }
      assert.match(payload.organization_id, /^[a-f0-9-]{36}$/)
      if (payload.operation === 'peer_comparison') {
        const suppressed = payload.age_group === 'u17_small' || payload.position === 'goalkeepers'
        const isBranch = payload.scope === 'branch' || Boolean(payload.branch_id)
        return reply({
          athlete: {
            athlete_name: 'Samuel Tadesse Girma',
            protocol_label: '20m Sprint (s)',
            result_value: '3.34 s',
            assessment_date: '2026-06-12',
            personal_best: '3.30 s',
            change_label: '-0.07 s',
            objective_label: '3.30 s',
          },
          suppressed,
          sufficient: !suppressed,
          contributors: suppressed ? 0 : (isBranch ? 14 : 48),
          median: suppressed ? null : (isBranch ? '3.42 s' : '3.44 s'),
          band: suppressed ? null : 'Developing — Upper Band',
          population: suppressed ? 'Filtered peer cohort' : (isBranch ? 'Example Academy · U17 Boys' : 'Addis Ababa U17 Football Programme'),
          date_range: '2026-01-01 to 2026-06-30',
          band_version: 'Band Version v2.1 (Active)',
        })
      }
      return reply({ ok: true, operation: payload.operation })
    }
    if(pathname==='/rest/v1/rpc/cycle_report_command'){
      rpcCalls.cycle_report_command++
      const { payload } = request.postDataJSON()
      assert.match(payload.programme_id, /^[a-f0-9-]{36}$/)
      if ('athlete_id' in payload || payload.include_identities === true) {
        return reply({ code: 'PT403', message: 'forbidden' }, 403)
      }
      assert(['monitor_cycle', 'preview_release', 'approve_release', 'list_releases', 'get_release', 'export_release'].includes(payload.operation))
      if (payload.operation === 'list_releases') {
        const list = cp6Releases.filter(r =>
          r.cycle_id === payload.cycle_id &&
          (!payload.protocol_version_id || r.protocol_version_id === payload.protocol_version_id)
        )
        return reply({ cycle_id: payload.cycle_id, releases: list })
      }
      if (payload.operation === 'approve_release') {
        if (!payload.approval_note?.trim()) return reply({ code: 'PT422', message: 'validation_failed' }, 422)
        const existing = cp6Releases.filter(r => r.cycle_id === payload.cycle_id && r.protocol_version_id === payload.protocol_version_id)
        if (existing.length > 0 && !payload.replacement_reason?.trim()) {
          return reply({ code: 'PT422', message: 'replacement_reason_required' }, 422)
        }
        const prev = existing[0] ?? null
        if (prev) prev.status = 'superseded'
        const release_number = existing.length + 1
        const created = {
          release_id: crypto.randomUUID(),
          programme_id: payload.programme_id,
          cycle_id: payload.cycle_id,
          protocol_version_id: payload.protocol_version_id,
          release_number,
          version_label: `v1.${release_number - 1}`,
          status: 'released',
          supersedes_release_id: prev?.release_id ?? null,
          replacement_reason: payload.replacement_reason?.trim() || null,
          minimum_contributors: Number(payload.minimum_contributors ?? 10),
          approval_note: payload.approval_note.trim(),
          approved_at: new Date().toISOString(),
          source_digest: 'sha256:cp6-verified',
          has_post_release_corrections: false,
          release_payload: {},
        }
        cp6Releases.unshift(created)
        return reply(created)
      }
      if (payload.operation === 'monitor_cycle' || payload.operation === 'preview_release') {
        const min = Number(payload.minimum_contributors ?? 10)
        const base = cp6Reports.get(payload.cycle_id)
        if (!base) {
          return reply({
            cycle_id: payload.cycle_id,
            programme_id: payload.programme_id,
            title: 'Active Cycle',
            minimum_contributors: min,
            status: 'empty',
            summary: { eligible: 0, completed: 0, paired: 0, retest_gap: 0, suppressed: false },
            exceptions: { missing_required_tests: 0, incompatible_method_results: 0, unfinalized_events: 0 },
            city_metrics: { baseline: null, paired: null },
            districts: [],
            organizations: [],
            latest_release: null,
            next_version_label: 'v1.0',
            has_post_release_corrections: false,
            source_digest: null,
          })
        }
        const existing = cp6Releases.filter(r => r.cycle_id === payload.cycle_id && r.protocol_version_id === payload.protocol_version_id)
        const evaluatedDistricts = base.districts.map(d => {
          if (d.paired?.reason === 'complementary_suppression') {
            return {
              district: d.district,
              eligible: null,
              baseline: { suppressed: true, status: 'withheld', reason: 'complementary_suppression', count: null, median: null },
              paired: { suppressed: true, status: 'withheld', reason: 'complementary_suppression', count: null, median_change: null },
              attribution_note: d.attribution_note ?? null,
            }
          }
          const n = d.paired?.count ?? 0
          if (d.paired?.suppressed || n < min) {
            return {
              district: d.district,
              eligible: null,
              baseline: { suppressed: true, status: 'insufficient_sample', reason: 'below_threshold', count: null, median: null },
              paired: { suppressed: true, status: 'insufficient_sample', reason: 'below_threshold', count: null, median_change: null },
              attribution_note: d.attribution_note ?? null,
            }
          }
          return d
        })
        return reply({
          ...base,
          programme_id: payload.programme_id,
          protocol_version_id: payload.protocol_version_id,
          minimum_contributors: min,
          districts: evaluatedDistricts,
          latest_release: existing[0] ?? null,
          next_version_label: `v1.${existing.length}`,
        })
      }
      return reply({ code: 'PT422', message: 'validation_failed' }, 422)
    }
    if(pathname==='/rest/v1/rpc/programme_snapshot_command'){
      rpcCalls.programme_snapshot_command++
      const { payload } = request.postDataJSON()
      if (payload.operation === 'list_cycles_and_snapshots' && 'programme_id' in payload) {
        assert.match(payload.programme_id, /^[a-f0-9-]{36}$/)
        assert.equal(payload.organization_id, undefined)
        return reply({ cycles: [] })
      }
      assert.match(payload.organization_id, /^[a-f0-9-]{36}$/)
      assert(['list_cycles_and_snapshots', 'create_cycle', 'freeze_snapshot', 'get_snapshot'].includes(payload.operation))
      const syntheticSnapshots = [
        {
          snapshot_id: '00000000-0000-0000-0000-000000000101',
          label: '2026 Cycle 1 (Jan → Jun)',
          labelAm: '2026 ዙር 1 (ጥር → ሰኔ)',
          window: 'Baseline: 2026-01-10 to 2026-02-15 · Retest: 2026-05-15 to 2026-06-20',
          protocol_label: '20m Sprint · Electronic gate',
          citywidePairs: 58,
          citywideMedian: '-0.14 s',
          transferSummary: '1 athlete transferred Bole → Yeka mid-cycle: counted in Yeka site participation, paired improvement attributed to Bole (baseline district), counted once in citywide pairs.',
          quality_note: '2 handheld stopwatch submissions excluded from comparable government pairs. Follow-up directed to Organization Administrator without exposing individual results.',
          districts: [
            { id: 'bole', district: 'Bole', eligible: 30, completed: 25, siteParticipation: 24, attributedPairs: 25, medianChange: '-0.16 s', transferNote: 'Includes 1 Bole → Yeka transfer improvement attributed to Bole baseline' },
            { id: 'yeka', district: 'Yeka', eligible: 22, completed: 20, siteParticipation: 21, attributedPairs: 19, medianChange: '-0.12 s', transferNote: 'Includes 1 Bole → Yeka transfer in actual site participation' },
            { id: 'kirkos', district: 'Kirkos', eligible: 18, completed: 14, siteParticipation: 14, attributedPairs: 14, medianChange: '-0.13 s' },
          ],
        },
        {
          snapshot_id: '00000000-0000-0000-0000-000000000102',
          label: '2026 Cycle 2 (Jul → Dec · Next-cycle reset)',
          labelAm: '2026 ዙር 2 (ሐምሌ → ታኅሣሥ · ቀጣይ ዙር ዳግም ማስጀመር)',
          window: 'New Baseline: 2026-07-01 to 2026-08-10 · Retest: 2026-11-10 to 2026-12-15',
          protocol_label: '20m Sprint · Electronic gate',
          citywidePairs: 62,
          citywideMedian: '-0.11 s',
          transferSummary: 'Next-cycle reset active: the Bole → Yeka transferred athlete now starts from a fresh Yeka baseline; no prior-cycle attribution carries over.',
          districts: [
            { id: 'bole', district: 'Bole', eligible: 29, completed: 25, siteParticipation: 25, attributedPairs: 25, medianChange: '-0.10 s' },
            { id: 'yeka', district: 'Yeka', eligible: 24, completed: 22, siteParticipation: 22, attributedPairs: 22, medianChange: '-0.13 s', transferNote: 'Reset: transferred athlete now attributed to Yeka new-cycle baseline' },
            { id: 'kirkos', district: 'Kirkos', eligible: 18, completed: 15, siteParticipation: 15, attributedPairs: 15, medianChange: '-0.09 s' },
          ],
        },
      ]
      if (payload.operation === 'list_cycles_and_snapshots') {
        return reply({ snapshots: syntheticSnapshots })
      }
      if (payload.operation === 'get_snapshot') {
        const found = syntheticSnapshots.find(s => s.snapshot_id === payload.snapshot_id) ?? syntheticSnapshots[0]
        return reply(found)
      }
      return reply({ ok: true, operation: payload.operation })
    }
    if(pathname==='/rest/v1/rpc/report_export_command'){
      rpcCalls.report_export_command++
      const { payload } = request.postDataJSON()
      assert.match(payload.organization_id, /^[a-f0-9-]{36}$/)
      assert(['list_templates', 'list_exports', 'save_template', 'generate_export', 'download_export'].includes(payload.operation))
      assertMatchesRpcBoundary('report_export_command', payload)
      recordedCalls.push({ rpc: 'report_export_command', payload })
      const callerHasRecovery = context.assignments.some(a =>
        a.organization_id === payload.organization_id && Array.isArray(a.actions) && a.actions.includes('view_restricted_recovery')
      )
      if (payload.operation === 'list_templates') {
        return reply({ recovery_access: callerHasRecovery, templates: [] })
      }
      if (payload.operation === 'list_exports') {
        return reply({ exports: [] })
      }
      if (payload.operation === 'generate_export') {
        const reqSections = Array.isArray(payload.sections) ? payload.sections : ['assessments']
        const recSet = new Set(['recovery_summary', 'recovery_hist', 'episodes', 'references'])
        const included = reqSections.filter(s => callerHasRecovery || !recSet.has(s))
        const omitted = reqSections.filter(s => !callerHasRecovery && recSet.has(s))
        const containsRecovery = callerHasRecovery && reqSections.some(s => recSet.has(s))
        const headers = ['Athlete', 'AMS Number', 'Protocol', 'Metric', 'Measured Value', 'Unit', 'Date']
        const rows = [
          ['Samuel Tadesse', 'AMS-CTR001', 'sprint_20m', 'time_s', 3.42, 's', '2026-09-15'],
        ]
        return reply({
          export_id: crypto.randomUUID(),
          format: payload.format ?? 'pdf',
          template_key: payload.template_key ?? 'organization',
          period: payload.period ?? 'Last 90 days',
          included_sections: included,
          omitted_sections: omitted,
          contains_recovery: containsRecovery,
          headers,
          rows,
          payload_manifest: {
            format: payload.format ?? 'pdf',
            headers,
            rows,
            included_sections: included,
            omitted_sections: omitted,
            sections: { assessments: { headers, rows } },
          },
        })
      }
      return reply({ ok: true, operation: payload.operation })
    }
    if(pathname==='/rest/v1/rpc/government_privacy_command'){
      rpcCalls.government_privacy_command++
      const { payload } = request.postDataJSON()
      assert(['get_policy', 'evaluate_snapshot_release', 'query_filtered_slice'].includes(payload.operation))
      if (payload.operation === 'get_policy') {
        return reply({ minimum_threshold: 10, allowed_thresholds: [10, 12, 15], complementary_suppression: true, differencing_protection: true })
      }
      assert.match(payload.organization_id, /^[a-f0-9-]{36}$/)
      if (payload.operation === 'evaluate_snapshot_release') {
        return reply({
          rows: [
            { id: 'c10', cohort: 'Bole U17 · 10 contributors / 10 pairs', contributors: 10, pairs: 10, value: '-0.15 s' },
            { id: 'c9', cohort: 'Yeka U17 · 9 contributors', contributors: 9, pairs: 9, value: '-0.12 s' },
            { id: 'p9', cohort: 'Kirkos U17 · 12 contributors / 9 pairs', contributors: 12, pairs: 9, value: '-0.11 s' },
            { id: 'wt', cohort: 'Complementary district subtotal', contributors: 28, pairs: 28, value: '-0.14 s', complementary: true },
          ],
        })
      }
      return reply({ ok: true, operation: payload.operation })
    }
    if(pathname==='/rest/v1/rpc/programme_release_command'){
      rpcCalls.programme_release_command++
      const { payload } = request.postDataJSON()
      assert.match(payload.organization_id, /^[a-f0-9-]{36}$/)
      assert(['approve_release', 'get_release', 'list_releases'].includes(payload.operation))
      if (payload.operation === 'list_releases') {
        return reply({
          releases: [{
            release_id: 'rel-v1-0',
            snapshot_id: '00000000-0000-0000-0000-000000000101',
            cycle_id: '00000000-0000-0000-0000-000000000201',
            version: 'v1.0',
            released_at: '2026-06-22',
            status: 'original',
            summary_line: 'Bole: -0.16 s · Yeka: -0.12 s · Kirkos: -0.13 s',
            citywide_median: '-0.14 s',
            pairs: 58,
            note: 'Authorized Cycle 1 government release (20m Sprint · Electronic gate).',
          }],
        })
      }
      return reply({ ok: true, operation: payload.operation })
    }
    if(pathname==='/rest/v1/rpc/retention_command'){
      rpcCalls.retention_command++
      const { payload } = request.postDataJSON()
      assert(['list_policies', 'list_deletion_requests', 'schedule_deletion', 'set_legal_hold', 'restore_item', 'run_cleanup'].includes(payload.operation))
      if (payload.operation === 'list_policies') {
        return reply({
          policies: [
            { policy_id: 'r1', category: 'Assessment records', retention: '7 years', scope: 'Organization & Programme', review_date: '2027-06-30' },
            { policy_id: 'r2', category: 'Identification photos', retention: '30 days after withdrawal', scope: 'Organization only', review_date: '2026-12-31' },
            { policy_id: 'r3', category: 'Audit & clearance logs', retention: '10 years (non-deletable)', scope: 'Platform compliance', review_date: '2028-01-15' },
          ],
        })
      }
      if (payload.operation === 'list_deletion_requests') {
        return reply({
          requests: [
            { queue_id: 'del-1', record: 'Archived athlete profile · Dawit Bekele', category: 'Assessment records', action_type: 'archive', recoverable: true, window_note: 'Before expiry · 14 days left in recovery window', affected_count: 12, status: 'pending' },
            { queue_id: 'del-2', record: 'Withdrawn ID photo batch #109', category: 'Identification photos', action_type: 'permanent_delete', recoverable: false, window_note: 'After expiry · Recovery window closed (permanent deletion)', affected_count: 3, status: 'executed' },
            { queue_id: 'del-3', record: 'Former athlete personal identifiers · Case #44', category: 'Personal identifiers', action_type: 'anonymize', recoverable: false, window_note: 'Anonymized · Aggregate statistics preserved without personal identity', affected_count: 8, status: 'executed' },
          ],
        })
      }
      return reply({ ok: true, operation: payload.operation })
    }
    if(pathname==='/rest/v1/rpc/operational_telemetry_command'){
      rpcCalls.operational_telemetry_command++
      const { payload } = request.postDataJSON()
      assert(['get_release_readiness', 'record_metric', 'summarize_metrics'].includes(payload.operation))
      for (const piiKey of ['given_name', 'father_name', 'email', 'date_of_birth', 'phone', 'restricted_details', 'athlete_name']) {
        assert.equal(piiKey in payload, false, `Unexpected PII key ${piiKey} in telemetry`)
      }
      if (payload.operation === 'get_release_readiness') {
        return reply({ rls_tables_total: 42, rls_tables_enabled: 42, rls_coverage_pct: 100, telemetry_events_count: 18, pii_free_enforced: true })
      }
      return reply({ ok: true, operation: payload.operation })
    }
    if(pathname==='/rest/v1/rpc/storage_media_command'){
      rpcCalls.storage_media_command++
      const { payload } = request.postDataJSON()
      assert(['prepare_upload', 'confirm_upload', 'list_athlete_media', 'queue_purge'].includes(payload.operation))
      assertMatchesRpcBoundary('storage_media_command', payload)
      recordedCalls.push({ rpc: 'storage_media_command', payload })
      if (payload.operation === 'prepare_upload' && failNextPhotoUpload) {
        failNextPhotoUpload = false
        return reply({ code: 'PT403', message: 'forbidden' }, 403)
      }
      const bucket = payload.bucket || (payload.purpose === 'school_id' || payload.purpose === 'government_id' ? 'id-verification-temp' : payload.purpose === 'consent_form' || payload.purpose === 'assent_form' ? 'consent-evidence' : 'athlete-photos')
      const storage_object_id = payload.storage_object_id || crypto.randomUUID()
      const object_path = payload.object_path || `${payload.organization_id}/${payload.athlete_id || 'pending'}/${payload.purpose || 'profile_photo'}/${storage_object_id}.png`
      const file_ref = `${bucket}/${object_path}`
      return reply({ ok: true, storage_object_id, bucket, object_path, file_ref, upsert: false, status: payload.operation === 'confirm_upload' ? 'confirmed' : 'pending', ...(payload.operation === 'confirm_upload' ? { photo_attached: true } : {}) })
    }
    if(pathname.startsWith('/storage/v1/object/sign/')){
      return reply({ signedURL: '/object/sign/athlete-photos/signed-preview.png?token=synthetic-signed' })
    }
    if(pathname.startsWith('/storage/v1/object/')){
      return reply({ Key: pathname.replace('/storage/v1/object/', ''), Id: crypto.randomUUID() })
    }
    if(pathname==='/rest/v1/rpc/athlete_access_command'){
      rpcCalls.athlete_access_command++
      const { payload } = request.postDataJSON()
      assert(['get_access_status', 'request_binding', 'decide_request', 'revoke_binding', 'get_my_athlete_view'].includes(payload.operation))
      if (payload.operation === 'get_access_status') {
        return reply({
          bindings: [],
          requests: [{
            request_id: '00000000-0000-0000-0000-000000000402',
            organization_id: payload.organization_id,
            athlete_id: '00000000-0000-0000-0000-000000000401',
            athlete_name: 'Samuel Tadesse Girma',
            binding_role: 'adult_athlete',
            status: 'birthday_no_auto',
            birthday_note: '18th birthday reached (2026-12-01)',
            isolated_sibling: { name: 'Hanna Tadesse Girma', age_label: 'Sibling (Age 15)' },
          }],
        })
      }
      if (payload.operation === 'get_my_athlete_view') {
        return reply({
          athlete_name: 'Samuel Tadesse Girma',
          protocol_name: '20m Sprint',
          latest_result: '3.34 s (2026-06-12)',
          personal_best: '3.30 s',
          next_retest: '2026-12-28',
          development_focus: 'Development focus: Improve 0–10m shin angle and first-step drive.',
          isolated_sibling_name: 'Hanna Tadesse Girma',
        })
      }
      return reply({ ok: true, operation: payload.operation })
    }
    if(pathname==='/rest/v1/rpc/submit_organization_application'){
      rpcCalls.submit_organization_application++
      const { payload } = request.postDataJSON()
      assert.match(payload.request_id, /^[a-f0-9-]{36}$/)
      assert(['academy','club','school','gym','federation','multi_sport_provider','other'].includes(payload.org_type))
      const row = {
        application_id: crypto.randomUUID(),
        name: payload.name,
        org_type: payload.org_type,
        location: payload.location,
        contact_email: payload.contact_email,
        primary_admin_name: payload.primary_admin_name,
        primary_admin_email: payload.primary_admin_email,
        source: 'application',
        decision: 'pending',
        organization_id: null, branch_id: null, site_id: null, invitation_id: null
      }
      applications.unshift(row)
      return reply({ application_id: row.application_id, decision: row.decision, source: row.source })
    }
    if(pathname==='/rest/v1/rpc/organization_provisioning_command'){
      rpcCalls.organization_provisioning_command++
      const { payload } = request.postDataJSON()
      if (payload.operation === 'list_applications') return reply({ applications })
      assert.match(payload.request_id, /^[a-f0-9-]{36}$/)
      if (payload.operation === 'create_direct') {
        assert(['academy','club','school','gym','federation','multi_sport_provider','other'].includes(payload.org_type))
        const row = {
          application_id: crypto.randomUUID(),
          name: payload.name,
          org_type: payload.org_type,
          location: payload.location,
          contact_email: payload.contact_email,
          primary_admin_name: payload.primary_admin_name,
          primary_admin_email: payload.primary_admin_email,
          source: 'direct',
          decision: 'approved',
          organization_id: crypto.randomUUID(),
          branch_id: crypto.randomUUID(),
          site_id: crypto.randomUUID(),
          invitation_id: crypto.randomUUID()
        }
        applications.unshift(row)
        return reply({ application_id: row.application_id, organization_id: row.organization_id, branch_id: row.branch_id, site_id: row.site_id, invitation_id: row.invitation_id, decision: 'approved' })
      }
      if (payload.operation === 'approve_application') {
        const row = applications.find(a => a.application_id === payload.application_id)
        assert(row)
        row.decision = 'approved'
        row.organization_id = crypto.randomUUID()
        row.branch_id = crypto.randomUUID()
        row.site_id = crypto.randomUUID()
        row.invitation_id = crypto.randomUUID()
        return reply({ application_id: row.application_id, organization_id: row.organization_id, branch_id: row.branch_id, site_id: row.site_id, invitation_id: row.invitation_id, decision: 'approved' })
      }
      if (payload.operation === 'decline_application') {
        const row = applications.find(a => a.application_id === payload.application_id)
        assert(row)
        row.decision = 'declined'
        return reply({ application_id: row.application_id, decision: 'declined' })
      }
      return reply({ message: 'validation_failed' }, 422)
    }
    if(pathname==='/rest/v1/rpc/organization_setup_command'){
      rpcCalls.organization_setup_command++
      const { payload } = request.postDataJSON()
      assert.match(payload.organization_id, /^[a-f0-9-]{36}$/)
      const snap = getOrgSetup(payload.organization_id)
      if (payload.operation === 'get_setup') return reply(snap)
      if (payload.operation === 'confirm_default_location') {
        snap.default_branch_name = payload.branch_name
        snap.default_site_name = payload.site_name
        snap.preferences.location_confirmed = true
        snap.checklist.location_confirmed = true
        snap.checklist.essential_complete = snap.checklist.location_confirmed && snap.checklist.sport_configured
        return reply(snap)
      }
      if (payload.operation === 'set_sports') {
        assert(Array.isArray(payload.sports))
        for (const s of snap.sports) s.enabled = payload.sports.includes(s.code)
        snap.checklist.sport_configured = payload.sports.length > 0
        snap.checklist.essential_complete = snap.checklist.location_confirmed && snap.checklist.sport_configured
        return reply(snap)
      }
      if (payload.operation === 'update_preferences') {
        snap.preferences.individual_coaching = Boolean(payload.individual_coaching)
        snap.preferences.team_coaching = payload.team_coaching !== false
        return reply(snap)
      }
      if (payload.operation === 'add_branch') {
        snap.checklist.branches_count++
        return reply({ branch_id: crypto.randomUUID(), name: payload.name, setup: snap })
      }
      if (payload.operation === 'add_site') {
        assert.match(payload.branch_id, /^[a-f0-9-]{36}$/)
        snap.checklist.sites_count++
        return reply({ site_id: crypto.randomUUID(), branch_id: payload.branch_id, name: payload.name, setup: snap })
      }
      if (payload.operation === 'add_team') {
        snap.checklist.teams_count++
        return reply({ team_id: crypto.randomUUID(), name: payload.name, setup: snap })
      }
      return reply({ message: 'validation_failed' }, 422)
    }
    if(pathname==='/rest/v1/rpc/staff_permission_command'){
      rpcCalls.staff_permission_command++
      const { payload } = request.postDataJSON()
      if (payload.operation === 'list_templates') return reply({ templates: roleTemplates })
      if (!globalThis.__mockStaffDir) {
        globalThis.__mockStaffDir = {
          branches: [
            { branch_id: '33333333-3333-3333-3333-333333333333', name: 'Bole Branch' },
            { branch_id: '44444444-4444-4444-4444-444444444444', name: 'Yeka Branch' },
          ],
          sites: [
            { site_id: '55555555-5555-4555-8555-555555555551', branch_id: '33333333-3333-3333-3333-333333333333', name: 'Pitch A' },
            { site_id: '55555555-5555-4555-8555-555555555552', branch_id: '44444444-4444-4444-4444-444444444444', name: 'Pitch B' },
          ],
          teams: [
            { team_id: '66666666-6666-4666-8666-666666666651', branch_id: '33333333-3333-3333-3333-333333333333', name: 'U15' },
            { team_id: '66666666-6666-4666-8666-666666666652', branch_id: '44444444-4444-4444-4444-444444444444', name: 'U17' },
          ],
          assignments: [
            {
              assignment_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
              user_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
              display_name: 'Admin Selam',
              staff_name: 'Admin Selam',
              email: 'admin@bole.et',
              role: 'organization_administrator',
              branch_id: null,
              branch_name: null,
              site_id: null,
              site_name: null,
              team_id: null,
              team_name: null,
              actions: ['entry', 'finalize', 'register_athletes', 'manage_invitations'],
              mfa_enrolled: true,
              status: 'active',
              revoked_at: null,
            },
            {
              assignment_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
              user_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2',
              display_name: 'Coach Selamawit',
              staff_name: 'Coach Selamawit',
              email: 'selam@bole.et',
              role: 'head_coach',
              branch_id: '33333333-3333-3333-3333-333333333333',
              branch_name: 'Bole Branch',
              scope_label: 'Bole Branch',
              site_id: '55555555-5555-4555-8555-555555555551',
              site_name: 'Pitch A',
              team_id: '66666666-6666-4666-8666-666666666651',
              team_name: 'U15',
              actions: ['entry', 'finalize'],
              mfa_enrolled: false,
              status: 'active',
              revoked_at: null,
            },
            {
              assignment_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
              user_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3',
              display_name: 'Coach Robel',
              staff_name: 'Coach Robel',
              email: 'robel@bole.et',
              role: 'performance_coach',
              branch_id: '33333333-3333-3333-3333-333333333333',
              branch_name: 'Bole Branch',
              scope_label: 'Bole Branch',
              site_id: null,
              site_name: null,
              team_id: null,
              team_name: null,
              actions: ['entry'],
              mfa_enrolled: false,
              status: 'active',
              revoked_at: null,
            },
          ],
        }
      }
      const dir = globalThis.__mockStaffDir
      if (payload.operation === 'list_assignments') {
        return reply({
          assignments: dir.assignments,
          branches: dir.branches,
          sites: dir.sites,
          teams: dir.teams,
        })
      }
      if (payload.operation === 'assign_role') {
        const member = dir.assignments.find(a => a.user_id === payload.user_id)
        const b = dir.branches.find(x => x.branch_id === payload.branch_id)
        const s = dir.sites.find(x => x.site_id === payload.site_id)
        const tm = dir.teams.find(x => x.team_id === payload.team_id)
        const created = {
          assignment_id: crypto.randomUUID(),
          user_id: payload.user_id,
          display_name: member?.display_name ?? 'Assigned Staff',
          staff_name: member?.display_name ?? 'Assigned Staff',
          email: member?.email ?? 'staff@bole.et',
          role: payload.role,
          branch_id: payload.branch_id ?? null,
          branch_name: b?.name ?? null,
          site_id: payload.site_id ?? null,
          site_name: s?.name ?? null,
          team_id: payload.team_id ?? null,
          team_name: tm?.name ?? null,
          actions: Array.isArray(payload.actions) ? payload.actions : ['entry'],
          mfa_enrolled: Boolean(member?.mfa_enrolled),
          status: 'active',
          revoked_at: null,
        }
        dir.assignments.push(created)
        return reply(created)
      }
      if (payload.operation === 'update_assignment') {
        assert.match(payload.assignment_id, /^[a-f0-9-]{36}$/)
        const existing = dir.assignments.find(a => a.assignment_id === payload.assignment_id)
        if (!existing) return reply({ message: 'not_found' }, 404)
        const b = dir.branches.find(x => x.branch_id === payload.branch_id)
        const s = dir.sites.find(x => x.site_id === payload.site_id)
        const tm = dir.teams.find(x => x.team_id === payload.team_id)
        Object.assign(existing, {
          role: payload.role ?? existing.role,
          branch_id: payload.branch_id ?? null,
          branch_name: b?.name ?? null,
          site_id: payload.site_id ?? null,
          site_name: s?.name ?? null,
          team_id: payload.team_id ?? null,
          team_name: tm?.name ?? null,
          actions: Array.isArray(payload.actions) ? payload.actions : existing.actions,
        })
        return reply(existing)
      }
      assert.match(payload.assignment_id, /^[a-f0-9-]{36}$/)
      if (payload.operation === 'set_actions') {
        assert(Array.isArray(payload.actions))
        return reply({ assignment_id: payload.assignment_id, role: 'performance_coach', actions: payload.actions })
      }
      if (payload.operation === 'reset_to_default') {
        return reply({ assignment_id: payload.assignment_id, role: 'performance_coach', actions: ['entry'] })
      }
      if (payload.operation === 'revoke_assignment') {
        const existing = dir.assignments.find(a => a.assignment_id === payload.assignment_id)
        if (existing && existing.role === 'organization_administrator') {
          const activeAdmins = dir.assignments.filter(a => a.status === 'active' && a.role === 'organization_administrator')
          if (activeAdmins.length <= 1) {
            return reply({ code: 'PT409', message: 'last_org_admin' }, 409)
          }
        }
        if (existing) {
          existing.status = 'revoked'
          existing.revoked_at = new Date().toISOString()
        }
        return reply({ assignment_id: payload.assignment_id, revoked: true })
      }
      return reply({ message: 'validation_failed' }, 422)
    }
    if(pathname==='/rest/v1/rpc/workspace_preferences_command'){
      rpcCalls.workspace_preferences_command++
      const { payload } = request.postDataJSON()
      const ws = payload.workspace_key
      assert(typeof ws === 'string' && ws.length > 0)
      if (payload.operation === 'reset_preferences') {
        workspacePrefs.delete(ws)
        return reply({ workspace_key: ws, permitted_widgets: ['calendar','coverage','activity','shortcuts'], widget_order: ['calendar','coverage','activity','shortcuts'], hidden_widgets: [], wide_widgets: [], preferred_branch_id: null, preferred_team_id: null, reporting_period: '30 days', landing_page: 'dashboard', scope_selection_required: false })
      }
      if (payload.operation === 'save_preferences') {
        const saved = {
          workspace_key: ws,
          permitted_widgets: payload.widget_order,
          widget_order: payload.widget_order,
          hidden_widgets: payload.hidden_widgets,
          wide_widgets: payload.wide_widgets,
          preferred_branch_id: payload.preferred_branch_id ?? null,
          preferred_team_id: payload.preferred_team_id ?? null,
          reporting_period: payload.reporting_period,
          landing_page: payload.landing_page,
          scope_selection_required: false
        }
        workspacePrefs.set(ws, saved)
        return reply(saved)
      }
      if (payload.operation === 'get_preferences') {
        const saved = workspacePrefs.get(ws)
        return reply(saved ?? { workspace_key: ws, permitted_widgets: [], widget_order: [], hidden_widgets: [], wide_widgets: [], preferred_branch_id: null, preferred_team_id: null, reporting_period: '30 days', landing_page: 'dashboard', scope_selection_required: false })
      }
      if (payload.operation === 'query_widget') {
        return reply({ workspace_key: ws, widget: payload.widget, branch_id: payload.branch_id ?? null, team_id: payload.team_id ?? null, active_enrolments: 0 })
      }
      return reply({ message: 'validation_failed' }, 422)
    }
    return route.abort()
  })
  await page.goto('https://ams.test/')
  return page
}
try {
  const missing = await open(false)
  await missing.getByText(/not configured/).waitFor()
  await missing.close()
  const page = await open(true)
  const click = name=>page.getByRole('button',{name,exact:true}).click()
  const see = text=>page.getByText(text,{exact:true}).first().waitFor()
  const signIn = async password=>{
    await page.getByLabel('Staff email').fill(email)
    await page.getByLabel('Password',{exact:true}).fill(password)
    await click('Sign in')
  }
  const profile=async name=>{
    await page.getByLabel('Organization name').fill(name)
    await page.getByLabel('Organization type').selectOption('Gym')
    await page.getByLabel('Location').fill('Bole')
    await page.getByLabel('Organization contact email').fill('contact@example.invalid')
    await page.getByLabel('Primary administrator name').fill('Test Admin')
    await page.getByLabel('Administrator email').fill('admin@example.invalid')
  }
  await click('Apply for an organization')
  await profile('Sample Gym')
  await click('Submit application')
  await see('Application pending review')
  await click('Back to sign-in')
  assert.equal(await page.getByRole('button',{name:'Continue with Google'}).count(),0)
  await signIn('bad')
  await page.getByRole('alert').waitFor()
  await click('Use an email code')
  await click('Send email code')
  await page.getByLabel('Email code',{exact:true}).fill('123456')
  assert.equal(otp.create_user,false)
  await click('Verify email code')
  await see('Connect to your organization')
  await click('Open navigation')
  await page.keyboard.press('Escape')
  assert(await page.getByLabel('Open navigation').evaluate(el=>el===document.activeElement))
  await page.keyboard.press('Enter')
  await click('Settings')
  assert.equal(await page.getByRole('button',{name:'Getting started'}).count(),0)
  await click('Language & appearance')
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await page.setViewportSize({width:1200,height:800})
  await click('Toggle sidebar')
  await page.locator('input[type=date]').fill('2023-09-11')
  const selects = page.locator('.preferences select')
  await selects.nth(1).selectOption('ethiopic')
  await page.locator('.ethiopian-picker-trigger').click()
  await page.getByLabel('Previous month').waitFor()
  await page.keyboard.press('Escape')
  await selects.first().selectOption('am')
  await see('ቋንቋ እና የቀን አቆጣጠር')
  assert.match(await page.locator('.ethiopian-picker-trigger').innerText(),/ጳጉ/)
  await selects.nth(1).selectOption('gregory')
  assert.equal(await page.locator('input[type=date]').inputValue(),'2023-09-11')
  await selects.first().selectOption('en')
  await click('Notifications')
  for(const icon of JSON.parse(readFileSync('public/manifest.webmanifest')).icons){
    const png=readFileSync('public'+icon.src)
    assert.equal(png.readUInt32BE(16)+'x'+png.readUInt32BE(20),icon.sizes)
  }
  console.log('Keyboard, drawer, sidebar, icons and four calendar/language combinations passed')
  failLogout=true
  await click('Sign out everywhere')
  await page.getByText(/Sign-out failed/).waitFor()
  assert.equal(await page.locator('aside').count(),0)
  failLogout=false
  await click('Sign out everywhere')
  await see('Staff sign-in')
  const yeka=fixtures.get_workspace_context.assignments[0]
  const bole={...yeka,assignment_id:crypto.randomUUID(),branch_id:crypto.randomUUID(),actions:['finalize'],role:'head_coach'}
  const other={...yeka,assignment_id:crypto.randomUUID(),organization_id:crypto.randomUUID(),organization_name:'Gym B',role:'organization_administrator',actions:[]}
  context={assignments:[bole,yeka,other]}
  await signIn('synthetic')
  const choose=async (label,value)=>{
    await page.locator('.status-trigger').click()
    await page.locator('.workspace-menu').waitFor()
    const item=label==='Assignment scope'
      ? page.locator(`.workspace-menu [data-workspace-id="${value}"]`)
      : page.locator(`.workspace-menu [data-org-id="${value}"]`).first()
    await Promise.all([
      page.waitForResponse(r=>r.url().endsWith('get_workspace_context')),
      item.click()
    ])
    await page.locator('aside').waitFor()
  }
  await page.locator('.status-trigger').waitFor()
  assert.equal(await page.locator('.switchers').count(),0)
  await page.locator('.status-trigger').click()
  await page.locator('.workspace-menu').waitFor()
  assert.equal(await page.locator('.workspace-menu [role="menuitemradio"]').count(),3)
  await page.keyboard.press('Escape')
  await choose('Workspace',bole.organization_id)
  await page.locator('.walkthrough-dock').waitFor()
  assert.equal(await page.locator('.walkthrough-backdrop').count(),0)
  await see('Step 1 of 9')
  await page.getByRole('heading',{name:'Dashboard',level:1}).waitFor()
  await click('Next')
  await see('Step 2 of 9')
  await page.getByRole('heading',{name:'Squad Outlook',level:1}).waitFor()
  await click('Back')
  await see('Step 1 of 9')
  await click('Skip')
  await page.locator('.walkthrough-dock').waitFor({state:'detached'})
  await page.locator('aside .nav-footer').getByRole('button',{name:'Walkthrough',exact:true}).click()
  await page.locator('.walkthrough-dock').waitFor()
  await click('Skip')
  await page.locator('.walkthrough-dock').waitFor({state:'detached'})
  console.log('Interactive docked live-page walkthrough (no blur backdrop, auto-navigation, step, skip, sidebar reopen) passed')
  await page.locator('aside').getByRole('button',{name:'Squad Outlook'}).click()
  await page.getByRole('heading',{name:'Squad Outlook',level:1}).waitFor()
  await see('Cohort / Age Band Benchmark')
  await see('Squad Talent & Z-Scores')
  await page.locator('aside').getByRole('button',{name:'Athletes'}).click()
  await page.getByRole('heading',{name:'Athletes',level:1}).waitFor()
  await see('Squad Roster & Profiles')
  assert.equal(await page.getByRole('heading',{name:'Register athlete'}).count(),0)
  assert.equal(await page.getByRole('button',{name:'Import roster',exact:true}).count(),0)
  assert.equal(await page.getByRole('button',{name:'Transfers',exact:true}).count(),0)
  await page.locator('aside').getByRole('button',{name:'Reports & Exports'}).click()
  await page.getByRole('heading',{name:'Reports & Exports',level:1}).waitFor()
  await page.getByLabel('Report template').waitFor()
  assert.equal(await page.getByRole('button',{name:'District & citywide',exact:true}).count(),0)
  assert.equal(await page.getByRole('button',{name:'Privacy & suppression',exact:true}).count(),0)
  assert.equal(await page.getByRole('button',{name:'Review & release',exact:true}).count(),0)
  assert.equal(await page.getByRole('button',{name:'Recovery access: Removed',exact:true}).count(),0)
  assert.equal(await page.getByLabel('Report template').locator('option[value="government"]').count(),0)
  assert.equal(await page.getByLabel('Report template').locator('option[value="organization"]').count(),0)
  console.log('Head Coach Squad Outlook, Athletes roster-without-register_athletes, and 4-template Reports & Exports passed')
  await click('Dashboard')
  await click('Settings')
  await page.getByRole('button',{name:'Coaching Defaults',exact:true}).waitFor()
  await click('Dashboard')
  await click('Customize dashboard')
  await page.getByLabel('Preferred scope').selectOption({index:2})
  await page.getByLabel('Reporting period').selectOption('7 days')
  await page.getByLabel('Landing page').selectOption('dashboard')
  await click('Move up Recent activity')
  await click('Full width Recent activity')
  await page.getByRole('checkbox',{name:'Assessment calendar'}).uncheck()
  await click('Done')
  await page.reload()
  await choose('Workspace',bole.organization_id)
  await page.getByRole('heading',{name:'Dashboard',exact:true}).waitFor()
  await page.locator('.widget-grid .wide').waitFor()
  assert.equal(await page.locator('.widget-grid h3').first().innerText(),'Recent activity')
  assert.equal(await page.locator('.widget-grid h3').count(),2)
  assert.equal(await page.locator('aside').getByRole('button',{name:'Record attempts',exact:true}).count(),0)
  assert.equal(await page.locator('aside').getByRole('button',{name:'Finalize results',exact:true}).count(),0)
  await choose('Assignment scope',yeka.assignment_id)
  await page.locator('.walkthrough-dock').waitFor()
  await see('Step 1 of 7')
  await click('Skip')
  await page.locator('.walkthrough-dock').waitFor({state:'detached'})
  assert.equal(await page.locator('aside').getByRole('button',{name:'Record attempts',exact:true}).count(),0)
  assert.equal(await page.locator('aside').getByRole('button',{name:'Finalize results',exact:true}).count(),0)
  assert.equal(await page.locator('aside').getByRole('button',{name:'Reports & Exports',exact:true}).count(),0)
  assert.equal(await page.locator('aside').getByRole('button',{name:'Squad Outlook',exact:true}).count(),0)
  assert.equal(await page.locator('aside').getByRole('button',{name:'Branch Outlook',exact:true}).count(),0)
  assert.equal(await page.locator('aside').getByRole('button',{name:'Audit Logs',exact:true}).count(),0)
  await page.locator('aside').getByRole('button',{name:'Athletes'}).click()
  await page.getByRole('heading',{name:'Athletes',level:1}).waitFor()
  await see('Squad Roster & Profiles')
  assert.equal(await page.getByRole('heading',{name:'Register athlete'}).count(),0)
  assert.equal(await page.getByRole('button',{name:'Import roster',exact:true}).count(),0)
  assert.equal(await page.getByRole('button',{name:'Transfers',exact:true}).count(),0)
  await page.locator('aside').getByRole('button',{name:'Protocol Library'}).click()
  await page.getByRole('heading',{name:'Protocol Library',level:1}).waitFor()
  await see('Field Testing Reference (Read-Only)')
  assert.equal(await page.getByRole('button',{name:'Create local test',exact:true}).count(),0)
  assert.deepEqual(await page.locator('aside nav .nav-group-label').allTextContents(),['Overview','Operations','Account'])
  assert.deepEqual(await page.locator('aside nav .nav-group-label ~ button').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('aria-label'))),
    ['Dashboard','Athletes','Events & Capture','Development & Recovery','Protocol Library','Notifications','Settings'])
  assert.equal(await page.locator('main').getByRole('button',{name:/create|edit|publish|duplicate|delete|validation|new local/i}).count(),0)
  await page.setViewportSize({width:375,height:812})
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await page.setViewportSize({width:1280,height:900})
  console.log('Performance Coach locked sidebar, default Athletes roster (no register_athletes), and read-only Field Protocol Library passed')
  await click('Notifications')
  assert.equal(await page.locator('.preferences').count(),0)
  await see('1 unread · 1 total')
  await click('Mark as read')
  await see('0 unread · 1 total')
  await click('Dashboard')
  await click('Notifications')
  await see('0 unread · 1 total')
  await click('Open workspace task')
  await page.getByRole('heading',{name:'Events & Capture',level:1}).waitFor()
  await page.getByRole('button',{name:'New event'}).first().waitFor()
  assert.equal(await page.getByRole('button',{name:'Review & Finalize'}).count(),0)
  assert.equal(await page.getByRole('button',{name:'Confirm & finalize'}).count(),0)
  await click('Notifications')
  await see('0 unread · 1 total')
  context={assignments:[bole,other]}
  await click('Open workspace task')
  await see('This task is no longer available. Choose an authorized workspace.')
  assert.equal(await page.getByText('Record attempts',{exact:true}).count(),0)
  await choose('Workspace',bole.organization_id)
  await page.getByText(/saved scope is unavailable/).waitFor()
  assert.equal(await page.locator('.widget-grid section').count(),0)
  await click('Customize dashboard')
  await click('Reset to role defaults')
  await page.locator('.widget-grid').getByText('Assessment coverage').waitFor()
  assert.equal(await page.locator('.widget-grid').getByText('Assessment calendar').count(),0)
  assert.equal(await page.getByLabel('Landing page').inputValue(),'')
  await click('Done')
  console.log('Dashboard layout, landing, scope revocation and reset passed')
  console.log('Notice history, filtering, read status and revoked task link passed')
  await choose('Workspace',other.organization_id)
  if(await page.locator('.walkthrough-dock').count()){ await click('Skip'); await page.locator('.walkthrough-dock').waitFor({state:'detached'}) }
  await page.getByRole('heading',{name:'Dashboard',level:1}).waitFor()
  assert.equal(await page.getByText('Record attempts').count(),0)
  await page.evaluate(()=>{
    Object.defineProperty(window,'Notification',{configurable:true,value:{
      permission:'default',requestPermission:async()=> 'denied'
    }})
  })
  await click('Notifications')
  assert(await page.getByLabel('Security and administrative notices').isDisabled())
  failPreferenceSave = true
  await page.getByLabel('Email summary').selectOption('Daily')
  await see('Could not save preferences.')
  assert.equal(await page.getByLabel('Email summary').inputValue(),'Off')
  failPreferenceSave = false
  await page.getByLabel('Assessment reminders').click()
  await see('Preferences saved to your account.')
  assert(await page.getByLabel('Assessment reminders').isChecked())
  await page.getByLabel('Email summary').selectOption('Daily')
  await see('Daily summary preview · Assessment reminders. Essential notices stay separate.')
  await click('Allow browser notifications')
  await see('Push blocked. Change browser permissions to opt in.')
  assert(await page.getByLabel('Assessment reminders').isChecked())
  await page.getByLabel('Email summary').selectOption('Weekly')
  await see('Weekly summary preview · Assessment reminders. Essential notices stay separate.')
  await click('Dashboard')
  await page.evaluate(()=>{
    window.Notification.requestPermission=async()=>{ window.Notification.permission='granted';return 'granted' }
  })
  await click('Notifications')
  await page.getByLabel('Email summary').waitFor()
  assert.equal(await page.getByLabel('Email summary').inputValue(),'Weekly')
  await see('Weekly summary preview · Assessment reminders. Essential notices stay separate.')
  await click('Allow browser notifications')
  await click('Turn off push preference')
  assert(await page.getByLabel('Security and administrative notices').isChecked())
  await click('Dashboard')
  console.log('Notification choices, mandatory notices, denied and allowed browser permission passed')
  await click('Organization Setup')
  await page.getByLabel('Default branch').fill('Bole')
  await page.getByLabel('Default site').fill('Main pitch')
  await click('Confirm location')
  await click('Finish later')
  await page.reload()
  await choose('Workspace',other.organization_id)
  await click('Organization Setup')
  await page.getByLabel('Default branch').waitFor()
  assert.equal(await page.getByLabel('Default branch').inputValue(),'Bole')
  assert.equal(await page.getByLabel('Default site').inputValue(),'Main pitch')
  assert.equal(await page.locator('.sport-list input:disabled').count(),6)
  await page.getByLabel('Football').check()
  assert.equal(await page.getByLabel('Setup progress').getAttribute('value'),'2')
  await click('Return to workspace')
  console.log('Resumed location, Football and six locked sports passed')
  await click('Remind me later')
  await page.reload()
  await choose('Workspace',other.organization_id)
  assert.equal(await page.getByText('Set up now').count(),0)
  await page.evaluate(()=>localStorage.clear())
  await page.reload()
  await choose('Workspace',other.organization_id)
  if(await page.locator('.walkthrough-dock').count()){ await click('Skip'); await page.locator('.walkthrough-dock').waitFor({state:'detached'}) }
  await click('Do not remind me again')
  await click('Set up authenticator')
  await click('Cancel setup')
  await page.getByRole('heading',{name:'Dashboard',level:1}).waitFor()
  assert.equal(await page.getByText('Set up now').count(),0)
  context={assignments:[]}
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
  await see('Connect to your organization')
  assert.equal(await page.locator('.switchers').count(),0)
  assert.equal(await page.locator('.status-trigger').count(),0)
  const acceptCode=async ()=>{
    await page.getByLabel('Invitation code').fill(accept.request.secret)
    await click('Accept invitation')
  }
  await click('Join workspace')
  await acceptCode()
  await page.getByText(/Invitation unavailable/).waitFor()
  assert.equal(await page.getByLabel('Invitation code').inputValue(),'')
  acceptance='lost'
  await acceptCode()
  await page.getByText(/Acceptance was not confirmed/).waitFor()
  if(await page.locator('.walkthrough-dock').count()){ await click('Skip'); await page.locator('.walkthrough-dock').waitFor({state:'detached'}) }
  await click('Events & Capture')
  assert.equal(attempts,2)
  assert.equal(await page.locator('aside').getByRole('button',{name:'Join workspace',exact:true}).count(),0)
  await click('Settings')
  await click('Join workspace')
  acceptance='success'
  await acceptCode()
  await page.getByText(/Invitation accepted/).waitFor()
  acceptance='denied'
  await click('Settings')
  await click('Join workspace')
  await acceptCode()
  await page.getByText(/Invitation unavailable/).waitFor()
  assert.equal(await page.getByText('Staff & Invitations',{exact:true}).count(),0)
  context={assignments:[{...yeka,role:'organization_administrator',actions:['entry','manage_invitations']}]}
  await page.reload()
  await page.getByRole('heading',{name:'Dashboard',level:1}).waitFor()
  assert.equal(await page.locator('aside').getByRole('button',{name:'Record attempts',exact:true}).count(),0)
  assert.equal(await page.locator('aside').getByRole('button',{name:'Finalize results',exact:true}).count(),0)
  assert.equal(await page.locator('aside').getByRole('button',{name:'Join workspace',exact:true}).count(),0)
  await click('Staff & Invitations')
  await page.getByRole('tab',{name:'Staff & Roles',exact:true}).waitFor()
  await page.getByRole('tab',{name:'Invitations',exact:true}).click()
  await see('No invitations in this scope.')
  await page.getByLabel('Recipient email').fill(issue.request.email)
  assert.equal(await page.getByLabel('entry',{exact:true}).count(),0)
  await page.getByLabel(/Record assessment attempts/).check()
  assert.equal(await page.getByLabel(/Finalize official results/).count(),0)
  await click('Issue invitation')
  await see('Status: Pending · Delivery: Failed')
  await see('Status: Expired · Delivery: Cancelled')
  assert.equal(await page.getByText('hidden@example.invalid').count(),0)
  await click('Resend')
  await see('Status: Pending · Delivery: Queued')
  await click('Revoke')
  await see('Status: Revoked · Delivery: Cancelled')
  assert.equal(await page.getByRole('button',{name:'Resend'}).count(),0)
  assert(!(await page.content()).includes(accept.request.secret))
  await page.getByRole('tab',{name:'Staff & Roles',exact:true}).click()
  await click('Settings')
  await page.getByRole('button',{name:'Join workspace',exact:true}).waitFor()
  await page.getByRole('button',{name:'Organization Users',exact:true}).waitFor()
  await page.getByRole('button',{name:'Organization Defaults',exact:true}).waitFor()
  await click('Staff & Invitations')
  await see('Coach Selamawit')
  assert.equal(await page.getByRole('heading',{name:'Locations and teams'}).count(),0)
  await click('Assign role')
  assert(await page.locator('dialog[open]').getByLabel('Branch',{exact:true}).isDisabled())
  assert(await page.locator('dialog[open]').getByLabel(/Finalize official results/).isDisabled())
  assert.equal(await page.locator('dialog[open]').getByLabel('Role template').locator('option').count(),4)
  await page.locator('dialog[open]').getByRole('button',{name:'Cancel',exact:true}).click()
  context={assignments:[{...yeka,branch_id:null,role:'organization_administrator',actions:['entry','register_athletes','manage_invitations','view_restricted_recovery']}]}
  await page.reload()
  if(await page.locator('.walkthrough-dock').count()){ await click('Skip'); await page.locator('.walkthrough-dock').waitFor({state:'detached'}) }
  await click('Staff & Invitations')
  await click('Settings')
  await page.getByRole('button',{name:'Organization Users',exact:true}).waitFor()
  await page.getByRole('button',{name:'Organization Defaults',exact:true}).waitFor()
  await click('Staff & Invitations')
  await see('Coach Selamawit')
  await see('Coach Robel')
  // Assign an additional Branch Manager role to Coach Robel via modal
  await click('Assign role')
  await page.locator('dialog[open]').getByLabel('Staff member').selectOption('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3')
  await page.locator('dialog[open]').getByLabel('Role template').selectOption('branch_manager')
  await page.locator('dialog[open]').getByLabel('Branch',{exact:true}).selectOption('33333333-3333-3333-3333-333333333333')
  await page.locator('dialog[open]').getByLabel('Register athletes').check()
  await page.locator('dialog[open]').getByRole('button',{name:'Assign role',exact:true}).click()
  await see('Role assigned successfully.')
  // Edit Coach Robel's assignment via modal -> switch to Yeka Branch & reset to defaults
  await page.getByRole('button',{name:'Edit Coach Robel'}).first().click()
  await page.locator('dialog[open]').getByLabel('Branch',{exact:true}).selectOption('44444444-4444-4444-4444-444444444444')
  await page.locator('dialog[open]').getByRole('button',{name:'Reset to defaults',exact:true}).click()
  await page.locator('dialog[open]').getByRole('button',{name:'Save changes',exact:true}).click()
  await see('Role assignment updated.')
  await see('Yeka Branch')
  // Attempting to delete last active Org Admin shows friendly conflict alert
  await page.getByRole('button',{name:'Delete Admin Selam'}).first().click()
  await click('Confirm delete')
  await page.getByText(/Cannot remove or downgrade the last active Organization Administrator/).waitFor()
  // Delete Coach Robel's extra assignment cleanly
  await page.getByRole('button',{name:'Delete Coach Robel'}).last().click()
  await click('Confirm delete')
  await see('Role assignment removed.')
  const staffSessionKeys = await page.evaluate(() => Object.keys(sessionStorage).filter(k => /^ams:staff:/.test(k)))
  assert.deepEqual(staffSessionKeys, [], 'Zero sessionStorage operational persistence for Staff & Roles')
  // Org Admin (branch_id: null) invites a Branch Manager to Bole Branch and sees it in the list
  await page.getByRole('tab',{name:'Invitations',exact:true}).click()
  await page.getByLabel('Recipient email').fill('bm.bole@addisyouth.et')
  await page.getByLabel('Staff role').selectOption('branch_manager')
  await page.getByLabel('Invitation branch').selectOption('33333333-3333-3333-3333-333333333333')
  await page.getByLabel(/Record assessment attempts/).check()
  await click('Issue invitation')
  await see('bm.bole@addisyouth.et')
  await page.getByText('Branch Manager · Bole Branch', { exact: false }).first().waitFor()
  assert.equal(await page.getByText('branch_manager', { exact: true }).count(), 0)
  assert.equal(await page.getByText('register_athletes', { exact: true }).count(), 0)
  assert.equal(await page.getByText('manage_invitations', { exact: true }).count(), 0)
  console.log('Live Staff & Roles directory (Assign role / Edit / Delete modals, last_org_admin guard) and Org Admin Branch Manager invitation passed')
  console.log('Invitation fixtures, wrong account, replay, uncertain acceptance, retry, filtering and revoke passed')
  await click('Athletes')
  // Roster-first Athletes: zero 5-tab bar
  assert.equal(await page.getByRole('button',{name:'Registration & Roster',exact:true}).count(),0)
  assert.equal(await page.getByRole('button',{name:'Consent & Photo',exact:true}).count(),0)
  assert.equal(await page.getByRole('button',{name:'Transfers',exact:true}).count(),0)
  assert.equal(await page.getByRole('button',{name:'Import past results',exact:true}).count(),0)
  await page.getByText(/No athletes registered in this organization yet/).waitFor()
  // Open Register athlete modal -> private lookup + provisional duplicate flow
  await page.getByRole('button',{name:'Register athlete',exact:true}).first().click()
  const regModal = page.locator('dialog[open]')
  await regModal.getByLabel('AMS number or QR code (optional)').fill('AMS-9999-0000')
  await regModal.getByRole('button',{name:'Check existing identity',exact:true}).click()
  await see('No matching identity found for that code.')
  await regModal.getByLabel('AMS number or QR code (optional)').fill('AMS-2026-0101')
  await regModal.getByRole('button',{name:'Check existing identity',exact:true}).click()
  await regModal.getByText(/Confirmed AMS identity:/).waitFor()
  await regModal.getByLabel('AMS number or QR code (optional)').fill('')
  await regModal.getByLabel('Given name').fill('Dawit')
  await regModal.getByLabel("Father's name",{exact:true}).fill('Bekele')
  await regModal.getByLabel("Grandfather's name").fill('Tadesse')
  await regModal.getByLabel('Date of birth · Gregorian').fill('2012-04-15')
  await regModal.getByRole('button',{name:'Photo declined',exact:true}).click()
  assert.equal(await regModal.getByLabel('Profile photo filename').count(),0)
  await regModal.getByRole('button',{name:'Create athlete enrolment',exact:true}).click()
  await see('Dawit Bekele Tadesse')
  // Register Abebe Tilahun Kebede with explicit consent & photo (defaults unchecked to prevent fabricated guardian consent)
  await page.getByRole('button',{name:'Register athlete',exact:true}).first().click()
  await regModal.getByRole('button',{name:'Photo permitted',exact:true}).click()
  assert.equal(await regModal.getByLabel('Assessment & registration consent granted').isChecked(), false)
  await regModal.getByLabel('Assessment & registration consent granted').check()
  await regModal.getByLabel(/Authorizing person/).fill('Tilahun Kebede')
  await regModal.getByLabel('Given name').fill('Abebe')
  await regModal.getByLabel("Father's name",{exact:true}).fill('Tilahun')
  await regModal.getByLabel("Grandfather's name").fill('Kebede')
  await regModal.getByLabel('Date of birth · Gregorian').fill('2013-06-12')
  await regModal.getByLabel('Profile photo filename').fill('abebe.jpg')
  await regModal.getByRole('button',{name:'Create athlete enrolment',exact:true}).click()
  await see('Abebe Tilahun Kebede')
  // Duplicate check on Dawit -> Continue provisionally -> pending attempt -> merge
  await page.getByRole('button',{name:'Register athlete',exact:true}).first().click()
  await regModal.getByLabel('Given name').fill('Dawit')
  await regModal.getByLabel("Father's name",{exact:true}).fill('Bekele')
  await regModal.getByLabel("Grandfather's name").fill('Tadesse')
  await regModal.getByLabel('Date of birth · Gregorian').fill('2012-04-15')
  await regModal.getByRole('button',{name:'Check existing identity',exact:true}).click()
  await regModal.getByText(/Possible duplicate identity detected/).waitFor()
  await regModal.getByRole('button',{name:'Continue provisionally',exact:true}).click()
  await page.getByText(/Provisional · Pending review/).first().waitFor()
  await page.getByText(/Official results are unavailable while identity verification is pending/).waitFor()
  await click('Record pending attempt')
  await page.getByText(/Attempts preserved: 1 .*Pending/).waitFor()
  await click('Confirm same-org merge')
  await page.getByText(/Attempts preserved: 1 .*Official/).waitFor()
  await page.getByText(/Duplicate resolved and merged/).waitFor()
  // Per-row action menu (⋮) -> View profile
  await page.getByRole('button',{name:'Actions for Abebe Tilahun Kebede'}).first().click()
  await page.getByRole('menuitem',{name:'View profile'}).click()
  await page.getByRole('button',{name:'Parent & Guardian',exact:true}).waitFor()
  await click('Parent & Guardian')
  await page.getByLabel('Guardian full name').fill('Tigist Kebede')
  await page.getByLabel('Primary phone').fill('+251 911 223 344')
  await page.getByLabel('Sub-city / Woreda address').fill('Bole Sub-city, Woreda 03')
  await click('Save guardian')
  await see('Tigist Kebede')
  await see('Primary guardian')
  await click('Health, Diet & Context')
  await page.getByLabel('Height (cm)').fill('166')
  await page.getByLabel('Weight (kg)').fill('54')
  await page.getByLabel('Primary position').fill('Central Midfielder')
  await page.getByLabel('Dietary notes').fill('High hydration on match days')
  await click('Save health & diet context')
  await page.getByText(/Health, diet and context saved/).waitFor()
  await click('Initial Baseline Tests')
  await page.getByLabel('Value').fill('3.38')
  await page.getByLabel('Measurement method').selectOption('timing_gate')
  await click('Record baseline')
  await see('20m Sprint · 3.38 s')
  await page.locator('article .pill',{hasText:'Timing gate'}).waitFor()
  await page.getByLabel('Value').fill('3.50')
  await page.getByLabel('Measurement method').selectOption('manual_stopwatch')
  await click('Record baseline')
  await page.locator('article .pill',{hasText:'Manual stopwatch'}).waitFor()
  await page.getByRole('radio',{name:'Switch to Amharic'}).click()
  await see('ወላጅ እና አሳዳጊ')
  await page.getByRole('radio',{name:'Switch to English'}).click()
  await click('Back to roster')
  console.log('Athlete Profile (Identity, Parent & Guardian, Health/Diet Context, Initial Baselines + method badges + Amharic) passed')
  // Per-row action menu (⋮) -> non-provisional athlete without case_id must refuse escalating athlete_id as case_id
  await page.getByRole('button',{name:'Actions for Abebe Tilahun Kebede'}).first().click()
  await page.getByRole('menuitem',{name:'Escalate identity dispute'}).click()
  await page.getByLabel('Escalation reason').fill('Should be blocked without active identity case')
  await click('Submit escalation')
  await page.getByRole('alert').first().waitFor()
  // Register provisional duplicate for Abebe (generates authoritative case_id) and escalate that genuine identity case
  await page.getByRole('button',{name:'Register athlete',exact:true}).first().click()
  await regModal.getByLabel('Given name').fill('Abebe')
  await regModal.getByLabel("Father's name",{exact:true}).fill('Tilahun')
  await regModal.getByLabel("Grandfather's name").fill('Kebede')
  await regModal.getByLabel('Date of birth · Gregorian').fill('2013-06-12')
  await regModal.getByRole('button',{name:'Check existing identity',exact:true}).click()
  await regModal.getByText(/Possible duplicate identity detected/).waitFor()
  await regModal.getByRole('button',{name:'Continue provisionally',exact:true}).click()
  await page.getByText(/Provisional · Pending review/).first().waitFor()
  await page.getByRole('button',{name:'Actions for Abebe Tilahun Kebede'}).first().click()
  await page.getByRole('menuitem',{name:'Escalate identity dispute'}).click()
  await page.getByLabel('Escalation reason').fill('Conflicting birth year in district record')
  await click('Submit escalation')
  await page.getByText(/Disputed · Awaiting System Administrator review/).waitFor()
  // Per-row action menu (⋮) -> Consent & photo modal
  await page.getByRole('button',{name:'Actions for Abebe Tilahun Kebede'}).first().click()
  await page.getByRole('menuitem',{name:'Consent & photo'}).click()
  const modal = page.locator('dialog[open]')
  assert.equal(await modal.getByRole('button',{name:'Adult self-consent'}).count(),0)
  await modal.getByLabel('Guardian or decision maker').fill('Tilahun Kebede')
  await modal.getByLabel('Identification photo').check()
  await modal.getByLabel('Optional media use').check()
  await modal.getByRole('button',{name:'Save consent decision',exact:true}).click()
  await modal.getByText('Consent recorded by purpose.').waitFor()
  await modal.getByRole('button',{name:'Withdraw Optional media use',exact:true}).click()
  await modal.getByText(/Purpose withdrawn. Remaining granted purposes stay active./).waitFor()
  await modal.getByLabel('Proposed replacement photo').fill('abebe-2026.jpg')
  await modal.getByRole('button',{name:'Request photo replacement',exact:true}).click()
  await modal.getByText(/Pending identity confirmation/).waitFor()
  await modal.getByRole('button',{name:'Confirm photo replacement',exact:true}).click()
  await modal.getByText('Photo replacement confirmed.').waitFor()
  await modal.getByRole('button',{name:'Withdraw Identification photo',exact:true}).click()
  await modal.getByText(/Identification photo permission is withdrawn. Upload control is hidden./).waitFor()
  assert.equal(await modal.getByLabel('Proposed replacement photo').count(),0)
  await modal.getByRole('button',{name:'Close',exact:true}).click()
  // Per-row action menu (⋮) -> Transfer athlete modal
  await page.getByRole('button',{name:'Actions for Abebe Tilahun Kebede'}).first().click()
  await page.getByRole('menuitem',{name:'Transfer athlete'}).click()
  await modal.getByText(/No transfer or enrolment requests for this organization yet/).waitFor()
  await modal.getByLabel('Receiving organization ID').fill('20000000-0000-4000-8000-000000000502')
  await modal.getByRole('button',{name:'Start transfer request',exact:true}).click()
  await modal.getByText(/Pending request grants no preview of private results/).waitFor()
  assert(!(await modal.getByLabel('Share development priorities (optional)').isChecked()))
  assert.equal(await modal.getByRole('button',{name:'Simulate 24h',exact:true}).count(),0)
  assert.equal(await modal.getByRole('button',{name:'Simulate 48h',exact:true}).count(),0)
  assert.equal(await modal.getByRole('button',{name:'Escalate 72h',exact:true}).count(),0)
  await modal.getByRole('button',{name:'Approve transfer',exact:true}).click()
  await modal.getByText(/2026-01-18/).waitFor()
  await modal.getByText(/Incompatible method kept separate/).waitFor()
  assert.equal(await modal.getByText(/2026-04-12/).count(),0)
  await modal.getByRole('heading',{name:'Archived athletes'}).waitFor()
  await modal.getByRole('button',{name:'Close',exact:true}).click()
  // Import roster modal (drag-and-drop CSV / Excel; example template includes zero fabricated photo/consent)
  await page.getByRole('button',{name:'Import roster',exact:true}).first().click()
  await modal.getByText(/Drop your \.xlsx or \.csv roster file here/).waitFor()
  await modal.getByRole('button',{name:'Load example CSV template',exact:true}).click()
  assert(await modal.getByRole('button',{name:/Import 0 ready/}).isDisabled(), 'Example template must not preload fabricated consent/photo')
  await modal.getByLabel('Row 2 photo reference').fill('samuel-2026.jpg')
  await modal.getByLabel('Confirm Row 2 consent on file').check()
  await modal.getByRole('button',{name:'Import 1 ready row(s)',exact:true}).click()
  await modal.getByText(/Imported 1 ready row/).waitFor()
  await modal.getByLabel("Fix Row 4 grandfather's name").fill('Tesfaye')
  await modal.getByLabel('Row 4 photo reference').fill('meron-2026.jpg')
  await modal.getByLabel('Confirm Row 4 consent on file').check()
  await modal.getByLabel('Fix Row 5 birth date').fill('2012-08-19')
  await modal.getByLabel('Row 5 photo reference').fill('yonas-2026.jpg')
  await modal.getByLabel('Confirm Row 5 consent on file').check()
  await modal.getByRole('button',{name:'Import 2 ready row(s)',exact:true}).click()
  await modal.getByText(/Imported 2 ready row/).waitFor()
  await modal.getByRole('button',{name:'Close',exact:true}).click()
  await see('Samuel Tadesse Girma')
  await see('Meron Kebede Tesfaye')
  await see('Yonas Alemu Desta')
  // Import past results moved to Events & Capture header modal
  await click('Events & Capture')
  await page.getByRole('button',{name:'Import past results',exact:true}).first().click()
  await modal.getByText(/No historical result import batches yet/).waitFor()
  await modal.getByRole('button',{name:'Load example historical CSV',exact:true}).click()
  await modal.getByRole('button',{name:'Approve 2 ready rows',exact:true}).click()
  await modal.getByText(/Approved 2 ready rows/).waitFor()
  await modal.getByRole('checkbox',{name:/Samuel Tadesse Girma/}).check()
  await modal.getByRole('button',{name:'Reverse selected rows',exact:true}).click()
  await modal.getByText(/Affected rows: 1 · Unaffected rows: 1/).waitFor()
  await modal.getByLabel('Reversal reason').fill('Unit conversion check')
  await modal.getByRole('button',{name:'Send reversal for review',exact:true}).click()
  await modal.getByText(/Pending second-reviewer approval/).waitFor()
  await modal.getByRole('button',{name:'Approve reversal (second reviewer)',exact:true}).click()
  await modal.getByText('Import corrected results').first().waitFor()
  await modal.getByRole('button',{name:'Close',exact:true}).click()
  const stage4SessionKeys = await page.evaluate(() => Object.keys(sessionStorage).filter(k => /^ams:(athletes|consent|transfers):/.test(k)))
  assert.deepEqual(stage4SessionKeys, [], 'Zero sessionStorage operational persistence for athletes/consent/transfers')
  console.log('Stage 4.1-4.6 Roster-first Athletes (modals + row menu + integrated consent), Roster Import, and Events & Capture Historical Import passed')
  await click('Protocol Library')
  assert.equal(await page.getByRole('button',{name:'Structured entry & scoring',exact:true}).count(),0)
  assert.equal(await page.getByRole('button',{name:'Release notices',exact:true}).count(),0)
  assert.equal(await page.getByRole('button',{name:'Standards & Local Protocols',exact:true}).count(),0)
  await page.getByRole('button',{name:'New local protocol'}).first().waitFor()
  await page.getByRole('button',{name:/Validation exceptions/i}).first().waitFor()
  assert.equal(await page.getByText(/505 Change of Direction/).count(),0)
  await page.getByLabel('Category').selectOption('Speed')
  await see('20m Linear Sprint')
  await page.getByRole('button',{name:'Duplicate to local',exact:true}).first().click()
  await page.getByText(/20m Linear Sprint \(Local copy\)/).first().waitFor()
  await page.getByText(/Local copy — has its own identity/).waitFor()
  await page.getByRole('button',{name:'Publish version',exact:true}).first().click()
  await page.getByText(/Local protocol published/).waitFor()
  await page.getByRole('button',{name:'Create new version',exact:true}).first().click()
  await page.getByText(/Draft v2 created/).waitFor()
  await page.reload()
  await click('Protocol Library')
  await page.getByText(/20m Linear Sprint \(Local copy\)/).first().waitFor()
  await page.getByRole('button',{name:'View details & scoring preview',exact:true}).first().click()
  await page.getByText(/Winning attempt: Attempt 2/).waitFor()
  await page.getByText(/Unavailable — missing input/).waitFor()
  await click('Independent best values')
  await page.getByText(/1.88 s · Attempt 1/).waitFor()
  await page.getByText(/3.38 s · Attempt 2/).waitFor()
  await page.getByText(/excluded from aggregate reports/i).first().waitFor()
  await page.getByRole('button',{name:/Validation exceptions/i}).click()
  const valModal = page.locator('dialog[open]')
  await valModal.getByText('Valid but incompatible').first().waitFor()
  await valModal.getByText('Protocol deviation').first().waitFor()
  await valModal.getByText(/Override disabled — wrong distance or timing method/).first().waitFor()
  await valModal.getByLabel('Outlier review reason').first().fill('Gate calibration confirmed by lead')
  await valModal.getByRole('button',{name:'Approve outlier',exact:true}).first().click()
  await valModal.getByText(/Outlier exception approved. Original reading and decision history preserved./).waitFor()
  await valModal.getByText(/Original reading preserved: 2.74 s/).waitFor()
  await valModal.getByRole('button',{name:'Close',exact:true}).click()
  const stage5SessionKeys = await page.evaluate(() => Object.keys(sessionStorage).filter(k => /^ams:(protocols|events):/.test(k)))
  assert.deepEqual(stage5SessionKeys, [], 'Zero sessionStorage operational persistence for protocols/events')
  console.log('Stage 5.1-5.4 catalogue-first protocol library (zero 2-tab bar), modal authoring, inline scoring preview and validation exceptions modal passed')
  await click('Events & Capture')
  assert.equal(await page.getByRole('button',{name:'Events & attendance',exact:true}).count(),0)
  assert.equal(await page.getByRole('button',{name:'Offline & readiness',exact:true}).count(),0)
  await page.getByRole('button',{name:'New event'}).first().click()
  const evModal = page.locator('dialog[open]')
  await evModal.getByLabel('Event title').fill('U17 Sprint Retest')
  await evModal.getByRole('button',{name:'Create event',exact:true}).click()
  await page.getByText(/Solo event created/).waitFor()
  await page.getByRole('button',{name:'Mark present (deferred)'}).first().click()
  await page.getByText(/Shared attendance updated/).waitFor()
  await see('Present · Deferred')
  assert.equal(await page.getByRole('button',{name:'Simulate offline',exact:true}).count(),0)
  assert.equal(await page.getByRole('button',{name:'Simulate stale roster',exact:true}).count(),0)
  await click('Prepare for offline use')
  await page.getByText(/ready for offline use/i).waitFor()
  await page.context().setOffline(true)
  await page.evaluate(() => window.dispatchEvent(new Event('offline')))
  await page.getByLabel('Concern or deferral reason').fill('Calf tightness during warm-up')
  await click('Record deferral')
  await see('Saved on this device')
  await page.getByText(/Warning before signing out: you have unsynced changes/).waitFor()
  await page.context().setOffline(false)
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await click('Sync pending changes')
  await page.getByText(/Relayed to lead across stations/).waitFor()
  await page.getByRole('button',{name:'Record Attempts',exact:true}).click()
  assert.equal(await page.getByRole('button',{name:'Simulate concurrent device save',exact:true}).count(),0)
  await click('Save attempt')
  assert.equal(await page.getByRole('button',{name:'Same run'}).count(),0)
  await click('Retry last submission')
  await page.getByText(/no duplicate attempt created/).waitFor()
  assert.equal(await page.locator('article').count(),1)
  await page.getByRole('button',{name:'Review & Finalize',exact:true}).click()
  await see('Synced (not confirmed)')
  await see('Pending Review')
  await click('Resolve conflict')
  await page.getByRole('button',{name:'Confirm station',exact:true}).first().click()
  await page.getByLabel('Late review reason').fill('Verified against station paper backup')
  await click('Accept late entry')
  await page.getByLabel('Override reason (required for unconfirmed stations)').fill('Coach phone battery died after full sync')
  await click('Finalize with reasoned override')
  await page.getByText(/OFFICIAL-V1-LOCKED/).waitFor()
  assert.equal(await page.getByRole('button',{name:'Simulate reconnect after finalization',exact:true}).count(),0)
  console.log('Stage 6.1-6.4 events-list first + 3-step workspace, real offline capture, P82 runs and reliable finalization (zero simulator buttons) passed')
  await click('Development & Recovery')
  assert.equal(await page.getByRole('button',{name:'Pre-injury reference',exact:true}).count(),0)
  assert.equal(await page.getByRole('button',{name:'Peer comparison',exact:true}).count(),0)
  assert.equal(await page.getByRole('button',{name:'Athlete access (Phase 2)',exact:true}).count(),0)
  await see('Separate incompatible series')
  await page.getByText(/Handheld stopwatch \(incompatible\)/).waitFor()
  await page.getByLabel('Retest review note').fill('Achieved 3.29 s on electronic gates')
  await page.getByRole('button',{name:'Mark objective achieved'}).first().click()
  await page.getByText(/Objective review recorded independently/).waitFor()
  await see('Achieved')
  await see('In progress')
  console.log('Stage 7.1 source-labelled trends, separate incompatible series and independent IDP reviews passed')
  await page.getByRole('button',{name:'Recovery & Availability',exact:true}).click()
  assert.equal(await page.getByRole('button',{name:'Station coach (limited view)',exact:true}).count(),0)
  assert.equal(await page.getByRole('button',{name:'Record injury-related nonparticipation'}).count(),0)
  await page.getByRole('button',{name:'Entry disabled (Restricted)'}).first().waitFor()
  await page.getByText(/Record injury-related nonparticipation during an assessment event as a station deferral/).first().waitFor()
  await page.getByRole('button',{name:'Record authorized clearance'}).first().click()
  await page.getByText(/Authorized clearance recorded for one episode/).waitFor()
  await see('1 active')
  await see('Active episode')
  console.log('Stage 7.2 availability, restricted entry, injury nonparticipation and independent clearance (no demo toggle) passed')
  await page.getByRole('button',{name:/Pre-injury reference baseline/}).click()
  await page.getByText(/Handheld stopwatch \(imported · incompatible\)/).waitFor()
  await page.getByText(/Median of 3 most recent comparable/).waitFor()
  await click('Use Personal Best')
  await click('Confirm alternative reference')
  await page.getByText(/Override reason is required/).waitFor()
  await page.getByLabel('Override reason (required for alternative reference)').fill('Peaked prior to fatigue block')
  await click('Confirm alternative reference')
  await page.getByText(/Personal Best retained/).waitFor()
  await click('2 valid comparable')
  assert.equal(await page.getByText(/Median of 3 most recent comparable/).count(),0)
  await click('0 valid comparable')
  await see('Unavailable')
  await page.getByText(/Tracking progress from first authorized recovery assessment/).waitFor()
  console.log('Stage 7.3 pre-injury references (0-3 valid) folded inside Recovery & Availability, override reason, PB retention and incompatible exclusion passed')
  await page.locator('aside').getByRole('button',{name:'Athletes'}).click()
  if (await page.getByRole('button',{name:'Actions for Samuel Tadesse Girma'}).count() === 0) {
    await page.getByRole('button',{name:'Register athlete',exact:true}).first().click()
    const pModal = page.locator('dialog[open]')
    await pModal.getByLabel('Given name').fill('Samuel')
    await pModal.getByLabel("Father's name", { exact: true }).fill('Tadesse')
    await pModal.getByLabel("Grandfather's name", { exact: true }).fill('Girma')
    await pModal.getByRole('button',{name:'Create athlete enrolment',exact:true}).click()
  }
  await page.getByRole('button',{name:'Actions for Samuel Tadesse Girma'}).first().click()
  await page.getByRole('menuitem',{name:'View profile'}).click()
  await page.getByRole('button',{name:'Peer Benchmarks',exact:true}).click()
  await see('Samuel Tadesse Girma · 3.34 s')
  await page.getByText(/Developing — Upper Band/).waitFor()
  await see('Band Version v1.0 (Preserved)')
  await page.getByLabel('Position').selectOption('goalkeepers')
  await see('Insufficient sample')
  assert.equal(await page.getByText(/Developing — Upper Band/).count(),0)
  await page.getByLabel('Position').selectOption('all')
  await page.getByLabel('Comparison scope').selectOption('branch')
  await page.getByText(/n = 14/).waitFor()
  console.log('Stage 7.4 peer cohort suppression (<10), approved performance bands and preserved historical band versions inside Athlete Profile passed')
  await page.getByRole('button',{name:'Athlete Access',exact:true}).click()
  await page.getByLabel('Identity verification reference').waitFor()
  await see('No automatic access')
  await see('Sibling isolated')
  await click('Submit personal access request')
  await click('Reject request')
  await page.getByText(/Personal access request was rejected/).waitFor()
  await click('Verify identity & approve transition')
  await see('Verified transition')
  await see('3.34 s (2026-06-12)')
  console.log('Stage 10.1 Phase 2 athlete read-only summary inside Athlete Profile, sibling isolation, birthday without auto-access, rejected request and verified transition passed')
  await click('Reports & Exports')
  await page.getByLabel('Report template').waitFor()
  assert.equal(await page.getByRole('button',{name:'District & citywide',exact:true}).count(),0)
  assert.equal(await page.getByRole('button',{name:'Privacy & suppression',exact:true}).count(),0)
  assert.equal(await page.getByRole('button',{name:'Review & release',exact:true}).count(),0)
  assert.equal(await page.getByRole('button',{name:'Recovery access: Removed',exact:true}).count(),0)
  assert.equal(await page.getByLabel('Report template').locator('option').count(),5)
  assert.equal(await page.getByLabel('Report template').locator('option[value="government"]').count(),0)
  assert.equal(await page.getByLabel('Reporting period').locator('option[value="Last 90 days"]').count(),1)
  assert.equal(await page.getByLabel('Reporting period').locator('option[value="2026 Cycle 1 (Jan–Jun)"]').count(),0)
  const logoCheckboxBox = await page.locator('label.check-row input[type="checkbox"]').first().boundingBox()
  assert(logoCheckboxBox && logoCheckboxBox.width <= 22 && logoCheckboxBox.height <= 22, `Expected crisp 18px checkbox, got ${JSON.stringify(logoCheckboxBox)}`)
  await page.getByLabel('Report template').selectOption('individual')
  await click('Export Excel')
  await page.getByText(/Exported Excel/).waitFor()
  await page.getByLabel('Report template').selectOption('organization')
  await page.getByText(/Branch coverage & completion/).first().waitFor()
  console.log('Stage 8.2 Org Admin Reports & Exports (5 org templates, crisp 18px checkboxes, zero 403 tabs, real presets & export) passed')
  await click('Retention & Deletion')
  await page.getByLabel('Decision reason (required for recovery actions)').waitFor()
  assert.equal(await page.getByRole('button',{name:'Release & environment',exact:true}).count(),0)
  assert.equal(await page.getByRole('button',{name:'Expired access rehearsal',exact:true}).count(),0)
  await page.getByText(/Restoration unavailable — irreversible or past recovery expiry/).first().waitFor()
  await page.getByLabel('Decision reason (required for recovery actions)').fill('Athlete returned within recovery window')
  await click('Restore recoverable record')
  await see('Restored')
  console.log('Stage 9.1 category retention (zero tab bar), archive/anonymize/permanent deletion and recovery (no rehearsal toggle) passed')
  await page.setViewportSize({width:390,height:844})
  await click('Open navigation')
  await page.locator('dialog[open]').getByRole('button',{name:'Events & Capture'}).click()
  await page.getByRole('button',{name:'Open event'}).first().click()
  await page.getByRole('button',{name:'Record Attempts',exact:true}).waitFor()
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  assert.ok(overflow <= 2, `Unexpected phone horizontal overflow: ${overflow}px`)
  await page.getByRole('button',{name:'Record Attempts',exact:true}).click()
  await click('Save attempt')
  await page.locator('[role="status"]').first().waitFor()
  await page.getByRole('button',{name:'Attendance & Offline Prep',exact:true}).click()
  await page.context().setOffline(true)
  await page.evaluate(() => window.dispatchEvent(new Event('offline')))
  await page.getByLabel('Concern or deferral reason').fill('Phone degraded link deferral')
  await click('Record deferral')
  await see('Saved on this device')
  await page.waitForTimeout(200)
  await page.context().setOffline(false)
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await click('Sync pending changes')
  await page.getByText(/Relayed to lead across stations/).first().waitFor()
  await page.getByRole('radio',{name:'Switch to Amharic'}).click()
  await page.getByText(/መገኘት እና ከመስመር ውጭ ዝግጅት/).first().waitFor()
  await page.getByRole('radio',{name:'Switch to English'}).click()
  await page.getByText(/Attendance & Offline Prep/).first().waitFor()
  assert.ok(await page.locator('main').count() === 1)
  assert.ok(await page.locator('[aria-current="page"]').count() >= 1)
  await page.setViewportSize({width:1280,height:800})
  console.log('Stage 9.2 phone entry (390px), assistive controls, English/Amharic switching and interrupted offline session passed')

  // Sprint 2 (13.1-13.3): Private Storage upload/signed preview/ID purge, real PDF/Excel downloads, and IndexedDB offline persistence + SW
  assert(existsSync(new URL('./dist/sw.js', import.meta.url)), 'Service worker dist/sw.js was not emitted into build output')
  await page.locator('aside').getByRole('button',{name:'Athletes'}).click()
  const tinyPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=', 'base64')
  const storageBeforeSelect = rpcCalls.storage_media_command
  await page.getByRole('button',{name:'Register athlete',exact:true}).first().click()
  const s2Modal = page.locator('dialog[open]')
  await s2Modal.getByLabel('Upload profile photo').setInputFiles({ name: 'athlete-id.png', mimeType: 'image/png', buffer: tinyPng })
  await s2Modal.getByText(/Photo ready · Uploads on save/).waitFor()
  assert.equal(rpcCalls.storage_media_command, storageBeforeSelect, 'prepare_upload must NOT run before athlete registration')
  await s2Modal.getByLabel('Given name').fill('Abebe')
  await s2Modal.getByLabel("Father's name", { exact: true }).fill('Tilahun')
  await s2Modal.getByLabel("Grandfather's name", { exact: true }).fill('Kebede')
  await s2Modal.getByRole('button',{name:'Create athlete enrolment',exact:true}).click()
  await s2Modal.waitFor({ state: 'detached' })
  assert(rpcCalls.storage_media_command >= storageBeforeSelect + 2, 'Profile photo upload must run after athlete registration with real athlete_id')
  await page.getByRole('button',{name:'Register athlete',exact:true}).first().click()
  await s2Modal.getByRole('button',{name:'Photo declined',exact:true}).click()
  assert.equal(await s2Modal.getByLabel('Upload profile photo').count(), 0)
  await s2Modal.getByRole('button',{name:'Close',exact:true}).click()
  await page.getByRole('button',{name:'Actions for Abebe Tilahun Kebede'}).first().click()
  await page.getByRole('menuitem',{name:'Consent & photo'}).click()
  await s2Modal.getByLabel('Upload consent or temporary ID document').setInputFiles({ name: 'temp-id-card.png', mimeType: 'image/png', buffer: tinyPng })
  await s2Modal.getByText(/Temporary ID on file/).waitFor()
  await s2Modal.getByRole('button',{name:'Verify & purge temporary ID',exact:true}).click()
  await s2Modal.getByText(/temporary ID document purged/i).waitFor()
  assert.equal(await s2Modal.getByText(/Temporary ID on file/).count(), 0)
  await s2Modal.getByRole('button',{name:'Close',exact:true}).click()
  assert(rpcCalls.storage_media_command >= 4, 'storage_media_command RPC was not called for private upload & signed URL')

  // 13.2: Real binary .pdf and .xlsx download triggers
  await page.locator('aside').getByRole('button',{name:'Reports & Exports'}).click()
  const pdfDownloadPromise = page.waitForEvent('download')
  await click('Export PDF')
  const pdfDownload = await pdfDownloadPromise
  assert(pdfDownload.suggestedFilename().endsWith('.pdf'), `Expected .pdf download, got ${pdfDownload.suggestedFilename()}`)
  const xlsxDownloadPromise = page.waitForEvent('download')
  await click('Export Excel')
  const xlsxDownload = await xlsxDownloadPromise
  assert(xlsxDownload.suggestedFilename().endsWith('.xlsx'), `Expected .xlsx download, got ${xlsxDownload.suggestedFilename()}`)

  // 13.3: IndexedDB offline queue survives full page.reload() and syncs idempotently on reconnect
  await page.locator('aside').getByRole('button',{name:'Events & Capture'}).click()
  await page.getByRole('button',{name:'Open event'}).first().click()
  await page.context().setOffline(true)
  await page.evaluate(() => window.dispatchEvent(new Event('offline')))
  await page.getByLabel('Concern or deferral reason').fill('IndexedDB reload persistence test deferral')
  await click('Record deferral')
  await see('Saved on this device')
  await page.waitForTimeout(200)
  await page.context().setOffline(false)
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await page.reload()
  await page.locator('aside').getByRole('button',{name:'Events & Capture'}).click()
  await page.getByRole('button',{name:'Open event'}).first().click()
  await page.getByText(/IndexedDB reload persistence test deferral/).waitFor()
  await see('Saved on this device')
  await click('Sync pending changes')
  await page.getByText(/Relayed to lead across stations/).first().waitFor()
  console.log('Sprint 2 (13.1-13.3) private Storage upload/signed preview/ID purge, real PDF/Excel downloads, and IndexedDB offline reload persistence + SW passed')
  await page.locator('aside').getByRole('button',{name:'Org Outlook & Talent ID'}).click()
  await page.getByRole('heading',{name:'Org Outlook & Talent ID',level:1}).waitFor()
  await see('Insufficient sample')
  await click('Org Talent Identification')
  await see('ATH-0412')
  await click('Reveal Athlete Names (Audited)')
  await see('Samuel Tadesse')
  await page.locator('tbody tr').first().click()
  await see('+1.45 SD')
  await page.locator('aside').getByRole('button',{name:'Audit Logs'}).click()
  await see('Organization Audit Logs')
  await see('24h: 7')
  console.log('Org Admin Executive Outlook, Talent ID (blinded + audited reveal + Z-score) and Org Audit Logs passed')

  // Branch Manager locked workspace upgrade: Dashboard, Branch Outlook, Read-Only Athletes (default without override), Read-Only Protocol Library, Read-Only Branch Staff
  context={assignments:[{...yeka,branch_id:'33333333-3333-3333-3333-333333333333',role:'branch_manager',actions:['entry']}]}
  await page.reload()
  await page.locator('.walkthrough-dock').waitFor()
  await see('Step 1 of 9')
  await page.getByRole('heading',{name:'Dashboard',level:1}).waitFor()
  await click('Next')
  await page.getByRole('heading',{name:'Branch Outlook',level:1}).waitFor()
  await click('Skip')
  await page.locator('.walkthrough-dock').waitFor({state:'detached'})
  await see('Cohort / Age Band Benchmark')
  await see('Branch Talent Identification')
  assert.equal(await page.getByLabel('Age band').locator('option[value="U13"]').count(),1)
  assert.equal(await page.getByLabel('Age band').locator('option[value="U15"]').count(),1)
  assert.equal(await page.getByLabel('Age band').locator('option[value="U17"]').count(),1)
  assert.equal(await page.getByLabel('Age band').locator('option[value="U19"]').count(),1)
  assert.equal(await page.getByLabel('Age band').locator('option[value="Senior"]').count(),1)
  assert.equal(await page.getByLabel('Age band').locator('option[value="U14"]').count(),0)
  assert.equal(await page.getByLabel('Age band').locator('option[value="U16"]').count(),0)
  assert.equal(await page.getByLabel('Age band').locator('option[value="U18"]').count(),0)
  assert.equal(await page.locator('aside').getByRole('button',{name:'Staff & Invitations',exact:true}).count(),0)
  assert.equal(await page.locator('aside').getByRole('button',{name:'Organization Setup',exact:true}).count(),0)
  assert.equal(await page.locator('aside').getByRole('button',{name:'Audit Logs',exact:true}).count(),0)
  await page.locator('aside').getByRole('button',{name:'Athletes'}).click()
  await page.getByRole('heading',{name:'Athletes',level:1}).waitFor()
  await page.getByText(/Read-only roster view/).waitFor()
  assert.equal(await page.getByRole('heading',{name:'Register athlete'}).count(),0)
  assert.equal(await page.getByRole('button',{name:'Import roster',exact:true}).count(),0)
  await page.locator('aside').getByRole('button',{name:'Protocol Library'}).click()
  await page.getByRole('heading',{name:'Protocol Library',level:1}).waitFor()
  await see('Branch Testing Reference (Read-Only)')
  assert.equal(await page.getByRole('button',{name:'Create local test',exact:true}).count(),0)
  assert.equal(await page.getByLabel('Age band').locator('option[value="U13"]').count(),1)
  assert.equal(await page.getByLabel('Age band').locator('option[value="U19"]').count(),1)
  assert.equal(await page.getByLabel('Age band').locator('option[value="U14"]').count(),0)
  await page.locator('aside').getByRole('button',{name:'Branch Staff'}).click()
  await page.getByRole('heading',{name:'Branch Staff',level:1}).waitFor()
  await see('Branch Staff Directory')
  await see('Coach Selamawit')
  await see('selam@bole.et')
  assert.equal(await page.getByRole('button',{name:'Issue invitation',exact:true}).count(),0)
  assert.equal(await page.getByRole('button',{name:'Revoke',exact:true}).count(),0)
  console.log('Branch Manager Dashboard, Branch Outlook (canonical age bands), read-only Athletes (no override), read-only Protocol Library and read-only Branch Staff passed')

  context={assignments:[]}
  required=true
  platform=fixtures.get_platform_context
  await page.reload()
  await click('Show QR code')
  assert.equal(await page.locator('aside').count(),0)
  await page.getByLabel('Authenticator code').fill('123456')
  await click('Verify identity')
  await page.locator('.walkthrough-dock').waitFor()
  await see('Step 1 of 7')
  await page.getByRole('heading',{name:'Dashboard',level:1}).waitFor()
  await click('Next')
  await page.getByRole('heading',{name:'Assessment Library',level:1}).waitFor()
  await click('Next')
  await page.getByRole('heading',{name:'Assessment Cycles',level:1}).waitFor()
  await click('Next')
  await page.getByRole('heading',{name:'Organizations',level:1}).waitFor()
  await click('Next')
  await page.getByRole('heading',{name:'Reports & Insights',level:1}).waitFor()
  await click('Next')
  await page.getByRole('heading',{name:'Notifications',level:1}).waitFor()
  await click('Next')
  await page.getByRole('heading',{name:'Settings',level:1}).waitFor()
  await click('Skip')
  await page.locator('.walkthrough-dock').waitFor({state:'detached'})
  await see('Programme Lead Workspace')
  await page.locator('aside').getByRole('button',{name:'Organizations'}).click()
  await see('Bole Youth Academy')
  await page.locator('.chart-list').getByText('On track',{exact:true}).waitFor()
  await see('Yeka FC')
  await page.locator('.chart-list').getByText('Behind',{exact:true}).waitFor()
  await page.locator('aside').getByRole('button',{name:'Reports & Insights'}).click()
  await page.getByRole('heading',{name:'Reports & Insights',level:1}).waitFor()
  await click('Performance Benchmarks')
  await see('Insufficient sample')
  assert.equal(await page.getByRole('button',{name:/Talent Identification|Reveal Athlete/}).count(),0)
  assert.equal(await page.getByText('ATH-0412').count(),0)
  assert(leadCalls.every(([action]) => ['executive_kpis','benchmark_ranking','paired_dumbbell','coverage_funnel','enrolled_organizations'].includes(action)))
  await click('Government & Cycle Reports')
  const leadPage = name => page.locator('aside').getByRole('button',{name,exact:true}).click()
  for (const [state, message] of [['empty','No shared standards yet.'], ['selection','Check your programme selection and try again.'], ['denied','Access denied for this scope.'], ['suppressed','Results withheld for privacy.'], ['failed','Could not load records. Try again.']]) {
    catalogueState = state
    await leadPage('Assessment Library')
    await see(message)
    if (state !== 'failed') {
      await leadPage('Reports & Insights')
      await see('No reporting cycles yet.')
    }
  }
  catalogueState = 'ready'
  await click('Retry')
  await see('No shared standards yet.')
  await leadPage('Reports & Insights')
  await see('No reporting cycles yet.')
  await leadPage('Assessment Library')
  await see('No shared standards yet.')
  assert.deepEqual(sharedOps,[])
  await leadPage('Assessment Cycles')
  await see('No assessment cycles configured yet')
  await leadPage('Dashboard')
  await see('Next action')
  await click('Open Assessment Library')
  await click('Blank draft')
  assert.equal(await page.getByLabel('Test name (English)').inputValue(),'')
  await leadPage('Organizations')
  await leadPage('Assessment Library')
  await click('Research templates')
  await click('Synthetic sprint · research')
  assert.deepEqual(sharedOps,['list_templates'])
  await page.setViewportSize({width:375,height:812})
  await page.getByLabel('Test name (English)').fill('Reviewed sprint')
  await page.getByLabel('Maximum 1').fill('1')
  await click('Save draft')
  await see('Use unique metric codes, units and valid ranges.')
  assert.equal(sharedVersions.length,0)
  assert(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth))
  await page.getByLabel('Maximum 1').fill('12')
  failShared = true
  await click('Save draft')
  await see('Check the definition and approval details.')
  assert.equal(await page.getByLabel('Test name (English)').inputValue(),'Reviewed sprint')
  assert.equal(sharedVersions.length,0)
  failShared = false
  await click('Save draft')
  await see('Draft saved.')
  assert.equal(sharedVersions[0].template_key,'sprint')
  await page.getByLabel('Instructions (English)').fill('Pending local edit')
  sharedVersions[0].draft_revision++
  sharedVersions[0].definition.purpose = 'Second tab edit'
  await click('Save draft')
  await page.getByText(/This draft changed elsewhere/).waitFor()
  assert.equal(await page.getByLabel('Instructions (English)').inputValue(),'Pending local edit')
  assert(await page.getByRole('button',{name:'Save draft'}).isDisabled())
  await click('Reload latest version')
  await page.getByRole('button',{name:'Reload latest version'}).waitFor({state:'detached'})
  assert.equal(await page.getByLabel('Purpose').inputValue(),'Second tab edit')
  await page.getByLabel('Instructions (English)').fill('Observe first contact')
  await click('Save draft')
  await see('Draft saved.')
  await click('Back to library')
  await page.getByText('Reviewed sprint · v1',{exact:true}).click()
  await click('Coach preview')
  await see('Observe first contact')
  await click('Review approval')
  await click('Publish version')
  assert.equal(sharedVersions[0].status,'draft')
  await page.getByLabel('Approval reference').fill('TEST-1')
  await page.getByLabel('Approving authority').fill('Synthetic agency')
  await page.getByLabel('Approval date').fill('2025-01-01')
  failShared = true
  await click('Publish version')
  await see('Check the definition and approval details.')
  assert.equal(sharedVersions[0].status,'draft')
  failShared = false
  sharedVersions[0].draft_revision++
  sharedVersions[0].definition.instructions_en = 'New observation guidance'
  await click('Publish version')
  await page.getByText(/This draft changed elsewhere/).waitFor()
  assert.equal(sharedVersions[0].status,'draft')
  assert(await page.getByRole('button',{name:'Publish version'}).isDisabled())
  await click('Reload latest version')
  await click('Coach preview')
  await see('New observation guidance')
  await click('Review approval')
  assert.equal(await page.getByLabel('Approval reference').inputValue(),'')
  await page.getByLabel('Approval reference').fill('TEST-1')
  await page.getByLabel('Approving authority').fill('Synthetic agency')
  await page.getByLabel('Approval date').fill('2025-01-01')
  losePublicationReceipt = true
  await click('Publish version')
  await see('Could not confirm this request. Check version history before retrying.')
  assert.equal(sharedVersions[0].status,'published')
  assert.equal(await page.getByText('Version published.').count(),0)
  losePublicationReceipt = false
  await page.getByLabel('Approval reference').fill('RETRY-IGNORED')
  await click('Publish version')
  await see('Already published. Original approval retained.')
  assert.equal(sharedVersions[0].approval_reference,'TEST-1')
  assert.equal(await page.getByRole('button',{name:'Edit draft'}).count(),0)
  await click('Create new version')
  await see('Draft saved.')
  await page.getByLabel('Test name (English)').fill('Revised sprint')
  await click('Save draft')
  await see('Draft saved.')
  await click('Back to library')
  await see('Revised sprint · v2')
  await page.getByText('Reviewed sprint · v1',{exact:true}).click()
  await see('Synthetic agency · TEST-1 · 2025-01-01')
  assert.equal(sharedVersions[0].definition.name_en,'Reviewed sprint')
  assert.equal(sharedVersions[1].status,'draft')
  assert.equal(sharedVersions[1].approval_reference,null)
  await page.setViewportSize({width:1280,height:800})
  await page.getByRole('radio',{name:'Switch to Amharic'}).click()
  await see('መነሻውን ይመልከቱ')
  await page.getByRole('radio',{name:'Switch to English'}).click()
  await click('Back to library')
  await click('Blank draft')
  for (const [field,value] of [
    ['Test name (English)','Blank start'],['Test name (Amharic)','ሙከራ'],
    ['Purpose','Acceleration'],['Equipment','Gates'],['Eligibility guidance','Ready to train'],
    ['Instructions (English)','Observe start'],['Instructions (Amharic)','መነሻውን ይመልከቱ'],
    ['Measurement method','Electronic'],['Metric code 1','time_s'],['Unit 1','s']
  ]) await page.getByLabel(field,{exact:true}).fill(value)
  await page.getByLabel('Category').selectOption('speed')
  await page.getByLabel('Scoring rule').selectOption('minimum')
  await page.getByLabel('Improvement direction').selectOption('lower_is_better')
  await click('Save draft')
  await see('Draft saved.')
  assert.equal(sharedVersions.at(-1).template_key,null)
  assert.equal(sharedVersions.at(-1).definition.designated_metric,'time_s')
  await page.reload()
  await page.getByRole('heading',{name:'Dashboard',level:1}).waitFor()
  await leadPage('Assessment Library')
  await see('Blank start · v1')
  await see('Reviewed sprint · v1')
  await see('Revised sprint · v2')
  console.log('Shared draft validation, retry, opt-in research, preview, approval and immutable history passed')

  // Checkpoint 4: Assessment Cycles authoring, ordered dates, pinned published shared versions, PT409 conflict, idempotent activation, PT403 denial, reload & 375px check
  await leadPage('Assessment Cycles')
  await see('No assessment cycles configured yet')
  await page.setViewportSize({width:375,height:812})
  await click('Create first assessment cycle')
  await page.getByLabel('Cycle name').fill('2026 Addis Youth Cycle 1')
  await page.getByLabel('Bole Youth Academy · Bole').check()
  await page.getByLabel('Baseline start date').fill('2026-03-01')
  await page.getByLabel('Baseline end date').fill('2026-03-31')
  await page.getByLabel('Retest start date').fill('2026-03-20')
  await page.getByLabel('Retest end date').fill('2026-04-30')
  await click('Create draft cycle')
  await see('Retest window must start after the baseline window ends.')
  assert.equal(assessmentCycles.length,0)
  await page.getByLabel('Retest start date').fill('2026-05-01')
  await page.getByLabel('Retest end date').fill('2026-05-31')
  const protoSelect = page.getByLabel('Add published shared protocol')
  assert.equal(await protoSelect.locator('option', { hasText: 'Revised sprint' }).count(),0)
  await protoSelect.selectOption({ label: 'Reviewed sprint · v1' })
  await click('Pin version')
  await see('v1')
  assert(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth))
  await click('Create draft cycle')
  await see('Cycle draft saved.')
  assert.equal(assessmentCycles.length,1)
  await page.getByLabel('Cycle name').fill('Unsaved local rename')
  assessmentCycles[0].draft_revision++
  assessmentCycles[0].title = 'Second tab cycle update'
  await click('Save cycle draft')
  await see('Cycle draft changed in another session.')
  assert.equal(await page.getByLabel('Cycle name').inputValue(),'Unsaved local rename')
  assert(await page.getByRole('button',{name:'Save cycle draft'}).isDisabled())
  await click('Reload latest cycle')
  await page.getByRole('button',{name:'Reload latest cycle'}).waitFor({state:'detached'})
  assert.equal(await page.getByLabel('Cycle name').inputValue(),'Second tab cycle update')
  loseCycleActivation = true
  await click('Activate cycle')
  await see('Activation did not confirm. Retry safely using the same request to avoid duplicates.')
  loseCycleActivation = false
  await click('Activate cycle')
  await see('Assessment cycle activated. Pinned shared protocol versions are now locked for participating organizations.')
  assert.equal(assessmentCycles.length,1)
  assert.equal(assessmentCycles[0].status,'active')
  assert.equal(await page.getByRole('button',{name:'Activate cycle'}).count(),0)
  await page.setViewportSize({width:1280,height:800})
  await page.reload()
  await page.getByRole('heading',{name:'Dashboard',level:1}).waitFor()
  await leadPage('Assessment Cycles')
  await see('Second tab cycle update')
  denyCycleProgramme = true
  await page.reload()
  await leadPage('Assessment Cycles')
  await see('Access denied for this scope.')
  denyCycleProgramme = false
  console.log('Checkpoint 4 Assessment Cycles authoring, ordered dates, pinned published versions, PT409 conflict, idempotent activation, PT403 denial and reload passed')
  await page.locator('aside').getByRole('button',{name:'Notifications'}).click()
  await page.getByRole('heading',{name:'Notifications',level:1}).waitFor()
  assert.equal(await page.locator('.preferences').count(),0)
  assert.equal(await page.getByRole('button',{name:'Organizations',exact:true}).count(),1)
  assert.equal(await page.getByRole('button',{name:'Athletes',exact:true}).count(),0)
  assert.equal(await page.getByRole('button',{name:'Join workspace',exact:true}).count(),0)
  assert.equal(await page.locator('.status-trigger').count(),0)
  assert.equal(await page.locator('.status').count(),1)
  console.log('Programme Lead Dashboard, Reports & Insights, Organizations, clean Notifications, and single-role static pill passed')

  emptyEnrolment = true
  await leadPage('Settings')
  await page.getByText('Programme Scope', {exact:true}).first().click()
  await see('Selected programme · Assigned programme')
  emptyEnrolment = false
  assert.equal(await page.getByText('2026 Cycle 1').count(),0)
  const secondProgramme = '22222222-2222-4222-8222-222222222222'
  platform={roles:[...fixtures.get_platform_context.roles,{role:'programme_lead',programme_id:secondProgramme}]}
  const beforeChoice = leadCalls.length
  const recheckAccess = () => page.evaluate(() => window.dispatchEvent(new Event('online')))
  await recheckAccess()
  await see('Select an assigned programme to continue.')
  assert.equal(leadCalls.length, beforeChoice)
  const programmePicker = page.getByRole('combobox',{name:'Programme',exact:true})
  await programmePicker.selectOption(secondProgramme)
  await see('Programme Monthly Activity')
  assert.deepEqual(leadCalls.at(-1),['executive_kpis', secondProgramme])
  catalogueState = 'pending'
  await leadPage('Assessment Library')
  await see('Loading records…')
  await programmePicker.selectOption(fixtures.get_platform_context.roles[0].programme_id)
  await see('Programme Monthly Activity')
  releaseCatalogue()
  assert.deepEqual(leadCalls.at(-1),['executive_kpis', fixtures.get_platform_context.roles[0].programme_id])
  platform={roles:[]}
  await recheckAccess()
  await page.locator('aside').getByRole('button',{name:'Join workspace'}).waitFor()
  assert.equal(await page.getByText('Confirmed sprint · v2').count(),0)
  assert.equal(await page.getByText('Programme Monthly Activity').count(),0)
  console.log('Programme selection, stale responses and reassignment checks passed')

  // Strict portal isolation: admin-only account on Staff sign-in is denied cleanly without hinting at admin portal
  platform={roles:[{role:'system_administrator',programme_id:null}]}
  await page.reload()
  await see('Staff sign-in')
  await see('No staff workspace is assigned to this account.')
  const deniedBody = await page.locator('body').innerText()
  assert(!/Ctrl\+Shift\+M|System Admin/i.test(deniedBody), 'Denied staff sign-in leaked admin portal hint')

  // Strict portal isolation: non-admin denied on System Admin Login (Ctrl+Shift+M)
  platform=fixtures.get_platform_context
  await page.keyboard.press('Control+Shift+M')
  await see('System Admin Access')
  await page.getByPlaceholder('Enter access key').fill('COREFIT-SYSADMIN')
  await click('Continue')
  await see('System Admin Login')
  await page.getByLabel('Administrator email').fill('lead@example.invalid')
  await page.locator('input[name="secret"]').fill('synthetic')
  await click('Sign in as System Admin')
  await see('This account does not have System Administrator access.')
  await click('Back to staff sign-in')
  await see('Staff sign-in')

  // Dual-role user (system_administrator + programme_lead) signing in via Staff sign-in lands in Programme Lead, never System Admin
  platform={roles:[{role:'system_administrator',programme_id:null},{role:'programme_lead',programme_id:'11111111-1111-1111-1111-111111111111'}]}
  await signIn('synthetic')
  await see('Programme Lead Workspace')
  await page.getByRole('heading',{name:'Dashboard',level:1}).waitFor()
  assert.equal(await page.locator('.status-trigger').count(),1)
  await page.locator('.status-trigger').click()
  await page.locator('.workspace-menu').waitFor()
  assert.equal(await page.locator('.workspace-menu [role="menuitemradio"]').count(),2)
  assert.equal(await page.locator('.workspace-menu').getByText('Add workspace').count(),0)

  // Step-up modal requires Admin Access Key + fresh 6-digit TOTP when escalating from Staff session to System Admin
  await page.locator('.workspace-menu [role="menuitemradio"]', { hasText: 'System Admin Workspace' }).click()
  await see('Verify System Admin Access')
  await page.locator('.step-up-modal').getByPlaceholder('Enter access key').fill('WRONG-KEY')
  await page.locator('.step-up-modal input[name="stepup-code"]').fill('123456')
  await click('Verify & switch')
  await see('Invalid access key. Try again.')
  await page.locator('.step-up-modal').getByPlaceholder('Enter access key').fill('COREFIT-SYSADMIN')
  await page.locator('.step-up-modal input[name="stepup-code"]').fill('000000')
  await click('Verify & switch')
  await see('Wait for the next 6-digit code in your authenticator app and try again.')
  await page.locator('.step-up-modal input[name="stepup-code"]').fill('123456')
  await click('Verify & switch')
  await page.locator('.walkthrough-dock').waitFor()
  await see('Step 1 of 12')
  console.log('Strict portal isolation, dual-role Workspace Switcher, and privilege step-up verification passed')
  await page.getByRole('heading',{name:'Dashboard',level:1}).waitFor()
  await click('Next')
  await page.getByRole('heading',{name:'System Outlook & Talent ID',level:1}).waitFor()
  await click('Next')
  await page.getByRole('heading',{name:'Organizations',level:1}).waitFor()
  await click('Next')
  await page.getByRole('heading',{name:'Programmes & Leads',level:1}).waitFor()
  await click('Skip')
  await page.locator('.walkthrough-dock').waitFor({state:'detached'})
  await see('System Admin Workspace')
  await page.locator('aside').getByRole('button',{name:'System Health'}).click()
  await see('100%')
  await see('PII-Free Telemetry Sparklines')
  await page.getByRole('button',{name:'Run smoke failure check'}).waitFor()
  await click('Run smoke failure check')
  await page.getByText(/ERR-REL-409/).waitFor()
  assert.equal(await page.getByRole('button',{name:'Promote release to Production'}).isDisabled(),true)
  await click('Re-run smoke tests')
  await see('All checks passed')
  await click('Rehearse upgrade failure')
  await page.getByText(/ERR-UPG-503/).first().waitFor()
  await click('Restore isolated snapshot')
  await page.getByText(/Isolated snapshot restored/).waitFor()
  console.log('Stage 9.3 Release Readiness under System Admin System Health (environment indicators, blocked failed promotion, user-safe errors and isolated snapshot restoration) passed')
  await page.locator('aside').getByRole('button',{name:'Programmes & Leads'}).click()
  await see('Addis Ababa Youth Football')
  await page.locator('aside').getByRole('button',{name:'Transfer Escalations'}).click()
  await see('AMS-2026-0101 · Bole Academy → Yeka FC')
  await page.locator('aside').getByRole('button',{name:'Users'}).click()
  await see('Platform User Directory')
  await see('Dawit Girma · lead@corefit.et')
  await click('Manage programme assignments')
  await page.getByLabel('Staff email').fill('lead@example.test')
  await page.getByRole('button',{name:'Assign Programme Lead',exact:true}).click()
  await see('Assigned Lead (lead@example.test)')
  await click('Remove lead')
  await see('Programme Lead assignment removed.')
  await page.getByText('Assigned Lead (lead@example.test)').waitFor({state:'detached'})
  assert.equal(assignedLead,false)
  await page.locator('aside').getByRole('button',{name:'Audit Logs'}).click()
  await see('Platform Audit Logs')
  await page.locator('aside').getByRole('button',{name:'Settings'}).click()
  await page.getByRole('button',{name:'Platform Policies',exact:true}).waitFor()
  assert.equal(await page.getByRole('button',{name:'All Users',exact:true}).count(),0)
  await page.locator('aside').getByRole('button',{name:'Organizations'}).click()
  await page.getByRole('heading',{name:'Organizations',level:1}).waitFor()
  assert.ok(await page.locator('aside').getByRole('button',{name:'Retention & deletion'}).count()>=1)
  assert.equal(await page.getByRole('button',{name:'Join workspace'}).count(),0)
  assert.equal(await page.getByRole('button',{name:'Getting started'}).count(),0)
  await click('Approve application')
  await see('Main branch · Main site · Administrator invitation prepared')
  await click('New organization')
  await profile('Second Gym')
  await click('Create and prepare invitation')
  await see('Organizations (2)')
  assert.equal(await page.locator('article').count(),2)
  await click('New organization')
  await profile('Second Gym')
  await click('Create and prepare invitation')
  await page.getByRole('alert').waitFor()
  await click('Cancel')
  await see('Organizations (2)')
  await click('Identity resolution')
  await page.getByText(/Abebe Tilahun Kebede/).waitFor()
  await click('Resolve as distinct')
  await see('Resolved · Distinct')
  console.log('Public application, restricted approval, direct creation, duplicate prevention and identity escalation resolution passed')
  await click('Sign out everywhere')
  verified=false
  await signIn('synthetic')
  await page.getByLabel('Authenticator code').fill('123456')
  assert.equal(await page.locator('aside').count(),0)
  await click('Verify identity')
  await page.getByRole('heading',{name:'Dashboard',level:1}).waitFor()
  assert.equal(await page.locator('.walkthrough-dock').count(),0)
  await click('Sign out everywhere')
  await see('Staff sign-in')
  user.id=crypto.randomUUID()
  user.factors=[]
  required=false
  verified=false
  platform={roles:[]}
  console.log('Scope switching, revocation, reminders, enrollment and platform MFA passed')
  await page.clock.install()
  expired=true
  await signIn('synthetic')
  await see('Connect to your organization')
  await click('Notifications')
  assert.equal(await page.getByLabel('Email summary').inputValue(),'Off')
  await page.clock.fastForward(601000)
  await see('Staff sign-in')
  assert.equal(await page.locator('aside').count(),0)
  console.log('Configuration, login failure, email OTP, logout retry and expiry passed')
  assert(rpcCalls.staff_notice_command >= 5, 'staff_notice_command RPC was not called')
  assert(rpcCalls.submit_organization_application >= 1, 'submit_organization_application RPC was not called')
  assert(rpcCalls.organization_provisioning_command >= 3, 'organization_provisioning_command RPC was not called')
  assert(rpcCalls.organization_setup_command >= 3, 'organization_setup_command RPC was not called')
  assert(rpcCalls.staff_permission_command >= 4, 'staff_permission_command RPC was not called')
  assert(rpcCalls.workspace_preferences_command >= 4, 'workspace_preferences_command RPC was not called')
  assert(rpcCalls.athlete_registry_command >= 3, 'athlete_registry_command RPC was not called')
  assert(rpcCalls.athlete_profile_command >= 4, 'athlete_profile_command RPC was not called')
  assert(rpcCalls.identity_resolution_command >= 4, 'identity_resolution_command RPC was not called')
  assert(rpcCalls.consent_evidence_command >= 3, 'consent_evidence_command RPC was not called')
  assert(rpcCalls.transfer_command >= 3, 'transfer_command RPC was not called')
  assert(rpcCalls.roster_import_command >= 2, 'roster_import_command RPC was not called')
  assert(rpcCalls.historical_import_command >= 3, 'historical_import_command RPC was not called')
  assert(rpcCalls.protocol_library_command >= 3, 'protocol_library_command RPC was not called')
  assert(rpcCalls.assessment_scoring_command >= 2, 'assessment_scoring_command RPC was not called')
  assert(rpcCalls.protocol_validation_command >= 2, 'protocol_validation_command RPC was not called')
  assert(rpcCalls.programme_cycle_command >= 5, 'programme_cycle_command RPC was not called')
  assert(rpcCalls.assessment_event_command >= 3, 'assessment_event_command RPC was not called')
  assert(rpcCalls.offline_sync_command >= 2, 'offline_sync_command RPC was not called')
  assert(rpcCalls.attempt_capture_command >= 3, 'attempt_capture_command RPC was not called')
  assert(rpcCalls.event_finalization_command >= 3, 'event_finalization_command RPC was not called')
  assert(rpcCalls.development_plan_command >= 2, 'development_plan_command RPC was not called')
  assert(rpcCalls.recovery_command >= 2, 'recovery_command RPC was not called')
  assert.equal(recordedCalls.filter(c => c.rpc === 'recovery_command' && c.payload.operation === 'update_episode_review').length, 0, 'Nonparticipation must never overwrite clinical episode body_area via update_episode_review')
  assert(rpcCalls.recovery_reference_command >= 4, 'recovery_reference_command RPC was not called')
  assert(rpcCalls.benchmark_command >= 4, 'benchmark_command RPC was not called')
  assert(rpcCalls.report_export_command >= 4, 'report_export_command RPC was not called')
  assert(rpcCalls.retention_command >= 2, 'retention_command RPC was not called')
  assert(rpcCalls.operational_telemetry_command >= 5, 'operational_telemetry_command RPC was not called')
  assert(rpcCalls.athlete_access_command >= 4, 'athlete_access_command RPC was not called')
  assert(rpcCalls.system_outlook_command >= 6, 'system_outlook_command RPC was not called')
  assert(rpcCalls.platform_user_command >= 2, 'platform_user_command RPC was not called')
  assert(rpcCalls.audit_log_command >= 4, 'audit_log_command RPC was not called')
  assert(rpcCalls.system_health_command >= 1, 'system_health_command RPC was not called')
  console.log('Stage 3-10 synthetic RPC calls:', JSON.stringify(rpcCalls))

  // Automated Mobile Responsiveness & Viewport Guardrail Verification (320 / 375 / 430 / 768 / 1280)
  // --- Checkpoint 5 (11.5): Admin Activation Notice -> Authorized Cycle Details -> Coach Events & Validated Capture ---
  const cp5OrgId = '44444444-4444-4444-4444-444444444444'
  const cp5AdminAssignId = '44444444-4444-4444-8444-444444444401'
  const cp5CycleId = '66666666-6666-4666-8666-666666666601'
  const cp5VersionId = sharedVersions.find(v => v.status === 'published')?.version_id ?? '88888888-8888-4888-8888-888888888801'
  assessmentCycles.unshift({
    cycle_id: cp5CycleId,
    programme_id: '11111111-1111-1111-1111-111111111111',
    title: '2026 Youth Football Cycle',
    sport_code: 'football',
    age_groups: ['U15', 'U17'],
    baseline_window: { window_id: '66666666-6666-4666-8666-666666666611', starts_on: '2026-10-01', ends_on: '2026-10-31' },
    retest_window: { window_id: '66666666-6666-4666-8666-666666666612', starts_on: '2026-12-01', ends_on: '2026-12-20' },
    organizations: [{ organization_id: cp5OrgId, organization_name: 'Bole Youth Academy' }],
    requirements: [{
      protocol_id: '88888888-8888-4888-8888-888888888800',
      protocol_version_id: cp5VersionId,
      version_number: 1,
      name_en: '20m Linear Sprint',
      name_am: '20ሜ ሩጫ',
      category: 'speed',
      is_required: true,
      approval_reference: 'MOYS-2026-01',
      approval_authority: 'Addis Ababa Youth Sport Bureau',
      approval_date: '2026-09-15',
    }],
    status: 'active',
    draft_revision: 2,
    activation_request_id: crypto.randomUUID(),
    activated_at: '2026-09-20T08:00:00Z',
    created_at: '2026-09-18T08:00:00Z',
    updated_at: '2026-09-20T08:00:00Z',
  })
  const cp5AdminAssignment = {
    assignment_id: cp5AdminAssignId,
    organization_id: cp5OrgId,
    organization_name: 'Bole Youth Academy',
    role: 'organization_administrator',
    branch_id: null,
    site_id: null,
    team_id: null,
    actions: ['entry', 'finalize', 'register_athletes', 'manage_invitations'],
  }
  const cp5NoticeId = crypto.randomUUID()
  noticeSeed.unshift({
    ...cp5AdminAssignment,
    id: cp5NoticeId,
    occurrence_id: cp5CycleId,
    target_id: cp5CycleId,
    recipient: user.id,
    required_action: 'manage_invitations',
    category: 'administrative',
    channel: 'in_app',
    state: 'delivered',
    due_at: '2026-10-31T12:00:00Z',
    read_at: null,
  })

  expired = false
  verified = true
  required = false
  platform = { roles: [] }
  context = { assignments: [cp5AdminAssignment] }

  const cp5Page = await open(true)
  await cp5Page.setViewportSize({ width: 1280, height: 800 })
  await cp5Page.getByLabel('Staff email').fill(email)
  await cp5Page.getByLabel('Password', { exact: true }).fill('synthetic')
  await cp5Page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await cp5Page.getByRole('heading', { name: 'Dashboard', level: 1 }).waitFor()
  if (await cp5Page.locator('.walkthrough-dock').count()) {
    await cp5Page.getByRole('button', { name: 'Skip', exact: true }).click()
    await cp5Page.locator('.walkthrough-dock').waitFor({ state: 'detached' })
  }

  // 1. Open activation notice -> authorized cycle details (and check 375px mobile overflow)
  await cp5Page.locator('aside').getByRole('button', { name: 'Notifications' }).click()
  await cp5Page.getByText('Assessment cycle activated').waitFor()
  await cp5Page.getByRole('button', { name: 'View cycle requirements' }).click()
  await cp5Page.getByRole('heading', { name: 'Assessment Cycle Requirements', level: 1 }).waitFor()
  await cp5Page.getByRole('heading', { name: '2026 Youth Football Cycle', level: 2 }).waitFor()
  await cp5Page.getByText('2026-10-01 → 2026-10-31').waitFor()
  await cp5Page.getByText('2026-12-01 → 2026-12-20').waitFor()
  await cp5Page.getByText('MOYS-2026-01').waitFor()
  await cp5Page.getByText(/Local protocol copies cannot satisfy required government cycle tests/).waitFor()

  await cp5Page.setViewportSize({ width: 375, height: 812 })
  const cp5CycleOverflow = await cp5Page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)
  assert(cp5CycleOverflow, 'OrgCycles overflowed at 375px')
  await cp5Page.setViewportSize({ width: 1280, height: 800 })

  // 2. Revoked / non-participating denial check
  denyCycleProgramme = true
  await cp5Page.getByRole('button', { name: 'Refresh requirements' }).click()
  await cp5Page.getByText(/Your organization is not participating in this assessment cycle or access has been revoked/).waitFor()
  denyCycleProgramme = false
  await cp5Page.getByRole('button', { name: 'Try again' }).click()
  await cp5Page.getByRole('heading', { name: '2026 Youth Football Cycle', level: 2 }).waitFor()

  // 3. Open in Events & Capture -> create cycle-linked event (modal auto-opens for initialCycleId) -> block local copy pinning
  await cp5Page.getByRole('button', { name: 'Open in Events & Capture' }).click()
  await cp5Page.getByRole('heading', { name: 'Events & Capture', level: 1 }).waitFor()
  const cp5Modal = cp5Page.locator('dialog[open]')
  await cp5Modal.getByLabel('Event title').fill('Bole U16 Cycle Baseline')
  await cp5Modal.getByRole('button', { name: 'Create event', exact: true }).click()
  await cp5Page.getByText('Cycle-linked event created with pinned approved shared protocol versions.').waitFor()
  await cp5Page.getByLabel('Pin protocol to event').selectOption('77777777-7777-4777-8777-777777777771')
  await cp5Page.getByRole('button', { name: 'Pin protocol version' }).click()
  await cp5Page.getByText(/Local protocol copies cannot satisfy required programme cycle tests/).waitFor()

  // 4. Record Attempts -> eligibility, consent & restriction enforcement + idempotent retry
  await cp5Page.getByRole('button', { name: 'Record Attempts', exact: true }).click()
  await cp5Page.getByText(/v1 \(Required\)/).waitFor()
  // Restricted athlete blocked
  await cp5Page.getByLabel('Run athlete').selectOption('Meron Kebede Tesfaye')
  assert(await cp5Page.getByRole('button', { name: 'Save attempt' }).isDisabled())
  await cp5Page.getByText(/active participation restriction/).waitFor()
  // Unconsented / out-of-cohort athlete blocked
  await cp5Page.getByLabel('Run athlete').selectOption('Yonas Alemu Desta')
  assert(await cp5Page.getByRole('button', { name: 'Save attempt' }).isDisabled())
  await cp5Page.getByText(/active assessment consent is required/).waitFor()
  // Eligible athlete saves cleanly and idempotent retry creates zero duplicates
  await cp5Page.getByLabel('Run athlete').selectOption('Samuel Tadesse Girma')
  assert(!(await cp5Page.getByRole('button', { name: 'Save attempt' }).isDisabled()))
  await cp5Page.getByRole('button', { name: 'Save attempt' }).click()
  await cp5Page.getByText('#1 · Samuel Tadesse Girma · 3.38 s').waitFor()
  await cp5Page.getByRole('button', { name: 'Retry last submission' }).click()
  await cp5Page.getByText(/no duplicate attempt created/).waitFor()
  assert.equal(await cp5Page.getByText(/#2 · Samuel Tadesse Girma/).count(), 0)

  // 5. Attendance & Offline Prep -> save offline deferral & reconcile on sync
  await cp5Page.getByRole('button', { name: 'Attendance & Offline Prep', exact: true }).click()
  await cp5Page.getByRole('button', { name: 'Prepare for offline use' }).click()
  await cp5Page.context().setOffline(true)
  await cp5Page.evaluate(() => window.dispatchEvent(new Event('offline')))
  await cp5Page.getByLabel('Concern or deferral reason').fill('Tight calf — deferred until medical check')
  await cp5Page.getByRole('button', { name: 'Record deferral' }).click()
  await cp5Page.getByText('Saved on this device').first().waitFor()
  await cp5Page.context().setOffline(false)
  await cp5Page.evaluate(() => window.dispatchEvent(new Event('online')))
  await cp5Page.getByRole('button', { name: 'Sync pending changes' }).click()
  await cp5Page.getByText('Pending changes synced, restrictions rechecked and relayed across stations.').waitFor()

  // 6. Review & Finalize -> lock event & submit audited result correction
  await cp5Page.getByRole('button', { name: 'Review & Finalize', exact: true }).click()
  await cp5Page.getByRole('button', { name: 'Resolve conflict' }).click()
  await cp5Page.getByRole('button', { name: 'Confirm station' }).first().click()
  await cp5Page.getByRole('button', { name: 'Confirm station' }).first().click()
  await cp5Page.getByRole('button', { name: 'Finalize event' }).click()
  await cp5Page.getByText(/Official results locked at/).waitFor()
  await cp5Page.getByLabel('Corrected value').fill('3.35')
  await cp5Page.getByLabel('Correction reason').fill('Gate calibration offset verified on video')
  await cp5Page.getByRole('button', { name: 'Submit correction request' }).click()
  await cp5Page.getByText('Pending second approval').waitFor()

  // 7. Performance Coach permissions unchanged (no Review & Finalize step, read-only Athletes & Protocol Library)
  context = {
    assignments: [{
      assignment_id: '44444444-4444-4444-8444-444444444402',
      organization_id: cp5OrgId,
      organization_name: 'Bole Youth Academy',
      role: 'performance_coach',
      branch_id: '44444444-4444-4444-8444-444444444410',
      site_id: null,
      team_id: null,
      actions: ['entry'],
    }]
  }
  await cp5Page.reload()
  await cp5Page.getByRole('heading', { name: 'Dashboard', level: 1 }).waitFor()
  if (await cp5Page.locator('.walkthrough-dock').count()) {
    await cp5Page.getByRole('button', { name: 'Skip', exact: true }).click()
    await cp5Page.locator('.walkthrough-dock').waitFor({ state: 'detached' })
  }
  await cp5Page.locator('aside').getByRole('button', { name: 'Events & Capture' }).click()
  await cp5Page.getByRole('heading', { name: 'Events & Capture', level: 1 }).waitFor()
  if (await cp5Page.getByRole('button', { name: 'Open event' }).count() > 0) {
    await cp5Page.getByRole('button', { name: 'Open event' }).first().click()
  }
  assert.equal(await cp5Page.getByRole('button', { name: 'Review & Finalize' }).count(), 0, 'Performance Coach without finalize must not see Review & Finalize')
  await cp5Page.close()
  console.log('Checkpoint 5 (11.5) admin notices, authorized cycle details, version pinning, eligibility/consent/restrictions, offline sync, finalization & coach permissions passed')

  // --- Checkpoint 6 (11.6): Programme Lead Aggregate Monitoring, Suppression, Attribution & Immutable Release Persistence ---
  const cp6ProgId = '11111111-1111-1111-1111-111111111111'
  cp6Reports = new Map()
  cp6Releases = []
  cp6TalentCalls = 0
  expired = false
  verified = true
  required = true
  user.factors = [{ id: 'factor', status: 'verified', factor_type: 'totp' }]
  platform = { roles: [{ role: 'programme_lead', programme_id: cp6ProgId }] }
  context = { assignments: [] }

  const cp6Page = await open(true)
  await cp6Page.setViewportSize({ width: 1280, height: 800 })
  await cp6Page.getByLabel('Staff email').fill(email)
  await cp6Page.getByLabel('Password', { exact: true }).fill('synthetic')
  await cp6Page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await cp6Page.getByRole('heading', { name: 'Dashboard', level: 1 }).waitFor()
  if (await cp6Page.locator('.walkthrough-dock').count()) {
    await cp6Page.getByRole('button', { name: 'Skip', exact: true }).click()
    await cp6Page.locator('.walkthrough-dock').waitFor({ state: 'detached' })
  }

  // 1. Empty state before finalized measurements exist for the active cycle
  await cp6Page.locator('aside').getByRole('button', { name: 'Reports & Insights' }).click()
  await cp6Page.getByRole('heading', { name: 'Reports & Insights', level: 1 }).waitFor()
  await cp6Page.getByText(/No finalized cycle measurements recorded yet/).waitFor()

  // 2. Live aggregate monitoring with district attribution, primary + complementary suppression & exception counts
  cp6Reports.set(cp5CycleId, {
    cycle_id: cp5CycleId,
    programme_id: cp6ProgId,
    title: '2026 Youth Football Cycle',
    sport_code: 'football',
    age_groups: ['U15', 'U17'],
    protocol_version_id: cp5VersionId,
    protocol_name_en: '20m Linear Sprint',
    protocol_name_am: '20ሜ ሩጫ',
    designated_metric: 'sprint_20m_s',
    unit: 's',
    measurement_method: 'Electronic gate',
    improvement_direction: 'lower_is_better',
    status: 'ready',
    summary: { eligible: 36, completed: 30, paired: 24, retest_gap: 6, suppressed: false },
    exceptions: {
      missing_required_tests: 3,
      incompatible_method_results: 2,
      unfinalized_events: 1,
    },
    city_metrics: {
      baseline: { suppressed: false, status: 'ready', count: 30, median: 3.48 },
      paired: { suppressed: false, status: 'ready', count: 24, median_change: -0.14 },
    },
    districts: [
      {
        district: 'Bole',
        eligible: 16,
        baseline: { suppressed: false, status: 'ready', count: 14, median: 3.46 },
        paired: { suppressed: false, status: 'ready', count: 12, median_change: -0.16 },
        attribution_note: 'Includes 1 Bole → Yeka mid-cycle transfer attributed to Bole baseline',
      },
      {
        district: 'Kirkos',
        eligible: null,
        baseline: { suppressed: true, status: 'insufficient_sample', reason: 'below_threshold', count: null, median: null },
        paired: { suppressed: true, status: 'insufficient_sample', reason: 'below_threshold', count: null, median_change: null },
      },
      {
        district: 'Yeka',
        eligible: null,
        baseline: { suppressed: true, status: 'withheld', reason: 'complementary_suppression', count: null, median: null },
        paired: { suppressed: true, status: 'withheld', reason: 'complementary_suppression', count: null, median_change: null },
      },
    ],
    organizations: [
      { organization_id: cp5OrgId, organization_name: 'Bole Youth Academy', status: 'ready', suppressed: false, reason: null, eligible: 16, completed: 14, paired: 12, retest_gap: 2 },
    ],
    has_post_release_corrections: true,
    source_digest: 'sha256:cp6-initial',
  })

  await cp6Page.getByRole('button', { name: 'Refresh', exact: true }).click()
  await cp6Page.getByText('24 individual pairs').waitFor()
  await cp6Page.getByText(/Includes 1 Bole → Yeka mid-cycle transfer attributed to Bole baseline/).waitFor()
  await cp6Page.getByText('Insufficient sample').first().waitFor()
  await cp6Page.getByText('Withheld').first().waitFor()
  await cp6Page.getByText('Missing required tests').waitFor()
  await cp6Page.getByText('Incompatible methods').waitFor()
  await cp6Page.getByText('Unfinalized events').waitFor()
  // Assert zero athlete identities and zero talent RPC calls
  assert.equal(cp6TalentCalls, 0, 'Programme Lead must never trigger individual talent RPCs')
  assert.equal(await cp6Page.getByText('Samuel Tadesse').count(), 0, 'No athlete identities in Programme Lead reports')

  // 3. Privacy & suppression consistency across Preview, Tooltip, PDF, Excel + stricter minimum (15)
  await cp6Page.getByRole('button', { name: 'Privacy & suppression' }).click()
  for (const surfaceName of ['Preview', 'Tooltip', 'PDF', 'Excel']) {
    await cp6Page.getByRole('button', { name: surfaceName, exact: true }).click()
    assert((await cp6Page.getByText('Insufficient sample').count()) >= 1, `Insufficient sample missing on ${surfaceName}`)
    assert((await cp6Page.getByText('Withheld').count()) >= 1, `Withheld missing on ${surfaceName}`)
  }
  await cp6Page.getByLabel('Effective contributor minimum').selectOption('15')
  // Bole (12 pairs) now becomes Insufficient sample as well after preview_release returns
  await cp6Page.getByText('Insufficient sample').nth(1).waitFor()
  await cp6Page.getByLabel('Effective contributor minimum').selectOption('10')

  // 4. Review & release -> approve v1.0, issue replacement v1.1, and verify persistence across reload
  await cp6Page.getByRole('button', { name: 'Review & release' }).click()
  await cp6Page.getByText('Correction indicator').waitFor()
  await cp6Page.getByLabel('Approval note').fill('Verified Cycle 1 district aggregates and suppression')
  await cp6Page.getByRole('button', { name: 'Approve official release v1.0' }).click()
  await cp6Page.getByText('Original · Preserved').waitFor()

  await cp6Page.getByLabel('Approval note').fill('Verified corrected timing-gate aggregate')
  await cp6Page.getByLabel('Replacement reason').fill('Approved timing-gate calibration correction')
  await cp6Page.getByRole('button', { name: 'Issue replacement release v1.1' }).click()
  await cp6Page.getByText('Replacement · Active').waitFor()
  await cp6Page.getByText('Original · Preserved (Superseded)').waitFor()

  // Reload persistence check
  await cp6Page.reload()
  await cp6Page.getByRole('heading', { name: 'Dashboard', level: 1 }).waitFor()
  if (await cp6Page.locator('.walkthrough-dock').count()) {
    await cp6Page.getByRole('button', { name: 'Skip', exact: true }).click()
    await cp6Page.locator('.walkthrough-dock').waitFor({ state: 'detached' })
  }
  await cp6Page.locator('aside').getByRole('button', { name: 'Reports & Insights' }).click()
  await cp6Page.getByRole('button', { name: 'Review & release' }).click()
  await cp6Page.getByText('Replacement · Active').waitFor()
  await cp6Page.getByText('Original · Preserved (Superseded)').waitFor()
  assert.equal(cp6TalentCalls, 0, 'Programme Lead must never trigger individual talent RPCs across reload')
  assert(rpcCalls.cycle_report_command >= 6, 'cycle_report_command RPC was not called enough times')

  // Mobile 375px responsiveness check on Reports & Insights
  await cp6Page.setViewportSize({ width: 375, height: 812 })
  const cp6Overflow = await cp6Page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)
  assert(cp6Overflow, 'Checkpoint 6 Reports & Insights overflowed at 375px')
  await cp6Page.close()
  cp6Reports = new Map()
  cp6Releases = []
  console.log('Checkpoint 6 (11.6) aggregate monitoring, exception counts, suppression across surfaces, district attribution, zero talent calls & immutable release persistence passed')

  // --- Checkpoint 7 (11.7): Clean First Sign-In Through Genuine Aggregate Report Replay + All 6 Role Walkthroughs, EN/AM, 375px & >=44px Touch Targets ---
  const cp7ProgId = '11111111-1111-1111-1111-111111111111'
  const cp7OrgId = '44444444-4444-4444-4444-444444444444'
  const cp7AdminAssignId = '77777777-7777-4777-8777-777777777711'
  const cp7HeadCoachAssignId = '77777777-7777-4777-8777-777777777712'
  const cp7PerfCoachAssignId = '77777777-7777-4777-8777-777777777713'
  const cp7BranchMgrAssignId = '77777777-7777-4777-8777-777777777714'
  catalogueState = 'ready'
  sharedVersions.length = 0
  assessmentCycles.length = 0
  activateRequestIds.clear()
  cp6Reports = new Map()
  cp6Releases = []
  cp6TalentCalls = 0
  expired = false
  verified = true
  required = true
  user.factors = [{ id: 'factor', status: 'verified', factor_type: 'totp' }]
  platform = { roles: [{ role: 'programme_lead', programme_id: cp7ProgId }] }
  context = { assignments: [] }

  // 7A. Clean first sign-in as Programme Lead -> walkthrough + empty states + EN/AM bilingual switching
  const cp7Page = await open(true)
  await cp7Page.setViewportSize({ width: 1280, height: 800 })
  await cp7Page.getByLabel('Staff email').fill(email)
  await cp7Page.getByLabel('Password', { exact: true }).fill('synthetic')
  await cp7Page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await cp7Page.getByRole('heading', { name: 'Dashboard', level: 1 }).waitFor()
  await cp7Page.locator('.walkthrough-dock').waitFor()
  await cp7Page.getByRole('button', { name: 'Skip', exact: true }).click()
  await cp7Page.locator('.walkthrough-dock').waitFor({ state: 'detached' })

  // Live EN <-> AM switching on Programme Lead
  await cp7Page.getByRole('radio', { name: 'Switch to Amharic' }).click()
  await cp7Page.locator('aside').getByRole('button', { name: 'የምዘና መጻሕፍት' }).waitFor()
  await cp7Page.locator('aside').getByRole('button', { name: 'የምዘና ዙሮች' }).waitFor()
  await cp7Page.locator('aside').getByRole('button', { name: 'ሪፖርቶች እና ትንታኔ' }).waitFor()
  await cp7Page.getByRole('radio', { name: 'Switch to English' }).click()

  // Verify genuine empty states across Library, Cycles, and Reports
  await cp7Page.locator('aside').getByRole('button', { name: 'Reports & Insights' }).click()
  await cp7Page.getByText('No reporting cycles yet.').waitFor()
  await cp7Page.locator('aside').getByRole('button', { name: 'Assessment Cycles' }).click()
  await cp7Page.getByText('No assessment cycles configured yet').waitFor()
  await cp7Page.locator('aside').getByRole('button', { name: 'Assessment Library' }).click()
  await cp7Page.getByText('No shared standards yet.').waitFor()

  // 7B. Author and publish approved shared protocol v1 from blank draft
  await cp7Page.getByRole('button', { name: 'Blank draft' }).click()
  for (const [field, value] of [
    ['Test name (English)', 'Acceptance Sprint 20m'],
    ['Test name (Amharic)', '20ሜ ሩጫ'],
    ['Purpose', 'Acceleration speed'],
    ['Equipment', 'Electronic timing gates'],
    ['Eligibility guidance', 'Cleared U14–U16 youth athletes'],
    ['Instructions (English)', 'Two-point start through 20m electronic gate'],
    ['Instructions (Amharic)', 'ከመነሻው በኤሌክትሮኒክ በር'],
    ['Measurement method', 'Electronic gate'],
    ['Metric code 1', 'sprint_20m_s'],
    ['Unit 1', 's'],
  ]) {
    await cp7Page.getByLabel(field, { exact: true }).fill(value)
  }
  await cp7Page.getByLabel('Category').selectOption('speed')
  await cp7Page.getByLabel('Scoring rule').selectOption('minimum')
  await cp7Page.getByLabel('Improvement direction').selectOption('lower_is_better')
  await cp7Page.getByRole('button', { name: 'Save draft' }).click()
  await cp7Page.getByText('Draft saved.').waitFor()
  await cp7Page.getByRole('button', { name: 'Coach preview' }).click()
  await cp7Page.getByRole('button', { name: 'Review approval' }).click()
  await cp7Page.getByLabel('Approval reference').fill('MOYS-CP7-2026')
  await cp7Page.getByLabel('Approving authority').fill('Addis Ababa Youth Sport Bureau')
  await cp7Page.getByLabel('Approval date').fill('2026-09-01')
  await cp7Page.getByRole('button', { name: 'Publish version' }).click()
  await cp7Page.getByText('Version published.').waitFor()
  assert.equal(sharedVersions.length, 1)
  assert.equal(sharedVersions[0].status, 'published')

  // 7C. Configure & atomically activate Assessment Cycle pinning the newly published v1
  await cp7Page.locator('aside').getByRole('button', { name: 'Assessment Cycles' }).click()
  await cp7Page.getByRole('button', { name: 'Create first assessment cycle' }).click()
  await cp7Page.getByLabel('Cycle name').fill('2026 Clean Acceptance Cycle')
  await cp7Page.getByLabel('Bole Youth Academy · Bole').check()
  await cp7Page.getByLabel('Baseline start date').fill('2026-10-01')
  await cp7Page.getByLabel('Baseline end date').fill('2026-10-31')
  await cp7Page.getByLabel('Retest start date').fill('2026-12-01')
  await cp7Page.getByLabel('Retest end date').fill('2026-12-20')
  await cp7Page.getByLabel('Add published shared protocol').selectOption({ label: 'Acceptance Sprint 20m · v1' })
  await cp7Page.getByRole('button', { name: 'Pin version' }).click()
  await cp7Page.getByRole('button', { name: 'Create draft cycle' }).click()
  await cp7Page.getByText('Cycle draft saved.').waitFor()
  await cp7Page.getByRole('button', { name: 'Activate cycle' }).click()
  await cp7Page.getByText('Assessment cycle activated. Pinned shared protocol versions are now locked for participating organizations.').waitFor()
  assert.equal(assessmentCycles.length, 1)
  const cp7ActivatedCycle = assessmentCycles[0]
  assert.equal(cp7ActivatedCycle.status, 'active')
  await cp7Page.close()

  // 7D. Organization Administrator receives activation notice -> opens authorized cycle details (375px + >=44px touch targets)
  const cp7AdminAssignment = {
    assignment_id: cp7AdminAssignId,
    organization_id: cp7OrgId,
    organization_name: 'Bole Youth Academy',
    role: 'organization_administrator',
    branch_id: null,
    site_id: null,
    team_id: null,
    actions: ['entry', 'finalize', 'register_athletes', 'manage_invitations'],
  }
  noticeSeed.unshift({
    ...cp7AdminAssignment,
    id: crypto.randomUUID(),
    occurrence_id: cp7ActivatedCycle.cycle_id,
    target_id: cp7ActivatedCycle.cycle_id,
    recipient: user.id,
    required_action: 'manage_invitations',
    category: 'administrative',
    channel: 'in_app',
    state: 'delivered',
    due_at: '2026-10-31T12:00:00Z',
    read_at: null,
  })
  required = false
  platform = { roles: [] }
  context = { assignments: [cp7AdminAssignment] }

  const cp7OrgPage = await open(true)
  await cp7OrgPage.setViewportSize({ width: 1280, height: 800 })
  await cp7OrgPage.getByLabel('Staff email').fill(email)
  await cp7OrgPage.getByLabel('Password', { exact: true }).fill('synthetic')
  await cp7OrgPage.getByRole('button', { name: 'Sign in', exact: true }).click()
  await cp7OrgPage.getByRole('heading', { name: 'Dashboard', level: 1 }).waitFor()
  await cp7OrgPage.locator('.walkthrough-dock').waitFor()
  await cp7OrgPage.getByRole('button', { name: 'Skip', exact: true }).click()
  await cp7OrgPage.locator('.walkthrough-dock').waitFor({ state: 'detached' })

  await cp7OrgPage.locator('aside').getByRole('button', { name: 'Notifications' }).click()
  await cp7OrgPage.getByRole('button', { name: 'View cycle requirements' }).first().click()
  await cp7OrgPage.getByRole('heading', { name: 'Assessment Cycle Requirements', level: 1 }).waitFor()
  await cp7OrgPage.getByRole('heading', { name: '2026 Clean Acceptance Cycle', level: 2 }).waitFor()
  await cp7OrgPage.getByText('MOYS-CP7-2026').waitFor()
  await cp7OrgPage.setViewportSize({ width: 375, height: 812 })
  const cp7OrgMobileCheck = await cp7OrgPage.evaluate(() => {
    const btns = [...document.querySelectorAll('main button')]
    return {
      overflowOk: document.documentElement.scrollWidth <= window.innerWidth + 2,
      minTouchHeight: btns.length ? Math.min(...btns.map(b => b.getBoundingClientRect().height)) : 44,
    }
  })
  assert(cp7OrgMobileCheck.overflowOk, 'Checkpoint 7 OrgCycles overflowed at 375px')
  assert(cp7OrgMobileCheck.minTouchHeight >= 44, `OrgCycles touch target ${cp7OrgMobileCheck.minTouchHeight} < 44px`)
  await cp7OrgPage.close()

  // 7E. Head Coach schedules cycle-bound event, records eligible attempt & finalizes; Branch Manager & Performance Coach walkthroughs + role boundaries
  const cp7HeadCoach = {
    assignment_id: cp7HeadCoachAssignId,
    organization_id: cp7OrgId,
    organization_name: 'Bole Youth Academy',
    role: 'head_coach',
    branch_id: '44444444-4444-4444-8444-444444444410',
    site_id: null,
    team_id: '44444444-4444-4444-8444-444444444420',
    actions: ['entry', 'finalize'],
  }
  context = { assignments: [cp7HeadCoach] }
  const cp7CoachPage = await open(true)
  await cp7CoachPage.setViewportSize({ width: 1280, height: 800 })
  await cp7CoachPage.getByLabel('Staff email').fill(email)
  await cp7CoachPage.getByLabel('Password', { exact: true }).fill('synthetic')
  await cp7CoachPage.getByRole('button', { name: 'Sign in', exact: true }).click()
  await cp7CoachPage.getByRole('heading', { name: 'Dashboard', level: 1 }).waitFor()
  await cp7CoachPage.locator('.walkthrough-dock').waitFor()
  await cp7CoachPage.getByRole('button', { name: 'Skip', exact: true }).click()
  await cp7CoachPage.locator('.walkthrough-dock').waitFor({ state: 'detached' })

  await cp7CoachPage.locator('aside').getByRole('button', { name: 'Events & Capture' }).click()
  await cp7CoachPage.getByRole('button', { name: 'New event' }).first().click()
  const cp7EvModal = cp7CoachPage.locator('dialog[open]')
  await cp7EvModal.getByLabel('Event title').fill('Bole U16 Clean Acceptance Event')
  await cp7EvModal.getByLabel('Programme assessment cycle').selectOption(cp7ActivatedCycle.cycle_id)
  await cp7EvModal.getByRole('button', { name: 'Create event', exact: true }).click()
  await cp7CoachPage.getByText('Cycle-linked event created with pinned approved shared protocol versions.').waitFor()
  await cp7CoachPage.getByRole('button', { name: 'Record Attempts', exact: true }).click()
  await cp7CoachPage.getByRole('button', { name: 'Save attempt' }).click()
  await cp7CoachPage.getByText('#1 · Samuel Tadesse Girma · 3.38 s').waitFor()
  await cp7CoachPage.getByRole('button', { name: 'Review & Finalize', exact: true }).click()
  await cp7CoachPage.getByRole('button', { name: 'Resolve conflict' }).click()
  await cp7CoachPage.getByRole('button', { name: 'Confirm station' }).first().click()
  await cp7CoachPage.getByRole('button', { name: 'Confirm station' }).first().click()
  await cp7CoachPage.getByRole('button', { name: 'Finalize event' }).click()
  await cp7CoachPage.getByText(/Official results locked at/).waitFor()

  // Verify Performance Coach & Branch Manager walkthroughs and locked boundaries
  context = {
    assignments: [{
      assignment_id: cp7PerfCoachAssignId,
      organization_id: cp7OrgId,
      organization_name: 'Bole Youth Academy',
      role: 'performance_coach',
      branch_id: '44444444-4444-4444-8444-444444444410',
      site_id: null,
      team_id: null,
      actions: ['entry'],
    }]
  }
  await cp7CoachPage.reload()
  await cp7CoachPage.getByRole('heading', { name: 'Dashboard', level: 1 }).waitFor()
  await cp7CoachPage.locator('.walkthrough-dock').waitFor()
  await cp7CoachPage.getByRole('button', { name: 'Skip', exact: true }).click()
  await cp7CoachPage.locator('.walkthrough-dock').waitFor({ state: 'detached' })
  assert.equal(await cp7CoachPage.locator('aside').getByRole('button', { name: 'Athletes' }).count(), 1)
  await cp7CoachPage.locator('aside').getByRole('button', { name: 'Events & Capture' }).click()
  if (await cp7CoachPage.getByRole('button', { name: 'Open event' }).count() > 0) {
    await cp7CoachPage.getByRole('button', { name: 'Open event' }).first().click()
  }
  assert.equal(await cp7CoachPage.getByRole('button', { name: 'Review & Finalize' }).count(), 0)

  context = {
    assignments: [{
      assignment_id: cp7BranchMgrAssignId,
      organization_id: cp7OrgId,
      organization_name: 'Bole Youth Academy',
      role: 'branch_manager',
      branch_id: '44444444-4444-4444-8444-444444444410',
      site_id: null,
      team_id: null,
      actions: ['entry'],
    }]
  }
  await cp7CoachPage.reload()
  await cp7CoachPage.getByRole('heading', { name: 'Dashboard', level: 1 }).waitFor()
  await cp7CoachPage.locator('.walkthrough-dock').waitFor()
  await cp7CoachPage.getByRole('button', { name: 'Skip', exact: true }).click()
  await cp7CoachPage.locator('.walkthrough-dock').waitFor({ state: 'detached' })
  await cp7CoachPage.close()

  // 7F. Programme Lead monitors finalized cycle aggregates, verifies suppression & zero identities, issues v1.0 + replacement v1.1, and verifies reload persistence + 375px
  cp6Reports.set(cp7ActivatedCycle.cycle_id, {
    cycle_id: cp7ActivatedCycle.cycle_id,
    programme_id: cp7ProgId,
    title: '2026 Clean Acceptance Cycle',
    sport_code: 'football',
    age_groups: ['U15', 'U17'],
    protocol_version_id: sharedVersions[0].version_id,
    protocol_name_en: 'Acceptance Sprint 20m',
    protocol_name_am: '20ሜ ሩጫ',
    designated_metric: 'sprint_20m_s',
    unit: 's',
    measurement_method: 'Electronic gate',
    improvement_direction: 'lower_is_better',
    status: 'ready',
    summary: { eligible: 34, completed: 28, paired: 22, retest_gap: 6, suppressed: false },
    exceptions: { missing_required_tests: 2, incompatible_method_results: 1, unfinalized_events: 0 },
    city_metrics: {
      baseline: { suppressed: false, status: 'ready', count: 28, median: 3.49 },
      paired: { suppressed: false, status: 'ready', count: 22, median_change: -0.15 },
    },
    districts: [
      {
        district: 'Bole',
        eligible: 16,
        baseline: { suppressed: false, status: 'ready', count: 14, median: 3.47 },
        paired: { suppressed: false, status: 'ready', count: 12, median_change: -0.16 },
        attribution_note: 'Bole baseline cohort attributed cleanly',
      },
      {
        district: 'Kirkos',
        eligible: null,
        baseline: { suppressed: true, status: 'insufficient_sample', reason: 'below_threshold', count: null, median: null },
        paired: { suppressed: true, status: 'insufficient_sample', reason: 'below_threshold', count: null, median_change: null },
      },
      {
        district: 'Yeka',
        eligible: null,
        baseline: { suppressed: true, status: 'withheld', reason: 'complementary_suppression', count: null, median: null },
        paired: { suppressed: true, status: 'withheld', reason: 'complementary_suppression', count: null, median_change: null },
      },
    ],
    organizations: [
      { organization_id: cp7OrgId, organization_name: 'Bole Youth Academy', status: 'ready', suppressed: false, reason: null, eligible: 16, completed: 14, paired: 12, retest_gap: 2 },
    ],
    has_post_release_corrections: true,
    source_digest: 'sha256:cp7-clean-replay',
  })

  required = true
  platform = { roles: [{ role: 'programme_lead', programme_id: cp7ProgId }] }
  context = { assignments: [] }
  const cp7FinalPage = await open(true)
  await cp7FinalPage.setViewportSize({ width: 1280, height: 800 })
  await cp7FinalPage.getByLabel('Staff email').fill(email)
  await cp7FinalPage.getByLabel('Password', { exact: true }).fill('synthetic')
  await cp7FinalPage.getByRole('button', { name: 'Sign in', exact: true }).click()
  await cp7FinalPage.getByRole('heading', { name: 'Dashboard', level: 1 }).waitFor()
  if (await cp7FinalPage.locator('.walkthrough-dock').count()) {
    await cp7FinalPage.getByRole('button', { name: 'Skip', exact: true }).click()
    await cp7FinalPage.locator('.walkthrough-dock').waitFor({ state: 'detached' })
  }
  await cp7FinalPage.locator('aside').getByRole('button', { name: 'Reports & Insights' }).click()
  await cp7FinalPage.getByText('22 individual pairs').waitFor()
  await cp7FinalPage.getByText('Insufficient sample').first().waitFor()
  await cp7FinalPage.getByText('Withheld').first().waitFor()
  assert.equal(cp6TalentCalls, 0, 'Zero individual talent calls in Checkpoint 7 replay')
  assert.equal(await cp7FinalPage.getByText('Samuel Tadesse').count(), 0, 'Zero athlete identities in Checkpoint 7 replay')

  await cp7FinalPage.getByRole('button', { name: 'Review & release' }).click()
  await cp7FinalPage.getByLabel('Approval note').fill('Clean acceptance release v1.0')
  await cp7FinalPage.getByRole('button', { name: 'Approve official release v1.0' }).click()
  await cp7FinalPage.getByText('Original · Preserved').waitFor()
  await cp7FinalPage.getByLabel('Approval note').fill('Clean acceptance replacement v1.1')
  await cp7FinalPage.getByLabel('Replacement reason').fill('Post-finalization verified calibration correction')
  await cp7FinalPage.getByRole('button', { name: 'Issue replacement release v1.1' }).click()
  await cp7FinalPage.getByText('Replacement · Active').waitFor()
  await cp7FinalPage.getByText('Original · Preserved (Superseded)').waitFor()

  // Full session reload persistence + 375px mobile & >=44px touch target check
  await cp7FinalPage.reload()
  await cp7FinalPage.getByRole('heading', { name: 'Dashboard', level: 1 }).waitFor()
  if (await cp7FinalPage.locator('.walkthrough-dock').count()) {
    await cp7FinalPage.getByRole('button', { name: 'Skip', exact: true }).click()
    await cp7FinalPage.locator('.walkthrough-dock').waitFor({ state: 'detached' })
  }
  await cp7FinalPage.locator('aside').getByRole('button', { name: 'Reports & Insights' }).click()
  await cp7FinalPage.getByRole('button', { name: 'Review & release' }).click()
  await cp7FinalPage.getByText('Replacement · Active').waitFor()
  await cp7FinalPage.getByText('Original · Preserved (Superseded)').waitFor()
  await cp7FinalPage.setViewportSize({ width: 375, height: 812 })
  const cp7FinalMobile = await cp7FinalPage.evaluate(() => {
    const btns = [...document.querySelectorAll('main button.primary, main button.secondary')]
    return {
      overflowOk: document.documentElement.scrollWidth <= window.innerWidth + 2,
      minTouchHeight: btns.length ? Math.min(...btns.map(b => b.getBoundingClientRect().height)) : 44,
    }
  })
  assert(cp7FinalMobile.overflowOk, 'Checkpoint 7 Reports & Insights overflowed at 375px')
  assert(cp7FinalMobile.minTouchHeight >= 44, `Reports & Insights touch target ${cp7FinalMobile.minTouchHeight} < 44px`)
  // Programme Lead 2-tab Reports & Insights + Full-Width Vertical Stack + Human-Readable Method Labels + Clean Day-1 Empty State
  await cp7FinalPage.setViewportSize({ width: 1280, height: 800 })
  await cp7FinalPage.getByRole('button', { name: 'Government & Cycle Reports', exact: true }).waitFor()
  await cp7FinalPage.getByRole('button', { name: 'Performance Benchmarks', exact: true }).click()
  await cp7FinalPage.getByText('Ranked District & Org Benchmark').waitFor()
  assert.equal(await cp7FinalPage.locator('.split-layout').count(), 0, 'Outlook/Reports must use full-width vertical stack (no split-layout)')
  assert.equal(await cp7FinalPage.getByText('timing_gate', { exact: false }).count(), 0, 'Raw timing_gate slug must never appear in UI')
  await cp7FinalPage.getByText('Electronic timing gate').first().waitFor()
  emptyOutlook = true
  await cp7FinalPage.getByRole('button', { name: 'Government & Cycle Reports', exact: true }).click()
  await cp7FinalPage.getByRole('button', { name: 'Performance Benchmarks', exact: true }).click()
  await cp7FinalPage.getByRole('heading', { name: 'No finalized benchmark data yet', level: 2 }).waitFor()
  await cp7FinalPage.getByRole('button', { name: 'Go to Assessment Cycles' }).waitFor()
  assert.equal(await cp7FinalPage.getByText('Compatible Protocol Filters').count(), 0, 'Day-1 empty state must hide filter card and empty chart boxes')
  emptyOutlook = false

  await cp7FinalPage.close()
  cp6Reports = new Map()
  cp6Releases = []
  console.log('Checkpoint 7 (11.7) clean first sign-in through genuine aggregate release replay, all role walkthroughs, EN/AM switching, reload persistence, 375px & >=44px touch targets passed')

  const respPage = await open(true)
  const checkNoOverflow = async (label) => {
    const metrics = await respPage.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }))
    assert(
      metrics.scrollWidth <= metrics.innerWidth + 1,
      `Horizontal overflow on ${label}: scrollWidth=${metrics.scrollWidth} > innerWidth=${metrics.innerWidth}`
    )
  }

  // 1. Auth screen + Admin Key Modal at 320px
  await respPage.setViewportSize({ width: 320, height: 568 })
  await respPage.getByText('Staff sign-in').waitFor()
  await checkNoOverflow('Staff sign-in @ 320px')
  await respPage.keyboard.press('Control+Shift+M')
  await respPage.getByText('System Admin Access').waitFor()
  await checkNoOverflow('Admin Key Modal @ 320px')
  const adminModalRect = await respPage.locator('dialog.admin-gate-modal').evaluate(el => {
    const r = el.getBoundingClientRect()
    return { width: r.width, height: r.height, right: r.right, iw: window.innerWidth, ih: window.innerHeight }
  })
  assert(adminModalRect.right <= adminModalRect.iw + 1 && adminModalRect.height <= adminModalRect.ih, 'Admin Key Modal exceeds 320x568 viewport')
  await respPage.keyboard.press('Escape')

  // 2. Dual-role session: test header bounds, Step-Up 2FA OTP slots at 320px, mobile drawer touch targets, KPI columns, charts & tables
  expired = false
  verified = true
  required = true
  user.factors = [{ id: 'factor', status: 'verified', factor_type: 'totp' }]
  platform = { roles: [{ role: 'system_administrator', programme_id: null }, { role: 'programme_lead', programme_id: '11111111-1111-1111-1111-111111111111' }] }
  await respPage.getByLabel('Staff email').fill(email)
  await respPage.getByLabel('Password', { exact: true }).fill('synthetic')
  await respPage.getByRole('button', { name: 'Sign in', exact: true }).click()
  await respPage.getByRole('heading', { name: 'Dashboard', level: 1 }).waitFor()
  if (await respPage.locator('.walkthrough-dock').count()) {
    await respPage.getByRole('button', { name: 'Skip', exact: true }).click()
    await respPage.locator('.walkthrough-dock').waitFor({ state: 'detached' })
  }

  // Step-Up modal with 6 OTP boxes at 320px
  await respPage.locator('.status-trigger').click()
  await respPage.locator('.workspace-menu [role="menuitemradio"]', { hasText: 'System Admin Workspace' }).click()
  await respPage.getByText('Verify System Admin Access').waitFor()
  await checkNoOverflow('Step-Up 2FA Modal @ 320px')
  const otpCheck = await respPage.evaluate(() => {
    const modal = document.querySelector('dialog.step-up-modal')?.getBoundingClientRect()
    const slots = [...document.querySelectorAll('dialog.step-up-modal .otp-slot')].map(s => s.getBoundingClientRect())
    return {
      modalRight: modal?.right ?? 0,
      slotCount: slots.length,
      allSlotsInside: slots.every(s => modal && s.left >= modal.left - 1 && s.right <= modal.right + 1 && s.width >= 28),
      iw: window.innerWidth,
    }
  })
  assert.equal(otpCheck.slotCount, 6)
  assert(otpCheck.modalRight <= otpCheck.iw + 1 && otpCheck.allSlotsInside, 'OTP 6-box slots overflowed 320px Step-Up modal')
  await respPage.locator('.step-up-modal').getByPlaceholder('Enter access key').fill('COREFIT-SYSADMIN')
  await respPage.locator('.step-up-modal input[name="stepup-code"]').fill('123456')
  await Promise.all([
    respPage.waitForResponse(r => r.url().endsWith('get_workspace_context')),
    respPage.getByRole('button', { name: 'Verify & switch', exact: true }).click(),
  ])
  await respPage.locator('.page-eyebrow', { hasText: 'System Admin Workspace' }).waitFor()
  await respPage.getByRole('heading', { name: 'Dashboard', level: 1 }).waitFor()
  await respPage.getByRole('heading', { name: 'Platform Snapshot' }).waitFor()
  await respPage.getByRole('button', { name: 'Open Organizations' }).waitFor()
  await respPage.getByRole('button', { name: 'Open Programmes & Leads' }).waitFor()
  await respPage.getByRole('button', { name: 'Open Escalations' }).waitFor()
  await respPage.getByRole('button', { name: 'Open Users' }).waitFor()
  await respPage.getByRole('button', { name: 'Open System Health' }).waitFor()
  await respPage.getByRole('button', { name: 'Open Audit Logs' }).waitFor()
  if (await respPage.locator('.walkthrough-dock').count()) {
    await respPage.getByRole('button', { name: 'Skip', exact: true }).click()
    await respPage.locator('.walkthrough-dock').waitFor({ state: 'detached' })
  }

  // Header & Drawer & KPI strip checks across mobile, tablet, desktop
  for (const vp of [
    { width: 320, height: 568, expectedCols: 1 },
    { width: 375, height: 812, expectedCols: 1 },
    { width: 430, height: 932, expectedCols: 1 },
    { width: 768, height: 1024, expectedCols: 2 },
    { width: 1280, height: 800, expectedCols: 4 },
  ]) {
    await respPage.setViewportSize({ width: vp.width, height: vp.height })
    await checkNoOverflow(`Executive Dashboard @ ${vp.width}px`)
    const layoutCheck = await respPage.evaluate(() => {
      const header = document.querySelector('header')?.getBoundingClientRect()
      const right = document.querySelector('.header-right')?.getBoundingClientRect()
      const kpi = document.querySelector('.kpi-strip')
      const cols = kpi ? getComputedStyle(kpi).gridTemplateColumns.trim().split(/\s+/).length : 0
      return {
        headerFits: Boolean(header && right && right.right <= window.innerWidth + 1),
        cols,
      }
    })
    assert(layoutCheck.headerFits, `Header overflowed at ${vp.width}px: ${JSON.stringify(layoutCheck)}`)
    assert.equal(layoutCheck.cols, vp.expectedCols, `Expected ${vp.expectedCols} KPI cols at ${vp.width}px, got ${layoutCheck.cols}`)
  }

  // Tablet / compact desktop (900px): sidebar defaults to collapsed, and opening it keeps header controls 100% inside header bounds
  await respPage.setViewportSize({ width: 900, height: 800 })
  await respPage.locator('.shell.compact').waitFor()
  const headerClosedCheck = await respPage.evaluate(() => {
    const h = document.querySelector('header')?.getBoundingClientRect()
    const r = document.querySelector('.header-right')?.getBoundingClientRect()
    return Boolean(h && r && r.right <= h.right + 1)
  })
  assert(headerClosedCheck, 'Header clipped at 900px with sidebar collapsed')
  await respPage.getByRole('button', { name: 'Toggle sidebar' }).click()
  await respPage.locator('.shell:not(.compact)').waitFor()
  const headerOpenCheck = await respPage.evaluate(() => {
    const h = document.querySelector('header')?.getBoundingClientRect()
    const r = document.querySelector('.header-right')?.getBoundingClientRect()
    return { ok: Boolean(h && r && r.right <= h.right + 1), headerRight: h?.right, rightEdge: r?.right }
  })
  assert(headerOpenCheck.ok, `Header clipped at 900px with sidebar open: ${JSON.stringify(headerOpenCheck)}`)
  await respPage.getByRole('button', { name: 'Toggle sidebar' }).click()

  // Mobile nav drawer touch target >=44px check + System Outlook segmented/table overflow check at 375px & 320px
  await respPage.setViewportSize({ width: 375, height: 812 })
  await respPage.getByRole('button', { name: 'Open navigation' }).click()
  await respPage.locator('dialog.nav-drawer[open]').waitFor()
  const drawerTouch = await respPage.evaluate(() => {
    const btns = [...document.querySelectorAll('dialog.nav-drawer nav button')]
    const closeBtn = document.querySelector('dialog.nav-drawer .close')
    return {
      minNavHeight: Math.min(...btns.map(b => b.getBoundingClientRect().height)),
      closeHeight: closeBtn?.getBoundingClientRect().height ?? 0,
    }
  })
  assert(drawerTouch.minNavHeight >= 44, `Drawer nav button height ${drawerTouch.minNavHeight} < 44px`)
  assert(drawerTouch.closeHeight >= 44, `Drawer close button height ${drawerTouch.closeHeight} < 44px`)
  await respPage.locator('dialog.nav-drawer').getByRole('button', { name: 'System Outlook & Talent ID' }).click()
  await respPage.getByRole('heading', { name: 'System Outlook & Talent ID', level: 1 }).waitFor()
  await checkNoOverflow('System Outlook Benchmark @ 375px')
  await respPage.getByRole('button', { name: 'Talent Identification' }).click()
  await respPage.locator('.quadrant-svg').waitFor()
  await checkNoOverflow('System Outlook Talent ID & Shortlist Table @ 375px')
  await respPage.setViewportSize({ width: 320, height: 568 })
  await checkNoOverflow('System Outlook Talent ID & Shortlist Table @ 320px')
  await respPage.close()
  console.log('Mobile responsiveness checks passed across 320px, 375px, 430px, 768px, and 1280px viewports')

  // Sprint 3 (14.1-14.2): Forgot password flow, PASSWORD_RECOVERY reset, ErrorBoundary (zero stack traces), and production security headers
  assert(existsSync(new URL('./vercel.json', import.meta.url)), 'web/vercel.json missing')
  assert(existsSync(new URL('./public/_headers', import.meta.url)), 'web/public/_headers missing')
  assert(existsSync(new URL('./public/_redirects', import.meta.url)), 'web/public/_redirects missing')
  const vercelCfg = JSON.parse(readFileSync(new URL('./vercel.json', import.meta.url), 'utf8'))
  const headerKeys = vercelCfg.headers?.[0]?.headers?.map(h => h.key) ?? []
  for (const reqKey of ['X-Content-Type-Options', 'X-Frame-Options', 'Referrer-Policy', 'Permissions-Policy', 'Strict-Transport-Security']) {
    assert(headerKeys.includes(reqKey), `Missing security header ${reqKey} in vercel.json`)
  }
  const s3Page = await open(true)
  await s3Page.getByText('Staff sign-in').waitFor()
  await s3Page.getByRole('button', { name: 'Forgot password?', exact: true }).click()
  await s3Page.getByRole('heading', { name: 'Reset your password' }).waitFor()
  await s3Page.getByLabel('Staff email').fill('coach@example.test')
  await s3Page.getByRole('button', { name: 'Send reset link', exact: true }).click()
  await s3Page.getByText('If an account exists for that email, a password reset link has been sent.').waitFor()
  assert(recoverCalls >= 1, 'resetPasswordForEmail (/auth/v1/recover) was not called')
  await s3Page.getByRole('button', { name: 'Back to sign-in', exact: true }).click()
  await s3Page.getByText('Staff sign-in').waitFor()

  // Recovery session -> Set new password validation & updateUser
  await s3Page.getByLabel('Staff email').fill(email)
  await s3Page.getByLabel('Password', { exact: true }).fill('synthetic')
  await s3Page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await s3Page.getByRole('heading', { name: 'Dashboard', level: 1 }).waitFor()
  await s3Page.evaluate(() => { window.location.hash = '#type=recovery' })
  await s3Page.getByRole('heading', { name: 'Set new password' }).waitFor()
  await s3Page.getByLabel('New password', { exact: true }).fill('short')
  await s3Page.getByLabel('Confirm password', { exact: true }).fill('short')
  await s3Page.getByRole('button', { name: 'Update password', exact: true }).click()
  await s3Page.getByText('Password must be at least 8 characters.').waitFor()
  await s3Page.getByLabel('New password', { exact: true }).fill('StrongPass2026!')
  await s3Page.getByLabel('Confirm password', { exact: true }).fill('MismatchPass2026!')
  await s3Page.getByRole('button', { name: 'Update password', exact: true }).click()
  await s3Page.getByText('Passwords do not match.').waitFor()
  await s3Page.getByLabel('Confirm password', { exact: true }).fill('StrongPass2026!')
  await s3Page.getByRole('button', { name: 'Update password', exact: true }).click()
  await s3Page.getByRole('heading', { name: 'Set new password' }).waitFor({ state: 'detached' })
  assert(passwordUpdateCalls >= 1, 'updateUser (PUT /auth/v1/user) was not called')

  // ErrorBoundary renders calm user-safe card with ERR-UI-500 and zero stack traces
  await s3Page.evaluate(() => { window.dispatchEvent(new CustomEvent('corefit:test-error-boundary')) })
  await s3Page.getByText('Something went wrong').waitFor()
  await s3Page.getByText('ERR-UI-500').waitFor()
  await s3Page.getByRole('button', { name: 'Reload workspace' }).waitFor()
  const ebText = await s3Page.locator('body').innerText()
  assert(!ebText.includes('Synthetic UI error probe'), 'ErrorBoundary leaked raw error message')
  assert(!ebText.includes('ErrorTestProbe'), 'ErrorBoundary leaked internal stack trace')
  await s3Page.close()
  console.log('Sprint 3 (14.1-14.2) Forgot password, PASSWORD_RECOVERY reset, ErrorBoundary (zero stack traces) and security headers passed')

  // Invite-Bound Account Creation & Auto-Accept (/invite?secret=...) — New user, Existing user, Invalid/expired + 375px mobile check
  required = false
  verified = false
  user.factors = []
  platform = { roles: [] }
  context = { assignments: [] }

  // 1. Invalid / expired invitation secret
  const invBadPage = await open(true)
  await invBadPage.goto('https://ams.test/invite?secret=expired-secret')
  await invBadPage.getByRole('heading', { name: 'Invitation unavailable or expired' }).waitFor()
  assert.equal(new URL(invBadPage.url()).search, '', 'Invite secret must be cleared from URL bar')
  await invBadPage.getByRole('button', { name: 'Back to sign-in' }).click()
  await invBadPage.getByText('Staff sign-in').waitFor()
  await invBadPage.close()

  // 2. Brand-new invited user (account_exists: false) @ 375px mobile -> create password -> sign in -> auto-accept -> lands in org workspace
  const invNewPage = await open(true)
  await invNewPage.setViewportSize({ width: 375, height: 812 })
  await invNewPage.goto('https://ams.test/invite?secret=new-user-secret')
  await invNewPage.getByRole('heading', { name: 'Create your Core Fit AMS account' }).waitFor()
  assert.equal(new URL(invNewPage.url()).search, '', 'Invite secret must be cleared from URL bar')
  const invMobileOverflow = await invNewPage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)
  assert(invMobileOverflow, 'Invite registration card overflowed 375px viewport')
  await invNewPage.getByLabel('Create password', { exact: true }).fill('short')
  await invNewPage.getByLabel('Confirm password', { exact: true }).fill('short')
  await invNewPage.getByRole('button', { name: 'Create account & join Addis Youth FC' }).click()
  await invNewPage.getByText('Password must be at least 8 characters.').waitFor()
  await invNewPage.getByLabel('Create password', { exact: true }).fill('NewCoachPass2026!')
  await invNewPage.getByLabel('Confirm password', { exact: true }).fill('MismatchPass2026!')
  await invNewPage.getByRole('button', { name: 'Create account & join Addis Youth FC' }).click()
  await invNewPage.getByText('Passwords do not match.').waitFor()
  await invNewPage.getByLabel('Confirm password', { exact: true }).fill('NewCoachPass2026!')
  await invNewPage.getByRole('button', { name: 'Create account & join Addis Youth FC' }).click()
  await invNewPage.getByRole('heading', { name: 'Dashboard', level: 1 }).waitFor()
  assert(inviteRegisterCalls >= 1, 'register_and_accept was not called')
  assert(inviteAutoAcceptCalls >= 1, 'accept was not called after invite registration')
  await invNewPage.close()

  // 3. Existing Core Fit user (account_exists: true) -> pre-filled email + invite banner -> sign in -> auto-accept -> lands in org workspace
  const beforeExistingAccept = inviteAutoAcceptCalls
  const invExistPage = await open(true)
  await invExistPage.goto('https://ams.test/invite?secret=existing-user-secret')
  await invExistPage.getByText(/Sign in to join Addis Youth FC as Performance Coach/i).first().waitFor()
  assert.equal(await invExistPage.getByLabel('Staff email').inputValue(), email)
  await invExistPage.getByLabel('Password', { exact: true }).fill('synthetic')
  await invExistPage.getByRole('button', { name: 'Sign in', exact: true }).click()
  await invExistPage.getByRole('heading', { name: 'Dashboard', level: 1 }).waitFor()
  assert(inviteAutoAcceptCalls > beforeExistingAccept, 'Existing user invite auto-accept was not called')
  assert(invitePreviewCalls >= 3, 'preview was not called for all 3 invite scenarios')
  await invExistPage.close()
  console.log('Invite-bound onboarding (new user register_and_accept, existing user auto-accept, expired invite & 375px) passed')

  // PR-6 (Findings 13 & 14): RFC-4180 quoted CSV upload, real .xlsx workbook upload, and Amharic PDF text extraction
  context = {
    assignments: [{
      organization_id: '00000000-0000-4000-8000-000000000001',
      branch_id: null,
      site_id: null,
      team_id: null,
      role: 'organization_administrator',
      actions: ['entry', 'finalize', 'register_athletes', 'manage_invitations'],
      assignment_id: '00000000-0000-4000-8000-000000000099',
      organization_name: 'Addis Youth FC · ቦሌ',
    }]
  }
  const pr6Page = await open(true)
  await pr6Page.setViewportSize({ width: 1280, height: 800 })
  await pr6Page.getByLabel('Staff email').fill(email)
  await pr6Page.getByLabel('Password', { exact: true }).fill('synthetic')
  await pr6Page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await pr6Page.getByRole('heading', { name: 'Dashboard', level: 1 }).waitFor()
  if (await pr6Page.locator('.walkthrough-dock').count()) {
    await pr6Page.locator('.walkthrough-dock').getByRole('button', { name: 'Skip' }).click()
    await pr6Page.locator('.walkthrough-dock').waitFor({ state: 'detached' })
  }
  await pr6Page.getByRole('button', { name: 'Athletes' }).first().click()
  await pr6Page.getByRole('button', { name: 'Import roster', exact: true }).first().click()
  await pr6Page.getByRole('heading', { name: 'Import roster (CSV / Excel)' }).waitFor()

  // 1. Quoted RFC-4180 CSV with embedded comma and escaped quotes + UTF-8 BOM
  const quotedCsv = '\uFEFFgiven,father,grandfather,dob,branch,team\r\nSamuel,Tadesse,Girma,2011-03-14,"Bole, East","U15 ""A"""\r\n'
  const fileInput = pr6Page.locator('input[type="file"][accept*=".xlsx"]')
  await fileInput.setInputFiles({
    name: 'quoted-roster.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(quotedCsv, 'utf8'),
  })
  await pr6Page.getByText('Loaded 1 row(s) from CSV for validation.').waitFor()
  const csvBody = await pr6Page.locator('body').innerText()
  assert(csvBody.includes('Samuel Tadesse Girma'), 'Quoted CSV lost athlete name')
  assert(csvBody.includes('Bole, East'), 'Quoted CSV split "Bole, East" across columns')
  assert(csvBody.includes('U15 "A"'), 'Quoted CSV corrupted escaped team quotes')
  assert(!csvBody.includes('"Bole'), 'Quoted CSV left raw quote characters')

  // 1b. Missing mapped header must leave grandfather empty (incomplete), never shift dob into grandfather
  const missingHeaderCsv = 'given,father,dob,branch,team\r\nMeron,Kebede,2011-03-14,Bole,U15\r\n'
  await fileInput.setInputFiles({
    name: 'missing-grandfather.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(missingHeaderCsv, 'utf8'),
  })
  await pr6Page.getByText('Loaded 1 row(s) from CSV for validation.').waitFor()
  const missingBody = await pr6Page.locator('body').innerText()
  assert(missingBody.includes('Meron Kebede —'), 'Missing grandfather header must not copy DOB into grandfather')
  assert(missingBody.includes('Incomplete (1)'), 'Missing grandfather header row must classify as incomplete')

  // 1c. Malformed unterminated CSV quote must show an error alert instead of consuming rows
  const badQuoteCsv = 'given,father,grandfather,dob,branch,team\r\nSamuel,Tadesse,Girma,2011-03-14,"Bole,U15\r\n'
  await fileInput.setInputFiles({
    name: 'malformed-quote.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(badQuoteCsv, 'utf8'),
  })
  await pr6Page.getByText('Could not parse roster file. Upload a valid .csv or .xlsx workbook.').waitFor()

  // 2. Real binary .xlsx workbook upload including numeric Excel date serial (40616 -> 2011-03-14, display format m/d/yy)
  const wb = XLSX.utils.book_new()
  const ws = XLSX.utils.aoa_to_sheet([
    ['given', 'father', 'grandfather', 'dob', 'branch', 'team', 'photo_ref', 'consent_recorded'],
    ['Hanna', 'Bekele', 'Desta', '', 'Bole, East', 'U15', 'hanna-id.jpg', 'true'],
  ])
  ws['D2'] = { t: 'n', v: 40616, z: 'm/d/yy' }
  XLSX.utils.book_append_sheet(wb, ws, 'Roster')
  const xlsxBuf = Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }))
  await fileInput.setInputFiles({
    name: 'real-roster.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: xlsxBuf,
  })
  await pr6Page.getByText('Loaded 1 row(s) from Excel for validation.').waitFor()
  const xlsxBody = await pr6Page.locator('body').innerText()
  assert(xlsxBody.includes('Hanna Bekele Desta'), 'Excel .xlsx upload lost athlete row')
  assert(xlsxBody.includes('2011-03-14'), 'Excel numeric date serial failed to normalize to YYYY-MM-DD')
  assert(xlsxBody.includes('Bole, East'), 'Excel .xlsx upload corrupted branch value')
  assert(xlsxBody.includes('Ready (1)'), 'Excel row with numeric date serial must classify as Ready')

  // 3. Offline precache manifest includes lazy Ethiopic TTF + PDF/Excel chunks for first-use offline exports
  const precacheAsset = output.find(f => f.fileName === 'precache-manifest.json')
  assert(precacheAsset && typeof precacheAsset.source === 'string', 'Build did not emit precache-manifest.json')
  const precacheUrls = JSON.parse(precacheAsset.source).urls
  assert(precacheUrls.some(u => /NotoSansEthiopic.*\.ttf$/.test(u)), `precache-manifest.json missing Ethiopic TTF: ${JSON.stringify(precacheUrls)}`)
  assert(precacheUrls.some(u => /jspdf.*\.js$/i.test(u)), `precache-manifest.json missing jspdf chunk: ${JSON.stringify(precacheUrls)}`)

  // 4. Real in-browser Amharic PDF export verifies Vite serves NotoSansEthiopic TTF & pypdf extracts Amharic text from the browser download
  let ttfServed = false
  pr6Page.on('response', r => { if (r.url().includes('NotoSansEthiopic') && r.status() === 200) ttfServed = true })
  await pr6Page.keyboard.press('Escape')
  await pr6Page.getByRole('button', { name: 'Reports' }).first().click()
  const [browserPdfDl] = await Promise.all([
    pr6Page.waitForEvent('download'),
    pr6Page.getByRole('button', { name: 'Export PDF' }).first().click(),
  ])
  const browserPdfPath = await browserPdfDl.path()
  assert(browserPdfPath && readFileSync(browserPdfPath).subarray(0, 5).toString('ascii') === '%PDF-', 'Browser PDF download did not produce a valid PDF')
  assert(ttfServed, 'Browser PDF export did not fetch lazy NotoSansEthiopic-Regular.ttf asset')
  const browserPdfText = execFileSync(
    'python',
    ['-X', 'utf8', '-c', 'import pypdf,sys; print(pypdf.PdfReader(sys.argv[1]).pages[0].extract_text())', browserPdfPath],
    { encoding: 'utf8' }
  )
  assert(browserPdfText.includes('Report'), 'Browser-downloaded PDF missing English heading')
  assert(browserPdfText.includes('ቦሌ'), `Browser-downloaded PDF corrupted Amharic "ቦሌ": ${JSON.stringify(browserPdfText)}`)

  // 4b. Direct Amharic + English PDF timing & glyph extraction check (with clean async cleanup before restore)
  const { downloadReportPdf } = await import(new URL('./src/report-download.ts', import.meta.url).href)
  await Promise.all([import('jspdf'), import('jspdf-autotable')])
  const pdfTmpPath = resolve(tmpdir(), `corefit-amharic-${Date.now()}.pdf`)
  let capturedPdfBlob = null
  const origCreateUrl = URL.createObjectURL
  const origRevokeUrl = URL.revokeObjectURL
  const origDoc = globalThis.document
  try {
    URL.createObjectURL = (b) => { capturedPdfBlob = b; return 'blob:pr6-test' }
    URL.revokeObjectURL = () => {}
    globalThis.document = {
      createElement: () => ({ style: {}, parentNode: null, click() {} }),
      body: { appendChild() {}, removeChild() {} },
    }
    // Warm one call so font base64 cache and jsPDF TTF parser JIT are hot before timing PDF generation
    await downloadReportPdf({
      fileBaseName: 'amharic-warmup',
      title: 'Warmup · ቦሌ',
      organizationOrProgramme: 'Addis Ababa',
      sections: [{ heading: 'Check', columns: ['A'], rows: [['ቦሌ']] }],
    })
    capturedPdfBlob = null
    const tPdf0 = Date.now()
    await downloadReportPdf({
      fileBaseName: 'amharic-cycle-check',
      title: 'የፍጥነት ሙከራ · Speed Cycle Report',
      organizationOrProgramme: 'Addis Ababa · አዲስ አበባ',
      sections: [{
        heading: 'ክፍለ ከተማ · District Coverage',
        columns: ['District', 'ክፍለ ከተማ', 'Paired'],
        rows: [
          ['Bole', 'ቦሌ', 14],
          ['Yeka', 'የካ', 'Insufficient sample'],
        ],
      }],
    })
    const pdfMs = Date.now() - tPdf0
    assert(pdfMs < 1500, `Amharic PDF generation took ${pdfMs}ms >= 1500ms budget`)
    assert(capturedPdfBlob, 'downloadReportPdf did not produce a PDF blob')
    writeFileSync(pdfTmpPath, Buffer.from(await capturedPdfBlob.arrayBuffer()))
    const extracted = execFileSync(
      'python',
      ['-X', 'utf8', '-c', 'import pypdf,sys; print(pypdf.PdfReader(sys.argv[1]).pages[0].extract_text())', pdfTmpPath],
      { encoding: 'utf8' }
    )
    assert(extracted.includes('Bole'), 'Amharic PDF lost Latin text "Bole"')
    assert(extracted.includes('ቦሌ'), `Amharic PDF corrupted Amharic "ቦሌ": ${JSON.stringify(extracted)}`)
    assert(extracted.includes('የፍጥነት ሙከራ'), `Amharic PDF corrupted Amharic title: ${JSON.stringify(extracted)}`)
    assert(extracted.includes('Insufficient sample'), 'Amharic PDF lost suppression label')
    await new Promise(r => setTimeout(r, 200))
    console.log(`PR-6 CSV, .xlsx (numeric serial date), offline precache manifest, and Amharic PDF checks passed (${pdfMs}ms PDF generation)`)
  } finally {
    URL.createObjectURL = origCreateUrl
    URL.revokeObjectURL = origRevokeUrl
    globalThis.document = origDoc
    if (existsSync(pdfTmpPath)) rmSync(pdfTmpPath, { force: true })
  }
  await pr6Page.close()

  // PR-8 (Finding 12 frontend half): Strict contract validation, error surfacing, real server export data, and mobile 375px checks
  const pr8OrgId = '20000000-0000-4000-8000-000000000501'
  const pr8BranchId = '30000000-0000-4000-8000-000000000501'
  const pr8PageErrors = []
  context = {
    assignments: [{
      assignment_id: '00000000-0000-4000-8000-000000000801',
      organization_id: pr8OrgId,
      organization_name: 'Addis Youth FC · ቦሌ',
      branch_id: pr8BranchId,
      site_id: null,
      team_id: null,
      role: 'organization_administrator',
      actions: ['entry', 'finalize', 'register_athletes', 'manage_invitations'],
    }]
  }
  const pr8Page = await open(true)
  pr8Page.on('pageerror', e => pr8PageErrors.push(e.message))
  await pr8Page.setViewportSize({ width: 1280, height: 800 })
  await pr8Page.getByLabel('Staff email').fill(email)
  await pr8Page.getByLabel('Password', { exact: true }).fill('synthetic')
  await pr8Page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await pr8Page.getByRole('heading', { name: 'Dashboard', level: 1 }).waitFor()
  if (await pr8Page.locator('.walkthrough-dock').count()) {
    await pr8Page.locator('.walkthrough-dock').getByRole('button', { name: 'Skip' }).click()
    await pr8Page.locator('.walkthrough-dock').waitFor({ state: 'detached' })
  }

  // 8A. Athletes: consent defaults unchecked, blank authorizer rejected, failed consent surfaces alert + Consent needed, failed photo upload never fakes profile-photo.jpg, provisional register_with_dedup uses canonical fields & case_id
  await pr8Page.locator('aside').getByRole('button', { name: 'Athletes' }).click()
  await pr8Page.getByRole('button', { name: 'Register athlete', exact: true }).first().click()
  const pr8Modal = pr8Page.locator('dialog[open]')
  assert.equal(await pr8Modal.getByLabel('Assessment & registration consent granted').isChecked(), false, 'Consent must default unchecked to prevent fabricated authorization')
  await pr8Modal.getByLabel('Given name').fill('Bereket')
  await pr8Modal.getByLabel("Father's name", { exact: true }).fill('Mulugeta')
  await pr8Modal.getByLabel("Grandfather's name").fill('Haile')
  await pr8Modal.getByLabel('Date of birth · Gregorian').fill('2011-09-15')
  await pr8Modal.getByLabel('Assessment & registration consent granted').check()
  // Submit without authorizer -> blocked client-side (zero register/consent RPC sent with fabricated Guardian)
  await pr8Modal.getByLabel(/Authorizing person/).fill('   ')
  const callsBeforeReg = recordedCalls.length
  await pr8Modal.getByRole('button', { name: 'Create athlete enrolment', exact: true }).click()
  await pr8Modal.getByRole('alert').waitFor()
  const blankSubmitWrites = recordedCalls.slice(callsBeforeReg).filter(c =>
    c.payload.operation === 'register' || c.payload.operation === 'register_with_dedup' || c.payload.operation === 'record_consent'
  )
  assert.equal(blankSubmitWrites.length, 0, 'Blank authorizer must block registration before sending register/consent RPC')
  // Now supply genuine authorizer, fail consent + fail photo upload -> surfaces errors, marks Consent needed, never displays profile-photo.jpg
  await pr8Modal.getByLabel(/Authorizing person/).fill('Mulugeta Haile')
  await pr8Modal.getByLabel('Upload profile photo').setInputFiles({ name: 'bereket.png', mimeType: 'image/png', buffer: tinyPng })
  failNextRecordConsent = true
  failNextPhotoUpload = true
  await pr8Modal.getByRole('button', { name: 'Create athlete enrolment', exact: true }).click()
  await pr8Page.getByRole('alert').first().waitFor()
  await pr8Page.locator('article.row-card .pill', { hasText: 'Consent needed' }).first().waitFor()
  assert.equal(await pr8Page.getByText('profile-photo.jpg').count(), 0, 'Failed photo upload must never display fallback profile-photo.jpg')
  const regConsentCalls = recordedCalls.slice(callsBeforeReg).filter(c => c.rpc === 'consent_evidence_command' && c.payload.operation === 'record_consent')
  assert(regConsentCalls.length >= 1 && regConsentCalls.length <= 2, `Expected 1-2 consent RPC calls after register, got ${regConsentCalls.length}`)
  for (const c of regConsentCalls) {
    assert.equal('purposes' in c.payload, false, 'Legacy purposes array leaked')
    assert.equal('decider_name' in c.payload, false, 'Legacy decider_name leaked')
    assert.equal(c.payload.method, 'in_person_guardian')
    assert.equal(c.payload.authorized_by_name, 'Mulugeta Haile')
  }

  // 8B. Consent: DESC ordering preserves newest withdrawn decision (never resurrects older granted), past expires_at shows Expired,
  // temporary ID (school_id) can NEVER be targeted by photo investigation hold, genuine profile_photo evidence_id enables place_evidence_hold, failed register_evidence blocks purge
  mockConsentHistoryOverride = [
    { purpose: 'assessment', status: 'withdrawn', method: 'in_person_guardian', authorized_by_name: 'Mulugeta Haile', wording_version: 'v1.0', decided_at: '2026-12-20T10:00:00Z' },
    { purpose: 'assessment', status: 'granted', method: 'in_person_guardian', authorized_by_name: 'Mulugeta Haile', wording_version: 'v1.0', decided_at: '2026-12-01T10:00:00Z' },
    { purpose: 'optional_media', status: 'granted', method: 'in_person_guardian', authorized_by_name: 'Mulugeta Haile', wording_version: 'v1.0', decided_at: '2025-01-01T10:00:00Z', expires_at: '2025-06-01T00:00:00Z' },
  ]
  // First: only a temporary school_id exists (no profile_photo) -> photo investigation hold must refuse targeting school_id
  mockEvidenceFilesOverride = [{ evidence_id: '80000000-0000-4000-8000-000000000599', evidence_kind: 'school_id', is_current: true }]
  await pr8Page.getByRole('button', { name: 'Actions for Bereket Mulugeta Haile' }).first().click()
  await Promise.all([
    pr8Page.waitForResponse(r => r.url().endsWith('consent_evidence_command')),
    pr8Page.getByRole('menuitem', { name: 'Consent & photo' }).click(),
  ])
  await pr8Modal.locator('article.row-card', { hasText: 'Participation & assessment' }).getByText('Withdrawn', { exact: true }).waitFor()
  await pr8Modal.locator('article.row-card', { hasText: 'Optional media use' }).getByText('Expired', { exact: true }).waitFor()
  await pr8Modal.getByLabel('Proposed replacement photo').fill('athlete-photos/20000000-0000-4000-8000-000000000501/hold-guard.jpg')
  await pr8Modal.getByRole('button', { name: 'Request photo replacement', exact: true }).click()
  const holdsBeforeTempIdGuard = recordedCalls.filter(c => c.rpc === 'consent_evidence_command' && c.payload.operation === 'place_evidence_hold').length
  await pr8Modal.getByRole('button', { name: 'Hold previous photo for investigation', exact: true }).click()
  await pr8Modal.getByText(/No verified previous profile-photo evidence record/).waitFor()
  assert.equal(
    recordedCalls.filter(c => c.rpc === 'consent_evidence_command' && c.payload.operation === 'place_evidence_hold').length,
    holdsBeforeTempIdGuard,
    'Investigation hold must never target a temporary school_id evidence record'
  )
  await pr8Modal.getByRole('button', { name: 'Close', exact: true }).click()

  // Next: genuine profile_photo evidence_id enables place_evidence_hold cleanly
  mockEvidenceFilesOverride = null
  mockConsentHistoryOverride = null
  await pr8Page.getByRole('button', { name: 'Actions for Bereket Mulugeta Haile' }).first().click()
  await Promise.all([
    pr8Page.waitForResponse(r => r.url().endsWith('consent_evidence_command')),
    pr8Page.getByRole('menuitem', { name: 'Consent & photo' }).click(),
  ])
  await pr8Modal.getByLabel('Proposed replacement photo').fill('athlete-photos/20000000-0000-4000-8000-000000000501/hold-test.jpg')
  await pr8Modal.getByRole('button', { name: 'Request photo replacement', exact: true }).click()
  await pr8Modal.getByLabel('Investigation hold basis (optional)').fill('Safeguarding review #88')
  await pr8Modal.getByRole('button', { name: 'Hold previous photo for investigation', exact: true }).click()
  await pr8Modal.getByText('Previous photo held for investigation.').waitFor()
  const latestHold = recordedCalls.filter(c => c.rpc === 'consent_evidence_command' && c.payload.operation === 'place_evidence_hold').at(-1)
  assert.equal(latestHold?.payload.evidence_file_id, '80000000-0000-4000-8000-000000000501', 'place_evidence_hold must target verified profile_photo UUID')
  // Failed register_evidence surfaces alert and does not allow verify_and_purge_id without evidence_file_id
  failNextRegisterEvidence = true
  await pr8Modal.getByLabel('Upload consent or temporary ID document').setInputFiles({ name: 'bad-id.png', mimeType: 'image/png', buffer: tinyPng })
  await pr8Modal.getByRole('alert').waitFor()
  assert.equal(await pr8Modal.getByRole('button', { name: 'Verify & purge temporary ID', exact: true }).count(), 0, 'Failed register_evidence must not expose purge button')
  await pr8Modal.getByRole('button', { name: 'Close', exact: true }).click()

  // 8C. Roster import: realistic SQL list_batches (no photo_ref/consent_recorded columns) honors server ready status,
  // multi-char photo typing does NOT unmount input or spam correct_row, Save row evidence sends ONE canonical correct_row,
  // and partial confirm_ready_rows (confirmed_count < ready.length) reloads server batch state instead of marking all imported
  restoreBatchRows = [
    {
      row_id: '80000000-0000-4000-8000-000000000554',
      row_number: 1,
      given_name: 'Selamawit',
      father_name: 'Bekele',
      grandfather_name: 'Girma',
      date_of_birth: '2011-05-11',
      branch_id: pr8BranchId,
      team_id: null,
      validation_status: 'ready',
      validation_reason: null,
    },
    {
      row_id: '80000000-0000-4000-8000-000000000555',
      row_number: 2,
      given_name: 'Hanna',
      father_name: 'Tesfaye',
      grandfather_name: 'Desta',
      date_of_birth: '2012-02-10',
      branch_id: pr8BranchId,
      team_id: null,
      validation_status: 'incomplete',
      validation_reason: 'missing_consent_or_photo',
    },
  ]
  await pr8Page.getByRole('button', { name: 'Import roster', exact: true }).first().click()
  await pr8Modal.getByText('Selamawit Bekele Girma').waitFor()
  await pr8Modal.getByText('Hanna Tesfaye Desta').waitFor()
  // Server-ready Row 1 stays Ready (1) even though SQL list_batches omits photo_ref/consent_recorded
  await pr8Modal.getByRole('button', { name: 'Import 1 ready row(s)', exact: true }).waitFor()
  const correctCallsBeforeEdit = recordedCalls.filter(c => c.rpc === 'roster_import_command' && c.payload.operation === 'correct_row').length
  // Type full filename into Row 2 photo input -> input stays mounted and sends ZERO per-keystroke RPCs
  await pr8Modal.getByLabel('Row 2 photo reference').fill('hanna-2026.jpg')
  assert.equal(await pr8Modal.getByLabel('Row 2 photo reference').inputValue(), 'hanna-2026.jpg', 'Photo reference input must remain mounted while typing')
  await pr8Modal.getByLabel('Confirm Row 2 consent on file').check()
  assert.equal(
    recordedCalls.filter(c => c.rpc === 'roster_import_command' && c.payload.operation === 'correct_row').length,
    correctCallsBeforeEdit,
    'Typing photo_ref and toggling consent must not fire partial per-keystroke correct_row RPCs'
  )
  await Promise.all([
    pr8Page.waitForResponse(r => r.url().endsWith('roster_import_command')),
    pr8Modal.getByRole('button', { name: 'Save Row 2 evidence', exact: true }).click(),
  ])
  const correctCallsAfterSave = recordedCalls.filter(c => c.rpc === 'roster_import_command' && c.payload.operation === 'correct_row')
  assert.equal(correctCallsAfterSave.length, correctCallsBeforeEdit + 1, 'Save Row 2 evidence must fire exactly one correct_row RPC')
  assert.equal(correctCallsAfterSave.at(-1)?.payload.row_id, '80000000-0000-4000-8000-000000000555', 'correct_row must pass canonical row_id')
  assert.equal(correctCallsAfterSave.at(-1)?.payload.photo_ref, 'hanna-2026.jpg', 'correct_row must pass complete photo_ref')
  assert.equal(correctCallsAfterSave.at(-1)?.payload.consent_recorded, true, 'correct_row must pass consent_recorded')
  // Malformed replacement upload while restored batch is loaded must preserve restored rows AND activeBatchId (no accidental re-staging)
  await pr8Modal.locator('input[type="file"][accept*=".xlsx"]').setInputFiles({
    name: 'malformed-replacement.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('given,father,grandfather,dob,branch,team\r\nBad,Row,Data,2011-01-01,"Unclosed,U15\r\n', 'utf8'),
  })
  await pr8Modal.getByText('Could not parse roster file. Upload a valid .csv or .xlsx workbook.').waitFor()
  // Partial confirmation: confirming restored server batch confirms original batch_id directly (zero re-staging!)
  // and reloads server batch state when server confirms 1 of 2 ready rows and skips 1
  const stageCallsBeforeRestoreConfirm = recordedCalls.filter(c => c.rpc === 'roster_import_command' && c.payload.operation === 'stage_batch').length
  mockPartialConfirmNext = true
  await pr8Modal.getByRole('button', { name: 'Import 2 ready row(s)', exact: true }).click()
  await pr8Modal.getByText(/Server confirmed 1 of 2 row\(s\) \(1 skipped\)/).waitFor()
  assert.equal(
    recordedCalls.filter(c => c.rpc === 'roster_import_command' && c.payload.operation === 'stage_batch').length,
    stageCallsBeforeRestoreConfirm,
    'Restored ready rows must confirm their original batch_id directly without re-staging'
  )
  const directConfirm = recordedCalls.filter(c => c.rpc === 'roster_import_command' && c.payload.operation === 'confirm_ready_rows').at(-1)
  assert.equal(directConfirm?.payload.batch_id, '80000000-0000-4000-8000-000000000504', 'Must confirm restored server batch_id directly')
  await pr8Modal.getByText('Hanna Tesfaye Desta').waitFor()
  // Fresh upload with unknown branch name must BLOCK staging (preventing silent SQL fallback to default branch)
  const uuidTeamId = '60000000-0000-4000-8000-000000000555'
  const badBranchCsv = `given,father,grandfather,dob,branch,team,photo_ref,consent_recorded\r\nKaleb,Tadesse,Desta,2011-08-12,Unknown District,${uuidTeamId},kaleb.jpg,true\r\n`
  await pr8Modal.locator('input[type="file"][accept*=".xlsx"]').setInputFiles({
    name: 'unknown-branch.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(badBranchCsv, 'utf8'),
  })
  const stageCallsBeforeBadBranch = recordedCalls.filter(c => c.rpc === 'roster_import_command' && c.payload.operation === 'stage_batch').length
  await pr8Modal.getByRole('button', { name: 'Import 1 ready row(s)', exact: true }).click()
  await pr8Modal.getByText(/could not be matched to a known branch UUID/).waitFor()
  assert.equal(
    recordedCalls.filter(c => c.rpc === 'roster_import_command' && c.payload.operation === 'stage_batch').length,
    stageCallsBeforeBadBranch,
    'Unresolved named branch must block stage_batch instead of falling back to SQL default branch'
  )
  // Fresh upload with resolvable named branch ("Yeka Branch") + UUID team_id must resolve branch_id UUID and pass team_id UUID (never branch_name/team_name)
  const branchTeamCsv = `given,father,grandfather,dob,branch,team,photo_ref,consent_recorded\r\nKaleb,Tadesse,Desta,2011-08-12,Yeka Branch,${uuidTeamId},kaleb.jpg,true\r\n`
  await pr8Modal.locator('input[type="file"][accept*=".xlsx"]').setInputFiles({
    name: 'branch-team-check.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(branchTeamCsv, 'utf8'),
  })
  await pr8Modal.getByRole('button', { name: 'Import 1 ready row(s)', exact: true }).click()
  await pr8Modal.getByText(/Imported 1 ready row\(s\) confirmed by server/).waitFor()
  const latestStage = recordedCalls.filter(c => c.rpc === 'roster_import_command' && c.payload.operation === 'stage_batch').at(-1)
  assert.equal(latestStage?.payload.rows?.[0]?.branch_id, '44444444-4444-4444-4444-444444444444', 'Named Yeka Branch must resolve to Yeka branch_id UUID')
  assert.equal(latestStage?.payload.rows?.[0]?.team_id, uuidTeamId, 'UUID team input must map to team_id')
  assert.equal('branch_name' in (latestStage?.payload.rows?.[0] ?? {}), false, 'Staged row must not send ignored branch_name')
  assert.equal('team_name' in (latestStage?.payload.rows?.[0] ?? {}), false, 'Staged row must not send ignored team_name')
  restoreBatchRows = []
  await pr8Modal.getByRole('button', { name: 'Close', exact: true }).click()
  await pr8Page.getByText('Selamawit Bekele Girma').waitFor()

  // 8D. Transfers: rejects same-org destination UUID (even with enrolment override populated) and surfaces archive error cleanly
  failArchivedAthletes = true
  await pr8Page.getByRole('button', { name: 'Actions for Bereket Mulugeta Haile' }).first().click()
  await pr8Page.getByRole('menuitem', { name: 'Transfer athlete' }).click()
  await pr8Modal.getByRole('alert').waitFor()
  await pr8Modal.getByLabel('Receiving organization ID').fill(pr8OrgId)
  await pr8Modal.getByRole('button', { name: 'Start transfer request', exact: true }).click()
  await pr8Modal.getByText(/must differ from the departing organization/).waitFor()
  await pr8Modal.getByRole('button', { name: 'Close', exact: true }).click()

  // 8E. Recovery without view_restricted_recovery: calls org-level get_availability, hides clinical details, and nonparticipation never mutates episode body_area
  await pr8Page.locator('aside').getByRole('button', { name: 'Development & Recovery' }).click()
  await pr8Page.getByRole('button', { name: 'Recovery & Availability', exact: true }).click()
  await pr8Page.getByText(/Private recovery history and clearance controls are concealed/).waitFor()
  assert.equal(await pr8Page.getByText(/Grade 1 right hamstring strain/).count(), 0, 'Clinical notes leaked without view_restricted_recovery')
  const availCall = recordedCalls.filter(c => c.rpc === 'recovery_command').at(-1)
  assert.equal(availCall?.payload.operation, 'get_availability', 'Non-recovery staff must call get_availability')

  // 8F. Report export: renders REAL server-returned headers/rows into downloaded PDF and Excel (not static placeholders)
  await pr8Page.locator('aside').getByRole('button', { name: 'Reports & Exports' }).click()
  const [pr8PdfDl] = await Promise.all([
    pr8Page.waitForEvent('download'),
    pr8Page.getByRole('button', { name: 'Export PDF', exact: true }).click(),
  ])
  const pr8PdfPath = await pr8PdfDl.path()
  const pr8PdfText = execFileSync(
    'python',
    ['-X', 'utf8', '-c', 'import pypdf,sys; print(pypdf.PdfReader(sys.argv[1]).pages[0].extract_text())', pr8PdfPath],
    { encoding: 'utf8' }
  )
  assert(pr8PdfText.includes('Samuel Tadesse'), `Export PDF missing real server row "Samuel Tadesse": ${pr8PdfText}`)
  assert(pr8PdfText.includes('AMS-CTR001'), `Export PDF missing real server row "AMS-CTR001": ${pr8PdfText}`)
  assert(pr8PdfText.includes('3.42'), `Export PDF missing real server value "3.42": ${pr8PdfText}`)

  const [pr8XlsxDl] = await Promise.all([
    pr8Page.waitForEvent('download'),
    pr8Page.getByRole('button', { name: 'Export Excel', exact: true }).click(),
  ])
  const pr8XlsxWb = XLSX.read(readFileSync(await pr8XlsxDl.path()), { type: 'buffer' })
  const pr8XlsxText = pr8XlsxWb.SheetNames.map(n => XLSX.utils.sheet_to_csv(pr8XlsxWb.Sheets[n])).join('\n')
  assert(pr8XlsxText.includes('Samuel Tadesse') && pr8XlsxText.includes('AMS-CTR001') && pr8XlsxText.includes('3.42'), `Export Excel missing real server rows: ${pr8XlsxText}`)

  // 8G. Offline concerns replay via record_concern (never sync_entry), station deferral requires explicit station + expected_revision + handles routed_late_review, and real SQL get_event disables unbacked corrections & late reviews
  includeServerFinalizationFixtures = false
  await pr8Page.locator('aside').getByRole('button', { name: 'Events & Capture' }).click()
  await pr8Page.getByRole('button', { name: 'New event' }).first().click()
  await pr8Modal.getByLabel('Event title').fill('PR-8 Contract Event')
  await Promise.all([
    pr8Page.waitForResponse(r => r.url().endsWith('assessment_event_command')),
    pr8Modal.getByRole('button', { name: 'Create event', exact: true }).click(),
  ])
  await pr8Page.getByText(/Solo event created/).waitFor()
  await pr8Page.getByText(/Samuel Tadesse Girma/).first().waitFor()
  // Offline concern replays via record_concern (never overwrites station entry)
  const syncCountBeforeConcern = recordedCalls.filter(c => c.rpc === 'offline_sync_command' && c.payload.operation === 'sync_entry').length
  await pr8Page.context().setOffline(true)
  await pr8Page.evaluate(() => window.dispatchEvent(new Event('offline')))
  await pr8Page.getByLabel('Concern or deferral reason').fill('Offline concern must stay record_concern')
  await pr8Page.getByRole('button', { name: 'Record deferral', exact: true }).click()
  await pr8Page.getByText('Saved on this device').first().waitFor()
  await pr8Page.context().setOffline(false)
  await pr8Page.evaluate(() => window.dispatchEvent(new Event('online')))
  await pr8Page.getByRole('button', { name: 'Sync pending changes', exact: true }).click()
  await pr8Page.getByText(/Pending changes synced/).waitFor()
  assert.equal(
    recordedCalls.filter(c => c.rpc === 'offline_sync_command' && c.payload.operation === 'sync_entry').length,
    syncCountBeforeConcern,
    'Queued offline concern must replay via record_concern, never sync_entry'
  )
  // Explicit station deferral mode starts unselected (blocks accidental station overwrite), handles PT409 stale_revision as Conflict, and handles routed_late_review separately from synced
  await pr8Page.getByRole('button', { name: 'Station deferral', exact: true }).click()
  const stationSelect = pr8Page.getByLabel('Deferral station')
  await stationSelect.waitFor()
  assert.equal(await stationSelect.inputValue(), '', 'Station deferral must not auto-select the first station')
  await pr8Page.getByLabel('Concern or deferral reason').fill('Blocked without explicit station')
  await pr8Page.getByRole('button', { name: 'Record deferral', exact: true }).click()
  await pr8Page.getByText(/Select an explicit event station/).waitFor()
  assert.equal(
    recordedCalls.filter(c => c.rpc === 'offline_sync_command' && c.payload.operation === 'sync_entry').length,
    syncCountBeforeConcern,
    'Station deferral without selected station must not call sync_entry'
  )
  // Explicitly select station -> PT409 stale_revision surfaces Conflict without overwriting existing entry
  const stationOptions = await stationSelect.locator('option').evaluateAll(opts => opts.map(o => o.value).filter(Boolean))
  assert(stationOptions.length >= 1, 'Expected at least one valid UUID station option')
  await stationSelect.selectOption(stationOptions[0])
  await pr8Page.context().setOffline(true)
  await pr8Page.evaluate(() => window.dispatchEvent(new Event('offline')))
  await pr8Page.getByLabel('Concern or deferral reason').fill('Conflict check against existing entry')
  await pr8Page.getByRole('button', { name: 'Record deferral', exact: true }).click()
  await pr8Page.context().setOffline(false)
  await pr8Page.evaluate(() => window.dispatchEvent(new Event('online')))
  conflictNextSyncEntry = true
  await pr8Page.getByRole('button', { name: 'Sync pending changes', exact: true }).click()
  await pr8Page.getByText(/Existing server station entries were preserved/).waitFor()
  await pr8Page.locator('article.row-card .pill', { hasText: 'Conflict' }).first().waitFor()

  // Explicitly selected station deferral after finalization routes to late review separately from synced
  await pr8Page.context().setOffline(true)
  await pr8Page.evaluate(() => window.dispatchEvent(new Event('offline')))
  await pr8Page.getByLabel('Concern or deferral reason').fill('Late station deferral after finalization')
  await pr8Page.getByRole('button', { name: 'Record deferral', exact: true }).click()
  await pr8Page.context().setOffline(false)
  await pr8Page.evaluate(() => window.dispatchEvent(new Event('online')))
  routeNextSyncAsLateReview = true
  await pr8Page.getByRole('button', { name: 'Sync pending changes', exact: true }).click()
  await pr8Page.getByText('Routed for late review').first().waitFor()

  // With exact live SQL get_event (no results / late_reviews), Finalization shows zero invented late submissions and disables unbacked corrections
  await pr8Page.getByRole('button', { name: 'Review & Finalize', exact: true }).click()
  await pr8Page.getByText('No pending late submissions returned for this event.').waitFor()
  await pr8Page.getByLabel('Override reason (required for unconfirmed stations)').fill('Station confirmed verbally')
  await pr8Page.getByRole('button', { name: 'Finalize with reasoned override', exact: true }).click()
  await pr8Page.getByText(/OFFICIAL-V1-LOCKED/).waitFor()
  await pr8Page.getByText(/No authoritative finalized result IDs are available/).waitFor()
  assert.equal(await pr8Page.getByRole('button', { name: 'Submit correction request', exact: true }).count(), 0, 'Must not allow correction submission without authoritative server result_id')
  includeServerFinalizationFixtures = true

  // Mobile 375px check on PR-8 aligned screens
  await pr8Page.setViewportSize({ width: 375, height: 812 })
  const pr8Overflow = await pr8Page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  assert(pr8Overflow <= 2, `PR-8 mobile 375px overflow: ${pr8Overflow}px`)
  await pr8Page.close()

  // 8H. Platform TransferEscalations: surfaces 403 error alert (no silent swallowing), retries cleanly, and disputes retain Disputed status (never Resolved)
  required = true
  verified = true
  user.factors = [{ id: 'factor', status: 'verified', factor_type: 'totp' }]
  platform = { roles: [{ role: 'system_administrator', programme_id: null }] }
  context = { assignments: [] }
  failListEscalations = true
  const pr8AdminPage = await open(true)
  await pr8AdminPage.setViewportSize({ width: 1280, height: 800 })
  await pr8AdminPage.keyboard.press('Control+Shift+M')
  await pr8AdminPage.getByPlaceholder('Enter access key').fill('COREFIT-SYSADMIN')
  await pr8AdminPage.getByRole('button', { name: 'Continue', exact: true }).click()
  await pr8AdminPage.getByLabel('Administrator email').fill(email)
  await pr8AdminPage.locator('input[name="secret"]').fill('synthetic')
  await pr8AdminPage.getByRole('button', { name: 'Sign in as System Admin', exact: true }).click()
  await pr8AdminPage.getByRole('heading', { name: 'Dashboard', level: 1 }).waitFor()
  if (await pr8AdminPage.locator('.walkthrough-dock').count()) {
    await pr8AdminPage.locator('.walkthrough-dock').getByRole('button', { name: 'Skip' }).click()
    await pr8AdminPage.locator('.walkthrough-dock').waitFor({ state: 'detached' })
  }
  await pr8AdminPage.locator('aside').getByRole('button', { name: 'Transfer Escalations' }).click()
  await pr8AdminPage.getByRole('alert').waitFor()
  failListEscalations = false
  await pr8AdminPage.getByRole('button', { name: 'Retry', exact: true }).click()
  await pr8AdminPage.getByText('AMS-2026-0101 · Bole Academy → Yeka FC').waitFor()
  await pr8AdminPage.getByRole('button', { name: 'Hold as disputed', exact: true }).click()
  await pr8AdminPage.getByText('Escalated transfer held under dispute.').waitFor()
  assert.equal(await pr8AdminPage.locator('article.row-card .pill', { hasText: 'Resolved' }).count(), 0, 'Disputed transfer must not be marked Resolved')
  await pr8AdminPage.getByText(/Disputed/).first().waitFor()
  await pr8AdminPage.close()

  assert.deepEqual(pr8PageErrors, [], `Unexpected PR-8 page errors: ${pr8PageErrors.join('; ')}`)
  for (const requiredKey of [
    'staff_invitation_command.issue',
    'consent_evidence_command.record_consent',
    'consent_evidence_command.request_photo_replacement',
    'consent_evidence_command.approve_photo_replacement',
    'consent_evidence_command.place_evidence_hold',
    'athlete_registry_command.resolve_reference',
    'athlete_registry_command.register',
    'storage_media_command.prepare_upload',
    'roster_import_command.stage_batch',
    'roster_import_command.list_batches',
    'roster_import_command.confirm_ready_rows',
    'transfer_command.request_transfer',
    'transfer_command.get_authorized_history',
    'transfer_command.list_escalations',
    'offline_sync_command.record_concern',
    'offline_sync_command.sync_entry',
    'event_finalization_command.review_late_sync',
    'event_finalization_command.request_correction',
    'recovery_command.list_episodes',
    'recovery_command.get_availability',
    'report_export_command.generate_export',
  ]) {
    assert((boundaryChecks.byRpcOp[requiredKey] ?? 0) >= 1, `Contract boundary ${requiredKey} was never exercised in Playwright`)
  }
  console.log(`PR-8 strict rpc-boundaries.json contract assertions passed (${boundaryChecks.total} validated RPC calls across ${Object.keys(boundaryChecks.byRpcOp).length} boundaries)`)

  // Guardrail: Zero leftover "Simulate " strings in production web/src/*.tsx
  const simHits = readdirSync('./src').filter(f => f.endsWith('.tsx')).filter(f => readFileSync(`./src/${f}`, 'utf8').includes('Simulate '))
  assert.deepEqual(simHits, [], `Unexpected "Simulate " strings found in web/src/*.tsx: ${simHits.join(', ')}`)
  console.log('Zero "Simulate " strings in web/src/*.tsx guardrail passed')
} finally { await browser.close() }
