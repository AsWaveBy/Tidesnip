export interface Identity {
  name: string
  size: number
  pages: number
  fingerprint: string
}

export interface Source extends Identity {
  id: string
  code: string
}

/** Relative to the unrotated PDF view box, bottom-left origin. */
export interface Rect { x: number; y: number; width: number; height: number }
export interface Location { page: number; rect: Rect }
export interface Images { png: Blob; thumbnail: Blob; width: number; height: number }
export type RenderClip = () => Promise<Images>
export interface ReaderEvents {
  position(page: number, zoom: number): void // percent, 100 = document scale
  capture(location: Location, render: RenderClip): void
  error(message: string): void
}
export interface OutlineItem { id: number; title: string; level: number }
export interface Reader {
  identity: Identity
  mount(scroller: HTMLElement): void
  setCapture(active: boolean): void
  goTo(page: number, highlight?: Rect): void
  zoomTo(percent: number): void
  fitWidth(): void
  outline(): Promise<readonly OutlineItem[]>
  goToOutline(id: number): Promise<void>
  destroy(): Promise<void>
}
export type OpenReader = (file: File, events: ReaderEvents) => Promise<Reader>

export interface Clip extends Location {
  id: string
  source: Source
  order: number
  width: number
  height: number
  state: 'pending' | 'saved' | 'unsaved'
}
export type ReadImage = (id: string, kind: 'png' | 'thumbnail') => Promise<Blob>
export interface Removal {
  count: number
  /** Brings back exactly this deletion; does nothing once undone or while dragging. */
  restore(): void
}
export interface Library {
  readonly clips: readonly Clip[] // oldest first
  readonly selected: readonly Clip[] // in selection order
  readonly canUndo: boolean // a capture or deletion from this session is left to undo
  readonly canRedo: boolean // an undone capture or deletion from this session is left to redo
  /** Number of session-hidden clips awaiting cleanup or still recoverable via undo/redo. */
  readonly pendingDeletions: number
  sourceFor(identity: Identity): Source // reuse unique match, never guess on ambiguity
  capture(source: Source, location: Location, render: RenderClip): void
  /** Undoes the latest capture or deletion of this session, newest first. Ignored while dragging. */
  undo(): void
  /** Redoes the latest undone capture or deletion of this session. Ignored while dragging. */
  redo(): void
  /** Hides the selected clips that are not generating or saving. Undefined if none or while dragging. */
  removeSelected(): Removal | undefined
  retry(id: string): void
  settle(): Promise<void>
  toggle(id: string, shift: boolean): void
  /** Starts a box at this clip, or in blank list space when id is omitted; the box unchecks only if it starts on a selected clip, otherwise checks. */
  dragStart(id?: string): void
  /** Sets the boxed clips from `from` to `to` in drag order (omit both for an empty box); recomputes from the pre-drag selection. */
  dragOver(from?: string, to?: string): void
  /** Ends the active drag session; restores pre-drag selection and anchor if cancelled. */
  dragEnd(cancel: boolean): void
  clearSelection(): void
  /** Restores selection order from clip IDs, skipping missing or pending clips. */
  restoreSelection(ids: readonly string[]): void
  forSource(id: string): Clip[] // ready clips in page order
  read: ReadImage
  handleFor(sourceId: string): FileSystemFileHandle | undefined // preloaded at startup
  /** Latest location wins. Persisted only once the source has a saved clip. */
  remember(source: Source, handle: FileSystemFileHandle): void
  forget(sourceId: string): void // stale handle: file moved, renamed or deleted
}
export type OpenLibrary = (changed: () => void, error: (message: string) => void) => Promise<Library>

/** Portable data has no local handles, history, visibility or selection state. */
export type BackupClip = Omit<Clip, 'source' | 'state'> & {
  sourceId: string
  png: Blob
  thumbnail: Blob
}
export interface LibrarySnapshot {
  sources: Source[]
  clips: BackupClip[] // oldest first
}
export interface PortableLibrary extends Library {
  readonly readable: boolean
  /** Includes pending writes and images that exist only in this tab. */
  readonly dirty: boolean
  snapshot(): Promise<LibrarySnapshot>
  importSnapshot(data: LibrarySnapshot): Promise<void>
}

export interface OfflineUI {
  status(message: () => string): void
  /** Only show an action when the corresponding operation is available. */
  install(run?: () => Promise<void>): void
  retry(run?: () => Promise<void>): void
  update(run?: () => Promise<void>): void
  /** Recheck immediately before applying a user-requested update. */
  canRefresh(): boolean
  /** Re-evaluates the update hint, shown only with clips or an open PDF. Called after each library or book change. */
  refresh(): void
}

export interface Output {
  /** Renders the combined long image PNG without touching the clipboard. */
  renderLongImage(clips: readonly Clip[], read: ReadImage): Promise<Blob>
  /** Returns the PNG for a manual download only if clipboard access fails. */
  copyLongImage(clips: readonly Clip[], read: ReadImage): Promise<Blob | null>
  exportZip(clips: readonly Clip[], read: ReadImage, filename?: string): Promise<void>
  download(blob: Blob, filename: string): void
}
