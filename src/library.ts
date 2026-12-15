import type { Clip, Images, OpenLibrary, RenderClip, Source } from './contracts'
import { readImage, remove, removeHandle, restore, save, saveHandle, setHidden } from './storage/indexed-db'

type RemoveEntry = { kind: 'remove'; clips: Clip[]; picked: Clip[] }
type UndoEntry = { kind: 'capture'; clip: Clip } | RemoveEntry

function sourceCode(index: number) {
  let code = ''
  do {
    code = String.fromCharCode(65 + index % 26) + code
    index = Math.floor(index / 26) - 1
  } while (index >= 0)
  return code
}

export const openLibrary: OpenLibrary = async (changed, error) => {
  const { sources, clips, handles } = await restore().catch(() => {
    error('暂时无法读取本地摘录。仍可截取，请在关闭前导出未保存的图片。')
    return {
      sources: [] as Source[],
      clips: [] as Clip[],
      handles: new Map<string, FileSystemFileHandle>(),
    }
  })
  const pendingHandles = new Set<string>()
  let nextOrder = (clips.at(-1)?.order ?? 0) + 1
  // Opening a book without capturing anything can leave gaps in the saved codes.
  const restoredCodes = new Set(sources.map(source => source.code))
  let nextCode = 0
  const history: UndoEntry[] = []
  const selection = new Map<string, Clip>()
  let anchor: Clip | undefined
  let drag: {
    mode: 'add' | 'remove'
    snapshot: Clip[]
    snapshotAnchor?: Clip
  } | undefined
  const unsaved = new Map<string, Images>()
  const jobs = new Map<string, AbortController>()
  const pending = new Set<Promise<void>>()
  let queue = Promise.resolve()
  let writes = Promise.resolve()

  function track(task: Promise<void>) {
    const done = task.catch(() => error('摘录处理失败，请检查卡片状态。'))
    pending.add(done)
    void done.then(() => pending.delete(done))
    return done
  }

  function enqueueWrite(task: () => Promise<void>) {
    writes = track(writes.then(task))
  }

  function discard(clip: Clip) {
    const index = clips.indexOf(clip)
    if (index !== -1) clips.splice(index, 1)
    for (let i = history.length - 1; i >= 0; i--) {
      const entry = history[i]
      if (entry.kind === 'capture' && entry.clip === clip) {
        history.splice(i, 1)
        break
      }
    }
    selection.delete(clip.id)
    if (anchor === clip) anchor = undefined
    unsaved.delete(clip.id)
  }

  function applySelection(next: Clip[], nextAnchor: Clip | undefined) {
    const prev = [...selection.keys()]
    selection.clear()
    for (const clip of next) selection.set(clip.id, clip)
    anchor = nextAnchor
    if (prev.length !== next.length || prev.some((id, i) => id !== next[i].id)) changed()
  }

  function updateBox(start: Clip | undefined, end: Clip | undefined) {
    if (!drag) return
    const from = start ? clips.indexOf(start) : -1
    const to = end ? clips.indexOf(end) : -1

    const boxed: Clip[] = []
    if (from !== -1 && to !== -1) {
      const step = to >= from ? 1 : -1
      for (let i = from; ; i += step) {
        const item = clips[i]
        if (item.state !== 'pending') boxed.push(item)
        if (i === to) break
      }
    }

    const live = new Set(clips)
    const next: Clip[] = []
    if (drag.mode === 'add') {
      const seen = new Set<Clip>()
      for (const clip of drag.snapshot) {
        if (live.has(clip)) {
          next.push(clip)
          seen.add(clip)
        }
      }
      for (const clip of boxed) {
        if (!seen.has(clip)) {
          next.push(clip)
          seen.add(clip)
        }
      }
    } else {
      const boxedSet = new Set(boxed)
      for (const clip of drag.snapshot) {
        if (live.has(clip) && !boxedSet.has(clip)) next.push(clip)
      }
    }

    const nextAnchor = boxed.at(-1)
      ?? (drag.snapshotAnchor && live.has(drag.snapshotAnchor) ? drag.snapshotAnchor : undefined)
    applySelection(next, nextAnchor)
  }

  function restoreRemoved(entry: RemoveEntry) {
    clips.push(...entry.clips)
    clips.sort((a, b) => a.order - b.order)
    for (const clip of entry.picked) selection.set(clip.id, clip)
    const savedIds = entry.clips.filter(clip => clip.state === 'saved').map(clip => clip.id)
    if (savedIds.length) {
      enqueueWrite(async () => {
        try {
          await setHidden(savedIds, false)
        } catch {
          error('本地恢复失败，刷新后这些摘录会消失。请在关闭前导出，或检查浏览器存储权限。')
        }
      })
    }
    changed()
  }

  async function erase(clip: Clip) {
    try {
      await remove(clip.id)
    } catch {
      // Keep the list honest if the browser could not delete a committed row.
      clips.push(clip)
      clips.sort((a, b) => a.order - b.order)
      changed()
      error('本地删除失败，已保留这张摘录。请检查浏览器存储权限后再撤销。')
    }
  }

  async function generate(clip: Clip, render: RenderClip, signal: AbortSignal) {
    if (signal.aborted) return
    let images: Images
    try {
      images = await render()
    } catch (cause) {
      if (signal.aborted) return
      discard(clip)
      error(cause instanceof Error ? cause.message : '截取失败，请重新框选。')
      return
    }
    if (signal.aborted) return
    clip.width = images.width
    clip.height = images.height
    try {
      await save(clip, images, signal)
    } catch {
      if (signal.aborted) return
      clip.state = 'unsaved'
      unsaved.set(clip.id, images)
      error('摘录未保存。请检查浏览器存储权限和可用空间后重试，或在关闭前下载。')
      return
    }
    clip.state = 'saved'
    unsaved.delete(clip.id)
    // Undo can land between the database commit and its completion event.
    if (signal.aborted) {
      await erase(clip)
      return
    }
    if (pendingHandles.delete(clip.source.id)) {
      const handle = handles.get(clip.source.id)
      if (handle) void saveHandle(clip.source.id, handle).catch(() => {})
    }
  }

  function enqueue(clip: Clip, render: RenderClip) {
    const job = new AbortController()
    jobs.set(clip.id, job)
    // Only one high-resolution render may allocate a canvas at a time.
    queue = track(queue.then(() => generate(clip, render, job.signal)).finally(() => {
      jobs.delete(clip.id)
      if (!job.signal.aborted) changed()
    }))
  }

  return {
    clips,
    get selected() { return [...selection.values()] },
    get canUndo() { return history.length > 0 },
    sourceFor({ name, size, pages, fingerprint }) {
      const matches = sources.filter(source =>
        source.fingerprint === fingerprint && source.size === size && source.pages === pages)
      if (matches.length > 1) throw new Error('有多个来源与此文件相符，无法自动定位原文。')
      if (matches.length === 1) return matches[0]
      let code = sourceCode(nextCode++)
      while (restoredCodes.has(code)) code = sourceCode(nextCode++)
      const source = { id: crypto.randomUUID(), code, name, size, pages, fingerprint }
      sources.push(source)
      return source
    },
    capture(source, { page, rect }, render) {
      const clip: Clip = {
        id: crypto.randomUUID(), source, page, rect, order: nextOrder++,
        width: 0, height: 0, state: 'pending',
      }
      clips.push(clip)
      history.push({ kind: 'capture', clip })
      enqueue(clip, render)
      changed()
    },
    undo() {
      if (drag) return
      const entry = history.pop()
      if (!entry) return
      if (entry.kind === 'capture') {
        const { clip } = entry
        jobs.get(clip.id)?.abort()
        discard(clip)
        if (clip.state === 'saved') track(erase(clip))
        changed()
      } else {
        restoreRemoved(entry)
      }
    },
    removeSelected() {
      if (drag) return undefined
      const picked = [...selection.values()].filter(clip => clip.state !== 'pending' && !jobs.has(clip.id))
      if (!picked.length) return undefined
      const removed = new Set(picked)
      let write = 0
      for (let i = 0; i < clips.length; i++) {
        if (!removed.has(clips[i])) clips[write++] = clips[i]
      }
      clips.length = write
      for (const clip of picked) selection.delete(clip.id)
      if (anchor && removed.has(anchor)) anchor = undefined
      const entry: RemoveEntry = { kind: 'remove', clips: picked, picked }
      history.push(entry)
      changed()
      const savedIds = picked.filter(clip => clip.state === 'saved').map(clip => clip.id)
      if (savedIds.length) {
        enqueueWrite(async () => {
          try {
            await setHidden(savedIds, true)
          } catch {
            const index = history.indexOf(entry)
            if (index === -1) return
            history.splice(index, 1)
            clips.push(...entry.clips)
            clips.sort((a, b) => a.order - b.order)
            changed()
            error('本地删除失败，已保留这些摘录。请检查浏览器存储权限后重试。')
          }
        })
      }
      return {
        count: picked.length,
        restore() {
          if (drag) return
          const index = history.indexOf(entry)
          if (index === -1) return
          history.splice(index, 1)
          restoreRemoved(entry)
        },
      }
    },
    retry(id) {
      const images = unsaved.get(id)
      const clip = clips.find(item => item.id === id)
      if (images && clip && !jobs.has(id)) enqueue(clip, async () => images)
    },
    async settle() {
      while (pending.size) await Promise.all(pending)
    },
    toggle(id, shift) {
      const clip = clips.find(item => item.id === id)
      if (!clip || clip.state === 'pending') return
      if (shift && anchor) {
        const start = clips.indexOf(anchor)
        const end = clips.indexOf(clip)
        for (let i = Math.min(start, end); i <= Math.max(start, end); i++) {
          const item = clips[i]
          if (item.state !== 'pending') selection.set(item.id, item)
        }
      } else if (!selection.delete(id)) {
        selection.set(id, clip)
      }
      anchor = clip
      changed()
    },
    dragStart(id) {
      const start = id === undefined ? undefined : clips.find(item => item.id === id)
      if (id !== undefined && !start) return
      const mode: 'add' | 'remove' = start && selection.has(start.id) ? 'remove' : 'add'
      drag = {
        mode,
        snapshot: [...selection.values()],
        snapshotAnchor: anchor,
      }
      if (start) updateBox(start, start)
    },
    dragOver(fromId, toId) {
      if (!drag) return
      const find = (id?: string) => id === undefined ? undefined : clips.find(item => item.id === id)
      updateBox(find(fromId), find(toId))
    },
    dragEnd(cancel) {
      if (!drag) return
      const { snapshot, snapshotAnchor } = drag
      drag = undefined
      if (!cancel) return
      const live = new Set(clips)
      const next = snapshot.filter(clip => live.has(clip))
      const nextAnchor = snapshotAnchor && live.has(snapshotAnchor) ? snapshotAnchor : undefined
      applySelection(next, nextAnchor)
    },
    clearSelection() {
      selection.clear()
      anchor = undefined
      changed()
    },
    forSource(id) {
      return clips.filter(clip => clip.source.id === id && clip.state !== 'pending')
        .sort((a, b) => a.page - b.page || a.order - b.order)
    },
    async read(id, kind) {
      return unsaved.get(id)?.[kind] ?? readImage(id, kind)
    },
    handleFor(id) {
      return handles.get(id)
    },
    remember(source, handle) {
      handles.set(source.id, handle)
      if (clips.some(clip => clip.source.id === source.id && clip.state === 'saved')) {
        pendingHandles.delete(source.id)
        void saveHandle(source.id, handle).catch(() => {})
      } else {
        pendingHandles.add(source.id)
      }
    },
    forget(id) {
      handles.delete(id)
      pendingHandles.delete(id)
      void removeHandle(id).catch(() => {})
    },
  }
}
