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
import TrashDenied from './components/TrashDenied'
import { DetailsPane, PreviewPane } from './components/Panes'
import {
  THIS_PC,
  type DriveInfo, type FileEntry, type Locations, type ViewMode, type SortKey,
  type ClipboardState, type ContextMenuState, type DialogState, type ToastState,
} from './types'
import { parentPath } from './utils'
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
  const [showHidden, setShowHidden] = useState(false)
  const [showExt, setShowExt] = useState(true)
  const [detailsPane, setDetailsPane] = useState(false)
  const [previewPane, setPreviewPane] = useState(false)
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
  const [ctxMenu, setCtxMenu] = useState<ContextMenuState | null>(null)
  const [dialog, setDialog] = useState<DialogState>(null)
  const [finderOpen, setFinderOpen] = useState(false)
  const [toast, setToast] = useState<ToastState | null>(null)
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    const saved = Number(localStorage.getItem('nebula-sidebar-width'))
    return saved >= 170 && saved <= 420 ? saved : 226
  })
  const [maximized, setMaximized] = useState(false)
  const [loading, setLoading] = useState(false)
  const [appVersion, setAppVersion] = useState('1.0.0')
  const [apps, setApps] = useState<{ name: string; path: string; bundleId: string }[]>([])
  const [favorites, setFavorites] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem('nebula-favorites') || '[]') } catch { return [] }
  })
  const toastTimer = useRef<number | null>(null)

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

  useEffect(() => { loadEntries(path) }, [path, activeTabId, loadEntries])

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
      if (clipboard.mode === 'copy') await window.nebula.fs.copy(clipboard.paths, path)
      else await window.nebula.fs.move(clipboard.paths, path)
      showToast(`已粘贴 ${clipboard.paths.length} 项到当前文件夹`, 'success')
      if (clipboard.mode === 'move') setClipboard(null)
      await loadEntries(path)
    } catch (e: any) {
      showToast(`粘贴失败：${e.message}`, 'error')
    }
  }, [clipboard, path, loadEntries, showToast])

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
      await window.nebula.fs.trash(dialog.entries.map((e) => e.path))
      showToast(`已将 ${dialog.entries.length} 项移到废纸篓`, 'success')
      patchTab({ selected: new Set() })
      await loadEntries(path)
    } catch (e: any) {
      showToast(`删除失败：${e.message}`, 'error')
    }
  }, [dialog, path, loadEntries, showToast, patchTab])

  const handleDialogConfirm = useCallback(async (value: string) => {
    if (!dialog) return
    try {
      if (dialog.type === 'newFolder') {
        const name = value.trim()
        if (!name) { showToast('请输入文件夹名称', 'error'); return }
        await window.nebula.fs.mkdir(path, name)
        showToast(`已创建文件夹「${name}」`, 'success')
        await loadEntries(path)
      } else if (dialog.type === 'newFile') {
        const name = value.trim()
        if (!name) { showToast('请输入文件名称', 'error'); return }
        const created = await window.nebula.fs.newFile(path, name, dialog.kind)
        showToast(`已创建文件「${created.split('/').pop()}」`, 'success')
        await loadEntries(path)
      } else if (dialog.type === 'rename') {
        const name = value.trim()
        if (!name) { showToast('请输入新名称', 'error'); return }
        await window.nebula.fs.rename(dialog.entry.path, name)
        showToast(`已重命名为「${name}」`, 'success')
        patchTab({ selected: new Set() })
        await loadEntries(path)
      } else if (dialog.type === 'delete') {
        await confirmDelete()
      }
      setDialog(null)
    } catch (e: any) {
      showToast(`操作失败：${e.message}`, 'error')
    }
  }, [dialog, path, loadEntries, showToast, confirmDelete, patchTab])

  const handleSelectAll = useCallback(() => {
    if (path === THIS_PC) return
    patchTab({ selected: new Set(entries.map((e) => e.path)) })
  }, [entries, path, patchTab])

  const toggleFavorite = useCallback((p: string) => {
    setFavorites((prev) => {
      const next = prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p]
      localStorage.setItem('nebula-favorites', JSON.stringify(next))
      return next
    })
  }, [])

  const handleContextAction = useCallback(async (action: string, payload?: any) => {
    const target = ctxMenu?.entry
    try {
      switch (action) {
        case 'open': if (target) openEntry(target); break
        case 'cut': doCopy('move'); break
        case 'copy': doCopy('copy'); break
        case 'paste': doPaste(); break
        case 'rename': if (target) setDialog({ type: 'rename', entry: target }); break
        case 'delete': doDelete(target ? [target] : selectedEntries); break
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
        case 'shortcut': {
          if (!target) break
          const link = await window.nebula.fs.shortcut(target.path)
          showToast(`已创建快捷方式：${link.split('/').pop()}`, 'success')
          loadEntries(path)
          break
        }
        case 'favorite': if (target) { toggleFavorite(target.path); showToast(favorites.includes(target.path) ? '已从收藏夹移除' : '已添加到收藏夹', 'success') } break
        case 'copyPath': {
          const p = target ? target.path : path === THIS_PC ? '' : path
          if (p) { await window.nebula.system.writeClipboard(p); showToast('已复制文件地址到剪贴板', 'success') }
          break
        }
        case 'compress': {
          const paths = target ? [target.path] : selectedEntries.map((e) => e.path)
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
          const p = target ? target.path : path
          if (p && p !== THIS_PC) {
            const stat = await window.nebula.fs.stat(p)
            setDialog({ type: 'props', stat })
          }
          break
        }
        case 'more': if (target) { await window.nebula.fs.reveal(target.path) } break
        default: break
      }
    } catch (e: any) {
      showToast(`操作失败：${e.message}`, 'error')
    }
  }, [ctxMenu, path, openEntry, doCopy, doPaste, doDelete, selectedEntries, handleSelectAll, refresh, toggleFavorite, favorites, loadEntries, showToast])

  const handleSelect = useCallback((entry: FileEntry, additive: boolean, range = false) => {
    patchTab((t) => {
      if (range && t.selected.size > 0) {
        // Shift 连选：以最后选中项为锚点，连选当前区间
        const idxs = entries.map((e, i) => selected.has(e.path) ? i : -1).filter((i) => i >= 0)
        const anchor = idxs[idxs.length - 1]
        const cur = entries.findIndex((e) => e.path === entry.path)
        const next = new Set(t.selected)
        if (anchor >= 0 && cur >= 0) {
          const [lo, hi] = anchor < cur ? [anchor, cur] : [cur, anchor]
          for (let i = lo; i <= hi; i++) next.add(entries[i].path)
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

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // 对话框打开时，键盘交由对话框自身处理（输入、退格、回车、Esc），
      // 否则在输入框里按退格会误触发“删除选中文件”、按回车会误触发“打开”。
      if (dialog) return
      const meta = e.metaKey || e.ctrlKey
      if (meta && e.key === 'ArrowLeft') { e.preventDefault(); goBack() }
      else if (meta && e.key === 'ArrowRight') { e.preventDefault(); goForward() }
      else if (meta && e.key === 'ArrowUp') { e.preventDefault(); goUp() }
      else if (meta && e.key.toLowerCase() === 'r') { e.preventDefault(); refresh() }
      else if (meta && e.key.toLowerCase() === 'a') { e.preventDefault(); handleSelectAll() }
      else if (meta && e.key.toLowerCase() === 'c') { e.preventDefault(); doCopy('copy') }
      else if (meta && e.key.toLowerCase() === 'x') { e.preventDefault(); doCopy('move') }
      else if (meta && e.key.toLowerCase() === 'v') { e.preventDefault(); doPaste() }
      else if (meta && e.shiftKey && e.key.toLowerCase() === 'n') { e.preventDefault(); setDialog({ type: 'newFolder' }) }
      else if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); doDelete(selectedEntries) }
      else if (e.key === 'Enter' && selectedEntries.length === 1) { e.preventDefault(); openEntry(selectedEntries[0]) }
      else if (e.key === 'Escape') { patchTab({ selected: new Set() }); setCtxMenu(null); setDialog(null) }
      else if (e.key === 'F5') { e.preventDefault(); refresh() }
      else if (meta && e.key.toLowerCase() === 't') { e.preventDefault(); newTab() }
      else if (meta && e.key.toLowerCase() === 'w') { e.preventDefault(); closeTab(activeTabId) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [dialog, goBack, goForward, goUp, refresh, handleSelectAll, doCopy, doPaste, doDelete, selectedEntries, openEntry, patchTab, activeTabId])

  const currentDrive = useMemo(() => {
    if (path === THIS_PC) return drives[0] || null
    return drives.find((d) => path === d.path || path.startsWith(`${d.path}/`)) || null
  }, [path, drives])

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
      />
      {/* Windows 11 顺序：标签栏 → 地址栏（导航按钮） → 命令栏 */}
      <AddressBar
        path={path} locations={locations} onNavigate={navigate} query={query} onQueryChange={(q) => patchTab({ query: q })}
        canBack={histIdx > 0}
        canForward={histIdx < history.length - 1}
        canUp={path !== THIS_PC}
        onBack={goBack}
        onForward={goForward}
        onUp={goUp}
        onRefresh={refresh}
        onDropInto={handleDrop}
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
        onToggleDetailsPane={() => setDetailsPane((v) => !v)}
        onTogglePreviewPane={() => setPreviewPane((v) => !v)}
        onAbout={() => setDialog({ type: 'about' })}
        onFavorite={() => {
          if (selectedEntries.length === 1) {
            const p = selectedEntries[0].path
            const label = favorites.includes(p) ? '已从收藏夹移除' : '已添加到收藏夹'
            toggleFavorite(p); showToast(label, 'success')
          } else showToast('请先选择单个项目', 'error')
        }}
      />

      <div className="main-area">
        <Sidebar path={path} locations={locations} drives={drives} open={sidebarOpen} onNavigate={navigate} onDropInto={handleDrop} onEject={handleEject} width={sidebarWidth} onResizeStart={startSidebarResize} onOpenFinderSettings={() => setFinderOpen(true)} />
        <main className="content" onContextMenu={(e) => { e.preventDefault(); setCtxMenu({ x: e.clientX, y: e.clientY, entry: null }) }}>
          {loading && <div className="loading-bar" />}
          {trashDenied ? (
            <TrashDenied reason={trashReason} onToast={showToast} />
          ) : path === THIS_PC ? (
            <DriveGrid drives={drives} onOpen={(p) => navigate(p)} onEject={handleEject} />
          ) : (
            <FileView
              entries={entries}
              view={view}
              selected={selected}
              sortBy={sortBy}
              sortAsc={sortAsc}
              onSort={(s) => { if (s === sortBy) setSortAsc((v) => !v); else { setSortBy(s); setSortAsc(true) } }}
              onOpen={openEntry}
              onSelect={handleSelect}
              onContextMenu={(e, entry) => { e.preventDefault(); setCtxMenu({ x: e.clientX, y: e.clientY, entry }) }}
              onClearSelection={() => patchTab({ selected: new Set() })}
              query={query}
              showExt={showExt}
              onDropInto={handleDrop}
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
          apps={apps}
          favorites={favorites}
          onAction={handleContextAction}
          onClose={() => setCtxMenu(null)}
        />
      )}
      <Dialogs dialog={dialog} onClose={() => setDialog(null)} onConfirm={handleDialogConfirm} appVersion={appVersion} />
      <FinderSettings open={finderOpen} onClose={() => setFinderOpen(false)} onToast={showToast} />
      {toast && (
        <div className={`toast ${toast.kind}`} key={toast.id}>
          {toast.kind === 'success' ? <CheckCircle2 size={16} /> : toast.kind === 'error' ? <XCircle size={16} /> : <Info size={16} />}
          <span>{toast.message}</span>
        </div>
      )}
    </div>
  )
}
