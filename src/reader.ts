import type { PageViewport, PDFPageProxy, RenderTask } from 'pdfjs-dist'
import type { OpenReader, OutlineItem, Rect } from './contracts'
import { messages, onLang } from './i18n'
import { renderClip, selection, showBox, toPdf, toScreen } from './pdf/clip'
import { openPdf } from './pdf/local'
import './pdf/reader.css'

export { warmWorker } from './pdf/local'

const gap = 18
const maxOutlineDepth = 6
const maxOutlineItems = 1000
const interactiveSelector = 'input,textarea,select,button,a,[contenteditable],[role="button"]'
const clampZoom = (percent: number) => Math.max(25, Math.min(400, Math.round(percent)))

interface RawOutlineNode {
  title?: unknown
  dest?: string | unknown[] | null
  items?: unknown
}

function cleanOutlineTitle(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value.replace(/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/gu, ' ').replace(/\s+/g, ' ').trim()
}

function isPageRef(value: unknown): value is { num: number; gen: number } {
  return typeof value === 'object' && value !== null
    && typeof (value as { num?: unknown }).num === 'number'
    && typeof (value as { gen?: unknown }).gen === 'number'
}

function isInteractive(node: EventTarget | null): boolean {
  return node instanceof Element && !!node.closest(interactiveSelector)
}
const text = messages({
  reopenToSnip: '请重新打开原文件后再截取。',
  pageLabel: (n: number) => `第 ${n} 页`,
  pageUnavailable: (n: number) => `第 ${n} 页无法显示`,
  renderFailed: (n: number) => `第 ${n} 页绘制失败，请尝试缩小页面或重新打开文件。`,
  jumpFailed: (n: number) => `无法跳转至第 ${n} 页。`,
}, {
  reopenToSnip: 'Reopen the PDF before snipping.',
  pageLabel: (n: number) => `Page ${n}`,
  pageUnavailable: (n: number) => `Page ${n} could not be displayed`,
  renderFailed: (n: number) => `Could not render page ${n}. Try zooming out or reopening the file.`,
  jumpFailed: (n: number) => `Could not jump to page ${n}.`,
})

interface Sheet {
  number: number
  frame: HTMLElement
  state: 'queued' | 'drawing' | 'ready' | 'failed'
  page?: PDFPageProxy
  canvas?: HTMLCanvasElement
  task?: RenderTask
}

export const openReader: OpenReader = async (file, events) => {
  const { pdf, first, fingerprint, close } = await openPdf(file, message => {
    void destroy().catch(() => {})
    events.error(message)
  })
  const pages = pdf.numPages
  const stage = document.createElement('div')
  stage.className = 'pdf-stage'
  const live = new Map<number, Sheet>()
  const clipping = new Map<number, number>()
  const base = first.getViewport({ scale: 1 })
  const sizes = new Map<number, PageViewport>([[1, base]])
  const tops = new Float64Array(pages + 2)
  let scroller: HTMLElement
  let zoom = 100
  let widest = base.width
  let frameRequest = 0
  let navigation = 0
  let reportedPage = 0, reportedZoom = 0
  let closing: Promise<void> | undefined
  let pin: { page: number; top: number } | undefined
  let highlight: { page: number; rect: Rect } | undefined
  let captureActive = false
  let panning = false
  let panDrag: { id: number; x: number; y: number; left: number; top: number } | undefined
  let wheelCarry = 0
  const outlineDests = new Map<number, string | unknown[]>()
  let outlineCache: Promise<readonly OutlineItem[]> | undefined
  const resize = new ResizeObserver(schedule)
  const stopLang = onLang(() => {
    for (const sheet of live.values()) {
      sheet.frame.setAttribute('aria-label', text().pageLabel(sheet.number))
      if (sheet.state === 'failed') sheet.frame.textContent = text().pageUnavailable(sheet.number)
    }
  })
  const cancelDrag = selection(stage, (number, box) => {
    const page = live.get(number)?.page
    if (!page) return
    const rect = toPdf(viewport(number), box)
    events.capture({ page: number, rect }, async () => {
      if (closing) throw new Error(text().reopenToSnip)
      clipping.set(number, (clipping.get(number) ?? 0) + 1)
      try {
        return await renderClip(page, rect)
      } finally {
        const remaining = clipping.get(number)! - 1
        if (remaining) clipping.set(number, remaining)
        else clipping.delete(number)
        cleanup(page)
      }
    })
  })

  function stopPanDrag() {
    if (!panDrag) return
    const { id } = panDrag
    panDrag = undefined
    if (stage.hasPointerCapture(id)) stage.releasePointerCapture(id)
    stage.classList.remove('is-dragging-pan')
  }

  function stopPan() {
    panning = false
    stopPanDrag()
    stage.classList.remove('is-panning')
  }

  function onKeyDown(event: KeyboardEvent) {
    if (closing || !captureActive) return
    if (event.code !== 'Space' && event.key !== ' ') return
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.isComposing) return
    if (isInteractive(event.target) || isInteractive(document.activeElement) || document.querySelector('dialog[open]')) return
    if (!panning && event.defaultPrevented) return
    event.preventDefault()
    if (panning) return
    panning = true
    cancelDrag()
    stage.classList.add('is-panning')
  }

  function onKeyUp(event: KeyboardEvent) {
    if (event.code === 'Space' || event.key === ' ') stopPan()
  }

  function onPanDown(event: PointerEvent) {
    if (closing || !panning || panDrag || !scroller || event.button !== 0 || !event.isPrimary) return
    event.preventDefault()
    panDrag = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      left: scroller.scrollLeft,
      top: scroller.scrollTop,
    }
    try { stage.setPointerCapture(event.pointerId) } catch {}
    stage.classList.add('is-dragging-pan')
  }

  function onPanMove(event: PointerEvent) {
    if (!panDrag || event.pointerId !== panDrag.id) return
    if (event.pointerType === 'mouse' && (event.buttons & 1) === 0) return stopPanDrag()
    scroller.scrollLeft = panDrag.left - (event.clientX - panDrag.x)
    scroller.scrollTop = panDrag.top - (event.clientY - panDrag.y)
  }

  function onPanEnd(event: PointerEvent) {
    if (panDrag?.id === event.pointerId) stopPanDrag()
  }

  stage.addEventListener('pointerdown', onPanDown)
  stage.addEventListener('pointermove', onPanMove)
  stage.addEventListener('pointerup', onPanEnd)
  stage.addEventListener('pointercancel', onPanEnd)
  stage.addEventListener('lostpointercapture', onPanEnd)

  function onWheel(event: WheelEvent) {
    if (closing || (!event.ctrlKey && !event.metaKey)) return
    event.preventDefault()
    if (!event.deltaY) return
    const unit = event.deltaMode === 1 ? 32 : event.deltaMode === 2 ? scroller.clientHeight : 1
    const dy = event.deltaY * unit
    if (Math.abs(dy) >= 80) {
      wheelCarry = 0
      zoomTo(zoom + (dy < 0 ? 10 : -10))
      return
    }
    wheelCarry += -dy
    if (Math.abs(wheelCarry) < 24) return
    const steps = Math.trunc(wheelCarry / 24)
    wheelCarry -= steps * 24
    const delta = Math.max(-50, Math.min(50, steps * 10))
    if (delta) {
      const before = zoom
      zoomTo(zoom + delta)
      if (zoom === before) wheelCarry = 0
    }
  }

  function cleanup(page: PDFPageProxy) {
    if (!closing && !live.has(page.pageNumber) && !clipping.has(page.pageNumber)) page.cleanup()
  }

  function viewport(number: number) {
    return (sizes.get(number) ?? base).clone({ scale: zoom / 100 })
  }

  function position(sheet: Sheet) {
    const { width, height } = viewport(sheet.number)
    Object.assign(sheet.frame.style, {
      top: tops[sheet.number] + 'px', width: width + 'px', height: height + 'px',
    })
  }

  // Unseen pages occupy the first page's estimated height, without DOM nodes.
  function layout() {
    tops[1] = gap
    for (let i = 1; i <= pages; i++) {
      tops[i + 1] = tops[i] + (sizes.get(i) ?? base).height * zoom / 100 + gap
    }
    stage.style.height = tops[pages + 1] + 'px'
    stage.style.width = widest * zoom / 100 + 2 * gap + 'px'
    live.forEach(position)
  }

  function pageAt(y: number) {
    let low = 1, high = pages
    while (low < high) {
      const mid = Math.ceil((low + high) / 2)
      if (tops[mid] > y) high = mid - 1
      else low = mid
    }
    return low
  }

  function measure(page: PDFPageProxy) {
    const number = page.pageNumber
    if (sizes.has(number)) return
    const size = page.getViewport({ scale: 1 })
    sizes.set(number, size)
    if (size.height === base.height && size.width === base.width) return
    // Keep the visible page fixed as the size of an earlier page becomes known.
    if (pin?.top !== scroller.scrollTop) pin = undefined
    const anchor = pin?.page ?? pageAt(scroller.scrollTop + gap)
    const dy = scroller.scrollTop - tops[anchor]
    const dx = scroller.scrollLeft - stage.clientWidth / 2
    widest = Math.max(widest, size.width)
    layout()
    scroller.scrollTop = tops[anchor] + dy
    scroller.scrollLeft = stage.clientWidth / 2 + dx
    if (pin) pin.top = scroller.scrollTop
    schedule()
  }

  function release(sheet: Sheet) {
    live.delete(sheet.number)
    if (sheet.frame.querySelector('.pdf-selection')) cancelDrag()
    sheet.frame.remove()
    sheet.task?.cancel()
    if (sheet.canvas) sheet.canvas.width = 0
    if (sheet.page) cleanup(sheet.page)
  }

  function flash() {
    if (!highlight) return
    const sheet = live.get(highlight.page)
    if (sheet?.state !== 'ready') return
    const box = document.createElement('div')
    box.className = 'pdf-highlight'
    showBox(box, toScreen(viewport(sheet.number), highlight.rect))
    sheet.frame.append(box)
    box.onanimationend = () => box.remove()
    highlight = undefined
  }

  async function draw(sheet: Sheet) {
    const { number, frame } = sheet
    const current = () => live.get(number) === sheet
    sheet.state = 'drawing'
    let canvas: HTMLCanvasElement | undefined
    try {
      const page = await pdf.getPage(number)
      if (!current()) return
      sheet.page = page
      measure(page)
      const view = viewport(number)
      const density = Math.min(
        window.devicePixelRatio, 2, 8192 / Math.max(view.width, view.height),
        Math.sqrt(5_000_000 / (view.width * view.height)),
      )
      canvas = document.createElement('canvas')
      canvas.width = Math.ceil(view.width * density)
      canvas.height = Math.ceil(view.height * density)
      sheet.task = page.render({
        canvas, viewport: view,
        transform: [canvas.width / view.width, 0, 0, canvas.height / view.height, 0, 0],
      })
      await sheet.task.promise
      if (!current()) return
      sheet.state = 'ready'
      sheet.canvas = canvas
      frame.append(canvas)
      frame.classList.add('ready')
      flash()
    } catch {
      if (!current()) return
      sheet.state = 'failed'
      frame.textContent = text().pageUnavailable(number)
      events.error(text().renderFailed(number))
    } finally {
      sheet.task = undefined
      if (canvas && !sheet.canvas) canvas.width = 0
      if (current()) schedule()
    }
  }

  function refresh() {
    const top = scroller.scrollTop
    const bottom = top + scroller.clientHeight
    let start = pageAt(top)
    if (start < pages && tops[start + 1] - gap <= top) start++
    const end = Math.max(start, pageAt(bottom - 0.01))
    if (pin && (pin.top !== top || pin.page < start || pin.page > end)) pin = undefined
    const current = pin?.page ?? Math.max(start, pageAt((top + bottom) / 2))
    if (reportedPage !== current || reportedZoom !== zoom) {
      reportedPage = current
      reportedZoom = zoom
      events.position(current, zoom)
    }

    const from = Math.max(1, start - 2), to = Math.min(pages, end + 2)
    if (highlight && (highlight.page < from || highlight.page > to)) highlight = undefined
    for (const sheet of live.values()) {
      if (sheet.number < from || sheet.number > to) release(sheet)
    }
    for (let i = from; i <= to; i++) {
      if (live.has(i)) continue
      const frame = document.createElement('div')
      frame.className = 'pdf-page'
      frame.dataset.page = String(i)
      frame.setAttribute('aria-label', text().pageLabel(i))
      const sheet: Sheet = { number: i, frame, state: 'queued' }
      live.set(i, sheet)
      position(sheet)
      stage.append(frame)
    }
    // Spend the first reads on visible content. Limit concurrent scan decoding.
    const sheets = [...live.values()]
    const pending = sheets.filter(s => s.state === 'queued' || s.state === 'drawing')
    const visible = pending.filter(s => s.number >= start && s.number <= end)
    const work = visible.length ? visible : pending
    const free = 2 - pending.filter(s => s.state === 'drawing').length
    work.sort((a, b) => Math.abs(a.number - current) - Math.abs(b.number - current))
    for (const sheet of work.filter(s => s.state === 'queued').slice(0, free)) void draw(sheet)
    flash()
  }

  function schedule() {
    if (frameRequest || closing) return
    frameRequest = requestAnimationFrame(() => {
      frameRequest = 0
      refresh()
    })
  }

  function goTo(number: number, rect?: Rect) {
    if (closing || !Number.isInteger(number) || number < 1 || number > pages) return
    cancelDrag()
    stopPanDrag()
    stage.querySelector('.pdf-highlight')?.remove()
    highlight = undefined
    const id = ++navigation
    void pdf.getPage(number).then(page => {
      if (id !== navigation) return
      measure(page)
      const view = viewport(number)
      const box = rect && toScreen(view, rect)
      const x = box ? box.x + box.width / 2 : view.width / 2
      const y = box ? box.y + box.height / 2 - scroller.clientHeight / 2 : -gap
      scroller.scrollTop = tops[number] + y
      scroller.scrollLeft = (stage.clientWidth - view.width - scroller.clientWidth) / 2 + x
      pin = { page: number, top: scroller.scrollTop }
      if (rect) highlight = { page: number, rect }
      refresh()
    }).catch(() => {
      if (id === navigation) events.error(text().jumpFailed(number))
    })
  }

  function zoomTo(percent: number) {
    if (closing || !Number.isFinite(percent)) return
    const next = clampZoom(percent)
    if (next === zoom) return
    navigation++
    cancelDrag()
    stopPanDrag()
    const ratio = next / zoom
    const middle = scroller.scrollTop + scroller.clientHeight / 2
    const anchor = pageAt(middle)
    const dy = middle - tops[anchor]
    const dx = scroller.scrollLeft + (scroller.clientWidth - stage.clientWidth) / 2
    live.forEach(release)
    zoom = next
    layout()
    scroller.scrollTop = tops[anchor] + dy * ratio - scroller.clientHeight / 2
    scroller.scrollLeft = (stage.clientWidth - scroller.clientWidth) / 2 + dx * ratio
    refresh()
  }

  function fitWidth() {
    if (closing || !scroller) return
    const width = scroller.clientWidth - 2 * gap - 16
    if (width <= 0) return
    const current = reportedPage || 1
    const pageWidth = (sizes.get(current) ?? base).width
    if (pageWidth <= 0) return
    zoomTo(Math.floor(width / pageWidth * 100))
  }

  function outline(): Promise<readonly OutlineItem[]> {
    if (closing) return Promise.resolve([])
    outlineCache ??= (async () => {
      try {
        const tree = await pdf.getOutline()
        if (closing || !Array.isArray(tree) || !tree.length) return []
        const items: OutlineItem[] = []
        const walk = (nodes: readonly unknown[], level: number) => {
          if (level >= maxOutlineDepth || items.length >= maxOutlineItems) return
          for (const raw of nodes) {
            if (items.length >= maxOutlineItems) break
            if (!raw || typeof raw !== 'object') continue
            const node = raw as RawOutlineNode
            const title = cleanOutlineTitle(node.title)
            const hasDest = typeof node.dest === 'string' || (Array.isArray(node.dest) && node.dest.length > 0)
            if (title && hasDest) {
              const id = items.length
              items.push({ id, title, level })
              outlineDests.set(id, node.dest as string | unknown[])
            }
            if (Array.isArray(node.items) && node.items.length) walk(node.items, level + 1)
          }
        }
        walk(tree, 0)
        return items
      } catch {
        return []
      }
    })()
    return outlineCache
  }

  async function goToOutline(id: number): Promise<void> {
    if (closing) return
    const dest = outlineDests.get(id)
    if (!dest) return
    const nav = ++navigation
    try {
      const resolved = typeof dest === 'string' ? await pdf.getDestination(dest) : dest
      if (closing || nav !== navigation || !Array.isArray(resolved) || !resolved.length) return
      const target: unknown = resolved[0]
      let page: number
      if (typeof target === 'number') {
        page = target + 1
      } else if (isPageRef(target)) {
        page = (await pdf.getPageIndex(target)) + 1
      } else {
        return
      }
      if (closing || nav !== navigation) return
      if (Number.isInteger(page) && page >= 1 && page <= pages) goTo(page)
    } catch {
      /* Ignore invalid or unresolvable outline destinations. */
    }
  }

  function destroy() {
    if (closing) return closing
    stopLang()
    navigation++
    cancelDrag()
    stopPan()
    outlineDests.clear()
    cancelAnimationFrame(frameRequest)
    resize.disconnect()
    scroller?.removeEventListener('scroll', schedule)
    scroller?.removeEventListener('wheel', onWheel)
    window.removeEventListener('keydown', onKeyDown)
    window.removeEventListener('keyup', onKeyUp)
    window.removeEventListener('blur', stopPan)
    live.forEach(release)
    stage.remove()
    closing = close()
    return closing
  }

  return {
    identity: { name: file.name, size: file.size, pages, fingerprint },
    mount(element) {
      if (closing) return
      scroller = element
      scroller.replaceChildren(stage)
      const width = scroller.clientWidth - 2 * gap - 16
      if (width > 0) zoom = Math.min(100, clampZoom(Math.floor(width / base.width * 100)))
      layout()
      scroller.scrollTop = 0
      scroller.scrollLeft = 0
      pin = { page: 1, top: 0 }
      scroller.addEventListener('scroll', schedule, { passive: true })
      scroller.addEventListener('wheel', onWheel, { passive: false })
      window.addEventListener('keydown', onKeyDown)
      window.addEventListener('keyup', onKeyUp)
      window.addEventListener('blur', stopPan)
      resize.observe(scroller)
      refresh()
    },
    setCapture(active) {
      captureActive = active
      if (!active) {
        cancelDrag()
        stopPan()
      }
      stage.classList.toggle('is-capturing', active)
    },
    goTo, zoomTo, fitWidth, outline, goToOutline, destroy,
  }
}
