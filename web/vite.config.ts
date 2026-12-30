import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { devPreview } from './dev-preview'

// The upstream controlled component ships only Amharic strings. Reuse its
// date math, keyboard handling and inclusive limits for the English variant.
const englishPicker: Plugin = {
  name: 'english-ethiopian-picker',
  resolveId(id) { if (id === 'virtual:english-picker') return '\0' + id },
  load(id) {
    if (id !== '\0virtual:english-picker') return
    const path = createRequire(import.meta.url).resolve('ethiopian-date-picker-react')
    const source = readFileSync(path, 'utf8').replace(/\\u([a-f0-9]{4})/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    const labels = new Map([
      ['am-ET','en-US'], ['lang: "am"','lang: "en"'], ['፣',','],
      ['"ሰ", "ማ", "ረ", "ሐ", "ዓ", "ቅ", "እ"', '"Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"'],
      ['ዓመት ይምረጡ','Select year'], ['የኢትዮጵያ ዘመን አቆጣጠር','Ethiopian calendar'],
      ['ያለፈው ወር','Previous month'], ['ቀጣዩ ወር','Next month'], ['ዛሬ','Today']
    ])
    let result = source
    for (const [from,to] of labels) {
      if (!result.includes(from)) throw Error('Review picker translation: ' + from)
      result = result.replaceAll(from,to)
    }
    return result
  }
}
// Emit a build-time precache manifest listing offline report export assets
// (Ethiopic PDF font + lazy PDF/Excel modules) so the service worker caches them on install.
const offlineExportPrecache: Plugin = {
  name: 'offline-export-precache',
  generateBundle(_, bundle) {
    const urls = Object.keys(bundle)
      .filter(name =>
        /NotoSansEthiopic.*\.ttf$/i.test(name) ||
        /(^|\/)(jspdf|report-download|xlsx)[^/]*\.js$/i.test(name)
      )
      .map(name => '/' + name.replace(/^\/+/, ''))
      .sort()
    this.emitFile({
      type: 'asset',
      fileName: 'precache-manifest.json',
      source: JSON.stringify({ urls }, null, 2),
    })
  }
}

export default defineConfig({
  plugins: [tailwindcss(), react(), englishPicker, offlineExportPrecache, devPreview()],
  resolve: {
    alias: { '@': resolve(__dirname, 'src') }
  },
  build: { rollupOptions: { output: { manualChunks: {
    react: ['react','react-dom/client'], supabase: ['@supabase/supabase-js'], motion: ['motion/react']
  } } } }
})
