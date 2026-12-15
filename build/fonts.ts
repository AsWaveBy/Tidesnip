import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'

const cache = 'node_modules/.tidesnip-fonts'
const binaries = {
  url: 'https://dev-www.libreoffice.org/src/134d8262145fc793c6af494dcace3e71-liberation-fonts-ttf-1.07.4.tar.gz',
  sha256: '61a7e2b6742a43c73e8762cdfeaf6dfcf9abdd2cfa0b099a9854d69bc4cfee5c',
}
const sourceName = 'fonts-liberation_1.07.4.orig.tar.gz'
const source = {
  url: `https://deb.debian.org/debian/pool/main/f/fonts-liberation/${sourceName}`,
  sha256: 'ad98b7498dc2992f7f0868f79b65ce4a720a3acdb63ab3f1f1cb6881117a5406',
}

function digest(bytes: Buffer) {
  return createHash('sha256').update(bytes).digest('hex')
}

async function archive({ url, sha256 }: typeof binaries) {
  const file = join(cache, sha256)
  try {
    const cached = await readFile(file)
    if (digest(cached) === sha256) return cached
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }

  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(60_000) })
  if (!response.ok) throw new Error(`HTTP ${response.status} — ${url}`)
  const bytes = Buffer.from(await response.arrayBuffer())
  if (digest(bytes) !== sha256) throw new Error(`SHA-256 mismatch — ${url}`)
  await writeFile(file, bytes)
  return bytes
}

// This pinned tar uses short names and octal sizes. Never extract archive paths to disk.
function fontFiles(verified: Buffer) {
  const tar = gunzipSync(verified)
  const files = new Map<string, Buffer>()
  for (let offset = 0; tar[offset];) {
    const name = tar.toString('ascii', offset, tar.indexOf(0, offset))
    const size = parseInt(tar.toString('ascii', offset + 124, offset + 136), 8)
    const start = offset + 512
    files.set(name, tar.subarray(start, start + size))
    offset = start + Math.ceil(size / 512) * 512
  }
  return (name: string) => {
    const bytes = files.get(`liberation-fonts-ttf-1.07.4/${name}`)
    if (!bytes?.length) throw new Error(`Missing Liberation font resource: ${name}`)
    return bytes
  }
}

export async function prepareFonts(publicDir: string): Promise<void> {
  await mkdir(cache, { recursive: true })
  const [ttf, sources] = await Promise.all([archive(binaries), archive(source)])
  const read = fontFiles(ttf)
  const fonts = 'pdfjs/standard_fonts'
  const files = new Map<string, Buffer>()
  for (const style of ['Regular', 'Bold', 'Italic', 'BoldItalic']) {
    const name = `LiberationSans-${style}.ttf`
    files.set(`${fonts}/${name}`, read(name))
  }
  files.set(`${fonts}/LICENSE_LIBERATION`, Buffer.concat([
    read('License.txt'), Buffer.from('\n'), read('COPYING'),
  ]))
  files.set(`licenses/${sourceName}`, sources)

  await mkdir(join(publicDir, fonts), { recursive: true })
  await mkdir(join(publicDir, 'licenses'), { recursive: true })
  const checksums = []
  for (const [path, data] of files) {
    await writeFile(join(publicDir, path), data)
    checksums.push(`${digest(data)}  ${path}\n`)
  }
  await writeFile(join(publicDir, 'licenses/fonts.sha256'), checksums.join(''))
}
