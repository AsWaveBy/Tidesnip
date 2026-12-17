import type { Clip, Images, PortableLibrary, RenderClip } from './contracts'
import { messages } from './i18n'
import {
  compareClips, importEmpty, LibraryConflict, protectChanges, readImage, readSnapshot, remove, removeHandle,
  restore, save, saveHandle, setHidden,
} from './storage/indexed-db'

const text = messages({
  restoreFailed: '暂时无法读取本地摘录。仍可截取，请在关闭前导出未保存的图片。',
  processFailed: '摘录处理失败，请检查卡片状态。',
  undoUnsaved: (count: number) => `撤销的 ${count} 张摘录未保存。请勿刷新，先备份或下载标为未保存的图片，再重试。`,
  eraseFailed: '本地删除失败，已保留这张摘录。请检查浏览器存储权限后再撤销。',
  captureFailed: '截取失败，请重新框选。',
  unreadableLibrary: '原有摘录库读取失败。请下载本页未保存的图片，再刷新页面。',
  saveFailed: '摘录未保存。请检查浏览器存储权限和可用空间后重试，或在关闭前下载。',
  backupUnreadable: '无法读取原有摘录库。请先下载本页未保存的图片，再刷新重试。',
  backupWhileImporting: '正在恢复摘录，请稍后再备份。',
  backupPending: (code: string, page: number) => `${code} 第 ${page} 页的摘录未生成，未完成备份。`,
  backupEmpty: '还没有可备份的摘录。',
  importUnreadable: '无法确认本地库是否为空。请检查浏览器存储权限，刷新后再恢复。',
  importBusy: '请等待当前操作结束后再恢复。',
  importUnsaved: '有未保存的摘录，请先下载图片或备份，暂时无法恢复。',
  importNotEmpty: '仅能恢复到空库，已有摘录不会被覆盖。',
  importHasUndo: '还有可撤销的删除。请先撤销，或确认不再需要后刷新页面。',
  importEmptyBackup: '备份中没有可恢复的摘录。',
  importDuplicateIds: '备份中的来源或摘录编号重复，无法恢复。',
  importMissingSource: '备份中的摘录缺少来源，无法恢复。',
  openWhileImporting: '正在恢复摘录，请稍后再打开原件。',
  ambiguousSource: '有多个来源与此文件相符，无法自动定位原文。',
  captureAfterImport: '请在恢复结束后重新打开原件再摘录。',
  removeFailed: '本地删除失败，已保留这些摘录。请检查浏览器存储权限后重试。',
  retryStillUnsaved: '这张摘录仍未保存。请勿刷新，先备份或下载图片。',
}, {
  restoreFailed: 'Could not read saved snips. You can still take snips, but export unsaved images before closing this page.',
  processFailed: 'Could not finish processing a snip. Check your snip list.',
  undoUnsaved: (count: number) => `${count} restored ${count === 1 ? 'snip was' : 'snips were'} not saved. Do not refresh yet; back up or download the unsaved images, then try again.`,
  eraseFailed: 'Could not delete the snip from local storage, so it was kept. Check browser storage permissions before undoing again.',
  captureFailed: 'Could not capture the snip. Please drag to select again.',
  unreadableLibrary: 'Could not read the existing library. Download unsaved images on this page before refreshing.',
  saveFailed: 'Snip was not saved. Check browser storage permissions and free space to retry, or download it before closing.',
  backupUnreadable: 'Could not read the existing library. Download unsaved images on this page, then refresh and try again.',
  backupWhileImporting: 'A restore is in progress. Please wait before creating a backup.',
  backupPending: (code: string, page: number) => `The snip from ${code} · p. ${page} did not finish generating, so the backup was not created.`,
  backupEmpty: 'There are no snips to back up yet.',
  importUnreadable: 'Could not check whether the local library is empty. Check browser storage permissions and refresh before restoring.',
  importBusy: 'Wait for the current action to finish before restoring.',
  importUnsaved: 'Some snips are not saved. Download their images or create a backup before restoring.',
  importNotEmpty: 'Backups can only be restored into an empty library. Existing snips will not be overwritten.',
  importHasUndo: 'There are deleted snips waiting for undo. Undo them, or refresh the page if you no longer need them.',
  importEmptyBackup: 'This backup has no snips to restore.',
  importDuplicateIds: 'This backup contains duplicate source or snip IDs and cannot be restored.',
  importMissingSource: 'A snip in this backup is missing its source and cannot be restored.',
  openWhileImporting: 'A restore is in progress. Wait before opening a PDF.',
  ambiguousSource: 'Multiple saved sources match this PDF, so Tidesnip cannot jump to the original automatically.',
  captureAfterImport: 'Reopen the PDF after the restore finishes before taking snips.',
  removeFailed: 'Could not delete snips from local storage, so they were kept. Check browser storage permissions and try again.',
  retryStillUnsaved: 'This snip is still unsaved. Do not refresh yet; back up or download the image first.',
})

type RemoveEntry = { kind: 'remove'; clips: Clip[]; release?: () => void }
type UndoEntry = { kind: 'capture'; clip: Clip } | RemoveEntry
type RedoCaptureEntry = { kind: 'capture'; clip: Clip; images?: Images; release?: () => void }
type RedoEntry = RedoCaptureEntry | { kind: 'remove'; clips: Clip[] }
type FailedUndoGroup = { clips: Clip[]; release?: () => void }

function sourceCode(index: number) {
  let code = ''
  do {
    code = String.fromCharCode(65 + index % 26) + code
    index = Math.floor(index / 26) - 1
  } while (index >= 0)
  return code
}

export async function openLibrary(changed: () => void, error: (message: string) => void): Promise<PortableLibrary> {
  const initial = await restore().catch(() => {
    error(text().restoreFailed)
  })
  let sources = initial?.sources ?? []
  let clips = initial?.clips ?? []
  // The visible list changes immediately. This set follows committed writes
  // in queue order so a change in another tab cannot be mistaken for ours.
  let saved = new Set(clips)
  const handles = initial?.handles ?? new Map<string, FileSystemFileHandle>()
  const pendingHandles = new Set<string>()
  let nextOrder = (initial?.lastOrder ?? 0) + 1
  // Opening a book without capturing anything can leave gaps in the saved codes.
  let restoredCodes = new Set(sources.map(source => source.code))
  let nextCode = 0
  const history: UndoEntry[] = []
  const redoStack: RedoEntry[] = []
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
  let importing = false
  const failedUndo = new Map<Clip, FailedUndoGroup>()
  let captureLock: Promise<() => void> | undefined

  function track(task: Promise<void>) {
    const done = task.catch(() => error(text().processFailed))
    pending.add(done)
    void done.then(() => pending.delete(done))
    return done
  }

  function enqueueWrite(task: () => Promise<void>) {
    writes = track(writes.then(task))
    return writes
  }

  async function settle() {
    while (pending.size) await Promise.all(pending)
  }

  function syncCaptureLock() {
    if (jobs.size || unsaved.size || failedUndo.size) {
      captureLock ??= protectChanges('capture').catch(() => () => {})
    } else {
      void captureLock?.then(release => release())
      captureLock = undefined
    }
  }

  function finishUndo(clip: Clip) {
    const entry = failedUndo.get(clip)
    if (!entry) return
    failedUndo.delete(clip)
    if (!entry.clips.some(item => failedUndo.has(item))) entry.release?.()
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
    finishUndo(clip)
    syncCaptureLock()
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

  function clearRedo() {
    if (!redoStack.length) return
    const dropped = redoStack.splice(0)
    for (const entry of dropped) {
      if (entry.kind === 'capture' && entry.clip.state === 'saved') {
        enqueueWrite(async () => {
          if (entry.release) {
            try {
              await remove(entry.clip, true)
              if (handles.has(entry.clip.source.id)) pendingHandles.add(entry.clip.source.id)
            } catch {
              // Row remains hidden and will be purged on a later startup once the lock releases.
            } finally {
              entry.release?.()
              entry.release = undefined
            }
          } else {
            await erase(entry.clip)
          }
        })
      }
    }
  }

  function hideClips(picked: Clip[]): RemoveEntry {
    const removed = new Set(picked)
    let write = 0
    for (let i = 0; i < clips.length; i++) {
      if (!removed.has(clips[i])) clips[write++] = clips[i]
    }
    clips.length = write
    for (const clip of picked) selection.delete(clip.id)
    if (anchor && removed.has(anchor)) anchor = undefined
    const entry: RemoveEntry = { kind: 'remove', clips: picked }
    history.push(entry)
    changed()
    const stored = picked.filter(clip => clip.state === 'saved')
    if (stored.length) {
      enqueueWrite(async () => {
        try {
          entry.release = await protectChanges('undo')
          await setHidden(stored, true)
          for (const clip of stored) saved.delete(clip)
        } catch (cause) {
          entry.release?.()
          entry.release = undefined
          const index = history.indexOf(entry)
          if (index === -1) return
          history.splice(index, 1)
          restoreRemoved(entry)
          error(cause instanceof LibraryConflict ? cause.message : text().removeFailed)
        }
      })
    }
    return entry
  }

  function restoreRemoved(entry: RemoveEntry) {
    for (const clip of entry.clips) clips.push(clip)
    clips.sort(compareClips)
    for (const clip of entry.clips) selection.set(clip.id, clip)
    const stored = entry.clips.filter(clip => clip.state === 'saved')
    if (stored.length) {
      enqueueWrite(async () => {
        if (!entry.release) return // The corresponding hide failed.
        try {
          await setHidden(stored, false)
          for (const clip of stored) saved.add(clip)
          entry.release()
        } catch {
          for (const clip of stored) {
            failedUndo.set(clip, entry)
            clip.state = 'unsaved'
          }
          syncCaptureLock()
          changed()
          error(text().undoUnsaved(stored.length))
        }
      })
    }
    changed()
  }

  async function erase(clip: Clip) {
    try {
      await remove(clip)
      saved.delete(clip)
      if (handles.has(clip.source.id)) pendingHandles.add(clip.source.id)
    } catch (cause) {
      // Keep the list honest if the browser could not delete a committed row.
      clips.push(clip)
      clips.sort(compareClips)
      changed()
      error(cause instanceof LibraryConflict ? cause.message : text().eraseFailed)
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
      error(cause instanceof Error ? cause.message : text().captureFailed)
      return
    }
    if (signal.aborted) return
    clip.width = images.width
    clip.height = images.height
    await enqueueWrite(async () => {
      try {
        if (!initial) throw new Error()
        await save(clip, images, signal, saved)
      } catch (cause) {
        if (signal.aborted) return
        clip.state = 'unsaved'
        unsaved.set(clip.id, images)
        if (!initial) error(text().unreadableLibrary)
        else error(cause instanceof LibraryConflict ? cause.message : text().saveFailed)
        return
      }
      clip.state = 'saved'
      saved.add(clip)
      unsaved.delete(clip.id)
      // Undo can land between the database commit and its completion event.
      if (signal.aborted) return erase(clip)
      if (pendingHandles.delete(clip.source.id)) {
        const handle = handles.get(clip.source.id)
        if (handle) await saveHandle(clip.source, handle).catch(() => {})
      }
    })
  }

  function enqueue(clip: Clip, render: RenderClip) {
    const job = new AbortController()
    jobs.set(clip.id, job)
    syncCaptureLock()
    // Only one high-resolution render may allocate a canvas at a time.
    queue = track(queue.then(() => generate(clip, render, job.signal)).finally(() => {
      jobs.delete(clip.id)
      syncCaptureLock()
      if (!job.signal.aborted) changed()
    }))
  }

  return {
    get clips() { return clips },
    readable: !!initial,
    get dirty() { return !!(pending.size || unsaved.size || importing || failedUndo.size) },
    async snapshot() {
      if (!initial) throw new Error(text().backupUnreadable)
      if (importing) throw new Error(text().backupWhileImporting)
      const expected = [...clips]
      await settle()
      const failed = expected.find(clip => clip.state === 'pending')
      if (failed) throw new Error(text().backupPending(failed.source.code, failed.page))
      const data = await readSnapshot(clips, unsaved, new Set(failedUndo.keys()))
      if (!data.clips.length) throw new Error(text().backupEmpty)
      return data
    },
    async importSnapshot(data) {
      if (!initial) throw new Error(text().importUnreadable)
      if (importing || pending.size || drag) throw new Error(text().importBusy)
      if (unsaved.size || failedUndo.size) throw new Error(text().importUnsaved)
      if (clips.length) throw new Error(text().importNotEmpty)
      if (history.length || redoStack.length) throw new Error(text().importHasUndo)
      if (!data.clips.length) throw new Error(text().importEmptyBackup)

      // Fresh local keys keep undo and file handles in older tabs from
      // targeting a restored copy. Index suffixes preserve tied order values.
      const importedSources = data.sources.map(({ name, code, fingerprint, pages, size }) =>
        ({ id: crypto.randomUUID(), name, code, fingerprint, pages, size }))
      const byId = new Map(data.sources.map((source, i) => [source.id, importedSources[i]]))
      if (byId.size !== data.sources.length || new Set(data.clips.map(clip => clip.id)).size !== data.clips.length) {
        throw new Error(text().importDuplicateIds)
      }
      const prefix = crypto.randomUUID()
      const digits = String(data.clips.length).length
      const restored: Clip[] = data.clips.map(({ sourceId, page, rect, order, width, height }, i) => {
        const source = byId.get(sourceId)
        if (!source) throw new Error(text().importMissingSource)
        const id = `${prefix}-${String(i).padStart(digits, '0')}`
        return { id, source, page, rect, order, width, height, state: 'saved' }
      })
      const restoredSaved = new Set(restored)
      const codes = new Set(data.sources.map(source => source.code))
      importing = true
      try {
        await importEmpty(importedSources, restored, data.clips)
        sources = importedSources
        clips = restored
        saved = restoredSaved
        restoredCodes = codes
        nextCode = 0
        nextOrder = restored.at(-1)!.order + 1
        handles.clear()
        pendingHandles.clear()
        selection.clear()
        anchor = undefined
      } finally {
        importing = false
      }
      changed()
    },
    get selected() { return [...selection.values()] },
    get canUndo() { return history.length > 0 },
    get canRedo() { return redoStack.length > 0 },
    get pendingDeletions() {
      let total = 0
      for (const entry of history) {
        if (entry.kind === 'remove') total += entry.clips.length
      }
      for (const entry of redoStack) {
        if (entry.kind === 'capture' && entry.clip.state === 'saved') total++
      }
      return total
    },
    sourceFor({ name, size, pages, fingerprint }) {
      if (importing) throw new Error(text().openWhileImporting)
      const matches = sources.filter(source =>
        source.fingerprint === fingerprint && source.size === size && source.pages === pages)
      if (matches.length > 1) throw new Error(text().ambiguousSource)
      if (matches.length === 1) return matches[0]
      let code = sourceCode(nextCode++)
      while (restoredCodes.has(code)) code = sourceCode(nextCode++)
      const source = { id: crypto.randomUUID(), code, name, size, pages, fingerprint }
      sources.push(source)
      return source
    },
    capture(source, { page, rect }, render) {
      if (importing || !sources.includes(source)) return error(text().captureAfterImport)
      clearRedo()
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
      if (drag || importing) return
      const entry = history.pop()
      if (!entry) return
      if (entry.kind === 'capture') {
        const { clip } = entry
        if (clip.state === 'pending' || jobs.has(clip.id)) {
          jobs.get(clip.id)?.abort()
          discard(clip)
          if (clip.state === 'saved') enqueueWrite(() => erase(clip))
        } else if (clip.state === 'saved') {
          discard(clip)
          const redoEntry: RedoCaptureEntry = { kind: 'capture', clip }
          redoStack.push(redoEntry)
          enqueueWrite(async () => {
            try {
              redoEntry.release = await protectChanges('undo')
              await setHidden([clip], true)
              saved.delete(clip)
            } catch (cause) {
              redoEntry.release?.()
              redoEntry.release = undefined
              const index = redoStack.indexOf(redoEntry)
              if (index === -1) return
              redoStack.splice(index, 1)
              clips.push(clip)
              clips.sort(compareClips)
              history.push({ kind: 'capture', clip })
              changed()
              error(cause instanceof LibraryConflict ? cause.message : text().eraseFailed)
            }
          })
        } else {
          const images = unsaved.get(clip.id)
          discard(clip)
          if (images) redoStack.push({ kind: 'capture', clip, images })
        }
        changed()
      } else {
        redoStack.push({ kind: 'remove', clips: entry.clips })
        restoreRemoved(entry)
      }
    },
    redo() {
      if (drag || importing) return
      const entry = redoStack.pop()
      if (!entry) return
      if (entry.kind === 'capture') {
        const { clip } = entry
        clips.push(clip)
        clips.sort(compareClips)
        history.push({ kind: 'capture', clip })
        if (clip.state === 'saved') {
          enqueueWrite(async () => {
            if (!entry.release) return // The corresponding hide failed.
            try {
              await setHidden([clip], false)
              saved.add(clip)
              entry.release()
              entry.release = undefined
            } catch {
              failedUndo.set(clip, { clips: [clip], release: entry.release })
              clip.state = 'unsaved'
              syncCaptureLock()
              changed()
              error(text().undoUnsaved(1))
            }
          })
        } else if (entry.images) {
          unsaved.set(clip.id, entry.images)
          syncCaptureLock()
        }
        changed()
      } else {
        const picked = entry.clips.filter(clip => clips.includes(clip) && clip.state !== 'pending' && !jobs.has(clip.id))
        if (!picked.length) {
          changed()
          return
        }
        hideClips(picked)
      }
    },
    removeSelected() {
      if (drag || importing) return undefined
      const picked = [...selection.values()].filter(clip => clip.state !== 'pending' && !jobs.has(clip.id))
      if (!picked.length) return undefined
      clearRedo()
      const entry = hideClips(picked)
      return {
        count: picked.length,
        restore() {
          if (drag || importing) return
          const index = history.indexOf(entry)
          if (index === -1) return
          history.splice(index, 1)
          clearRedo()
          restoreRemoved(entry)
        },
      }
    },
    retry(id) {
      if (importing || jobs.has(id)) return
      const images = unsaved.get(id)
      const clip = clips.find(item => item.id === id)
      if (!clip) return
      if (images) return enqueue(clip, async () => images)
      if (!failedUndo.has(clip)) return
      const job = new AbortController()
      jobs.set(id, job)
      enqueueWrite(async () => {
        try {
          if (job.signal.aborted) return
          await setHidden([clip], false)
          finishUndo(clip)
          saved.add(clip)
          clip.state = 'saved'
          if (job.signal.aborted) await erase(clip)
        } catch {
          error(text().retryStillUnsaved)
        } finally {
          jobs.delete(id)
          syncCaptureLock()
          changed()
        }
      })
    },
    settle,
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
      if (importing) return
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
    restoreSelection(ids) {
      if (drag || importing) return
      const byId = new Map(clips.map(clip => [clip.id, clip]))
      const next: Clip[] = []
      const seen = new Set<string>()
      for (const id of ids) {
        if (seen.has(id)) continue
        const clip = byId.get(id)
        if (!clip || clip.state === 'pending') continue
        seen.add(id)
        next.push(clip)
      }
      applySelection(next, next.at(-1))
    },
    forSource(id) {
      return clips.filter(clip => clip.source.id === id && clip.state !== 'pending')
        .sort((a, b) => a.page - b.page || compareClips(a, b))
    },
    async read(id, kind) {
      return unsaved.get(id)?.[kind] ?? readImage(id, kind)
    },
    handleFor(id) {
      return handles.get(id)
    },
    remember(source, handle) {
      if (importing || !sources.includes(source)) return
      handles.set(source.id, handle)
      if (clips.some(clip => clip.source.id === source.id && clip.state === 'saved')) {
        pendingHandles.delete(source.id)
        enqueueWrite(() => saveHandle(source, handle).catch(() => {}))
      } else {
        pendingHandles.add(source.id)
      }
    },
    forget(id) {
      if (importing) return
      handles.delete(id)
      pendingHandles.delete(id)
      if (initial) enqueueWrite(() => removeHandle(id).catch(() => {}))
    },
  }
}
