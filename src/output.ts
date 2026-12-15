import type { Clip, Output, ReadImage } from './contracts'

const padding = 16
const header = 52
const maxSide = 16_384
const maxPixels = 32_000_000 // 仅画布的 RGBA 像素约占 122 MiB
const imageAdvice = '请减少勾选数量，或导出原图 ZIP。'

function snapshot(clips: readonly Clip[]) {
  if (!clips.length) throw new Error('没有可输出的摘录。')
  if (clips.some(clip => clip.state === 'pending')) throw new Error('请等摘录生成后再试。')
  return [...clips]
}

function label(clip: Clip) {
  return `${clip.source.code} · PDF 第 ${clip.page} 页`
}

function dimensions(clips: Clip[]) {
  let width = 400
  let height = 0
  for (const clip of clips) {
    if (![clip.width, clip.height].every(n => Number.isSafeInteger(n) && n > 0)) {
      throw new Error(`${label(clip)} 的原图尺寸无效，请重新截取。`)
    }
    width = Math.max(width, clip.width + 2 * padding)
    height += header + 2 * padding + clip.height
  }
  if (height > maxSide || width > maxSide || width * height > maxPixels) {
    throw new Error(`长图尺寸超限。${imageAdvice}`)
  }
  return { width, height }
}

async function drawClip(ctx: CanvasRenderingContext2D, clip: Clip, read: ReadImage, top: number) {
  let bitmap: ImageBitmap | undefined
  try {
    bitmap = await createImageBitmap(await read(clip.id, 'png'))
    if (bitmap.width !== clip.width || bitmap.height !== clip.height) {
      throw new Error('原图尺寸与摘录记录不符。')
    }
    ctx.drawImage(bitmap, Math.floor((ctx.canvas.width - bitmap.width) / 2), top)
  } catch (cause) {
    throw new Error(`无法拼接 ${label(clip)} 的原图，请重新截取或导出原图 ZIP。`, { cause })
  } finally {
    bitmap?.close()
  }
}

async function compose(clips: Clip[], read: ReadImage, width: number, height: number) {
  const canvas = document.createElement('canvas')
  try {
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d', { alpha: false })
    if (!ctx) throw new Error(`无法创建长图。${imageAdvice}`)
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, width, height)
    ctx.font = '500 24px "Segoe UI", "Microsoft YaHei UI", sans-serif'
    ctx.textBaseline = 'middle'

    let y = 0
    for (const clip of clips) {
      ctx.fillStyle = '#eef8ff'
      ctx.fillRect(0, y, width, header)
      ctx.fillStyle = '#05206c'
      ctx.fillText(label(clip), padding, y + header / 2, width - 2 * padding)
      await drawClip(ctx, clip, read, y + header + padding)
      y += header + 2 * padding + clip.height
    }
    const png = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
    if (!png || ctx.isContextLost()) throw new Error(`生成长图失败。${imageAdvice}`)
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
  const batch = snapshot(clips)
  const { width, height } = dimensions(batch)
  const png = compose(batch, read, width, height)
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
      sections.push(`## ${index + 1}. ${label(clip)}\n\n![摘录 ${index + 1}](${path})`)
    }
    const list = Array.from(sources, ([code, name]) => `- ${code} ${filenameText(name)}`)
    const markdown = ['# PDF 摘录', '## 来源', list.join('\n'), ...sections].join('\n\n')
    add('Tidesnip.md', strToU8(markdown + '\n'))
    zip.end()
    download(new Blob(parts, { type: 'application/zip' }), 'Tidesnip.zip')
  } catch (cause) {
    throw new Error('无法导出 ZIP，请检查摘录是否可用，或减少勾选数量后重试。', { cause })
  }
}
