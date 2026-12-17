import type { Clip, Images, LibrarySnapshot, Source } from '../contracts'
import { messages } from '../i18n'

const text = messages({
  blocked: '本地资料库正被其他窗口占用。',
  conflict: '其他标签页已更改摘录库。请先下载本页需要保留的图片，确认后再刷新。',
  missingSource: '找不到摘录对应的来源。',
  missingImage: '找不到这张摘录的图片。',
  otherTabCapturesBackup: '其他标签页有正在生成或未保存的摘录。请先在该页面保存或下载图片，当前未生成备份。',
  unreadableImage: (code: string, page: number, kind: 'png' | 'thumbnail') =>
    `${code} 第 ${page} 页的${kind === 'png' ? '清晰图' : '缩略图'}无法读取，未生成备份。`,
  undoPendingBackup: '撤销的摘录尚未保存，备份未完成。请勿刷新，先导出所需图片。',
  unreadableBackup: '无法完整读取摘录库，未生成备份。',
  noSpace: '浏览器可用空间不足，请腾出空间后再恢复。',
  estimateFailed: '无法检查浏览器可用空间，请检查站点存储权限。',
  otherTabCapturesImport: '其他标签页有正在处理或未保存的摘录。请先检查这些内容，再恢复备份。',
  notEmptyImport: '本地库仍有数据或已被其他标签页更改。请先核对其他页面的摘录和可撤销的删除，确认后再试。',
  importAborted: '恢复中断，未写入摘录。请检查浏览器存储权限和可用空间。',
}, {
  blocked: 'The local library is in use by another tab or window.',
  conflict: 'Another tab changed the library. Download any images you want to keep on this page, then refresh.',
  missingSource: 'Could not find the source for a saved snip.',
  missingImage: 'Could not find the image for this snip.',
  otherTabCapturesBackup: 'Another tab has snips that are still generating or unsaved. Save or download them there first; no backup was created.',
  unreadableImage: (code: string, page: number, kind: 'png' | 'thumbnail') =>
    `Could not read the ${kind === 'png' ? 'full image' : 'thumbnail'} for ${code} · p. ${page}, so no backup was created.`,
  undoPendingBackup: 'Restored snips have not been saved yet, so the backup did not finish. Do not refresh; export the images you need first.',
  unreadableBackup: 'Could not read the full library, so no backup was created.',
  noSpace: 'Not enough browser storage space. Free up space and try restoring again.',
  estimateFailed: 'Could not check available browser storage. Check storage permissions for this site.',
  otherTabCapturesImport: 'Another tab has snips being processed or unsaved. Check that tab before restoring a backup.',
  notEmptyImport: 'The local library is not empty or was changed in another tab. Check other tabs for snips or pending undo items, then try again.',
  importAborted: 'Restore was interrupted and no snips were written. Check browser storage permissions and free space.',
})

type Metadata = Omit<Clip, 'source' | 'state'> & { sourceId: string; hidden?: true }

const imageStores = ['thumbnail', 'png']
const stores = ['sources', 'clips', ...imageStores, 'handles']
const undoLock = 'tidesnip:undo'
const captureLock = 'tidesnip:captures'
let connection: Promise<IDBDatabase> | undefined

function database(): Promise<IDBDatabase> {
  if (connection) return connection
  connection = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('tidesnip', 2)
    request.onupgradeneeded = (event) => {
      const db = request.result
      if (event.oldVersion < 1) {
        const sources = db.createObjectStore('sources', { keyPath: 'id' })
        sources.createIndex('code', 'code', { unique: true })
        sources.createIndex('identity', ['fingerprint', 'size', 'pages'], { unique: true })
        db.createObjectStore('clips', { keyPath: 'id' })
        for (const name of imageStores) db.createObjectStore(name)
      }
      if (event.oldVersion < 2) {
        db.createObjectStore('handles')
      }
    }
    request.onerror = () => reject(request.error)
    request.onblocked = () => {
      // A late success must not keep another tab from upgrading.
      request.onsuccess = () => request.result.close()
      reject(new Error(text().blocked))
    }
    request.onsuccess = () => {
      const db = request.result
      db.onclose = db.onversionchange = () => {
        connection = undefined
        db.close()
      }
      resolve(db)
    }
  }).catch((cause) => {
    connection = undefined
    throw cause
  })
  return connection
}

function complete(tx: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
  })
}

export class LibraryConflict extends Error {
  constructor() {
    super(text().conflict)
  }
}

// Check and mutate in the same transaction. Only metadata is loaded here.
async function withRows<T>(
  mode: 'readonly' | 'readwrite',
  action: (tx: IDBTransaction, sources: Source[], rows: Metadata[]) => T,
  signal?: AbortSignal,
) {
  const db = await database()
  signal?.throwIfAborted()
  const tx = db.transaction(stores, mode)
  const sources: IDBRequest<Source[]> = tx.objectStore('sources').getAll()
  const rows: IDBRequest<Metadata[]> = tx.objectStore('clips').getAll()
  let result: T
  let failure: unknown
  rows.onsuccess = () => {
    try {
      result = action(tx, sources.result, rows.result)
    } catch (cause) {
      // Even a synchronous exception after the first successful add must roll back.
      failure = cause
      tx.abort()
    }
  }
  const cancel = () => {
    try { tx.abort() } catch { /* Already committed. The caller will delete the clip. */ }
  }
  signal?.addEventListener('abort', cancel)
  try {
    await complete(tx)
    return result!
  } catch (cause) {
    throw failure ?? cause
  } finally {
    signal?.removeEventListener('abort', cancel)
  }
}

// Other tabs must not import over captures still in memory, or purge rows
// while this tab can undo a deletion. The browser releases locks on close.
export async function protectChanges(kind: 'undo' | 'capture') {
  if (!navigator.locks) return () => {}
  return new Promise<() => void>((resolve, reject) => {
    navigator.locks.request(kind === 'undo' ? undoLock : captureLock, { mode: 'shared' }, () =>
      new Promise<void>(release => resolve(release))).catch(reject)
  })
}

// Old tabs could independently assign the same order. Preserve the original
// IndexedDB string key order on reload, undo and export.
export function compareClips(a: Clip, b: Clip) {
  return a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}

function sameSource(a: Source | undefined, b: Source) {
  return a?.id === b.id && a.name === b.name && a.code === b.code && a.size === b.size
    && a.pages === b.pages && a.fingerprint === b.fingerprint
}

function checkClip(row: Metadata | undefined, clip: Clip, hidden = false) {
  if (!row || !!row.hidden !== hidden || row.sourceId !== clip.source.id ||
      row.page !== clip.page || row.order !== clip.order || row.width !== clip.width ||
      row.height !== clip.height || row.rect.x !== clip.rect.x || row.rect.y !== clip.rect.y ||
      row.rect.width !== clip.rect.width || row.rect.height !== clip.rect.height) {
    throw new LibraryConflict()
  }
}

function checkCurrent(sources: Source[], rows: Metadata[], expected: ReadonlySet<Clip>) {
  const visible = new Map(rows.filter(row => !row.hidden).map(row => [row.id, row]))
  if (visible.size !== expected.size) throw new LibraryConflict()
  const byId = new Map(sources.map(source => [source.id, source]))
  for (const clip of expected) {
    checkClip(visible.get(clip.id), clip)
    if (!sameSource(byId.get(clip.source.id), clip.source)) throw new LibraryConflict()
  }
}

function deleteClip(tx: IDBTransaction, id: string) {
  for (const name of ['clips', ...imageStores]) tx.objectStore(name).delete(id)
}

export async function restore() {
  const db = await database()
  const tx = db.transaction(['sources', 'clips', 'handles'])
  const sources: IDBRequest<Source[]> = tx.objectStore('sources').getAll()
  const clips: IDBRequest<Metadata[]> = tx.objectStore('clips').getAll()
  const handleStore = tx.objectStore('handles')
  const handleKeys = handleStore.getAllKeys()
  const handleValues = handleStore.getAll()
  await complete(tx)

  const byId = new Map(sources.result.map(source => [source.id, source]))
  const hiddenIds: string[] = []
  const restored: Clip[] = []
  for (const { sourceId, hidden, ...clip } of clips.result) {
    if (hidden) {
      hiddenIds.push(clip.id)
      continue
    }
    const source = byId.get(sourceId)
    if (!source) throw new Error(text().missingSource)
    restored.push({ ...clip, source, state: 'saved' })
  }
  restored.sort(compareClips)

  const handles = new Map<string, FileSystemFileHandle>()
  for (let i = 0; i < handleKeys.result.length; i++) {
    const key = handleKeys.result[i]
    const value: unknown = handleValues.result[i]
    if (typeof key === 'string' && value && typeof value === 'object') {
      handles.set(key, value as FileSystemFileHandle)
    }
  }

  const activeSources = new Set(restored.map(clip => clip.source.id))
  const emptySourceIds = sources.result.filter(source => !activeSources.has(source.id)).map(source => source.id)
  const staleHandleKeys = handleKeys.result.filter(key => typeof key !== 'string' || !activeSources.has(key))

  for (const id of handles.keys()) if (!activeSources.has(id)) handles.delete(id)
  let cleaned = false
  if (navigator.locks && (hiddenIds.length || emptySourceIds.length || staleHandleKeys.length)) {
    try {
      cleaned = await navigator.locks.request(undoLock, { ifAvailable: true }, async lock => {
        if (!lock) return false
        return withRows('readwrite', (clean, currentSources, rows) => {
          checkCurrent(currentSources, rows, new Set(restored))
          const hidden = new Set(rows.filter(row => row.hidden).map(row => row.id))
          if (hidden.size !== hiddenIds.length || hiddenIds.some(id => !hidden.has(id))) return false
          for (const id of hiddenIds) deleteClip(clean, id)
          for (const id of emptySourceIds) clean.objectStore('sources').delete(id)
          for (const key of staleHandleKeys) clean.objectStore('handles').delete(key)
          return true
        })
      })
    } catch { /* Without a lock or a successful recheck, defer cleanup to another startup. */ }
  }

  let lastOrder = restored.at(-1)?.order ?? 0
  if (!cleaned) for (const row of clips.result) lastOrder = Math.max(lastOrder, row.order)
  const kept = cleaned ? sources.result.filter(source => activeSources.has(source.id)) : sources.result
  return { sources: kept, clips: restored, handles, lastOrder }
}

function metadata(clip: Clip): Metadata {
  const { id, source, page, rect, order, width, height } = clip
  return { id, sourceId: source.id, page, rect, order, width, height }
}

function addClip(tx: IDBTransaction, clip: Clip, images: Images) {
  tx.objectStore('clips').add(metadata(clip))
  tx.objectStore('thumbnail').add(images.thumbnail, clip.id)
  tx.objectStore('png').add(images.png, clip.id)
}

export function save(clip: Clip, images: Images, signal: AbortSignal, saved: ReadonlySet<Clip>) {
  return withRows('readwrite', (tx, sources, rows) => {
    checkCurrent(sources, rows, saved)
    const current = sources.find(source => source.id === clip.source.id)
    if (!current) tx.objectStore('sources').add(clip.source)
    else if (!sameSource(current, clip.source)) throw new LibraryConflict()
    addClip(tx, clip, images)
  }, signal)
}

export function remove(clip: Clip, hidden = false) {
  return withRows('readwrite', (tx, sources, rows) => {
    checkClip(rows.find(row => row.id === clip.id), clip, hidden)
    const id = clip.source.id
    if (!sameSource(sources.find(source => source.id === id), clip.source)) throw new LibraryConflict()
    deleteClip(tx, clip.id)
    if (!rows.some(row => row.sourceId === id && row.id !== clip.id)) {
      tx.objectStore('sources').delete(id)
      tx.objectStore('handles').delete(id)
    }
  })
}

export function setHidden(clips: readonly Clip[], hidden: boolean) {
  return withRows('readwrite', (tx, sources, rows) => {
    const byId = new Map(rows.map(row => [row.id, row]))
    const bySource = new Map(sources.map(source => [source.id, source]))
    for (const clip of clips) {
      checkClip(byId.get(clip.id), clip, !hidden)
      if (!sameSource(bySource.get(clip.source.id), clip.source)) throw new LibraryConflict()
      const row = metadata(clip)
      if (hidden) row.hidden = true
      tx.objectStore('clips').put(row)
    }
  })
}

export async function readImage(id: string, kind: 'png' | 'thumbnail'): Promise<Blob> {
  const db = await database()
  const tx = db.transaction(kind)
  const request = tx.objectStore(kind).get(id)
  await complete(tx)
  if (!(request.result instanceof Blob)) throw new Error(text().missingImage)
  return request.result
}

export function saveHandle(source: Source, handle: FileSystemFileHandle) {
  return withRows('readwrite', (tx, sources, rows) => {
    if (sameSource(sources.find(item => item.id === source.id), source)
        && rows.some(row => row.sourceId === source.id && !row.hidden)) {
      tx.objectStore('handles').put(handle, source.id)
    }
  })
}

export async function removeHandle(sourceId: string) {
  const db = await database()
  const tx = db.transaction('handles', 'readwrite')
  tx.objectStore('handles').delete(sourceId)
  await complete(tx)
}

export async function readSnapshot(
  clips: readonly Clip[], unsaved: ReadonlyMap<string, Images>, failedUndo: ReadonlySet<Clip>,
): Promise<LibrarySnapshot> {
  if (navigator.locks) {
    const { held = [], pending = [] } = await navigator.locks.query()
    const captures = [...held, ...pending].filter(lock => lock.name === captureLock)
    if (captures.length > (unsaved.size || failedUndo.size ? 1 : 0)) {
      throw new Error(text().otherTabCapturesBackup)
    }
  }
  const sources = new Map<string, Source>()
  let unreadable: Error | undefined
  const cards = await withRows('readonly', (tx, stored, rows) => {
    checkCurrent(stored, rows, new Set(clips.filter(clip => clip.state === 'saved')))
    if (failedUndo.size) {
      const byId = new Map(rows.map(row => [row.id, row]))
      for (const clip of failedUndo) checkClip(byId.get(clip.id), clip, true)
    }
    return clips.map(clip => {
      const { source, page, id } = clip
      sources.set(source.id, source)
      const read = (kind: 'png' | 'thumbnail') => {
        const failure = () => new Error(text().unreadableImage(source.code, page, kind))
        const memory = unsaved.get(id)?.[kind]
        const request = clip.state === 'saved' || failedUndo.has(clip) ? tx.objectStore(kind).get(id) : undefined
        if (request) request.onerror = () => { unreadable ??= failure() }
        return (): Blob => {
          const image: unknown = request ? request.result : memory
          if (!(image instanceof Blob) || !image.size) throw failure()
          return image
        }
      }
      return { row: metadata(clip), png: read('png'), thumbnail: read('thumbnail') }
    })
  }).catch(cause => {
    if (failedUndo.size) throw unreadable ?? new Error(text().undoPendingBackup)
    if (cause instanceof LibraryConflict) throw cause
    throw unreadable ?? new Error(text().unreadableBackup)
  })
  return {
    sources: [...sources.values()],
    clips: cards.map(({ row, png, thumbnail }) => ({ ...row, png: png(), thumbnail: thumbnail() })),
  }
}

export async function importEmpty(sources: Source[], clips: Clip[], images: Images[]) {
  if (navigator.storage?.estimate) {
    const { quota, usage } = await navigator.storage.estimate().catch(() => {
      throw new Error(text().estimateFailed)
    })
    const bytes = images.reduce((total, clip) => total + clip.png.size + clip.thumbnail.size, 0)
    if (quota !== undefined && usage !== undefined && bytes > quota - usage) throw new Error(text().noSpace)
  }

  if (!navigator.locks) return commitImport(sources, clips, images)
  await navigator.locks.request(captureLock, { ifAvailable: true }, async lock => {
    if (!lock) throw new Error(text().otherTabCapturesImport)
    await commitImport(sources, clips, images)
  })
}

async function commitImport(sources: Source[], clips: Clip[], images: Images[]) {
  // Wait for the last count inside its success event. No asynchronous gap
  // between checking all five stores and inserting the validated backup.
  const db = await database()
  const tx = db.transaction(stores, 'readwrite')
  const counts = stores.map(name => tx.objectStore(name).count())
  let failure: unknown
  counts.at(-1)!.onsuccess = () => {
    try {
      if (counts.some(count => count.result !== 0)) {
        throw new Error(text().notEmptyImport)
      }
      for (const source of sources) tx.objectStore('sources').add(source)
      for (const [i, clip] of clips.entries()) addClip(tx, clip, images[i])
    } catch (cause) {
      failure = cause
      tx.abort()
    }
  }
  try {
    await complete(tx)
  } catch (cause) {
    const reason = failure ?? cause
    if (reason instanceof Error && reason.name === 'QuotaExceededError') throw new Error(text().noSpace)
    if (reason instanceof Error && !(reason instanceof DOMException)) throw reason
    throw new Error(text().importAborted)
  }
}
