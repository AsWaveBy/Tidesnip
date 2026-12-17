import type { OfflineUI, PortableLibrary } from './contracts'
import { messages, onLang } from './i18n'
import { el } from './view'

const text = messages({
  unreadable: '读不到原有摘录库。请先下载未保存的图片，再检查网站存储权限并重新打开。',
  storageUnreadable: '无法读取摘录库',
  storagePersistent: '已启用持久存储。清除网站数据仍会丢失摘录，请定期备份。',
  storageTemporary: '浏览器可能在空间紧张时移除摘录，清除网站数据也会丢失摘录。请定期备份。',
  busy: '文件正在处理，请稍后再试。',
  restoring: '正在检查并恢复备份，请保持页面打开…',
  backingUp: '正在核对摘录和图片，请保持页面打开…',
  restored: (count: number) => `已恢复 ${count} 张摘录。请核对图片和页码，再决定是否停用原来的摘录库。`,
  backedUp: (count: number) => `已生成含 ${count} 张摘录的备份。请确认文件已下载，再关闭页面。`,
  transferFailed: '操作未完成。请检查文件、浏览器存储权限和可用空间后重试。',
  restoreHasClips: '这里已有摘录。只能恢复到空库，现有摘录不会被覆盖。',
  restoreHasBook: '请先关闭阅读区的 PDF，再恢复摘录库。',
  restorePending: '还有未完成的操作或可撤销的摘录。请先检查并保管好原有内容。',
  restoreCancelled: '已取消选择，摘录库未变。',
  offlineActionFailed: '操作未完成，请检查网络连接和浏览器设置后重试。',
  offlineEntry: '离线使用',
  updateEntry: '新版就绪',
  cannotRefresh: '请先完成操作并重试保存。无法保存时，请下载图片或备份后手动刷新。',
}, {
  unreadable: 'Could not read the existing library. Download unsaved images first, check site storage permissions, and reopen this page.',
  storageUnreadable: 'Cannot read library',
  storagePersistent: 'Persistent storage is enabled. Clearing site data still removes snips, so back up regularly.',
  storageTemporary: 'The browser may clear snips when storage runs low, and clearing site data removes them too. Back up regularly.',
  busy: 'Still working on a file. Please try again in a moment.',
  restoring: 'Checking and restoring backup. Keep this page open…',
  backingUp: 'Checking snips and images. Keep this page open…',
  restored: (count: number) => `Restored ${count} ${count === 1 ? 'snip' : 'snips'}. Check the images and page numbers before retiring the old library.`,
  backedUp: (count: number) => `Created a backup with ${count} ${count === 1 ? 'snip' : 'snips'}. Make sure the file finished downloading before closing this page.`,
  transferFailed: 'Operation did not finish. Check the file, browser storage permissions, and free space, then try again.',
  restoreHasClips: 'This library already has snips. Backups can only be restored into an empty library, so existing snips are never overwritten.',
  restoreHasBook: 'Close the open PDF before restoring a library.',
  restorePending: 'There are unfinished changes or snips waiting for undo. Check and save your current work first.',
  restoreCancelled: 'Restore cancelled. Your library was not changed.',
  offlineActionFailed: 'Action did not finish. Check your network connection and browser settings, then try again.',
  offlineEntry: 'Offline use',
  updateEntry: 'Update ready',
  cannotRefresh: 'Finish the current action and retry saving first. If saving still fails, download the images or create a backup, then refresh manually.',
})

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
  let persisted: boolean | undefined
  let statusMessage: (() => string) | undefined
  let hasUpdate = false

  function report(note: string, warning = false) {
    message.textContent = note
    message.classList.toggle('warning', warning)
  }

  function renderStorage() {
    if (!library.readable) {
      el('storage-note').textContent = text().storageUnreadable
      el('storage-note').classList.add('warning')
    }
    if (persisted !== undefined) {
      el('storage-policy').textContent = persisted ? text().storagePersistent : text().storageTemporary
    }
  }
  renderStorage()
  if (library.readable) {
    void navigator.storage?.persist?.().then(granted => {
      persisted = granted
      renderStorage()
    }).catch(() => {}) // Persistence is optional.
  }

  function controls() {
    el('backup').disabled = el('restore').disabled = working || switching || !library.readable
    for (const id of ['tools-close', 'install', 'retry-offline', 'refresh']) el(id).disabled = working || switching
  }
  const offline = el('offline-entry')
  offline.hidden = !import.meta.env.PROD || location.origin !== 'https://tidesnip.aswaveby.com'

  function renderOffline() {
    const showHint = hasUpdate && (library.clips.length > 0 || actions.hasBook())
    offline.textContent = showHint ? text().updateEntry : text().offlineEntry
    offline.classList.toggle('has-update', showHint)
    if (statusMessage) {
      const current = statusMessage()
      el('offline-state').textContent = current
      if (hasUpdate && !showHint) offline.removeAttribute('title')
      else offline.title = current
    }
  }

  onLang(() => {
    renderStorage()
    renderOffline()
  })

  el('manage').onclick = offline.onclick = () => {
    controls()
    report(library.readable ? '' : text().unreadable, !library.readable)
    dialog.showModal()
  }
  el('tools-close').onclick = () => dialog.close()
  dialog.oncancel = event => { if (working || switching) event.preventDefault() }

  async function transfer(file?: File) {
    if (working || switching || !library.readable) return
    if (actions.busy()) return report(text().busy, true)
    working = true
    controls()
    report(file ? text().restoring : text().backingUp)
    try {
      if (file) {
        const count = await actions.restore(file)
        report(text().restored(count))
      } else {
        const count = await actions.backup()
        report(text().backedUp(count))
      }
    } catch (cause) {
      report(cause instanceof Error && !(cause instanceof DOMException)
        ? cause.message : text().transferFailed, true)
    } finally {
      working = false
      controls()
    }
  }

  el('backup').onclick = () => void transfer()
  el('restore').onclick = () => {
    if (actions.busy()) return report(text().busy, true)
    if (library.clips.length) return report(text().restoreHasClips, true)
    if (actions.hasBook()) return report(text().restoreHasBook, true)
    if (library.dirty || library.canUndo || library.canRedo) return report(text().restorePending, true)
    picker.click()
  }
  picker.onchange = () => {
    const file = picker.files?.[0]
    picker.value = ''
    if (file) void transfer(file)
  }
  picker.oncancel = () => report(text().restoreCancelled)

  window.addEventListener('beforeunload', event => {
    if (working || library.dirty || library.pendingDeletions > 0) {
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
      catch { report(text().offlineActionFailed, true) }
      finally {
        if (id === 'refresh') {
          switching = false
          controls()
        } else button.disabled = working || switching
      }
    } : null
  }
  return {
    status(message) {
      statusMessage = message
      el('offline-tools').hidden = false
      renderOffline()
    },
    install(run) { offlineAction('install', run) },
    retry(run) { offlineAction('retry-offline', run) },
    update(run) {
      hasUpdate = !!run
      offlineAction('refresh', run)
      renderOffline()
    },
    canRefresh() {
      if (!working && !actions.busy() && !library.dirty) return true
      report(text().cannotRefresh, true)
      return false
    },
    refresh() {
      renderOffline()
    },
  }
}
