import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import {
  Archive, BarChart3, Bell, BookMarked, Building2, CalendarClock,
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
      id: 'sa-dash',
      title: 'Executive Dashboard & Action Queue',
      titleAm: 'የአመራር ዳሽቦርድ እና የተግባር ወረፋ',
      summary: 'Monitor city-wide active athletes, paired retest coverage, monthly assessment trends, and jump directly to pending governance items.',
      summaryAm: 'ከተማ አቀፍ ንቁ አትሌቶችን፣ የድጋሚ ሙከራ ሽፋንን እና በመጠባበቅ ላይ ያሉ የአስተዳደር ጉዳዮችን ይከታተሉ።',
      targetView: 'sys_dashboard',
      targetLabel: 'Dashboard',
      targetLabelAm: 'ዳሽቦርድ',
      icon: LayoutDashboard,
      visualTitle: 'City-Wide KPIs & Action Queue',
      visualTitleAm: 'ከተማ አቀፍ መለኪያዎች እና ወረፋ',
      visualChip: 'Live Telemetry',
      visualChipAm: 'ቀጥታ መረጃ',
      rows: [
        { label: 'Monthly assessment activity trend', labelAm: 'ወርሃዊ የምዘና እንቅስቃሴ', badge: 'Area chart', badgeAm: 'ገበታ', accent: true },
        { label: 'Overdue >72h transfers & approvals', labelAm: 'ከ72ሰ በላይ የዘገዩ ዝውውሮች', badge: '1-click jump', badgeAm: 'ፈጣን መዳረሻ' },
      ],
    },
    {
      id: 'sa-outlook',
      title: 'System Outlook & Objective Talent ID',
      titleAm: 'የሲስተም ዕይታ እና ተጨባጭ የተሰጥኦ መለያ',
      summary: 'Benchmark districts and organizations with ≥10 privacy floors, paired dumbbell progress, and blinded anti-nepotism quadrant scatter plots.',
      summaryAm: 'ክፍለ ከተሞችን እና ድርጅቶችን በ≥10 ግላዊነት ገደብ እና በኳድራንት ገበታ ይገምግሙ።',
      targetView: 'outlook',
      targetLabel: 'System Outlook & Talent ID',
      targetLabelAm: 'የሲስተም ዕይታ እና ተሰጥኦ',
      icon: BarChart3,
      visualTitle: 'Benchmarks · Quadrant · Z-Score',
      visualTitleAm: 'ንጽጽር · ኳድራንት · Z-Score',
      visualChip: 'AAL2 Audited',
      visualChipAm: 'በAAL2 የተረጋገጠ',
      rows: [
        { label: 'Ranked bullet bars & dumbbell deltas', labelAm: 'የደረጃ ንጽጽር እና ለውጥ', badge: '≥10 floor', badgeAm: '≥10 ገደብ', accent: true },
        { label: 'Blinded Talent Quadrant + RAE Q1–Q4', labelAm: 'ድብቅ የተሰጥኦ ኳድራንት', badge: 'Audited reveal', badgeAm: 'በኦዲት መግለጥ' },
      ],
    },
    {
      id: 'sa-orgs',
      title: 'Organizations, Programmes & Escalations',
      titleAm: 'ድርጅቶች፣ ፕሮግራሞች እና የዝውውር ጉዳዮች',
      summary: 'Approve incoming academies, assign Programme Leads, and resolve 72-hour overdue transfers and cross-org identity disputes.',
      summaryAm: 'አካዳሚዎችን ያጽድቁ፣ የፕሮግራም መሪዎችን ይመድቡ እና የ72 ሰዓት ዝውውሮችን ይወስኑ።',
      targetView: 'organizations',
      targetLabel: 'Organizations',
      targetLabelAm: 'ድርጅቶች',
      icon: Building2,
      visualTitle: 'Platform Operations',
      visualTitleAm: 'የመድረክ ሥራዎች',
      visualChip: 'System Admin Only',
      visualChipAm: 'ለሲስተም አስተዳዳሪ ብቻ',
      rows: [
        { label: 'Approve academy & first-admin invite', labelAm: 'አካዳሚ እና ግብዣ አጽድቅ', badge: 'Duplicate guard', badgeAm: 'የድግግሞሽ ጥበቃ', accent: true },
        { label: '72h transfer & identity escalations', labelAm: 'የ72ሰ ዝውውር እና ማንነት ጉዳዮች', badge: 'Audit logged', badgeAm: 'በኦዲት የተመዘገበ' },
      ],
    },
    {
      id: 'sa-health',
      title: 'Users, Audit Logs & System Health',
      titleAm: 'ተጠቃሚዎች፣ የኦዲት መዝገቦች እና የሲስተም ጤና',
      summary: 'Manage live platform roles, inspect the 24h/7d audit trail, and verify 100% RLS coverage, migrations, and 2FA adoption.',
      summaryAm: 'ቀጥታ የሚና ምደባዎችን፣ የኦዲት መዝገቦችን እና የ100% RLS ሽፋንን ይከታተሉ።',
      targetView: 'health',
      targetLabel: 'System Health',
      targetLabelAm: 'የሲስተም ጤና',
      icon: ShieldCheck,
      visualTitle: 'Governance & Live Telemetry',
      visualTitleAm: 'አስተዳደር እና ቀጥታ ጤና',
      visualChip: '100% RLS',
      visualChipAm: '100% RLS',
      rows: [
        { label: 'RLS coverage, migrations & 2FA rate', labelAm: 'RLS ሽፋን፣ ማይግሬሽን እና 2FA', badge: 'Traffic light', badgeAm: 'ቀጥታ ሁኔታ', accent: true },
        { label: 'Cross-platform audit trail', labelAm: 'የመድረክ ኦዲት መዝገብ', badge: '24h / 7d pulse', badgeAm: '24ሰ / 7ቀን' },
      ],
    },
  ],
  programme_lead: [
    {
      id: 'pl-dash',
      title: 'Programme Executive Dashboard',
      titleAm: 'የፕሮግራም አመራር ዳሽቦርድ',
      summary: 'Track enrolled organizations, eligible athlete coverage, paired baseline→retest completion, and monthly programme assessment trends.',
      summaryAm: 'የተመዘገቡ ድርጅቶችን፣ የብቁ አትሌቶችን ሽፋን እና ወርሃዊ የፕሮግራም እንቅስቃሴን ይከታተሉ።',
      targetView: 'pl_dashboard',
      targetLabel: 'Dashboard',
      targetLabelAm: 'ዳሽቦርድ',
      icon: LayoutDashboard,
      visualTitle: 'Programme KPIs & Action Queue',
      visualTitleAm: 'የፕሮግራም መለኪያዎች እና ወረፋ',
      visualChip: 'Programme Scope',
      visualChipAm: 'የፕሮግራም ወሰን',
      rows: [
        { label: 'Enrolled orgs & testing coverage', labelAm: 'የተመዘገቡ ድርጅቶች እና ሽፋን', badge: 'Live KPIs', badgeAm: 'ቀጥታ መለኪያ', accent: true },
        { label: 'Monthly programme activity', labelAm: 'ወርሃዊ የፕሮግራም እንቅስቃሴ', badge: 'Area trend', badgeAm: 'ገበታ' },
      ],
    },
    {
      id: 'pl-outlook',
      title: 'Programme Outlook & Audited Talent ID',
      titleAm: 'የፕሮግራም ዕይታ እና የተሰጥኦ መለያ',
      summary: 'Benchmark districts and organizations with ≥10 privacy floors, paired dumbbell deltas, and AAL2-audited objective Talent Identification.',
      summaryAm: 'ክፍለ ከተሞችን እና ድርጅቶችን በ≥10 ግላዊነት ገደብ እና በAAL2 የተረጋገጠ የተሰጥኦ መለያ ይገምግሙ።',
      targetView: 'pl_outlook',
      targetLabel: 'Programme Outlook & Talent ID',
      targetLabelAm: 'የፕሮግራም ዕይታ እና ተሰጥኦ',
      icon: BarChart3,
      visualTitle: 'Benchmarks · Quadrant · Z-Score',
      visualTitleAm: 'ንጽጽር · ኳድራንት · Z-Score',
      visualChip: 'AAL2 Audited',
      visualChipAm: 'በAAL2 የተረጋገጠ',
      rows: [
        { label: 'District bullet bars & dumbbell deltas', labelAm: 'የክፍለ ከተማ ንጽጽር እና ለውጥ', badge: '≥10 floor', badgeAm: '≥10 ገደብ', accent: true },
        { label: 'Blinded Talent Quadrant + RAE Q1–Q4', labelAm: 'ድብቅ የተሰጥኦ ኳድራንት', badge: 'Audited reveal', badgeAm: 'በኦዲት መግለጥ' },
      ],
    },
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
      id: 'pl-reports',
      title: 'Privacy-Safe Government Reports & Releases',
      titleAm: 'ግላዊነት የተጠበቁ የመንግሥት ሪፖርቶች እና ልቀቶች',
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
      id: 'pl-orgs',
      title: 'Enrolled Organizations Compliance',
      titleAm: 'የተመዘገቡ ድርጅቶች ተሳትፎ እና ሽፋን',
      summary: 'Monitor organization-level baseline and retest completion across districts with On track, Behind, and No activity indicators.',
      summaryAm: 'የድርጅቶችን የመነሻ እና ድጋሚ ሙከራ ሽፋን በክፍለ ከተማ ይከታተሉ።',
      targetView: 'enrolled_orgs',
      targetLabel: 'Enrolled Organizations',
      targetLabelAm: 'የተመዘገቡ ድርጅቶች',
      icon: Building2,
      visualTitle: 'Read-Only Participation Monitor',
      visualTitleAm: 'የሚነበብ ብቻ የተሳትፎ ክትትል',
      visualChip: 'Aggregate Only',
      visualChipAm: 'አጠቃላይ ብቻ',
      rows: [
        { label: 'Baseline & retest completion bars', labelAm: 'የመነሻ እና ድጋሚ ሙከራ ሽፋን', badge: 'On track / Behind', badgeAm: 'በመስመር / ኋላ', accent: true },
        { label: 'Individual athlete privacy', labelAm: 'የግል አትሌት ግላዊነት', badge: 'Concealed', badgeAm: 'ተደብቋል' },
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
      title: 'Org Outlook, Talent ID & Audit Logs',
      titleAm: 'የድርጅት ዕይታ፣ ተሰጥኦ መለያ እና ኦዲት',
      summary: 'Benchmark your branches and cohorts against your org median, inspect objective Z-score profiles, and review your organization audit trail.',
      summaryAm: 'ቅርንጫፎችዎን እና ቡድኖችዎን ያነጻጽሩ፣ የZ-score መገለጫዎችን ይመርምሩ እና የድርጅት ኦዲት መዝገብን ይከታተሉ።',
      targetView: 'org_outlook',
      targetLabel: 'Org Outlook & Talent ID',
      targetLabelAm: 'የድርጅት ዕይታ እና ተሰጥኦ',
      icon: BarChart3,
      visualTitle: 'Branch Benchmarks & Org Talent ID',
      visualTitleAm: 'የቅርንጫፍ ንጽጽር እና ተሰጥኦ',
      visualChip: 'Org Scoped',
      visualChipAm: 'በድርጅት የተወሰነ',
      rows: [
        { label: 'Branch bullet bars & dumbbell deltas', labelAm: 'የቅርንጫፍ ንጽጽር እና ለውጥ', badge: 'Low-sample safe', badgeAm: 'ናሙና ጥበቃ', accent: true },
        { label: 'Org-scoped audit trail', labelAm: 'የድርጅት ኦዲት መዝገብ', badge: '24h / 7d pulse', badgeAm: '24ሰ / 7ቀን' },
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

  useEffect(() => {
    if (!open) return
    if (step?.targetView) onOpenView(step.targetView)
  }, [open, index, role])

  function goTo(nextIndex: number) {
    const clamped = Math.max(0, Math.min(steps.length - 1, nextIndex))
    setIndex(clamped)
    const target = steps[clamped]?.targetView
    if (target) onOpenView(target)
  }

  return (
    <AnimatePresence>
      {open && (
        <motion.section
          role="dialog"
          aria-modal="false"
          aria-label={t(`${roleTitle} walkthrough`, `${roleTitle} መመሪያ`)}
          className="walkthrough-dock"
          initial={{ opacity: 0, y: 16, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 16, scale: 0.97 }}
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
              initial={{ opacity: 0, x: 8 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -8 }}
              transition={{ type: 'spring', bounce: 0, duration: 0.25 }}
            >
              <div className="walkthrough-live-pill">
                <span className="walkthrough-stage-icon"><Icon aria-hidden="true" /></span>
                <div className="walkthrough-live-meta">
                  <small>{t('Live page', 'ቀጥታ ገጽ')}</small>
                  <strong>{am ? step.targetLabelAm : step.targetLabel}</strong>
                </div>
                <span className="pill pill-accent">{am ? step.visualChipAm : step.visualChip}</span>
              </div>

              <h2>{am ? step.titleAm : step.title}</h2>
              <p>{am ? step.summaryAm : step.summary}</p>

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
                  onClick={() => goTo(i)}
                />
              ))}
            </div>
            <div className="walkthrough-nav">
              <button type="button" className="walkthrough-skip" onClick={onClose}>
                {t('Skip', 'ዝለል')}
              </button>
              {index > 0 && (
                <button type="button" className="secondary" onClick={() => goTo(index - 1)}>
                  <ChevronLeft aria-hidden="true" />{t('Back', 'ተመለስ')}
                </button>
              )}
              <button
                type="button"
                className="primary"
                onClick={() => isLast ? onClose() : goTo(index + 1)}
              >
                {isLast ? t('Done', 'ጨርስ') : t('Next', 'ቀጣይ')}
                {!isLast && <ChevronRight aria-hidden="true" />}
              </button>
            </div>
          </div>
        </motion.section>
      )}
    </AnimatePresence>
  )
}
