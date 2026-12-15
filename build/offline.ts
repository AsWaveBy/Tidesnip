import { createHash } from 'node:crypto'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'

// Only Vite's fingerprinted outputs get a long HTTP cache lifetime.
const headers = `/*
  Cache-Control: public, max-age=0, must-revalidate, no-transform
  Referrer-Policy: no-referrer
  X-Content-Type-Options: nosniff
/assets/*
  ! Cache-Control
  Cache-Control: public, max-age=31536000, immutable, no-transform
/assets/*.mjs
  Content-Type: text/javascript
/assets/*.woff
  Content-Type: font/woff
/assets/*.woff2
  Content-Type: font/woff2
/manifest.webmanifest
  Content-Type: application/manifest+json
/sw.js
  Content-Type: text/javascript
/pdfjs/wasm/*.wasm
  Content-Type: application/wasm
/pdfjs/standard_fonts/*.ttf
  Content-Type: font/ttf
/pdfjs/standard_fonts/*.woff
  Content-Type: font/woff
/pdfjs/standard_fonts/*.woff2
  Content-Type: font/woff2
/pdfjs/LICENSE
  Content-Type: text/plain; charset=utf-8
/pdfjs/:folder/LICENSE*
  Content-Type: text/plain; charset=utf-8
/licenses/fonts.sha256
  Content-Type: text/plain; charset=utf-8
/licenses/*.tar.gz
  Content-Type: application/gzip
/samples/*.pdf
  Content-Type: application/pdf
`

async function writeManifest(outDir: string) {
  const logo = await readFile('src/logo.svg', 'utf8')
  const icons = []
  for (const size of [192, 512]) {
    const name = `icon-${size}.svg`
    await writeFile(join(outDir, name), logo.replace('<svg ', `<svg width="${size}" height="${size}" `))
    icons.push({ src: `/${name}`, sizes: `${size}x${size}`, type: 'image/svg+xml' })
  }
  await writeFile(join(outDir, 'manifest.webmanifest'), JSON.stringify({
    id: '/', name: 'Tidesnip · PDF 摘录', short_name: 'Tidesnip', lang: 'zh-CN',
    start_url: '/', scope: '/', display: 'standalone', icons,
    background_color: '#ffffff', theme_color: '#05206c',
  }))
}

// Fail the build on an incomplete copy or an unexpected file, before publishing any list.
async function staticFiles(outDir: string) {
  const expected = new Set([
    'index.html', 'manifest.webmanifest', 'icon-192.svg', 'icon-512.svg',
    'LICENSE.txt', 'THIRD_PARTY_NOTICES.md', 'licenses/fflate.txt', 'licenses/vite.md',
    'licenses/fonts.sha256', 'licenses/fonts-liberation_1.07.4.orig.tar.gz', 'pdfjs/LICENSE',
    'samples/tide-guide.pdf', 'samples/north-cove.pdf',
  ])
  for (const folder of ['cmaps', 'iccs', 'standard_fonts', 'wasm']) {
    for (const name of await readdir(join('node_modules/pdfjs-dist', folder))) {
      if (!/^(?:LICENSE[\w-]*|[\w.-]+\.(?:bcmap|icc|pfb|ttf|woff2?|js|wasm))$/.test(name)) {
        throw new Error(`Unexpected PDF.js resource: ${folder}/${name}`)
      }
      expected.add(`pdfjs/${folder}/${name}`)
    }
  }
  const paths: string[] = []
  for (const entry of await readdir(outDir, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue
    const path = relative(outDir, join(entry.parentPath, entry.name)).split(sep).join('/')
    const asset = /^assets\/[\w.-]+-[\w-]{8,}\.(?:m?js|css|svg|woff2?)$/.test(path)
    if (!entry.isFile() || (!asset && !expected.delete(path))) {
      throw new Error(`Unexpected static resource: ${path}`)
    }
    paths.push(path)
  }
  if (expected.size) throw new Error(`Missing static resources: ${[...expected].join(', ')}`)
  for (const extension of ['js', 'css', 'mjs']) {
    if (!paths.some(path => path.startsWith('assets/') && path.endsWith('.' + extension))) {
      throw new Error(`Missing application assets: *.${extension}`)
    }
  }
  return paths.sort()
}

function integrity(bytes: string | Buffer) {
  return 'sha256-' + createHash('sha256').update(bytes).digest('base64')
}

export async function writeOffline(outDir: string): Promise<void> {
  await writeManifest(outDir)
  const files: Record<string, string> = {}
  for (const path of await staticFiles(outDir)) {
    // Workers Assets redirects /index.html to the canonical URL.
    const url = path === 'index.html' ? '/' : '/' + path
    files[url] = integrity(await readFile(join(outDir, path)))
  }

  const worker = await readFile('build/sw.js', 'utf8')
  const build = createHash('sha256').update(worker).update(headers).update(JSON.stringify(files)).digest('hex')
  const page = join(outDir, 'index.html')
  const html = (await readFile(page, 'utf8')).replace('</head>', `<meta name="tidesnip-build" content="${build}"></head>`)
  files['/'] = integrity(html)
  await writeFile(page, html)
  await writeFile(join(outDir, '_headers'), headers)
  await writeFile(join(outDir, 'sw.js'), `const build = '${build}'\nconst files = ${JSON.stringify(files)}\n${worker}`)
}
