// File System Access members missing from TypeScript's DOM library.
// All optional, so callers feature-detect before use.

interface FileSystemHandlePermissionDescriptor {
  mode?: 'read' | 'readwrite'
}

interface FileSystemHandle {
  queryPermission?(descriptor?: FileSystemHandlePermissionDescriptor): Promise<PermissionState>
  requestPermission?(descriptor?: FileSystemHandlePermissionDescriptor): Promise<PermissionState>
}

interface OpenFilePickerOptions {
  types?: { description?: string; accept: Record<string, string | string[]> }[]
  excludeAcceptAllOption?: boolean
  multiple?: boolean
}

interface Window {
  showOpenFilePicker?(options?: OpenFilePickerOptions): Promise<FileSystemFileHandle[]>
}

interface DataTransferItem {
  /** Only callable synchronously inside the drop event. */
  getAsFileSystemHandle?(): Promise<FileSystemHandle | null>
}
