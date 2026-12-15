import {
  getDocument, GlobalWorkerOptions, InvalidPDFException, PasswordException, PDFDataRangeTransport, PDFWorker,
} from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

GlobalWorkerOptions.workerSrc = workerUrl

// One worker for the whole session. Closing a document leaves it running.
let shared: PDFWorker | undefined

export function warmWorker() {
  if (!shared || shared.destroyed) {
    const worker = shared = new PDFWorker()
    worker.promise.catch(() => {
      worker.destroy()
      if (shared === worker) shared = undefined
    })
  }
  return shared
}

const sampleSize = 64 * 1024
// A flat page tree can request thousands of scattered page dictionaries.
// PDF.js groups adjacent ranges when reading the actual scan images.
const chunk = 4096
const unreadable = '无法继续读取本地文件，请检查文件是否已移动或修改，然后重新打开。'

async function identify(file: File) {
  if (!(file instanceof File) || !file.size) throw new Error('请选择非空的本地 PDF 文件。')

  // Skip bytes already covered by the previous sample, including for tiny PDFs.
  const reads: Promise<ArrayBuffer>[] = []
  let covered = 0
  for (const start of [0, Math.floor((file.size - sampleSize) / 2), file.size - sampleSize]) {
    const begin = Math.max(covered, start)
    const end = Math.min(file.size, start + sampleSize)
    if (begin < end) {
      reads.push(file.slice(begin, end).arrayBuffer())
      covered = end
    }
  }
  const samples = await Promise.all(reads).catch(() => { throw new Error(unreadable) })
  const initial = new Uint8Array(samples[0])
  if (!new TextDecoder().decode(initial.subarray(0, 1024)).includes('%PDF-')) {
    throw new Error('未找到 PDF 文件头，请检查文件格式。')
  }

  const bytes = new Uint8Array(8 + samples.reduce((n, sample) => n + sample.byteLength, 0))
  new DataView(bytes.buffer).setBigUint64(0, BigInt(file.size))
  let offset = 8
  for (const sample of samples) {
    bytes.set(new Uint8Array(sample), offset)
    offset += sample.byteLength
  }
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  const fingerprint = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
  return { initial, fingerprint }
}

class FileRanges extends PDFDataRangeTransport {
  private file?: File
  private fail: () => void

  constructor(file: File, initial: Uint8Array, fail: () => void) {
    super(file.size, initial, true)
    this.file = file
    this.fail = fail
  }

  override async requestDataRange(begin: number, end: number) {
    if (!this.file) return
    try {
      const bytes = await this.file.slice(begin, end).arrayBuffer()
      if (bytes.byteLength !== end - begin) throw new Error(unreadable)
      if (this.file) this.onDataRange(begin, new Uint8Array(bytes))
    } catch {
      if (this.file) this.fail()
    }
  }

  override abort() { this.file = undefined }
}

export async function openPdf(file: File, report: (message: string) => void) {
  const { initial, fingerprint } = await identify(file)
  const failed = Promise.withResolvers<never>()
  let ready = false
  const range = new FileRanges(file, initial, () => {
    range.abort()
    if (ready) report(unreadable)
    else failed.reject(new Error(unreadable))
  })
  const task = getDocument({
    worker: warmWorker(), range, rangeChunkSize: chunk, disableStream: true, disableAutoFetch: true,
    enableXfa: false, useSystemFonts: true,
    cMapUrl: '/pdfjs/cmaps/', standardFontDataUrl: '/pdfjs/standard_fonts/',
    wasmUrl: '/pdfjs/wasm/', iccUrl: '/pdfjs/iccs/',
  })
  function close() {
    range.abort()
    return task.destroy()
  }
  try {
    const pdf = await Promise.race([task.promise, failed.promise])
    const first = await Promise.race([pdf.getPage(1), failed.promise])
    ready = true
    return { pdf, first, fingerprint, close }
  } catch (error) {
    await close()
    if (error instanceof PasswordException) throw new Error('这份 PDF 需要密码，请打开未加密的副本。')
    if (error instanceof InvalidPDFException) throw new Error('PDF 文件无效或已损坏，请换一份文件。')
    if (error instanceof Error && error.message === unreadable) throw error
    throw new Error('PDF 打开失败，请检查文件是否完整，或刷新页面后重试。')
  }
}
