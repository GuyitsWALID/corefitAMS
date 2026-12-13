import { Preferences, usePreferences } from './preferences'
import { Access } from './access'
import { type ReactNode, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ClipboardList, BookOpen, Menu, X, PanelLeft, Building2, ChevronDown, ArrowRight } from 'lucide-react'
import '@fontsource-variable/inter/index.css'
import '@fontsource-variable/outfit/index.css'
import './style.css'
import type { WorkspaceContext } from './workspace'

const guide = [
  ['Request workspace access', 'Ask your organization administrator for an invitation using your staff email. If your invitation has expired, ask for a new one.'],
  ['Prepare an event', 'Confirm the team, venue, published protocol and assigned station with the event lead. Check availability before testing.'],
  ['Use a phone at the station', 'Open this page in your phone browser. Where supported, choose Install app or Add to Home Screen in the browser menu. Installation is optional.'],
]

function App({ account, context, controls }: { account: string, context: WorkspaceContext, controls: ReactNode }) {
  const prefs = usePreferences(account)
  const { t } = prefs
  const [compact, setCompact] = useState(false)
  const [help, setHelp] = useState(false)
  const drawer = useRef<HTMLDialogElement>(null)
  const title = help ? t('Getting started','መጀመሪያ መመሪያ') : t('Assessments','ምዘናዎች')
  const show = (guideOpen: boolean) => {
    setHelp(guideOpen)
    drawer.current?.close()
  }
  const navigation = <>
    <div className="brand"><img alt="" width="36" height="36" src="/corefit-192.png" /><span>Core Fit <small>AMS</small></span></div>
    <nav aria-label="Staff">
      <button title="Assessments" aria-label="Assessments" aria-current={!help ? 'page' : undefined} onClick={() => show(false)}><ClipboardList/><span>{t('Assessments','ምዘናዎች')}</span></button>
      <button title="Getting started" aria-label="Getting started" aria-current={help ? 'page' : undefined} onClick={() => show(true)}><BookOpen/><span>{t('Getting started','መጀመሪያ መመሪያ')}</span></button>
      {controls}</nav>
  </>
  return <div className={compact ? 'shell compact' : 'shell'}>
    <aside>{navigation}</aside>
    <dialog ref={drawer} aria-label="Navigation">
      <button className="close" aria-label="Close navigation" onClick={() => drawer.current?.close()}><X/></button>
      {navigation}
    </dialog>
    <div>
      <header>
        <button className="desktop" aria-label="Toggle sidebar" aria-expanded={!compact} onClick={() => setCompact(!compact)}><PanelLeft/></button>
        <button className="mobile" aria-label="Open navigation" onClick={() => drawer.current?.showModal()}><Menu/></button>
        {t('Staff workspace','የሠራተኞች የሥራ ቦታ')}
        <div className="status"><Building2/>{context.assignments.length ? 'Select organization' : t('No organization linked','ድርጅት አልተገናኘም')}</div>
      </header>
      <main>
        <h1>{title}</h1>
        {help ? <><Preferences prefs={prefs}/><section className="guide" aria-label="Coach guide">
          {(prefs.am ? [
            ['መዳረሻ ይጠይቁ','የሥራ ኢሜይልዎን በመጠቀም ከድርጅትዎ አስተዳዳሪ ግብዣ ይጠይቁ።'],
            ['ዝግጅት ያድርጉ','ቡድኑን፣ ቦታውንና የምዘና ሂደቱን ያረጋግጡ።'],
            ['ስልክ ይጠቀሙ','ይህንን ገጽ በስልክዎ አሳሽ ይክፈቱ። መጫን አማራጭ ነው።']
          ] : guide).map(([label, text], i) => <details key={label} open={i === 0}>
            <summary>{label}<ChevronDown/></summary><p>{text}</p>
          </details>)}
        </section></> : <>
          <p>{t('Manage testing sessions and record athlete performance.','ምዘናዎችን ያስተዳድሩ፣ የአትሌቶችንም ውጤት ይመዝግቡ።')}</p>
          <section className="empty">
            <svg aria-hidden="true" viewBox="0 0 200 150" width="180">
              <ellipse cx="100" cy="87" rx="95" ry="48" fill="#deefeb"/>
              <g transform="rotate(-8 98 72)" stroke="#116f66" strokeWidth="3">
                <rect x="57" y="19" width="83" height="109" rx="9" fill="#a6dbcf"/>
                <rect x="64" y="26" width="69" height="95" rx="5" fill="white"/>
                <rect x="81" y="12" width="35" height="20" rx="5" fill="#116f66"/>
                <path d="M76 51h45M76 66h45M76 81h23M76 96h17" strokeLinecap="round"/>
              </g>
              <g fill="#fff" stroke="#116f66" strokeWidth="4" strokeLinecap="round">
                <path d="M136 73v9m-5-9h10m14 15 6-6"/>
                <circle cx="136" cy="108" r="26"/><path d="M136 93v15l11 6" fill="none"/>
              </g>
            </svg>
            <h2>{t('Connect to your organization','ከድርጅትዎ ጋር ይገናኙ')}</h2>
            <p>{t('Your assigned assessment events will appear here once you have workspace access.','መዳረሻ ሲያገኙ የተመደቡባቸው ምዘናዎች እዚህ ይታያሉ።')}</p>
            <button className="primary" onClick={() => show(true)}>{t('How to get access','መዳረሻ እንዴት ይገኛል?')} <ArrowRight/></button>
          </section>
        </>}
      </main>
    </div>
  </div>
}

createRoot(document.getElementById('root')!).render(<Access>{(account, context, controls) => <App account={account} context={context} controls={controls}/>}</Access>)
