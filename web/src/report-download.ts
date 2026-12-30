export interface ReportTableSection {
  heading: string
  columns: string[]
  rows: Array<Array<string | number>>
  notes?: string[]
}

export interface DownloadableReportPayload {
  fileBaseName: string
  title: string
  subtitle?: string
  versionLabel?: string
  organizationOrProgramme: string
  generatedAt?: string
  methodologyNotes?: string[]
  sections: ReportTableSection[]
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.style.display = 'none'
  document.body.appendChild(a)
  a.click()
  setTimeout(() => {
    if (a.parentNode) a.parentNode.removeChild(a)
    URL.revokeObjectURL(url)
  }, 150)
}

function sanitizeFileName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'corefit-report'
}

const ETHIOPIC_FONT_FILE = 'NotoSansEthiopic-Regular.ttf'
const ETHIOPIC_FONT_NAME = 'NotoSansEthiopic'

let ethiopicFontBase64Promise: Promise<string> | null = null

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000
  let binary = ''
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

async function loadEthiopicFontBase64(): Promise<string> {
  if (!ethiopicFontBase64Promise) {
    ethiopicFontBase64Promise = (async () => {
      const fontUrl = new URL('./assets/fonts/NotoSansEthiopic-Regular.ttf', import.meta.url)
      if (fontUrl.protocol === 'file:') {
        const fsMod = 'node:fs/promises'
        const { readFile } = await import(/* @vite-ignore */ fsMod)
        const buf = await readFile(fontUrl)
        return bytesToBase64(new Uint8Array(buf))
      }
      const res = await fetch(fontUrl.href)
      if (!res.ok) {
        throw new Error(`Unable to load Ethiopic PDF font (${res.status})`)
      }
      return bytesToBase64(new Uint8Array(await res.arrayBuffer()))
    })().catch(err => {
      ethiopicFontBase64Promise = null
      throw err
    })
  }
  return ethiopicFontBase64Promise
}

export async function downloadReportPdf(payload: DownloadableReportPayload): Promise<string> {
  const [{ jsPDF }, autoTableMod, fontBase64] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
    loadEthiopicFontBase64(),
  ])
  const autoTable = autoTableMod.default

  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' })
  doc.addFileToVFS(ETHIOPIC_FONT_FILE, fontBase64)
  doc.addFont(ETHIOPIC_FONT_FILE, ETHIOPIC_FONT_NAME, 'normal')
  doc.addFont(ETHIOPIC_FONT_FILE, ETHIOPIC_FONT_NAME, 'bold')
  doc.setFont(ETHIOPIC_FONT_NAME, 'normal')
  let cursorY = 44

  doc.setFontSize(16)
  doc.text(payload.title, 40, cursorY)
  cursorY += 18

  doc.setFontSize(10)
  const metaParts = [
    payload.organizationOrProgramme,
    payload.versionLabel ? `Release ${payload.versionLabel}` : null,
    `Generated ${payload.generatedAt ?? new Date().toISOString().slice(0, 10)}`,
  ].filter(Boolean)
  doc.text(metaParts.join(' · '), 40, cursorY)
  cursorY += 14

  if (payload.subtitle) {
    doc.text(payload.subtitle, 40, cursorY)
    cursorY += 16
  }

  for (const section of payload.sections) {
    if (cursorY > 720) {
      doc.addPage()
      doc.setFont(ETHIOPIC_FONT_NAME, 'normal')
      cursorY = 44
    }
    doc.setFontSize(12)
    doc.text(section.heading, 40, cursorY)
    cursorY += 8

    autoTable(doc, {
      startY: cursorY,
      head: [section.columns],
      body: section.rows.map(r => r.map(cell => String(cell))),
      styles: { font: ETHIOPIC_FONT_NAME, fontStyle: 'normal', fontSize: 9, cellPadding: 5 },
      headStyles: { font: ETHIOPIC_FONT_NAME, fontStyle: 'bold', fillColor: [6, 95, 70], textColor: 255 },
      margin: { left: 40, right: 40 },
    })

    const lastAuto = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable
    cursorY = (lastAuto?.finalY ?? cursorY + 40) + 14

    if (section.notes && section.notes.length > 0) {
      doc.setFontSize(8.5)
      for (const note of section.notes) {
        if (cursorY > 760) {
          doc.addPage()
          cursorY = 44
        }
        doc.text(`• ${note}`, 44, cursorY)
        cursorY += 12
      }
      cursorY += 6
    }
  }

  if (payload.methodologyNotes && payload.methodologyNotes.length > 0) {
    if (cursorY > 720) {
      doc.addPage()
      cursorY = 44
    }
    doc.setFontSize(10)
    doc.text('Methodology & Privacy Disclosure', 40, cursorY)
    cursorY += 14
    doc.setFontSize(8.5)
    for (const note of payload.methodologyNotes) {
      doc.text(`• ${note}`, 44, cursorY)
      cursorY += 12
    }
  }

  const filename = `${sanitizeFileName(payload.fileBaseName)}.pdf`
  const blob = doc.output('blob')
  triggerBlobDownload(blob, filename)
  return filename
}

export async function downloadReportExcel(payload: DownloadableReportPayload): Promise<string> {
  const XLSX = await import('xlsx')
  const wb = XLSX.utils.book_new()

  const summaryRows: Array<Array<string | number>> = [
    ['Core Fit AMS Report', payload.title],
    ['Scope', payload.organizationOrProgramme],
    ['Version', payload.versionLabel ?? 'Standard'],
    ['Generated', payload.generatedAt ?? new Date().toISOString().slice(0, 10)],
  ]
  if (payload.subtitle) summaryRows.push(['Details', payload.subtitle])
  if (payload.methodologyNotes && payload.methodologyNotes.length > 0) {
    summaryRows.push(['', ''])
    summaryRows.push(['Methodology & Privacy Disclosure', ''])
    for (const note of payload.methodologyNotes) summaryRows.push(['Note', note])
  }
  const summarySheet = XLSX.utils.aoa_to_sheet(summaryRows)
  XLSX.utils.book_append_sheet(wb, summarySheet, 'Summary')

  payload.sections.forEach((section, idx) => {
    const sheetRows: Array<Array<string | number>> = [
      section.columns,
      ...section.rows,
    ]
    if (section.notes && section.notes.length > 0) {
      sheetRows.push([])
      for (const note of section.notes) sheetRows.push([note])
    }
    const ws = XLSX.utils.aoa_to_sheet(sheetRows)
    const rawName = section.heading.replace(/[:\\/?*[\]]/g, '').trim().slice(0, 28) || `Section ${idx + 1}`
    XLSX.utils.book_append_sheet(wb, ws, rawName)
  })

  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' })
  const blob = new Blob([out], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
  const filename = `${sanitizeFileName(payload.fileBaseName)}.xlsx`
  triggerBlobDownload(blob, filename)
  return filename
}
