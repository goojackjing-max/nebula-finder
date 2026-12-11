import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CheckCircle2, XCircle, Info } from 'lucide-react'
import TitleBar from './components/TitleBar'
import Toolbar from './components/Toolbar'
import AddressBar from './components/AddressBar'
import Sidebar from './components/Sidebar'
import DriveGrid from './components/DriveGrid'
import FileView from './components/FileView'
import StatusBar from './components/StatusBar'
import ContextMenu from './components/ContextMenu'
import Dialogs from './components/Dialogs'
import FinderSettings from './components/FinderSettings'
import FolderOptions from './components/FolderOptions'
import TrashDenied from './components/TrashDenied'
import { DetailsPane, PreviewPane } from './components/Panes'
import {
  THIS_PC,
  type DriveInfo, type FileEntry, type SearchResult, type Locations, type ViewMode, type SortKey,
  type ClipboardState, type ContextMenuState, type DialogState, type ToastState,
} from './types'
import { parentPath, sortEntries } from './utils'
import { getDraggingPaths, clearDraggingPaths } from './dragState'

/* 每个标签页拥有独立的浏览状态（路径 / 历史 / 选中 / 搜索） */
interface TabState {
  id: number
  title: string
  path: string
  history: string[]
  histIdx: number
  selected: Set<string>
  query: string
}

let tabSeq = 1
const makeTab = (): TabState => ({
  id: tabSeq++, title: '此电脑', path: THIS_PC,
  history: [THIS_PC], histIdx: 0, selected: new Set(), query: '',
})

export default function App() {
  const [tabs, setTabs] = useState<TabState[]>(() => [makeTab()])
  const [activeTabId, setActiveTabId] = useState<number>(1)
  const [entries, setEntries] = useState<FileEntry[]>([])
  const [drives, setDrives] = useState<DriveInfo[]>([])
  const [locations, setLocations] = useState<Locations | null>(null)
  const [clipboard, setClipboard] = useState<ClipboardState | null>(null)
  const [view, setView] = useState<ViewMode>('details')
  const [sortBy, setSortBy] = useState<SortKey>('name')
  const [sortAsc, setSortAsc] = useState(true)
  const [groupBy, setGroupBy] = useState<SortKey | null>(null)
  /* 键盘焦点项（Windows 方向键导航）：与 selected 分离，焦点项可以有虚线框但不选中 */
  const [focusedPath, setFocusedPath] = useState<string | null>(null)
  const typeAhead = useRef({ text: '', at: 0 })
  const [showHidden, setShowHidden] = useState(false)
  const [showExt, setShowExt] = useState(true)
  const [itemCheckboxes, setItemCheckboxes] = useState<boolean>(() => localStorage.getItem('nebula-item-checkboxes') === '1')
  const [detailsPane, setDetailsPane] = useState(false)
  const [previewPane, setPreviewPane] = useState(false)
  /* 递归搜索：query 非空时对当前目录及子目录搜索，结果独立于目录内容 */
  const [searchResults, setSearchResults] = useState<SearchResult[] | null>(null)
  const [searching, setSearching] = useState(false)
  /* 搜索类型筛选（Windows 搜索工具）：all / folder / document / image / video / audio / archive */
  const [searchTypeFilter, setSearchTypeFilter] = useState<string>('all')
  /* 地址栏输入路径（Ctrl+L） */
  const [addressEditing, setAddressEditing] = useState(false)
  const [pathHistory, setPathHistory] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem('nebula-path-history') || '[]') } catch { return [] }
  })
  /* 废纸篓被 TCC 拦截：记录权限被拒，展示引导页而非“此文件夹为空” */
  const [trashDenied, setTrashDenied] = useState(false)
  const [trashReason, setTrashReason] = useState('EPERM')

  /* 当前活动标签及其派生状态 */
  const activeTab = tabs.find((t) => t.id === activeTabId) || tabs[0]
  const path = activeTab.path
  const history = activeTab.history
  const histIdx = activeTab.histIdx
  const selected = activeTab.selected
  const query = activeTab.query

  /* 更新当前活动标签的部分字段（支持函数式更新） */
  const patchTab = useCallback((patch: Partial<TabState> | ((t: TabState) => Partial<TabState>)) => {
    setTabs((prev) => prev.map((t) => {
      if (t.id !== activeTabId) return t
      const p = typeof patch === 'function' ? patch(t) : patch
      return { ...t, ...p }
    }))
  }, [activeTabId])

  /* 新建标签页 */
  const newTab = useCallback(() => {
    const t = makeTab()
    setTabs((prev) => [...prev, t])
    setActiveTabId(t.id)
    setEntries([])
    setCtxMenu(null)
  }, [])

  /* 关闭标签页（至少保留一个） */
  const closeTab = useCallback((id: number) => {
    setTabs((prev) => {
      if (prev.length <= 1) return prev
      const idx = prev.findIndex((t) => t.id === id)
      const next = prev.filter((t) => t.id !== id)
      if (id === activeTabId) {
        const target = next[Math.max(0, idx - 1)]
        setActiveTabId(target.id)
        setEntries([])
      }
      return next
    })
  }, [activeTabId])

  /* 切换标签页 */
  const selectTab = useCallback((id: number) => {
    if (id === activeTabId) return
    setActiveTabId(id)
    setEntries([])
    setCtxMenu(null)
  }, [activeTabId])

  /* 拖动标签页重排序 */
  const moveTab = useCallback((fromId: number, toId: number) => {
    setTabs((prev) => {
      const from = prev.findIndex((t) => t.id === fromId)
      const to = prev.findIndex((t) => t.id === toId)
      if (from < 0 || to < 0 || from === to) return prev
      const next = prev.slice()
      const [moved] = next.splice(from, 1)
      next.splice(to, 0, moved)
      return next
    })
  }, [])

  /* 标签页列表下拉：快速在打开的标签之间切换 */
  const openTabList = useCallback((anchor: HTMLElement) => {
    const rect = anchor.getBoundingClientRect()
    if (tabs.length < 2) return
    setCtxMenu({
      x: Math.min(rect.left, window.innerWidth - 240),
      y: rect.bottom + 4,
      entry: null,
      tabList: tabs.map((t, i) => ({ id: t.id, title: t.title, active: t.id === activeTabId, index: i + 1 })),
    })
  }, [tabs, activeTabId])
  const [ctxMenu, setCtxMenu] = useState<ContextMenuState | null>(null)
  const [dialog, setDialog] = useState<DialogState>(null)
  const [dialogBusy, setDialogBusy] = useState(false)
  const [finderOpen, setFinderOpen] = useState(false)
  const [optionsOpen, setOptionsOpen] = useState(false)
  const [toast, setToast] = useState<ToastState | null>(null)
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    const saved = Number(localStorage.getItem('nebula-sidebar-width'))
    return saved >= 170 && saved <= 420 ? saved : 226
  })
  const [maximized, setMaximized] = useState(false)
  const [iconZoom, setIconZoom] = useState<number>(() => {
    const n = Number(localStorage.getItem('nebula-icon-zoom'))
    return n >= 0.6 && n <= 2 ? n : 1
  })
  /* Windows 行为：Ctrl/⌘ + 滚轮缩放图标大小 */
  const handleWheel = useCallback((e: React.WheelEvent) => {
    if (!e.ctrlKey && !e.metaKey) return
    e.preventDefault()
    setIconZoom((z) => {
      const next = Math.max(0.6, Math.min(2, +(z + (e.deltaY < 0 ? 0.1 : -0.1)).toFixed(2)))
      try { localStorage.setItem('nebula-icon-zoom', String(next)) } catch { /* ignore */ }
      return next
    })
  }, [])
  const [loading, setLoading] = useState(false)
  const [appVersion, setAppVersion] = useState('1.0.0')
  const [apps, setApps] = useState<{ name: string; path: string; bundleId: string }[]>([])
  /* 「打开方式」子菜单：按右键目标文件查询能打开它的程序（Windows 语义）。
     菜单打开时异步查询，得到之前先用全量 apps，避免菜单空窗。 */
  const [openWithApps, setOpenWithApps] = useState<{ name: string; path: string; bundleId: string }[] | null>(null)
  const [defaultAppBundleId, setDefaultAppBundleId] = useState<string>('')
  const [favorites, setFavorites] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem('nebula-favorites') || '[]') } catch { return [] }
  })
  /* 快速访问固定的文件夹（Windows「固定到快速访问」） */
  const [quickPinned, setQuickPinned] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem('nebula-quick-pinned') || '[]') } catch { return [] }
  })
  const toastTimer = useRef<number | null>(null)
  /* 撤销栈：记录可撤销的文件操作（Windows Ctrl+Z）。每项保存反向操作。 */
  const undoStack = useRef<Array<{ label: string; undo: () => Promise<unknown> }>>([])
  const pushUndo = useCallback((label: string, undo: () => Promise<unknown>) => {
    undoStack.current.push({ label, undo })
    if (undoStack.current.length > 50) undoStack.current.shift()
  }, [])

  /* 侧边栏分隔条：左右拖动调整宽度，限制最小 170px、最大 480px，且右侧内容至少保留 520px */
  const startSidebarResize = useCallback((e: React.MouseEvent) => {
    e.preventDefault()
    const startX = e.clientX
    const startW = sidebarWidth
    const maxW = Math.max(170, Math.min(480, window.innerWidth - 520))
    const onMove = (ev: MouseEvent) => {
      const next = Math.max(180, Math.min(maxW, startW + ev.clientX - startX))
      setSidebarWidth(next)
    }
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
    }
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }, [sidebarWidth])

  const showToast = useCallback((message: string, kind: ToastState['kind'] = 'info') => {
    setToast({ id: Date.now(), message, kind })
    if (toastTimer.current) window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(null), 3200)
  }, [])

  const loadDrives = useCallback(async () => {
    try {
      const d = await window.nebula.system.drives()
      setDrives(d)
    } catch (e: any) {
      showToast(`读取磁盘信息失败：${e.message}`, 'error')
    }
  }, [showToast])

  /* 右键菜单指向文件时，查询能打开该文件类型的程序（Windows「打开方式」）。
     cancelled 标志避免快速切换目标时旧结果覆盖新结果。 */
  useEffect(() => {
    const entry = ctxMenu?.entry
    if (!entry || entry.isDirectory) { setOpenWithApps(null); setDefaultAppBundleId(''); return }
    let cancelled = false
    setOpenWithApps(null)
    window.nebula.system.appsForFile(entry.path).then((r) => {
      if (cancelled) return
      setOpenWithApps(r.apps)
      setDefaultAppBundleId(r.defaultBundleId)
    }).catch(() => { if (!cancelled) setOpenWithApps(null) })
    return () => { cancelled = true }
  }, [ctxMenu])

  useEffect(() => {
    window.nebula.system.locations().then(setLocations).catch(() => undefined)
    window.nebula.system.apps().then(setApps).catch(() => undefined)
    window.nebula.system.info().then((i) => setAppVersion(i.version)).catch(() => undefined)
    window.nebula.window.isMaximized().then(setMaximized).catch(() => undefined)
    loadDrives()
    const timer = window.setInterval(loadDrives, 30000)
    return () => window.clearInterval(timer)
  }, [loadDrives])

  const loadEntries = useCallback(async (dir: string, hiddenOverride?: boolean) => {
    if (dir === THIS_PC) { setEntries([]); setTrashDenied(false); return }
    setLoading(true)
    try {
      // 废纸篓受 macOS TCC 保护：先主动探测权限，不可读时展示授权引导。
      // 不依赖 fs.list 是否抛错——macOS 上它被拒时可能静默返回空数组。
      const normalized = dir.replace(/\/+$/, '')
      const isTrash = normalized === (locations?.trash || '').replace(/\/+$/, '')
        || /\.Trash$/i.test(normalized) || normalized.includes('/.Trash/')
      if (isTrash) {
        const access = await window.nebula.system.trashAccess(dir)
        if (!access.readable) {
          setTrashDenied(true)
          setTrashReason(access.reason || 'EPERM')
          setEntries([])
          return
        }
      }
      const list = await window.nebula.fs.list(dir, hiddenOverride ?? showHidden)
      setEntries(list)
      setTrashDenied(false)
    } catch (e: any) {
      const msg = String(e?.message || e || '')
      const normalized = dir.replace(/\/+$/, '')
      const isTrash = normalized === (locations?.trash || '').replace(/\/+$/, '')
        || /\.Trash$/i.test(normalized) || normalized.includes('/.Trash/')
      if (isTrash && /EPERM|EACCES|not permitted|permission/i.test(msg)) {
        setTrashDenied(true)
        setTrashReason(/EPERM|EACCES/.exec(msg)?.[0] || 'EPERM')
        setEntries([])
      } else {
        setTrashDenied(false)
        showToast(`无法打开文件夹：${e.message}`, 'error')
        setEntries([])
      }
    } finally {
      setLoading(false)
    }
  }, [showToast, showHidden, locations])

  /* 执行撤销（Windows Ctrl+Z）：弹出最近一次操作并执行其反向动作 */
  const doUndo = useCallback(async () => {
    const last = undoStack.current.pop()
    if (!last) { showToast('没有可撤销的操作', 'info'); return }
    try {
      await last.undo()
      showToast(`已撤销：${last.label}`, 'success')
      await loadEntries(path)
      loadDrives()
    } catch (e: any) {
      showToast(`撤销失败：${e.message}`, 'error')
    }
  }, [showToast, loadEntries, loadDrives, path])

  /* 弹出外接磁盘：成功后刷新列表，并把停留在被弹出卷上的标签页带回“此电脑” */
  const handleEject = useCallback(async (drive: DriveInfo) => {
    try {
      await window.nebula.system.eject(drive.path)
      setTabs((prev) => prev.map((t) => {
        const affected = t.path === drive.path || t.path.startsWith(`${drive.path}/`)
        if (!affected) return t
        return {
          ...t, path: THIS_PC, title: '此电脑',
          history: [...t.history, THIS_PC], histIdx: t.history.length,
          selected: new Set<string>(), query: '',
        }
      }))
      setClipboard((c) => (c && c.paths.some((p) => p === drive.path || p.startsWith(`${drive.path}/`)) ? null : c))
      showToast(`已弹出 ${drive.name}`, 'success')
      await loadDrives()
      if (path === drive.path || path.startsWith(`${drive.path}/`)) await loadEntries(THIS_PC)
    } catch (e: any) {
      showToast(`弹出失败：${e.message}`, 'error')
      loadDrives()
    }
  }, [showToast, loadDrives, loadEntries, path])

  const navigate = useCallback((target: string, push = true) => {
    setCtxMenu(null)
    // 进入外置磁盘（/Volumes/...）时默认使用“详细信息”视图，与 Windows 资源管理器一致
    if (target.startsWith('/Volumes/')) setView('details')
    patchTab((t) => {
      let nextHistory = t.history
      let nextIdx = t.histIdx
      if (push) {
        nextHistory = [...t.history.slice(0, t.histIdx + 1), target]
        nextIdx = nextHistory.length - 1
      }
      const title = target === THIS_PC ? '此电脑'
        : (locations?.trash && target.replace(/\/+$/, '') === locations.trash.replace(/\/+$/, ''))
          ? '废纸篓'
          : (target.split('/').filter(Boolean).pop() || '此电脑')
      return { path: target, history: nextHistory, histIdx: nextIdx, selected: new Set(), query: '', title }
    })
    loadEntries(target)
    if (target.startsWith('/Volumes')) loadDrives()
  }, [patchTab, loadEntries, loadDrives, locations])

  useEffect(() => { setFocusedPath(null); loadEntries(path) }, [path, activeTabId, loadEntries])

  /* 记录访问过的文件夹路径（供地址栏 Ctrl+L 的历史下拉），保留最近 30 条 */
  useEffect(() => {
    if (!path || path === THIS_PC) return
    setPathHistory((prev) => {
      const next = [path, ...prev.filter((p) => p !== path)].slice(0, 30)
      try { localStorage.setItem('nebula-path-history', JSON.stringify(next)) } catch { /* ignore */ }
      return next
    })
  }, [path])

  /* 递归搜索：query 变化时对当前目录及所有子文件夹搜索（Windows 搜索框逻辑）。
     用防抖 + 递增序号避免竞态；路径/标签切换时清空结果。 */
  useEffect(() => {
    if (!query.trim() || path === THIS_PC) {
      setSearchResults(null)
      setSearching(false)
      return
    }
    let alive = true
    setSearching(true)
    const timer = window.setTimeout(async () => {
      try {
        const results = await window.nebula.fs.search(path, query.trim())
        if (alive) setSearchResults(results)
      } catch {
        if (alive) setSearchResults([])
      } finally {
        if (alive) setSearching(false)
      }
    }, 260)
    return () => { alive = false; window.clearTimeout(timer) }
  }, [query, path, activeTabId])

  useEffect(() => {
    try { localStorage.setItem('nebula-sidebar-width', String(sidebarWidth)) } catch { /* 忽略隐私模式限制 */ }
  }, [sidebarWidth])

  // 外部打开文件夹（访达双击文件夹 / open -a NebulaFinder <path>）：导航到传入的目录
  useEffect(() => {
    const off = window.nebula.onOpenPaths?.((paths: string[]) => {
      const dir = paths.find((p) => p && p !== THIS_PC)
      if (dir) navigate(dir)
    })
    return () => off?.()
  }, [navigate])

  // 卷插入/弹出后主进程会发通知：立刻刷新磁盘列表；若当前所在卷已消失，退回“此电脑”
  useEffect(() => {
    const off = window.nebula.onVolumesChanged?.(() => {
      loadDrives()
      window.nebula.fs.exists(path).then((exists) => {
        if (!exists && path !== THIS_PC) navigate(THIS_PC)
      }).catch(() => undefined)
    })
    return () => off?.()
  }, [loadDrives, navigate, path])

  const goBack = useCallback(() => {
    if (histIdx <= 0) return
    const idx = histIdx - 1
    const title = history[idx] === THIS_PC ? '此电脑' : (history[idx].split('/').filter(Boolean)).pop() || '此电脑'
    patchTab({ histIdx: idx, path: history[idx], title, selected: new Set() })
  }, [histIdx, history, patchTab])

  const goForward = useCallback(() => {
    if (histIdx >= history.length - 1) return
    const idx = histIdx + 1
    const title = history[idx] === THIS_PC ? '此电脑' : (history[idx].split('/').filter(Boolean)).pop() || '此电脑'
    patchTab({ histIdx: idx, path: history[idx], title, selected: new Set() })
  }, [histIdx, history, patchTab])

  const goUp = useCallback(() => {
    if (path === THIS_PC) return
    const parent = parentPath(path)
    if (parent) navigate(parent)
    else navigate(THIS_PC)
  }, [path, navigate])

  const refresh = useCallback(() => {
    loadEntries(path)
    loadDrives()
    showToast('已刷新', 'success')
  }, [path, loadEntries, loadDrives, showToast])

  const openEntry = useCallback(async (entry: FileEntry) => {
    if (entry.isDirectory) navigate(entry.path)
    else {
      try { await window.nebula.fs.open(entry.path) }
      catch (e: any) { showToast(`无法打开：${e.message}`, 'error') }
    }
  }, [navigate, showToast])

  /* 按类型过滤（Windows 搜索工具的下拉筛选） */
  const typeMatches = useCallback((e: FileEntry): boolean => {
    if (searchTypeFilter === 'all') return true
    if (searchTypeFilter === 'folder') return e.isDirectory
    if (e.isDirectory) return false
    const ext = e.ext
    const sets: Record<string, string[]> = {
      document: ['txt', 'md', 'rtf', 'doc', 'docx', 'pdf', 'xls', 'xlsx', 'ppt', 'pptx', 'csv', 'json', 'xml', 'yaml', 'log'],
      image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'heic', 'svg'],
      video: ['mp4', 'mov', 'mkv', 'avi', 'wmv', 'flv'],
      audio: ['mp3', 'wav', 'flac', 'm4a', 'aac', 'ogg'],
      archive: ['zip', 'rar', '7z', 'tar', 'gz', 'dmg', 'iso'],
    }
    return (sets[searchTypeFilter] || []).includes(ext)
  }, [searchTypeFilter])

  const visibleEntries = useMemo(
    () => (searchResults ?? entries).filter(typeMatches),
    [searchResults, entries, typeMatches],
  )

  const selectedEntries = useMemo(
    () => entries.filter((e) => selected.has(e.path)),
    [entries, selected],
  )

  const doCopy = useCallback((mode: 'copy' | 'move') => {
    if (selected.size === 0) return
    setClipboard({ paths: [...selected], mode })
    showToast(mode === 'copy' ? `已复制 ${selected.size} 项` : `已剪切 ${selected.size} 项`, 'info')
  }, [selected, showToast])

  const doPaste = useCallback(async () => {
    if (!clipboard || path === THIS_PC) return
    try {
      const sources = clipboard.paths.slice()
      const dest = path
      // Windows：目标存在同名项时先询问「替换/跳过」
      const conflicts = await window.nebula.fs.checkConflicts(sources, dest)
      if (conflicts.length) {
        setDialog({ type: 'conflict', names: conflicts, sources, dest, mode: clipboard.mode })
        return
      }
      if (clipboard.mode === 'copy') {
        await window.nebula.fs.copy(sources, dest)
        const created = sources.map((s) => `${dest.replace(/\/+$/, '')}/${s.split('/').pop()}`)
        pushUndo(`复制 ${sources.length} 项`, () => window.nebula.fs.deletePermanently(created))
      } else {
        await window.nebula.fs.move(sources, dest)
        const moved = sources.map((s) => `${dest.replace(/\/+$/, '')}/${s.split('/').pop()}`)
        pushUndo(`移动 ${sources.length} 项`, () => window.nebula.fs.move(moved, sources[0] ? sources[0].slice(0, sources[0].lastIndexOf('/')) : dest))
      }
      showToast(`已粘贴 ${clipboard.paths.length} 项到当前文件夹`, 'success')
      if (clipboard.mode === 'move') setClipboard(null)
      await loadEntries(path)
    } catch (e: any) {
      showToast(`粘贴失败：${e.message}`, 'error')
    }
  }, [clipboard, path, loadEntries, showToast, pushUndo])

  /* 文件拖放：把拖动的项移动/复制到落点目录。
   * 修饰键：按住 Ctrl（Windows）/ Option(mac) 强制复制，否则同盘移动、跨盘复制。
   * destDir === '__current__' 表示落在当前文件夹空白处（视线内拖放，通常忽略）。 */
  const handleDrop = useCallback(async (destDir: string, e: React.DragEvent) => {
    const paths = getDraggingPaths()
    clearDraggingPaths()
    if (!paths.length) return
    e.preventDefault()
    e.stopPropagation()

    // 解析落点：__current__ 代表当前目录
    const dest = destDir === '__current__' ? path : destDir
    if (!dest || dest === THIS_PC) return

    // 过滤：落到源目录自身或源项内部则忽略
    const valid = paths.filter((p) => p !== dest && !dest.startsWith(`${p}/`) && parentPath(p) !== dest)
    if (valid.length === 0) return

    // 修饰键决定复制/移动：Ctrl(Win)/Option(mac) 强制复制；默认移动
    const forceCopy = e.altKey || e.ctrlKey
    const mode: 'copy' | 'move' = forceCopy ? 'copy' : 'move'
    try {
      const conflicts = await window.nebula.fs.checkConflicts(valid, dest)
      if (conflicts.length) {
        setDialog({ type: 'conflict', names: conflicts, sources: valid, dest, mode })
        return
      }
      if (mode === 'copy') await window.nebula.fs.copy(valid, dest)
      else await window.nebula.fs.move(valid, dest)
      showToast(`已${mode === 'copy' ? '复制' : '移动'} ${valid.length} 项到 ${dest.split('/').pop() || dest}`, 'success')
      await loadEntries(path)
    } catch (err: any) {
      showToast(`拖放失败：${err.message}`, 'error')
    }
  }, [path, loadEntries, showToast])

  const doDelete = useCallback((entriesToDelete: FileEntry[]) => {
    if (entriesToDelete.length === 0) return
    setDialog({ type: 'delete', entries: entriesToDelete })
  }, [])

  const confirmDelete = useCallback(async () => {
    if (!dialog || dialog.type !== 'delete') return
    try {
      const paths = dialog.entries.map((e) => e.path)
      await window.nebula.fs.trash(paths)
      pushUndo(`删除 ${dialog.entries.length} 项`, () => window.nebula.fs.undoTrash(paths).then(() => undefined))
      showToast(`已将 ${dialog.entries.length} 项移到废纸篓`, 'success')
      patchTab({ selected: new Set() })
      await loadEntries(path)
    } catch (e: any) {
      showToast(`删除失败：${e.message}`, 'error')
    }
  }, [dialog, path, loadEntries, showToast, patchTab, pushUndo])

  const handleDialogConfirm = useCallback(async (value: string) => {
    if (!dialog || dialogBusy) return
    setDialogBusy(true)
    // 删除类操作可能处理大量 .app 包，先给出即时反馈，避免用户以为按钮无响应
    if (dialog.type === 'deletePermanent' || dialog.type === 'emptyTrash' || dialog.type === 'delete') {
      showToast('正在删除，请稍候…', 'info')
    }
    try {
      if (dialog.type === 'deletePermanent') {
        await window.nebula.fs.deletePermanently(dialog.entries.map((e) => e.path))
        showToast(`已永久删除 ${dialog.entries.length} 项`, 'success')
        patchTab({ selected: new Set() })
        await loadEntries(path)
      } else if (dialog.type === 'emptyTrash') {
        await window.nebula.fs.emptyTrash()
        showToast('已清空废纸篓', 'success')
        patchTab({ selected: new Set() })
        await loadEntries(path)
      } else if (dialog.type === 'newFolder') {
        const name = value.trim()
        if (!name) { showToast('请输入文件夹名称', 'error'); return }
        const created = await window.nebula.fs.mkdir(path, name)
        pushUndo(`新建文件夹「${name}」`, () => window.nebula.fs.deletePermanently([created]))
        showToast(`已创建文件夹「${name}」`, 'success')
        await loadEntries(path)
      } else if (dialog.type === 'newFile') {
        const name = value.trim()
        if (!name) { showToast('请输入文件名称', 'error'); return }
        const created = await window.nebula.fs.newFile(path, name, dialog.kind)
        pushUndo(`新建文件「${created.split('/').pop()}」`, () => window.nebula.fs.deletePermanently([created]))
        showToast(`已创建文件「${created.split('/').pop()}」`, 'success')
        await loadEntries(path)
      } else if (dialog.type === 'rename') {
        const name = value.trim()
        if (!name) { showToast('请输入新名称', 'error'); return }
        const oldName = dialog.entry.name
        const newPath = await window.nebula.fs.rename(dialog.entry.path, name)
        pushUndo(`重命名「${oldName}」`, () => window.nebula.fs.rename(newPath, oldName))
        showToast(`已重命名为「${name}」`, 'success')
        patchTab({ selected: new Set() })
        await loadEntries(path)
      } else if (dialog.type === 'delete') {
        await confirmDelete()
      } else if (dialog.type === 'conflict') {
        // value 为 'replace' 或 'skip'：跳过时过滤掉同名冲突源
        const skip = value === 'skip'
        const sources = skip
          ? dialog.sources.filter((s) => !dialog.names.includes(s.split('/').pop() || ''))
          : dialog.sources
        if (sources.length) {
          if (dialog.mode === 'copy') {
            await window.nebula.fs.copy(sources, dialog.dest)
            const created = sources.map((s) => `${dialog.dest.replace(/\/+$/, '')}/${s.split('/').pop()}`)
            pushUndo(`复制 ${sources.length} 项`, () => window.nebula.fs.deletePermanently(created))
          } else {
            await window.nebula.fs.move(sources, dialog.dest)
          }
          showToast(`${skip ? '已跳过冲突，' : ''}已${dialog.mode === 'copy' ? '复制' : '移动'} ${sources.length} 项`, 'success')
          if (dialog.mode === 'move' && clipboard?.mode === 'move') setClipboard(null)
          await loadEntries(path)
        } else {
          showToast('已跳过全部冲突项', 'info')
        }
      }
      setDialog(null)
    } catch (e: any) {
      showToast(`操作失败：${e.message}`, 'error')
    } finally {
      setDialogBusy(false)
    }
  }, [dialog, dialogBusy, path, loadEntries, showToast, confirmDelete, patchTab, pushUndo, clipboard])

  const handleSelectAll = useCallback(() => {
    if (path === THIS_PC) return
    patchTab({ selected: new Set(entries.map((e) => e.path)) })
  }, [entries, path, patchTab])

  /* Shift+F10 / 菜单键：在选中项上弹出经典右键菜单（Windows 键盘操作） */
  const showContextMenuAtSelection = useCallback(() => {
    const entry = selectedEntries[0] || null
    const x = Math.min(window.innerWidth - 280, Math.max(8, window.innerWidth / 2 - 120))
    const y = Math.min(window.innerHeight - 360, Math.max(8, window.innerHeight / 2 - 160))
    setCtxMenu({ x, y, entry })
  }, [selectedEntries])

  /* 打开选中项的属性：Windows Alt+Enter / Ctrl+I。多选时显示聚合属性，未选中显示当前文件夹 */
  const openProperties = useCallback(async () => {
    if (selectedEntries.length > 1) {
      try {
        const stat = await window.nebula.fs.stat(selectedEntries[0].path)
        setDialog({ type: 'props', stat, entries: selectedEntries })
      } catch (e: any) { showToast(`无法读取属性：${e.message}`, 'error') }
      return
    }
    const p = selectedEntries.length === 1 ? selectedEntries[0].path : (path === THIS_PC ? '' : path)
    if (!p) return
    try {
      const stat = await window.nebula.fs.stat(p)
      setDialog({ type: 'props', stat })
    } catch (e: any) {
      showToast(`无法读取属性：${e.message}`, 'error')
    }
  }, [selectedEntries, path, showToast])

  const invertSelection = useCallback(() => {
    if (path === THIS_PC) return
    const next = new Set<string>()
    for (const e of entries) if (!selected.has(e.path)) next.add(e.path)
    patchTab({ selected: next })
  }, [entries, selected, path, patchTab])

  const toggleFavorite = useCallback((p: string) => {
    setFavorites((prev) => {
      const next = prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p]
      localStorage.setItem('nebula-favorites', JSON.stringify(next))
      return next
    })
  }, [])

  const toggleQuickPin = useCallback((p: string) => {
    setQuickPinned((prev) => {
      const next = prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p]
      localStorage.setItem('nebula-quick-pinned', JSON.stringify(next))
      return next
    })
  }, [])

  const handleContextAction = useCallback(async (action: string, payload?: any) => {
    const target = ctxMenu?.entry
    /* 批量操作作用于全部选中项（Windows 行为）：右键落在已选中的项上时，
       不应对它单独操作，而应对整个选中集合操作。 */
    const batch = target && selected.has(target.path) && selectedEntries.length > 1
      ? selectedEntries
      : (target ? [target] : selectedEntries)
    try {
      switch (action) {
        case 'open': if (target) openEntry(target); break
        case 'cut': doCopy('move'); break
        case 'copy': doCopy('copy'); break
        case 'paste': doPaste(); break
        case 'rename': if (target) setDialog({ type: 'rename', entry: target }); break
        case 'delete': doDelete(batch); break
        case 'deletePermanent': {
          if (batch.length) setDialog({ type: 'deletePermanent', entries: batch })
          break
        }
        case 'emptyTrash': setDialog({ type: 'emptyTrash' }); break
        case 'trashRestore': {
          if (!batch.length) break
          await window.nebula.fs.trashRestore(batch.map((e) => e.path))
          showToast(`已还原 ${batch.length} 项到原位置`, 'success')
          await loadEntries(path)
          break
        }
        case 'newFolder': setDialog({ type: 'newFolder' }); break
        case 'newFile': setDialog({ type: 'newFile', kind: payload as string }); break
        case 'selectAll': handleSelectAll(); break
        case 'sort': {
          const keys: SortKey[] = ['name', 'mtime', 'type', 'size']
          if (payload === 'name' || payload === 'mtime' || payload === 'type' || payload === 'size') { setSortBy(payload); setSortAsc(true) }
          else setSortBy((s) => keys[(keys.indexOf(s) + 1) % keys.length])
          break
        }
        case 'refresh': refresh(); break
        case 'groupBy': {
          const g = payload as SortKey | ''
          setGroupBy(g || null)
          break
        }
        case 'shortcut': {
          if (!target) break
          const link = await window.nebula.fs.shortcut(target.path)
          showToast(`已创建快捷方式：${link.split('/').pop()}`, 'success')
          loadEntries(path)
          break
        }
        case 'extract': {
          if (!target || !/\.zip$/i.test(target.name)) { showToast('仅支持解压 ZIP 文件', 'error'); break }
          const dest = await window.nebula.fs.chooseFolder()
          if (!dest) break
          showToast('正在解压…', 'info')
          await window.nebula.fs.extract(target.path, dest)
          showToast(`已将「${target.name}」解压到 ${dest.split('/').pop() || dest}`, 'success')
          break
        }
        case 'favorite': if (target) { toggleFavorite(target.path); showToast(favorites.includes(target.path) ? '已从收藏夹移除' : '已添加到收藏夹', 'success') } break
        case 'quickPin': {
          const p = target ? target.path : (path !== THIS_PC ? path : '')
          if (p) { toggleQuickPin(p); showToast(quickPinned.includes(p) ? '已从快速访问取消固定' : '已固定到快速访问', 'success') }
          break
        }
        case 'copyPath': {
          const p = target ? target.path : path === THIS_PC ? '' : path
          if (p) { await window.nebula.system.writeClipboard(p); showToast('已复制文件地址到剪贴板', 'success') }
          break
        }
        case 'compress': {
          const paths = batch.map((e) => e.path)
          if (paths.length === 0) { showToast('请先选择要压缩的项目', 'error'); break }
          showToast('正在压缩为 ZIP…', 'info')
          const zip = await window.nebula.fs.compress(paths)
          showToast(`已压缩：${zip.split('/').pop()}`, 'success')
          loadEntries(path)
          break
        }
        case 'openWith': {
          if (!target) break
          await window.nebula.fs.openWith(target.path, payload || '')
          showToast(payload ? `已用「${payload}」打开` : '已用系统默认应用打开', 'success')
          break
        }
        case 'setDefaultApp': {
          if (!target || !payload) break
          try {
            const r = await window.nebula.fs.setDefaultApp(target.path, payload)
            showToast(`已将此类文件默认用「${payload}」打开（${r.uti}）`, 'success')
          } catch (e: any) {
            showToast(`设置默认程序失败：${e?.message || e}`, 'error')
          }
          break
        }
        case 'openTerminal': {
          const p = target ? target.path : path
          if (p && p !== THIS_PC) { await window.nebula.fs.openTerminal(p); showToast('已在终端中打开', 'success') }
          break
        }
        case 'reveal': if (target) { await window.nebula.fs.reveal(target.path) } break
        case 'shareMail':
        case 'shareMessage': {
          const p = target ? target.path : path
          const body = encodeURIComponent(p === THIS_PC ? '' : p)
          const scheme = action === 'shareMail' ? `mailto:?subject=${encodeURIComponent('文件分享')}&body=${body}` : `sms:&body=${body}`
          await window.nebula.fs.open(scheme)
          break
        }
        case 'props':
        case 'propsCurrent': {
          const multi = target && selected.has(target.path) && selectedEntries.length > 1 ? selectedEntries : (target ? [target] : [])
          if (multi.length > 1) {
            const stat = await window.nebula.fs.stat(multi[0].path)
            setDialog({ type: 'props', stat, entries: multi })
          } else {
            const p = target ? target.path : path
            if (p && p !== THIS_PC) {
              const stat = await window.nebula.fs.stat(p)
              setDialog({ type: 'props', stat })
            }
          }
          break
        }
        case 'more': if (target) { await window.nebula.fs.reveal(target.path) } break
        default: break
      }
    } catch (e: any) {
      showToast(`操作失败：${e.message}`, 'error')
    }
  }, [ctxMenu, path, openEntry, doCopy, doPaste, doDelete, selectedEntries, selected, handleSelectAll, refresh, toggleFavorite, favorites, toggleQuickPin, quickPinned, loadEntries, showToast])

  const handleSelect = useCallback((entry: FileEntry, additive: boolean, range = false, ordered?: string[]) => {
    setFocusedPath(entry.path)
    patchTab((t) => {
      if (range && t.selected.size > 0) {
        // Shift 连选：以最后选中项为锚点，按“当前视图的排序顺序”连选（不是磁盘原始顺序）
        const order = ordered && ordered.length ? ordered : entries.map((e) => e.path)
        const idxs = order.map((p, i) => t.selected.has(p) ? i : -1).filter((i) => i >= 0)
        const anchor = idxs[idxs.length - 1]
        const cur = order.indexOf(entry.path)
        const next = new Set(t.selected)
        if (anchor >= 0 && cur >= 0) {
          const [lo, hi] = anchor < cur ? [anchor, cur] : [cur, anchor]
          for (let i = lo; i <= hi; i++) next.add(order[i])
        } else next.add(entry.path)
        return { selected: next }
      }
      if (additive) {
        const next = new Set(t.selected)
        if (next.has(entry.path)) next.delete(entry.path)
        else next.add(entry.path)
        return { selected: next }
      }
      return { selected: new Set([entry.path]) }
    })
  }, [patchTab, entries, selected])

  /* ── 拖动框选（橡皮筋多选）─────────────────────────────────────────
     监听整个 .content 的空白区域（含列表下方的空白），从按下点拖出选框，
     实时高亮与选框相交的项目；⌘/Ctrl/Shift 拖动在已有选择上追加。 */
  const contentRef = useRef<HTMLElement>(null)
  const [band, setBand] = useState<{ left: number; top: number; width: number; height: number } | null>(null)
  const bandDragged = useRef(false)
  const applyBandSelect = useCallback((paths: string[], additive: boolean, base: Set<string>) => {
    patchTab({ selected: additive ? new Set([...base, ...paths]) : new Set(paths) })
  }, [patchTab])
  const startBand = (e: React.MouseEvent) => {
    if (e.button !== 0 || dialog || ctxMenu) return
    const el = e.target as HTMLElement
    // 在项目、表头、列宽条、分页控件上按下时不框选
    if (el.closest('[data-nf-item], thead, .col-resizer, .item-checkbox, .group-header-row')) return
    const root = contentRef.current
    if (!root) return
    const rect = root.getBoundingClientRect()
    const x0 = e.clientX - rect.left + root.scrollLeft
    const y0 = e.clientY - rect.top + root.scrollTop
    const additive = e.metaKey || e.ctrlKey || e.shiftKey
    const base = additive ? new Set(selected) : new Set<string>()
    // Windows 行为：在内容区空白处按下即清空旧选择（覆盖列表下方大片空白，
    // FileView 内部容器的 onClick 盖不到那里）；叠加键按下时保留原有选择。
    if (!additive && selected.size) patchTab({ selected: new Set() })
    let moved = false
    bandDragged.current = false
    const onMove = (ev: MouseEvent) => {
      const r = root.getBoundingClientRect()
      // 靠近上下边缘时自动滚动
      if (ev.clientY > r.bottom - 28) root.scrollTop += 14
      else if (ev.clientY < r.top + 28) root.scrollTop -= 14
      const x = ev.clientX - r.left + root.scrollLeft
      const y = ev.clientY - r.top + root.scrollTop
      if (!moved && Math.abs(x - x0) + Math.abs(y - y0) < 4) return
      moved = true
      bandDragged.current = true
      const left = Math.min(x0, x)
      const top = Math.min(y0, y)
      const width = Math.abs(x - x0)
      const height = Math.abs(y - y0)
      setBand({ left, top, width, height })
      const hit: string[] = []
      root.querySelectorAll<HTMLElement>('[data-nf-item]').forEach((item) => {
        const ir = item.getBoundingClientRect()
        const il = ir.left - r.left + root.scrollLeft
        const it = ir.top - r.top + root.scrollTop
        if (il < left + width && il + ir.width > left && it < top + height && it + ir.height > top) {
          const p = item.dataset.nfItem
          if (p) hit.push(p)
        }
      })
      applyBandSelect(hit, additive, base)
    }
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      setBand(null)
      document.body.style.userSelect = ''
      if (moved) setTimeout(() => { bandDragged.current = false }, 0)
    }
    document.body.style.userSelect = 'none'
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }
  /** 框选结束后，FileView 容器上的 click 不应把选中清空 */
  const bandClickCapture = (e: React.MouseEvent) => {
    if (bandDragged.current) {
      e.preventDefault()
      e.stopPropagation()
      bandDragged.current = false
    }
  }

  /* 按当前视图的排序顺序取出文件列表（与 FileView 显示顺序完全一致） */
  const orderedEntries = useMemo(
    () => sortEntries(visibleEntries, sortBy, sortAsc),
    [visibleEntries, sortBy, sortAsc],
  )

  /* 方向键导航：移动键盘焦点并单选；Shift+方向键扩展选区；空格只切换选中 */
  const moveFocus = useCallback((delta: number, extend = false) => {
    if (!orderedEntries.length) return
    const cur = focusedPath ? orderedEntries.findIndex((e) => e.path === focusedPath) : -1
    let next = cur < 0 ? (delta > 0 ? 0 : orderedEntries.length - 1) : cur + delta
    next = Math.max(0, Math.min(orderedEntries.length - 1, next))
    const entry = orderedEntries[next]
    setFocusedPath(entry.path)
    if (extend) {
      // Shift+方向：以当前焦点为锚点扩展选区
      patchTab((t) => {
        const s = new Set(t.selected)
        s.add(entry.path)
        return { selected: s }
      })
    } else {
      patchTab({ selected: new Set([entry.path]) })
    }
    // 焦点项滚动到可视区：FileView 会监听 data-focus 元素
    requestAnimationFrame(() => {
      const el = document.querySelector<HTMLElement>(`[data-nf-item="${CSS.escape(entry.path)}"]`)
      el?.scrollIntoView({ block: 'nearest' })
    })
  }, [orderedEntries, focusedPath, patchTab])

  /* 键入字符跳转到名字以该字符开头的文件（Windows type-ahead） */
  const typeAheadSelect = useCallback((ch: string) => {
    if (!orderedEntries.length) return
    const now = Date.now()
    if (now - typeAhead.current.at > 900) typeAhead.current.text = ''
    typeAhead.current.at = now
    typeAhead.current.text += ch.toLowerCase()
    const prefix = typeAhead.current.text
    const start = focusedPath ? orderedEntries.findIndex((e) => e.path === focusedPath) + 1 : 0
    const scan = [...orderedEntries.slice(start), ...orderedEntries.slice(0, Math.max(start, 0))]
    const hit = scan.find((e) => e.name.toLowerCase().startsWith(prefix))
    if (hit) {
      setFocusedPath(hit.path)
      patchTab({ selected: new Set([hit.path]) })
      requestAnimationFrame(() => {
        document.querySelector<HTMLElement>(`[data-nf-item="${CSS.escape(hit.path)}"]`)?.scrollIntoView({ block: 'nearest' })
      })
    }
  }, [orderedEntries, focusedPath, patchTab])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // 对话框打开时，键盘交由对话框自身处理（输入、退格、回车、Esc），
      // 否则在输入框里按退格会误触发“删除选中文件”、按回车会误触发“打开”。
      if (dialog) return
      const meta = e.metaKey || e.ctrlKey
      const key = e.key.toLowerCase()
      const target = e.target as HTMLElement | null
      const typing = !!target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      // 在地址栏/搜索框内只保留 Esc、导航与复制路径，其余交给输入框本身
      if (typing) {
        if (e.key === 'Escape') { setAddressEditing(false); (target as HTMLInputElement).blur?.() }
        return
      }

      /* ── 键盘导航（Windows 资源管理器基础，无修饰键）────────────────── */
      if (e.key === 'ArrowDown') { e.preventDefault(); moveFocus(1, e.shiftKey); return }
      if (e.key === 'ArrowUp') { e.preventDefault(); moveFocus(-1, e.shiftKey); return }
      if (e.key === 'ArrowRight' && (view === 'xlarge' || view === 'large' || view === 'medium' || view === 'small' || view === 'tiles')) {
        e.preventDefault(); moveFocus(1, e.shiftKey); return
      }
      if (e.key === 'ArrowLeft' && (view === 'xlarge' || view === 'large' || view === 'medium' || view === 'small' || view === 'tiles')) {
        e.preventDefault(); moveFocus(-1, e.shiftKey); return
      }
      if (e.key === 'Home') {
        e.preventDefault(); setFocusedPath(orderedEntries[0]?.path || null)
        if (orderedEntries[0]) patchTab({ selected: new Set([orderedEntries[0].path]) })
        return
      }
      if (e.key === 'End') {
        e.preventDefault(); const last = orderedEntries[orderedEntries.length - 1]
        setFocusedPath(last?.path || null)
        if (last) patchTab({ selected: new Set([last.path]) })
        return
      }
      if (e.key === ' ' && focusedPath) {
        e.preventDefault()
        const hit = new Set(selected)
        if (hit.has(focusedPath)) hit.delete(focusedPath); else hit.add(focusedPath)
        patchTab({ selected: hit })
        return
      }
      // 键入字母/数字跳转到同名开头文件（单字符、无修饰键）
      if (!meta && !e.altKey && e.key.length === 1 && /[\w\u4e00-\u9fa5]/.test(e.key)) {
        typeAheadSelect(e.key)
        return
      }

      /* Shift + 组合键必须先判定，否则会被不带 Shift 的分支抢先命中 */
      if (e.key === 'F10' && e.shiftKey) { e.preventDefault(); showContextMenuAtSelection(); return }
      if (e.key === 'ContextMenu') { e.preventDefault(); showContextMenuAtSelection(); return }
      if (meta && e.shiftKey && key === 'a') { e.preventDefault(); invertSelection(); return }
      if (meta && e.shiftKey && key === 'n') { e.preventDefault(); setDialog({ type: 'newFolder' }); return }
      // Ctrl+Shift+E：在地址栏选中当前文件夹路径（Windows「选择当前文件夹」）
      if (meta && e.shiftKey && key === 'e') {
        e.preventDefault()
        const p = path === THIS_PC ? '/' : path
        window.nebula.system.writeClipboard(p).then(() => showToast('已复制当前文件夹路径', 'success'))
        return
      }
      if (meta && e.shiftKey && key === 'c') {
        e.preventDefault()
        const p = selectedEntries[0]?.path || (path === THIS_PC ? '' : path)
        if (p) window.nebula.system.writeClipboard(p).then(() => showToast('已复制文件地址到剪贴板', 'success'))
        return
      }
      // Alt+Enter / Ctrl+I：属性（Windows 资源管理器标准）
      if (e.altKey && e.key === 'Enter') { e.preventDefault(); openProperties(); return }
      if (meta && key === 'i') { e.preventDefault(); openProperties(); return }
      if ((meta && key === 'ArrowLeft') || (e.altKey && e.key === 'ArrowLeft')) { e.preventDefault(); goBack(); return }
      if ((meta && key === 'ArrowRight') || (e.altKey && e.key === 'ArrowRight')) { e.preventDefault(); goForward(); return }
      if ((meta && key === 'ArrowUp') || (e.altKey && e.key === 'ArrowUp')) { e.preventDefault(); goUp(); return }
      if (e.altKey && key === 'd') { e.preventDefault(); setAddressEditing(true); return }
      if (meta && key === 'r') { e.preventDefault(); refresh(); return }
      if (meta && key === 'a') { e.preventDefault(); handleSelectAll(); return }
      if (meta && key === 'l') { e.preventDefault(); setAddressEditing(true); return }
      if (meta && key === 'd') { e.preventDefault(); setAddressEditing(true); return }
      if (meta && key === 'c') { e.preventDefault(); doCopy('copy'); return }
      if (meta && key === 'x') { e.preventDefault(); doCopy('move'); return }
      if (meta && key === 'v') { e.preventDefault(); doPaste(); return }
      if (meta && key === 'z') { e.preventDefault(); doUndo(); return }
      if (meta && key === 'n') { e.preventDefault(); window.nebula.window.newWindow(path === THIS_PC ? undefined : path); return }
      if (meta && key === 't') { e.preventDefault(); newTab(); return }
      if (meta && key === 'w') { e.preventDefault(); closeTab(activeTabId); return }
      if (e.shiftKey && e.key === 'Delete') { e.preventDefault(); if (selectedEntries.length) setDialog({ type: 'deletePermanent', entries: selectedEntries }); return }
      if (e.key === 'Delete') { e.preventDefault(); doDelete(selectedEntries); return }
      if (e.key === 'Backspace') { e.preventDefault(); goBack(); return }
      const keyboardTarget = selectedEntries.length === 1 ? selectedEntries[0]
        : (focusedPath ? orderedEntries.find((x) => x.path === focusedPath) : undefined)
      if (e.key === 'Enter' && keyboardTarget) { e.preventDefault(); openEntry(keyboardTarget); return }
      if (e.key === 'F2' && keyboardTarget) { e.preventDefault(); setDialog({ type: 'rename', entry: keyboardTarget }); return }
      if (e.key === 'F5') { e.preventDefault(); refresh(); return }
      if (e.key === 'Escape') { patchTab({ selected: new Set() }); setCtxMenu(null); setDialog(null); setAddressEditing(false) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [dialog, goBack, goForward, goUp, refresh, handleSelectAll, invertSelection, doCopy, doPaste, doDelete, doUndo, selectedEntries, openEntry, patchTab, activeTabId, path, openProperties, showToast, showContextMenuAtSelection, moveFocus, typeAheadSelect, orderedEntries, focusedPath, view, selected])

  const currentDrive = useMemo(() => {
    if (path === THIS_PC) return drives[0] || null
    return drives.find((d) => path === d.path || path.startsWith(`${d.path}/`)) || null
  }, [path, drives])

  /* 是否处于废纸篓（当前目录或右键目标），用于显示还原/永久删除/清空等 Windows 回收站操作 */
  const isTrashPath = useCallback((p: string) => {
    const n = (p || '').replace(/\/+$/, '')
    return !!locations?.trash && (
      n === locations.trash.replace(/\/+$/, '') ||
      /\.Trash$/i.test(n) || n.includes('/.Trash/') ||
      /\.Trashes\/\d+/i.test(n) || n.includes('/.Trashes/')
    )
  }, [locations])

  const title = path === THIS_PC ? '此电脑' : path.split('/').filter(Boolean).pop() || '主文件夹'

  return (
    <div className="app-shell">
      <TitleBar
        tabs={tabs.map((t) => ({ id: t.id, title: t.id === activeTabId ? title : t.title }))}
        activeId={activeTabId}
        maximized={maximized}
        query={query}
        onQueryChange={(q) => patchTab({ query: q })}
        onSelectTab={selectTab}
        onNewTab={newTab}
        onCloseTab={closeTab}
        onMoveTab={moveTab}
        onTabList={openTabList}
      />
      {/* Windows 11 顺序：标签栏 → 地址栏（导航按钮） → 命令栏 */}
      <AddressBar
        path={path} locations={locations} onNavigate={navigate} query={query} onQueryChange={(q) => patchTab({ query: q })}
        canBack={histIdx > 0}
        histIdx={histIdx}
        canForward={histIdx < history.length - 1}
        canUp={path !== THIS_PC}
        onBack={goBack}
        onForward={goForward}
        onUp={goUp}
        onRefresh={refresh}
        onDropInto={handleDrop}
        history={history}
        onGoHistory={(idx) => {
          const target = history[idx]
          if (target) {
            const t = target === THIS_PC ? '此电脑' : (target.split('/').filter(Boolean).pop() || '此电脑')
            patchTab({ histIdx: idx, path: target, title: t, selected: new Set(), query: '' })
          }
        }}
        addressEditing={addressEditing}
        onAddressEditingChange={setAddressEditing}
        pathHistory={pathHistory}
        onInvalidPath={(msg) => showToast(msg, 'error')}
        searchTypeFilter={searchTypeFilter}
        onSearchTypeFilter={setSearchTypeFilter}
      />
      <Toolbar
        hasSelection={selected.size > 0}
        canPaste={!!clipboard && path !== THIS_PC}
        view={view}
        sortBy={sortBy}
        sortAsc={sortAsc}
        sidebarOpen={sidebarOpen}
        showHidden={showHidden}
        showExt={showExt}
        itemCheckboxes={itemCheckboxes}
        detailsPane={detailsPane}
        previewPane={previewPane}
        onNewFolder={() => setDialog({ type: 'newFolder' })}
        onNewFile={(kind) => setDialog({ type: 'newFile', kind })}
        onCut={() => doCopy('move')}
        onCopy={() => doCopy('copy')}
        onPaste={doPaste}
        onRename={() => selectedEntries.length === 1 && setDialog({ type: 'rename', entry: selectedEntries[0] })}
        onShare={() => {
          if (selectedEntries.length) showToast(`已准备好分享 ${selectedEntries.length} 个项目`, 'info')
          else showToast('请先选择要分享的项目', 'error')
        }}
        onDelete={() => doDelete(selectedEntries)}
        onSelectAll={handleSelectAll}
        onViewChange={setView}
        onSortChange={(s) => { setSortBy(s); setSortAsc(true) }}
        onSortDirection={(asc) => setSortAsc(asc)}
        onToggleSidebar={() => setSidebarOpen((v) => !v)}
        onToggleHidden={() => { const v = !showHidden; setShowHidden(v); loadEntries(path, v) }}
        onToggleExt={() => setShowExt((v) => !v)}
        onToggleItemCheckboxes={() => { const v = !itemCheckboxes; setItemCheckboxes(v); try { localStorage.setItem('nebula-item-checkboxes', v ? '1' : '0') } catch { /* ignore */ } }}
        onToggleDetailsPane={() => setDetailsPane((v) => !v)}
        onTogglePreviewPane={() => setPreviewPane((v) => !v)}
        onAbout={() => setDialog({ type: 'about' })}
        onOpenOptions={() => setOptionsOpen(true)}
        onFavorite={() => {
          if (selectedEntries.length === 1) {
            const p = selectedEntries[0].path
            const label = favorites.includes(p) ? '已从收藏夹移除' : '已添加到收藏夹'
            toggleFavorite(p); showToast(label, 'success')
          } else showToast('请先选择单个项目', 'error')
        }}
      />

      <div className="main-area">
        <Sidebar path={path} locations={locations} drives={drives} open={sidebarOpen} onNavigate={navigate} onDropInto={handleDrop} onEject={handleEject} width={sidebarWidth} onResizeStart={startSidebarResize} onOpenFinderSettings={() => setFinderOpen(true)} quickPinned={quickPinned} onUnpin={toggleQuickPin} recentPaths={pathHistory.filter((p) => p !== path)} />
        <main
          ref={contentRef}
          className="content"
          onWheel={handleWheel}
          onMouseDown={startBand}
          onClickCapture={bandClickCapture}
          onContextMenu={(e) => { e.preventDefault(); setCtxMenu({ x: e.clientX, y: e.clientY, entry: null }) }}
        >
          {band && <div className="select-band" style={{ left: band.left, top: band.top, width: band.width, height: band.height }} />}
          {loading && <div className="loading-bar" />}
          {trashDenied ? (
            <TrashDenied reason={trashReason} onToast={showToast} />
          ) : path === THIS_PC ? (
            <DriveGrid drives={drives} onOpen={(p) => navigate(p)} onEject={handleEject} />
          ) : (
            <FileView
              entries={visibleEntries}
              view={view}
              selected={selected}
              sortBy={sortBy}
              sortAsc={sortAsc}
              onSort={(s) => { if (s === sortBy) setSortAsc((v) => !v); else { setSortBy(s); setSortAsc(true) } }}
              onOpen={openEntry}
              onSelect={handleSelect}
              onContextMenu={(e, entry) => { e.preventDefault(); setCtxMenu({ x: e.clientX, y: e.clientY, entry }) }}
              onClearSelection={() => patchTab({ selected: new Set() })}
              query={query ? '' : query}
              showExt={showExt}
              onDropInto={handleDrop}
              showLocation={!!searchResults}
              searching={searching}
              searchLabel={query}
              groupBy={view === 'details' || view === 'content' ? groupBy : null}
              zoom={iconZoom}
              checkboxes={itemCheckboxes}
              focusedPath={focusedPath}
            />
          )}
        </main>
        {(detailsPane || previewPane) && (
          <div className="pane-stack">
            {previewPane && <PreviewPane entry={selectedEntries.length === 1 ? selectedEntries[0] : null} />}
            {detailsPane && <DetailsPane entry={selectedEntries.length === 1 ? selectedEntries[0] : null} />}
          </div>
        )}
      </div>

      <StatusBar
        entries={entries} selected={selected} currentDrive={currentDrive} allDrives={drives}
        isThisPc={path === THIS_PC} view={view} onViewChange={setView}
      />

      {ctxMenu && (
        <ContextMenu
          state={ctxMenu}
          canPaste={!!clipboard && path !== THIS_PC}
          view={view}
          apps={openWithApps ?? apps}
          defaultAppBundleId={defaultAppBundleId}
          favorites={favorites}
          inTrash={isTrashPath(ctxMenu.entry?.path || path)}
          quickPinned={quickPinned}
          onAction={handleContextAction}
          onClose={() => setCtxMenu(null)}
          onSelectTab={selectTab}
        />
      )}
      <Dialogs dialog={dialog} busy={dialogBusy} onClose={() => setDialog(null)} onConfirm={handleDialogConfirm} appVersion={appVersion} />
      <FinderSettings open={finderOpen} onClose={() => setFinderOpen(false)} onToast={showToast} />
      <FolderOptions
        open={optionsOpen}
        onClose={() => setOptionsOpen(false)}
        onToast={showToast}
        showHidden={showHidden}
        showExt={showExt}
        itemCheckboxes={itemCheckboxes}
        sidebarOpen={sidebarOpen}
        view={view}
        onToggleHidden={() => { const v = !showHidden; setShowHidden(v); loadEntries(path, v) }}
        onToggleExt={() => setShowExt((v) => !v)}
        onToggleItemCheckboxes={() => { const v = !itemCheckboxes; setItemCheckboxes(v); try { localStorage.setItem('nebula-item-checkboxes', v ? '1' : '0') } catch { /* ignore */ } }}
        onToggleSidebar={() => setSidebarOpen((v) => !v)}
        onViewChange={setView}
      />
      {toast && (
        <div className={`toast ${toast.kind}`} key={toast.id}>
          {toast.kind === 'success' ? <CheckCircle2 size={16} /> : toast.kind === 'error' ? <XCircle size={16} /> : <Info size={16} />}
          <span>{toast.message}</span>
        </div>
      )}
    </div>
  )
}
