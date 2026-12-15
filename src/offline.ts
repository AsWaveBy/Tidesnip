import type { OfflineUI } from './contracts'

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
    ui.status('本机版需保持本地服务运行。')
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
    ui.status('当前浏览器无法准备离线资源，联网时仍可使用。')
    return
  }

  const service = navigator.serviceWorker
  const page = document.querySelector<HTMLMetaElement>('meta[name="tidesnip-build"]')?.content
  let registration: ServiceWorkerRegistration
  let revision = 0
  const watched = new WeakSet<ServiceWorker>()

  function failed() {
    revision++
    ui.update()
    ui.status('离线资源准备失败。请检查网络和浏览器可用空间，再重新准备。')
    ui.retry(() => connect(true))
  }

  async function apply(worker: ServiceWorker) {
    if (!ui.canRefresh()) return
    if (worker === registration.waiting) {
      const reply = await request(worker, 'apply')
      if (reply.state === 'other-tabs') {
        return ui.status('请先保存摘录，关闭其他 Tidesnip 标签页和窗口，再刷新到新版本。')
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
      return ui.status('正在准备离线资源，请保持联网。')
    }
    const result = await request(worker, repair ? 'prepare' : 'check')
    if (revisionAtStart !== revision) return
    if (result.state !== 'ready') return failed()
    if (result.build !== page || worker === registration.waiting) {
      ui.status('新版本已就绪。请先保存摘录，刷新后需要重新打开 PDF。')
      ui.update(() => apply(worker))
    } else {
      ui.status('离线资源已就绪。断网后可重新打开本站，阅读新的本地 PDF。')
    }
  }

  async function connect(repair = false) {
    ui.status('正在准备离线资源，请保持联网。')
    try {
      const existing = await service.getRegistration('/')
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
