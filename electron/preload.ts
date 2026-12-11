import { contextBridge, ipcRenderer } from 'electron'

export interface DriveInfo {
  id: string
  name: string
  path: string
  total: number
  used: number
  free: number
  kind: 'system' | 'volume' | 'network'
  ejectable: boolean
}

export interface AppInfo {
  name: string
  path: string
  bundleId: string
}

export interface FinderStatus {
  /** 磁盘宗卷默认打开程序 */
  volume: string
  /** 文件夹默认打开程序 */
  folder: string
  /** 其他 App 的“在访达中显示”实际打开的程序 */
  fileViewer: string
  /** 系统文件查看器兼容设置是否已开启 */
  fileViewerEnabled: boolean
  fileViewerCanRestore: boolean
  /** macOS 27+ 的“显示简介”不再提供普通文件夹“打开方式” */
  folderHandlerSupported: boolean
  macOSVersion: string
  /** 是否设置登录时自动启动 */
  autostart: boolean
  /** 当前应用包路径 */
  appBundle: string
}

export interface FileStat {
  path: string
  name: string
  size: number
  isDirectory: boolean
  created: number
  modified: number
}

export interface FileEntry {
  name: string
  path: string
  isDirectory: boolean
  isSymlink: boolean
  size: number
  mtime: number
  ext: string
}

export interface SearchResult extends FileEntry {
  parent: string
}

type IpcResult<T> = { ok: true; data: T } | { ok: false; error: string }

async function call<T>(channel: string, ...args: any[]): Promise<T> {
  const res: IpcResult<T> = await ipcRenderer.invoke(channel, ...args)
  if (!res.ok) throw new Error(res.error)
  return res.data
}

const api = {
  onOpenPaths: (cb: (paths: string[]) => void) => {
    const listener = (_e: any, paths: string[]) => cb(paths)
    ipcRenderer.on('app:openPaths', listener)
    return () => ipcRenderer.removeListener('app:openPaths', listener)
  },
  onVolumesChanged: (cb: () => void) => {
    const listener = () => cb()
    ipcRenderer.on('app:volumesChanged', listener)
    return () => ipcRenderer.removeListener('app:volumesChanged', listener)
  },
  window: {
    minimize: () => ipcRenderer.invoke('window:minimize'),
    maximize: () => ipcRenderer.invoke('window:maximize'),
    close: () => ipcRenderer.invoke('window:close'),
    isMaximized: () => ipcRenderer.invoke('window:isMaximized') as Promise<boolean>,
    newWindow: (p?: string) => ipcRenderer.invoke('window:new', p) as Promise<boolean>,
  },
  system: {
    readClipboard: () => call<string>('sys:readClipboard'),
    writeClipboard: (text: string) => call<boolean>('sys:writeClipboard', text),
    apps: () => call<AppInfo[]>('sys:apps'),
    appsForFile: (p: string) => call<{ apps: AppInfo[]; defaultBundleId: string }>('sys:appsForFile', p),
    drives: () => call<DriveInfo[]>('system:drives'),
    eject: (path: string) => call<boolean>('system:eject', path),
    locations: () =>
      call<{
        home: string
        desktop: string
        documents: string
        downloads: string
        pictures: string
        music: string
        videos: string
        trash: string
        applications: string
      }>('system:locations'),
    trashAccess: (trashPath?: string) => call<{ readable: boolean; path: string; reason?: string }>('system:trashAccess', trashPath),
    openFullDiskAccess: () => call<boolean>('system:openFullDiskAccess'),
    restart: () => call<boolean>('system:restart'),
    finderStatus: () => call<FinderStatus>('finder:status'),
    adoptFinder: () => call<{ output: string; status: FinderStatus }>('finder:adopt'),
    restoreFinder: () => call<{ output: string; status: FinderStatus }>('finder:restore'),
    setFinderAutostart: (enabled: boolean) => call<boolean>('finder:autostart', enabled),
    info: () => call<{ version: string; platform: string; arch: string }>('app:info'),
  },
  fs: {
    list: (dir: string, showHidden = false) => call<FileEntry[]>('fs:list', dir, showHidden),
    search: (root: string, query: string, maxResults = 400) => call<SearchResult[]>('fs:search', root, query, maxResults),
    exists: (p: string) => call<boolean>('fs:exists', p),
    shortcut: (p: string) => call<string>('fs:shortcut', p),
    mkdir: (parent: string, name: string) => call<string>('fs:mkdir', parent, name),
    rename: (oldPath: string, newName: string) => call<string>('fs:rename', oldPath, newName),
    trash: (paths: string[]) => call<boolean>('fs:trash', paths),
    trashRestore: (paths: string[]) => call<string[]>('fs:trashRestore', paths),
    undoTrash: (paths: string[]) => call<string[]>('fs:undoTrash', paths),
    deletePermanently: (paths: string[]) => call<boolean>('fs:deletePermanently', paths),
    emptyTrash: () => call<boolean>('fs:emptyTrash'),
    copy: (sources: string[], destDir: string) => call<boolean>('fs:copy', sources, destDir),
    checkConflicts: (sources: string[], destDir: string) => call<string[]>('fs:checkConflicts', sources, destDir),
    move: (sources: string[], destDir: string) => call<boolean>('fs:move', sources, destDir),
    open: (p: string) => call<boolean>('fs:open', p),
    reveal: (p: string) => call<boolean>('fs:reveal', p),
    chooseFolder: () => call<string | null>('fs:chooseFolder'),
    openWith: (p: string, appName: string) => call<boolean>('fs:openWithApp', p, appName),
    openTerminal: (p: string) => call<boolean>('fs:openTerminal', p),
    compress: (paths: string[]) => call<string>('fs:compress', paths),
    extract: (archive: string, destDir: string) => call<string>('fs:extract', archive, destDir),
    newFile: (parent: string, name: string, kind: string) => call<string>('fs:newFile', parent, name, kind),
    stat: (p: string) => call<FileStat>('fs:stat', p),
    preview: (p: string, ext: string) => call<{ kind: string; data?: string }>('fs:preview', p, ext),
    icon: (p: string, px = 48) => call<string>('fs:icon', p, px),
    setDefaultApp: (p: string, appName: string) => call<{ uti: string; bundleId: string }>('fs:setDefaultApp', p, appName),
  },
}

contextBridge.exposeInMainWorld('nebula', api)
