import type { Clip, Output, ReadImage } from './contracts'
import { messages } from './i18n'

const padding = 16
const header = 52
const maxSide = 16_384
const maxPixels = 32_000_000 // 仅画布的 RGBA 像素约占 122 MiB

const text = messages({
  noClips: '没有可输出的摘录。',
  waitPending: '请等摘录生成后再试。',
  clipLabel: (code: string, page: number) => `${code} · PDF 第 ${page} 页`,
  invalidSize: (label: string) => `${label} 的原图尺寸无效，请重新截取。`,
  tooLarge: '长图尺寸超限。请减少勾选数量，或导出原图 ZIP。',
  sizeMismatch: '原图尺寸与摘录记录不符。',
  composeClipFailed: (label: string) => `无法拼接 ${label} 的原图，请重新截取或导出原图 ZIP。`,
  createFailed: '无法创建长图。请减少勾选数量，或导出原图 ZIP。',
  encodeFailed: '生成长图失败。请减少勾选数量，或导出原图 ZIP。',
  mdTitle: '# PDF 摘录',
  mdSources: '## 来源',
  snipAlt: (n: number) => `摘录 ${n}`,
  zipFailed: '无法导出 ZIP，请检查摘录是否可用，或减少勾选数量后重试。',
}, {
  noClips: 'No snips to export.',
  waitPending: 'Wait for snips to finish generating before exporting.',
  clipLabel: (code: string, page: number) => `${code} · PDF p. ${page}`,
  invalidSize: (label: string) => `Invalid image size for ${label}. Snip it again.`,
  tooLarge: 'Long image is too large. Select fewer snips or export a ZIP instead.',
  sizeMismatch: 'Image dimensions do not match the saved snip.',
  composeClipFailed: (label: string) => `Could not include ${label} in the long image. Snip it again or export a ZIP.`,
  createFailed: 'Could not create the long image. Select fewer snips or export a ZIP instead.',
  encodeFailed: 'Could not generate the long image. Select fewer snips or export a ZIP instead.',
  mdTitle: '# PDF snips',
  mdSources: '## Sources',
  snipAlt: (n: number) => `Snip ${n}`,
  zipFailed: 'Could not export the ZIP. Check that the snips are available or select fewer snips and try again.',
})

function snapshot(clips: readonly Clip[]) {
  if (!clips.length) throw new Error(text().noClips)
  if (clips.some(clip => clip.state === 'pending')) throw new Error(text().waitPending)
  return [...clips]
}

function label(clip: Clip, bundle = text()) {
  return bundle.clipLabel(clip.source.code, clip.page)
}

function dimensions(clips: Clip[]) {
  let width = 400
  let height = 0
  for (const clip of clips) {
    if (![clip.width, clip.height].every(n => Number.isSafeInteger(n) && n > 0)) {
      throw new Error(text().invalidSize(label(clip)))
    }
    width = Math.max(width, clip.width + 2 * padding)
    height += header + 2 * padding + clip.height
  }
  if (height > maxSide || width > maxSide || width * height > maxPixels) {
    throw new Error(text().tooLarge)
  }
  return { width, height }
}

async function drawClip(ctx: CanvasRenderingContext2D, clip: Clip, read: ReadImage, top: number) {
  let bitmap: ImageBitmap | undefined
  try {
    bitmap = await createImageBitmap(await read(clip.id, 'png'))
    if (bitmap.width !== clip.width || bitmap.height !== clip.height) {
      throw new Error(text().sizeMismatch)
    }
    ctx.drawImage(bitmap, Math.floor((ctx.canvas.width - bitmap.width) / 2), top)
  } catch (cause) {
    throw new Error(text().composeClipFailed(label(clip)), { cause })
  } finally {
    bitmap?.close()
  }
}

async function compose(clips: Clip[], read: ReadImage, width: number, height: number, bundle: ReturnType<typeof text>) {
  const canvas = document.createElement('canvas')
  try {
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d', { alpha: false })
    if (!ctx) throw new Error(text().createFailed)
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, width, height)
    ctx.font = '500 24px "Segoe UI", "Microsoft YaHei UI", sans-serif'
    ctx.textBaseline = 'middle'

    let y = 0
    for (const clip of clips) {
      ctx.fillStyle = '#eef8ff'
      ctx.fillRect(0, y, width, header)
      ctx.fillStyle = '#05206c'
      ctx.fillText(label(clip, bundle), padding, y + header / 2, width - 2 * padding)
      await drawClip(ctx, clip, read, y + header + padding)
      y += header + 2 * padding + clip.height
    }
    const png = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
    if (!png || ctx.isContextLost()) throw new Error(text().encodeFailed)
    return png
  } finally {
    canvas.width = canvas.height = 0
  }
}

async function writeClipboard(png: Promise<Blob>) {
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
    return true
  } catch {
    return false
  }
}

export const copyLongImage: Output['copyLongImage'] = async (clips, read) => {
  const bundle = text()
  const batch = snapshot(clips)
  const { width, height } = dimensions(batch)
  const png = compose(batch, read, width, height, bundle)
  // 点击时就申请写入，避免长图生成耗尽用户操作的有效期。
  const [blob, copied] = await Promise.all([png, writeClipboard(png)])
  return copied ? null : blob
}

export const download: Output['download'] = (blob, filename) => {
  const link = document.createElement('a')
  const url = URL.createObjectURL(blob)
  try {
    link.href = url
    link.download = filename
    link.click()
  } finally {
    // 让浏览器先接管下载。
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}

function filenameText(name: string) {
  const text = name.replace(/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/gu, ' ')
  // Markdown 行内代码的定界符要比文件名中最长的连续反引号更长。
  const fence = '`'.repeat(1 + Math.max(0, ...(text.match(/`+/g) ?? []).map(run => run.length)))
  return `${fence} ${text} ${fence}`
}

export const exportZip: Output['exportZip'] = async (clips, read) => {
  const bundle = text()
  const batch = snapshot(clips)
  try {
    const { Zip, ZipPassThrough, strToU8 } = await import('fflate')
    const parts: Blob[] = []
    const zip = new Zip((error, chunk) => {
      if (error) throw error
      parts.push(new Blob([chunk]))
    })
    // PNG 已压缩。逐张写入，避免同时把所有原图读进 JS 内存。
    function add(path: string, data: Uint8Array) {
      const entry = new ZipPassThrough(path)
      zip.add(entry)
      entry.push(data, true)
    }

    const sources = new Map<string, string>()
    const sections: string[] = []
    for (const [index, clip] of batch.entries()) {
      const path = `images/${String(index + 1).padStart(4, '0')}.png`
      const png = await read(clip.id, 'png')
      add(path, new Uint8Array(await png.arrayBuffer()))
      sources.set(clip.source.code, clip.source.name)
      sections.push(`## ${index + 1}. ${label(clip, bundle)}\n\n![${bundle.snipAlt(index + 1)}](${path})`)
    }
    const list = Array.from(sources, ([code, name]) => `- ${code} ${filenameText(name)}`)
    const markdown = [bundle.mdTitle, bundle.mdSources, list.join('\n'), ...sections].join('\n\n')
    add('Tidesnip.md', strToU8(markdown + '\n'))
    zip.end()
    download(new Blob(parts, { type: 'application/zip' }), 'Tidesnip.zip')
  } catch (cause) {
    throw new Error(text().zipFailed, { cause })
  }
}
