import { uiText } from './ui-text'

export type Lang = 'zh' | 'en'

type Text = string | ((...args: never[]) => string)

const storageKey = 'tidesnip-lang'
const listeners = new Set<() => void>()

function parse(value: string | null | undefined): Lang | undefined {
  const code = value?.trim().toLowerCase()
  return code === 'zh' || code === 'en' ? code : undefined
}

function stored(): Lang | undefined {
  try { return parse(localStorage.getItem(storageKey)) } catch { return undefined }
}

function remember(value: Lang) {
  try { localStorage.setItem(storageKey, value) } catch { /* The choice still applies to this page. */ }
}

function fromBrowser(): Lang {
  const tags = navigator.languages?.length ? navigator.languages : [navigator.language]
  for (const tag of tags) {
    const code = tag?.toLowerCase() ?? ''
    if (code.startsWith('zh')) return 'zh'
    if (code.startsWith('en')) return 'en'
  }
  return 'en'
}

// A website link (?lang=en) wins and is remembered. The offline service only answers
// "/" without a query, so drop the query at once and keep the hash.
function fromLink(): Lang | undefined {
  if (!new URLSearchParams(location.search).has('lang')) return undefined
  const value = parse(new URLSearchParams(location.search).get('lang'))
  try { history.replaceState(history.state, '', location.pathname + location.hash) } catch { /* Keep the address. */ }
  if (value) remember(value)
  return value
}

let current: Lang = fromLink() ?? stored() ?? fromBrowser()

export function lang(): Lang {
  return current
}

function translate(root: ParentNode, table: Record<string, string | undefined>) {
  for (const node of root.querySelectorAll('[data-i18n]')) {
    const text = table[node.getAttribute('data-i18n')!]
    if (text !== undefined) node.textContent = text
  }
  // Only for fixed strings from ui-text.ts that carry <kbd> or <br>.
  for (const node of root.querySelectorAll('[data-i18n-html]')) {
    const html = table[node.getAttribute('data-i18n-html')!]
    if (html !== undefined) node.innerHTML = html
  }
  for (const node of root.querySelectorAll('[data-i18n-attr]')) {
    for (const pair of node.getAttribute('data-i18n-attr')!.trim().split(/\s+/)) {
      const colon = pair.indexOf(':')
      const text = colon > 0 ? table[pair.slice(colon + 1)] : undefined
      if (text !== undefined) node.setAttribute(pair.slice(0, colon), text)
    }
  }
}

function apply() {
  const table = uiText[current] as Record<string, string | undefined>
  document.documentElement.lang = current === 'zh' ? 'zh-CN' : 'en'
  document.title = uiText[current].pageTitle
  translate(document, table)
  // Cards cloned later from templates start in the current language.
  for (const template of document.querySelectorAll('template')) translate(template.content, table)
  for (const button of document.querySelectorAll('[data-set-lang]')) {
    button.setAttribute('aria-pressed', String(button.getAttribute('data-set-lang') === current))
  }
}

/** Static text is translated first, then listeners redo the text that scripts own. */
export function setLang(next: Lang): void {
  if (next === current) return
  current = next
  remember(next)
  apply()
  for (const listener of [...listeners]) {
    try { listener() } catch (error) { console.error(error) }
  }
}

export function onLang(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** One table per module: en must have the same keys and signatures as zh. */
export function messages<T extends Record<string, Text>>(zh: T, en: NoInfer<{ [K in keyof T]: T[K] }>): () => T {
  return () => current === 'en' ? en as T : zh
}

document.addEventListener('click', event => {
  const button = event.target instanceof Element ? event.target.closest('[data-set-lang]') : null
  const next = parse(button?.getAttribute('data-set-lang'))
  if (next) setLang(next)
})

// Runs before main.ts renders anything; base.css keeps the page hidden until then.
apply()
document.documentElement.setAttribute('data-i18n-ready', '')
