import { useEffect, useId, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Calendar, ChevronLeft, ChevronRight } from 'lucide-react'

const MONTHS_EN = ['January','February','March','April','May','June','July','August','September','October','November','December']
const MONTHS_AM = ['ጃንዋሪ','ፌብሩዋሪ','ማርች','ኤፕሪል','ሜይ','ጁን','ጁላይ','ኦገስት','ሴፕቴምበር','ኦክቶበር','ኖቬምበር','ዲሴምበር']
const DAYS_EN = ['Su','Mo','Tu','We','Th','Fr','Sa']
const DAYS_AM = ['እሑ','ሰኞ','ማክ','ረቡ','ሐሙ','ዓር','ቅዳ']

function parseIso(value: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!m) {
    const now = new Date()
    return { y: now.getFullYear(), m: now.getMonth(), d: now.getDate() }
  }
  return { y: Number(m[1]), m: Number(m[2]) - 1, d: Number(m[3]) }
}

function toIso(y: number, m: number, d: number) {
  return `${String(y).padStart(4, '0')}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

export function GregorianDatePicker({
  label,
  value,
  onChange,
  am = false,
  required = false,
}: {
  label: string
  value: string
  onChange: (next: string) => void
  am?: boolean
  required?: boolean
}) {
  const id = useId()
  const parsed = parseIso(value)
  const [open, setOpen] = useState(false)
  const [viewYear, setViewYear] = useState(parsed.y)
  const [viewMonth, setViewMonth] = useState(parsed.m)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const p = parseIso(value)
    setViewYear(p.y)
    setViewMonth(p.m)
  }, [value])

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const firstDay = new Date(viewYear, viewMonth, 1).getDay()
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate()
  const cells: Array<number | null> = [
    ...Array(firstDay).fill(null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ]

  function stepMonth(delta: number) {
    let m = viewMonth + delta
    let y = viewYear
    if (m < 0) { m = 11; y -= 1 }
    if (m > 11) { m = 0; y += 1 }
    setViewMonth(m)
    setViewYear(y)
  }

  function pickDay(day: number) {
    onChange(toIso(viewYear, viewMonth, day))
    setOpen(false)
  }

  function pickToday() {
    const now = new Date()
    onChange(toIso(now.getFullYear(), now.getMonth(), now.getDate()))
    setOpen(false)
  }

  const today = new Date()
  const todayIso = toIso(today.getFullYear(), today.getMonth(), today.getDate())

  return (
    <div className="greg-picker" ref={rootRef}>
      <label htmlFor={id}>{label}</label>
      <div className="greg-picker-control">
        <input
          id={id}
          type="date"
          required={required}
          value={value}
          onChange={e => onChange(e.target.value)}
        />
        <button
          type="button"
          className="greg-picker-toggle"
          aria-label={am ? 'ቀን መቁጠሪያ ክፈት' : 'Open calendar'}
          aria-expanded={open}
          onClick={() => setOpen(o => !o)}
        >
          <Calendar aria-hidden="true" />
        </button>
      </div>

      <AnimatePresence>
        {open && (
          <motion.div
            className="greg-picker-popover"
            role="dialog"
            aria-label={label}
            initial={{ opacity: 0, y: -6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.98 }}
            transition={{ type: 'spring', bounce: 0, duration: 0.28 }}
          >
            <div className="greg-picker-head">
              <div className="greg-picker-title">
                <span>{(am ? MONTHS_AM : MONTHS_EN)[viewMonth]}</span>
                <select
                  aria-label={am ? 'ዓመት ይምረጡ' : 'Select year'}
                  value={viewYear}
                  onChange={e => setViewYear(Number(e.target.value))}
                >
                  {Array.from({ length: 120 }, (_, i) => today.getFullYear() + 5 - i).map(y => (
                    <option key={y} value={y}>{y}</option>
                  ))}
                </select>
              </div>
              <div className="greg-picker-nav">
                <button type="button" aria-label={am ? 'ያለፈው ወር' : 'Previous month'} onClick={() => stepMonth(-1)}>
                  <ChevronLeft aria-hidden="true" />
                </button>
                <button type="button" aria-label={am ? 'ቀጣዩ ወር' : 'Next month'} onClick={() => stepMonth(1)}>
                  <ChevronRight aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="greg-picker-weekdays">
              {(am ? DAYS_AM : DAYS_EN).map(d => <span key={d}>{d}</span>)}
            </div>

            <div className="greg-picker-grid">
              {cells.map((day, i) => {
                if (!day) return <span key={'e' + i} />
                const iso = toIso(viewYear, viewMonth, day)
                const selected = iso === value
                const isToday = iso === todayIso
                return (
                  <button
                    key={iso}
                    type="button"
                    aria-pressed={selected}
                    aria-current={isToday ? 'date' : undefined}
                    onClick={() => pickDay(day)}
                  >
                    {day}
                  </button>
                )
              })}
            </div>

            <div className="greg-picker-foot">
              <button type="button" onClick={pickToday}>{am ? 'ዛሬ' : 'Today'}</button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
