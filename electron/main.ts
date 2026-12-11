import { app, BrowserWindow, ipcMain, shell, dialog, clipboard, nativeImage, screen } from 'electron'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { execFile, execFileSync } from 'node:child_process'
import { createNewFile } from './newFileContent'

interface AppInfo {
  name: string
  path: string
  bundleId: string
}

// 扫描本机已安装应用，供右键「打开方式」使用
function scanInstalledApps(): AppInfo[] {
  const dirs = ['/Applications', path.join(app.getPath('home'), 'Applications')]
  const found = new Map<string, AppInfo>()
  for (const dir of dirs) {
    let entries: fs.Dirent[] = []
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { continue }
    for (const e of entries) {
      if (!e.name.endsWith('.app')) continue
      const full = path.join(dir, e.name)
      const name = e.name.replace(/\.app$/, '')
      if (found.has(name)) continue
      let bundleId = ''
      try {
        const plist = fs.readFileSync(path.join(full, 'Contents', 'Info.plist'), 'utf8')
        const m = plist.match(/<key>CFBundleIdentifier<\/key>\s*<string>([^<]+)<\/string>/)
        if (m) bundleId = m[1]
      } catch { /* ignore */ }
      found.set(name, { name, path: full, bundleId })
    }
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name, 'en'))
}

const isDev = process.env.NODE_ENV === 'development'
let mainWindow: BrowserWindow | null = null

/* 外部打开文件夹：访达双击文件夹 / open -a NebulaFinder <path> 时传入的路径。
   macOS 在应用尚未 ready 时也可能触发 open-file，故先缓存，等窗口加载完成后再转发。 */
let pendingOpenPaths: string[] = []

function queueOpenPath(p: string) {
  if (!p) return
  try {
    // 归一化：仅接受存在的目录；文件则定位到其父目录
    const st = fs.statSync(p)
    const target = st.isDirectory() ? p : path.dirname(p)
    pendingOpenPaths.push(target)
  } catch {
    pendingOpenPaths.push(p)
  }
  flushOpenPaths()
}

function flushOpenPaths() {
  if (!mainWindow || !mainWindow.webContents || pendingOpenPaths.length === 0) return
  if (!mainWindow.webContents.isLoadingMainFrame()) {
    const paths = pendingOpenPaths.slice()
    pendingOpenPaths = []
    mainWindow.webContents.send('app:openPaths', paths)
  }
}

// open-file 事件必须在 ready 之前注册，避免冷启动时丢失第一个路径
app.on('open-file', (event, filePath) => {
  event.preventDefault()
  queueOpenPath(filePath)
})


type IpcResult<T> = { ok: true; data: T } | { ok: false; error: string }

function wrap<T>(fn: (...args: any[]) => T | Promise<T>): (...args: any[]) => Promise<IpcResult<T>> {
  // ipcMain.handle 会把 IpcMainInvokeEvent 作为第一个参数传入，需剥离后再转发给业务函数
  return async (_event: any, ...args: any[]) => {
    try {
      return { ok: true as const, data: await fn(...args) }
    } catch (e: any) {
      return { ok: false as const, error: e?.message || String(e) }
    }
  }
}

/* ------------------------------------------------------------------ */
/* 默认文件管理器（替换访达）                                           */
/* ------------------------------------------------------------------ */
const NEBULA_BUNDLE_ID = 'com.nebula.finder'
const FINDER_UTIS = ['public.volume', 'com.apple.volume', 'public.folder', 'com.apple.folder']
const LSREGISTER = '/System/Library/Frameworks/CoreServices.framework/Versions/A/Frameworks/LaunchServices.framework/Versions/A/Support/lsregister'

interface FinderStatus {
  volume: string
  folder: string
  /** 其他 App 调用“在访达中显示/打开文件查看器”时使用的程序 */
  fileViewer: string
  /** 系统文件查看器兼容设置是否已开启（NSFileViewer + public.folder） */
  fileViewerEnabled: boolean
  fileViewerCanRestore: boolean
  /** macOS 27+ 的“显示简介”不再提供文件夹“打开方式” */
  folderHandlerSupported: boolean
  macOSVersion: string
  autostart: boolean
  appBundle: string
}

function finderAppBundle(): string {
  // 手工封装的 App 没有 asar 标记，app.isPackaged 可能为 false；
  // 从可执行文件路径向上找 .app，再用自有资源确认是本应用，最稳妥。
  let cursor = app.getPath('exe')
  while (path.extname(cursor) !== '.app' && path.dirname(cursor) !== cursor) {
    cursor = path.dirname(cursor)
  }
  if (
    path.extname(cursor) === '.app' &&
    fs.existsSync(path.join(cursor, 'Contents', 'Resources', 'app', 'dist-electron', 'main.js'))
  ) {
    return cursor
  }
  const devApp = path.resolve(__dirname, '../NebulaFinder.app')
  if (fs.existsSync(devApp)) return devApp
  return cursor
}

function finderHelper(): string {
  const packaged = path.join(process.resourcesPath, 'nebula_ls_default')
  if (fs.existsSync(packaged)) return packaged
  const devBinary = path.join(__dirname, '../scripts/nebula_ls_default')
  if (fs.existsSync(devBinary)) return devBinary
  const src = path.join(__dirname, '../scripts/ls_default.swift')
  if (fs.existsSync(src)) {
    const out = path.join(app.getPath('temp'), 'nebula_ls_default')
    execFileSync('swiftc', [src, '-o', out], { timeout: 30000, stdio: 'ignore' })
    return out
  }
  throw new Error('缺少 LaunchServices 辅助程序，请重新安装应用')
}

function runLaunchServices(args: string[]): Promise<string> {
  const helper = finderHelper()
  return new Promise((resolve, reject) => {
    execFile(helper, args, { timeout: 15000, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
      const text = `${stdout || ''}${stderr || ''}`.trim()
      if (err && !text) reject(new Error(err.message))
      else resolve(text)
    })
  })
}

function launchAgentPath(): string {
  return path.join(app.getPath('home'), 'Library', 'LaunchAgents', `${NEBULA_BUNDLE_ID}.plist`)
}

/* NSFileViewer 决定其他 App 调用“在访达中显示 / 在文件查看器中显示”时打开谁。
   它不是替换 Finder 桌面进程，但可以接管最常用的“从别的 App 跳到文件管理器”入口。 */
function readFileViewer(): string {
  try {
    return execFileSync('/usr/bin/defaults', ['read', '-g', 'NSFileViewer'], {
      encoding: 'utf8',
      timeout: 5000,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch {
    return ''
  }
}

function fileViewerHelper(): string {
  const packaged = path.join(process.resourcesPath, 'nebula_file_viewer')
  if (fs.existsSync(packaged)) return packaged
  const devBinary = path.join(__dirname, '../scripts/nebula_file_viewer')
  if (fs.existsSync(devBinary)) return devBinary
  const src = path.join(__dirname, '../scripts/file_viewer.swift')
  if (fs.existsSync(src)) {
    const out = path.join(app.getPath('temp'), 'nebula_file_viewer')
    execFileSync('swiftc', [src, '-o', out], { timeout: 30000, stdio: 'ignore' })
    return out
  }
  throw new Error('缺少系统文件查看器辅助程序，请重新安装应用')
}

function fileViewerBackupPath(): string {
  return path.join(app.getPath('userData'), 'file-viewer-backup.plist')
}

/* .app / 文档的真实图标：通过 NSWorkspace 取系统关联图标并缩放到指定像素。 */
let appIconBinary: string | null = null
function appIconHelper(): string {
  if (appIconBinary && fs.existsSync(appIconBinary)) return appIconBinary
  const packaged = path.join(process.resourcesPath, 'nebula_app_icon')
  if (fs.existsSync(packaged)) { appIconBinary = packaged; return packaged }
  const devBinary = path.join(__dirname, '../scripts/nebula_app_icon')
  if (fs.existsSync(devBinary)) { appIconBinary = devBinary; return devBinary }
  const src = path.join(__dirname, '../scripts/app_icon.swift')
  if (fs.existsSync(src)) {
    const out = path.join(app.getPath('temp'), 'nebula_app_icon')
    try {
      execFileSync('swiftc', [src, '-o', out], { timeout: 30000, stdio: 'ignore' })
      appIconBinary = out
      return out
    } catch { /* fall through */ }
  }
  throw new Error('缺少图标辅助程序，请重新安装应用')
}

/* 设置某文件类型的默认打开程序：Swift 工具负责取 UTI 并调用 LaunchServices。 */
let setDefaultBinary: string | null = null
function setDefaultHelper(): string {
  if (setDefaultBinary && fs.existsSync(setDefaultBinary)) return setDefaultBinary
  const packaged = path.join(process.resourcesPath, 'nebula_set_default')
  if (fs.existsSync(packaged)) { setDefaultBinary = packaged; return packaged }
  const devBinary = path.join(__dirname, '../scripts/nebula_set_default')
  if (fs.existsSync(devBinary)) { setDefaultBinary = devBinary; return devBinary }
  const src = path.join(__dirname, '../scripts/set_default_app.swift')
  if (fs.existsSync(src)) {
    const out = path.join(app.getPath('temp'), 'nebula_set_default')
    try {
      execFileSync('swiftc', [src, '-o', out], { timeout: 30000, stdio: 'ignore' })
      setDefaultBinary = out
      return out
    } catch { /* fall through */ }
  }
  throw new Error('缺少设置默认程序辅助程序，请重新安装应用')
}

/* 按文件类型查询「能打开该文件」的程序：Swift 通过 LaunchServices 返回。
   用于 Windows 式「打开方式」子菜单——只列能处理该文件类型的程序。 */
let appsForFileBinary: string | null = null
function appsForFileHelper(): string {
  if (appsForFileBinary && fs.existsSync(appsForFileBinary)) return appsForFileBinary
  const packaged = path.join(process.resourcesPath, 'nebula_apps_for_file')
  if (fs.existsSync(packaged)) { appsForFileBinary = packaged; return packaged }
  const devBinary = path.join(__dirname, '../scripts/nebula_apps_for_file')
  if (fs.existsSync(devBinary)) { appsForFileBinary = devBinary; return devBinary }
  const src = path.join(__dirname, '../scripts/apps_for_file.swift')
  if (fs.existsSync(src)) {
    const out = path.join(app.getPath('temp'), 'nebula_apps_for_file')
    try {
      execFileSync('swiftc', [src, '-o', out], { timeout: 30000, stdio: 'ignore' })
      appsForFileBinary = out
      return out
    } catch { /* fall through */ }
  }
  throw new Error('缺少文件关联查询辅助程序，请重新安装应用')
}

// 常见扩展名 → 显式 UTI，消除系统按扩展名误判（如 .ts 被当成 mpeg 视频流）
const EXT_UTI: Record<string, string> = {
  ts: 'public.source-code', tsx: 'public.source-code', js: 'public.source-code',
  jsx: 'public.source-code', json: 'public.json', html: 'public.html', htm: 'public.html',
  css: 'public.css', py: 'public.source-code', go: 'public.source-code',
  rs: 'public.source-code', java: 'public.source-code', c: 'public.c-source',
  cpp: 'public.c-plus-plus-source', swift: 'public.source-code', sh: 'public.shell-script',
  sql: 'public.source-code', yaml: 'public.yaml', yml: 'public.yaml',
  xml: 'public.xml', md: 'public.plain-text', txt: 'public.plain-text',
  log: 'public.plain-text', csv: 'public.comma-separated-values-text',
}
function utiForFile(p: string): string {
  const ext = path.extname(p).replace(/^\./, '').toLowerCase()
  return EXT_UTI[ext] || ''
}

// 图标缓存 + 并发去重（同一 path+size 只跑一次 Swift）+ 并发限流
const iconCache = new Map<string, string>()
const iconPending = new Map<string, Promise<string>>()
const iconQueue: Array<() => void> = []
let iconActive = 0
const ICON_CONCURRENCY = 4
function drainIconQueue() {
  while (iconActive < ICON_CONCURRENCY && iconQueue.length) {
    const next = iconQueue.shift()!
    iconActive++
    next()
  }
}
function getFileIconDataUrl(p: string, px: number): Promise<string> {
  const key = `${p}::${px}`
  if (iconCache.has(key)) return Promise.resolve(iconCache.get(key)!)
  const inflight = iconPending.get(key)
  if (inflight) return inflight
  const task = new Promise<string>((resolve, reject) => {
    const run = () => {
      let helper: string
      try { helper = appIconHelper() } catch (e) {
        iconActive--; drainIconQueue(); reject(e); return
      }
      execFile(helper, [p, String(px)], { timeout: 8000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
        iconActive--
        drainIconQueue()
        iconPending.delete(key)
        if (err || !stdout) { reject(err || new Error('empty icon')); return }
        const url = `data:image/png;base64,${stdout.trim()}`
        iconCache.set(key, url)
        resolve(url)
      })
    }
    iconQueue.push(run)
    drainIconQueue()
  })
  iconPending.set(key, task)
  return task
}

interface FileViewerState {
  enabled: boolean
  canRestore: boolean
  global: string
}

async function runFileViewer(args: string[]): Promise<FileViewerState> {
  const helper = fileViewerHelper()
  const text = await new Promise<string>((resolve, reject) => {
    execFile(helper, [...args, fileViewerBackupPath()], { timeout: 15000, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
      const out = `${stdout || ''}`.trim()
      if (err && !out) reject(new Error(`${stderr || err.message}`.trim()))
      else resolve(out)
    })
  })
  try {
    return JSON.parse(text) as FileViewerState
  } catch {
    const global = readFileViewer()
    return { enabled: global === NEBULA_BUNDLE_ID, canRestore: false, global }
  }
}

function macOSMajor(): number {
  return Number.parseInt(process.getSystemVersion().split('.')[0], 10) || 0
}

async function readFinderStatus(): Promise<FinderStatus> {
  const [output, viewer] = await Promise.all([
    runLaunchServices(['query', ...FINDER_UTIS]),
    runFileViewer(['status']),
  ])
  const handlers: Record<string, string> = {}
  for (const line of output.split('\n')) {
    const m = line.match(/^QUERY\s+(\S+)\s*->\s*(.+)$/)
    if (m) handlers[m[1]] = m[2].trim()
  }
  return {
    volume: handlers['public.volume'] || '',
    folder: handlers['public.folder'] || '',
    fileViewer: viewer.global || readFileViewer(),
    fileViewerEnabled: viewer.enabled,
    fileViewerCanRestore: viewer.canRestore,
    folderHandlerSupported: macOSMajor() < 27,
    macOSVersion: process.getSystemVersion(),
    autostart: fs.existsSync(launchAgentPath()),
    appBundle: finderAppBundle(),
  }
}

/* 监听 /Volumes 目录变化：U 盘/磁盘映像插入或弹出后立刻通知界面刷新磁盘列表，
   避免必须重启应用或等待轮询才能看到新卷。带防抖，挂载时系统会连发多次事件。 */
let volumesWatcher: fs.FSWatcher | null = null
let volumesRefreshTimer: NodeJS.Timeout | null = null
function watchVolumes() {
  if (volumesWatcher) return
  try {
    volumesWatcher = fs.watch('/Volumes', () => {
      if (volumesRefreshTimer) clearTimeout(volumesRefreshTimer)
      volumesRefreshTimer = setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('app:volumesChanged')
        }
      }, 600)
    })
    volumesWatcher.on('error', () => { /* 监听失效时静默，仍有 30 秒轮询兜底 */ })
  } catch {
    /* 某些系统不允许 watch /Volumes，轮询兜底 */
  }
}

function createWindow() {
  // 初始窗口按屏幕可用区域自适应，尽量铺满且完整可见（不超出菜单栏/程序坞）
  const area = screen.getPrimaryDisplay().workArea
  const width = Math.max(880, Math.min(1600, area.width - 40))
  const height = Math.max(560, Math.min(1040, area.height - 40))
  const win = new BrowserWindow({
    width,
    height,
    x: area.x + Math.round((area.width - width) / 2),
    y: area.y + Math.round((area.height - height) / 2),
    minWidth: 880,
    minHeight: 560,
    resizable: true,
    title: '星云文件 · Nebula Finder',
    frame: false,
    transparent: false,
    backgroundColor: '#f4f6f9',
    // 使用不透视桌面的中性材质，避免壁纸色彩透入；玻璃质感由 CSS 层实现
    vibrancy: undefined,
    backgroundMaterial: undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  })

  mainWindow = win
  if (isDev) {
    win.loadURL('http://localhost:5173')
  } else {
    win.loadFile(path.join(__dirname, '../dist/index.html'))
  }

  win.on('closed', () => {
    if (mainWindow === win) {
      const remaining = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed())
      mainWindow = remaining[0] || null
    }
  })

  // 整体界面缩放：字号、间距、图标同步放大，避免只改 CSS 字号导致布局错位
  win.webContents.on('did-finish-load', () => {
    if (!win.isDestroyed()) win.webContents.setZoomFactor(1.25)
    flushOpenPaths()
    watchVolumes()
  })
}

function applyDockIcon() {
  if (process.platform !== 'darwin' || !app.dock) return
  try {
    const candidates = [
      path.join(app.getAppPath(), 'assets', 'nebula.icns'),
      path.join(process.resourcesPath || '', 'nebula.icns'),
    ]
    const iconFile = candidates.find((f) => { try { return fs.existsSync(f) } catch { return false } })
    if (iconFile) {
      const img = nativeImage.createFromPath(iconFile)
      if (!img.isEmpty()) app.dock.setIcon(img)
    }
  } catch { /* 图标设置失败不影响功能 */ }
}

app.whenReady().then(() => {
  applyDockIcon()



  // 冷启动：从 argv 收集外部传入的文件夹路径（跳过 electron 可执行与 app 路径等）
  // 生产模式下 argv 形如 [Electron, /path/to/NebulaFinder.app, /目标文件夹]
  // 也兼容命令行 `open -a NebulaFinder /path` 与 `NebulaFinder /path`
  for (const arg of process.argv.slice(1)) {
    if (arg.startsWith('-')) continue
    if (arg.endsWith('.app')) continue
    if (fs.existsSync(arg)) queueOpenPath(arg)
  }

  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

/* ------------------------------------------------------------------ */
/* 窗口控制                                                             */
/* ------------------------------------------------------------------ */
ipcMain.handle('window:minimize', (e) => BrowserWindow.fromWebContents(e.sender)?.minimize())
ipcMain.handle('window:maximize', (e) => {
  const win = BrowserWindow.fromWebContents(e.sender)
  if (!win) return
  if (win.isMaximized()) win.unmaximize()
  else win.maximize()
})
ipcMain.handle('window:close', (e) => BrowserWindow.fromWebContents(e.sender)?.close())
ipcMain.handle('window:isMaximized', (e) => !!BrowserWindow.fromWebContents(e.sender)?.isMaximized())
// 新建独立窗口（Ctrl+N）：可指定初始目录
ipcMain.handle('window:new', wrap((p?: string) => {
  if (p && fs.existsSync(p)) queueOpenPath(p)
  createWindow()
  return true
}))

/* ------------------------------------------------------------------ */
/* 磁盘信息                                                             */
/* ------------------------------------------------------------------ */
export interface DriveInfo {
  id: string
  name: string
  path: string
  total: number
  used: number
  free: number
  kind: 'system' | 'volume' | 'network'
  /** 是否为可安全弹出的外接卷/磁盘映像（由 diskutil Ejectable 标记判定） */
  ejectable: boolean
}

/** 读取 macOS 磁盘属性，判断该挂载点是否允许弹出 */
function isEjectable(mount: string): boolean {
  try {
    const xml = execFileSync('diskutil', ['info', '-plist', mount], {
      encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'],
    }) as string
    return /<key>Ejectable<\/key>\s*<true\s*\/>/.test(xml)
  } catch {
    return false
  }
}

async function statfsViaDf(mount: string): Promise<{ total: number; used: number; free: number } | null> {
  return new Promise((resolve) => {
    execFile('df', ['-k', '-P', mount], { timeout: 4000 }, (err, stdout) => {
      if (err) return resolve(null)
      const lines = stdout.trim().split('\n')
      if (lines.length < 2) return resolve(null)
      const cols = lines[1].trim().split(/\s+/)
      const total = Number(cols[1]) * 1024
      const used = Number(cols[2]) * 1024
      const free = Number(cols[3]) * 1024
      if (!Number.isFinite(total) || total <= 0) return resolve(null)
      resolve({ total, used, free })
    })
  })
}

function statSync(mount: string): { total: number; used: number; free: number } | null {
  try {
    const s = (fs as any).statfsSync(mount)
    const total = s.blocks * s.bsize
    const free = s.bavail * s.bsize
    return { total, used: total - free, free }
  } catch {
    return null
  }
}

ipcMain.handle(
  'system:drives',
  wrap(async (): Promise<DriveInfo[]> => {
    const seen = new Set<string>()
    const mounts: { path: string; name: string; kind: DriveInfo['kind'] }[] = [
      { path: '/', name: 'Macintosh HD', kind: 'system' },
    ]

    try {
      for (const entry of fs.readdirSync('/Volumes', { withFileTypes: true })) {
        if (entry.name.startsWith('.')) continue
        if (entry.name === 'Recovery' || entry.name === 'Preboot' || entry.name === 'Update') continue
        if (!entry.isDirectory() && !entry.isSymbolicLink()) continue
        mounts.push({ path: path.join('/Volumes', entry.name), name: entry.name, kind: 'volume' })
      }
    } catch {
      /* ignore */
    }

    const drives: DriveInfo[] = []
    for (const m of mounts) {
      let info = statSync(m.path) || (await statfsViaDf(m.path))
      if (!info) continue
      if (info.total < 1024 * 1024 * 50) continue // 过滤极小的伪卷
      try {
        const st = fs.statSync(m.path)
        const key = `${st.dev}`
        if (seen.has(key)) continue
        seen.add(key)
      } catch {
        /* ignore */
      }
      drives.push({
        id: m.path,
        name: m.name,
        path: m.path,
        total: info.total,
        used: info.used,
        free: info.free,
        kind: m.kind,
        ejectable: m.kind === 'volume' && isEjectable(m.path),
      })
    }
    return drives
  }),
)

/** 执行外部命令，收集输出但不抛异常，便于按优先级尝试多种弹出方式 */
function runCmd(cmd: string, args: string[], timeout = 15000): Promise<{ ok: boolean; stderr: string }> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout, maxBuffer: 1024 * 1024 }, (err) => {
      const stderr = (((err as any)?.stderr?.toString() || err?.message || '') as string).trim()
      resolve({ ok: !err, stderr })
    })
  })
}

/** 从 XML 属性列表中读取某个 key 的 string 值 */
function plistString(xml: string, key: string): string | null {
  const m = xml.match(new RegExp(`<key>${key}</key>\\s*<string>([^<]+)</string>`))
  return m ? m[1] : null
}

/** 取得挂载点所在的物理磁盘标识（APFS 卷对应其容器整盘） */
function wholeDiskOf(mount: string): string | null {
  try {
    const xml = execFileSync('diskutil', ['info', '-plist', mount], {
      encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'],
    }) as string
    return plistString(xml, 'ParentWholeDisk')
  } catch { return null }
}

/** 找出镜像文件存放在指定卷上、且当前仍挂载的磁盘映像挂载点 */
function mountedImagesOn(mount: string): string[] {
  try {
    const text = execFileSync('hdiutil', ['info'], {
      encoding: 'utf8', timeout: 4000, stdio: ['ignore', 'pipe', 'ignore'],
    }) as string
    const found: string[] = []
    let imagePath = ''
    for (const line of text.split('\n')) {
      const ip = line.match(/^\s*image-path\s*:\s*(.+)$/)
      if (ip) { imagePath = ip[1].trim(); continue }
      const mp = line.match(/^\s*\/dev\/disk\S+.*?(\/Volumes\/.+?)\s*$/)
      if (mp && imagePath.startsWith(`${mount}/`) && !found.includes(mp[1])) found.push(mp[1])
    }
    return found
  } catch { return [] }
}

/** 把底层错误转成用户能看懂、可操作的提示 */
function friendlyEjectError(raw: string): string {
  if (/dissented|diskimagesiod/i.test(raw)) {
    return '磁盘映像仍在使用该磁盘，请先弹出存放在它上面的磁盘映像再试'
  }
  if (/busy|in use|occupied/i.test(raw)) return '磁盘正在被其他程序使用，请关闭相关窗口后重试'
  return raw.split('\n')[0] || '弹出失败'
}

/**
 * 弹出外接磁盘 / 磁盘映像。
 * 仅允许 /Volumes 下的挂载点，并在执行前重新确认 Ejectable，避免误弹系统盘。
 * 若该卷上还挂着磁盘映像（例如安装包 DMG），会先卸载映像，否则 diskimagesiod 会拒绝弹出。
 */
ipcMain.handle(
  'system:eject',
  wrap(async (mountPath: string): Promise<boolean> => {
    if (typeof mountPath !== 'string' || !mountPath.startsWith('/Volumes/')) {
      throw new Error('只能弹出外接磁盘')
    }
    const target = path.normalize(mountPath)
    if (target !== mountPath || target.split('/').length < 3 || target.includes('..')) {
      throw new Error('无效的磁盘路径')
    }
    // 追踪真实路径，防止通过软链接指向系统目录
    let resolved = target
    try { resolved = fs.realpathSync(target) } catch { throw new Error('磁盘已经不可用') }
    if (!resolved.startsWith('/Volumes/')) throw new Error('只能弹出外接磁盘')
    if (!isEjectable(resolved)) throw new Error('该磁盘不可弹出')

    // 关键：磁盘映像文件若存放在该卷上，必须先卸载，否则 diskutil 会被 diskimagesiod 拒绝
    for (const imageMount of mountedImagesOn(resolved)) {
      await runCmd('hdiutil', ['detach', imageMount], 20000)
    }

    const whole = wholeDiskOf(resolved)
    const gone = () => !fs.existsSync(resolved)
    let lastError = ''
    const tryEject = async (args: string[]): Promise<boolean> => {
      const r = await runCmd('diskutil', ['eject', ...args], 20000)
      if (r.ok || gone()) return true
      lastError = r.stderr
      return false
    }

    if (await tryEject([resolved])) return true
    // diskimagesiod 偶发竞争，短暂等待后重试一次
    await new Promise((r) => setTimeout(r, 800))
    if (await tryEject([resolved])) return true
    if (whole && await tryEject([whole])) return true

    // 最后回退：先卸载整盘所有卷，再尝试弹出物理盘
    const un = await runCmd('diskutil', ['unmountDisk', resolved], 20000)
    if (un.ok || gone()) {
      if (whole) await tryEject([whole])
      if (gone()) return true
    }
    throw new Error(friendlyEjectError(lastError || un.stderr))
  }),
)

/* 废纸篓在 macOS 上按卷分散：启动卷在 ~/.Trash，其它卷在 /Volumes/<卷>/.Trashes/<uid>。
   Windows 回收站是跨盘聚合的，这里也必须把所有卷的废纸篓合并显示/清空。 */
const HOME_TRASH = path.join(app.getPath('home'), '.Trash')
function currentUid(): string {
  return typeof process.getuid === 'function' ? String(process.getuid()) : '501'
}
function volumeTrashDirs(): string[] {
  const dirs: string[] = []
  try {
    for (const e of fs.readdirSync('/Volumes', { withFileTypes: true })) {
      if (!e.isDirectory()) continue // 跳过 Macintosh HD 这类指向 / 的符号链接
      const d = path.join('/Volumes', e.name, '.Trashes', currentUid())
      if (fs.existsSync(d)) dirs.push(d)
    }
  } catch { /* /Volumes 读取失败时退回只有主卷废纸篓 */ }
  return dirs
}
function allTrashDirs(): string[] {
  return [HOME_TRASH, ...volumeTrashDirs()]
}
function isTrashDir(dir: string): boolean {
  const a = path.resolve(dir).replace(/\/+$/, '')
  return a === path.resolve(HOME_TRASH).replace(/\/+$/, '') ||
    volumeTrashDirs().some((d) => path.resolve(d).replace(/\/+$/, '') === a)
}
function trashDirForPath(p: string): string {
  const abs = path.resolve(p)
  const home = path.resolve(app.getPath('home'))
  if (abs === home || abs.startsWith(home + path.sep)) return HOME_TRASH
  for (const vol of volumeTrashDirs()) {
    const volRoot = path.resolve(vol, '..', '..') + path.sep // /Volumes/<name>/
    if (abs.startsWith(volRoot)) return vol
  }
  return HOME_TRASH
}

ipcMain.handle(
  'system:locations',
  wrap(() => {
    const home = app.getPath('home')
    return {
      home,
      desktop: app.getPath('desktop'),
      documents: app.getPath('documents'),
      downloads: app.getPath('downloads'),
      pictures: app.getPath('pictures'),
      music: app.getPath('music'),
      videos: app.getPath('videos'),
      trash: HOME_TRASH,
      applications: '/Applications',
    }
  }),
)

// 废纸篓 ~/.Trash 受 macOS TCC 保护，需「完全磁盘访问权限」才能读取。
// 这里做真实探测而非猜测：能列举即视为已授权。
ipcMain.handle('system:trashAccess', wrap((trashPath?: string) => {
  const targets = trashPath ? [trashPath] : allTrashDirs()
  for (const target of targets) {
    try { fs.readdirSync(target) }
    catch (e: any) {
      return {
        readable: false,
        path: target,
        reason: String(e?.code || e?.message || 'EPERM'),
      }
    }
  }
  return { readable: true, path: targets[0] || HOME_TRASH }
}))

// 打开「系统设置 → 隐私与安全性 → 完全磁盘访问权限」面板，
// 用户把星云文件加进去后需重启 App 才会生效。
ipcMain.handle('system:openFullDiskAccess', wrap(() => {
  const urls = [
    'x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles',
    'x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_AllFiles',
  ]
  let lastErr: any
  for (const u of urls) {
    try {
      shell.openExternal(u)
      return true
    } catch (e) { lastErr = e }
  }
  throw lastErr || new Error('无法打开系统设置')
}))

// 重启应用（授权完全磁盘访问后生效）
ipcMain.handle('system:restart', wrap(() => {
  setImmediate(() => {
    app.relaunch()
    app.exit(0)
  })
  return true
}))

ipcMain.handle('finder:status', wrap(() => readFinderStatus()))

ipcMain.handle('finder:adopt', wrap(async () => {
  const bundle = finderAppBundle()
  if (!fs.existsSync(bundle)) throw new Error('未找到应用包，请先安装星云文件')
  try {
    execFileSync(LSREGISTER, ['-f', bundle], { timeout: 15000, stdio: 'ignore' })
  } catch {
    // 注册失败也继续尝试设置默认处理器，后续由状态查询反馈结果
  }
  let viewerLine: string
  try {
    const state = await runFileViewer(['enable'])
    viewerLine = `OK 系统文件查看器 -> ${state.enabled ? '星云文件' : '未生效'}`
  } catch (e: any) {
    viewerLine = `ERR 系统文件查看器 -> ${e?.message || String(e)}`
  }
  const output = `${await runLaunchServices([NEBULA_BUNDLE_ID, ...FINDER_UTIS])}\n${viewerLine}`
  return { output, status: await readFinderStatus() }
}))

ipcMain.handle('finder:restore', wrap(async () => {
  let viewerLine: string
  try {
    const state = await runFileViewer(['restore'])
    viewerLine = `OK 系统文件查看器 -> ${state.enabled ? '星云文件' : '已恢复'}`
  } catch (e: any) {
    viewerLine = `ERR 系统文件查看器 -> ${e?.message || String(e)}`
  }
  const output = `${await runLaunchServices(['restore', ...FINDER_UTIS])}\n${viewerLine}`
  return { output, status: await readFinderStatus() }
}))

ipcMain.handle('finder:autostart', wrap((enabled: boolean) => {
  const plist = launchAgentPath()
  if (enabled) {
    fs.mkdirSync(path.dirname(plist), { recursive: true })
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${NEBULA_BUNDLE_ID}</string>
  <key>ProgramArguments</key>
  <array><string>open</string><string>-a</string><string>${finderAppBundle()}</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><false/>
</dict>
</plist>
`
    fs.writeFileSync(plist, xml, 'utf8')
    try { execFileSync('launchctl', ['load', plist], { timeout: 10000, stdio: 'ignore' }) } catch { /* 下次登录生效 */ }
  } else {
    try { execFileSync('launchctl', ['unload', plist], { timeout: 10000, stdio: 'ignore' }) } catch { /* ignore */ }
    try { fs.unlinkSync(plist) } catch { /* ignore */ }
  }
  return fs.existsSync(plist)
}))

/* ------------------------------------------------------------------ */
/* 文件操作                                                             */
/* ------------------------------------------------------------------ */
interface FileEntry {
  name: string
  path: string
  isDirectory: boolean
  isSymlink: boolean
  size: number
  mtime: number
  ext: string
}

ipcMain.handle(
  'fs:list',
  wrap((dir: string, showHidden = false): FileEntry[] => {
    // 废纸篓跨卷聚合：Windows 回收站和 macOS Finder 都把所有卷的已删除项放在同一视图
    const dirs = isTrashDir(dir) ? allTrashDirs() : [dir]
    const out: FileEntry[] = []
    for (const d of dirs) {
      let ents: fs.Dirent[] = []
      try { ents = fs.readdirSync(d, { withFileTypes: true }) } catch { continue }
      for (const e of ents) {
        if (!showHidden && e.name.startsWith('.')) continue
        const full = path.join(d, e.name)
        let size = 0
        let mtime = 0
        let isDir = e.isDirectory()
        let isSymlink = e.isSymbolicLink()
        try {
          const st = fs.statSync(full)
          size = st.size
          mtime = st.mtimeMs
          if (isSymlink) isDir = st.isDirectory()
        } catch {
          /* ignore broken symlink */
        }
        out.push({
          name: e.name,
          path: full,
          isDirectory: isDir,
          isSymlink,
          size,
          mtime,
          ext: isDir ? '' : path.extname(e.name).toLowerCase().slice(1),
        })
      }
    }
    out.sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1
      return a.name.localeCompare(b.name, 'zh-CN', { numeric: true })
    })
    return out
  }),
)

/* 递归搜索：模拟 Windows 资源管理器右上角搜索框——在当前文件夹及其所有子文件夹中
   按名称匹配。带深度/数量上限与权限容错，避免大目录卡死或因个别子目录无权限整体失败。 */
interface SearchResult extends FileEntry {
  parent: string
}
ipcMain.handle(
  'fs:search',
  wrap((root: string, query: string, maxResults = 400): SearchResult[] => {
    const q = query.trim().toLowerCase()
    const out: SearchResult[] = []
    if (!q || !root || root === '__this_pc__') return out
    const MAX_DEPTH = 12
    const visited = new Set<string>()
    const walk = (dir: string, depth: number) => {
      if (out.length >= maxResults || depth > MAX_DEPTH) return
      let ents: fs.Dirent[] = []
      try { ents = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
      for (const e of ents) {
        if (out.length >= maxResults) break
        const full = path.join(dir, e.name)
        if (e.name.toLowerCase().includes(q)) {
          let size = 0, mtime = 0, isDir = e.isDirectory(), isLink = e.isSymbolicLink()
          try {
            const st = fs.statSync(full)
            size = st.size; mtime = st.mtimeMs
            if (isLink) isDir = st.isDirectory()
          } catch { /* ignore */ }
          out.push({
            name: e.name, path: full, isDirectory: isDir, isSymlink: isLink,
            size, mtime, ext: isDir ? '' : path.extname(e.name).toLowerCase().slice(1),
            parent: dir,
          })
        }
      }
      // 第二轮：进入子目录继续搜索
      for (const e of ents) {
        if (out.length >= maxResults) break
        if (!e.isDirectory() && !e.isSymbolicLink()) continue
        const full = path.join(dir, e.name)
        let real = full
        try { real = fs.realpathSync(full) } catch { continue }
        if (visited.has(real)) continue
        visited.add(real)
        let isDir = e.isDirectory()
        if (e.isSymbolicLink()) {
          try { isDir = fs.statSync(full).isDirectory() } catch { continue }
        }
        if (isDir) walk(full, depth + 1)
      }
    }
    walk(root, 0)
    return out
  }),
)

ipcMain.handle('fs:exists', wrap((p: string) => fs.existsSync(p)))

// Windows 资源管理器「创建快捷方式」：在 macOS 上以符号链接实现
ipcMain.handle('fs:shortcut', wrap((p: string) => {
  const dir = path.dirname(p)
  const base = path.basename(p)
  let target = path.join(dir, `快捷方式 ${base}`)
  let i = 2
  while (fs.existsSync(target)) target = path.join(dir, `快捷方式 ${base} (${i++})`)
  fs.symlinkSync(p, target)
  return target
}))

ipcMain.handle(
  'fs:mkdir',
  wrap((parent: string, name: string) => {
    const target = path.join(parent, name)
    fs.mkdirSync(target, { recursive: false })
    return target
  }),
)

ipcMain.handle(
  'fs:rename',
  wrap((oldPath: string, newName: string) => {
    const target = path.join(path.dirname(oldPath), newName)
    if (target !== oldPath && fs.existsSync(target)) throw new Error('同名文件或文件夹已存在')
    fs.renameSync(oldPath, target)
    return target
  }),
)

/* 记录「原路径 → 废纸篓内路径」，供 Ctrl+Z 撤销删除时把正确的废纸篓项交还 Finder 还原 */
const trashMap = new Map<string, string>()
ipcMain.handle('fs:trash', wrap(async (paths: string[]) => {
  for (const p of paths) {
    await shell.trashItem(p)
    // 在废纸篓里定位刚移入的同名项，记录映射（Finder 还原需要废纸篓内的实际路径）
    try {
      const base = path.basename(p)
      const trash = trashDirForPath(p)
      let candidate = path.join(trash, base)
      if (!fs.existsSync(candidate)) {
        const stem = base.replace(/(\.[^.]+)?$/, '')
        const ext = path.extname(base)
        let i = 2
        while (fs.existsSync(candidate = path.join(trash, `${stem} ${i++}${ext}`))) { /* find next */ }
      }
      if (fs.existsSync(candidate)) trashMap.set(candidate, p)
    } catch { /* 映射失败不影响删除本身 */ }
  }
  return true
}))

// 撤销删除：把最近移入废纸篓的项还原。传入原路径，内部换算成废纸篓路径交给 Finder。
ipcMain.handle('fs:undoTrash', wrap(async (originals: string[]) => {
  const restored: string[] = []
  for (const original of originals) {
    // 从映射里反查废纸篓路径
    let trashed = ''
    for (const [t, o] of trashMap) {
      if (o === original) { trashed = t; break }
    }
    if (!trashed) {
      // 兜底：尝试废纸篓同名项
      const candidate = path.join(trashDirForPath(original), path.basename(original))
      if (fs.existsSync(candidate)) trashed = candidate
    }
    if (!trashed) continue
    const escaped = trashed.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
    await runAppleScript(`tell application "Finder" to restore (POSIX file "${escaped}")`)
    trashMap.delete(trashed)
    restored.push(original)
  }
  return restored
}))

/* 永久删除（Shift+Delete）：不进废纸篓，直接抹除。App 已获完全磁盘访问权限。
   .app 是不透明目录包，Node 的 rm 偶发在包内最后一层目录留下 ENOTEMPTY；
   这里逐项删除、失败不阻断其余项目，并为单项加系统 rm -rf 兜底与权限位修复。 */
async function forceRemove(p: string): Promise<void> {
  if (!p || p === path.parse(p).root) throw new Error('拒绝删除根目录')
  const systemRemove = () => new Promise<Error | null>((resolve) => {
    execFile('/bin/rm', ['-rf', '--', p], { timeout: 60000, maxBuffer: 1024 * 1024 }, (err) => resolve(err || null))
  })
  // .app 包内含大量小文件，系统 rm 比 Node 递归遍历快得多，优先使用
  let err = await systemRemove()
  if (!fs.existsSync(p)) return
  if (err) {
    await new Promise<void>((resolve) => {
      execFile('/usr/bin/chflags', ['-R', 'nouchg,noschg', p], { timeout: 10000 }, () => resolve())
    })
    err = await systemRemove()
    if (!fs.existsSync(p)) return
    if (err) {
      try { await fs.promises.rm(p, { recursive: true, force: true }) } catch { /* 已有错误信息 */ }
    }
  }
  if (fs.existsSync(p)) throw err || new Error(`无法删除：${p}`)
}

ipcMain.handle('fs:deletePermanently', wrap(async (paths: string[]) => {
  const failed: string[] = []
  for (const p of paths) {
    try { await forceRemove(p) }
    catch (e: any) { failed.push(`${path.basename(p)}：${e?.message || e}`) }
  }
  if (failed.length) {
    throw new Error(`${failed.length} 项删除失败：${failed.slice(0, 3).join('；')}${failed.length > 3 ? '…' : ''}`)
  }
  return true
}))

/* 清空废纸篓：同时清除启动卷 ~/.Trash 与所有外置卷 .Trashes/<uid> 下的内容（含隐藏项），
   与 Windows「回收站」和 macOS Finder「清空废纸篓」一样跨卷生效，废纸篓目录本身保留。 */
ipcMain.handle('fs:emptyTrash', wrap(async () => {
  const failed: string[] = []
  for (const trash of allTrashDirs()) {
    let entries: string[] = []
    try { entries = fs.readdirSync(trash) } catch { continue }
    for (const name of entries) {
      try { await forceRemove(path.join(trash, name)) }
      catch (e: any) { failed.push(`${name}：${e?.message || e}`) }
    }
  }
  if (failed.length) throw new Error(`${failed.length} 项无法清空：${failed.slice(0, 3).join('；')}${failed.length > 3 ? '…' : ''}`)
  return true
}))

/* 从废纸篓还原到原位置：macOS 只有 Finder 记录了原路径，必须用 AppleScript 交给 Finder 还原。
   这会向系统请求一次「控制 Finder」的自动化授权，属 macOS 硬限制。 */
function runAppleScript(script: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('osascript', ['-e', script], { timeout: 20000, maxBuffer: 2 * 1024 * 1024 }, (err, stdout, stderr) => {
      const text = `${stdout || ''}`.trim()
      if (err && !text) reject(new Error(`${stderr || err.message || ''}`.trim() || 'AppleScript 执行失败'))
      else resolve(text)
    })
  })
}
ipcMain.handle('fs:trashRestore', wrap(async (paths: string[]) => {
  const results: string[] = []
  for (const p of paths) {
    // Finder 的 POSIX file 需要转义双引号与反斜杠
    const escaped = p.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
    try {
      await runAppleScript(`tell application "Finder" to restore (POSIX file "${escaped}")`)
      results.push(p)
    } catch (e: any) {
      throw new Error(`还原失败（需允许星云文件控制 Finder）：${e?.message || e}`)
    }
  }
  return results
}))

/* 预检复制/移动的同名冲突：返回在 destDir 中已存在的 basename 列表（Windows 冲突对话框用） */
ipcMain.handle('fs:checkConflicts', wrap((sources: string[], destDir: string) => {
  return sources
    .map((s) => path.basename(s))
    .filter((name) => fs.existsSync(path.join(destDir, name)))
}))

ipcMain.handle('fs:copy', wrap(async (sources: string[], destDir: string) => {
  for (const src of sources) await copyRecursive(src, path.join(destDir, path.basename(src)))
  return true
}))

ipcMain.handle('fs:move', wrap(async (sources: string[], destDir: string) => {
  for (const src of sources) {
    const dest = path.join(destDir, path.basename(src))
    try {
      fs.renameSync(src, dest)
    } catch {
      await copyRecursive(src, dest)
      await removeRecursive(src)
    }
  }
  return true
}))

async function copyRecursive(src: string, dest: string): Promise<void> {
  const st = fs.statSync(src)
  if (st.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true })
    for (const child of fs.readdirSync(src)) {
      await copyRecursive(path.join(src, child), path.join(dest, child))
    }
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.copyFileSync(src, dest)
  }
}

async function removeRecursive(p: string): Promise<void> {
  await forceRemove(p)
}

ipcMain.handle('fs:open', wrap(async (p: string) => {
  const err = await shell.openPath(p)
  if (err) throw new Error(err)
  return true
}))

ipcMain.handle('fs:reveal', wrap((p: string) => {
  shell.showItemInFolder(p)
  return true
}))

ipcMain.handle('fs:chooseFolder', wrap(async () => {
  if (!mainWindow) return null
  const r = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory'] })
  return r.canceled ? null : r.filePaths[0]
}))

/* ------------------------------------------------------------------ */
/* Windows 风格右键菜单扩展能力                                         */
/* ------------------------------------------------------------------ */

// 读取系统剪贴板文本（用于读取「复制文件地址」等）
ipcMain.handle('sys:readClipboard', wrap(() => clipboard.readText()))

// 复制文本到系统剪贴板
ipcMain.handle('sys:writeClipboard', wrap((text: string) => {
  clipboard.writeText(text)
  return true
}))

// 列出已安装应用（兼容旧调用；「打开方式」已改为按文件类型精确查询）
ipcMain.handle('sys:apps', wrap((): AppInfo[] => scanInstalledApps()))

// 查询能打开指定文件的程序（Windows「打开方式」语义：只列能处理该文件类型的程序）
ipcMain.handle('sys:appsForFile', wrap(async (p: string) => {
  const helper = appsForFileHelper()
  const result = await new Promise<{ apps: AppInfo[]; defaultBundleId: string }>((resolve) => {
    execFile(helper, [p], { timeout: 8000, maxBuffer: 2 * 1024 * 1024 }, (err, stdout) => {
      if (err && !stdout) { resolve({ apps: [], defaultBundleId: '' }); return }
      const apps: AppInfo[] = []
      let defaultBundleId = ''
      for (const line of String(stdout || '').split('\n')) {
        const parts = line.split('\t')
        if (parts[0] === 'DEFAULT') defaultBundleId = parts[1] || ''
        else if (parts[0] === 'APP' && parts.length >= 4) {
          apps.push({ name: parts[1], path: parts[2], bundleId: parts[3] || '' })
        }
      }
      resolve({ apps, defaultBundleId })
    })
  })
  // 系统查询无结果时回退到全部应用，避免菜单为空
  if (result.apps.length === 0) result.apps = scanInstalledApps()
  return result
}))

// 在应用中打开（兼容 bundleId 形式，使用 open -a）
ipcMain.handle('fs:openWithApp', wrap(async (p: string, appName: string) => {
  if (!appName) {
    const err = await shell.openPath(p)
    if (err) throw new Error(err)
    return true
  }
  return new Promise<boolean>((resolve, reject) => {
    execFile('open', ['-a', appName, p], { timeout: 6000 }, (err) => {
      if (err) reject(new Error(err.message || String(err)))
      else resolve(true)
    })
  })
}))

// 将某文件类型的默认打开程序设为指定应用（Windows 式"设为默认程序"）
ipcMain.handle('fs:setDefaultApp', wrap(async (p: string, appName: string) => {
  // appName -> bundleId：优先从已扫描应用精确匹配
  const apps = scanInstalledApps()
  let app = apps.find((a) => a.name.toLowerCase() === appName.toLowerCase())
    || apps.find((a) => a.name.toLowerCase().includes(appName.toLowerCase())
      || appName.toLowerCase().includes(a.name.toLowerCase()))
  let bundleId = app?.bundleId || ''
  if (!bundleId) {
    // 回退：appName 可能就是 bundleId
    bundleId = appName
  }
  if (!bundleId) throw new Error('无法确定目标应用的标识')

  const helper = setDefaultHelper()
  const explicitUTI = utiForFile(p)
  const args = [p, bundleId]
  if (explicitUTI) args.push(explicitUTI)
  return new Promise<{ uti: string; bundleId: string }>((resolve, reject) => {
    execFile(helper, args, { timeout: 10000 }, (err, stdout, stderr) => {
      const text = `${stdout || ''}${stderr || ''}`.trim()
      if (err && !text.startsWith('OK')) {
        reject(new Error(text || err.message || '设置失败'))
        return
      }
      if (!text.startsWith('OK')) { reject(new Error(text || '设置失败')); return }
      // OK <uti> -> <bundle>
      const uti = text.split(/\s+/)[1] || explicitUTI || '文件类型'
      resolve({ uti, bundleId })
    })
  })
}))

// 在系统终端中打开文件夹（或文件所在目录）
ipcMain.handle('fs:openTerminal', wrap(async (p: string) => {
  let dir = p
  try { if (!fs.statSync(p).isDirectory()) dir = path.dirname(p) } catch { /* ignore */ }
  return new Promise<boolean>((resolve, reject) => {
    execFile('open', ['-a', 'Terminal', dir], { timeout: 6000 }, (err) => {
      if (err) reject(new Error(err.message || String(err)))
      else resolve(true)
    })
  })
}))

// 压缩为 zip（macOS ditto，保留资源分支与目录结构）
ipcMain.handle('fs:compress', wrap(async (paths: string[]) => {
  if (!paths.length) throw new Error('没有可压缩的项目')
  const first = paths[0]
  const parent = path.dirname(first)
  const base = path.basename(first).replace(/\.[^.]+$/, '')
  const out = path.join(parent, paths.length === 1 ? `${base}.zip` : `压缩文件 ${new Date().toISOString().slice(0, 10)}.zip`)
  const args = ['-c', '-k', '--sequesterRsrc', '--keepParent', ...paths, out]
  return new Promise<string>((resolve, reject) => {
    execFile('ditto', args, { timeout: 120000, maxBuffer: 10 * 1024 * 1024 }, (err) => {
      if (err) reject(new Error(err.message || String(err)))
      else resolve(out)
    })
  })
}))

// 解压 ZIP 到指定目录（Windows「全部解压缩」）：优先 unzip，回退 ditto
ipcMain.handle('fs:extract', wrap(async (archive: string, destDir: string) => {
  if (!/\.zip$/i.test(archive)) throw new Error('仅支持解压 ZIP 压缩文件')
  if (!fs.existsSync(archive)) throw new Error('压缩文件不存在')
  fs.mkdirSync(destDir, { recursive: true })
  const tryCmd = (cmd: string, args: string[]): Promise<boolean> => new Promise((resolve) => {
    execFile(cmd, args, { timeout: 120000, maxBuffer: 10 * 1024 * 1024 }, (err) => resolve(!err))
  })
  // unzip -o 覆盖同名；-d 指定目标
  if (await tryCmd('unzip', ['-o', '-q', archive, '-d', destDir])) return destDir
  // ditto -x -k 保留资源分支
  const ok = await tryCmd('ditto', ['-x', '-k', archive, destDir])
  if (!ok) throw new Error('解压失败：压缩文件可能已损坏')
  return destDir
}))

// 新建指定类型的文件（Office 文档会生成合法格式）
ipcMain.handle('fs:newFile', wrap((parent: string, name: string, kind: string) => {
  return createNewFile(parent, name, kind)
}))

// 详细属性（大小、时间、权限等）
ipcMain.handle('fs:stat', wrap((p: string) => {
  const st = fs.statSync(p)
  return {
    path: p,
    name: path.basename(p),
    size: st.size,
    isDirectory: st.isDirectory(),
    created: st.birthtimeMs,
    modified: st.mtimeMs,
    mode: (st.mode & 0o777).toString(8),
  }
}))

/* ------------------------------------------------------------------ */
/* 应用信息                                                             */
/* ------------------------------------------------------------------ */
/* 预览窗格：图片返回 data URL，文本返回内容（带大小上限） */
ipcMain.handle('fs:preview', wrap((p: string, ext: string) => {
  const st = fs.statSync(p)
  if (!st.isFile()) return { kind: 'none' as const }
  const imageExts = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'heic'])
  const textExts = new Set(['txt', 'md', 'json', 'js', 'ts', 'tsx', 'jsx', 'html', 'css', 'py', 'sh', 'log', 'csv', 'xml', 'yml', 'yaml'])
  if (imageExts.has(ext)) {
    if (st.size > 20 * 1024 * 1024) return { kind: 'toolarge' as const }
    const mime = ext === 'jpg' ? 'jpeg' : ext
    const data = fs.readFileSync(p).toString('base64')
    return { kind: 'image' as const, data: `data:image/${mime};base64,${data}` }
  }
  if (textExts.has(ext) || !ext) {
    if (st.size > 512 * 1024) return { kind: 'toolarge' as const }
    const data = fs.readFileSync(p, 'utf8').slice(0, 60000)
    return { kind: 'text' as const, data }
  }
  if (ext === 'pdf') {
    return { kind: 'pdf' as const, data: p }
  }
  return { kind: 'none' as const }
}))

/* 真实文件图标：.app 等返回 data URL，失败返回空串让前端回退到内置图标 */
ipcMain.handle('fs:icon', wrap(async (p: string, px = 48): Promise<string> => {
  try {
    if (!p || !fs.existsSync(p)) return ''
    return await getFileIconDataUrl(p, px)
  } catch {
    return ''
  }
}))

ipcMain.handle('app:info', wrap(() => ({
  version: app.getVersion(),
  platform: process.platform,
  arch: process.arch,
})))

// Dock 图标已在 whenReady 中通过 applyDockIcon 设置
