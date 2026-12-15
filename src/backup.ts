import type { BackupClip, LibrarySnapshot, Source } from './contracts'
import { messages } from './i18n'

const text = messages({
  invalidSource: (n: number) => `第 ${n} 个来源的文件信息无效。`,
  duplicateSource: (n: number) => `第 ${n} 个来源的编号、代号或文件信息重复。`,
  invalidCounts: '备份的来源或摘录数量无效。',
  clipMissingSource: (n: number) => `第 ${n} 张摘录找不到对应的来源。`,
  clipInvalidState: (n: number) => `第 ${n} 张摘录重复或状态无效。`,
  clipInvalidPageOrder: (n: number) => `第 ${n} 张摘录的页码或顺序无效。`,
  clipInvalidRect: (n: number) => `第 ${n} 张摘录的原框无效。`,
  clipInvalidSize: (n: number) => `第 ${n} 张摘录的图片尺寸无效。`,
  clipImageInvalid: (n: number, code: string, page: number, kind: 'png' | 'thumbnail') =>
    `第 ${n} 张摘录（${code} · 第 ${page} 页）的${kind === 'png' ? '原图' : '缩略图'}缺失、损坏或无法读取。`,
  unusedSource: '备份中存在没有摘录的来源。',
  emptyLibrary: '摘录库为空，没有可以备份的卡片。',
  manifestTooLarge: '摘录清单过大，无法生成完整备份。',
  readFailed: '无法读取备份文件，请检查文件是否已移动或修改。',
  zipNotBackup: 'ZIP 没有完整的原框和来源信息。请选用「备份摘录库」生成的 .tidesnip 文件。',
  invalidFile: '请选择完整的 .tidesnip 备份文件。',
  unsupportedVersion: '暂不支持这个备份版本，请检查应用更新。',
  invalidManifestSize: '备份清单大小无效或文件不完整。',
  corruptManifest: '备份清单损坏或无法读取，请换一份完整的备份。',
  sizeMismatch: '文件长度与备份清单不符。',
}, {
  invalidSource: (n: number) => `Source #${n} has invalid file information.`,
  duplicateSource: (n: number) => `Source #${n} has a duplicate ID, code, or file identity.`,
  invalidCounts: 'The backup has an invalid number of sources or snips.',
  clipMissingSource: (n: number) => `Snip #${n} is missing its source.`,
  clipInvalidState: (n: number) => `Snip #${n} is a duplicate or has an invalid state.`,
  clipInvalidPageOrder: (n: number) => `Snip #${n} has an invalid page number or order.`,
  clipInvalidRect: (n: number) => `Snip #${n} has an invalid selection box.`,
  clipInvalidSize: (n: number) => `Snip #${n} has invalid image dimensions.`,
  clipImageInvalid: (n: number, code: string, page: number, kind: 'png' | 'thumbnail') =>
    `The ${kind === 'png' ? 'full image' : 'thumbnail'} for snip #${n} (${code} · p. ${page}) is missing, damaged, or unreadable.`,
  unusedSource: 'The backup contains a source with no snips.',
  emptyLibrary: 'The library is empty, so there are no snips to back up.',
  manifestTooLarge: 'The backup index is too large to create a complete backup.',
  readFailed: 'Could not read the backup file. Check whether it was moved or modified.',
  zipNotBackup: 'Exported ZIP files do not include full source and selection data. Choose a .tidesnip file created with "Back up library".',
  invalidFile: 'Choose a complete .tidesnip backup file.',
  unsupportedVersion: 'This backup version is not supported yet. Check for an app update.',
  invalidManifestSize: 'The backup index size is invalid or the file is incomplete.',
  corruptManifest: 'The backup index is damaged or unreadable. Choose another complete backup.',
  sizeMismatch: 'The file size does not match the backup index.',
})

// 大端文件头：TIDESNIP、版本和清单字节数（各 4 字节）、清单 SHA-256。
// UTF-8 JSON 清单之后按卡片顺序拼接原图、缩略图，不再压缩或转成文本。
const signature = new TextEncoder().encode('TIDESNIP')
const version = 1
const headerSize = 48
const maxManifest = 64 * 1024 * 1024
const maxClips = 100_000
const pngType = 'image/png'

type Index<T> = {
  sources: Source[]
  clips: (Omit<BackupClip, 'png' | 'thumbnail'> & { png: T; thumbnail: T })[]
}
type ImageRecord = { size: number; sha256: string }

function positive(value: number) {
  return Number.isSafeInteger(value) && value > 0
}

function validId(value: string) {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value)
}

function validateSources(items: Source[]) {
  const sources = new Map<string, Source>()
  const codes = new Set<string>()
  const identities = new Set<string>()
  for (const [i, item] of items.entries()) {
    const { id, code, name, size, pages, fingerprint } = item ?? {}
    if (!validId(id) || typeof code !== 'string' || !/^[A-Z]{1,12}$/.test(code)
      || typeof name !== 'string' || !name.length || name.length > 1024 || /[/\\\0]|^\.\.?$/.test(name)
      || !positive(size) || !positive(pages)
      || typeof fingerprint !== 'string' || !/^[0-9a-f]{64}$/.test(fingerprint)) {
      throw new Error(text().invalidSource(i + 1))
    }
    // 与 sources 存储的两个唯一索引保持一致。
    const identity = `${fingerprint}:${size}:${pages}`
    if (sources.has(id) || codes.has(code) || identities.has(identity)) {
      throw new Error(text().duplicateSource(i + 1))
    }
    sources.set(id, { id, code, name, size, pages, fingerprint })
    codes.add(code)
    identities.add(identity)
  }
  return sources
}

// 两个方向只复制白名单字段，连原框也重新构造，不透传来源和卡片对象。
async function convert<T extends { size: number }, U>(
  data: Index<T>, image: (entry: T, width: number, height: number) => Promise<U>,
): Promise<Index<U>> {
  if (!Array.isArray(data?.sources) || !Array.isArray(data.clips)
    || !data.sources.length || data.sources.length > data.clips.length || data.clips.length > maxClips) {
    throw new Error(text().invalidCounts)
  }
  const sources = validateSources(data.sources)
  const used = new Set<string>()
  const ids = new Set<string>()
  const clips: Index<U>['clips'] = []
  for (const [i, clip] of data.clips.entries()) {
    const { id, sourceId, page, order, width, height, rect } = clip ?? {}
    const source = sources.get(sourceId)
    const index = i + 1
    if (!source) throw new Error(text().clipMissingSource(index))
    if (!validId(id) || ids.has(id) || ('hidden' in clip && clip.hidden) || ('state' in clip && clip.state === 'pending')) {
      throw new Error(text().clipInvalidState(index))
    }
    // 旧库多标签页可能产生相同序号，按原数组保序。为恢复后继续摘录预留序号。
    if (!positive(page) || page > source.pages || !positive(order) || order > 2 ** 48
      || (i > 0 && order < clips[i - 1].order)) {
      throw new Error(text().clipInvalidPageOrder(index))
    }
    const { x, y, width: w, height: h } = rect ?? {}
    if (![x, y, w, h].every(Number.isFinite)
      || x < 0 || y < 0 || x + w <= x || y + h <= y || x + w > 1 || y + h > 1) {
      throw new Error(text().clipInvalidRect(index))
    }
    if (!positive(width) || !positive(height) || width > 16384 || height > 16384 || width * height > 24_000_000) {
      throw new Error(text().clipInvalidSize(index))
    }
    const ratio = Math.min(1, 480 / Math.max(width, height))
    const thumb = (side: number) => Math.max(1, Math.round(side * ratio))
    const checked = async (entry: T, kind: 'png' | 'thumbnail', w: number, h: number) => {
      try {
        // 为未压缩像素、行过滤字节和 PNG 块预留余量，解码前挡住异常大小。
        if (!positive(entry?.size) || entry.size > 5 * w * h + 65536) throw new Error()
        return await image(entry, w, h)
      } catch (cause) {
        throw new Error(text().clipImageInvalid(index, source.code, page, kind), { cause })
      }
    }
    const png = await checked(clip.png, 'png', width, height)
    const thumbnail = await checked(clip.thumbnail, 'thumbnail', thumb(width), thumb(height))
    clips.push({ id, sourceId, page, order, rect: { x, y, width: w, height: h }, width, height, png, thumbnail })
    ids.add(id)
    used.add(sourceId)
  }
  if (used.size !== sources.size) throw new Error(text().unusedSource)
  return { sources: [...sources.values()], clips }
}

// 图片解码器可能容忍损坏的块或缺少结束标记，另验 PNG 自带的 CRC-32。
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0)
  return n
})

async function pngHash(blob: Blob, width: number, height: number) {
  const buffer = await blob.arrayBuffer()
  const view = new DataView(buffer)
  if (buffer.byteLength !== blob.size || view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a
    || view.getUint32(8) !== 13 || view.getUint32(12) !== 0x49484452 // IHDR
    || view.getUint32(16) !== width || view.getUint32(20) !== height) throw new Error()

  const bytes = new Uint8Array(buffer)
  let hasData = false
  for (let pos = 8; ; ) {
    const size = view.getUint32(pos)
    const type = view.getUint32(pos + 4)
    const end = pos + 8 + size
    if (end + 4 > blob.size || (pos > 8 && type === 0x49484452) || type === 0x6163544c) throw new Error()
    if (type === 0x49444154 && size) hasData = true // IDAT
    let crc = -1
    for (let i = pos + 4; i < end; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ bytes[i]) & 255]
    if ((~crc >>> 0) !== view.getUint32(end)) throw new Error()
    pos = end + 4
    if (type === 0x49454e44) { // IEND
      if (!hasData || size || pos !== blob.size) throw new Error()
      break
    }
  }
  const digest = await crypto.subtle.digest('SHA-256', buffer)
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
}

async function decodePng(blob: Blob, width: number, height: number) {
  const bitmap = await createImageBitmap(blob)
  try {
    if (bitmap.width !== width || bitmap.height !== height) throw new Error()
  } finally {
    bitmap.close()
  }
}

export async function encodeBackup(data: LibrarySnapshot): Promise<Blob> {
  if (!data.clips.length) throw new Error(text().emptyLibrary)
  const images: Blob[] = []
  const manifest = await convert(data, async (blob, width, height) => {
    if (!(blob instanceof Blob)) throw new Error()
    const sha256 = await pngHash(blob, width, height)
    await decodePng(blob, width, height)
    images.push(blob)
    return { size: blob.size, sha256 }
  })
  const bytes = new TextEncoder().encode(JSON.stringify(manifest))
  if (bytes.length > maxManifest) throw new Error(text().manifestTooLarge)
  const header = new Uint8Array(headerSize)
  const view = new DataView(header.buffer)
  header.set(signature)
  view.setUint32(8, version)
  view.setUint32(12, bytes.length)
  header.set(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), 16)
  return new Blob([header, bytes, ...images], { type: 'application/octet-stream' })
}

export async function decodeBackup(file: Blob): Promise<LibrarySnapshot> {
  const header = new Uint8Array(await file.slice(0, headerSize).arrayBuffer().catch(cause => {
    throw new Error(text().readFailed, { cause })
  }))
  if (header[0] === 0x50 && header[1] === 0x4b) {
    throw new Error(text().zipNotBackup)
  }
  if (header.length !== headerSize || !signature.every((b, i) => header[i] === b)) {
    throw new Error(text().invalidFile)
  }
  const view = new DataView(header.buffer)
  if (view.getUint32(8) !== version) throw new Error(text().unsupportedVersion)
  const length = view.getUint32(12)
  let offset = headerSize + length
  if (!length || length > maxManifest || offset >= file.size) throw new Error(text().invalidManifestSize)
  let manifest: Index<ImageRecord>
  try {
    const bytes = await file.slice(headerSize, offset).arrayBuffer()
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
    if (bytes.byteLength !== length || !digest.every((b, i) => header[16 + i] === b)) throw new Error()
    manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch (cause) {
    throw new Error(text().corruptManifest, { cause })
  }
  const data = await convert(manifest, async ({ size, sha256 }, width, height) => {
    if (offset + size > file.size || typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) throw new Error()
    const blob = file.slice(offset, offset + size, pngType)
    if (await pngHash(blob, width, height) !== sha256) throw new Error()
    await decodePng(blob, width, height)
    offset += size
    return blob
  })
  if (offset !== file.size) throw new Error(text().sizeMismatch)
  return data
}
