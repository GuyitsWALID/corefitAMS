import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import {
  Archive, ArrowRightLeft, BarChart3, Bell, BookMarked, Building2, CalendarClock,
  ChevronLeft, ChevronRight, Compass, FileText, Fingerprint, HeartPulse, Layers,
  LayoutDashboard, MailPlus, Settings as SettingsIcon, ShieldCheck, SlidersHorizontal,
  TrendingUp, UserRoundPlus, Users, X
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
      title: 'Organizations & Provisioning',
      titleAm: 'ድርጅቶች እና ምዝገባ',
      summary: 'Review public academy applications, provision new organizations directly, and prepare first-administrator invitations with duplicate protection.',
      summaryAm: 'የአካዳሚ ማመልከቻዎችን ይገምግሙ፣ አዳዲስ ድርጅቶችን ይፍጠሩ እና የመጀመሪያ አስተዳዳሪ ግብዣ ያዘጋጁ።',
      targetView: 'organizations',
      targetLabel: 'Organizations',
      targetLabelAm: 'ድርጅቶች',
      icon: Building2,
      visualTitle: 'Academy Approvals & Creation',
      visualTitleAm: 'የአካዳሚ ማጽደቅ እና መፍጠር',
      visualChip: 'Duplicate Guard',
      visualChipAm: 'የድግግሞሽ ጥበቃ',
      rows: [
        { label: 'Approve academy & first-admin invite', labelAm: 'አካዳሚ እና ግብዣ አጽድቅ', badge: 'Instant setup', badgeAm: 'ፈጣን ማዋቀር', accent: true },
        { label: 'Direct organization creation', labelAm: 'ቀጥታ ድርጅት መፍጠር', badge: 'City-wide registry', badgeAm: 'ከተማ አቀፍ መዝገብ' },
      ],
    },
    {
      id: 'sa-programmes',
      title: 'Programmes & Leads',
      titleAm: 'ፕሮግራሞች እና መሪዎች',
      summary: 'Create regional or national programmes, assign authorized Programme Leads, and govern organization enrollment across cycles.',
      summaryAm: 'ፕሮግራሞችን ይፍጠሩ፣ የፕሮግራም መሪዎችን ይመድቡ እና የድርጅቶችን ተሳትፎ ያስተዳድሩ።',
      targetView: 'programmes',
      targetLabel: 'Programmes & Leads',
      targetLabelAm: 'ፕሮግራሞች እና መሪዎች',
      icon: Layers,
      visualTitle: 'Programme Governance',
      visualTitleAm: 'የፕሮግራም አስተዳደር',
      visualChip: 'Lead Scoped',
      visualChipAm: 'በመሪ የተወሰነ',
      rows: [
        { label: 'Assign Programme Lead roles', labelAm: 'የፕሮግራም መሪ ምደባ', badge: 'AAL2 required', badgeAm: 'AAL2 አስገዳጅ', accent: true },
        { label: 'Enrolled academies per cycle', labelAm: 'በዑደት የተመዘገቡ አካዳሚዎች', badge: 'Live count', badgeAm: 'ቀጥታ ቆጠራ' },
      ],
    },
    {
      id: 'sa-escalations',
      title: 'Transfer Escalations (>72h)',
      titleAm: 'የዝውውር ጉዳዮች (>72ሰ)',
      summary: 'Intervene on stalled athlete transfers that exceed the 72-hour inter-organization SLA and record audited resolution decisions.',
      summaryAm: 'ከ72 ሰዓት በላይ የዘገዩ የአትሌት ዝውውሮችን ይመርምሩ እና በኦዲት የተመዘገበ ውሳኔ ይስጡ።',
      targetView: 'escalations',
      targetLabel: 'Transfer Escalations',
      targetLabelAm: 'የዝውውር ጉዳዮች',
      icon: ArrowRightLeft,
      visualTitle: '72-Hour SLA Escalation Queue',
      visualTitleAm: 'የ72 ሰዓት የዝውውር ወረፋ',
      visualChip: 'SLA Watch',
      visualChipAm: 'የጊዜ ቁጥጥር',
      rows: [
        { label: 'Overdue >72h pending transfers', labelAm: 'ከ72ሰ በላይ የዘገዩ ዝውውሮች', badge: 'Admin override', badgeAm: 'የአስተዳዳሪ ውሳኔ', accent: true },
        { label: 'Continuous verified history', labelAm: 'ቀጣይነት ያለው ታሪክ', badge: 'Source preserved', badgeAm: 'ምንጭ ይጠበቃል' },
      ],
    },
    {
      id: 'sa-identity',
      title: 'Identity Resolution',
      titleAm: 'የማንነት ውሳኔ',
      summary: 'Resolve cross-organization duplicate athlete candidates as Merge or Distinct without leaking external organization rosters.',
      summaryAm: 'የተደጋገሙ የአትሌት ማንነት ጥቆማዎችን የውጭ ዝርዝር ሳይገለጥ ይወስኑ።',
      targetView: 'identity',
      targetLabel: 'Identity resolution',
      targetLabelAm: 'የማንነት ውሳኔ',
      icon: Fingerprint,
      visualTitle: 'Cross-Org Identity Deduplication',
      visualTitleAm: 'የማንነት ድግግሞሽ ውሳኔ',
      visualChip: 'Zero Roster Leak',
      visualChipAm: 'መረጃ አይጋለጥም',
      rows: [
        { label: 'Merge or resolve as distinct', labelAm: 'አዋህድ ወይም የተለየ በል', badge: 'Audit logged', badgeAm: 'በኦዲት የተመዘገበ', accent: true },
        { label: 'Preserves verified AMS IDs', labelAm: 'የተረጋገጡ AMS መለያዎች', badge: 'Protected', badgeAm: 'የተጠበቀ' },
      ],
    },
    {
      id: 'sa-users',
      title: 'Platform Users Directory',
      titleAm: 'የመድረክ ተጠቃሚዎች ማውጫ',
      summary: 'Inspect active platform administrators, Programme Leads, and organization staff roles with 2FA verification status.',
      summaryAm: 'ንቁ የመድረክ አስተዳዳሪዎችን፣ የፕሮግራም መሪዎችን እና የ2FA ሁኔታን ይመልከቱ።',
      targetView: 'users',
      targetLabel: 'Users',
      targetLabelAm: 'ተጠቃሚዎች',
      icon: Users,
      visualTitle: 'Live Platform Role Directory',
      visualTitleAm: 'ቀጥታ የተጠቃሚዎች ዝርዝር',
      visualChip: 'Live RPC',
      visualChipAm: 'ቀጥታ መረጃ',
      rows: [
        { label: 'Role & scope visibility', labelAm: 'የሚና እና ወሰን እይታ', badge: 'System-wide', badgeAm: 'መድረክ አቀፍ', accent: true },
        { label: 'Authenticator 2FA status', labelAm: 'የ2FA ሁኔታ', badge: 'Verified / Pending', badgeAm: 'ተረጋግጧል' },
      ],
    },
    {
      id: 'sa-audit',
      title: 'Platform Audit Logs',
      titleAm: 'የመድረክ ኦዲት መዝገቦች',
      summary: 'Review immutable security, Talent ID reveal, transfer, and governance audit records with 24h and 7d activity pulses.',
      summaryAm: 'የማይቀየሩ የደህንነት፣ የተሰጥኦ መግለጫ እና የአስተዳደር ኦዲት መዝገቦችን ይመርምሩ።',
      targetView: 'audit',
      targetLabel: 'Audit Logs',
      targetLabelAm: 'የኦዲት መዝገቦች',
      icon: FileText,
      visualTitle: 'Immutable Governance Trail',
      visualTitleAm: 'የማይቀየር የኦዲት መዝገብ',
      visualChip: '24h · 7d Pulse',
      visualChipAm: '24ሰ · 7ቀን',
      rows: [
        { label: 'Talent ID name reveals & escalations', labelAm: 'የተሰጥኦ መግለጫ እና ዝውውር', badge: 'Timestamped', badgeAm: 'ጊዜ የተመዘገበ', accent: true },
        { label: 'Filter by event type or actor', labelAm: 'በክስተት ወይም ተዋናይ አጣራ', badge: 'Searchable', badgeAm: 'ሊፈለግ የሚችል' },
      ],
    },
    {
      id: 'sa-retention',
      title: 'Retention & Deletion Governance',
      titleAm: 'የማቆየት እና ስረዛ አስተዳደር',
      summary: 'Enforce category retention policies, manage archive/anonymize/permanent deletion windows, and audit release readiness.',
      summaryAm: 'የመረጃ ማቆያ ሕጎችን፣ ማህደርን እና የስረዛ መስኮቶችን ያስተዳድሩ።',
      targetView: 'retention',
      targetLabel: 'Retention & deletion',
      targetLabelAm: 'ማቆየት እና ስረዛ',
      icon: Archive,
      visualTitle: 'Lifecycle & Compliance Rules',
      visualTitleAm: 'የመረጃ ዕድሜ እና ሕግ',
      visualChip: 'Policy Enforced',
      visualChipAm: 'ሕግ የተከተለ',
      rows: [
        { label: 'Archive, anonymize & permanent delete', labelAm: 'ማህደር፣ ስም መደበቅ እና ስረዛ', badge: 'Recovery window', badgeAm: 'የማገገሚያ ጊዜ', accent: true },
        { label: 'Release readiness checks', labelAm: 'የልቀት ዝግጁነት ፍተሻ', badge: 'Verified', badgeAm: 'ተረጋግጧል' },
      ],
    },
    {
      id: 'sa-health',
      title: 'System Health & Telemetry',
      titleAm: 'የሲስተም ጤና እና ቴሌሜትሪ',
      summary: 'Verify 100% Row-Level Security coverage, applied database migrations, 2FA adoption, and PII-free operational sparklines.',
      summaryAm: 'የ100% RLS ሽፋንን፣ የዳታቤዝ ማይግሬሽኖችን እና የ2FA ተሳትፎን ይከታተሉ።',
      targetView: 'health',
      targetLabel: 'System Health',
      targetLabelAm: 'የሲስተም ጤና',
      icon: HeartPulse,
      visualTitle: 'Security & Infrastructure Pulse',
      visualTitleAm: 'የደህንነት እና መሠረተ ልማት ጤና',
      visualChip: '100% RLS',
      visualChipAm: '100% RLS',
      rows: [
        { label: 'RLS coverage & migration status', labelAm: 'RLS ሽፋን እና ማይግሬሽን', badge: 'Traffic light', badgeAm: 'ቀጥታ ሁኔታ', accent: true },
        { label: 'PII-free telemetry sparklines', labelAm: 'ከግል መረጃ ነጻ ቴሌሜትሪ', badge: 'Live pulse', badgeAm: 'ቀጥታ መረጃ' },
      ],
    },
    {
      id: 'sa-notifications',
      title: 'Notifications & Alert Preferences',
      titleAm: 'ማሳወቂያዎች እና የማስጠንቀቂያ ምርጫዎች',
      summary: 'Review unread governance notices, mark alerts as read, and configure optional email summaries and browser push alerts.',
      summaryAm: 'ያልተነበቡ ማሳወቂያዎችን ይመልከቱ እና የኢሜይል ወይም የአሳሽ ማስጠንቀቂያዎችን ያስተካክሉ።',
      targetView: 'notifications',
      targetLabel: 'Notifications',
      targetLabelAm: 'ማሳወቂያዎች',
      icon: Bell,
      visualTitle: 'Inbox & Delivery Controls',
      visualTitleAm: 'መልዕክቶች እና የማድረሻ ቁጥጥር',
      visualChip: 'Mandatory Safe',
      visualChipAm: 'አስገዳጅ ጥበቃ',
      rows: [
        { label: 'Security notices always active', labelAm: 'የደህንነት ማሳወቂያዎች ሁልጊዜ ንቁ', badge: 'Protected', badgeAm: 'የተጠበቀ', accent: true },
        { label: 'Optional email digest & push', labelAm: 'አማራጭ ኢሜይል እና ፑሽ', badge: 'Customizable', badgeAm: 'ሊስተካከል የሚችል' },
      ],
    },
    {
      id: 'sa-settings',
      title: 'Settings, Policies & Appearance',
      titleAm: 'ቅንብሮች፣ ፖሊሲዎች እና ገጽታ',
      summary: 'Manage your administrator account security, platform policies, language (EN/AM), Gregorian/Ethiopian calendar, and theme.',
      summaryAm: 'የመለያ ደህንነትን፣ የመድረክ ፖሊሲዎችን፣ ቋንቋን፣ የቀን አቆጣጠርን እና ገጽታን ያስተዳድሩ።',
      targetView: 'settings',
      targetLabel: 'Settings',
      targetLabelAm: 'ቅንብሮች',
      icon: SettingsIcon,
      visualTitle: 'Account · Policies · Preferences',
      visualTitleAm: 'መለያ · ፖሊሲዎች · ምርጫዎች',
      visualChip: 'EN / አማ',
      visualChipAm: 'EN / አማ',
      rows: [
        { label: 'Platform transfer & privacy policies', labelAm: 'የዝውውር እና ግላዊነት ፖሊሲዎች', badge: 'System-wide', badgeAm: 'መድረክ አቀፍ', accent: true },
        { label: 'Language, calendar & Light/Dark theme', labelAm: 'ቋንቋ፣ ቀን አቆጣጠር እና ገጽታ', badge: 'Synced', badgeAm: 'ተመሳስሏል' },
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
    {
      id: 'pl-notifications',
      title: 'Programme Notifications & Alerts',
      titleAm: 'የፕሮግራም ማሳወቂያዎች እና ማስጠንቀቂያዎች',
      summary: 'Track report release notices, compliance alerts, and configure optional email digest preferences.',
      summaryAm: 'የሪፖርት ልቀት ማሳወቂያዎችን እና የኢሜይል ማጠቃለያ ምርጫዎችን ያስተዳድሩ።',
      targetView: 'notifications',
      targetLabel: 'Notifications',
      targetLabelAm: 'ማሳወቂያዎች',
      icon: Bell,
      visualTitle: 'Inbox & Alert Preferences',
      visualTitleAm: 'መልዕክቶች እና ምርጫዎች',
      visualChip: 'Live Inbox',
      visualChipAm: 'ቀጥታ መልዕክት',
      rows: [
        { label: 'Report & compliance alerts', labelAm: 'የሪፖርት እና ተሳትፎ ማስጠንቀቂያ', badge: 'Real-time', badgeAm: 'በቅጽበት', accent: true },
        { label: 'Optional email summaries', labelAm: 'አማራጭ ኢሜይል ማጠቃለያ', badge: 'Off / Daily / Weekly', badgeAm: 'ሊስተካከል የሚችል' },
      ],
    },
    {
      id: 'pl-settings',
      title: 'Account, Scope & Preferences',
      titleAm: 'መለያ፣ ወሰን እና ምርጫዎች',
      summary: 'Manage your 2FA security, password, assigned programme scope, language (EN/AM), calendar, and Light/Dark theme.',
      summaryAm: 'የ2FA ደህንነትን፣ የፕሮግራም ወሰንን፣ ቋንቋን፣ የቀን አቆጣጠርን እና ገጽታን ያስተዳድሩ።',
      targetView: 'settings',
      targetLabel: 'Settings',
      targetLabelAm: 'ቅንብሮች',
      icon: SettingsIcon,
      visualTitle: 'Security · Language · Theme',
      visualTitleAm: 'ደህንነት · ቋንቋ · ገጽታ',
      visualChip: 'EN / አማ',
      visualChipAm: 'EN / አማ',
      rows: [
        { label: 'Mandatory AAL2 authenticator', labelAm: 'አስገዳጅ AAL2 አረጋጋጭ', badge: 'Verified', badgeAm: 'ተረጋግጧል', accent: true },
        { label: 'Gregorian & Ethiopian calendar', labelAm: 'ግሪጎሪያን እና ኢትዮጵያዊ ቀን', badge: 'Synced', badgeAm: 'ተመሳስሏል' },
      ],
    },
  ],
  organization_administrator: [
    {
      id: 'oa-dash',
      title: 'Organization Dashboard & Workspace Overview',
      titleAm: 'የድርጅት ዳሽቦርድ እና አጠቃላይ ዕይታ',
      summary: 'Start every session on your customizable organization dashboard with live coverage, assessment activity, and quick links.',
      summaryAm: 'እያንዳንዱን ክፍለ ጊዜ በሚስተካከል የድርጅት ዳሽቦርድ፣ የሽፋን መለኪያዎች እና ፈጣን አገናኞች ይጀምሩ።',
      targetView: 'dashboard',
      targetLabel: 'Dashboard',
      targetLabelAm: 'ዳሽቦርድ',
      icon: LayoutDashboard,
      visualTitle: 'Organization Operations Pulse',
      visualTitleAm: 'የድርጅት እንቅስቃሴ ዳሽቦርድ',
      visualChip: 'Default Home',
      visualChipAm: 'ነባሪ መነሻ',
      rows: [
        { label: 'Assessment calendar & coverage', labelAm: 'የምዘና ቀን መቁጠሪያ እና ሽፋን', badge: 'Customizable', badgeAm: 'ሊስተካከል የሚችል', accent: true },
        { label: 'Reorderable dashboard widgets', labelAm: 'ሊደረደሩ የሚችሉ ዊጀቶች', badge: 'Saved per org', badgeAm: 'በድርጅት ይቀመጣል' },
      ],
    },
    {
      id: 'oa-outlook',
      title: 'Org Outlook & Talent ID',
      titleAm: 'የድርጅት ዕይታ እና ተሰጥኦ መለያ',
      summary: 'Benchmark your branches and cohorts against your org median and inspect blinded or audited athlete Z-score profiles.',
      summaryAm: 'ቅርንጫፎችዎን እና ቡድኖችዎን ያነጻጽሩ እንዲሁም የተሰጥኦ Z-score መገለጫዎችን ይመርምሩ።',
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
        { label: 'Audited athlete name reveal', labelAm: 'የተመዘገበ የስም መግለጫ', badge: 'Logged access', badgeAm: 'በኦዲት የተመዘገበ' },
      ],
    },
    {
      id: 'oa-athletes',
      title: 'Athletes, Profiles, Imports, Consent & Transfers',
      titleAm: 'አትሌቶች፣ መገለጫዎች፣ ማስገቢያ፣ ስምምነት እና ዝውውሮች',
      summary: 'Register three-part names with private AMS lookup, manage 4-tab athlete profiles, run bulk CSV/Excel imports, and coordinate 72h transfers.',
      summaryAm: 'አትሌቶችን ይመዝግቡ፣ የአትሌት መገለጫዎችን፣ የጅምላ ማስገቢያን፣ ስምምነትን እና የ72ሰ ዝውውሮችን ያስተዳድሩ።',
      targetView: 'athletes',
      targetLabel: 'Athletes',
      targetLabelAm: 'አትሌቶች',
      icon: UserRoundPlus,
      visualTitle: 'Registry · Profile · Consent · Transfers',
      visualTitleAm: 'መዝገብ · መገለጫ · ስምምነት · ዝውውር',
      visualChip: '3-Part Names',
      visualChipAm: 'ባለ 3 ክፍል ስም',
      rows: [
        { label: 'Private AMS/QR lookup & 4-tab profile', labelAm: 'የግል AMS ፍለጋ እና መገለጫ', badge: 'Zero roster leak', badgeAm: 'መረጃ አይጋለጥም', accent: true },
        { label: 'Bulk CSV/XLSX import & 72h transfers', labelAm: 'ጅምላ ማስገቢያ እና 72ሰ ዝውውር', badge: 'Audit logged', badgeAm: 'በኦዲት የተመዘገበ' },
      ],
    },
    {
      id: 'oa-events',
      title: 'Events & Capture',
      titleAm: 'ክስተቶች እና ምዝገባ',
      summary: 'Schedule solo or team assessment events, manage shared attendance, run offline-ready station capture, and finalize official results.',
      summaryAm: 'የምዘና ክስተቶችን ያቅዱ፣ መገኘትን ይቆጣጠሩ፣ ከመስመር ውጭ ውጤት ይመዝግቡ እና ያጠናቅቁ።',
      targetView: 'events',
      targetLabel: 'Events & Capture',
      targetLabelAm: 'ክስተቶች እና ምዝገባ',
      icon: CalendarClock,
      visualTitle: 'Schedule · Offline Capture · Finalize',
      visualTitleAm: 'ዕቅድ · ምዝገባ · ማጠናቀቅ',
      visualChip: 'PWA Offline',
      visualChipAm: 'ከመስመር ውጭ ዝግጁ',
      rows: [
        { label: 'Live & offline station capture', labelAm: 'ቀጥታ እና ከመስመር ውጭ ምዝገባ', badge: 'Collision safe', badgeAm: 'ግጭት የሌለው', accent: true },
        { label: 'Official event finalization lock', labelAm: 'ኦፊሴላዊ የውጤት ማጠናቀቂያ', badge: 'Immutable v1', badgeAm: 'የማይቀየር' },
      ],
    },
    {
      id: 'oa-development',
      title: 'Development & Recovery',
      titleAm: 'እድገት እና ማገገሚያ',
      summary: 'Track method-aware longitudinal trends, manage Individual Development Plans (IDPs), monitor injury availability, and view peer bands.',
      summaryAm: 'ረጅም ጊዜ አዝማሚያዎችን፣ የእድገት ዕቅዶችን፣ የጉዳት ዝግጁነትን እና የእኩዮች ንጽጽርን ይከታተሉ።',
      targetView: 'development',
      targetLabel: 'Development & Recovery',
      targetLabelAm: 'እድገት እና ማገገሚያ',
      icon: TrendingUp,
      visualTitle: 'Trends · IDPs · Recovery · Peer Bands',
      visualTitleAm: 'አዝማሚያ · IDP · ማገገሚያ · ንጽጽር',
      visualChip: 'Method-Aware',
      visualChipAm: 'ዘዴን የሚለይ',
      rows: [
        { label: 'Source-labelled trends & IDP goals', labelAm: 'ምንጭ የተሰየሙ አዝማሚያዎች', badge: 'Independent reviews', badgeAm: 'ተናጠል ግምገማ', accent: true },
        { label: 'Scoped injury restrictions & ≥10 peers', labelAm: 'የጉዳት ገደብ እና ≥10 እኩዮች', badge: 'Privacy enforced', badgeAm: 'ግላዊነት የተጠበቀ' },
      ],
    },
    {
      id: 'oa-protocols',
      title: 'Protocol Library',
      titleAm: 'የፕሮቶኮል ቤተ-መጻሕፍት',
      summary: 'Browse shared government standards, duplicate local organization drafts, preview scoring rules, and review validation exceptions.',
      summaryAm: 'የጋራ መስፈርቶችን ይመልከቱ፣ የድርጅት ረቂቆችን ይፍጠሩ እና የውጤት ሕጎችን ይፈትሹ።',
      targetView: 'protocols',
      targetLabel: 'Protocol Library',
      targetLabelAm: 'የፕሮቶኮል ቤተ-መጻሕፍት',
      icon: BookMarked,
      visualTitle: 'Shared Standards & Local Drafts',
      visualTitleAm: 'የጋራ መስፈርቶች እና የድርጅት ረቂቆች',
      visualChip: 'Versioned',
      visualChipAm: 'በስሪት የተደራጀ',
      rows: [
        { label: 'Shared mandatory programme tests', labelAm: 'አስገዳጅ የፕሮግራም ሙከራዎች', badge: 'Read-only standard', badgeAm: 'የጋራ መስፈርት', accent: true },
        { label: 'Scoring preview & outlier review', labelAm: 'የውጤት ቅድመ-ዕይታ እና ልዩነቶች', badge: 'Validation rules', badgeAm: 'የማረጋገጫ ሕግ' },
      ],
    },
    {
      id: 'oa-reports',
      title: 'Programme Reports',
      titleAm: 'የፕሮግራም ሪፖርቶች',
      summary: 'Review district and organization coverage, generate locked PDF/Excel templates, and inspect privacy-safe programme releases.',
      summaryAm: 'የድርጅት እና የክፍለ ከተማ ሽፋንን ይገምግሙ እንዲሁም የPDF/Excel ሪፖርቶችን ያውጡ።',
      targetView: 'reports',
      targetLabel: 'Programme Reports',
      targetLabelAm: 'የፕሮግራም ሪፖርቶች',
      icon: BarChart3,
      visualTitle: 'Templates · Privacy · Exports',
      visualTitleAm: 'አብነቶች · ግላዊነት · ወጪ',
      visualChip: 'PDF / Excel',
      visualChipAm: 'PDF / Excel',
      rows: [
        { label: 'Six locked report templates', labelAm: 'ስድስት የተቆለፉ የሪፖርት አብነቶች', badge: 'Export ready', badgeAm: 'ለመላክ ዝግጁ', accent: true },
        { label: '≥10 contributor disclosure floor', labelAm: '≥10 ተሳታፊዎች የግላዊነት ገደብ', badge: 'Consistent', badgeAm: 'ወጥነት ያለው' },
      ],
    },
    {
      id: 'oa-staff',
      title: 'Unified Staff & Invitations',
      titleAm: 'የተዋሃደ ሠራተኞች እና ግብዣዎች',
      summary: 'Manage branch, site, and team permissions alongside 7-day staff invitations in a single two-tab workspace.',
      summaryAm: 'የቅርንጫፍ፣ ቦታ እና ቡድን ፈቃዶችን እንዲሁም የ7-ቀን ግብዣዎችን በአንድ ቦታ ያስተዳድሩ።',
      targetView: 'staff_invites',
      targetLabel: 'Staff & Invitations',
      targetLabelAm: 'ሠራተኞች እና ግብዣዎች',
      icon: MailPlus,
      visualTitle: 'Staff & Roles · Invitations',
      visualTitleAm: 'ሠራተኞች እና ሚናዎች · ግብዣዎች',
      visualChip: '2-Tab View',
      visualChipAm: 'ባለ 2 ክፍል',
      rows: [
        { label: 'Scoped role permissions & resets', labelAm: 'የተወሰኑ የሚና ፈቃዶች', badge: 'Least privilege', badgeAm: 'ዝቅተኛ ፈቃድ', accent: true },
        { label: '7-day expiring invitations', labelAm: 'የ7-ቀን ግብዣዎች', badge: 'Resend / Revoke', badgeAm: 'እንደገና ላክ / ሰርዝ' },
      ],
    },
    {
      id: 'oa-setup',
      title: 'Organization Setup',
      titleAm: 'የድርጅት ማዋቀር',
      summary: 'Configure default branches, training sites, teams, and active Football settings with save-and-resume onboarding progress.',
      summaryAm: 'ቅርንጫፎችን፣ የልምምድ ቦታዎችን፣ ቡድኖችን እና የእግር ኳስ ቅንብሮችን ያዋቅሩ።',
      targetView: 'setup',
      targetLabel: 'Organization Setup',
      targetLabelAm: 'የድርጅት ማዋቀር',
      icon: SlidersHorizontal,
      visualTitle: 'Organization Readiness Checklist',
      visualTitleAm: 'የድርጅት ዝግጁነት ዝርዝር',
      visualChip: 'Save & Resume',
      visualChipAm: 'አስቀምጥ እና ቀጥል',
      rows: [
        { label: 'Branches, sites & team defaults', labelAm: 'ቅርንጫፎች፣ ቦታዎች እና ቡድኖች', badge: 'Configurable', badgeAm: 'ሊስተካከል የሚችል', accent: true },
        { label: 'Active sport: Football', labelAm: 'ንቁ ስፖርት፦ እግር ኳስ', badge: 'Enabled', badgeAm: 'ነቅቷል' },
      ],
    },
    {
      id: 'oa-audit',
      title: 'Organization Audit Logs',
      titleAm: 'የድርጅት ኦዲት መዝገቦች',
      summary: 'Review organization-scoped security events, Talent ID name reveals, and staff assignment changes with 24h/7d pulse summaries.',
      summaryAm: 'የድርጅት ደህንነት ክስተቶችን፣ የተሰጥኦ መግለጫዎችን እና የሚና ለውጦችን ይከታተሉ።',
      targetView: 'org_audit',
      targetLabel: 'Audit Logs',
      targetLabelAm: 'የኦዲት መዝገቦች',
      icon: FileText,
      visualTitle: 'Organization Audit Trail',
      visualTitleAm: 'የድርጅት ኦዲት መዝገብ',
      visualChip: '24h · 7d Pulse',
      visualChipAm: '24ሰ · 7ቀን',
      rows: [
        { label: 'Org-scoped activity & security trail', labelAm: 'የድርጅት እንቅስቃሴ እና ደህንነት', badge: 'Immutable', badgeAm: 'የማይቀየር', accent: true },
        { label: 'Audited Talent ID disclosures', labelAm: 'የተመዘገቡ የተሰጥኦ መግለጫዎች', badge: 'Tracked', badgeAm: 'ተመዝግቧል' },
      ],
    },
    {
      id: 'oa-retention',
      title: 'Retention & Deletion',
      titleAm: 'ማቆየት እና ስረዛ',
      summary: 'Manage athlete data retention windows, archive or anonymize records, handle recovery before expiry, and verify release readiness.',
      summaryAm: 'የአትሌት መረጃ ማቆያ ጊዜያትን፣ ማህደርን፣ ስረዛን እና ማገገሚያን ያስተዳድሩ።',
      targetView: 'retention',
      targetLabel: 'Retention & Deletion',
      targetLabelAm: 'ማቆየት እና ስረዛ',
      icon: Archive,
      visualTitle: 'Data Lifecycle & Recovery',
      visualTitleAm: 'የመረጃ ዕድሜ እና ማገገሚያ',
      visualChip: 'Compliant',
      visualChipAm: 'ሕግ የተከተለ',
      rows: [
        { label: 'Category retention & expiry windows', labelAm: 'የምድብ ማቆያ እና ጊዜ ገደብ', badge: 'Recoverable', badgeAm: 'ሊመለስ የሚችል', accent: true },
        { label: 'Release readiness checks', labelAm: 'የልቀት ዝግጁነት ፍተሻ', badge: 'Verified', badgeAm: 'ተረጋግጧል' },
      ],
    },
    {
      id: 'oa-notifications',
      title: 'Notifications & Alert Preferences',
      titleAm: 'ማሳወቂያዎች እና የማስጠንቀቂያ ምርጫዎች',
      summary: 'View unread organization notices, jump directly to linked tasks, and manage optional email digests and push notifications.',
      summaryAm: 'ያልተነበቡ የድርጅት ማሳወቂያዎችን ይመልከቱ እና የማስጠንቀቂያ ምርጫዎችን ያስተካክሉ።',
      targetView: 'notifications',
      targetLabel: 'Notifications',
      targetLabelAm: 'ማሳወቂያዎች',
      icon: Bell,
      visualTitle: 'Inbox & Delivery Controls',
      visualTitleAm: 'መልዕክቶች እና የማድረሻ ቁጥጥር',
      visualChip: 'Task Links',
      visualChipAm: 'ቀጥታ አገናኝ',
      rows: [
        { label: 'Essential security notices always on', labelAm: 'አስገዳጅ የደህንነት ማሳወቂያዎች', badge: 'Protected', badgeAm: 'የተጠበቀ', accent: true },
        { label: 'Optional email summary & browser push', labelAm: 'አማራጭ ኢሜይል እና ፑሽ', badge: 'Customizable', badgeAm: 'ሊስተካከል የሚችል' },
      ],
    },
    {
      id: 'oa-settings',
      title: 'Settings, Security & Join Workspace',
      titleAm: 'ቅንብሮች፣ ደህንነት እና የሥራ ቦታ መቀላቀል',
      summary: 'Manage your 2FA security, password, organization defaults, language/calendar, theme, or accept an invitation to join another workspace.',
      summaryAm: 'የ2FA ደህንነትን፣ የድርጅት ነባሪዎችን፣ ቋንቋ/ቀን አቆጣጠርን፣ ገጽታን እና ሌላ የሥራ ቦታ መቀላቀልን ያስተዳድሩ።',
      targetView: 'settings',
      targetLabel: 'Settings',
      targetLabelAm: 'ቅንብሮች',
      icon: SettingsIcon,
      visualTitle: 'Account · Org Defaults · Preferences',
      visualTitleAm: 'መለያ · የድርጅት ነባሪ · ምርጫዎች',
      visualChip: 'EN / አማ',
      visualChipAm: 'EN / አማ',
      rows: [
        { label: 'Join another workspace via invite code', labelAm: 'በግብዣ ኮድ ሌላ የሥራ ቦታ ተቀላቀል', badge: 'Account tab', badgeAm: 'በመለያ ክፍል', accent: true },
        { label: 'Language, calendar & Light/Dark theme', labelAm: 'ቋንቋ፣ ቀን አቆጣጠር እና ገጽታ', badge: 'Synced', badgeAm: 'ተመሳስሏል' },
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
      id: 'bm-outlook',
      title: 'Branch Outlook & Cohort Benchmarks',
      titleAm: 'የቅርንጫፍ ዕይታ እና የዕድሜ ቡድን ንጽጽር',
      summary: 'Compare age bands and cohorts inside your branch via ranked bullet bars, paired dumbbell deltas, coverage funnels, and branch Talent ID.',
      summaryAm: 'በቅርንጫፍዎ ውስጥ ያሉ የዕድሜ ቡድኖችን በደረጃ ንጽጽር፣ በተጣመረ ለውጥ እና በተሰጥኦ መለያ ይገምግሙ።',
      targetView: 'branch_outlook',
      targetLabel: 'Branch Outlook',
      targetLabelAm: 'የቅርንጫፍ ዕይታ',
      icon: BarChart3,
      visualTitle: 'Cohort Benchmarks & Branch Talent ID',
      visualTitleAm: 'የዕድሜ ቡድን ንጽጽር እና ተሰጥኦ',
      visualChip: 'Cohort Scoped',
      visualChipAm: 'በቡድን የተወሰነ',
      rows: [
        { label: 'Age-band bullet bars & paired deltas', labelAm: 'የዕድሜ ቡድን ንጽጽር እና ለውጥ', badge: '≥10 floor', badgeAm: '≥10 ገደብ', accent: true },
        { label: 'Branch-scoped Talent Identification', labelAm: 'የቅርንጫፍ ተሰጥኦ መለያ', badge: 'Blinded / Audited', badgeAm: 'ድብቅ / በኦዲት' },
      ],
    },
    {
      id: 'bm-athletes',
      title: 'Branch Athlete Roster',
      titleAm: 'የቅርንጫፍ አትሌቶች ዝርዝር',
      summary: 'Register branch athletes with three-part names, manage profiles, track consent, and handle branch-scoped transfers.',
      summaryAm: 'የቅርንጫፍ አትሌቶችን ይመዝግቡ፣ መገለጫዎችን እና ስምምነቶችን ያስተዳድሩ።',
      targetView: 'athletes',
      targetLabel: 'Athletes',
      targetLabelAm: 'አትሌቶች',
      icon: UserRoundPlus,
      visualTitle: 'Branch Registry & Consent',
      visualTitleAm: 'የቅርንጫፍ መዝገብ እና ስምምነት',
      visualChip: 'Branch Scoped',
      visualChipAm: 'በቅርንጫፍ የተወሰነ',
      rows: [
        { label: 'Private AMS/QR lookup', labelAm: 'የግል AMS/QR ፍለጋ', badge: 'Zero roster leak', badgeAm: 'መረጃ አይጋለጥም', accent: true },
        { label: 'Athlete profiles & baseline tests', labelAm: 'መገለጫዎች እና የመነሻ ሙከራዎች', badge: '4-tab profile', badgeAm: 'ባለ 4 ክፍል' },
      ],
    },
    {
      id: 'bm-events',
      title: 'Tracking Event Completion & Stations',
      titleAm: 'የክስተት ማጠናቀቅ እና ጣቢያዎችን መከታተል',
      summary: 'Review scheduled branch testing events, shared attendance vs. deferrals, and live station completion counts.',
      summaryAm: 'የታቀዱ የቅርንጫፍ ምዘና ክስተቶችን እና የጣቢያ ማጠናቀቂያ ቆጠራዎችን ይከታተሉ።',
      targetView: 'events',
      targetLabel: 'Events & Capture',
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
      targetLabel: 'Development & Recovery',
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
      id: 'bm-protocols',
      title: 'Protocol Library (Read-Only Testing Reference)',
      titleAm: 'የፕሮቶኮል ቤተ-መጻሕፍት (የሚነበብ ብቻ ማጣቀሻ)',
      summary: 'Review required programme protocols, equipment checklists, and station setup instructions in read-only guidance mode.',
      summaryAm: 'የሚያስፈልጉ የፕሮግራም ፕሮቶኮሎችን፣ የመሣሪያ ዝርዝሮችን እና የጣቢያ መመሪያዎችን በማጣቀሻ መልክ ይመልከቱ።',
      targetView: 'protocols',
      targetLabel: 'Protocol Library',
      targetLabelAm: 'የፕሮቶኮል ቤተ-መጻሕፍት',
      icon: BookMarked,
      visualTitle: 'Branch Testing Reference',
      visualTitleAm: 'የቅርንጫፍ የምዘና ማጣቀሻ',
      visualChip: 'Read-Only',
      visualChipAm: 'የሚነበብ ብቻ',
      rows: [
        { label: 'Required protocols & equipment lists', labelAm: 'አስገዳጅ ፕሮቶኮሎች እና መሣሪያዎች', badge: 'Verified standards', badgeAm: 'የተረጋገጡ መስፈርቶች', accent: true },
        { label: 'Station setup guidance', labelAm: 'የጣቢያ ዝግጅት መመሪያ', badge: 'No edit risk', badgeAm: 'የሚነበብ ብቻ' },
      ],
    },
    {
      id: 'bm-staff',
      title: 'Branch Staff Directory (Read-Only)',
      titleAm: 'የቅርንጫፍ ሠራተኞች ማውጫ (የሚነበብ ብቻ)',
      summary: 'View Head Coaches, Performance Coaches, and Branch Managers assigned to your branch along with their active status.',
      summaryAm: 'በቅርንጫፍዎ የተመደቡ አሰልጣኞችን እና ሥራ አስኪያጆችን እንዲሁም ንቁ ሁኔታቸውን ይመልከቱ።',
      targetView: 'branch_staff',
      targetLabel: 'Branch Staff',
      targetLabelAm: 'የቅርንጫፍ ሠራተኞች',
      icon: Users,
      visualTitle: 'Assigned Branch Team',
      visualTitleAm: 'የቅርንጫፍ ቡድን',
      visualChip: 'Read-Only',
      visualChipAm: 'የሚነበብ ብቻ',
      rows: [
        { label: 'Coaches & branch managers', labelAm: 'አሰልጣኞች እና ሥራ አስኪያጆች', badge: 'Role & scope', badgeAm: 'ሚና እና ወሰን', accent: true },
        { label: 'Invite & role changes', labelAm: 'ግብዣ እና ሚና ለውጥ', badge: 'Org Admin only', badgeAm: 'ለድርጅት አስተዳዳሪ' },
      ],
    },
    {
      id: 'bm-notifications',
      title: 'Notifications & Alerts',
      titleAm: 'ማሳወቂያዎች እና ማስጠንቀቂያዎች',
      summary: 'Track branch reminders, open workspace tasks directly, and configure optional email summary preferences.',
      summaryAm: 'የቅርንጫፍ ማስታወሻዎችን እና የማሳወቂያ ምርጫዎችን ያስተዳድሩ።',
      targetView: 'notifications',
      targetLabel: 'Notifications',
      targetLabelAm: 'ማሳወቂያዎች',
      icon: Bell,
      visualTitle: 'Branch Inbox & Alerts',
      visualTitleAm: 'የቅርንጫፍ መልዕክቶች',
      visualChip: 'Live Inbox',
      visualChipAm: 'ቀጥታ መልዕክት',
      rows: [
        { label: 'Unread notices & task deep-links', labelAm: 'ያልተነበቡ ማሳወቂያዎች', badge: '1-click open', badgeAm: 'ፈጣን መክፈቻ', accent: true },
        { label: 'Optional email digest', labelAm: 'አማራጭ ኢሜይል ማጠቃለያ', badge: 'Customizable', badgeAm: 'ሊስተካከል የሚችል' },
      ],
    },
    {
      id: 'bm-settings',
      title: 'Branch Settings & Preferences',
      titleAm: 'የቅርንጫፍ ቅንብሮች እና ምርጫዎች',
      summary: 'Manage your account security, branch defaults, language/calendar, theme, or join another workspace.',
      summaryAm: 'የመለያ ደህንነትን፣ የቅርንጫፍ ነባሪዎችን፣ ቋንቋን እና ገጽታን ያስተዳድሩ።',
      targetView: 'settings',
      targetLabel: 'Settings',
      targetLabelAm: 'ቅንብሮች',
      icon: SettingsIcon,
      visualTitle: 'Account · Branch Defaults · Theme',
      visualTitleAm: 'መለያ · የቅርንጫፍ ነባሪ · ገጽታ',
      visualChip: 'EN / አማ',
      visualChipAm: 'EN / አማ',
      rows: [
        { label: '2FA security & password controls', labelAm: 'የ2FA ደህንነት እና የይለፍ ቃል', badge: 'Protected', badgeAm: 'የተጠበቀ', accent: true },
        { label: 'Language, calendar & Light/Dark theme', labelAm: 'ቋንቋ፣ ቀን አቆጣጠር እና ገጽታ', badge: 'Synced', badgeAm: 'ተመሳስሏል' },
      ],
    },
  ],
  head_coach: [
    {
      id: 'hc-dash',
      title: 'Coaching Dashboard',
      titleAm: 'የአሰልጣኝ ዳሽቦርድ',
      summary: 'Review upcoming assessment events, squad coverage, and recent activity on your customizable coaching dashboard.',
      summaryAm: 'መጪ የምዘና ክስተቶችን፣ የቡድን ሽፋንን እና የቅርብ እንቅስቃሴዎችን በዳሽቦርድ ይመልከቱ።',
      targetView: 'dashboard',
      targetLabel: 'Dashboard',
      targetLabelAm: 'ዳሽቦርድ',
      icon: LayoutDashboard,
      visualTitle: 'Squad Activity & Coverage',
      visualTitleAm: 'የቡድን እንቅስቃሴ እና ሽፋን',
      visualChip: 'Customizable',
      visualChipAm: 'ሊስተካከል የሚችል',
      rows: [
        { label: 'Assessment calendar & coverage', labelAm: 'የምዘና ቀን መቁጠሪያ እና ሽፋን', badge: 'Role defaults', badgeAm: 'ነባሪ ቅንብር', accent: true },
        { label: 'Multi-hat scope switcher', labelAm: 'የወሰን መቀየሪያ', badge: 'Zero cross-leak', badgeAm: 'መረጃ አይቀላቀልም' },
      ],
    },
    {
      id: 'hc-outlook',
      title: 'Squad Outlook & Diverging Z-Scores',
      titleAm: 'የቡድን ዕይታ እና Z-Scores',
      summary: 'Compare age-band cohorts, paired baseline→retest progress, coverage funnels, and squad diverging Z-score profiles without cross-branch leaks.',
      summaryAm: 'የዕድሜ ቡድኖችን፣ የተጣመረ መሻሻልን፣ የሽፋን ሂደትን እና የቡድን Z-score መገለጫዎችን ይመልከቱ።',
      targetView: 'squad_outlook',
      targetLabel: 'Squad Outlook',
      targetLabelAm: 'የቡድን ዕይታ',
      icon: BarChart3,
      visualTitle: 'Cohort Benchmarks & Squad Talent',
      visualTitleAm: 'የዕድሜ ቡድን ንጽጽር እና ተሰጥኦ',
      visualChip: 'Squad Scoped',
      visualChipAm: 'በቡድን የተወሰነ',
      rows: [
        { label: 'Cohort bullet bars & paired dumbbells', labelAm: 'የቡድን ንጽጽር እና የተጣመረ ለውጥ', badge: 'Method-aware', badgeAm: 'ዘዴን የሚለይ', accent: true },
        { label: 'Squad diverging Z-score profiles', labelAm: 'የቡድን Z-score መገለጫዎች', badge: 'Click to inspect', badgeAm: 'ለመመርመር ይጫኑ' },
      ],
    },
    {
      id: 'hc-athletes',
      title: 'Squad Athletes & Profiles',
      titleAm: 'የቡድን አትሌቶች እና መገለጫዎች',
      summary: 'Manage your squad roster, inspect 4-tab athlete profiles, and review baseline test results.',
      summaryAm: 'የቡድንዎን አትሌቶች ዝርዝር እና የመነሻ ውጤቶችን ያስተዳድሩ።',
      targetView: 'athletes',
      targetLabel: 'Athletes',
      targetLabelAm: 'አትሌቶች',
      icon: UserRoundPlus,
      visualTitle: 'Squad Roster & Profiles',
      visualTitleAm: 'የቡድን ዝርዝር እና መገለጫዎች',
      visualChip: 'Squad Scoped',
      visualChipAm: 'በቡድን የተወሰነ',
      rows: [
        { label: 'Three-part names & AMS IDs', labelAm: 'ባለ 3 ክፍል ስም እና AMS መለያ', badge: 'Verified', badgeAm: 'ተረጋግጧል', accent: true },
        { label: 'Initial baseline test history', labelAm: 'የመነሻ ሙከራ ታሪክ', badge: 'Method-labelled', badgeAm: 'ዘዴ የተሰየመ' },
      ],
    },
    {
      id: 'hc-events',
      title: 'Events & Capture',
      titleAm: 'ክስተቶች እና ምዝገባ',
      summary: 'Coordinate squad testing events, shared attendance, offline station capture, and finalization of official results.',
      summaryAm: 'የቡድን ምዘና ክስተቶችን፣ መገኘትን እና የውጤት ማጠናቀቅን ያስተዳድሩ።',
      targetView: 'events',
      targetLabel: 'Events & Capture',
      targetLabelAm: 'ክስተቶች እና ምዝገባ',
      icon: CalendarClock,
      visualTitle: 'Testing Sessions & Finalization',
      visualTitleAm: 'የምዘና ክፍለ ጊዜያት እና ማጠናቀቅ',
      visualChip: 'Offline Ready',
      visualChipAm: 'ከመስመር ውጭ ዝግጁ',
      rows: [
        { label: 'Shared attendance & deferrals', labelAm: 'የጋራ መገኘት እና ማዘግየት', badge: 'Distinct states', badgeAm: 'የተለዩ ሁኔታዎች', accent: true },
        { label: 'Review & finalize official stations', labelAm: 'ጣቢያዎችን አረጋግጥና አጠናቅቅ', badge: 'Official lock', badgeAm: 'ኦፊሴላዊ ቁልፍ' },
      ],
    },
    {
      id: 'hc-development',
      title: 'Development, IDPs & Recovery Baselines',
      titleAm: 'እድገት፣ IDP እና የማገገሚያ መነሻዎች',
      summary: 'Inspect method-aware longitudinal trends, review IDP objectives independently, and confirm median-of-3 pre-injury baselines.',
      summaryAm: 'ተነጻጻሪ አዝማሚያዎችን፣ የእድገት ዕቅዶችን እና የቅድመ-ጉዳት ማጣቀሻዎችን ይገምግሙ።',
      targetView: 'development',
      targetLabel: 'Development & Recovery',
      targetLabelAm: 'እድገት እና ማገገሚያ',
      icon: TrendingUp,
      visualTitle: 'Trends · IDPs · Recovery · Peers',
      visualTitleAm: 'አዝማሚያ · IDP · ማገገሚያ · እኩዮች',
      visualChip: 'Method-Aware',
      visualChipAm: 'ዘዴን የሚለይ',
      rows: [
        { label: 'Comparable gate vs. stopwatch series', labelAm: 'የኤሌክትሮኒክ በር vs የእጅ ሰዓት', badge: 'Separate series', badgeAm: 'የተለየ ተከታታይ', accent: true },
        { label: 'Median-of-3 recovery reference', labelAm: 'የ3ቱ መካከለኛ የማገገሚያ ማጣቀሻ', badge: 'Independent clear', badgeAm: 'ተናጠል ማጽደቂያ' },
      ],
    },
    {
      id: 'hc-protocols',
      title: 'Protocol Library',
      titleAm: 'የፕሮቶኮል ቤተ-መጻሕፍት',
      summary: 'Inspect published testing standards, measurement methods, scoring rules, and validation thresholds before field sessions.',
      summaryAm: 'የታተሙ የምዘና መስፈርቶችን፣ የመለኪያ ዘዴዎችን እና የውጤት ሕጎችን ይመልከቱ።',
      targetView: 'protocols',
      targetLabel: 'Protocol Library',
      targetLabelAm: 'የፕሮቶኮል ቤተ-መጻሕፍት',
      icon: BookMarked,
      visualTitle: 'Published Testing Standards',
      visualTitleAm: 'የታተሙ የምዘና መስፈርቶች',
      visualChip: 'Scoring Rules',
      visualChipAm: 'የውጤት ሕጎች',
      rows: [
        { label: 'Equipment & distance requirements', labelAm: 'የመሣሪያ እና ርቀት መስፈርቶች', badge: 'Strict guard', badgeAm: 'ጥብቅ ቁጥጥር', accent: true },
        { label: 'Best overall vs. independent best', labelAm: 'ምርጥ አጠቃላይ vs ተናጠል ምርጥ', badge: 'Live preview', badgeAm: 'ቀጥታ ቅድመ-ዕይታ' },
      ],
    },
    {
      id: 'hc-reports',
      title: 'Programme Reports & Exports',
      titleAm: 'የፕሮግራም ሪፖርቶች እና ወጪዎች',
      summary: 'Review squad reports, export permitted PDF/Excel summaries, and inspect ≥10 peer cohort privacy suppression.',
      summaryAm: 'የቡድን ሪፖርቶችን ይገምግሙ እና የተፈቀዱ PDF/Excel ማጠቃለያዎችን ያውጡ።',
      targetView: 'reports',
      targetLabel: 'Programme Reports',
      targetLabelAm: 'የፕሮግራም ሪፖርቶች',
      icon: BarChart3,
      visualTitle: 'Templates & Audit-Safe Exports',
      visualTitleAm: 'አብነቶች እና በኦዲት የተጠበቁ ወጪዎች',
      visualChip: 'PDF / Excel',
      visualChipAm: 'PDF / Excel',
      rows: [
        { label: 'Team & athlete report templates', labelAm: 'የቡድን እና አትሌት አብነቶች', badge: 'Locked sections', badgeAm: 'የተቆለፉ ክፍሎች', accent: true },
        { label: 'Peer cohort ≥10 suppression', labelAm: 'የእኩዮች ≥10 ገደብ', badge: 'Insufficient sample', badgeAm: 'በቂ ናሙና የለም' },
      ],
    },
    {
      id: 'hc-notifications',
      title: 'Notifications & Alerts',
      titleAm: 'ማሳወቂያዎች እና ማስጠንቀቂያዎች',
      summary: 'Review assessment reminders, development review notices, and configure optional email summaries.',
      summaryAm: 'የምዘና ማስታወሻዎችን እና የእድገት ግምገማ ማሳወቂያዎችን ይከታተሉ።',
      targetView: 'notifications',
      targetLabel: 'Notifications',
      targetLabelAm: 'ማሳወቂያዎች',
      icon: Bell,
      visualTitle: 'Coaching Inbox & Alerts',
      visualTitleAm: 'የአሰልጣኝ መልዕክቶች',
      visualChip: 'Live Inbox',
      visualChipAm: 'ቀጥታ መልዕክት',
      rows: [
        { label: 'Unread notices & task links', labelAm: 'ያልተነበቡ ማሳወቂያዎች', badge: '1-click jump', badgeAm: 'ፈጣን መክፈቻ', accent: true },
        { label: 'Email digest & browser push', labelAm: 'ኢሜይል እና የአሳሽ ማስጠንቀቂያ', badge: 'Customizable', badgeAm: 'ሊስተካከል የሚችል' },
      ],
    },
    {
      id: 'hc-settings',
      title: 'Coaching Settings & Preferences',
      titleAm: 'የአሰልጣኝ ቅንብሮች እና ምርጫዎች',
      summary: 'Manage your account security, coaching defaults, language/calendar, theme, or join another workspace.',
      summaryAm: 'የመለያ ደህንነትን፣ የአሰልጣኝ ነባሪዎችን፣ ቋንቋን እና ገጽታን ያስተዳድሩ።',
      targetView: 'settings',
      targetLabel: 'Settings',
      targetLabelAm: 'ቅንብሮች',
      icon: SettingsIcon,
      visualTitle: 'Account · Coaching Defaults · Theme',
      visualTitleAm: 'መለያ · የአሰልጣኝ ነባሪ · ገጽታ',
      visualChip: 'EN / አማ',
      visualChipAm: 'EN / አማ',
      rows: [
        { label: 'Preferred landing & reporting period', labelAm: 'ተመራጭ መነሻ እና የሪፖርት ጊዜ', badge: 'Saved', badgeAm: 'ተቀምጧል', accent: true },
        { label: 'Language, calendar & Light/Dark theme', labelAm: 'ቋንቋ፣ ቀን አቆጣጠር እና ገጽታ', badge: 'Synced', badgeAm: 'ተመሳስሏል' },
      ],
    },
  ],
  performance_coach: [
    {
      id: 'pc-dash',
      title: 'Field Coach Dashboard',
      titleAm: 'የሜዳ አሰልጣኝ ዳሽቦርድ',
      summary: 'See your upcoming field testing schedule, recent activity, and quick links on your customizable dashboard.',
      summaryAm: 'መጪ የሜዳ ምዘና መርሐ ግብርዎን እና የቅርብ እንቅስቃሴዎችን በዳሽቦርድ ይመልከቱ።',
      targetView: 'dashboard',
      targetLabel: 'Dashboard',
      targetLabelAm: 'ዳሽቦርድ',
      icon: LayoutDashboard,
      visualTitle: 'Field Session Overview',
      visualTitleAm: 'የሜዳ ክፍለ ጊዜ ማጠቃለያ',
      visualChip: 'Field Ready',
      visualChipAm: 'ለሜዳ ዝግጁ',
      rows: [
        { label: 'Upcoming testing calendar', labelAm: 'መጪ የምዘና ቀን መቁጠሪያ', badge: 'Customizable', badgeAm: 'ሊስተካከል የሚችል', accent: true },
        { label: 'Recent station activity', labelAm: 'የቅርብ ጣቢያ እንቅስቃሴ', badge: 'Live sync', badgeAm: 'ቀጥታ ማመሳሰል' },
      ],
    },
    {
      id: 'pc-athletes',
      title: 'Squad Roster, Athlete Profiles & Baselines',
      titleAm: 'የቡድን ዝርዝር፣ የአትሌት መገለጫዎች እና የመነሻ ሙከራዎች',
      summary: 'View your assigned squad roster, inspect full Athlete Profiles (Health/Diet, Guardians, Initial Baselines) trackside, and register when permitted.',
      summaryAm: 'የተመደበ ቡድን ዝርዝርን እና የአትሌት መገለጫዎችን በሜዳ ላይ ይመልከቱ።',
      targetView: 'athletes',
      targetLabel: 'Athletes',
      targetLabelAm: 'አትሌቶች',
      icon: UserRoundPlus,
      visualTitle: 'Trackside Profile & Baseline Reference',
      visualTitleAm: 'የሜዳ መገለጫ እና የመነሻ ማጣቀሻ',
      visualChip: 'Mobile Ready',
      visualChipAm: 'ለሞባይል ዝግጁ',
      rows: [
        { label: 'Health, guardian & baseline context', labelAm: 'ጤና፣ ወላጅ እና የመነሻ መረጃ', badge: 'Full profile', badgeAm: 'ሙሉ መገለጫ', accent: true },
        { label: 'Register / import actions', labelAm: 'ምዝገባ እና ማስገቢያ', badge: 'Permission gated', badgeAm: 'በፈቃድ የተገደበ' },
      ],
    },
    {
      id: 'pc-events',
      title: 'Events, Offline Capture & Station Sync',
      titleAm: 'ክስተቶች፣ ከመስመር ውጭ ምዝገባ እና ማመሳሰል',
      summary: 'Prepare rosters for offline field capture, log shared attendance vs. deferrals, record attempts with collision protection, and sync.',
      summaryAm: 'ዝርዝርን ከመስመር ውጭ ያዘጋጁ፣ መገኘትን እና ሙከራዎችን ይመዝግቡ እንዲሁም ከመውጣትዎ በፊት ያመሳስሉ።',
      targetView: 'events',
      targetLabel: 'Events & Capture',
      targetLabelAm: 'ክስተቶች እና ምዝገባ',
      icon: CalendarClock,
      visualTitle: 'Offline PWA · Attendance · Sync',
      visualTitleAm: 'ከመስመር ውጭ · መገኘት · ማመሳሰል',
      visualChip: 'PWA Ready',
      visualChipAm: 'ከመስመር ውጭ ዝግጁ',
      rows: [
        { label: 'Direct one-tap attempt capture', labelAm: 'ቀጥታ የሙከራ ምዝገባ', badge: 'Collision safe', badgeAm: 'ግጭት የሌለው', accent: true },
        { label: 'Sync pending drafts before sign-out', labelAm: 'ከመውጣት በፊት አመሳስል', badge: 'Sign-out guard', badgeAm: 'የመውጣት ጥበቃ' },
      ],
    },
    {
      id: 'pc-development',
      title: 'Development & Availability',
      titleAm: 'እድገት እና ዝግጁነት',
      summary: 'Check athlete test availability (Available, Conditional, Restricted) and review source-labelled performance progression.',
      summaryAm: 'የአትሌቶችን የሙከራ ዝግጁነት እና የአፈጻጸም እድገት ይመልከቱ።',
      targetView: 'development',
      targetLabel: 'Development & Recovery',
      targetLabelAm: 'እድገት እና ማገገሚያ',
      icon: TrendingUp,
      visualTitle: 'Availability & Progression',
      visualTitleAm: 'ዝግጁነት እና እድገት',
      visualChip: 'Privacy Safe',
      visualChipAm: 'ግላዊነት የተጠበቀ',
      rows: [
        { label: 'Restricted test entry guard', labelAm: 'የተገደበ ሙከራ ጥበቃ', badge: 'Auto-enforced', badgeAm: 'ራስ-ሰር ጥበቃ', accent: true },
        { label: 'Comparable method-aware series', labelAm: 'ተነጻጻሪ የውጤት ተከታታይ', badge: 'Source-labelled', badgeAm: 'ምንጭ የተሰየመ' },
      ],
    },
    {
      id: 'pc-protocols',
      title: 'Protocol Library (Field Testing Reference)',
      titleAm: 'የፕሮቶኮል ቤተ-መጻሕፍት (የሜዳ ምዘና ማጣቀሻ)',
      summary: 'Verify exact test distances, equipment setup rules, and scoring calculations trackside in read-only field reference mode.',
      summaryAm: 'ጣቢያ ከመጀመርዎ በፊት የሙከራ ርቀቶችን፣ መሣሪያዎችን እና የውጤት ሕጎችን በሚነበብ ብቻ መመሪያ ያረጋግጡ።',
      targetView: 'protocols',
      targetLabel: 'Protocol Library',
      targetLabelAm: 'የፕሮቶኮል ቤተ-መጻሕፍት',
      icon: BookMarked,
      visualTitle: 'Field Testing Reference',
      visualTitleAm: 'የሜዳ ምዘና ማጣቀሻ',
      visualChip: 'Read-Only',
      visualChipAm: 'የሚነበብ ብቻ',
      rows: [
        { label: 'Timing gate vs. stopwatch rules', labelAm: 'የኤሌክትሮኒክ በር vs እጅ ሰዓት', badge: 'Compatibility', badgeAm: 'ተስማሚነት', accent: true },
        { label: 'Split & bilateral calculations', labelAm: 'የስፕሊት እና ጎን ስሌቶች', badge: 'Auto-computed', badgeAm: 'ራስ-ሰር ስሌት' },
      ],
    },
    {
      id: 'pc-notifications',
      title: 'Notifications & Alerts',
      titleAm: 'ማሳወቂያዎች እና ማስጠንቀቂያዎች',
      summary: 'Check session reminders, jump straight into assigned tasks, and manage optional notification preferences.',
      summaryAm: 'የክፍለ ጊዜ ማስታወሻዎችን እና የማሳወቂያ ምርጫዎችን ይመልከቱ።',
      targetView: 'notifications',
      targetLabel: 'Notifications',
      targetLabelAm: 'ማሳወቂያዎች',
      icon: Bell,
      visualTitle: 'Field Coach Inbox',
      visualTitleAm: 'የሜዳ አሰልጣኝ መልዕክቶች',
      visualChip: 'Live Inbox',
      visualChipAm: 'ቀጥታ መልዕክት',
      rows: [
        { label: 'Assigned event & task links', labelAm: 'የተመደቡ ክስተት አገናኞች', badge: '1-click open', badgeAm: 'ፈጣን መክፈቻ', accent: true },
        { label: 'Browser push alerts', labelAm: 'የአሳሽ ማስጠንቀቂያዎች', badge: 'Optional', badgeAm: 'አማራጭ' },
      ],
    },
    {
      id: 'pc-settings',
      title: 'Field Device & Account Settings',
      titleAm: 'የሜዳ መሣሪያ እና መለያ ቅንብሮች',
      summary: 'Manage your password, 2FA, offline field-device preferences, language/calendar, and Light/Dark theme.',
      summaryAm: 'የይለፍ ቃልዎን፣ 2FAን፣ የሜዳ መሣሪያ ቅንብሮችን፣ ቋንቋን እና ገጽታን ያስተዳድሩ።',
      targetView: 'settings',
      targetLabel: 'Settings',
      targetLabelAm: 'ቅንብሮች',
      icon: SettingsIcon,
      visualTitle: 'Security · Field Device · Theme',
      visualTitleAm: 'ደህንነት · የሜዳ መሣሪያ · ገጽታ',
      visualChip: 'EN / አማ',
      visualChipAm: 'EN / አማ',
      rows: [
        { label: 'Offline capture & sync defaults', labelAm: 'ከመስመር ውጭ ምዝገባ ነባሪዎች', badge: 'Field device', badgeAm: 'የሜዳ መሣሪያ', accent: true },
        { label: 'Language, calendar & theme', labelAm: 'ቋንቋ፣ ቀን አቆጣጠር እና ገጽታ', badge: 'Synced', badgeAm: 'ተመሳስሏል' },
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
  availableViews,
  am,
  onClose,
  onOpenView,
}: {
  open: boolean
  role: WalkthroughRole
  roleTitle: string
  availableViews?: string[]
  am: boolean
  onClose: () => void
  onOpenView: (view: string) => void
}) {
  const t = tr(am)
  const rawSteps = STEPS[role]
  const filtered = availableViews?.length
    ? rawSteps.filter(s => availableViews.includes(s.targetView))
    : rawSteps
  const steps = filtered.length ? filtered : rawSteps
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
