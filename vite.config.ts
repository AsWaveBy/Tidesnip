import { cpSync, rmSync } from 'node:fs'
import { defineConfig, type UserConfig } from 'vite'
import { prepareFonts } from './build/fonts.ts'
import { writeOffline } from './build/offline.ts'

const local = { host: 'localhost', port: 4173, strictPort: true }
const publicDir = 'node_modules/.tidesnip-assets'

export default defineConfig(async ({ isPreview }): Promise<UserConfig> => {
  // Keep the PDF resources out of the module graph and the first page load.
  if (!isPreview) {
    // Never publish leftovers from another PDF.js or font release.
    rmSync(publicDir, { recursive: true, force: true })
    for (const folder of ['cmaps', 'standard_fonts', 'wasm', 'iccs', 'LICENSE']) {
      cpSync(`node_modules/pdfjs-dist/${folder}`, `${publicDir}/pdfjs/${folder}`, {
        recursive: true,
        filter: path => !/\.ttf$|LICENSE_LIBERATION$/i.test(path),
      })
    }
    await prepareFonts(publicDir)
    cpSync('LICENSE', `${publicDir}/LICENSE.txt`)
    cpSync('THIRD_PARTY_NOTICES.md', `${publicDir}/THIRD_PARTY_NOTICES.md`)
    cpSync('node_modules/fflate/LICENSE', `${publicDir}/licenses/fflate.txt`)
    cpSync('node_modules/vite/LICENSE.md', `${publicDir}/licenses/vite.md`)
  }
  return {
    publicDir, server: local, preview: local, build: { target: 'esnext' },
    plugins: [{
      name: 'tidesnip-static',
      apply: 'build',
      transformIndexHtml(html) {
        return html.replace(' ws://localhost:4173', '')
          .replace('</head>', '<link rel="manifest" href="/manifest.webmanifest"></head>')
      },
      async writeBundle(options) {
        await writeOffline(options.dir ?? 'dist')
      },
    }],
  }
})
