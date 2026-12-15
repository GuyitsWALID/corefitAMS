import { useEffect, useState } from 'react'
import { EthiopianDatePicker as AmharicPicker } from 'ethiopian-date-picker-react'
import { EthiopianDatePicker as EnglishPicker } from 'virtual:english-picker'
import { GregorianDatePicker } from '@/components/ui/gregorian-date-picker'
import 'ethiopian-date-picker-react/styles.css'

export function usePreferences(account: string) {
  const prefix = 'ams:' + location.origin + ':' + account + ':'
  const [am, language] = useState(() => sessionStorage.getItem(prefix+'language') === 'am')
  const [ethiopic, calendar] = useState(() => sessionStorage.getItem(prefix+'calendar') === 'ethiopic')
  useEffect(() => {
    document.documentElement.lang = am ? 'am' : 'en'
    sessionStorage.setItem(prefix+'language', document.documentElement.lang)
    sessionStorage.setItem(prefix+'calendar', ethiopic ? 'ethiopic' : 'gregory')
    return () => { document.documentElement.lang = 'en' }
  }, [am, ethiopic, prefix])
  const t = (en: string, translated: string) => am ? translated : en
  return { am, ethiopic, language, calendar, t }
}

export function Preferences({ prefs }: { prefs: ReturnType<typeof usePreferences> }) {
  const { am, ethiopic, language, calendar, t } = prefs
  const [day, setDay] = useState(() => new Date().toISOString().slice(0,10))
  const Picker = am ? AmharicPicker : EnglishPicker
  const supported = 'showPopover' in HTMLElement.prototype &&
    new Intl.DateTimeFormat('en',{calendar:'ethiopic'}).resolvedOptions().calendar === 'ethiopic'
  const year = day && supported ? Number(new Intl.DateTimeFormat('en',{calendar:'ethiopic',timeZone:'UTC',year:'numeric'})
    .formatToParts(new Date(day)).find(p => p.type === 'year')?.value) : 0
  const fallback = !supported || (!!day && (year < 1900 || year > 2099))
  return <section className="preferences">
    <h2>{t('Language and calendar','ቋንቋ እና የቀን አቆጣጠር')}</h2>
    <label>{t('Language','ቋንቋ')}<select value={am?'am':'en'} onChange={e=>language(e.target.value==='am')}>
      <option value="en">English</option><option value="am">አማርኛ</option>
    </select></label>
    <label>{t('Calendar','የቀን አቆጣጠር')}<select value={ethiopic?'ethiopic':'gregory'} onChange={e=>calendar(e.target.value==='ethiopic')}>
      <option value="gregory">{t('Gregorian','ጎርጎርዮሳዊ')}</option><option value="ethiopic">{t('Ethiopian','ኢትዮጵያዊ')}</option>
    </select></label>
    {ethiopic && fallback && <p role="status">{t('Ethiopian calendar unavailable for this browser or date (1900–2099). Showing Gregorian.','የኢትዮጵያ አቆጣጠር ለዚህ ቀን ወይም አሳሽ አይገኝም። ጎርጎርዮሳዊ ቀን ይታያል።')}</p>}
    {ethiopic && !fallback ? <Picker label={t('Preview date · Ethiopian','የቀን ምሳሌ · ኢትዮጵያዊ')} value={day} onChange={setDay}/>
      : <GregorianDatePicker label={t('Preview date · Gregorian','የቀን ምሳሌ · ጎርጎርዮሳዊ')} value={day} onChange={setDay} am={am}/>}
  </section>
}
