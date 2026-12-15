import type { Clip, Images, Source } from '../contracts'

type Metadata = Omit<Clip, 'source' | 'state'> & { sourceId: string; hidden?: true }

const imageStores = ['thumbnail', 'png']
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
      reject(new Error('本地资料库正被其他窗口占用。'))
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
    if (!source) throw new Error('找不到摘录对应的来源。')
    restored.push({ ...clip, source, state: 'saved' })
  }
  restored.sort((a, b) => a.order - b.order)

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

  if (!hiddenIds.length && !emptySourceIds.length && !staleHandleKeys.length) {
    return { sources: sources.result, clips: restored, handles }
  }

  try {
    const clean = db.transaction(['sources', 'clips', ...imageStores, 'handles'], 'readwrite')
    const sourceStore = clean.objectStore('sources')
    for (const id of emptySourceIds) sourceStore.delete(id)
    for (const id of hiddenIds) {
      for (const name of ['clips', ...imageStores]) clean.objectStore(name).delete(id)
    }
    const cleanHandles = clean.objectStore('handles')
    for (const key of new Set<IDBValidKey>([...emptySourceIds, ...staleHandleKeys])) {
      cleanHandles.delete(key)
    }
    await complete(clean)
  } catch {
    return { sources: sources.result, clips: restored, handles }
  }

  const keptSources = sources.result.filter(source => activeSources.has(source.id))
  const keptHandles = new Map<string, FileSystemFileHandle>()
  for (const [id, handle] of handles) {
    if (activeSources.has(id)) keptHandles.set(id, handle)
  }
  return { sources: keptSources, clips: restored, handles: keptHandles }
}

export async function save(clip: Clip, images: Images, signal: AbortSignal) {
  const db = await database()
  signal.throwIfAborted()
  const { id, source, page, rect, order, width, height } = clip
  const metadata: Metadata = { id, sourceId: source.id, page, rect, order, width, height }
  const tx = db.transaction(['sources', 'clips', ...imageStores], 'readwrite')
  try {
    tx.objectStore('sources').put(source)
    tx.objectStore('clips').add(metadata)
    tx.objectStore('thumbnail').add(images.thumbnail, id)
    tx.objectStore('png').add(images.png, id)
  } catch (cause) {
    // Synchronous clone errors must also roll back earlier requests.
    tx.abort()
    throw cause
  }
  const cancel = () => {
    try { tx.abort() } catch { /* Already committed. The caller will delete the clip. */ }
  }
  signal.addEventListener('abort', cancel)
  try {
    await complete(tx)
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}

export async function remove(id: string) {
  const db = await database()
  const tx = db.transaction(['clips', ...imageStores], 'readwrite')
  for (const name of ['clips', ...imageStores]) tx.objectStore(name).delete(id)
  await complete(tx)
}

export async function setHidden(ids: readonly string[], hidden: boolean) {
  if (!ids.length) return
  const db = await database()
  const tx = db.transaction('clips', 'readwrite')
  const store = tx.objectStore('clips')
  for (const id of ids) {
    const request: IDBRequest<Metadata | undefined> = store.get(id)
    request.onsuccess = () => {
      const row = request.result
      if (!row) return
      if (hidden) {
        row.hidden = true
      } else {
        delete row.hidden
      }
      store.put(row)
    }
  }
  await complete(tx)
}

export async function readImage(id: string, kind: 'png' | 'thumbnail'): Promise<Blob> {
  const db = await database()
  const tx = db.transaction(kind)
  const request = tx.objectStore(kind).get(id)
  await complete(tx)
  if (!(request.result instanceof Blob)) throw new Error('找不到这张摘录的图片。')
  return request.result
}

export async function saveHandle(sourceId: string, handle: FileSystemFileHandle) {
  const db = await database()
  const tx = db.transaction('handles', 'readwrite')
  tx.objectStore('handles').put(handle, sourceId)
  await complete(tx)
}

export async function removeHandle(sourceId: string) {
  const db = await database()
  const tx = db.transaction('handles', 'readwrite')
  tx.objectStore('handles').delete(sourceId)
  await complete(tx)
}
