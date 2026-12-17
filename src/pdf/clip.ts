import type { PageViewport, PDFPageProxy } from 'pdfjs-dist'
import type { Images, Rect } from '../contracts'
import { messages } from '../i18n'

const text = messages({
  encodeFailed: '无法生成图片，请缩小选区。',
  tooLarge: '选区太大，请分成几次截取。',
  renderFailed: '无法绘制清晰图片，请缩小选区或重新打开文件。',
}, {
  encodeFailed: 'Could not create the image. Try a smaller selection.',
  tooLarge: 'Selection is too large. Split it into smaller snips.',
  renderFailed: 'Could not render the snip. Try a smaller selection or reopen the PDF.',
})

function bounds(x1: number, y1: number, x2: number, y2: number): Rect {
  return {
    x: Math.min(x1, x2), y: Math.min(y1, y2),
    width: Math.abs(x1 - x2), height: Math.abs(y1 - y2),
  }
}

// The two corners can reverse order on either axis after a page rotation.
export function toPdf(view: PageViewport, box: Rect): Rect {
  const [left, bottom, right, top] = view.viewBox
  const [x1, y1] = view.convertToPdfPoint(box.x, box.y)
  const [x2, y2] = view.convertToPdfPoint(box.x + box.width, box.y + box.height)
  const x = (v: number) => Math.max(0, Math.min(1, (v - left) / (right - left)))
  const y = (v: number) => Math.max(0, Math.min(1, (v - bottom) / (top - bottom)))
  return bounds(x(x1), y(y1), x(x2), y(y2))
}

export function toScreen(view: PageViewport, rect: Rect): Rect {
  const [left, bottom, right, top] = view.viewBox
  const x = (v: number) => left + v * (right - left)
  const y = (v: number) => bottom + v * (top - bottom)
  const [x1, y1] = view.convertToViewportPoint(x(rect.x), y(rect.y))
  const [x2, y2] = view.convertToViewportPoint(x(rect.x + rect.width), y(rect.y + rect.height))
  return bounds(x1, y1, x2, y2)
}

function png(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error(text().encodeFailed)), 'image/png')
  })
}

export async function renderClip(page: PDFPageProxy, rect: Rect): Promise<Images> {
  const viewport = page.getViewport({ scale: 200 / 72 })
  const box = toScreen(viewport, rect)
  const left = Math.floor(box.x), top = Math.floor(box.y)
  const width = Math.ceil(box.x + box.width) - left
  const height = Math.ceil(box.y + box.height) - top
  if (width > 16384 || height > 16384 || width * height > 24_000_000) {
    throw new Error(text().tooLarge)
  }
  const image = document.createElement('canvas')
  const thumb = document.createElement('canvas')
  try {
    image.width = width
    image.height = height
    await page.render({ canvas: image, viewport, transform: [1, 0, 0, 1, -left, -top] }).promise
    const ratio = Math.min(1, 480 / Math.max(width, height))
    thumb.width = Math.max(1, Math.round(width * ratio))
    thumb.height = Math.max(1, Math.round(height * ratio))
    const ctx = thumb.getContext('2d')!
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(image, 0, 0, thumb.width, thumb.height)
    const [full, thumbnail] = await Promise.all([png(image), png(thumb)])
    return { png: full, thumbnail, width, height }
  } catch {
    throw new Error(text().renderFailed)
  } finally {
    image.width = thumb.width = 0
  }
}

export function showBox(element: HTMLElement, box: Rect) {
  Object.assign(element.style, {
    left: box.x + 'px', top: box.y + 'px',
    width: box.width + 'px', height: box.height + 'px',
  })
}

export function selection(stage: HTMLElement, capture: (page: number, box: Rect) => void) {
  const marquee = document.createElement('div')
  marquee.className = 'pdf-selection'
  let drag: { frame: HTMLElement; id: number; x: number; y: number } | undefined

  function point(frame: HTMLElement, event: PointerEvent) {
    const { left, top, width, height } = frame.getBoundingClientRect()
    return {
      x: Math.max(0, Math.min(width, event.clientX - left)),
      y: Math.max(0, Math.min(height, event.clientY - top)),
    }
  }
  function cancel() {
    if (!drag) return
    const { frame, id } = drag
    drag = undefined
    if (frame.hasPointerCapture(id)) frame.releasePointerCapture(id)
    marquee.remove()
  }

  stage.onpointerdown = event => {
    if (event.pointerType === 'touch' && !event.isPrimary) {
      cancel()
      return
    }
    if (
      !stage.classList.contains('is-capturing') || stage.classList.contains('is-panning') ||
      drag || event.button !== 0 || !event.isPrimary
    ) return
    const frame = event.target instanceof HTMLElement && event.target.closest<HTMLElement>('.pdf-page.ready')
    if (!frame) return
    event.preventDefault()
    frame.setPointerCapture(event.pointerId)
    drag = { frame, id: event.pointerId, ...point(frame, event) }
    showBox(marquee, { x: drag.x, y: drag.y, width: 0, height: 0 })
    frame.append(marquee)
  }
  stage.onpointermove = stage.onpointerup = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.id) return
    const end = point(drag.frame, event)
    const box = bounds(drag.x, drag.y, end.x, end.y)
    if (event.type === 'pointermove') return showBox(marquee, box)
    const number = Number(drag.frame.dataset.page)
    cancel()
    if (box.width >= 5 && box.height >= 5) capture(number, box)
  }
  stage.onpointercancel = stage.onlostpointercapture = (event: PointerEvent) => {
    if (drag?.id === event.pointerId) cancel()
  }
  return cancel
}
