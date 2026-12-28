export type Translate = (en: string, am: string) => string

export const tr = (am: boolean): Translate => (en, amharic) => am ? amharic : en

function toTitleCase(raw: string): string {
  return raw
    .replaceAll('_', ' ')
    .replaceAll('-', ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, c => c.toUpperCase())
}

function toSentenceCase(raw: string): string {
  const cleaned = raw.replaceAll('_', ' ').replaceAll('-', ' ').replace(/\s+/g, ' ').trim()
  if (!cleaned) return ''
  return cleaned[0].toUpperCase() + cleaned.slice(1)
}

const ROLE_LABELS: Record<string, [string, string]> = {
  system_administrator: ['System Administrator', 'የሲስተም አስተዳዳሪ'],
  programme_lead: ['Programme Lead', 'የፕሮግራም መሪ'],
  organization_administrator: ['Organization Administrator', 'የድርጅት አስተዳዳሪ'],
  branch_manager: ['Branch Manager', 'የቅርንጫፍ ሥራ አስኪያጅ'],
  head_coach: ['Head Coach', 'ዋና አሰልጣኝ'],
  performance_coach: ['Performance Coach', 'የአፈጻጸም አሰልጣኝ'],
}

export function roleLabel(role: string, am: boolean): string {
  const entry = ROLE_LABELS[role]
  if (entry) return am ? entry[1] : entry[0]
  return toTitleCase(role)
}

const ACTION_LABELS: Record<string, [string, string]> = {
  entry: ['Record assessment attempts', 'የምዘና ሙከራዎችን መዝግብ'],
  finalize: ['Finalize official results', 'ኦፊሴላዊ ውጤቶችን አጠናቅቅ'],
  register_athletes: ['Register athletes', 'አትሌቶችን መዝግብ'],
  manage_invitations: ['Manage staff invitations', 'የሠራተኛ ግብዣዎችን አስተዳድር'],
  approve_corrections: ['Approve result corrections', 'የውጤት ማስተካከያዎችን አጽድቅ'],
  view_restricted_recovery: ['View restricted recovery notes', 'የተገደቡ የማገገሚያ ማስታወሻዎችን ይመልከቱ'],
}

const ACTION_DESCRIPTIONS: Record<string, [string, string]> = {
  entry: [
    'Record live or offline test results during events',
    'በክስተቶች ወቅት ቀጥታ ወይም ከመስመር ውጭ የሙከራ ውጤቶችን መዝግብ',
  ],
  finalize: [
    'Review, confirm, and lock official event scores',
    'ኦፊሴላዊ የክስተት ውጤቶችን ገምግም፣ አረጋግጥ እና ቆልፍ',
  ],
  register_athletes: [
    'Add, import, and manage athlete profiles',
    'የአትሌቶችን መገለጫዎች አክል፣ አስገባ እና አስተዳድር',
  ],
  manage_invitations: [
    'Invite, resend, or revoke staff access',
    'የሠራተኛ መዳረሻን ጋብዝ፣ እንደገና ላክ ወይም ሰርዝ',
  ],
  approve_corrections: [
    'Review and approve post-finalization edits',
    'ከማጠናቀቅ በኋላ የሚቀርቡ ማስተካከያዎችን ገምግም እና አጽድቅ',
  ],
  view_restricted_recovery: [
    'Access confidential injury and recovery details',
    'ሚስጥራዊ የጉዳት እና የማገገሚያ ዝርዝሮችን ተመልከት',
  ],
}

export function actionLabel(action: string, am: boolean): string {
  const entry = ACTION_LABELS[action]
  if (entry) return am ? entry[1] : entry[0]
  return toSentenceCase(action)
}

export function actionDescription(action: string, am: boolean): string {
  const entry = ACTION_DESCRIPTIONS[action]
  if (entry) return am ? entry[1] : entry[0]
  return ''
}

const STATUS_LABELS: Record<string, [string, string]> = {
  active: ['Active', 'ንቁ'],
  revoked: ['Revoked', 'ተሰርዟል'],
  pending: ['Pending', 'በመጠባበቅ ላይ'],
  pending_review: ['Pending Review', 'ግምገማ ይጠብቃል'],
  accepted: ['Accepted', 'ተቀባይነት አግኝቷል'],
  approved: ['Approved', 'ጸድቋል'],
  rejected: ['Rejected', 'ውድቅ ተደርጓል'],
  declined: ['Declined', 'ውድቅ ተደርጓል'],
  expired: ['Expired', 'ጊዜው አልፏል'],
  superseded: ['Superseded', 'ተተክቷል'],
  draft: ['Draft', 'ረቂቅ'],
  published: ['Published', 'ታትሟል'],
  finalized: ['Finalized', 'ተጠናቋል'],
  archived: ['Archived', 'ተቀምጧል'],
  closed: ['Closed', 'ተዘግቷል'],
  open: ['Open', 'ክፍት'],
  escalated: ['Escalated', 'ተላልፏል'],
  overdue: ['Overdue', 'ጊዜው አልፏል'],
  resolved: ['Resolved', 'ተወስኗል'],
  on_track: ['On Track', 'በጥሩ ሁኔታ ላይ'],
  at_risk: ['At Risk', 'በስጋት ላይ'],
  behind: ['Behind Schedule', 'ከጊዜ ገደብ በኋላ'],
  none: ['None', 'ምንም'],
  provisional: ['Provisional', 'ጊዜያዊ'],
  official: ['Official', 'ኦፊሴላዊ'],
  verified: ['Verified', 'ተረጋግጧል'],
  completed: ['Completed', 'ተጠናቋል'],
  available: ['Available', 'ዝግጁ'],
  conditional: ['Conditional', 'በሁኔታ የተፈቀደ'],
  restricted: ['Restricted', 'የተገደበ'],
  permitted: ['Permitted', 'የተፈቀደ'],
  birthday_no_auto: ['No Automatic Access', 'ራስ-ሰር መዳረሻ የለም'],
  saved_device: ['Saved on Device', 'በመሣሪያ ላይ ተቀምጧል'],
  syncing: ['Syncing', 'በማመሳሰል ላይ'],
  synced: ['Synced', 'ተመሳስሏል'],
  conflict: ['Conflict', 'ግጭት'],
}

export function statusLabel(status: string, am: boolean): string {
  const key = status.trim().toLowerCase()
  const entry = STATUS_LABELS[key]
  if (entry) return am ? entry[1] : entry[0]
  return toTitleCase(status)
}

const DELIVERY_LABELS: Record<string, [string, string]> = {
  queued: ['Queued', 'በወረፋ ላይ'],
  sent: ['Sent', 'ተልኳል'],
  delivered: ['Delivered', 'ደርሷል'],
  failed: ['Failed', 'አልተላከም'],
  cancelled: ['Cancelled', 'ተሰርዟል'],
}

export function deliveryLabel(status: string, am: boolean): string {
  const key = status.trim().toLowerCase()
  const entry = DELIVERY_LABELS[key]
  if (entry) return am ? entry[1] : entry[0]
  return toTitleCase(status)
}

const CATEGORY_LABELS: Record<string, [string, string]> = {
  administrative: ['Administrative', 'አስተዳደራዊ'],
  operational: ['Operational', 'የሥራ ሂደት'],
  governance: ['Governance', 'አስተዳደር'],
  security: ['Security', 'ደህንነት'],
  recovery: ['Recovery', 'ማገገሚያ'],
  assessments: ['Assessments', 'ምዘናዎች'],
  general: ['General', 'አጠቃላይ'],
}

export function categoryLabel(category: string, am: boolean): string {
  const key = category.trim().toLowerCase()
  const entry = CATEGORY_LABELS[key]
  if (entry) return am ? entry[1] : entry[0]
  return toTitleCase(category)
}

const METHOD_LABELS: Record<string, [string, string]> = {
  timing_gate: ['Electronic timing gate', 'የኤሌክትሮኒክ የጊዜ በር'],
  electronic_timing_gate: ['Electronic timing gate', 'የኤሌክትሮኒክ የጊዜ በር'],
  manual_stopwatch: ['Handheld stopwatch', 'የእጅ ሰዓት'],
  handheld_stopwatch: ['Handheld stopwatch', 'የእጅ ሰዓት'],
  jump_mat: ['Jump mat', 'የዝላይ ምንጣፍ'],
  tape_measure: ['Tape measure', 'መለኪያ ቴፕ'],
  photocell: ['Photocell timing', 'ፎቶሴል ጊዜ መለኪያ'],
  force_plate: ['Force plate', 'የኃይል መለኪያ ሰሌዳ'],
  optical_sensor: ['Optical sensor', 'ኦፕቲካል ሴንሰር'],
  other: ['Other method', 'ሌላ ዘዴ'],
}

export function methodLabel(method: string, am: boolean): string {
  const key = method.trim().toLowerCase()
  const entry = METHOD_LABELS[key]
  if (entry) return am ? entry[1] : entry[0]
  return toSentenceCase(method)
}

const SLUG_LABELS: Record<string, [string, string]> = {
  staff_role_assigned: ['Staff Role Assigned', 'የሠራተኛ ሚና ተመድቧል'],
  staff_assignment_updated: ['Staff Assignment Updated', 'የሠራተኛ ምደባ ተዘምኗል'],
  staff_assignment_revoked: ['Staff Assignment Removed', 'የሠራተኛ ምደባ ተወግዷል'],
  staff_invitation_issued: ['Staff Invitation Sent', 'የሠራተኛ ግብዣ ተልኳል'],
  staff_invitation_accepted: ['Staff Invitation Accepted', 'የሠራተኛ ግብዣ ተቀባይነት አግኝቷል'],
  staff_invitation_revoked: ['Staff Invitation Revoked', 'የሠራተኛ ግብዣ ተሰርዟል'],
  organization_approved: ['Organization Approved', 'ድርጅት ጸድቋል'],
  organization_created: ['Organization Created', 'ድርጅት ተፈጥሯል'],
  cycle_activated: ['Assessment Cycle Activated', 'የምዘና ዙር ነቅቷል'],
  protocol_published: ['Protocol Published', 'ፕሮቶኮል ታትሟል'],
  release_approved: ['Report Release Approved', 'የሪፖርት ልቀት ጸድቋል'],
  talent_names_revealed: ['Talent Names Revealed', 'የተሰጥኦ ስሞች ተገልጠዋል'],
  transfer_approved: ['Transfer Approved', 'ዝውውር ጸድቋል'],
  transfer_escalated: ['Transfer Escalated', 'ዝውውር ተላልፏል'],
  missing_required_tests: ['Missing required tests', 'ያልተሟሉ አስገዳጅ ሙከራዎች'],
  incompatible_method_results: ['Incompatible method results', 'የማይጣጣሙ የዘዴ ውጤቶች'],
  unfinalized_events: ['Unfinalized events', 'ያልተጠናቀቁ ክስተቶች'],
  adult_athlete: ['Adult Athlete', 'አዋቂ አትሌት'],
  guardian: ['Parent / Guardian', 'ወላጅ / አሳዳጊ'],
}

export function humanizeSlug(slug: string, am: boolean): string {
  const key = slug.trim().toLowerCase()
  const entry = SLUG_LABELS[key]
  if (entry) return am ? entry[1] : entry[0]
  if (STATUS_LABELS[key]) return statusLabel(key, am)
  if (ROLE_LABELS[key]) return roleLabel(key, am)
  if (ACTION_LABELS[key]) return actionLabel(key, am)
  return toTitleCase(slug)
}

export function humanizeError(
  err: { code?: string | null; message?: string | null } | string | null | undefined,
  am: boolean,
  fallback?: string
): string {
  const defaultMsg = fallback ?? (am ? 'ጥያቄውን ማጠናቀቅ አልተቻለም። እባክዎ እንደገና ይሞክሩ።' : 'Could not complete this request. Please try again.')
  if (!err) return defaultMsg
  const code = typeof err === 'string' ? '' : String(err.code ?? '').trim().toUpperCase()
  const rawMsg = (typeof err === 'string' ? err : String(err.message ?? '')).trim()
  const lower = rawMsg.toLowerCase()

  if (lower.includes('last_org_admin')) {
    return am
      ? 'የመጨረሻውን ንቁ የድርጅት አስተዳዳሪ ማስወገድ ወይም መቀየር አይቻልም። መጀመሪያ ሌላ የድርጅት አስተዳዳሪ ይመድቡ።'
      : 'Cannot remove or downgrade the last active Organization Administrator. Assign another Organization Administrator first.'
  }
  if (lower.includes('mfa_required') || lower.includes('aal2')) {
    return am
      ? 'ይህን ተግባር ለማከናወን ባለሁለት ደረጃ ማረጋገጫ (2FA) ያስፈልጋል።'
      : 'Two-factor verification is required to perform this action.'
  }
  if (lower.includes('action_not_allowed')) {
    return am
      ? 'የተመረጠው ፈቃድ ለዚህ ሚና አይፈቀድም።'
      : 'One or more selected permissions are not permitted for this role.'
  }
  if (lower.includes('draft_changed')) {
    return am
      ? 'ይህ ረቂቅ በሌላ ሰው ተዘምኗል። ለውጦችን ከማስቀመጥዎ በፊት ያድሱ።'
      : 'This draft was updated elsewhere. Refresh before saving your changes.'
  }
  if (code === 'PT403' || code === '42501' || lower === 'forbidden' || lower.includes('permission denied')) {
    return am
      ? 'ይህን ተግባር ለማከናወን ፈቃድ የለዎትም።'
      : 'You do not have permission to perform this action.'
  }
  if (code === 'PT404' || lower === 'not_found') {
    return am
      ? 'የተጠየቀው መዝገብ አልተገኘም።'
      : 'The requested record could not be found.'
  }
  if (code === 'PT409' || lower === 'conflict') {
    return am
      ? 'ይህ ለውጥ ከነባር መዝገብ ጋር ይጋጫል። ያድሱ እና እንደገና ይሞክሩ።'
      : 'This change conflicts with an existing record. Refresh and try again.'
  }
  if (code === 'PT422' || lower === 'validation_failed') {
    return am
      ? 'እባክዎ ያስገቡትን መረጃ ያረጋግጡና እንደገና ይሞክሩ።'
      : 'Please check the details entered and try again.'
  }
  if (lower.includes('invalid login credentials') || lower === 'invalid_credentials') {
    return am
      ? 'የኢሜይል ወይም የይለፍ ቃል መረጃ ትክክል አይደለም።'
      : 'Incorrect email or password. Please try again.'
  }
  // Never leak raw snake_case error slugs or Postgres codes directly to staff
  if (!rawMsg || /^[a-z0-9_]+$/i.test(rawMsg) || /^PT\d{3}/i.test(rawMsg) || /postgres|supabase|rpc|violates|syntax error/i.test(rawMsg)) {
    return defaultMsg
  }
  return rawMsg
}
