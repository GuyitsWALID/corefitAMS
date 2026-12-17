import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import {
  Archive, ArrowRight, BarChart3, Bell, BookMarked, Building2, CalendarClock,
  CheckCircle2, ChevronLeft, ChevronRight, Compass, Fingerprint, LayoutDashboard,
  MailPlus, ShieldCheck, SlidersHorizontal, TrendingUp, UserRoundPlus, X
} from 'lucide-react'
import { tr } from './i18n'

export type WalkthroughRole =
  | 'system_administrator'
  | 'programme_lead'
  | 'organization_administrator'
  | 'branch_manager'
  | 'head_coach'
  | 'performance_coach'

interface VisualRow {
  label: string
  labelAm: string
  badge: string
  badgeAm: string
  accent?: boolean
}

interface WalkthroughStep {
  id: string
  title: string
  titleAm: string
  summary: string
  summaryAm: string
  targetView: string
  targetLabel: string
  targetLabelAm: string
  icon: typeof Compass
  visualTitle: string
  visualTitleAm: string
  visualChip: string
  visualChipAm: string
  rows: VisualRow[]
}

const STEPS: Record<WalkthroughRole, WalkthroughStep[]> = {
  system_administrator: [
    {
      id: 'sa-orgs',
      title: 'Organizations & Application Approvals',
      titleAm: 'ድርጅቶች እና የማመልከቻ ማጽደቂያዎች',
      summary: 'Review incoming organization applications, create academies directly, and issue first-administrator invitations with duplicate protection.',
      summaryAm: 'የድርጅት ማመልከቻዎችን ይገምግሙ፣ አካዳሚዎችን በቀጥታ ይፍጠሩ እና የመጀመሪያ አስተዳዳሪ ግብዣዎችን ይላኩ።',
      targetView: 'organizations',
      targetLabel: 'Organizations',
      targetLabelAm: 'ድርጅቶች',
      icon: Building2,
      visualTitle: 'Application Queue · Provisioning',
      visualTitleAm: 'የማመልከቻ ወረፋ · ማዘጋጀት',
      visualChip: 'System Admin Only',
      visualChipAm: 'ለሲስተም አስተዳዳሪ ብቻ',
      rows: [
        { label: 'Approve pending academy application', labelAm: 'በመጠባበቅ ላይ ያለ ማመልከቻን አጽድቅ', badge: 'First-admin invite', badgeAm: 'የመጀመሪያ ግብዣ', accent: true },
        { label: 'Direct organization creation', labelAm: 'ቀጥታ የድርጅት ፈጠራ', badge: 'Duplicate guard', badgeAm: 'የድግግሞሽ ጥበቃ' },
      ],
    },
    {
      id: 'sa-identity',
      title: 'Identity Resolution & Escalated 72h Transfers',
      titleAm: 'የማንነት ውሳኔ እና የ72 ሰዓት ዝውውሮች',
      summary: 'Resolve cross-organization duplicate identity flags, disputed profiles, and 72-hour escalated transfers without exposing external rosters.',
      summaryAm: 'በድርጅቶች መካከል ያሉ የተደጋገሙ ማንነቶችን እና የ72 ሰዓት ዝውውሮችን ይወስኑ።',
      targetView: 'identity',
      targetLabel: 'Identity resolution',
      targetLabelAm: 'የማንነት ውሳኔ',
      icon: Fingerprint,
      visualTitle: 'Platform Identity Escalations',
      visualTitleAm: 'የመድረክ ማንነት ውሳኔዎች',
      visualChip: '72h Escalation',
      visualChipAm: '72 ሰዓት ክትትል',
      rows: [
        { label: 'Disputed duplicate candidate', labelAm: 'አከራካሪ የተደጋገመ መዝገብ', badge: 'Merge / Distinct', badgeAm: 'አዋህድ / ለይ', accent: true },
        { label: 'Stalled 72h transfer review', labelAm: 'የቆመ 72 ሰዓት ዝውውር', badge: 'Audit logged', badgeAm: 'በኦዲት የተመዘገበ' },
      ],
    },
    {
      id: 'sa-retention',
      title: 'Platform Retention & Release Readiness',
      titleAm: 'የመድረክ ማቆየት እና የልቀት ዝግጁነት',
      summary: 'Enforce category retention policies, govern archive vs. anonymization vs. permanent deletion, and block promotion when smoke checks fail.',
      summaryAm: 'የምድብ ማቆያ ሕጎችን ያስፈጽሙ እና የልቀት ሙከራ ሲወድቅ ማስተዋወቅን ይከልክሉ።',
      targetView: 'retention',
      targetLabel: 'Retention & deletion',
      targetLabelAm: 'ማቆየት እና ስረዛ',
      icon: Archive,
      visualTitle: 'Retention & Isolated Promotion Gate',
      visualTitleAm: 'ማቆየት እና የተገለለ የልቀት በር',
      visualChip: 'Staging → Prod',
      visualChipAm: 'ስቴጂንግ → ምርት',
      rows: [
        { label: 'Recoverable archive window', labelAm: 'ሊመለስ የሚችል ማህደር', badge: 'Reason required', badgeAm: 'ምክንያት ያስፈልጋል', accent: true },
        { label: 'Release smoke test gate', labelAm: 'የልቀት ሙከራ በር', badge: 'Blocks on failure', badgeAm: 'ሲወድቅ ይከለክላል' },
      ],
    },
    {
      id: 'sa-mfa',
      title: 'Mandatory 2FA & Audit Governance',
      titleAm: 'አስገዳጅ 2FA እና የኦዲት አስተዳደር',
      summary: 'System Administrators require authenticator-app 2FA on every elevated session. Essential governance alerts remain locked in Notifications.',
      summaryAm: 'የሲስተም አስተዳዳሪዎች ሁልጊዜ የአረጋጋጭ መተግበሪያ 2FA ያስፈልጋቸዋል።',
      targetView: 'notifications',
      targetLabel: 'Notifications',
      targetLabelAm: 'ማሳወቂያዎች',
      icon: ShieldCheck,
      visualTitle: 'AAL2 Session & Essential Notices',
      visualTitleAm: 'AAL2 ክፍለ ጊዜ እና አስፈላጊ ማሳወቂያዎች',
      visualChip: 'TOTP Verified',
      visualChipAm: 'TOTP ተረጋግጧል',
      rows: [
        { label: '6-digit authenticator verification', labelAm: 'ባለ 6 አኃዝ ማረጋገጫ', badge: 'Required', badgeAm: 'አስገዳጅ', accent: true },
        { label: 'Essential security notices', labelAm: 'አስፈላጊ የደህንነት ማሳወቂያዎች', badge: 'Locked on', badgeAm: 'ተቆልፏል' },
      ],
    },
  ],
  programme_lead: [
    {
      id: 'pl-protocols',
      title: 'Publishing Shared Standards & Testing Windows',
      titleAm: 'የጋራ መስፈርቶችን እና የምዘና ጊዜያትን ማተም',
      summary: 'Define designated government protocols, equipment, eligibility, and baseline/retest windows. Published versions stay immutable.',
      summaryAm: 'የመንግሥት የምዘና ፕሮቶኮሎችን፣ መሣሪያዎችን እና የምዘና ጊዜያትን ያትሙ።',
      targetView: 'protocols',
      targetLabel: 'Protocol library',
      targetLabelAm: 'የፕሮቶኮል ቤተ-መጻሕፍት',
      icon: BookMarked,
      visualTitle: 'Shared Programme Standards',
      visualTitleAm: 'የጋራ ፕሮግራም መስፈርቶች',
      visualChip: 'Versioned v1 → v2',
      visualChipAm: 'ስሪት v1 → v2',
      rows: [
        { label: '20m Sprint · Electronic gate', labelAm: '20m Sprint · ኤሌክትሮኒክ በር', badge: 'Mandatory test', badgeAm: 'አስገዳጅ ሙከራ', accent: true },
        { label: 'Unpublished shared drafts', labelAm: 'ያልታተሙ ረቂቆች', badge: 'Hidden from orgs', badgeAm: 'ከድርጅቶች የተደበቀ' },
      ],
    },
    {
      id: 'pl-coverage',
      title: 'Monitoring District Coverage & Denominators',
      titleAm: 'የክፍለ ከተማ ሽፋን እና ቆጠራ መከታተል',
      summary: 'Compare Bole, Yeka, and Kirkos completion and paired change. Mid-cycle transfers attribute improvement to the baseline district without double counting.',
      summaryAm: 'የቦሌ፣ የካ እና ቂርቆስ ሽፋንን እና የተጣመረ ለውጥን ያነጻጽሩ።',
      targetView: 'reports',
      targetLabel: 'Programme reports',
      targetLabelAm: 'የፕሮግራም ሪፖርቶች',
      icon: BarChart3,
      visualTitle: 'Citywide & District Coverage',
      visualTitleAm: 'ከተማ አቀፍ እና ክፍለ ከተማ ሽፋን',
      visualChip: 'No Individual Data',
      visualChipAm: 'የግል መረጃ የለም',
      rows: [
        { label: 'Bole → Yeka mid-cycle transfer', labelAm: 'ከቦሌ ወደ የካ ዝውውር', badge: '1 citywide pair', badgeAm: '1 ከተማ አቀፍ ጥንድ', accent: true },
        { label: 'Citywide median change', labelAm: 'ከተማ አቀፍ መካከለኛ ለውጥ', badge: 'Individual pairs', badgeAm: 'ከግል ጥንዶች' },
      ],
    },
    {
      id: 'pl-privacy',
      title: 'Privacy-Safe Government Reports (≥10 Floor & Versioning)',
      titleAm: 'ግላዊነት የተጠበቁ የመንግሥት ሪፖርቶች (≥10 ገደብ)',
      summary: 'Enforce the 10-contributor reporting floor across Preview, PDF, and Excel. Issue versioned replacement releases while preserving originals.',
      summaryAm: 'የ10 ተሳታፊዎች ዝቅተኛ ገደብን እና የማይቀየር የልቀት ታሪክን ያስፈጽሙ።',
      targetView: 'reports',
      targetLabel: 'Programme reports',
      targetLabelAm: 'የፕሮግራም ሪፖርቶች',
      icon: ShieldCheck,
      visualTitle: 'Disclosure Controls & Release History',
      visualTitleAm: 'የግላዊነት ቁጥጥሮች እና የልቀት ታሪክ',
      visualChip: 'Min ≥ 10',
      visualChipAm: 'ዝቅተኛ ≥ 10',
      rows: [
        { label: 'Cohorts under 10 contributors/pairs', labelAm: 'ከ10 በታች ቡድኖች', badge: 'Insufficient sample', badgeAm: 'በቂ ናሙና የለም', accent: true },
        { label: 'Source correction release v1.1', labelAm: 'የእርማት ልቀት v1.1', badge: 'Preserves v1.0', badgeAm: 'v1.0ን ይጠብቃል' },
      ],
    },
    {
      id: 'pl-notices',
      title: 'Programme Release Notices',
      titleAm: 'የፕሮግራም ልቀት ማሳወቂያዎች',
      summary: 'Track mandatory window deadlines, quality follow-ups, and release notices without exposing individual athlete records.',
      summaryAm: 'የአስገዳጅ ጊዜ ገደቦችን እና የጥራት ክትትሎችን ይከታተሉ።',
      targetView: 'notifications',
      targetLabel: 'Notifications',
      targetLabelAm: 'ማሳወቂያዎች',
      icon: Bell,
      visualTitle: 'Programme Alert Stream',
      visualTitleAm: 'የፕሮግራም ማሳወቂያ ዥረት',
      visualChip: 'Aggregate Only',
      visualChipAm: 'አጠቃላይ ብቻ',
      rows: [
        { label: 'Mandatory testing window deadline', labelAm: 'የአስገዳጅ ምዘና ቀነ-ገደብ', badge: 'Essential', badgeAm: 'አስፈላጊ', accent: true },
        { label: 'Language & Ethiopian calendar', labelAm: 'ቋንቋ እና የኢትዮጵያ ቀን አቆጣጠር', badge: 'Per-account', badgeAm: 'በመለያ' },
      ],
    },
  ],
  organization_administrator: [
    {
      id: 'oa-setup',
      title: 'Progressive Onboarding (Branches, Sites, Teams, Football)',
      titleAm: 'ደረጃ በደረጃ ማዋቀር (ቅርንጫፎች፣ ቦታዎች፣ ቡድኖች)',
      summary: 'Configure your default branches, training sites, teams, and active Football sport settings with resume-later progress.',
      summaryAm: 'ቅርንጫፎችን፣ የልምምድ ቦታዎችን፣ ቡድኖችን እና የእግር ኳስ ቅንብሮችን ያዋቅሩ።',
      targetView: 'setup',
      targetLabel: 'Organization setup',
      targetLabelAm: 'የድርጅት ማዋቀር',
      icon: SlidersHorizontal,
      visualTitle: 'Organization Readiness Checklist',
      visualTitleAm: 'የድርጅት ዝግጁነት ዝርዝር',
      visualChip: 'Save & Resume',
      visualChipAm: 'አስቀምጥ እና ቀጥል',
      rows: [
        { label: 'Branches & training sites', labelAm: 'ቅርንጫፎች እና ቦታዎች', badge: 'Configurable', badgeAm: 'ሊስተካከል የሚችል', accent: true },
        { label: 'Active sport: Football', labelAm: 'ንቁ ስፖርት፦ እግር ኳስ', badge: 'Enabled', badgeAm: 'ነቅቷል' },
      ],
    },
    {
      id: 'oa-staff',
      title: 'Managed 7-Day Invitations & Scoped Permissions',
      titleAm: 'የ7-ቀን ግብዣዎች እና የተወሰኑ ፈቃዶች',
      summary: 'Invite coaches and managers with 7-day expiring invitations, scoped to specific branches, sites, or teams with role-default resets.',
      summaryAm: 'አሰልጣኞችን እና ሥራ አስኪያጆችን በ7-ቀን ግብዣ እና በተወሰነ ወሰን ይመድቡ።',
      targetView: 'manage',
      targetLabel: 'Invitations',
      targetLabelAm: 'ግብዣዎች',
      icon: MailPlus,
      visualTitle: 'Staff Invitations & Role Scope',
      visualTitleAm: 'የሠራተኞች ግብዣ እና የወሰን ሚና',
      visualChip: '7-Day Expiry',
      visualChipAm: 'የ7 ቀን ገደብ',
      rows: [
        { label: 'Branch / site / team assignment', labelAm: 'የቅርንጫፍ / ቦታ / ቡድን ምደባ', badge: 'Least privilege', badgeAm: 'ዝቅተኛ ፈቃድ', accent: true },
        { label: 'Resend or revoke invitation', labelAm: 'ግብዣን እንደገና ላክ ወይም ሰርዝ', badge: 'Instant effect', badgeAm: 'ወዲያውኑ ይተገበራል' },
      ],
    },
    {
      id: 'oa-athletes',
      title: 'Athlete Registry, Guided XLSX/CSV Imports & Consent',
      titleAm: 'የአትሌቶች መዝገብ፣ የጅምላ ማስገቢያ እና ስምምነት',
      summary: 'Register three-part names with private AMS lookup, run bulk CSV/Excel imports with duplicate grouping, and track purpose-specific consent.',
      summaryAm: 'ባለ ሦስት ክፍል ስሞችን፣ የጅምላ ፋይል ማስገቢያን እና የስምምነት መዝገቦችን ያስተዳድሩ።',
      targetView: 'athletes',
      targetLabel: 'Athletes',
      targetLabelAm: 'አትሌቶች',
      icon: UserRoundPlus,
      visualTitle: 'Registry · Bulk Import · Consent',
      visualTitleAm: 'መዝገብ · ጅምላ ማስገቢያ · ስምምነት',
      visualChip: '3-Part Names',
      visualChipAm: 'ባለ 3 ክፍል ስም',
      rows: [
        { label: 'Private AMS/QR lookup', labelAm: 'የግል AMS/QR ፍለጋ', badge: 'Zero roster leak', badgeAm: 'መረጃ አይጋለጥም', accent: true },
        { label: 'Gregorian & Ethiopian DOB', labelAm: 'ግሪጎሪያን እና ኢትዮጵያዊ ልደት', badge: 'Pagume-safe', badgeAm: 'ጳጉሜን ይደግፋል' },
      ],
    },
    {
      id: 'oa-transfers',
      title: 'Coordinated 72-Hour Transfers & Continuous History',
      titleAm: 'የ72-ሰዓት ዝውውሮች እና ቀጣይነት ያለው ታሪክ',
      summary: 'Approve incoming or outgoing athlete transfers with 24h/48h reminders, 72h escalation, and source-labelled verified history.',
      summaryAm: 'የአትሌቶችን ዝውውር ከ24/48 ሰዓት ማስታወሻ እና ከምንጭ መለያ ታሪክ ጋር ያስተዳድሩ።',
      targetView: 'athletes',
      targetLabel: 'Athletes',
      targetLabelAm: 'አትሌቶች',
      icon: Fingerprint,
      visualTitle: 'Transfer State Machine',
      visualTitleAm: 'የዝውውር ሂደት',
      visualChip: '24h · 48h · 72h',
      visualChipAm: '24ሰ · 48ሰ · 72ሰ',
      rows: [
        { label: 'Pending transfer privacy', labelAm: 'በመጠባበቅ ላይ ያለ ዝውውር', badge: 'Private until approved', badgeAm: 'እስኪጸድቅ የግል', accent: true },
        { label: 'Post-transfer verified history', labelAm: 'ከዝውውር በኋላ ታሪክ', badge: 'Source-labelled', badgeAm: 'ምንጭ የተሰየመ' },
      ],
    },
    {
      id: 'oa-protocols',
      title: 'Local Protocols & Reports',
      titleAm: 'አካባቢያዊ ፕሮቶኮሎች እና ሪፖርቶች',
      summary: 'Duplicate shared templates into local drafts without altering programme standards, and export permission-safe PDF/Excel reports.',
      summaryAm: 'የጋራ አብነቶችን ወደ አካባቢያዊ ረቂቆች ይቅዱ እና ፈቃድ የተጠበቁ ሪፖርቶችን ይላኩ።',
      targetView: 'protocols',
      targetLabel: 'Protocol library',
      targetLabelAm: 'የፕሮቶኮል ቤተ-መጻሕፍት',
      icon: BookMarked,
      visualTitle: 'Standards & Six Report Templates',
      visualTitleAm: 'መስፈርቶች እና ስድስት የሪፖርት አብነቶች',
      visualChip: 'PDF & Excel',
      visualChipAm: 'PDF እና Excel',
      rows: [
        { label: 'Local protocol copy', labelAm: 'አካባቢያዊ የፕሮቶኮል ቅጂ', badge: 'Preserves shared', badgeAm: 'የጋራውን ይጠብቃል', accent: true },
        { label: 'Organization & team exports', labelAm: 'የድርጅት እና ቡድን ሪፖርቶች', badge: 'Authorized only', badgeAm: 'የተፈቀደ ብቻ' },
      ],
    },
  ],
  branch_manager: [
    {
      id: 'bm-dash',
      title: 'Unified Branch Dashboard',
      titleAm: 'የተዋሃደ የቅርንጫፍ ዳሽቦርድ',
      summary: 'Monitor your branch metrics, customize widget layout, and set your preferred landing view for this branch assignment.',
      summaryAm: 'የቅርንጫፍዎን መለኪያዎች ይከታተሉ እና የዳሽቦርድ ዊጀቶችን ያስተካክሉ።',
      targetView: 'dashboard',
      targetLabel: 'Dashboard',
      targetLabelAm: 'ዳሽቦርድ',
      icon: LayoutDashboard,
      visualTitle: 'Branch Overview Widgets',
      visualTitleAm: 'የቅርንጫፍ ማጠቃለያ ዊጀቶች',
      visualChip: 'Branch Scope',
      visualChipAm: 'የቅርንጫፍ ወሰን',
      rows: [
        { label: 'Reorderable dashboard cards', labelAm: 'ሊደረደሩ የሚችሉ ካርዶች', badge: 'Saved per org', badgeAm: 'በድርጅት ይቀመጣል', accent: true },
        { label: 'Branch-only visibility', labelAm: 'የቅርንጫፍ ብቻ እይታ', badge: 'Scoped access', badgeAm: 'የተወሰነ መዳረሻ' },
      ],
    },
    {
      id: 'bm-events',
      title: 'Tracking Event Completion & Stations',
      titleAm: 'የክስተት ማጠናቀቅ እና ጣቢያዎችን መከታተል',
      summary: 'Review scheduled branch testing events, shared attendance vs. deferrals, and live station completion counts.',
      summaryAm: 'የታቀዱ የቅርንጫፍ ምዘና ክስተቶችን እና የጣቢያ ማጠናቀቂያ ቆጠራዎችን ይከታተሉ።',
      targetView: 'events',
      targetLabel: 'Events & capture',
      targetLabelAm: 'ክስተቶች እና ምዝገባ',
      icon: CalendarClock,
      visualTitle: 'Branch Event Readiness',
      visualTitleAm: 'የቅርንጫፍ ክስተት ዝግጁነት',
      visualChip: 'Live Progress',
      visualChipAm: 'ቀጥታ ሂደት',
      rows: [
        { label: 'Shared attendance vs. deferrals', labelAm: 'የጋራ መገኘት እና ማዘግየት', badge: 'Distinct states', badgeAm: 'የተለዩ ሁኔታዎች', accent: true },
        { label: 'Station confirmation status', labelAm: 'የጣቢያ ማረጋገጫ ሁኔታ', badge: 'Synced / Confirmed', badgeAm: 'ተመሳስሏል / ተረጋግጧል' },
      ],
    },
    {
      id: 'bm-avail',
      title: 'Squad Availability Status (Private Medical Separation)',
      titleAm: 'የቡድን ዝግጁነት ሁኔታ (የግል ሕክምና መለያየት)',
      summary: 'Check Available, Conditional, and Restricted test status across your branch roster while private clinical history stays concealed.',
      summaryAm: 'የግል የሕክምና ታሪክ እንደተደበቀ ዝግጁነትን እና የሙከራ ፈቃዶችን ይመልከቱ።',
      targetView: 'development',
      targetLabel: 'Development & recovery',
      targetLabelAm: 'እድገት እና ማገገሚያ',
      icon: TrendingUp,
      visualTitle: 'Roster Readiness Without Clinical Leak',
      visualTitleAm: 'ያለ ሕክምና መረጃ መጋለጥ ዝግጁነት',
      visualChip: 'Privacy Enforced',
      visualChipAm: 'ግላዊነት የተጠበቀ',
      rows: [
        { label: 'Available / Conditional / Restricted', labelAm: 'ዝግጁ / በሁኔታ / የተገደበ', badge: 'Per-test status', badgeAm: 'በሙከራ ሁኔታ', accent: true },
        { label: 'Private episode notes', labelAm: 'የግል ክስተት ማስታወሻዎች', badge: 'Concealed', badgeAm: 'ተደብቋል' },
      ],
    },
    {
      id: 'bm-scope',
      title: 'Switching Multi-Hat Scopes',
      titleAm: 'ባለብዙ ሚና ወሰኖችን መቀየር',
      summary: 'If you hold multiple branch or coaching assignments, use the Assignment scope switcher at the top of the workspace to change context safely.',
      summaryAm: 'ብዙ ምደባዎች ካሉዎት ከላይ ባለው የምደባ ወሰን መቀየሪያ ዐውድን በደህንነት ይቀይሩ።',
      targetView: 'dashboard',
      targetLabel: 'Dashboard',
      targetLabelAm: 'ዳሽቦርድ',
      icon: Compass,
      visualTitle: 'Scoped Workspace Switcher',
      visualTitleAm: 'የተወሰነ የሥራ ቦታ መቀየሪያ',
      visualChip: 'Zero Cross-Leak',
      visualChipAm: 'መረጃ አይቀላቀልም',
      rows: [
        { label: 'Switch branch or team assignment', labelAm: 'የቅርንጫፍ ወይም ቡድን ምደባ ቀይር', badge: 'Recomputes actions', badgeAm: 'ተግባራትን ያድሳል', accent: true },
        { label: 'Revoked assignment protection', labelAm: 'የተሰረዘ ምደባ ጥበቃ', badge: 'Clears stale view', badgeAm: 'የቆየ እይታን ያጸዳል' },
      ],
    },
  ],
  head_coach: [
    {
      id: 'hc-trends',
      title: 'Longitudinal Trends & Method-Aware Series',
      titleAm: 'ረጅም ጊዜ አዝማሚያዎች እና የዘዴ መለያየት',
      summary: 'Inspect comparable electronic-gate progression separately from incompatible stopwatch readings, with full source attribution.',
      summaryAm: 'ተነጻጻሪ የኤሌክትሮኒክ በር ውጤቶችን ከማይጣጣሙ የእጅ ሰዓት ውጤቶች በተለየ ይመልከቱ።',
      targetView: 'development',
      targetLabel: 'Development & recovery',
      targetLabelAm: 'እድገት እና ማገገሚያ',
      icon: TrendingUp,
      visualTitle: 'Source-Labelled Longitudinal Series',
      visualTitleAm: 'ምንጭ የተሰየሙ ተከታታይ ውጤቶች',
      visualChip: 'Method-Aware',
      visualChipAm: 'ዘዴን የሚለይ',
      rows: [
        { label: 'Electronic gate · Comparable series', labelAm: 'ኤሌክትሮኒክ በር · ተነጻጻሪ', badge: '3.50s → 3.34s', badgeAm: '3.50ሰ → 3.34ሰ', accent: true },
        { label: 'Handheld stopwatch (imported)', labelAm: 'የእጅ ሰዓት (የገባ)', badge: 'Separate series', badgeAm: 'የተለየ ተከታታይ' },
      ],
    },
    {
      id: 'hc-idp',
      title: 'Individual Development Plans (IDPs) & Retests',
      titleAm: 'የግል የእድገት ዕቅዶች (IDP) እና ድጋሚ ሙከራዎች',
      summary: 'Set measurable targets with baselines, coaching feedback, and retest dates. Review each objective independently without altering others.',
      summaryAm: 'ሊለኩ የሚችሉ ግቦችን እና የድጋሚ ሙከራ ቀናትን በተናጠል ይገምግሙ።',
      targetView: 'development',
      targetLabel: 'Development & recovery',
      targetLabelAm: 'እድገት እና ማገገሚያ',
      icon: CheckCircle2,
      visualTitle: 'Independent Objective Reviews',
      visualTitleAm: 'የተናጠል ዓላማ ግምገማዎች',
      visualChip: 'Retest Driven',
      visualChipAm: 'በድጋሚ ሙከራ',
      rows: [
        { label: '20m linear acceleration goal', labelAm: 'የ20ሜ ፍጥነት ዓላማ', badge: 'Achieved', badgeAm: 'ተሳክቷል', accent: true },
        { label: 'Standing broad jump power', labelAm: 'የረጅም ዝላይ ኃይል', badge: 'In progress', badgeAm: 'በሂደት ላይ' },
      ],
    },
    {
      id: 'hc-recovery',
      title: 'Scoped Injury Restrictions & Median-of-3 Recovery Baselines',
      titleAm: 'የጉዳት ገደቦች እና የ3-መካከለኛ የማገገሚያ መነሻዎች',
      summary: 'Confirm pre-injury references (Latest, Personal Best, or recommended Median of 3), log override reasons, and clear episodes independently.',
      summaryAm: 'የቅድመ-ጉዳት ማጣቀሻዎችን ያረጋግጡ እና የማገገሚያ ክስተቶችን በተናጠል ያጽድቁ።',
      targetView: 'development',
      targetLabel: 'Development & recovery',
      targetLabelAm: 'እድገት እና ማገገሚያ',
      icon: ShieldCheck,
      visualTitle: 'Recovery Reference & Clearance',
      visualTitleAm: 'የማገገሚያ ማጣቀሻ እና ማጽደቂያ',
      visualChip: 'Median of 3',
      visualChipAm: 'የ3ቱ መካከለኛ',
      rows: [
        { label: '3 comparable pre-injury results', labelAm: '3 ተነጻጻሪ ቅድመ-ጉዳት ውጤቶች', badge: 'Recommended', badgeAm: 'የሚመከር', accent: true },
        { label: 'Independent episode clearance', labelAm: 'የተናጠል ክስተት ማጽደቂያ', badge: 'Separate recorder', badgeAm: 'የተለየ መዝጋቢ' },
      ],
    },
    {
      id: 'hc-reports',
      title: 'Independent Correction & Historical Import Approvals',
      titleAm: 'የእርማት እና የታሪካዊ ውጤት ማጽደቂያዎች',
      summary: 'Review squad reports, approve permitted exports, and apply reasoned overrides or historical import reviews with full audit history.',
      summaryAm: 'የቡድን ሪፖርቶችን ይገምግሙ እና የተፈቀዱ ማጽደቂያዎችን ከምክንያት ጋር ይመዝግቡ።',
      targetView: 'reports',
      targetLabel: 'Programme reports',
      targetLabelAm: 'የፕሮግራም ሪፖርቶች',
      icon: BarChart3,
      visualTitle: 'Templates & Audit-Safe Reviews',
      visualTitleAm: 'አብነቶች እና በኦዲት የተጠበቁ ግምገማዎች',
      visualChip: 'Audit Logged',
      visualChipAm: 'በኦዲት የተመዘገበ',
      rows: [
        { label: 'Team & athlete report exports', labelAm: 'የቡድን እና አትሌት ሪፖርቶች', badge: 'PDF / Excel', badgeAm: 'PDF / Excel', accent: true },
        { label: 'Peer cohort ≥10 suppression', labelAm: 'የእኩዮች ≥10 ገደብ', badge: 'Insufficient sample', badgeAm: 'በቂ ናሙና የለም' },
      ],
    },
  ],
  performance_coach: [
    {
      id: 'pc-offline',
      title: 'Preparing Events & Offline PWA Bundles',
      titleAm: 'ክስተቶችን እና ከመስመር ውጭ ዝግጁነትን ማዘጋጀት',
      summary: 'Prepare your assigned roster for offline field capture before leaving Wi-Fi, and watch freshness warnings for stale restrictions.',
      summaryAm: 'ወደ ሜዳ ከመሄድዎ በፊት የአትሌቶችን ዝርዝር ከመስመር ውጭ ለመጠቀም ያዘጋጁ።',
      targetView: 'events',
      targetLabel: 'Events & capture',
      targetLabelAm: 'ክስተቶች እና ምዝገባ',
      icon: CalendarClock,
      visualTitle: 'Offline Roster Readiness',
      visualTitleAm: 'ከመስመር ውጭ የዝርዝር ዝግጁነት',
      visualChip: 'PWA Ready',
      visualChipAm: 'ከመስመር ውጭ ዝግጁ',
      rows: [
        { label: 'Prepare roster for offline use', labelAm: 'ዝርዝርን ከመስመር ውጭ አዘጋጅ', badge: 'Saved on device', badgeAm: 'በመሣሪያው ተቀምጧል', accent: true },
        { label: 'Stale restriction check', labelAm: 'የቆየ ገደብ ፍተሻ', badge: 'Freshness alert', badgeAm: 'የጊዜ ማስጠንቀቂያ' },
      ],
    },
    {
      id: 'pc-attendance',
      title: 'Shared Attendance vs. Test Deferrals',
      titleAm: 'የጋራ መገኘት እና የሙከራ ማዘግየት',
      summary: 'Keep athletes marked Present · Deferred separate from Absent, and log injury-related nonparticipation cleanly at the station.',
      summaryAm: 'የተገኙ ግን የተዘገዩ አትሌቶችን ከቀሩት በተለየ ይመዝግቡ።',
      targetView: 'events',
      targetLabel: 'Events & capture',
      targetLabelAm: 'ክስተቶች እና ምዝገባ',
      icon: UserRoundPlus,
      visualTitle: 'Station Attendance States',
      visualTitleAm: 'የጣቢያ መገኘት ሁኔታዎች',
      visualChip: 'Shared Across Coaches',
      visualChipAm: 'በአሰልጣኞች የጋራ',
      rows: [
        { label: 'Present · Deferred (warm-up concern)', labelAm: 'ተገኝቷል · ተዘግይቷል', badge: 'Separate from Absent', badgeAm: 'ከቀረ የተለየ', accent: true },
        { label: 'Restricted test entry', labelAm: 'የተገደበ ሙከራ', badge: 'Entry disabled', badgeAm: 'ማስገባት ተዘግቷል' },
      ],
    },
    {
      id: 'pc-entry',
      title: 'Station Attempt Entry & Run-Collision Resolution',
      titleAm: 'የጣቢያ ሙከራ ምዝገባ እና የተደራረበ ሩጫ ውሳኔ',
      summary: 'Save unambiguous attempts directly with one tap. Only when two devices collide do you choose Same run agreement or Separate runs.',
      summaryAm: 'ግልጽ ሙከራዎችን በቀጥታ ያስቀምጡ፤ ሁለት መሣሪያዎች ሲጋጩ ብቻ ይወስኑ።',
      targetView: 'events',
      targetLabel: 'Events & capture',
      targetLabelAm: 'ክስተቶች እና ምዝገባ',
      icon: CheckCircle2,
      visualTitle: 'P82 Physical Attempt Capture',
      visualTitleAm: 'የሙከራ ምዝገባ እና ግጭት መፍታት',
      visualChip: 'Idempotent Save',
      visualChipAm: 'ድግግሞሽ የሌለው',
      rows: [
        { label: 'Direct unambiguous save', labelAm: 'ቀጥታ ማስቀመጥ', badge: 'Zero prompt', badgeAm: 'ያለ ጥያቄ', accent: true },
        { label: 'Concurrent device collision', labelAm: 'የሁለት መሣሪያ ግጭት', badge: 'Same / Separate run', badgeAm: 'ተመሳሳይ / የተለየ ሩጫ' },
      ],
    },
    {
      id: 'pc-sync',
      title: 'Syncing, Confirming Stations & Online Finalization',
      titleAm: 'ማመሳሰል፣ ጣቢያ ማረጋገጥ እና ማጠናቀቅ',
      summary: 'Sync pending device drafts before signing out, confirm your station, and let the lead lock official results once verified.',
      summaryAm: 'ከመውጣትዎ በፊት የተቀመጡ ረቂቆችን ያመሳስሉ እና ጣቢያዎን ያረጋግጡ።',
      targetView: 'events',
      targetLabel: 'Events & capture',
      targetLabelAm: 'ክስተቶች እና ምዝገባ',
      icon: ShieldCheck,
      visualTitle: 'Sync → Confirm → Official Lock',
      visualTitleAm: 'አመሳስል → አረጋግጥ → ቆልፍ',
      visualChip: 'Sign-Out Guard',
      visualChipAm: 'የመውጣት ጥበቃ',
      rows: [
        { label: 'Pending device changes', labelAm: 'ያልተመሳሰሉ ለውጦች', badge: 'Sync relay', badgeAm: 'ማመሳሰል', accent: true },
        { label: 'Finalized official version', labelAm: 'የተጠናቀቀ ኦፊሴላዊ ውጤት', badge: 'Immutable lock', badgeAm: 'የማይቀየር ቁልፍ' },
      ],
    },
  ],
}

export function walkthroughStorageKey(account: string, role: WalkthroughRole) {
  return `ams:walkthrough:seen:${account}:${role}`
}

export function hasSeenWalkthrough(account: string, role: WalkthroughRole): boolean {
  try {
    return localStorage.getItem(walkthroughStorageKey(account, role)) === '1'
  } catch {
    return false
  }
}

export function markWalkthroughSeen(account: string, role: WalkthroughRole) {
  try {
    localStorage.setItem(walkthroughStorageKey(account, role), '1')
  } catch { /* ignore storage errors */ }
}

const spring = { type: 'spring' as const, bounce: 0, duration: 0.35 }

export default function WalkthroughModal({
  open,
  role,
  roleTitle,
  am,
  onClose,
  onOpenView,
}: {
  open: boolean
  role: WalkthroughRole
  roleTitle: string
  am: boolean
  onClose: () => void
  onOpenView: (view: string) => void
}) {
  const t = tr(am)
  const steps = STEPS[role]
  const [index, setIndex] = useState(0)

  useEffect(() => {
    if (open) setIndex(0)
  }, [open, role])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      } else if (e.key === 'ArrowRight') {
        setIndex(i => Math.min(steps.length - 1, i + 1))
      } else if (e.key === 'ArrowLeft') {
        setIndex(i => Math.max(0, i - 1))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, steps.length, onClose])

  const step = steps[index] ?? steps[0]
  const Icon = step.icon
  const isLast = index === steps.length - 1

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="walkthrough-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          onClick={onClose}
        >
          <div className="walkthrough-positioner" onClick={e => e.stopPropagation()}>
            <motion.section
              role="dialog"
              aria-modal="true"
              aria-label={t(`${roleTitle} walkthrough`, `${roleTitle} መመሪያ`)}
              className="walkthrough-modal"
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={spring}
            >
            <div className="walkthrough-top">
              <div className="walkthrough-badge">
                <Compass aria-hidden="true" />
                <span>{roleTitle}</span>
              </div>
              <div className="walkthrough-top-actions">
                <span className="walkthrough-counter">
                  {t(`Step ${index + 1} of ${steps.length}`, `ደረጃ ${index + 1} ከ ${steps.length}`)}
                </span>
                <button type="button" className="walkthrough-close" aria-label={t('Close walkthrough', 'መመሪያውን ዝጋ')} onClick={onClose}>
                  <X aria-hidden="true" />
                </button>
              </div>
            </div>

            <AnimatePresence mode="wait">
              <motion.div
                key={step.id}
                className="walkthrough-body"
                initial={{ opacity: 0, x: 10 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -10 }}
                transition={{ type: 'spring', bounce: 0, duration: 0.28 }}
              >
                <div className="walkthrough-stage">
                  <div className="walkthrough-stage-head">
                    <span className="walkthrough-stage-icon"><Icon aria-hidden="true" /></span>
                    <div>
                      <strong>{am ? step.visualTitleAm : step.visualTitle}</strong>
                      <small>{am ? step.targetLabelAm : step.targetLabel}</small>
                    </div>
                    <span className="pill pill-accent">{am ? step.visualChipAm : step.visualChip}</span>
                  </div>
                  <div className="walkthrough-stage-rows">
                    {step.rows.map(row => (
                      <div className="walkthrough-stage-row" key={row.label}>
                        <span>{am ? row.labelAm : row.label}</span>
                        <span className={row.accent ? 'pill pill-accent' : 'pill'}>
                          {am ? row.badgeAm : row.badge}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <h2>{am ? step.titleAm : step.title}</h2>
                <p>{am ? step.summaryAm : step.summary}</p>

                <button
                  type="button"
                  className="secondary walkthrough-jump"
                  onClick={() => { onOpenView(step.targetView); onClose() }}
                >
                  <span>{t(`Open ${step.targetLabel}`, `${step.targetLabelAm}ን ክፈት`)}</span>
                  <ArrowRight aria-hidden="true" />
                </button>
              </motion.div>
            </AnimatePresence>

            <div className="walkthrough-footer">
              <div className="walkthrough-dots" role="tablist" aria-label={t('Walkthrough steps', 'የመመሪያ ደረጃዎች')}>
                {steps.map((s, i) => (
                  <button
                    key={s.id}
                    type="button"
                    role="tab"
                    aria-selected={i === index}
                    aria-label={t(`Step ${i + 1}: ${s.title}`, `ደረጃ ${i + 1}፦ ${s.titleAm}`)}
                    className={i === index ? 'walkthrough-dot active' : 'walkthrough-dot'}
                    onClick={() => setIndex(i)}
                  />
                ))}
              </div>
              <div className="walkthrough-nav">
                <button type="button" className="walkthrough-skip" onClick={onClose}>
                  {t('Skip', 'ዝለል')}
                </button>
                {index > 0 && (
                  <button type="button" className="secondary" onClick={() => setIndex(i => Math.max(0, i - 1))}>
                    <ChevronLeft aria-hidden="true" />{t('Back', 'ተመለስ')}
                  </button>
                )}
                <button
                  type="button"
                  className="primary"
                  onClick={() => isLast ? onClose() : setIndex(i => Math.min(steps.length - 1, i + 1))}
                >
                  {isLast ? t('Done', 'ጨርስ') : t('Next', 'ቀጣይ')}
                  {!isLast && <ChevronRight aria-hidden="true" />}
                </button>
              </div>
            </div>
            </motion.section>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
