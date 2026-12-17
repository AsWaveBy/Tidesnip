import { messages, onLang } from './i18n' // First: sets the interface language before anything renders.
import type { Clip, Reader, Source } from './contracts'
import { openLibrary } from './library'
import { copyLongImage, download, exportZip, renderLongImage, safeFilename, shortBookTitle } from './output'
import { cardList, el, notice, returnHint, showBook } from './view'
import { libraryTools } from './beta'
import { startOffline } from './offline'
import { fetchSample, otherSample, sampleByName, samples, type Sample } from './samples'

const scroller = el<HTMLElement>('reader')
const tools = el<HTMLDialogElement>('library-tools')
const preview = el<HTMLDialogElement>('preview')
const confirmDelete = el<HTMLDialogElement>('confirm-delete')
const tocButton = el('toc')
const tocMenu = el<HTMLElement>('toc-menu')
const picker = el<HTMLInputElement>('file')
const pageBox = el<HTMLInputElement>('page')
const sampleFiles = new WeakMap<File, Sample>()
const fetchingNoticeTag = 'fetching-sample'
const sampleGuideNoticeTag = 'sample-guide'
const sessionKey = 'tidesnip-session'

interface SessionBook {
  sourceId: string
  sourceName: string
  page: number
  zoom: number
}
interface SessionData {
  sourceId?: string
  sourceName?: string
  page?: number
  zoom?: number
  selection?: string[]
}

const text = messages({
  fetchingSample: '正在取回示例 PDF…',
  sampleFetchError: '无法取回示例 PDF，请检查网络后重试',
  sampleGuideFirst: '已开启框选：在页面上拖动截取，再点右上角「换另一份示例」可跨文件拼图',
  sampleGuideSecond: '已开启框选：截取后在左栏勾选多张摘录，即可复制或下载长图',
  readImageFailed: '无法读取原图，请检查本地存储',
  noReadPermission: '没有获得读取权限，可点「选择原件」或拖入原文件',
  originalNotFound: '没找到原文件，可能已移动或改名，请手动拖入',
  originalReadFailed: '无法读取原文件，请手动拖入',
  changingBook: '正在切换文件，请稍候',
  exportPptFirst: '请先在 PowerPoint 中导出 PDF，再拖入这里',
  choosePdf: '请选择 PDF 文件',
  openingPdf: '正在打开 PDF…',
  closingBook: '正在关闭文档…',
  sourceMismatch: '与摘录来源不符，请拖入原文件，或取消回跳再换书',
  sourceAmbiguous: '无法唯一匹配摘录来源，请检查原文件',
  openFileFailed: '无法打开文件，请重试',
  selectionCancelled: '已取消选择，原有摘录仍在',
  onePdfAtATime: '一次只能打开一份 PDF',
  pickedReadFailed: '无法读取所选文件，请重试或拖入',
  invalidPage: (max: number) => `请输入 1 到 ${max} 之间的页码`,
  removed: (count: number) => `已删除 ${count} 张`,
  confirmDeleteMessage: (count: number) => `将删除已选的 ${count} 张摘录。`,
  undo: '撤销',
  undoTitle: '撤销上一步 (Ctrl+Z)',
  undoTitleMac: '撤销上一步 (⌘Z)',
  undoTitlePending: (shortcut: string, count: number) => `撤销上一步 (${shortcut}) · 还有 ${count} 张已删摘录在关闭页面前可撤销`,
  redoTitle: '重做上一步 (Ctrl+Shift+Z / Ctrl+Y)',
  redoTitleMac: '重做上一步 (⌘⇧Z)',
  clipboardFailed: '剪贴板写入失败，可下载同一张长图',
  downloadPng: '下载 PNG',
  downloadedPng: (count: number) => `已下载含 ${count} 张摘录的长图 PNG`,
  copied: (count: number) => `已复制 ${count} 张摘录，可一次粘贴`,
  exportedZip: (count: number) => `已生成 ZIP，含 Markdown 和 ${count} 张原图`,
  exportFailed: '输出失败，请减少勾选数量后重试',
  resumeReading: (title: string, page: number) => `继续上次阅读：${title}（第 ${page} 页）`,
  resumePickOriginal: (name: string, page: number) => `选择或拖入「${name}」即可回到第 ${page} 页`,
  resumeNoPermission: (name: string, page: number) => `没有获得「${name}」的读取权限，可重新选择或拖入原件回到第 ${page} 页`,
  resumeNotFound: (name: string, page: number) => `没找到「${name}」，可能已移动或改名，请重新选择或拖入以回到第 ${page} 页`,
  resumeReadFailed: (name: string, page: number) => `无法读取「${name}」，请重新选择或拖入以回到第 ${page} 页`,
  chooseOriginal: '选择原件',
}, {
  fetchingSample: 'Loading sample PDF…',
  sampleFetchError: 'Could not load the sample PDF. Check your connection and try again.',
  sampleGuideFirst: 'Snip mode is on: drag on a page to snip, then click "Switch sample" to combine across PDFs.',
  sampleGuideSecond: 'Snip mode is on: after snipping, check multiple snips in the sidebar to copy or download a long image.',
  readImageFailed: 'Could not read the full image. Check local storage.',
  noReadPermission: 'Read access was not granted. Click "Choose original" or drag the file in.',
  originalNotFound: 'Original file not found. It may have been moved or renamed. Drag it in manually.',
  originalReadFailed: 'Could not read the original file. Drag it in manually.',
  changingBook: 'Switching files, please wait.',
  exportPptFirst: 'Export as PDF from PowerPoint first, then drag it here.',
  choosePdf: 'Choose a PDF file.',
  openingPdf: 'Opening PDF…',
  closingBook: 'Closing PDF…',
  sourceMismatch: 'This file does not match the snip\'s source. Drag the original file in, or click Cancel to open another PDF.',
  sourceAmbiguous: 'Could not uniquely match the snip\'s source. Check the original file.',
  openFileFailed: 'Could not open the file. Please try again.',
  selectionCancelled: 'Selection cancelled. Your existing snips are still here.',
  onePdfAtATime: 'Only one PDF can be opened at a time.',
  pickedReadFailed: 'Could not read the selected file. Try again or drag it in.',
  invalidPage: (max: number) => `Enter a page number between 1 and ${max}.`,
  removed: (count: number) => count === 1 ? 'Deleted 1 snip' : `Deleted ${count} snips`,
  confirmDeleteMessage: (count: number) => `Delete ${count} selected snips?`,
  undo: 'Undo',
  undoTitle: 'Undo last action (Ctrl+Z)',
  undoTitleMac: 'Undo last action (⌘Z)',
  undoTitlePending: (shortcut: string, count: number) => `Undo last action (${shortcut}) · ${count} deleted ${count === 1 ? 'snip' : 'snips'} recoverable until you close this page`,
  redoTitle: 'Redo last action (Ctrl+Shift+Z / Ctrl+Y)',
  redoTitleMac: 'Redo last action (⌘⇧Z)',
  clipboardFailed: 'Clipboard write failed. Download the same long image instead.',
  downloadPng: 'Download PNG',
  downloadedPng: (count: number) => count === 1 ? 'Downloaded long image PNG with 1 snip.' : `Downloaded long image PNG with ${count} snips.`,
  copied: (count: number) => count === 1 ? 'Copied 1 snip. Ready to paste.' : `Copied ${count} snips. Ready to paste.`,
  exportedZip: (count: number) => count === 1 ? 'ZIP ready with Markdown and 1 full image.' : `ZIP ready with Markdown and ${count} full images.`,
  exportFailed: 'Export failed. Select fewer snips and try again.',
  resumeReading: (title: string, page: number) => `Continue reading: ${title} (p. ${page})`,
  resumePickOriginal: (name: string, page: number) => `Choose or drag "${name}" to resume at page ${page}.`,
  resumeNoPermission: (name: string, page: number) => `Read access to "${name}" was not granted. Choose or drag the file to resume at page ${page}.`,
  resumeNotFound: (name: string, page: number) => `"${name}" was not found. Choose or drag it manually to resume at page ${page}.`,
  resumeReadFailed: (name: string, page: number) => `Could not read "${name}". Choose or drag it manually to resume at page ${page}.`,
  chooseOriginal: 'Choose original',
})

function readSession(): SessionData {
  try {
    const raw = localStorage.getItem(sessionKey)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return {}
    const record = parsed as Record<string, unknown>
    const data: SessionData = {}
    if (
      typeof record.sourceId === 'string' && record.sourceId
      && typeof record.sourceName === 'string' && record.sourceName
      && typeof record.page === 'number' && Number.isSafeInteger(record.page) && record.page >= 1
      && typeof record.zoom === 'number' && Number.isFinite(record.zoom) && record.zoom >= 25 && record.zoom <= 400
    ) {
      data.sourceId = record.sourceId
      data.sourceName = record.sourceName
      data.page = record.page
      data.zoom = Math.round(record.zoom)
    }
    if (Array.isArray(record.selection)) {
      data.selection = record.selection.filter((id): id is string => typeof id === 'string' && id.length > 0)
    }
    return data
  } catch {
    return {}
  }
}

const session: SessionData = readSession()
let sessionTimer = 0
let sessionDirty = false
let sessionReady = false
let pendingResume: SessionBook | undefined
let settlingResumePage: number | undefined
let settlingResumeTimer = 0

let book: { reader: Reader; source: Source; sample?: Sample } | undefined
let target: Clip | undefined
let reopening = 0
let outlineTicket = 0
let fetchingNoticeTicket = 0
let activeSampleGuide: Sample | undefined
let confirmDeleteCount = 0
let readerModule: Promise<typeof import('./reader')> | undefined
let changing = false
let capturing = false
let exporting = false
let page = 1
let editingPage = false
let zoom = 100

function hasOpenDialog() {
  return tools.open || preview.open || confirmDelete.open
}

function getSavedBook(): SessionBook | undefined {
  if (!session.sourceId || !session.sourceName || !session.page || !session.zoom) return undefined
  return {
    sourceId: session.sourceId,
    sourceName: session.sourceName,
    page: session.page,
    zoom: session.zoom,
  }
}

function writeSessionNow() {
  window.clearTimeout(sessionTimer)
  sessionTimer = 0
  sessionDirty = false
  try {
    localStorage.setItem(sessionKey, JSON.stringify(session))
  } catch {
    /* Ignore storage failures in private browsing or restricted contexts. */
  }
}

function scheduleSessionSave(delay = 400) {
  sessionDirty = true
  if (sessionTimer) return
  sessionTimer = window.setTimeout(writeSessionNow, delay)
}

function flushSession() {
  if (sessionDirty || sessionTimer) writeSessionNow()
}

function clearResumeSettle() {
  settlingResumePage = undefined
  window.clearTimeout(settlingResumeTimer)
  settlingResumeTimer = 0
}

function startResumeSettle(targetPage: number) {
  clearResumeSettle()
  settlingResumePage = targetPage
  settlingResumeTimer = window.setTimeout(clearResumeSettle, 2000)
}

function recordBookSession(source: Source, nextPage: number, nextZoom: number, immediate = false) {
  const clampedZoom = Math.max(25, Math.min(400, Math.round(nextZoom)))
  const clampedPage = Math.max(1, Math.min(source.pages, Math.round(nextPage)))
  const unchanged = session.sourceId === source.id
    && session.sourceName === source.name
    && session.page === clampedPage
    && session.zoom === clampedZoom
  session.sourceId = source.id
  session.sourceName = source.name
  session.page = clampedPage
  session.zoom = clampedZoom
  syncResumeButton()
  if (immediate) writeSessionNow()
  else if (!unchanged) scheduleSessionSave()
}

function syncResumeButton() {
  const button = el('resume-reading')
  const saved = getSavedBook()
  if (book || !saved) {
    button.hidden = true
    return
  }
  const shortTitle = shortBookTitle(saved.sourceName, 36) || saved.sourceName
  button.textContent = text().resumeReading(shortTitle, saved.page)
  button.title = text().resumeReading(saved.sourceName, saved.page)
  button.hidden = false
}

const narrowScreen = window.matchMedia('(max-width: 768px)')

function syncSidebarState() {
  if (narrowScreen.matches) {
    const open = document.body.classList.contains('drawer-open')
    el('toggle-sidebar').setAttribute('aria-expanded', String(open))
    el('sidebar-backdrop').hidden = !open
  } else {
    document.body.classList.remove('drawer-open')
    el('sidebar-backdrop').hidden = true
    const expanded = !document.body.classList.contains('sidebar-collapsed')
    el('toggle-sidebar').setAttribute('aria-expanded', String(expanded))
  }
}

function closeDrawer() {
  if (!document.body.classList.contains('drawer-open')) return
  document.body.classList.remove('drawer-open')
  syncSidebarState()
}

function positionToc() {
  if (tocMenu.hidden) return
  const mainRect = scroller.parentElement!.getBoundingClientRect()
  const btnRect = tocButton.getBoundingClientRect()
  const maxWidth = Math.max(180, Math.min(340, mainRect.width - 16))
  const top = Math.max(8, btnRect.bottom - mainRect.top + 6)
  const left = Math.max(8, Math.min(btnRect.left - mainRect.left, mainRect.width - maxWidth - 8))
  tocMenu.style.top = `${Math.round(top)}px`
  tocMenu.style.left = `${Math.round(left)}px`
  tocMenu.style.width = `${Math.round(maxWidth)}px`
}

function closeToc(returnFocus = false) {
  if (tocMenu.hidden) return
  tocMenu.hidden = true
  tocButton.setAttribute('aria-expanded', 'false')
  if (returnFocus) tocButton.focus()
}

function openToc() {
  if (tocButton.hidden || !tocMenu.childElementCount) return
  tocMenu.hidden = false
  tocButton.setAttribute('aria-expanded', 'true')
  positionToc()
}

function clearToc() {
  outlineTicket++
  closeToc()
  tocButton.hidden = true
  tocMenu.replaceChildren()
}

function showSampleGuide(sample: Sample) {
  activeSampleGuide = sample
  const guide = sample === samples[0] ? text().sampleGuideFirst : text().sampleGuideSecond
  notice(guide, undefined, true)
  el<HTMLElement>('status').dataset.tag = sampleGuideNoticeTag
}

function clearSampleGuide() {
  activeSampleGuide = undefined
  const status = el<HTMLElement>('status')
  if (!status.hidden && status.dataset.tag === sampleGuideNoticeTag) notice()
}

function syncConfirmDeleteText() {
  el('confirm-delete-message').textContent = text().confirmDeleteMessage(confirmDeleteCount)
}

const isMac = /Mac/.test(navigator.platform)
function syncHistoryTitles() {
  const undoButton = el('undo')
  const pending = library.pendingDeletions
  undoButton.title = pending > 0
    ? text().undoTitlePending(isMac ? '⌘Z' : 'Ctrl+Z', pending)
    : isMac ? text().undoTitleMac : text().undoTitle
  el('redo').title = isMac ? text().redoTitleMac : text().redoTitle
}

const library = await openLibrary(update, notice)
const offlineUI = libraryTools(library, {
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
})
startOffline(offlineUI)

function syncSelectionSession() {
  if (!sessionReady || el('cards').dataset.dragging) return
  const next = library.selected.map(clip => clip.id)
  const prev = session.selection ?? []
  if (prev.length === next.length && prev.every((id, i) => id === next[i])) return
  session.selection = next
  writeSessionNow()
}

const renderCards = cardList(library, {
  jump(clip) {
    closeDrawer()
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
    } catch { notice(text().readImageFailed) }
  },
  dragEnd: syncSelectionSession,
})

function setTarget(clip?: Clip, remembered = false) {
  target = clip
  returnHint(clip, remembered)
}

// Permission must be requested while this click still counts as user activation.
async function reopen(clip: Clip, handle: FileSystemFileHandle) {
  const ticket = ++reopening
  const stale = () => ticket !== reopening || target !== clip || hasOpenDialog()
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
    reason = text().noReadPermission
  } catch (cause) {
    const name = cause instanceof DOMException ? cause.name : ''
    if (name === 'NotFoundError') {
      library.forget(clip.source.id)
      reason = text().originalNotFound
    } else if (name === 'NotAllowedError' || name === 'SecurityError') {
      reason = text().noReadPermission
    } else {
      reason = text().originalReadFailed
    }
  }
  if (stale()) return
  setTarget(clip)
  notice(reason)
}

async function resumeFromHandle(saved: SessionBook, handle: FileSystemFileHandle) {
  const ticket = ++reopening
  const stale = () => ticket !== reopening || hasOpenDialog() || changing
  warm()
  let reason: string
  try {
    let state = await handle.queryPermission?.({ mode: 'read' })
    if (state !== 'granted' && !stale()) state = await handle.requestPermission?.({ mode: 'read' })
    if (stale()) return
    if (state === 'granted') {
      const file = await handle.getFile()
      if (stale()) return
      pendingResume = saved
      await changeBook(file, handle)
      return
    }
    reason = text().resumeNoPermission(saved.sourceName, saved.page)
  } catch (cause) {
    const name = cause instanceof DOMException ? cause.name : ''
    if (name === 'NotFoundError') {
      library.forget(saved.sourceId)
      reason = text().resumeNotFound(saved.sourceName, saved.page)
    } else if (name === 'NotAllowedError' || name === 'SecurityError') {
      reason = text().resumeNoPermission(saved.sourceName, saved.page)
    } else {
      reason = text().resumeReadFailed(saved.sourceName, saved.page)
    }
  }
  if (stale()) return
  pendingResume = saved
  notice(reason, { label: text().chooseOriginal, run: () => void pick() })
}

function resumeLastReading() {
  if (hasOpenDialog() || changing) return
  const saved = getSavedBook()
  if (!saved) return
  const handle = library.handleFor(saved.sourceId)
  if (handle) return void resumeFromHandle(saved, handle)
  const sample = sampleByName(saved.sourceName)
  if (sample) {
    pendingResume = saved
    return void openSample(sample)
  }
  pendingResume = saved
  void pick()
}

function showFetchNotice(ticket: number) {
  fetchingNoticeTicket = ticket
  notice(text().fetchingSample, undefined, true)
  el<HTMLElement>('status').dataset.tag = fetchingNoticeTag
}

function clearFetchNotice(ticket?: number) {
  if (!fetchingNoticeTicket || (ticket !== undefined && fetchingNoticeTicket !== ticket)) return
  fetchingNoticeTicket = 0
  const status = el<HTMLElement>('status')
  if (!status.hidden && status.dataset.tag === fetchingNoticeTag) notice()
}

async function reopenSample(clip: Clip, sample: Sample) {
  const ticket = ++reopening
  clearFetchNotice()
  setTarget()
  warm()
  const stale = () => ticket !== reopening || !library.clips.includes(clip) || hasOpenDialog() || changing
  let file: File
  const slow = window.setTimeout(() => {
    if (stale()) return
    showFetchNotice(ticket)
  }, 400)
  try {
    file = await fetchSample(sample)
  } catch {
    if (stale()) return clearFetchNotice(ticket)
    fetchingNoticeTicket = 0
    setTarget(clip)
    notice(text().sampleFetchError)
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
  if (hasOpenDialog() || changing) return
  const ticket = ++reopening
  clearFetchNotice()
  changing = true
  book?.reader.setCapture(false)
  warm()
  let file: File
  const slow = window.setTimeout(() => {
    if (hasOpenDialog()) return
    showFetchNotice(ticket)
  }, 400)
  try {
    file = await fetchSample(sample)
  } catch {
    pendingResume = undefined
    fetchingNoticeTicket = 0
    notice(text().sampleFetchError)
    return
  } finally {
    window.clearTimeout(slow)
    changing = false
    book?.reader.setCapture(capturing)
  }
  if (hasOpenDialog()) return clearFetchNotice(ticket)
  fetchingNoticeTicket = 0
  sampleFiles.set(file, sample)
  await changeBook(file)
  if (book?.sample === sample && !hasOpenDialog()) {
    captureMode(true)
    showSampleGuide(sample)
  }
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
  const selectionDisabled = exporting || !library.selected.length
  el('copy').disabled = el('download-png').disabled = el('export').disabled = selectionDisabled
  el('all').disabled ||= exporting
  syncHistoryTitles()
  syncSelectionSession()
  offlineUI.refresh()
}

if (session.selection?.length) library.restoreSelection(session.selection)
sessionReady = true
update()
syncResumeButton()
syncSidebarState()

function position(number: number, percent: number) {
  page = number
  zoom = percent
  if (!editingPage) pageBox.value = String(page)
  el('prev').disabled = page <= 1
  el('next').disabled = page >= (book?.source.pages ?? 1)
  el('zoom').textContent = `${zoom}%`
  el('minus').disabled = zoom <= 25
  el('plus').disabled = zoom >= 400
  if (!book || changing) return
  if (settlingResumePage !== undefined) {
    if (number !== settlingResumePage) return
    clearResumeSettle()
  }
  recordBookSession(book.source, number, percent)
}

function syncCaptureUI() {
  const active = capturing && !!book
  el('snip').setAttribute('aria-pressed', String(active))
  el('snip').querySelector('kbd')!.textContent = active ? 'Esc' : 'S'
  el('capture-pill').hidden = !active
}

function captureMode(on: boolean) {
  capturing = on && !!book
  book?.reader.setCapture(capturing)
  syncCaptureUI()
}

function forgetBook() {
  clearResumeSettle()
  clearToc()
  activeSampleGuide = undefined
  book = undefined
  captureMode(false)
  showBook()
  syncResumeButton()
  update()
}

type PendingHandle = FileSystemFileHandle | Promise<FileSystemFileHandle | undefined>

async function changeBook(file?: File, handle?: PendingHandle) {
  if (hasOpenDialog()) return
  if (changing) return notice(text().changingBook)
  if (file && /\.pptx?$/i.test(file.name)) return notice(text().exportPptFirst)
  if (file && !/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
    return notice(text().choosePdf)
  }
  ++reopening
  clearFetchNotice()
  clearToc()
  activeSampleGuide = undefined
  if (book) recordBookSession(book.source, page, zoom, true)
  changing = true
  book?.reader.setCapture(false)
  let candidate: Reader | undefined
  const slow = window.setTimeout(() => notice(file ? text().openingPdf : text().closingBook, undefined, true), 400)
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
        if (book && !changing && !hasOpenDialog()) {
          clearSampleGuide()
          library.capture(book.source, location, render)
        }
      },
      error(message) {
        if (book?.reader === reader && !scroller.firstElementChild) forgetBook()
        notice(message)
      },
    })
    const { fingerprint, size, pages } = reader.identity
    const wanted = target?.source
    if (wanted && (wanted.fingerprint !== fingerprint || wanted.size !== size || wanted.pages !== pages)) {
      throw new Error(text().sourceMismatch)
    }
    const source = library.sourceFor(reader.identity)
    if (wanted && wanted.id !== source.id) throw new Error(text().sourceAmbiguous)
    const resumeCandidate = pendingResume ?? getSavedBook()
    const matchedResume = !target && resumeCandidate && (
      resumeCandidate.sourceId === source.id
      || (resumeCandidate.sourceName === source.name
        && !library.clips.some(clip => clip.source.id === resumeCandidate.sourceId))
    )
      ? resumeCandidate
      : undefined
    pendingResume = undefined
    const located = await handle
    await book?.reader.destroy()
    const sample = sampleFiles.get(file)
    book = { reader, source, sample }
    if (located) library.remember(source, located)
    editingPage = false
    clearResumeSettle()
    showBook(source, sample ? otherSample(sample).name : undefined)
    syncResumeButton()
    reader.mount(scroller)
    candidate = undefined
    let initialPage = page
    let initialZoom = zoom
    if (target) {
      if (target.page > 1) startResumeSettle(target.page)
      reader.goTo(target.page, target.rect)
      initialPage = target.page
    } else if (matchedResume) {
      const targetZoom = Math.max(25, Math.min(400, Math.round(matchedResume.zoom)))
      const targetPage = Math.max(1, Math.min(source.pages, Math.round(matchedResume.page)))
      if (targetZoom !== zoom) {
        reader.zoomTo(targetZoom)
        initialZoom = targetZoom
      }
      if (targetPage > 1) {
        startResumeSettle(targetPage)
        reader.goTo(targetPage)
        initialPage = targetPage
      }
    }
    recordBookSession(source, initialPage, initialZoom, true)
    setTarget()
    update()
    notice()
    const currentReader = reader
    const ticket = ++outlineTicket
    void reader.outline().then(items => {
      if (ticket !== outlineTicket || book?.reader !== currentReader || !items.length) return
      const fragment = document.createDocumentFragment()
      for (const item of items) {
        const button = document.createElement('button')
        button.type = 'button'
        button.className = 'toc-item'
        button.setAttribute('role', 'menuitem')
        button.style.setProperty('--level', String(item.level))
        button.textContent = item.title
        button.title = item.title
        button.onclick = () => {
          closeToc()
          void currentReader.goToOutline(item.id)
        }
        fragment.append(button)
      }
      tocMenu.replaceChildren(fragment)
      tocButton.hidden = false
    })
  } catch (cause) {
    if (candidate) await candidate.destroy().catch(() => {})
    notice(cause instanceof Error ? cause.message : text().openFileFailed)
  } finally {
    window.clearTimeout(slow)
    changing = false
    book?.reader.setCapture(capturing)
    syncCaptureUI()
  }
}

function choose(files: FileList | null, handle?: PendingHandle) {
  if (!files?.length) {
    if (pendingResume) {
      const saved = pendingResume
      return notice(text().resumePickOriginal(saved.sourceName, saved.page), {
        label: text().chooseOriginal,
        run: () => void pick(),
      })
    }
    return notice(text().selectionCancelled)
  }
  if (files.length !== 1) return notice(text().onePdfAtATime)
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
    return notice(text().pickedReadFailed)
  }
  void changeBook(file, handle)
}
for (const id of ['open', 'replace', 'locate']) {
  el(id).onclick = () => { pendingResume = undefined; void pick() }
  el(id).onpointerenter = warm
}
const trySample = el('try-sample')
trySample.onclick = () => void openSample(samples[0])
trySample.onpointerenter = warm
const resumeReading = el('resume-reading')
resumeReading.onclick = resumeLastReading
resumeReading.onpointerenter = warm
el('sample-switch').onclick = () => {
  if (book?.sample) void openSample(otherSample(book.sample))
}
el('cancel').onclick = () => { ++reopening; fetchingNoticeTicket = 0; setTarget(); notice() }
el('close').onclick = () => void changeBook()

el('toggle-sidebar').onclick = () => {
  closeToc()
  if (narrowScreen.matches) document.body.classList.toggle('drawer-open')
  else document.body.classList.toggle('sidebar-collapsed')
  syncSidebarState()
}
el('close-sidebar').onclick = () => {
  if (narrowScreen.matches) closeDrawer()
  else {
    document.body.classList.add('sidebar-collapsed')
    syncSidebarState()
  }
}
el('sidebar-backdrop').onclick = closeDrawer
narrowScreen.addEventListener('change', syncSidebarState)

tocButton.onclick = () => {
  if (tocMenu.hidden) openToc()
  else closeToc()
}
document.addEventListener('pointerdown', event => {
  if (tocMenu.hidden) return
  const node = event.target
  if (node instanceof Node && (tocMenu.contains(node) || tocButton.contains(node))) return
  closeToc()
})
window.addEventListener('resize', positionToc)

document.ondragover = event => {
  event.preventDefault()
  if (hasOpenDialog()) return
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
  if (hasOpenDialog()) return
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
el('fit-width').onclick = () => book?.reader.fitWidth()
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
    if (book) notice(text().invalidPage(book.source.pages))
  } else {
    pageBox.value = String(n)
    if (n !== page) book.reader.goTo(n)
  }
}

// The status button restores only its own deletion, even after later captures.
function performRemove() {
  const removal = library.removeSelected()
  if (removal) notice(text().removed(removal.count), { label: text().undo, run: removal.restore })
}

function remove() {
  const count = library.selected.filter(clip => clip.state !== 'pending').length
  if (!count) return
  if (count < 3) return performRemove()
  confirmDeleteCount = count
  syncConfirmDeleteText()
  if (!confirmDelete.open) confirmDelete.showModal()
}

el('confirm-delete-cancel').onclick = el('confirm-delete-close').onclick = () => confirmDelete.close()
el('confirm-delete-ok').onclick = () => {
  confirmDelete.close()
  performRemove()
}

function undo() {
  if (!library.canUndo) return
  library.undo()
  notice()
}

function redo() {
  if (!library.canRedo) return
  library.redo()
  notice()
}

el('snip').onclick = () => captureMode(!capturing)
el('exit-capture').onclick = () => captureMode(false)
el('undo').onclick = undo
el('redo').onclick = redo
el('remove').onclick = remove
el('clear').onclick = () => library.clearSelection()

onLang(() => {
  syncHistoryTitles()
  syncResumeButton()
  if (confirmDelete.open) syncConfirmDeleteText()
  const status = el<HTMLElement>('status')
  if (activeSampleGuide && !status.hidden && status.dataset.tag === sampleGuideNoticeTag) {
    status.querySelector('span')!.textContent = activeSampleGuide === samples[0]
      ? text().sampleGuideFirst
      : text().sampleGuideSecond
  }
})

window.addEventListener('pagehide', flushSession)
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flushSession()
})

document.addEventListener('keydown', event => {
  if (event.isComposing || event.altKey || event.defaultPrevented || hasOpenDialog() ||
    (event.target instanceof Element && event.target.closest('input:not([type=checkbox]),textarea,select,[contenteditable]'))) return
  const mod = event.ctrlKey || event.metaKey
  const key = event.key.toLowerCase()
  if (mod && !event.shiftKey && key === 'z' && library.canUndo) {
    event.preventDefault()
    if (!event.repeat) undo()
  } else if (
    ((mod && event.shiftKey && key === 'z') || (event.ctrlKey && !event.metaKey && !event.shiftKey && key === 'y'))
    && library.canRedo
  ) {
    event.preventDefault()
    if (!event.repeat) redo()
  } else if (event.key === 'Delete' && !mod && !event.shiftKey && library.selected.length) {
    event.preventDefault()
    if (!event.repeat) remove()
  } else if (!mod && event.key === 'Escape') {
    if (!tocMenu.hidden) {
      event.preventDefault()
      closeToc(true)
    } else if (document.body.classList.contains('drawer-open')) {
      event.preventDefault()
      closeDrawer()
    } else if (book && !changing && capturing) {
      captureMode(false)
    }
  } else if (book && !mod && !changing && key === 's') {
    captureMode(true)
  }
})

async function output(kind: 'copy' | 'download-png' | 'export' | 'all') {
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
        notice(text().clipboardFailed, {
          label: text().downloadPng, run: () => download(png, 'Tidesnip.png'),
        })
      } else notice(text().copied(clips.length))
    } else if (kind === 'download-png') {
      const png = await renderLongImage(clips, library.read)
      download(png, 'Tidesnip.png')
      notice(text().downloadedPng(clips.length))
    } else {
      const filename = kind === 'all' && source ? `${safeFilename(source.name)}.zip` : undefined
      await exportZip(clips, library.read, filename)
      notice(text().exportedZip(clips.length))
    }
  } catch (cause) {
    notice(cause instanceof Error ? cause.message : text().exportFailed)
  } finally {
    exporting = false
    update()
  }
}
for (const kind of ['copy', 'download-png', 'export', 'all'] as const) el(kind).onclick = () => void output(kind)
