import type { Clip, Reader, Source } from './contracts'
import { openLibrary } from './library'
import { copyLongImage, download, exportZip } from './output'
import { cardList, el, notice, returnHint, showBook } from './view'
import { libraryTools } from './beta'
import { startOffline } from './offline'
import { fetchSample, otherSample, sampleByName, samples, type Sample } from './samples'

const scroller = el<HTMLElement>('reader')
const tools = el<HTMLDialogElement>('library-tools')
const picker = el<HTMLInputElement>('file')
const pageBox = el<HTMLInputElement>('page')
const sampleFiles = new WeakMap<File, Sample>()
const fetchingSampleNotice = '正在取回示例 PDF…'
const sampleFetchError = '无法取回示例 PDF，请检查网络后重试'
let book: { reader: Reader; source: Source; sample?: Sample } | undefined
let target: Clip | undefined
let reopening = 0
let fetchingNoticeTicket = 0
let readerModule: Promise<typeof import('./reader')> | undefined
let changing = false
let capturing = false
let exporting = false
let page = 1
let editingPage = false
let zoom = 100

const library = await openLibrary(update, notice)
startOffline(libraryTools(library, {
  busy: () => changing || exporting,
  hasBook: () => !!book,
  async backup() {
    const data = await library.snapshot()
    const { encodeBackup } = await import('./backup')
    const file = await encodeBackup(data)
    download(file, `Tidesnip-${new Date().toISOString().slice(0, 10)}.tidesnip`)
    return data.clips.length
  },
  async restore(file) {
    const { decodeBackup } = await import('./backup')
    const data = await decodeBackup(file)
    await library.importSnapshot(data)
    notice()
    return data.clips.length
  },
}))
const renderCards = cardList(library, {
  jump(clip) {
    if (changing) return
    if (clip.source.id === book?.source.id) {
      ++reopening
      clearFetchNotice()
      setTarget()
      book.reader.goTo(clip.page, clip.rect)
      return
    }
    const handle = library.handleFor(clip.source.id)
    if (handle) {
      clearFetchNotice()
      setTarget(clip, true)
      void reopen(clip, handle)
      return
    }
    const sample = sampleByName(clip.source.name)
    if (sample) {
      void reopenSample(clip, sample)
      return
    }
    ++reopening
    clearFetchNotice()
    setTarget(clip)
  },
  async save(clip, png) {
    try {
      download(png ?? await library.read(clip.id, 'png'), `${clip.source.code}-p${clip.page}-${clip.order}.png`)
    } catch { notice('无法读取原图，请检查本地存储') }
  },
})

function setTarget(clip?: Clip, remembered = false) {
  target = clip
  returnHint(clip, remembered)
}

// Permission must be requested while this click still counts as user activation.
async function reopen(clip: Clip, handle: FileSystemFileHandle) {
  const ticket = ++reopening
  const stale = () => ticket !== reopening || target !== clip || tools.open
  warm()
  let reason: string
  try {
    let state = await handle.queryPermission?.({ mode: 'read' })
    if (state !== 'granted' && !stale()) state = await handle.requestPermission?.({ mode: 'read' })
    if (stale()) return
    if (state === 'granted') {
      const file = await handle.getFile()
      if (stale()) return
      await changeBook(file, handle)
      // The file no longer matches. Fall back to asking for the original.
      if (target === clip) setTarget(clip)
      return
    }
    reason = '没有获得读取权限，可点「选择原件」或拖入原文件'
  } catch (cause) {
    const name = cause instanceof DOMException ? cause.name : ''
    if (name === 'NotFoundError') {
      library.forget(clip.source.id)
      reason = '没找到原文件，可能已移动或改名，请手动拖入'
    } else if (name === 'NotAllowedError' || name === 'SecurityError') {
      reason = '没有获得读取权限，可点「选择原件」或拖入原文件'
    } else {
      reason = '无法读取原文件，请手动拖入'
    }
  }
  if (stale()) return
  setTarget(clip)
  notice(reason)
}

function clearFetchNotice(ticket?: number) {
  if (!fetchingNoticeTicket || (ticket !== undefined && fetchingNoticeTicket !== ticket)) return
  fetchingNoticeTicket = 0
  const status = el<HTMLElement>('status')
  if (!status.hidden && status.querySelector('span')?.textContent === fetchingSampleNotice) notice()
}

async function reopenSample(clip: Clip, sample: Sample) {
  const ticket = ++reopening
  clearFetchNotice()
  setTarget()
  warm()
  const stale = () => ticket !== reopening || !library.clips.includes(clip) || tools.open || changing
  let file: File
  const slow = window.setTimeout(() => {
    if (stale()) return
    fetchingNoticeTicket = ticket
    notice(fetchingSampleNotice, undefined, true)
  }, 400)
  try {
    file = await fetchSample(sample)
  } catch {
    if (stale()) return clearFetchNotice(ticket)
    fetchingNoticeTicket = 0
    setTarget(clip)
    notice(sampleFetchError)
    return
  } finally {
    window.clearTimeout(slow)
  }
  if (stale()) return clearFetchNotice(ticket)
  fetchingNoticeTicket = 0
  sampleFiles.set(file, sample)
  target = clip
  await changeBook(file)
  // The fetched sample no longer matches (e.g. a local file with the same name).
  if (target === clip) setTarget(clip)
}

async function openSample(sample: Sample) {
  if (tools.open || changing) return
  const ticket = ++reopening
  clearFetchNotice()
  changing = true
  book?.reader.setCapture(false)
  warm()
  let file: File
  const slow = window.setTimeout(() => {
    if (tools.open) return
    fetchingNoticeTicket = ticket
    notice(fetchingSampleNotice, undefined, true)
  }, 400)
  try {
    file = await fetchSample(sample)
  } catch {
    fetchingNoticeTicket = 0
    notice(sampleFetchError)
    return
  } finally {
    window.clearTimeout(slow)
    changing = false
    book?.reader.setCapture(capturing)
  }
  if (tools.open) return clearFetchNotice(ticket)
  fetchingNoticeTicket = 0
  sampleFiles.set(file, sample)
  await changeBook(file)
}

function loadReader() {
  readerModule ??= import('./reader').then(module => {
    module.warmWorker()
    return module
  }, cause => {
    readerModule = undefined
    throw cause
  })
  return readerModule
}

function warm() {
  loadReader().catch(() => {})
}

function update() {
  if (target && !library.clips.includes(target)) setTarget()
  renderCards(book?.source)
  el('export').disabled = el('copy').disabled = exporting || !library.selected.length
  el('all').disabled ||= exporting
}
update()

function position(number: number, percent: number) {
  page = number
  zoom = percent
  if (!editingPage) pageBox.value = String(page)
  el('prev').disabled = page <= 1
  el('next').disabled = page >= (book?.source.pages ?? 1)
  el('zoom').textContent = `${zoom}%`
  el('minus').disabled = zoom <= 25
  el('plus').disabled = zoom >= 400
}

function captureMode(on: boolean) {
  capturing = on
  book?.reader.setCapture(on)
  el('snip').setAttribute('aria-pressed', String(on))
  el('snip').querySelector('kbd')!.textContent = on ? 'Esc' : 'S'
}

function forgetBook() {
  book = undefined
  captureMode(false)
  showBook()
  update()
}

type PendingHandle = FileSystemFileHandle | Promise<FileSystemFileHandle | undefined>

async function changeBook(file?: File, handle?: PendingHandle) {
  if (tools.open) return
  if (changing) return notice('正在切换文件，请稍候')
  if (file && /\.pptx?$/i.test(file.name)) return notice('请先在 PowerPoint 中导出 PDF，再拖入这里')
  if (file && !/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
    return notice('请选择 PDF 文件')
  }
  ++reopening
  clearFetchNotice()
  changing = true
  book?.reader.setCapture(false)
  let candidate: Reader | undefined
  const slow = window.setTimeout(() => notice(file ? '正在打开 PDF…' : '正在关闭文档…', undefined, true), 400)
  // Load the reader while pending clips finish saving.
  const loading = file && loadReader()
  loading?.catch(() => {})
  try {
    await library.settle()
    if (!file || !loading) {
      await book?.reader.destroy()
      forgetBook()
      notice()
      return
    }
    const { openReader } = await loading
    const reader = candidate = await openReader(file, {
      position,
      capture(location, render) {
        if (book && !changing && !tools.open) library.capture(book.source, location, render)
      },
      error(message) {
        if (book?.reader === reader && !scroller.firstElementChild) forgetBook()
        notice(message)
      },
    })
    const { fingerprint, size, pages } = reader.identity
    const wanted = target?.source
    if (wanted && (wanted.fingerprint !== fingerprint || wanted.size !== size || wanted.pages !== pages)) {
      throw new Error('与摘录来源不符，请拖入原文件，或取消回跳再换书')
    }
    const source = library.sourceFor(reader.identity)
    if (wanted && wanted.id !== source.id) throw new Error('无法唯一匹配摘录来源，请检查原文件')
    const located = await handle
    await book?.reader.destroy()
    const sample = sampleFiles.get(file)
    book = { reader, source, sample }
    if (located) library.remember(source, located)
    editingPage = false
    showBook(source, sample ? otherSample(sample).name : undefined)
    reader.mount(scroller)
    candidate = undefined
    if (target) reader.goTo(target.page, target.rect)
    setTarget()
    update()
    notice()
  } catch (cause) {
    if (candidate) await candidate.destroy().catch(() => {})
    notice(cause instanceof Error ? cause.message : '无法打开文件，请重试')
  } finally {
    window.clearTimeout(slow)
    changing = false
    book?.reader.setCapture(capturing)
  }
}

function choose(files: FileList | null, handle?: PendingHandle) {
  if (!files?.length) return notice('已取消选择，原有摘录仍在')
  if (files.length !== 1) return notice('一次只能打开一份 PDF')
  void changeBook(files[0], handle)
}
picker.onchange = () => {
  choose(picker.files)
  picker.value = ''
}
picker.oncancel = () => choose(null)

// Prefer the file picker that returns a handle. Fall back to the plain input.
async function pick() {
  warm()
  if (!window.showOpenFilePicker) return picker.click()
  let handle: FileSystemFileHandle | undefined
  try {
    [handle] = await window.showOpenFilePicker({
      types: [{ description: 'PDF', accept: { 'application/pdf': ['.pdf'] } }],
      excludeAcceptAllOption: true,
    })
  } catch (cause) {
    if (cause instanceof DOMException && cause.name === 'AbortError') return choose(null)
    return picker.click()
  }
  if (!handle) return choose(null)
  let file: File
  try {
    file = await handle.getFile()
  } catch {
    return notice('无法读取所选文件，请重试或拖入')
  }
  void changeBook(file, handle)
}
for (const id of ['open', 'replace', 'locate']) {
  el(id).onclick = () => void pick()
  el(id).onpointerenter = warm
}
const trySample = el('try-sample')
trySample.onclick = () => void openSample(samples[0])
trySample.onpointerenter = warm
el('sample-switch').onclick = () => {
  if (book?.sample) void openSample(otherSample(book.sample))
}
el('cancel').onclick = () => { ++reopening; fetchingNoticeTicket = 0; setTarget(); notice() }
el('close').onclick = () => changeBook()
document.ondragover = event => {
  event.preventDefault()
  if (tools.open) return
  if (event.dataTransfer?.types.includes('Files')) {
    warm()
    event.dataTransfer.dropEffect = 'copy'
    el('drop-hint').hidden = false
  }
}
document.ondragleave = event => { if (!event.relatedTarget) el('drop-hint').hidden = true }
document.ondrop = event => {
  event.preventDefault()
  el('drop-hint').hidden = true
  if (tools.open) return
  const transfer = event.dataTransfer
  if (!transfer?.files.length) return
  const items = [...transfer.items].filter(item => item.kind === 'file')
  // The handle is only available synchronously inside the drop event.
  choose(transfer.files, items.length === 1 ? fileHandle(items[0]) : undefined)
}

function fileHandle(item: DataTransferItem) {
  return item.getAsFileSystemHandle?.().then(
    handle => handle?.kind === 'file' ? handle as FileSystemFileHandle : undefined,
    () => undefined,
  )
}

el('prev').onclick = () => book?.reader.goTo(page - 1)
el('next').onclick = () => book?.reader.goTo(page + 1)
el('minus').onclick = () => book?.reader.zoomTo(zoom - 25)
el('plus').onclick = () => book?.reader.zoomTo(zoom + 25)
el('zoom').onclick = () => book?.reader.zoomTo(100)
pageBox.onfocus = () => pageBox.select()
pageBox.oninput = () => { editingPage = true }
pageBox.onkeydown = event => {
  if (event.key === 'Enter') pageBox.blur()
  if (event.key === 'Escape') {
    pageBox.value = String(page)
    pageBox.blur()
  }
}
pageBox.onblur = () => {
  if (!editingPage) return
  editingPage = false
  const n = Number(pageBox.value)
  if (!book || !Number.isInteger(n) || n < 1 || n > book.source.pages) {
    pageBox.value = String(page)
    if (book) notice(`请输入 1 到 ${book.source.pages} 之间的页码`)
  } else {
    pageBox.value = String(n)
    if (n !== page) book.reader.goTo(n)
  }
}

// The status button restores only its own deletion, even after later captures.
function remove() {
  const removal = library.removeSelected()
  if (removal) notice(`已删除 ${removal.count} 张`, { label: '撤销', run: removal.restore })
}

function undo() {
  if (!library.canUndo) return
  library.undo()
  notice()
}

el('snip').onclick = () => captureMode(!capturing)
el('undo').onclick = undo
el('remove').onclick = remove
el('clear').onclick = () => library.clearSelection()
if (/Mac/.test(navigator.platform)) el('undo').title = '撤销上一步 (⌘Z)'
document.addEventListener('keydown', event => {
  if (event.isComposing || event.altKey || event.defaultPrevented || tools.open ||
    el<HTMLDialogElement>('preview').open ||
    (event.target instanceof Element && event.target.closest('input:not([type=checkbox]),textarea,select,[contenteditable]'))) return
  if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === 'z' && library.canUndo) {
    event.preventDefault()
    if (!event.repeat) undo()
  } else if (event.key === 'Delete' && !event.ctrlKey && !event.metaKey && !event.shiftKey && library.selected.length) {
    event.preventDefault()
    if (!event.repeat) remove()
  } else if (book && !event.ctrlKey && !event.metaKey && !changing) {
    if (event.key.toLowerCase() === 's') captureMode(true)
    if (event.key === 'Escape') captureMode(false)
  }
})

async function output(kind: 'copy' | 'export' | 'all') {
  if (exporting) return
  exporting = true
  const source = book?.source
  update()
  try {
    if (kind === 'all') await library.settle()
    const clips = kind === 'all' && source ? library.forSource(source.id) : library.selected
    if (kind === 'copy') {
      const png = await copyLongImage(clips, library.read)
      if (png) {
        notice('剪贴板写入失败，可下载同一张长图', {
          label: '下载 PNG', run: () => download(png, 'Tidesnip.png'),
        })
      } else notice(`已复制 ${clips.length} 张摘录，可一次粘贴`)
    } else {
      await exportZip(clips, library.read)
      notice(`已生成 ZIP，含 Markdown 和 ${clips.length} 张原图`)
    }
  } catch (cause) {
    notice(cause instanceof Error ? cause.message : '输出失败，请减少勾选数量后重试')
  } finally {
    exporting = false
    update()
  }
}
for (const kind of ['copy', 'export', 'all'] as const) el(kind).onclick = () => output(kind)
