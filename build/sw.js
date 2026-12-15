// writeOffline prefixes this script with the build ID and path → SHA-256 table.
if (self.location.origin !== 'https://tidesnip.aswaveby.com') throw new Error('Unexpected origin')

const prefix = 'tidesnip-static-'
const cacheName = prefix + build
const paths = Object.keys(files)

async function readStatic(path, signal) {
  const response = await fetch(path, {
    cache: 'no-cache', mode: 'same-origin', credentials: 'omit', redirect: 'error',
    referrerPolicy: 'no-referrer', signal,
  })
  const type = response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase()
  if (response.status !== 200 || (path === '/') !== (type === 'text/html')
    || (/\.m?js$/.test(path) && type !== 'text/javascript' && type !== 'application/javascript')
    || (path.endsWith('.css') && type !== 'text/css')
    || (path.endsWith('.wasm') && type !== 'application/wasm')) {
    throw new Error('Unexpected static response')
  }
  return response
}

async function download(path, signal) {
  const response = await readStatic(path, signal)
  const hash = await crypto.subtle.digest('SHA-256', await response.clone().arrayBuffer())
  if ('sha256-' + btoa(String.fromCharCode(...new Uint8Array(hash))) !== files[path]) {
    throw new Error('Static resource version mismatch')
  }
  return response
}

async function missing(cache) {
  const present = new Set((await cache.keys()).map(key => key.url))
  return paths.filter(path => !present.has(self.location.origin + path))
}

// A failed install never activates or modifies the serving build. Limit concurrent
// requests, especially for the many small CMaps. Repairs reuse verified entries.
async function prepare() {
  const cache = await caches.open(cacheName)
  const queue = await missing(cache)
  const fresh = queue.length === paths.length
  const stop = new AbortController()
  async function consume() {
    while (queue.length && !stop.signal.aborted) {
      const path = queue.shift()
      const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(30_000)])
      await cache.put(path, await download(path, signal))
    }
  }
  try {
    await Promise.all(Array.from({ length: Math.min(8, queue.length) }, consume))
  } catch (error) {
    stop.abort()
    if (fresh) await caches.delete(cacheName)
    throw error
  }
}

let firstInstall = false
self.addEventListener('install', event => {
  firstInstall = !self.registration.active
  event.waitUntil(prepare())
})

self.addEventListener('activate', event => event.waitUntil((async () => {
  // First-time visitors should be able to disconnect without reloading. Updates
  // leave other windows alone, including pages opened with a cache-bypassing reload.
  if (firstInstall) await self.clients.claim()
  for (const name of await caches.keys()) {
    if (name.startsWith(prefix) && name !== cacheName) await caches.delete(name)
  }
})()))

async function serve(path, navigation) {
  const cached = await caches.match(path, { cacheName })
  // An evicted home page must not pin navigation to a release no longer on the
  // server. Bootstrap from same-origin HTML without writing it to this cache.
  if (navigation && path === '/' && !cached) {
    return readStatic(path, AbortSignal.timeout(30_000))
  }
  // Check the canonical page on each visit, but keep the active release together
  // until an entire replacement is ready and the user chooses to switch.
  if (path === '/' && cached && self.navigator.onLine) {
    return download(path, AbortSignal.timeout(3000)).catch(() => cached)
  }
  return cached ?? download(path, AbortSignal.timeout(30_000))
}

self.addEventListener('fetch', event => {
  const request = event.request
  if (request.method !== 'GET' || request.headers.has('Range')) return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin || url.search || !Object.hasOwn(files, url.pathname)) return
  event.respondWith(serve(url.pathname, request.mode === 'navigate'))
})

let repair
async function respond(event) {
  if (event.data === 'prepare') {
    repair ??= prepare().finally(() => { repair = undefined })
    await repair
  } else if ((await missing(await caches.open(cacheName))).length) {
    return { state: 'failed' }
  }
  if (event.data === 'apply') {
    // A waiting worker cannot see the old worker's windows without includeUncontrolled.
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    if (windows.some(client => client.id !== event.source.id)) return { state: 'other-tabs' }
    await self.skipWaiting()
  }
  return { state: 'ready', build }
}

self.addEventListener('message', event => {
  if (event.origin !== self.location.origin || event.source?.type !== 'window'
    || !event.ports[0] || !['check', 'prepare', 'apply'].includes(event.data)) return
  event.waitUntil(respond(event).catch(() => ({ state: 'failed' }))
    .then(result => event.ports[0].postMessage(result)))
})
