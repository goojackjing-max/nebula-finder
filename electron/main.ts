import { app, BrowserWindow, ipcMain, shell, dialog, clipboard, nativeImage, screen, systemPreferences } from 'electron'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { execFile, execFileSync } from 'node:child_process'
import { createNewFile } from './newFileContent'

interface AppInfo {
  name: string
  path: string
  bundleId: string
}

// 扫描本机已安装应用，供右键「打开方式」使用。
// 缓存结果：启动阶段不再重复读取所有 .app 的 Info.plist（应用多时明显拖慢首屏）。
let installedAppsCache: { at: number; apps: AppInfo[] } | null = null
function scanInstalledApps(): AppInfo[] {
  if (installedAppsCache && Date.now() - installedAppsCache.at < 5 * 60 * 1000) {
    return installedAppsCache.apps
  }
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
  const apps = [...found.values()].sort((a, b) => a.name.localeCompare(b.name, 'en'))
  installedAppsCache = { at: Date.now(), apps }
  return apps
}

const isDev = process.env.NODE_ENV === 'development'
let mainWindow: BrowserWindow | null = null

/* 外部打开：访达双击文件夹 / open -a NebulaFinder <path> / 其他 App 的「在文件中显示」
   都通过 open-file 传入路径。macOS 在 ready 之前也可能触发，故先缓存，等窗口加载完成后再转发。
   - 目录：打开该文件夹
   - 文件：打开父目录并选中该文件，同时开启预览窗格显示内容（一次操作同时满足「定位」与「打开内容」） */
interface OpenRequest { dir: string; select?: string }
let pendingOpenPaths: string[] = []          // 兼容：纯目录
let pendingFileRequests: OpenRequest[] = []  // 文件（定位+预览）
// 访达转接（含 Dock 废纸篓）在窗口重建时走专用队列，窗口加载完后以
// app:redirectFromFinder 送出，行为与窗口已存在时完全一致——修复"第一次点
// 废纸篓没到位"（旧实现误塞进 pendingOpenPaths，走 navigate 导致失效）。
let pendingRedirects: { path: string; selected: string }[] = []

function nfLog(msg: string) {
  try { fs.appendFileSync(path.join(app.getPath('userData'), 'openfile.log'), `[${new Date().toISOString()}] ${msg}\n`) } catch { /* ignore */ }
}

/* 访达守卫专项日志：单独文件，便于确认 Dock 废纸篓/唤起事件是否真的触发与转接 */
function guardLog(msg: string) {
  try { fs.appendFileSync(path.join(app.getPath('userData'), 'guard.log'), `[${new Date().toISOString()}] ${msg}\n`) } catch { /* ignore */ }
}

/* 崩溃/异常日志：应用闪退后可在本文件看到最后一次异常的完整堆栈 */
function crashLog(tag: string, detail: string) {
  try {
    fs.appendFileSync(
      path.join(app.getPath('userData'), 'crash.log'),
      `[${new Date().toISOString()}] ${tag}: ${detail}\n`,
    )
  } catch { /* ignore */ }
}
process.on('uncaughtException', (e: any) => {
  crashLog('uncaughtException', `${e?.message || e}\n${e?.stack || ''}`)
})
process.on('unhandledRejection', (e: any) => {
  crashLog('unhandledRejection', `${e?.message || e}\n${e?.stack || ''}`)
})
ipcMain.on('system:logRendererError', (_e, payload: { message?: string; stack?: string }) => {
  crashLog('renderer', `${payload?.message || ''}\n${payload?.stack || ''}`)
})

/* macOS 一次「在文件中显示」常同时走 argv 与 open-file 事件两条路，
   导致同一路径重复入队、界面重复开标签。用最近入队时间对同路径去重。 */
const lastQueuedAt = new Map<string, number>()
function queueOpenPath(p: string) {
  if (!p) return
  const now = Date.now()
  const last = lastQueuedAt.get(p) || 0
  if (now - last < 1500) { nfLog(`queueOpenPath 去重: ${p}`); return }
  lastQueuedAt.set(p, now)
  nfLog(`queueOpenPath RAW: ${p}`)
  try {
    const st = fs.statSync(p)
    if (st.isDirectory()) {
      nfLog(`  -> 目录 ${p}`)
      pendingOpenPaths.push(p)
    } else {
      nfLog(`  -> 文件 ${p}`)
      pendingFileRequests.push({ dir: path.dirname(p), select: p })
    }
  } catch (e: any) {
    nfLog(`  -> stat失败 ${e?.code || e}`)
    pendingOpenPaths.push(p)
  }
  flushOpenPaths()
}

function flushOpenPaths() {
  // 窗口在加载/销毁过程中，webContents.send 会抛异常；以前这里没有防护，
  // 外部 App 在冷启动瞬间传入 DMG/文件时可能把主进程带崩。
  if (!mainWindow || mainWindow.isDestroyed()) return
  const wc = mainWindow.webContents
  if (!wc || wc.isDestroyed() || wc.isLoadingMainFrame()) return
  try {
    if (pendingFileRequests.length) {
      const reqs = pendingFileRequests.slice()
      pendingFileRequests = []
      nfLog(`  -> send app:openFileRequest ${JSON.stringify(reqs)}`)
      wc.send('app:openFileRequest', reqs)
    }
    if (pendingOpenPaths.length) {
      const paths = pendingOpenPaths.slice()
      pendingOpenPaths = []
      nfLog(`  -> send app:openPaths ${JSON.stringify(paths)}`)
      wc.send('app:openPaths', paths)
    }
    if (pendingRedirects.length) {
      const rs = pendingRedirects.slice()
      pendingRedirects = []
      for (const r of rs) {
        nfLog(`  -> send app:redirectFromFinder ${JSON.stringify(r)}`)
        wc.send('app:redirectFromFinder', r)
      }
    }
  } catch (e: any) {
    crashLog('flushOpenPaths', `${e?.message || e}\n${e?.stack || ''}`)
  }
  // 外部请求必须把窗口激活置前，否则用户看不到任何反应
  try {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
  } catch (e: any) {
    crashLog('flushOpenPaths.focus', e?.message || String(e))
  }
}

// open-file 事件必须在 ready 之前注册，避免冷启动时丢失第一个路径
app.on('open-file', (event, filePath) => {
  nfLog(`EVENT open-file: ${filePath}`)
  event.preventDefault()
  queueOpenPath(filePath)
})

// macOS「在文件中显示」交给第三方查看器时，个别系统版本发 open-url(file://)
app.on('open-url', (event, url) => {
  nfLog(`EVENT open-url: ${url}`)
  if (url.startsWith('file://')) {
    event.preventDefault()
    try { queueOpenPath(decodeURIComponent(url.slice(7)).split('#')[0]) } catch { /* ignore */ }
  }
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
  guardEnabled: boolean
  guardAuthorized: boolean
  /** 辅助功能权限（Dock 废纸篓事前拦截所需） */
  accessibilityAuthorized: boolean
  /** 废纸篓事前拦截 helper 是否已启动 */
  trashTapActive: boolean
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
  const [output, viewer, automation, a11y] = await Promise.all([
    runLaunchServices(['query', ...FINDER_UTIS]),
    runFileViewer(['status']),
    Promise.resolve().then(() => finderAutomationStatus()),
    accessibilityStatus(),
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
    guardEnabled: isGuardEnabled(),
    guardAuthorized: automation.authorized,
    accessibilityAuthorized: a11y,
    trashTapActive: trashTapActive,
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

/* ------------------------------------------------------------------ */
/* 下载完成感知                                                          */
/* macOS 的 Chrome「在 Finder 中显示」由系统硬编码调用 Finder，第三方无法接管；
   保存面板 NSSavePanel 也是系统级面板。为让下载后仍能用本软件查看，这里主动
   监听「下载」目录：识别浏览器临时文件（.crdownload/.download/.part 等）消失，
   或新文件落盘且大小稳定后，广播给窗口自动打开下载目录并选中新文件。 */
let downloadsWatcher: fs.FSWatcher | null = null
let downloadsPoll: NodeJS.Timeout | null = null
const partialExts = ['.crdownload', '.download', '.part', '.tmp', '.~part', '.download.part']
const isPartial = (name: string) => partialExts.some((e) => name.toLowerCase().endsWith(e))

function isDownloadsEnabled(): boolean {
  try {
    return fs.readFileSync(path.join(app.getPath('userData'), 'download-watch.json'), 'utf8').indexOf('false') < 0
  } catch { return true }
}

let lastNotifiedPath = ''
let lastNotifiedAt = 0
function notifyDownloadComplete(filePath: string) {
  if (!isDownloadsEnabled()) return
  // 去重：watch 事件与轮询可能同时命中同一文件，3 秒内不重复通知
  const now = Date.now()
  if (filePath === lastNotifiedPath && now - lastNotifiedAt < 3000) return
  lastNotifiedPath = filePath
  lastNotifiedAt = now
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('app:downloadComplete', filePath)
  }
}

let downloadsWatchStarted = false
function watchDownloads() {
  // 每个 BrowserWindow 加载完成都会调用；只启动一次，避免多窗口时重复 watch + 重复 5 秒轮询
  if (downloadsWatchStarted) return
  downloadsWatchStarted = true
  const dir = app.getPath('downloads')
  // 记录已知文件 + 大小，用于区分“已存在文件被改动”和“真正的新下载”
  let known = new Map<string, number>()
  const snapshot = () => {
    const next = new Map<string, number>()
    try {
      for (const name of fs.readdirSync(dir)) {
        if (isPartial(name)) continue
        try { next.set(name, fs.statSync(path.join(dir, name)).size) } catch { /* ignore */ }
      }
    } catch { /* 目录不可读 */ }
    return next
  }
  known = snapshot()

  const check = () => {
    const current = snapshot()
    const candidates: string[] = []
    for (const [name, size] of current) {
      if (!known.has(name)) candidates.push(name)          // 全新文件
      else if (known.get(name) !== size) candidates.push(name) // 大小变化（覆盖下载）
    }
    known = current
    if (!candidates.length) return
    // 过滤掉刚出现就立刻被删的临时项，取最近修改的一个作为“刚下载完成”的文件
    let newest: { path: string; mtime: number } | null = null
    for (const name of candidates) {
      const full = path.join(dir, name)
      try {
        const st = fs.statSync(full)
        if (!newest || st.mtimeMs > newest.mtime) newest = { path: full, mtime: st.mtimeMs }
      } catch { /* ignore */ }
    }
    if (newest && Date.now() - newest.mtime < 120000) notifyDownloadComplete(newest.path)
  }

  try {
    downloadsWatcher = fs.watch(dir, () => {
      // 浏览器下载时连续写入，防抖 800ms 避免把中间状态当成完成
      if (downloadsPoll) clearTimeout(downloadsPoll)
      downloadsPoll = setTimeout(check, 800)
    })
    downloadsWatcher.on('error', () => { /* 轮询兜底 */ })
  } catch { /* 部分系统不允许 watch，用轮询兜底 */ }

  // 5 秒轮询兜底：fs.watch 在某些文件系统/沙盒下不触发
  const timer = setInterval(check, 5000)
  timer.unref?.()
}

ipcMain.handle('system:setDownloadWatch', wrap((enabled: boolean) => {
  fs.mkdirSync(app.getPath('userData'), { recursive: true })
  fs.writeFileSync(path.join(app.getPath('userData'), 'download-watch.json'), JSON.stringify({ enabled }), 'utf8')
  return enabled
}))

ipcMain.handle('system:downloadWatchEnabled', wrap(() => isDownloadsEnabled()))

/* ------------------------------------------------------------------ */
/* 访达守卫：拦住「别的 App 唤起访达打开文件夹/定位文件」                    */
/* ------------------------------------------------------------------ */
/* 机制：Swift helper 监听访达激活事件（公开 API，无需授权）。一旦访达被唤起，
   主进程用 AppleScript 读它的前台窗口路径与选中项（归属本 App 的自动化授权），
   交给界面在星云文件里打开并选中，然后关掉访达那个窗口。
   这样即使某 App 硬编码走访达，用户看到的仍是星云文件。
   注意：Dock 访达图标、桌面图标、系统打开/保存面板无法拦截（macOS 硬限制）。 */
import { spawn as spawnChild, type ChildProcess } from 'node:child_process'

let guardChild: ChildProcess | null = null
let guardBusyUntil = 0
let guardEnabledCache: boolean | null = null
let guardPollTimer: NodeJS.Timeout | null = null
let lastRedirectedPath = ''
let lastRedirectAt = 0

/* Dock 废纸篓「事前拦截」helper：CGEventTap 在点击瞬间吞掉事件，
   访达根本不会被唤起，从根上消除"先弹访达再弹星云文件"的闪烁。
   需辅助功能权限；未授权时 helper 输出 NEED_A11Y 并等待授权。 */
let trashTapChild: ChildProcess | null = null
let trashTapStarting = false
let trashTapActive = false   // 仅当 helper 输出 TAP_OK（tap 真正建成）才为 true
let accessibilityCache: boolean | null = null

function trashTapHelper(): string {
  const packaged = path.join(process.resourcesPath, 'nebula_trash_intercept')
  if (fs.existsSync(packaged)) return packaged
  const devBinary = path.join(__dirname, '../scripts/nebula_trash_intercept')
  if (fs.existsSync(devBinary)) return devBinary
  const src = path.join(__dirname, '../scripts/trash_intercept.swift')
  if (fs.existsSync(src)) {
    const out = path.join(app.getPath('temp'), 'nebula_trash_intercept')
    try { execFileSync('swiftc', [src, '-o', out], { timeout: 30000, stdio: 'ignore' }) } catch { return '' }
    return out
  }
  return ''
}

/* Dock 透明拦截层：零 TCC 授权兜底。
   辅助功能授权在 macOS 27 上可能随时掉线，CGEventTap 一失效，用户点废纸篓
   就会先闪一下访达窗口。透明窗口属于本 App 自己，不依赖任何权限，点击落在
   废纸篓区域时直接被它消费，访达根本不会被唤起。与事件 tap 并存：tap 生效时
   事件在 tap 层已被吞掉，窗口收不到；tap 失效时由窗口兜底。 */
let dockOverlayChild: ChildProcess | null = null
function dockOverlayHelper(): string {
  const packaged = path.join(process.resourcesPath, 'nebula_dock_overlay')
  if (fs.existsSync(packaged)) return packaged
  const devBinary = path.join(__dirname, '../scripts/nebula_dock_overlay')
  if (fs.existsSync(devBinary)) return devBinary
  const src = path.join(__dirname, '../scripts/dock_overlay.swift')
  if (fs.existsSync(src)) {
    const out = path.join(app.getPath('temp'), 'nebula_dock_overlay')
    try { execFileSync('swiftc', [src, '-o', out], { timeout: 30000, stdio: 'ignore' }) } catch { return '' }
    return out
  }
  return ''
}

function startDockOverlay() {
  if (process.platform !== 'darwin') return
  if (dockOverlayChild && !dockOverlayChild.killed) return
  const helper = dockOverlayHelper()
  if (!helper || !fs.existsSync(helper)) return
  try {
    dockOverlayChild = spawnChild(helper, [], { stdio: ['ignore', 'pipe', 'ignore'] })
    let buf = ''
    dockOverlayChild.stdout?.on('data', (chunk: Buffer) => {
      buf += chunk.toString()
      const lines = buf.split('\n')
      buf = lines.pop() || ''
      for (const line of lines) {
        const s = line.trim()
        if (s.startsWith('DOCK_OVERLAY_READY')) guardLog(`Dock 透明拦截层：已覆盖 ${s.split(' ').slice(1).join(' ')}`)
        if (s.startsWith('DOCK_OVERLAY_CLICK')) {
          guardLog(`Dock 透明拦截层：点中废纸篓 ${s.split(' ').slice(1).join(' ')}（访达未被唤起）`)
          openNebulaTrash()
        }
      }
    })
    dockOverlayChild.on('error', () => { dockOverlayChild = null })
    dockOverlayChild.on('exit', () => {
      dockOverlayChild = null
      // 透明度窗口意外退出时立即重建，避免拦截出现空窗
      setTimeout(() => startDockOverlay(), 800)
    })
  } catch { dockOverlayChild = null }
}

function stopDockOverlay() {
  try { dockOverlayChild?.kill() } catch { /* ignore */ }
  dockOverlayChild = null
}

/* 检测辅助功能权限。
   用 Electron 官方 systemPreferences.isTrustedAccessibilityClient —— 它检查的是
   本 App（responsible process）的 TCC 授权，与真正跑 CGEventTap 的 helper 同源，
   比旧的 `swift -e` 临时进程可靠（临时进程身份不同，会误判）。
   macOS 27 上即使 helper 尚未重启，主 App 一旦被授权即返回 true。 */
function accessibilityStatus(): Promise<boolean> {
  let ok = false
  try { ok = systemPreferences.isTrustedAccessibilityClient(false) } catch { ok = false }
  accessibilityCache = ok
  return Promise.resolve(ok)
}

/* 打开系统设置的辅助功能页。
   macOS 26/27 的 Deep Link 结构变了，按版本依次尝试，直到有一个成功。 */
function openAccessibilityPane() {
  const links = macOSMajor() >= 26
    ? [
        'x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_Accessibility',
        'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
      ]
    : ['x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility']
  for (const link of links) {
    try { shell.openExternal(link); return } catch { /* 试下一个 */ }
  }
}

/* 请求辅助功能权限：
   1) 官方 API isTrustedAccessibilityClient(true) 触发系统授权对话框——这是唯一
      能让 macOS 把「星云文件」写入 TCC 辅助功能授权记录的正规入口；
   2) 同时打开系统设置对应面板，macOS 27 上用户需在弹窗里点「+」添加本 App、
      选「始终允许」，并逐条确认红色警告（约 9 次点击，属正常流程）；
   3) 不阻塞等待：下面的 a11yPollTimer 每 1.5 秒复查一次，用户一授权就自动
      启动拦截 helper 并通知界面收起横幅，无需回来点任何按钮、无需重启。 */
function requestAccessibility(): Promise<boolean> {
  let ok = false
  try { ok = systemPreferences.isTrustedAccessibilityClient(true) } catch { ok = false }
  openAccessibilityPane()
  accessibilityCache = ok
  if (ok) startTrashTap()
  return Promise.resolve(ok)
}

/* 授权状态轮询：用户在系统设置里完成授权的瞬间即被检测到，
   自动拉起废纸篓事前拦截，并向界面推送状态变化。 */
let a11yPollTimer: NodeJS.Timeout | null = null
function startAccessibilityPolling() {
  if (a11yPollTimer) return
  a11yPollTimer = setInterval(() => {
    let ok = false
    try { ok = systemPreferences.isTrustedAccessibilityClient(false) } catch { ok = false }
    if (ok === accessibilityCache) return
    accessibilityCache = ok
    guardLog(`辅助功能授权状态变化：${ok ? '已授权' : '未授权'}`)
    if (ok) {
      // 主 App 刚拿到辅助功能授权：必须杀掉旧的 NEED_A11Y helper 再重启，
      // 否则 startTrashTap 看到旧进程还在会直接 return，helper 永远卡在等待循环。
      stopTrashTap()
      startTrashTap()
    }
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
        win.webContents.send('app:accessibilityChanged', { authorized: ok })
      }
    }
  }, 1500)
  a11yPollTimer.unref?.()
}

/* 把「打开某个目录并选中」可靠地送到界面——关键：窗口可能全部被关闭（用户
   只关窗口、App 仍在 Dock 后台运行）。此时 getAllWindows() 为空，直接 send
   会石沉大海，表现就是"点废纸篓打不开"。这里先确保至少有一个窗口，再把请求
   放进 pending 队列，等新窗口 did-finish-load 时由 flushOpenPaths 转发。 */
function ensureWindowAndRedirect(target: string, selected: string) {
  const wins = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed() && !w.webContents.isDestroyed())
  if (wins.length === 0) {
    guardLog(`无窗口，重建窗口后再转接 -> ${target}`)
    // 走专用 redirect 队列，窗口加载完后以 app:redirectFromFinder 送出，
    // 与窗口已存在时的行为完全一致（新建 tab + 正确切到废纸篓视图）。
    pendingRedirects.push({ path: target, selected })
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow = null
    createWindow()
    // 新窗口 did-finish-load 会调 flushOpenPaths()，把上面的 pending 请求送出去
    return false
  }
  for (const win of wins) {
    win.webContents.send('app:redirectFromFinder', { path: target, selected })
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  }
  return true
}

/* 直接打开星云文件废纸篓（点击 Dock 废纸篓被拦截后的处理）。
   不再经过访达，因此没有任何闪烁。 */
function openNebulaTrash() {
  try {
    const trash = path.join(app.getPath('home'), '.Trash')
    const now = Date.now()
    // 与事后守卫共用去重，避免和 poll/helper 的转接叠加
    const signature = `${trash}\n`
    if (signature === lastRedirectedPath && now - lastRedirectAt < 2500) return
    lastRedirectedPath = signature
    lastRedirectAt = now
    guardBusyUntil = now + 1500
    if (!fs.existsSync(trash)) return
    guardLog(`[trashTap] 拦截点击 -> 星云文件废纸篓 ${trash}`)
    ensureWindowAndRedirect(trash, '')
  } catch (e: any) {
    crashLog('openNebulaTrash', `${e?.message || e}\n${e?.stack || ''}`)
  }
}

function startTrashTap() {
  if (process.platform !== 'darwin') return
  if (!isGuardEnabled()) return
  if (trashTapChild && !trashTapChild.killed) return
  // 总是启动 helper：辅助功能权限由 helper 自身的 AXIsProcessTrusted() 判断，
  // 未授权时它输出 NEED_A11Y 并每 2 秒重试，用户授权后自动进入 TAP_OK，
  // 无需重启 App。这里不要用 swift -e 预检测——预检测失败会导致 helper
  // 根本不启动，等待授权的循环也就永远不会跑。
  const helper = trashTapHelper()
  if (!helper || !fs.existsSync(helper)) return
  try {
    trashTapChild = spawnChild(helper, [], { stdio: ['ignore', 'pipe', 'ignore'] })
    let buf = ''
    trashTapChild.stdout?.on('data', (chunk: Buffer) => {
      buf += chunk.toString()
      const lines = buf.split('\n')
      buf = lines.pop() || ''
      for (const line of lines) {
        const s = line.trim()
        // TAP_OK / A11Y_GRANTED 是 tap 真正建成的强证据，可确认授权；
        // NEED_A11Y 不反向覆盖——helper 刚启动的时序迟滞可能误报，
        // 权威状态以主进程 systemPreferences 为准（见 a11yPollTimer）。
        if (s === 'TAP_OK') { accessibilityCache = true; trashTapActive = true; guardLog('废纸篓事前拦截：TAP_OK 已生效') }
        if (s === 'NEED_A11Y') { trashTapActive = false; guardLog('废纸篓事前拦截：NEED_A11Y 等待授权') }
        if (s === 'A11Y_GRANTED') { accessibilityCache = true; guardLog('废纸篓事前拦截：辅助功能已授予') }
        if (s === 'TAP_REENABLED') guardLog('废纸篓事前拦截：tap 被系统禁用后已重启用')
        if (s === 'TAP_FAILED') { trashTapActive = false; guardLog('废纸篓事前拦截：TAP_FAILED') }
        if (s.startsWith('TRASH_CLICKED')) {
          guardLog(`废纸篓事前拦截：${s}（访达未被唤起）`)
          openNebulaTrash()
        }
      }
    })
    trashTapChild.on('error', () => { trashTapChild = null })
    // helper 退出不再清空授权状态：权限属于主 App（由 systemPreferences 判定），
    // 与 helper 进程存活无关。清空会让界面误报"未授权"并弹横幅。
    trashTapChild.on('exit', () => { trashTapChild = null })
  } catch { trashTapChild = null }
}

function stopTrashTap() {
  try { trashTapChild?.kill() } catch { /* ignore */ }
  trashTapChild = null
  trashTapActive = false
}

function isGuardEnabled(): boolean {
  if (guardEnabledCache !== null) return guardEnabledCache
  try {
    const raw = fs.readFileSync(path.join(app.getPath('userData'), 'finder-guard.json'), 'utf8')
    guardEnabledCache = raw.indexOf('false') < 0
  } catch { guardEnabledCache = true }
  return guardEnabledCache!
}

/* 检测本 App 是否已获「控制访达」授权：试读一次访达窗口数量。
   -1743=用户拒绝、-1744=需要授权、-10004=权限违例，均视为未授权。 */
function finderAutomationStatus(): Promise<{ authorized: boolean; error?: string }> {
  return new Promise((resolve) => {
    // 超时放宽到 60 秒：首次调用会弹系统授权框，给用户足够时间点击"允许"
    execFile('osascript', ['-e', 'tell application "Finder" to get count of windows'], { timeout: 60000 }, (err, stdout, stderr) => {
      if (!err) { resolve({ authorized: true }); return }
      resolve({ authorized: false, error: `${stderr || err.message || ''}`.trim() })
    })
  })
}

/* 读取访达前台窗口路径与选中项，并在同一次 AppleScript 调用里立即隐藏访达。
   关键点：Dock 废纸篓/唤起访达时窗口会先绘制出来，过去"先读再隐藏"中间隔了
   一次 IPC 往返，用户能看到访达闪现。这里把 hide 放进同一条脚本，读到的
   瞬间访达就已隐藏，界面上来不及显示旧的访达窗口。 */
function readFinderFrontAndHide(): Promise<{ path: string; selected: string; remaining?: number } | null> {
  // 注意：Finder 是系统特殊进程，`tell Finder to hide` 不会关掉它的浏览窗口
  // （实测视频里访达废纸篓窗口始终停在屏幕中央）。必须用 `close front Finder window`
  // 真正关掉那个窗口，星云文件才能稳定置前。close 后窗口数会减少，helper/poll 的
  // 去重与 guardBusyUntil 会挡掉关窗引起的连锁激活。
  const script = `with timeout of 3 seconds
  tell application "Finder"
    try
      if frontmost and (count of Finder windows) > 0 then
        set fw to front Finder window
        set p to ""
        try
          set p to POSIX path of (target of fw as alias)
        end try
        if p is "" then
          try
            set p to POSIX path of ((target of fw) as text)
          end try
        end if
        set sel to ""
        try
          set theSel to selection
          if (count of theSel) > 0 then set sel to POSIX path of (item 1 of theSel as alias)
        end try
        -- 真正关闭访达前台窗口（hide 对 Finder 无效）
        try
          close fw
        end try
        set remaining to (count of Finder windows)
        return p & linefeed & sel & linefeed & remaining
      end if
    end try
  end tell
end timeout
return ""`
  return new Promise((resolve) => {
    execFile('osascript', ['-e', script], { timeout: 8000, maxBuffer: 1024 * 256 }, (err, stdout) => {
      if (err) { guardLog(`readFinderFrontAndHide ERR: ${err.message}`); resolve(null); return }
      // 脚本返回 path & linefeed & sel & linefeed & remaining。sel 常为空，
      // 必须保留空行按位置取值，不能用 filter(Boolean)（会把空 sel 挤掉导致错位）。
      const lines = `${stdout || ''}`.split('\n').map((s) => s.trim())
      if (!lines[0]) { resolve(null); return }
      const selected = lines[1] || ''
      const remainingRaw = (lines[2] || '').trim()
      const remaining = remainingRaw !== '' && !isNaN(Number(remainingRaw)) ? Number(remainingRaw) : undefined
      guardLog(`读访达窗口: path=${lines[0]} 选中=${selected || '(无)'} 关闭后剩余窗口=${remaining ?? '?'}`)
      resolve({ path: lines[0], selected, remaining })
    })
  })
}

/* 把读到的访达前台位置转到星云文件（访达已在 readFinderFrontAndHide 中隐藏） */
function applyFinderFront(front: { path: string; selected: string } | null, from: string) {
  if (!front || !front.path) { guardLog(`[${from}] 空路径，跳过`); return }
  const now = Date.now()
  // 去重：同一路径短时间内不重复转接（避免关窗连锁触发的循环）
  const signature = `${front.path}\n${front.selected || ''}`
  if (signature === lastRedirectedPath && now - lastRedirectAt < 4000) {
    guardLog(`[${from}] 去重跳过 ${front.path}`)
    return
  }
  lastRedirectedPath = signature
  lastRedirectAt = Date.now()
  let target = front.path
  let selected = front.selected
  try {
    if (fs.existsSync(target) && !fs.statSync(target).isDirectory()) {
      selected = target
      target = path.dirname(target)
    }
  } catch { /* 保持原样 */ }
  if (!fs.existsSync(target)) { guardLog(`[${from}] 路径不存在 ${target}`); return }
  guardLog(`[${from}] 转接 -> ${target} 选中=${selected || '(无)'}`)
  ensureWindowAndRedirect(target, selected)
  guardBusyUntil = Date.now() + 1200
}

/* 访达被唤起时转接：立即隐藏访达并读路径 → 通知界面打开。
   immediate 来自 helper 的激活信号；轮询是兜底。读到空路径会短间隔重试，
   因为 Dock 废纸篓点击瞬间访达窗口可能还没建好。 */
async function redirectFromFinder(immediate = false) {
  try {
    const now = Date.now()
    if (!isGuardEnabled() || now < guardBusyUntil) return
    const from = immediate ? 'helper' : 'poll'
    // 首次立即读，随后补 2 次（间隔 180ms）：覆盖窗口晚于激活信号出现的情况。
    // 未读到访达前台窗口是绝大多数轮询的常态（用户正在用星云文件），静默返回即可，
    // 不写日志，避免 guard.log 被每 250ms 刷屏。
    for (let attempt = 0; attempt < 3; attempt++) {
      const front = await readFinderFrontAndHide()
      if (front && front.path) {
        guardBusyUntil = Date.now() + 1200
        applyFinderFront(front, from)
        return
      }
      if (attempt < 2) await new Promise((r) => setTimeout(r, 180))
    }
  } catch (e: any) {
    crashLog('redirectFromFinder', `${e?.message || e}\n${e?.stack || ''}`)
  }
}

function finderGuardHelper(): string {
  const packaged = path.join(process.resourcesPath, 'nebula_finder_guard')
  if (fs.existsSync(packaged)) return packaged
  const devBinary = path.join(__dirname, '../scripts/nebula_finder_guard')
  if (fs.existsSync(devBinary)) return devBinary
  const src = path.join(__dirname, '../scripts/finder_guard.swift')
  if (fs.existsSync(src)) {
    const out = path.join(app.getPath('temp'), 'nebula_finder_guard')
    try { execFileSync('swiftc', [src, '-o', out], { timeout: 30000, stdio: 'ignore' }) } catch { return '' }
    return out
  }
  return ''
}

function startFinderGuard() {
  if (process.platform !== 'darwin' || !isGuardEnabled()) return

  // ===== 事前拦截（CGEventTap）优先：唯一能做到真正零闪现的路径 =====
  // 实测用户系统辅助功能已授权（AXIsProcessTrusted=true，helper 直跑 TAP_OK），
  // 此时点击 Dock 废纸篓的瞬间就把事件吞掉，访达根本不会被唤起——零闪现。
  // helper 自己会尝试建 tap：授权成功=TAP_OK 进入零闪现；未授权=NEED_A11Y 静默重试。
  // 不再用 systemPreferences 前置判断（它与 helper 的 TCC 身份可能不一致而误判）。
  startTrashTap()

  // ===== 事后极速守卫：事前拦截的兜底 =====
  // CGWindowList 高频检测 + 进程内预编译 AppleScript，访达窗口刚出现就关掉。
  // 仅当事前拦截没拦住（或用户未授权）时才由它接管。
  if (guardChild && !guardChild.killed) return
  const helper = finderGuardHelper()
  if (!helper || !fs.existsSync(helper)) return
  try {
    guardChild = spawnChild(helper, [], { stdio: ['ignore', 'pipe', 'ignore'] })
    let buf = ''
    guardChild.stdout?.on('data', (chunk: Buffer) => {
      buf += chunk.toString()
      const lines = buf.split('\n')
      buf = lines.pop() || ''
      for (const line of lines) {
        const s = line.trim()
        if (s === 'READY') guardLog('免授权极速守卫：READY（无需辅助功能授权）')
        if (s.startsWith('SELFTEST_OK|')) guardLog(`免授权极速守卫：自测通过，访达自动化可用，当前窗口数=${s.split('|')[1]}`)
        if (s.startsWith('SELFTEST_ERR|')) guardLog(`免授权极速守卫：自测失败 ${s}`)
        if (s.startsWith('SELFTEST_PID|')) guardLog(`免授权极速守卫：${s}`)
        if (s.startsWith('SELFTEST_DETECT|')) guardLog(`免授权极速守卫：${s}`)
        // 新守卫在进程内已完成「读路径 + 关窗」（~10ms），这里直接转接，
        // 绝不能再走 redirectFromFinder 的慢速 osascript（那正是闪现元凶）。
        if (s.startsWith('FRONT|')) {
          // 第一时间置 busy，彻底挡住慢速 poll 抢先关窗造成闪现
          guardBusyUntil = Date.now() + 1500
          const parts = s.split('|')
          const p = parts[1] || ''
          const sel = parts[2] || ''
          const remaining = parts[3] ?? '?'
          const closeErr = parts[4] || ''
          guardLog(`免授权极速守卫：接管 FRONT path=${p} 选中=${sel || '(无)'} 关窗后剩余=${remaining}${closeErr ? ' 关窗错误=' + closeErr : ''}`)
          if (p) {
            applyFinderFront({ path: p, selected: sel }, 'fast')
          } else {
            // 废纸篓窗口 target 偶尔读不到路径，直接开星云废纸篓兜底
            openNebulaTrash()
          }
        }
        if (s.startsWith('ERR|')) guardLog(`免授权极速守卫：${s}`)
      }
    })
    guardChild.on('error', () => { guardChild = null })
    // 守卫意外退出时自动重启（macOS 偶发杀后台 helper）
    guardChild.on('exit', () => {
      guardChild = null
      if (isGuardEnabled()) setTimeout(() => startFinderGuard(), 1200)
    })
  } catch { guardChild = null }

  // 低频轮询兜底：仅覆盖「事前拦截未建成 + 事后 helper 恰好漏检」的边缘情况。
  // 关键：间隔拉到 1200ms，且每次先看 guardBusyUntil——毫秒级 helper 一旦命中
  // 会把 busy 窗口设为 1200ms，poll 在此期间直接跳过，绝不抢在 helper 前面
  // 用慢速 osascript 关窗（那正是用户看到访达闪现的元凶）。
  if (!guardPollTimer) {
    guardPollTimer = setInterval(() => {
      if (Date.now() < guardBusyUntil) return
      // 事后极速 helper 进程存活时，完全交给它（12ms 检测 + 进程内脚本 ~10ms）。
      // 慢速 poll（osascript ~246ms）只要先命中一次，就会让访达闪现——哪怕 helper
      // 18ms 后到也被去重挡掉。所以只要 helper 活着，poll 一律不做事后补救。
      // 只有 helper 进程意外退出、尚未重启的空窗期，poll 才作为兜底。
      if (guardChild && !guardChild.killed) return
      redirectFromFinder()
    }, 1200)
    guardPollTimer.unref?.()
  }
}

function stopFinderGuard() {
  try { guardChild?.kill() } catch { /* ignore */ }
  guardChild = null
  if (guardPollTimer) { clearInterval(guardPollTimer); guardPollTimer = null }
}

ipcMain.handle('finder:guardEnabled', wrap(() => isGuardEnabled()))
ipcMain.handle('finder:setGuard', wrap((enabled: boolean) => {
  fs.mkdirSync(app.getPath('userData'), { recursive: true })
  fs.writeFileSync(path.join(app.getPath('userData'), 'finder-guard.json'), JSON.stringify({ enabled }), 'utf8')
  guardEnabledCache = enabled
  if (enabled) { startFinderGuard(); startTrashTap() } else { stopFinderGuard(); stopTrashTap() }
  return enabled
}))
ipcMain.handle('finder:automationStatus', wrap(() => finderAutomationStatus()))
ipcMain.handle('finder:accessibilityStatus', wrap(() => accessibilityStatus()))
ipcMain.handle('finder:requestAccessibility', wrap(() => requestAccessibility()))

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
  // 渲染进程真正挂载完所有 IPC 监听器后发来的就绪信号。只有此时 flush 待转接
  // 队列才不会丢事件——did-finish-load 只代表 HTML 加载完，React useEffect 尚未执行，
  // 那时 send 的 app:redirectFromFinder/openPaths 会因为没有监听器而静默丢弃。
  win.webContents.on('ipc-message', (_e, channel) => {
    if (channel === 'renderer:ready') {
      guardLog('渲染进程就绪（renderer:ready），flush 待转接队列')
      flushOpenPaths()
    }
  })

  win.webContents.on('did-finish-load', () => {
    if (!win.isDestroyed()) win.webContents.setZoomFactor(1.25)
    // 兜底：若 renderer:ready 因任何原因丢失，延迟 1.2s 再 flush 一次，
    // 确保待转接队列不会永久卡住（正常路径由 renderer:ready 立即 flush）。
    setTimeout(() => { if (!win.isDestroyed()) flushOpenPaths() }, 1200)
    watchVolumes()
    watchDownloads()
    if (isGuardEnabled()) {
      // 零闪现的第一道防线立即就位（只是 spawn 一个已编译好的 helper）；
      // 事后守卫 + 辅助功能轮询推迟到首屏绘制后，避免和 React 挂载抢 CPU。
      // 即使这 250ms 内点废纸篓，whenReady 里启动的透明 Dock 层也已完成拦截。
      startTrashTap()
      setTimeout(() => {
        startFinderGuard()
        startAccessibilityPolling()
      }, 250)
    }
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
  // 零授权透明拦截层：必须在任何访达窗口出现前就位
  startDockOverlay()
  // 先建窗口再收请求：冷启动时 argv/open-file 带来的路径要能立刻转发到界面。
  // 守卫会触发「控制访达」授权弹窗，放在窗口加载后启动，避免阻塞首屏。
  createWindow()

  // 冷启动：从 argv 收集外部传入的文件夹路径（跳过 electron 可执行与 app 路径等）
  // 生产模式下 argv 形如 [Electron, /path/to/NebulaFinder.app, /目标文件夹]
  // 也兼容命令行 `open -a NebulaFinder /path` 与 `NebulaFinder /path`
  for (const arg of process.argv.slice(1)) {
    if (arg.startsWith('-')) continue
    if (arg.endsWith('.app')) continue
    if (fs.existsSync(arg)) queueOpenPath(arg)
  }
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', () => {
  stopDockOverlay()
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
ipcMain.handle('window:new', wrap((p?: string, x?: number, y?: number) => {
  guardLog(`[新窗口] window:new p=${p || '(none)'} x=${x} y=${y}`)
  // 先建窗口：queueOpenPath 会立即 flushOpenPaths，而 flush 只发给 mainWindow。
  // 必须先让新窗口成为 mainWindow，路径才会进入新窗口而不是当前窗口。
  // 新窗口首屏加载中时 flush 会被跳过，路径留在队列里，renderer:ready 后再送达。
  createWindow()
  // 拖动标签脱出时（带坐标参数），把新窗口放到鼠标释放处（Windows 行为）。
  // 关键：绝不用渲染层传来的 screenX/Y——macOS Chromium 的 DragEvent 坐标不可靠，
  // 拖出窗口后常为 0 或负值，会把窗口定位到屏幕外。改用系统级 getCursorScreenPoint()
  // 直接读拖放结束时的真实鼠标位置，再 clamp 到屏幕可用区。
  if (Number.isFinite(x) && Number.isFinite(y) && mainWindow && !mainWindow.isDestroyed()) {
    const cursor = screen.getCursorScreenPoint()
    const area = screen.getDisplayMatching({ x: cursor.x, y: cursor.y, width: 1, height: 1 }).workArea
    const bw = Math.min(1600, area.width - 40)
    const bh = Math.max(560, Math.min(1040, area.height - 80))
    const px = Math.max(area.x, Math.min(cursor.x - 80, area.x + area.width - bw))
    const py = Math.max(area.y, Math.min(cursor.y - 20, area.y + area.height - bh))
    guardLog(`[window:new] cursor=${cursor.x},${cursor.y} area=${area.x},${area.y},${area.width},${area.height} -> setBounds ${Math.round(px)},${Math.round(py)}`)
    mainWindow.setBounds({ x: Math.round(px), y: Math.round(py), width: bw, height: bh })
  }
  if (p && fs.existsSync(p)) queueOpenPath(p)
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

/** 读取 macOS 磁盘属性，判断该挂载点是否允许弹出（同步版仅用于弹出前的再次确认） */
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

/* 启动/刷新磁盘列表时用异步 + 并发查询 Ejectable。
   旧实现每个卷都同步跑一次 diskutil（最多 2 秒），插了几个盘首屏就会明显卡住。 */
const ejectableCache = new Map<string, { at: number; value: boolean }>()
function isEjectableAsync(mount: string): Promise<boolean> {
  const cached = ejectableCache.get(mount)
  if (cached && Date.now() - cached.at < 10_000) return Promise.resolve(cached.value)
  return new Promise((resolve) => {
    execFile('diskutil', ['info', '-plist', mount], {
      timeout: 3000, maxBuffer: 1024 * 1024,
    }, (err, stdout) => {
      const value = !err && /<key>Ejectable<\/key>\s*<true\s*\/>/.test(`${stdout || ''}`)
      ejectableCache.set(mount, { at: Date.now(), value })
      resolve(value)
    })
  })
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

    const candidates: Array<{ mount: typeof mounts[number]; info: { total: number; used: number; free: number } }> = []
    for (const m of mounts) {
      const info = statSync(m.path) || (await statfsViaDf(m.path))
      if (!info || info.total < 1024 * 1024 * 50) continue // 过滤极小的伪卷
      try {
        const st = fs.statSync(m.path)
        const key = `${st.dev}`
        if (seen.has(key)) continue
        seen.add(key)
      } catch {
        /* ignore */
      }
      candidates.push({ mount: m, info })
    }
    const drives = await Promise.all(candidates.map(async ({ mount: m, info }) => ({
      id: m.path,
      name: m.name,
      path: m.path,
      total: info.total,
      used: info.used,
      free: info.free,
      kind: m.kind,
      ejectable: m.kind === 'volume' && await isEjectableAsync(m.path),
    })))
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
  wrapMutating(async (mountPath: string): Promise<boolean> => {
    ejectableCache.clear()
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

/* 废纸篓读取：绝不直接 readdir（~/.Trash 与外置卷 .Trashes 受 TCC 保护，
   macOS 27 的「完全磁盘访问权限」弹窗只给「取消」，用户根本授不上）。
   改为让访达用自己已有的系统权限列举废纸篓。主 App 已持有访达自动化授权
   （守卫 SELFTEST_OK 已证明），helper 作为其子进程继承同一 responsible process。
   此方式不弹任何新授权、不打开访达窗口，也不要求「完全磁盘访问权限」。 */
interface TrashListResult { entries: FileEntry[] | null; error?: string }
let trashListCache: { at: number; result: TrashListResult } | null = null

function listTrashViaFinder(force = false): TrashListResult {
  const now = Date.now()
  if (!force && trashListCache && now - trashListCache.at < 900) return trashListCache.result
  const result: TrashListResult = { entries: null }
  try {
    const helper = finderGuardHelper()
    if (!helper || !fs.existsSync(helper)) throw new Error('缺少访达桥接程序')
    // 必须把所有卷的废纸篓真实路径传给访达：Finder 的 `trash` 只覆盖启动卷，
    // 用户截图里的文件大多在 Data 盘 .Trashes/501，单问 `trash` 会得到 0 项。
    const out = execFileSync(helper, ['--list-trash', ...allTrashDirs()], {
      encoding: 'utf8', timeout: 8000, stdio: ['ignore', 'pipe', 'pipe'],
    })
    if (out.startsWith('ERR|')) throw new Error(out.slice(4).trim() || '访达自动化被拒绝')
    for (const l of out.split('\n')) {
      if (l.startsWith('TRASH_DEBUG|')) guardLog(`[废纸篓] ${l}`)
    }
    const a = out.indexOf('TRASH_ITEMS_BEGIN')
    const b = out.indexOf('TRASH_ITEMS_END')
    if (a < 0 || b < 0) throw new Error('访达未返回废纸篓清单')
    const body = out.slice(a + 'TRASH_ITEMS_BEGIN'.length, b).trim()
    const entries: FileEntry[] = []
    const seen = new Set<string>()
    for (const line of body.split('\n')) {
      if (!line.trim()) continue
      const f = line.split('\t')
      const p = f[0] || ''
      const name = f[1] || path.basename(p)
      if (!p || seen.has(p)) continue
      if (name.startsWith('.')) continue // Finder 隐藏项不展示
      seen.add(p)
      const cls = (f[4] || '').toLowerCase()
      const isDir = cls === 'folder' || cls === 'disk' || cls === 'application file'
      const isApp = name.toLowerCase().endsWith('.app')
      entries.push({
        name,
        path: p,
        isDirectory: isDir,
        isSymlink: cls === 'alias file',
        size: Number.isFinite(Number(f[2])) ? Number(f[2]) : 0,
        mtime: Number.isFinite(Number(f[3])) ? Number(f[3]) * 1000 : 0,
        ext: (!isDir || isApp) ? path.extname(name).toLowerCase().slice(1) : '',
      })
    }
    result.entries = entries
  } catch (e: any) {
    result.error = String(e?.stderr?.toString?.() || e?.message || e || '未知错误')
    guardLog(`[废纸篓] 访达桥接失败：${result.error}`)
  }
  trashListCache = { at: now, result }
  return result
}

// 废纸篓 ~/.Trash / .Trashes 受 macOS TCC 保护，需「完全磁盘访问权限」才能读取。
// 这里做真实探测而非猜测：能列举即视为已授权。
ipcMain.handle('system:trashAccess', wrap((trashPath?: string) => {
  // 废纸篓是跨卷聚合视图（~/.Trash + 每个卷的 .Trashes/<uid>）。
  // 只要用户查看的是废纸篓，就必须检查「所有」卷的废纸篓：主废纸篓可读、
  // 但 Data 盘等外置卷报 EPERM 时，聚合视图会静默少显示内容（看起来像空）。
  // 因此检测目标始终是 allTrashDirs()，而不是只看传入的当前目录。
  // 只有明确传入一个「非废纸篓」路径时，才检测该单一路径（兼容旧调用）。
  const isTrash = !!trashPath && isTrashDir(trashPath)
  const targets = (!trashPath || isTrash) ? allTrashDirs() : [trashPath!]
  for (const target of targets) {
    try { fs.readdirSync(target) }
    catch (e: any) {
      return {
        readable: false,
        path: target,
        reason: String(e?.code || e?.message || 'EPERM'),
        blockedPath: target,
      }
    }
  }
  return { readable: true, path: targets[0] || HOME_TRASH }
}))

// 打开「系统设置 → 隐私与安全性 → 完全磁盘访问权限」面板，
// 用户把星云文件加进去后需重启 App 才会生效。
ipcMain.handle('system:openFullDiskAccess', wrap(() => {
  // 先隐藏星云文件所有窗口：macOS 的「完全磁盘访问权限」警告框左下角有
  // 「打开完全磁盘访问权限」按钮，若被 App 自己的弹窗压住，用户只能看到
  // 右下角「取消」，就会以为无法授权。隐藏窗口后按钮完整露出。
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.hide()
  }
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

/* 目录列表缓存 + 异步 stat。
   旧实现用 readdirSync + 每项 statSync，几千项目录会把 Electron 主进程整个阻塞，
   窗口拖动、菜单、其它 IPC 全部卡住；现在改为 fs.promises（线程池）并缓存 1.5 秒，
   来回切换目录/撤销后可即时返回，同时文件操作会主动使缓存失效。 */
let fsCacheVersion = 0
const dirListCache = new Map<string, { at: number; version: number; entries: FileEntry[] }>()
const LIST_CACHE_TTL = 1500
function invalidateDirCache() {
  fsCacheVersion++
  dirListCache.clear()
}

/** 文件变更后让目录缓存立即失效，避免刷新回来还是旧列表 */
function wrapMutating<T>(fn: (...args: any[]) => T | Promise<T>) {
  return wrap(async (...args: any[]) => {
    const data = await fn(...args)
    invalidateDirCache()
    return data
  })
}

async function readDirEntries(d: string, showHidden: boolean): Promise<FileEntry[]> {
  let ents: fs.Dirent[]
  try {
    ents = await fs.promises.readdir(d, { withFileTypes: true })
  } catch {
    return []
  }
  const out: FileEntry[] = []
  let cursor = 0
  // 并发受控：既不阻塞主进程，也不会一次开几千个 stat 把线程池打满
  const workers = Array.from({ length: Math.min(24, Math.max(1, ents.length)) }, async () => {
    while (cursor < ents.length) {
      const e = ents[cursor++]
      if (!showHidden && e.name.startsWith('.')) continue
      // 系统根目录 / 下的 Volumes 是挂载点，原生访达不显示它（各卷已在侧边栏列出）。
      if (d === '/' && e.name === 'Volumes') continue
      const full = path.join(d, e.name)
      let size = 0
      let mtime = 0
      let isDir = e.isDirectory()
      const isSymlink = e.isSymbolicLink()
      try {
        const st = await fs.promises.stat(full)
        size = st.size
        mtime = st.mtimeMs
        if (isSymlink) isDir = st.isDirectory()
      } catch {
        /* ignore broken symlink */
      }
      // .app 是 bundle 目录，但应视为"应用程序"而非普通文件夹：保留 ext 供界面识别。
      const isApp = isDir && e.name.toLowerCase().endsWith('.app')
      out.push({
        name: e.name,
        path: full,
        isDirectory: isDir,
        isSymlink,
        size,
        mtime,
        ext: (!isDir || isApp) ? path.extname(e.name).toLowerCase().slice(1) : '',
      })
    }
  })
  await Promise.all(workers)
  return out
}

ipcMain.handle(
  'fs:list',
  wrap(async (dir: string, showHidden = false): Promise<FileEntry[]> => {
    const key = `${dir}::${showHidden}`
    const cached = dirListCache.get(key)
    if (cached && cached.version === fsCacheVersion && Date.now() - cached.at < LIST_CACHE_TTL) {
      return cached.entries
    }
    // 废纸篓跨卷聚合：Windows 回收站和 macOS Finder 都把所有卷的已删除项放在同一视图
    const dirs = isTrashDir(dir) ? allTrashDirs() : [dir]
    const groups = await Promise.all(dirs.map((d) => readDirEntries(d, showHidden)))
    const out = groups.flat()
    out.sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1
      return a.name.localeCompare(b.name, 'zh-CN', { numeric: true })
    })
    if (dirListCache.size > 240) dirListCache.clear()
    dirListCache.set(key, { at: Date.now(), version: fsCacheVersion, entries: out })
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
  wrap(async (root: string, query: string, maxResults = 400): Promise<SearchResult[]> => {
    const q = query.trim().toLowerCase()
    const out: SearchResult[] = []
    if (!q || !root || root === '__this_pc__') return out
    const MAX_DEPTH = 12
    const visited = new Set<string>()
    let scannedDirs = 0
    const walk = async (dir: string, depth: number): Promise<void> => {
      if (out.length >= maxResults || depth > MAX_DEPTH) return
      let ents: fs.Dirent[] = []
      try { ents = await fs.promises.readdir(dir, { withFileTypes: true }) } catch { return }
      // 每扫 40 个目录让出一次事件循环，输入搜索词时界面仍可响应
      if (++scannedDirs % 40 === 0) await new Promise((r) => setImmediate(r))
      for (const e of ents) {
        if (out.length >= maxResults) break
        const full = path.join(dir, e.name)
        if (e.name.toLowerCase().includes(q)) {
          let size = 0, mtime = 0, isDir = e.isDirectory(), isLink = e.isSymbolicLink()
          try {
            const st = await fs.promises.stat(full)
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
        try { real = await fs.promises.realpath(full) } catch { continue }
        if (visited.has(real)) continue
        visited.add(real)
        let isDir = e.isDirectory()
        if (e.isSymbolicLink()) {
          try { isDir = (await fs.promises.stat(full)).isDirectory() } catch { continue }
        }
        if (isDir) await walk(full, depth + 1)
      }
    }
    await walk(root, 0)
    return out
  }),
)

ipcMain.handle('fs:exists', wrap((p: string) => fs.existsSync(p)))

// Windows 资源管理器「创建快捷方式」：在 macOS 上以符号链接实现
ipcMain.handle('fs:shortcut', wrapMutating((p: string) => {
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
  wrapMutating((parent: string, name: string) => {
    const target = path.join(parent, name)
    fs.mkdirSync(target, { recursive: false })
    return target
  }),
)

ipcMain.handle(
  'fs:rename',
  wrapMutating((oldPath: string, newName: string) => {
    const target = path.join(path.dirname(oldPath), newName)
    if (target !== oldPath && fs.existsSync(target)) throw new Error('同名文件或文件夹已存在')
    fs.renameSync(oldPath, target)
    return target
  }),
)

/* 记录「原路径 → 废纸篓内路径」，供 Ctrl+Z 撤销删除时把正确的废纸篓项交还 Finder 还原 */
const trashMap = new Map<string, string>()
ipcMain.handle('fs:trash', wrapMutating(async (paths: string[]) => {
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
ipcMain.handle('fs:undoTrash', wrapMutating(async (originals: string[]) => {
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

ipcMain.handle('fs:deletePermanently', wrapMutating(async (paths: string[]) => {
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
ipcMain.handle('fs:emptyTrash', wrapMutating(async () => {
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
ipcMain.handle('fs:trashRestore', wrapMutating(async (paths: string[]) => {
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

ipcMain.handle('fs:copy', wrapMutating(async (sources: string[], destDir: string) => {
  for (const src of sources) await copyRecursive(src, path.join(destDir, path.basename(src)))
  return true
}))

ipcMain.handle('fs:move', wrapMutating(async (sources: string[], destDir: string) => {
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

/* macOS 原生空格预览（Quick Look）：调用系统 qlmanage -p，弹出的是 Finder 空格同款预览面板。
   预览窗口关闭前 qlmanage 会一直运行，故用 spawn 分离进程，不阻塞主进程。 */
ipcMain.handle('fs:quickLook', wrap((paths: string[]) => {
  if (process.platform !== 'darwin' || !paths.length) return false
  const valid = paths.filter((p) => {
    try { return fs.existsSync(p) } catch { return false }
  }).slice(0, 8) // 全选大量文件时避免一次拉起过多 qlmanage 进程拖垮系统
  if (!valid.length) return false
  try {
    const child = spawnChild('/usr/bin/qlmanage', ['-p', ...valid], {
      stdio: 'ignore',
      detached: true,
    })
    child.on('error', () => undefined)
    child.unref()
    return true
  } catch {
    return false
  }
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
    // setDefaultApplication 会弹系统授权框，需用户点击确认，超时必须放宽到 2 分钟
    execFile(helper, args, { timeout: 120000 }, (err, stdout, stderr) => {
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
ipcMain.handle('fs:newFile', wrapMutating((parent: string, name: string, kind: string) => {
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

/* 缩略图专用接口：在主进程直接缩放，避免把整张原图 base64 传到渲染进程。
   大图目录里这是响应速度的关键——旧实现每张图都全文读取 + 跨进程传几 MB。 */
const thumbnailCache = new Map<string, string>()
ipcMain.handle('fs:thumb', wrap(async (p: string, ext: string, px = 96): Promise<string> => {
  const key = `${p}::${px}`
  const cached = thumbnailCache.get(key)
  if (cached !== undefined) return cached
  let url = ''
  try {
    const img = nativeImage.createFromPath(p)
    if (!img.isEmpty()) {
      const scaled = img.resize({ width: px, height: px, quality: 'good' })
      url = `data:image/png;base64,${scaled.toPNG().toString('base64')}`
    }
  } catch { /* 不支持的格式走下面的兜底 */ }
  if (!url) {
    try {
      const st = fs.statSync(p)
      const imageExts = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'heic'])
      if (st.isFile() && imageExts.has(ext) && st.size <= 8 * 1024 * 1024) {
        const data = fs.readFileSync(p).toString('base64')
        const mime = ext === 'jpg' ? 'jpeg' : ext
        url = `data:image/${mime};base64,${data}`
      }
    } catch { /* 回退到内置图标 */ }
  }
  if (thumbnailCache.size > 400) thumbnailCache.clear()
  thumbnailCache.set(key, url)
  return url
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
