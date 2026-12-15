import { cpSync } from 'node:fs'
import { defineConfig } from 'vite'

const local = { host: 'localhost', port: 4173, strictPort: true }
const publicDir = 'node_modules/.tidesnip-assets'

export default defineConfig(({ isPreview }) => {
  // Keep the PDF resources out of the module graph and the first page load.
  if (!isPreview) {
    for (const folder of ['cmaps', 'standard_fonts', 'wasm', 'iccs', 'LICENSE']) {
      cpSync(`node_modules/pdfjs-dist/${folder}`, `${publicDir}/pdfjs/${folder}`, { recursive: true })
    }
    cpSync('LICENSE', `${publicDir}/LICENSE.txt`)
    cpSync('THIRD_PARTY_NOTICES.md', `${publicDir}/THIRD_PARTY_NOTICES.md`)
    cpSync('node_modules/fflate/LICENSE', `${publicDir}/licenses/fflate.txt`)
    cpSync('node_modules/vite/LICENSE.md', `${publicDir}/licenses/vite.md`)
  }
  return { publicDir, server: local, preview: local, build: { target: 'esnext' } }
})
