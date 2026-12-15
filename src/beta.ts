import type { OfflineUI, PortableLibrary } from './contracts'
import { el } from './view'

interface Actions {
  busy(): boolean
  hasBook(): boolean
  backup(): Promise<number>
  restore(file: File): Promise<number>
}

export function libraryTools(library: PortableLibrary, actions: Actions): OfflineUI {
  const dialog = el<HTMLDialogElement>('library-tools')
  const picker = el<HTMLInputElement>('backup-file')
  const message = el('transfer-state')
  let working = false
  let switching = false

  function report(text: string, warning = false) {
    message.textContent = text
    message.classList.toggle('warning', warning)
  }

  const unreadable = '读不到原有摘录库。请先下载未保存的图片，再检查网站存储权限并重新打开。'
  if (!library.readable) {
    el('storage-note').textContent = '无法读取摘录库'
    el('storage-note').classList.add('warning')
  } else {
    void navigator.storage?.persist?.().then(granted => {
      el('storage-policy').textContent = granted
        ? '已启用持久存储。清除网站数据仍会丢失摘录，请定期备份。'
        : '浏览器可能在空间紧张时移除摘录，清除网站数据也会丢失摘录。请定期备份。'
    }).catch(() => {}) // Persistence is optional.
  }

  function controls() {
    el('backup').disabled = el('restore').disabled = working || switching || !library.readable
    for (const id of ['tools-close', 'install', 'retry-offline', 'refresh']) el(id).disabled = working || switching
  }
  const offline = el('offline-entry')
  offline.hidden = !import.meta.env.PROD || location.origin !== 'https://tidesnip.aswaveby.com'
  el('manage').onclick = offline.onclick = () => {
    controls()
    report(library.readable ? '' : unreadable, !library.readable)
    dialog.showModal()
  }
  el('tools-close').onclick = () => dialog.close()
  dialog.oncancel = event => { if (working || switching) event.preventDefault() }

  async function transfer(file?: File) {
    if (working || switching || !library.readable) return
    if (actions.busy()) return report('文件正在处理，请稍后再试。', true)
    working = true
    controls()
    report(file ? '正在检查并恢复备份，请保持页面打开…' : '正在核对摘录和图片，请保持页面打开…')
    try {
      if (file) {
        const count = await actions.restore(file)
        report(`已恢复 ${count} 张摘录。请核对图片和页码，再决定是否停用原来的摘录库。`)
      } else {
        const count = await actions.backup()
        report(`已生成含 ${count} 张摘录的备份。请确认文件已下载，再关闭页面。`)
      }
    } catch (cause) {
      report(cause instanceof Error && !(cause instanceof DOMException)
        ? cause.message : '操作未完成。请检查文件、浏览器存储权限和可用空间后重试。', true)
    } finally {
      working = false
      controls()
    }
  }

  el('backup').onclick = () => void transfer()
  el('restore').onclick = () => {
    if (actions.busy()) return report('文件正在处理，请稍后再试。', true)
    if (library.clips.length) return report('这里已有摘录。只能恢复到空库，现有摘录不会被覆盖。', true)
    if (actions.hasBook()) return report('请先关闭阅读区的 PDF，再恢复摘录库。', true)
    if (library.dirty || library.canUndo) return report('还有未完成的操作或可撤销的摘录。请先检查并保管好原有内容。', true)
    picker.click()
  }
  picker.onchange = () => {
    const file = picker.files?.[0]
    picker.value = ''
    if (file) void transfer(file)
  }
  picker.oncancel = () => report('已取消选择，摘录库未变。')

  window.addEventListener('beforeunload', event => {
    if (working || library.dirty) {
      event.preventDefault()
      event.returnValue = true
    }
  })

  function offlineAction(id: string, run?: () => Promise<void>) {
    const button = el(id)
    button.hidden = !run
    button.onclick = run ? async () => {
      if (id === 'refresh') {
        switching = true
        controls()
      }
      button.disabled = true
      try { await run() }
      catch { report('操作未完成，请检查网络连接和浏览器设置后重试。', true) }
      finally {
        if (id === 'refresh') {
          switching = false
          controls()
        } else button.disabled = working || switching
      }
    } : null
  }
  return {
    status(text) {
      offline.title = text
      el('offline-tools').hidden = false
      el('offline-state').textContent = text
    },
    install(run) { offlineAction('install', run) },
    retry(run) { offlineAction('retry-offline', run) },
    update(run) {
      offline.textContent = run ? '新版就绪' : '离线使用'
      offline.classList.toggle('has-update', !!run)
      offlineAction('refresh', run)
    },
    canRefresh() {
      if (!working && !actions.busy() && !library.dirty) return true
      report('请先完成操作并重试保存。无法保存时，请下载图片或备份后手动刷新。', true)
      return false
    },
  }
}
