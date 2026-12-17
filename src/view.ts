import type { Clip, Library, Source } from './contracts'
import { messages, onLang } from './i18n'

const text = messages({
  readerTitle: '阅读区',
  openSample: (name: string) => `打开示例「${name}」`,
  returnRemembered: (name: string, page: number) => `允许读取「${name}」即可回到第 ${page} 页，也可重新拖入原文件`,
  returnDrag: (name: string, page: number) => `请重新拖入「${name}」，回到第 ${page} 页`,
  previewTitle: (name: string, page: number) => `${name} · 第 ${page} 页`,
  cardCaption: (code: string, page: number) => `${code} · 第 ${page} 页`,
  jumpTitle: (name: string, page: number) => `回到 ${name} 第 ${page} 页`,
  selectCard: (caption: string) => `选择 ${caption}`,
  generating: '正在生成…',
  thumbFailed: '缩略图读取失败，请查看原图',
  readImageFailed: '无法读取原图，请检查本地存储',
  chosen: (count: number) => `已选 ${count} 张`,
}, {
  readerTitle: 'Reader',
  openSample: (name: string) => `Open sample "${name}"`,
  returnRemembered: (name: string, page: number) => `Allow access to "${name}" to go back to page ${page}, or drag the file in again`,
  returnDrag: (name: string, page: number) => `Drag "${name}" in again to go back to page ${page}`,
  previewTitle: (name: string, page: number) => `${name} · p. ${page}`,
  cardCaption: (code: string, page: number) => `${code} · p. ${page}`,
  jumpTitle: (name: string, page: number) => `Go to ${name}, p. ${page}`,
  selectCard: (caption: string) => `Select ${caption}`,
  generating: 'Generating…',
  thumbFailed: 'Thumbnail failed. View full image.',
  readImageFailed: 'Could not read the full image. Check local storage.',
  chosen: (count: number) => `${count} selected`,
})

export function el<T extends HTMLElement = HTMLButtonElement>(id: string) {
  return document.getElementById(id) as T
}

let timeout = 0
export function notice(message = '', action?: { label: string; run(): void }, sticky = false) {
  window.clearTimeout(timeout)
  const status = el<HTMLElement>('status')
  delete status.dataset.tag
  status.hidden = !message
  status.querySelector('span')!.textContent = message
  el('action').hidden = !action
  el('action').textContent = action?.label ?? ''
  el('action').onclick = action ? () => { action.run(); notice() } : null
  el('dismiss').onclick = () => notice()
  if (message && !action && !sticky) timeout = window.setTimeout(() => notice(), 4500)
}

let currentBook: { source?: Source; nextSample?: string } = {}

function syncBookText() {
  const title = el('filename')
  if (!title) return
  title.textContent = currentBook.source
    ? `${currentBook.source.code} · ${currentBook.source.name}`
    : text().readerTitle
  title.title = title.textContent
  const toggle = el('sample-switch')
  if (toggle) toggle.title = currentBook.nextSample ? text().openSample(currentBook.nextSample) : ''
}

export function showBook(source?: Source, nextSample?: string) {
  currentBook = { source, nextSample }
  el('welcome').hidden = !!source
  for (const id of ['files', 'controls', 'reader']) el(id).hidden = !source
  el('pages').textContent = source ? `/ ${source.pages}` : ''
  el('sample-switch').hidden = !source || !nextSample
  syncBookText()
}

let currentReturn: { clip?: Clip; remembered: boolean } = { remembered: false }

function syncReturnText() {
  const hint = el('return')
  if (!hint) return
  const { clip, remembered } = currentReturn
  hint.querySelector('span')!.textContent = !clip ? '' : remembered
    ? text().returnRemembered(clip.source.name, clip.page)
    : text().returnDrag(clip.source.name, clip.page)
}

export function returnHint(clip?: Clip, remembered = false) {
  currentReturn = { clip, remembered }
  el('return').hidden = !clip
  syncReturnText()
}

syncBookText()
onLang(() => {
  syncBookText()
  syncReturnText()
})

interface CardActions {
  jump(clip: Clip): void
  save(clip: Clip, png?: Blob): void
  dragEnd?(): void
}

export function cardList(library: Library, actions: CardActions) {
  const list = el<HTMLElement>('cards')
  const preview = el<HTMLDialogElement>('preview')
  const nodes = new Map<string, HTMLElement>()
  const visible = new Set<HTMLElement>()
  const pending = new Set<HTMLElement>()
  const thumbFailed = new WeakSet<HTMLElement>()
  let previewClip: Clip | undefined
  const marquee = document.createElement('div')
  marquee.className = 'card-marquee'
  marquee.setAttribute('aria-hidden', 'true')
  marquee.hidden = true
  list.append(marquee)

  function release(image: HTMLImageElement) {
    if (image.src) URL.revokeObjectURL(image.src)
    image.removeAttribute('src')
  }

  async function showImage(clip: Clip) {
    const png = await library.read(clip.id, 'png')
    if (!nodes.has(clip.id) || preview.open) return
    const img = preview.querySelector('img')!
    previewClip = clip
    preview.querySelector('strong')!.textContent = text().previewTitle(clip.source.name, clip.page)
    img.src = URL.createObjectURL(png)
    el('save-image').onclick = () => actions.save(clip, png)
    el('hide-image').onclick = () => preview.close()
    preview.onclose = () => {
      previewClip = undefined
      release(img)
      el('save-image').onclick = null
      preview.onclose = null
    }
    preview.showModal()
  }

  function syncCardText(node: HTMLElement, clip: Clip) {
    const { name, code } = clip.source
    const caption = text().cardCaption(code, clip.page)
    const jump = node.querySelector<HTMLButtonElement>('.jump')!
    jump.title = text().jumpTitle(name, clip.page)
    jump.querySelector('strong')!.textContent = caption
    node.querySelector('input')!.setAttribute('aria-label', text().selectCard(caption))
    const thumb = node.querySelector<HTMLButtonElement>('.thumb')!
    thumb.setAttribute('aria-label', jump.title)
    thumb.querySelector('span')!.textContent = clip.state === 'pending'
      ? text().generating
      : thumbFailed.has(node) ? text().thumbFailed : ''
  }

  function syncThumb(node: HTMLElement, clip: Clip) {
    const thumb = node.querySelector<HTMLElement>('.thumb')!
    if (clip.width > 0 && clip.height > 0) thumb.style.aspectRatio = `${clip.width} / ${clip.height}`
    if (clip.state === 'pending') thumbFailed.delete(node)
    thumb.querySelector('span')!.textContent = clip.state === 'pending'
      ? text().generating
      : thumbFailed.has(node) ? text().thumbFailed : ''
  }

  async function load(node: HTMLElement) {
    const img = node.querySelector('img')!
    if (img.src || pending.has(node) || node.dataset.state === 'pending') return
    pending.add(node)
    try {
      const blob = await library.read(node.dataset.id!, 'thumbnail')
      thumbFailed.delete(node)
      if (visible.has(node)) {
        node.querySelector('.thumb span')!.textContent = ''
        img.src = URL.createObjectURL(blob)
      }
    } catch {
      thumbFailed.add(node)
      node.querySelector('.thumb span')!.textContent = text().thumbFailed
    } finally {
      pending.delete(node)
    }
  }

  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      const node = entry.target as HTMLElement
      if (entry.isIntersecting && node.isConnected) {
        visible.add(node)
        void load(node)
      } else {
        visible.delete(node)
        release(node.querySelector('img')!)
      }
    }
  }, { root: list, rootMargin: '150px' })

  function add(clip: Clip, after: Element) {
    const template = el<HTMLTemplateElement>('card')
    const node = template.content.firstElementChild!.cloneNode(true) as HTMLElement
    node.dataset.id = clip.id
    const jump = node.querySelector<HTMLButtonElement>('.jump')!
    jump.querySelector('span')!.textContent = clip.source.name
    const check = node.querySelector('input')!
    check.onclick = event => library.toggle(clip.id, event.shiftKey)
    const thumb = node.querySelector<HTMLButtonElement>('.thumb')!
    thumb.onclick = jump.onclick = () => actions.jump(clip)
    syncCardText(node, clip)
    syncThumb(node, clip)
    node.querySelector<HTMLButtonElement>('.preview')!.onclick = () => {
      showImage(clip).catch(() => notice(text().readImageFailed))
    }
    node.querySelector<HTMLButtonElement>('.retry')!.onclick = () => library.retry(clip.id)
    node.querySelector<HTMLButtonElement>('.download')!.onclick = () => actions.save(clip)
    nodes.set(clip.id, node)
    after.after(node)
    observer.observe(node)
    return node
  }

  const dragThreshold = 5
  const scrollEdge = 40
  const scrollMinSpeed = 120
  const scrollMaxSpeed = 960
  let drag: {
    pointerId: number
    startId?: string
    startCard?: HTMLElement
    /** Offset inside startCard, or the list content Y when the drag starts in blank space. */
    startOffsetY: number
    startX: number
    startY: number
    clientY: number
    phase: 'pending' | 'dragging' | 'cancelled'
    scrollCarry: number
  } | undefined
  let scrollFrame = 0
  let scrollTime = 0
  let savedUserSelect: string | undefined
  let suppressClick = false
  let suppressTimer = 0

  function swallowClick() {
    suppressClick = true
    window.clearTimeout(suppressTimer)
    suppressTimer = window.setTimeout(() => { suppressClick = false }, 0)
  }

  function lockUserSelect() {
    if (savedUserSelect === undefined) savedUserSelect = document.body.style.userSelect
    document.body.style.userSelect = 'none'
  }

  function restoreUserSelect() {
    if (savedUserSelect === undefined) return
    document.body.style.userSelect = savedUserSelect
    savedUserSelect = undefined
  }

  function stopScroll() {
    if (!scrollFrame) return
    cancelAnimationFrame(scrollFrame)
    scrollFrame = 0
    scrollTime = 0
  }

  function updateMarquee() {
    if (drag?.phase !== 'dragging') return
    const { startCard, startId } = drag
    if (startCard && (!startCard.isConnected || !list.contains(startCard))) return cancelDrag()
    const { clips } = library
    const startIndex = startId ? clips.findIndex(clip => clip.id === startId) : -1
    if (startId && startIndex < 0) return cancelDrag()
    const column = startCard ?? nodes.values().next().value
    if (!column) return cancelDrag()

    const listRect = list.getBoundingClientRect()
    const clampedY = Math.max(listRect.top, Math.min(listRect.bottom, drag.clientY))
    const startY = startCard ? startCard.offsetTop + drag.startOffsetY : drag.startOffsetY
    const endY = Math.max(0, Math.min(list.scrollHeight, clampedY - listRect.top + list.scrollTop))

    marquee.style.left = `${column.offsetLeft - 4}px`
    marquee.style.top = `${Math.min(startY, endY)}px`
    marquee.style.width = `${column.offsetWidth + 8}px`
    marquee.style.height = `${Math.abs(endY - startY)}px`
    marquee.hidden = false

    if (!startId) {
      // Blank-space start: box every card the band overlaps, ordered along the drag direction.
      const top = Math.min(startY, endY)
      const bottom = Math.max(startY, endY)
      const covered = clips.filter(clip => {
        const node = nodes.get(clip.id)
        return !!node && node.offsetTop < bottom && node.offsetTop + node.offsetHeight > top
      })
      if (!covered.length) return library.dragOver()
      const [first, last] = [covered[0].id, covered[covered.length - 1].id]
      return endY >= startY ? library.dragOver(first, last) : library.dragOver(last, first)
    }

    let farId = startId
    if (endY > startY) {
      for (let i = startIndex + 1; i < clips.length; i++) {
        const node = nodes.get(clips[i].id)
        if (!node) continue
        if (node.offsetTop < endY) farId = clips[i].id
        else break
      }
    } else if (endY < startY) {
      for (let i = startIndex - 1; i >= 0; i--) {
        const node = nodes.get(clips[i].id)
        if (!node) continue
        if (node.offsetTop + node.offsetHeight > endY) farId = clips[i].id
        else break
      }
    }
    library.dragOver(startId, farId)
  }

  function scrollSpeed(clientY: number) {
    const rect = list.getBoundingClientRect()
    if (rect.height <= 0) return 0
    const edge = Math.min(scrollEdge, rect.height / 3)
    if (edge <= 0) return 0
    if (clientY < rect.top + edge) {
      const ratio = Math.min(1, (rect.top + edge - clientY) / edge)
      return -(scrollMinSpeed + (scrollMaxSpeed - scrollMinSpeed) * ratio)
    }
    if (clientY > rect.bottom - edge) {
      const ratio = Math.min(1, (clientY - (rect.bottom - edge)) / edge)
      return scrollMinSpeed + (scrollMaxSpeed - scrollMinSpeed) * ratio
    }
    return 0
  }

  function stepScroll(now: number) {
    scrollFrame = 0
    if (drag?.phase !== 'dragging') {
      scrollTime = 0
      return
    }
    const speed = scrollSpeed(drag.clientY)
    if (!speed) {
      drag.scrollCarry = 0
      scrollTime = 0
      return
    }
    const dt = scrollTime ? Math.min(50, now - scrollTime) : 16
    scrollTime = now
    drag.scrollCarry += speed * dt / 1000
    const delta = Math.trunc(drag.scrollCarry)
    if (delta) {
      drag.scrollCarry -= delta
      const before = list.scrollTop
      list.scrollTop = before + delta
      if (list.scrollTop !== before) updateMarquee()
    }
    if (drag?.phase === 'dragging') scrollFrame = requestAnimationFrame(stepScroll)
  }

  function syncScroll() {
    if (drag?.phase !== 'dragging') return stopScroll()
    if (!scrollSpeed(drag.clientY)) {
      drag.scrollCarry = 0
      return stopScroll()
    }
    if (!scrollFrame) scrollFrame = requestAnimationFrame(stepScroll)
  }

  // Showing or hiding the bar mid-drag moves the scroll edge under the pointer.
  // Keep the list height stable while the checkmarks and their order update live.
  function syncSelectionBar() {
    if (drag?.phase !== 'dragging') el('selection').hidden = !library.selected.length
  }

  function finishDrag() {
    if (!drag) return
    const current = drag
    drag = undefined
    delete list.dataset.dragging
    marquee.hidden = true
    stopScroll()
    restoreUserSelect()
    if (list.hasPointerCapture(current.pointerId)) list.releasePointerCapture(current.pointerId)
    if (current.phase === 'dragging') {
      library.dragEnd(false)
      syncSelectionBar()
      actions.dragEnd?.()
      swallowClick()
    } else if (current.phase === 'cancelled') {
      swallowClick()
    }
  }

  function cancelDrag() {
    if (drag?.phase !== 'dragging') return
    drag.phase = 'cancelled'
    delete list.dataset.dragging
    marquee.hidden = true
    stopScroll()
    library.dragEnd(true)
    syncSelectionBar()
  }

  list.addEventListener('dragstart', event => event.preventDefault())

  list.addEventListener('scroll', () => {
    if (drag?.phase === 'dragging') updateMarquee()
  })

  list.addEventListener('pointerdown', event => {
    if (drag || event.pointerType !== 'mouse' || event.button !== 0 || !event.isPrimary) return
    const card = event.target instanceof Element ? event.target.closest<HTMLElement>('article') : null
    const startId = card && list.contains(card) ? card.dataset.id : undefined
    const listRect = list.getBoundingClientRect()
    if (card) {
      if (!startId) return
    } else if (
      !nodes.size
      || event.clientX >= listRect.left + list.clientLeft + list.clientWidth
      || event.clientY >= listRect.top + list.clientTop + list.clientHeight
    ) {
      return // no cards to box, or the press landed on the scrollbar
    }
    drag = {
      pointerId: event.pointerId,
      startId,
      startCard: card ?? undefined,
      startOffsetY: card
        ? event.clientY - card.getBoundingClientRect().top
        : event.clientY - listRect.top + list.scrollTop,
      startX: event.clientX,
      startY: event.clientY,
      clientY: event.clientY,
      phase: 'pending',
      scrollCarry: 0,
    }
  })

  window.addEventListener('pointermove', event => {
    if (!drag || event.pointerId !== drag.pointerId) return
    if ((event.buttons & 1) === 0) return finishDrag()
    drag.clientY = event.clientY
    if (drag.phase === 'cancelled') return
    if (drag.phase === 'pending') {
      if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < dragThreshold) return
      drag.phase = 'dragging'
      list.dataset.dragging = '1'
      lockUserSelect()
      window.getSelection()?.removeAllRanges()
      try { list.setPointerCapture(drag.pointerId) } catch {}
      library.dragStart(drag.startId)
    }
    updateMarquee()
    syncScroll()
  })

  window.addEventListener('pointerup', event => {
    if (drag?.pointerId === event.pointerId) finishDrag()
  })

  window.addEventListener('pointercancel', event => {
    if (drag?.pointerId === event.pointerId) finishDrag()
  })

  list.addEventListener('lostpointercapture', event => {
    if (drag?.pointerId === event.pointerId && drag.phase !== 'pending') finishDrag()
  })

  window.addEventListener('blur', finishDrag)

  window.addEventListener('keydown', event => {
    if (drag?.phase !== 'dragging' || event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    cancelDrag()
  }, true)

  window.addEventListener('selectstart', event => {
    if (drag && drag.phase !== 'pending') event.preventDefault()
  })

  window.addEventListener('click', event => {
    if (!suppressClick) return
    suppressClick = false
    window.clearTimeout(suppressTimer)
    event.preventDefault()
    event.stopPropagation()
  }, true)

  onLang(() => {
    for (const clip of library.clips) {
      const node = nodes.get(clip.id)
      if (node) syncCardText(node, clip)
    }
    el('chosen').textContent = text().chosen(library.selected.length)
    if (preview.open && previewClip) {
      preview.querySelector('strong')!.textContent = text().previewTitle(previewClip.source.name, previewClip.page)
    }
  })

  return function update(source?: Source) {
    const { clips, selected } = library
    const ids = new Set(clips.map(c => c.id))
    for (const [id, node] of nodes) {
      if (ids.has(id)) continue
      observer.unobserve(node)
      visible.delete(node)
      release(node.querySelector('img')!)
      node.remove()
      nodes.delete(id)
    }
    const order = new Map(selected.map((clip, i) => [clip.id, i + 1]))
    let prev: Element = marquee
    let latestPending: HTMLElement | undefined
    for (const clip of clips) {
      let node = nodes.get(clip.id)
      if (!node) {
        node = add(clip, prev)
        if (clip.state === 'pending') latestPending = node
      }
      prev = node
      const position = order.get(clip.id)
      node.querySelector('input')!.checked = !!position
      node.querySelector('b')!.textContent = position ? String(position) : ''
      if (node.dataset.state === clip.state) continue
      node.dataset.state = clip.state
      syncThumb(node, clip)
      node.querySelector<HTMLElement>('.failed')!.hidden = clip.state !== 'unsaved'
      node.querySelector('input')!.disabled = clip.state === 'pending'
      node.querySelector<HTMLButtonElement>('.preview')!.disabled = clip.state === 'pending'
      if (visible.has(node)) void load(node)
    }
    if (latestPending) {
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      latestPending.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'nearest' })
    }
    const undoButton = el('undo')
    undoButton.hidden = !library.canUndo
    undoButton.classList.toggle('has-pending', library.pendingDeletions > 0)
    el('redo').hidden = !library.canRedo
    el('count').textContent = String(clips.length)
    const badge = el<HTMLElement>('sidebar-badge')
    badge.textContent = String(clips.length)
    badge.hidden = !clips.length
    el('empty-list').hidden = !!clips.length
    syncSelectionBar()
    el('chosen').textContent = text().chosen(selected.length)
    el('all').disabled = !source || !clips.some(c => c.source.id === source.id && c.state !== 'pending')
  }
}
