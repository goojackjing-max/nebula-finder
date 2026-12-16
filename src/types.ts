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

export interface FileEntry {
  name: string
  path: string
  isDirectory: boolean
  isSymlink: boolean
  size: number
  mtime: number
  ext: string
}

/** 递归搜索结果：额外带所在父目录 */
export interface SearchResult extends FileEntry {
  parent: string
}

export interface Locations {
  home: string
  desktop: string
  documents: string
  downloads: string
  pictures: string
  music: string
  videos: string
  trash: string
  applications: string
}

/* Windows 11 资源管理器的八种视图 */
export type ViewMode =
  | 'xlarge'    // 超大图标
  | 'large'     // 大图标
  | 'medium'    // 中等图标
  | 'small'     // 小图标
  | 'list'      // 列表
  | 'details'   // 详细信息
  | 'tiles'     // 平铺
  | 'content'   // 内容
export type SortKey = 'name' | 'mtime' | 'type' | 'size'

export interface ClipboardState {
  paths: string[]
  mode: 'copy' | 'move'
}

export interface ContextMenuState {
  x: number
  y: number
  entry: FileEntry | null
  /** 标签页列表下拉（点击标签栏的箭头时显示） */
  tabList?: Array<{ id: number; title: string; active: boolean; index: number }>
}

export type FileStat = {
  path: string
  name: string
  size: number
  isDirectory: boolean
  created: number
  modified: number
}

export type DialogState =
  | { type: 'newFolder' }
  | { type: 'newFile'; kind: string }
  | { type: 'rename'; entry: FileEntry }
  | { type: 'delete'; entries: FileEntry[] }
  | { type: 'deletePermanent'; entries: FileEntry[] }
  | { type: 'emptyTrash' }
  | { type: 'props'; stat: FileStat; entries?: FileEntry[] }
  | {
      type: 'conflict'
      /** 冲突项：同名文件的基本名 */
      names: string[]
      /** 源路径列表 */
      sources: string[]
      dest: string
      mode: 'copy' | 'move'
    }
  | { type: 'about' }
  | null

export interface ToastState {
  id: number
  message: string
  kind: 'success' | 'error' | 'info'
}

export interface FinderStatus {
  volume: string
  folder: string
  /** 其他 App 的“在访达中显示”实际打开的程序 */
  fileViewer: string
  /** 系统文件查看器兼容设置是否已开启 */
  fileViewerEnabled: boolean
  fileViewerCanRestore: boolean
  /** macOS 27+ 的“显示简介”不再提供普通文件夹“打开方式” */
  folderHandlerSupported: boolean
  macOSVersion: string
  autostart: boolean
  appBundle: string
  /** 访达守卫：程序唤起访达时自动转到星云文件 */
  guardEnabled: boolean
  guardAuthorized: boolean
  /** 辅助功能权限（Dock 废纸篓事前拦截所需） */
  accessibilityAuthorized: boolean
  /** 废纸篓事前拦截 helper 是否已启动 */
  trashTapActive: boolean
}

declare global {
  interface Window {
    nebula: {
      rendererReady?(): void
      onOpenPaths(cb: (paths: string[]) => void): () => void
      onOpenFileRequest(cb: (reqs: { dir: string; select?: string }[]) => void): () => void
      onVolumesChanged(cb: () => void): () => void
      onDownloadComplete(cb: (filePath: string) => void): () => void
      onRedirectFromFinder(cb: (payload: { path: string; selected: string }) => void): () => void
      onAccessibilityChanged(cb: (payload: { authorized: boolean }) => void): () => void
      window: {
        minimize(): Promise<void>
        maximize(): Promise<void>
        close(): Promise<void>
        isMaximized(): Promise<boolean>
        newWindow(path?: string, x?: number, y?: number): Promise<boolean>
      }
      system: {
        readClipboard(): Promise<string>
        writeClipboard(text: string): Promise<boolean>
        apps(): Promise<{ name: string; path: string; bundleId: string }[]>
        appsForFile(path: string): Promise<{ apps: { name: string; path: string; bundleId: string }[]; defaultBundleId: string }>
        drives(): Promise<DriveInfo[]>
        eject(path: string): Promise<boolean>
        locations(): Promise<Locations>
        trashAccess(trashPath?: string): Promise<{ readable: boolean; path: string; reason?: string; blockedPath?: string }>
        openFullDiskAccess(): Promise<boolean>
        restart(): Promise<boolean>
        finderStatus(): Promise<FinderStatus>
        adoptFinder(): Promise<{ output: string; status: FinderStatus }>
        restoreFinder(): Promise<{ output: string; status: FinderStatus }>
        setFinderAutostart(enabled: boolean): Promise<boolean>
        setDownloadWatch(enabled: boolean): Promise<boolean>
        downloadWatchEnabled(): Promise<boolean>
        finderGuardEnabled(): Promise<boolean>
        setFinderGuard(enabled: boolean): Promise<boolean>
        finderAutomationStatus(): Promise<{ authorized: boolean; error?: string }>
        accessibilityStatus(): Promise<boolean>
        requestAccessibility(): Promise<boolean>
        logRendererError(message: string, stack?: string): void
        info(): Promise<{ version: string; platform: string; arch: string }>
      }
      fs: {
        list(dir: string, showHidden?: boolean): Promise<FileEntry[]>
        search(root: string, query: string, maxResults?: number): Promise<SearchResult[]>
        exists(p: string): Promise<boolean>
        shortcut(p: string): Promise<string>
        mkdir(parent: string, name: string): Promise<string>
        rename(oldPath: string, newName: string): Promise<string>
        trash(paths: string[]): Promise<boolean>
        trashRestore(paths: string[]): Promise<string[]>
        undoTrash(paths: string[]): Promise<string[]>
        deletePermanently(paths: string[]): Promise<boolean>
        emptyTrash(): Promise<boolean>
        copy(sources: string[], destDir: string): Promise<boolean>
        checkConflicts(sources: string[], destDir: string): Promise<string[]>
        move(sources: string[], destDir: string): Promise<boolean>
        open(p: string): Promise<boolean>
        reveal(p: string): Promise<boolean>
        quickLook(paths: string[]): Promise<boolean>
        chooseFolder(): Promise<string | null>
        openWith(p: string, appName: string): Promise<boolean>
        openTerminal(p: string): Promise<boolean>
        compress(paths: string[]): Promise<string>
        extract(archive: string, destDir: string): Promise<string>
        newFile(parent: string, name: string, kind: string): Promise<string>
        stat(p: string): Promise<{ path: string; name: string; size: number; isDirectory: boolean; created: number; modified: number }>
        preview(p: string, ext: string): Promise<{ kind: 'none' | 'toolarge' | 'image' | 'text' | 'pdf'; data?: string }>
        thumb(p: string, ext: string, px?: number): Promise<string>
        icon(p: string, px?: number): Promise<string>
        setDefaultApp(p: string, appName: string): Promise<{ uti: string; bundleId: string }>
      }
    }
  }
}

export const THIS_PC = '__this_pc__'
