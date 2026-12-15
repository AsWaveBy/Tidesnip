import type { OfflineUI } from './contracts'
import { messages } from './i18n'

const text = messages({
  localOnly: '本机版需保持本地服务运行。',
  unsupported: '当前浏览器无法准备离线资源，联网时仍可使用。',
  failed: '离线资源准备失败。请检查网络和浏览器可用空间，再重新准备。',
  otherTabs: '请先保存摘录，关闭其他 Tidesnip 标签页和窗口，再刷新到新版本。',
  preparing: '正在准备离线资源，请保持联网。',
  updateReady: '新版本已下载。请先保存摘录，刷新后需要重新打开 PDF。',
  ready: '离线资源已就绪。断网后可重新打开本站，阅读新的本地 PDF。',
}, {
  localOnly: 'Keep the local server running when using the local copy.',
  unsupported: 'This browser cannot prepare offline files. Tidesnip still works online.',
  failed: 'Could not prepare offline files. Check your connection and browser storage, then try again.',
  otherTabs: 'Save your snips and close other Tidesnip tabs and windows before refreshing to the new version.',
  preparing: 'Preparing offline files. Stay online until this finishes.',
  updateReady: 'A new version has been downloaded. Save your snips first; you will need to reopen your PDF after refreshing.',
  ready: 'Offline files are ready. You can reopen this site offline and read new local PDFs.',
})

type Reply = { state: 'ready'; build: string } | { state: 'failed' | 'other-tabs' }

function request(worker: ServiceWorker, action: 'check' | 'prepare' | 'apply'): Promise<Reply> {
  return new Promise(resolve => {
    const channel = new MessageChannel()
    const timeout = window.setTimeout(() => finish({ state: 'failed' }), action === 'prepare' ? 120_000 : 15_000)
    function finish(reply: Reply) {
      window.clearTimeout(timeout)
      channel.port1.close()
      resolve(reply)
    }
    channel.port1.onmessage = event => finish(event.data)
    try { worker.postMessage(action, [channel.port2]) }
    catch { finish({ state: 'failed' }) }
  })
}

function activated(worker: ServiceWorker): Promise<boolean> {
  return new Promise(resolve => {
    const timeout = window.setTimeout(() => finish(false), 15_000)
    function finish(ok: boolean) {
      window.clearTimeout(timeout)
      worker.removeEventListener('statechange', check)
      resolve(ok)
    }
    function check() {
      if (worker.state === 'activated' || worker.state === 'redundant') finish(worker.state === 'activated')
    }
    worker.addEventListener('statechange', check)
    check()
  })
}

export function startOffline(ui: OfflineUI): void {
  if (!import.meta.env.PROD || location.origin !== 'https://tidesnip.aswaveby.com') {
    ui.status(() => text().localOnly)
    return
  }

  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault()
    const prompt = event as Event & { prompt(): Promise<unknown> }
    ui.install(async () => {
      ui.install()
      await prompt.prompt()
    })
  })
  window.addEventListener('appinstalled', () => ui.install())
  if (!('serviceWorker' in navigator)) {
    ui.status(() => text().unsupported)
    return
  }

  const service = navigator.serviceWorker
  const page = document.querySelector<HTMLMetaElement>('meta[name="tidesnip-build"]')?.content
  // First-time installs and uncontrolled loads never prompt for an update in this session.
  const controlled = !!service.controller
  let canUpdate: boolean | undefined
  let registration: ServiceWorkerRegistration
  let revision = 0
  const watched = new WeakSet<ServiceWorker>()

  function failed() {
    revision++
    ui.update()
    ui.status(() => text().failed)
    ui.retry(() => connect(true))
  }

  async function apply(worker: ServiceWorker) {
    if (!ui.canRefresh()) return
    if (worker === registration.waiting) {
      const reply = await request(worker, 'apply')
      if (reply.state === 'other-tabs') {
        return ui.status(() => text().otherTabs)
      }
      if (reply.state !== 'ready') return failed()
    }
    if (!await activated(worker) || registration.active !== worker) return sync()
    // Only this button can reload, and a write may have started during activation.
    if (ui.canRefresh()) location.reload()
  }

  async function sync(repair = false) {
    const revisionAtStart = ++revision
    const worker = [registration.installing, registration.waiting, registration.active]
      .find(candidate => candidate && candidate.state !== 'redundant')
    ui.retry()
    ui.update()
    if (!worker) return failed()
    if (!watched.has(worker)) {
      watched.add(worker)
      let previous = worker.state
      worker.addEventListener('statechange', () => {
        if (worker.state !== 'redundant') void sync()
        else if (previous === 'installing' && (!registration.installing || registration.installing === worker)) {
          if (registration.waiting) void sync()
          else failed()
        }
        previous = worker.state
      })
    }
    if (worker.state !== 'activated' && !(worker.state === 'installed' && registration.active)) {
      return ui.status(() => text().preparing)
    }
    const result = await request(worker, repair ? 'prepare' : 'check')
    if (revisionAtStart !== revision) return
    if (result.state !== 'ready') return failed()
    // Only a verified waiting build different from this page counts as a waiting update.
    // Never treat an active worker mismatch as an update: the page may be newer.
    if (canUpdate && registration.active && worker === registration.waiting && page && result.build !== page) {
      ui.status(() => text().updateReady)
      ui.update(() => apply(worker))
    } else {
      ui.status(() => text().ready)
    }
  }

  async function connect(repair = false) {
    ui.status(() => text().preparing)
    try {
      const existing = await service.getRegistration('/')
      canUpdate ??= controlled && !!existing?.active
      const current = existing?.active || existing?.installing || existing?.waiting
        ? existing : await service.register('/sw.js', { scope: '/', updateViaCache: 'none' })
      if (registration !== current) {
        registration = current
        current.addEventListener('updatefound', () => void sync())
      }
      if (current.active && navigator.onLine && !current.installing) {
        // A failed update check must not hide a working offline copy.
        try { await current.update() }
        catch { if (!current.active) return failed() }
      }
      await sync(repair)
    } catch {
      failed()
    }
  }

  window.addEventListener('online', () => void connect(true))
  void connect()
}
