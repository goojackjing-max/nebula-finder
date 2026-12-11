import { useEffect, useRef, useState } from 'react'
import {
  FolderOpen, Scissors, Copy, Clipboard, Pencil, Trash2, Info, Share2,
  FolderPlus, LayoutGrid, ArrowDownUp, Star, FileArchive, Link2, Terminal,
  FolderSearch, RefreshCw, MoreHorizontal, AppWindow, Plus, FileText,
  Folder, ChevronRight, Mail, MessageSquare, FileCode2, RotateCcw, Layers3, Pin, Check,
} from 'lucide-react'
import type { ContextMenuState, ViewMode } from '../types'
import { NEW_FILE_TYPES, NEW_FILE_GROUPS } from '../newFileTypes'

interface AppInfo { name: string; path: string; bundleId: string }

interface Props {
  state: ContextMenuState
  canPaste: boolean
  view: ViewMode
  apps: AppInfo[]
  /** 当前系统默认打开程序 bundleId（Windows「打开方式」里标注默认项） */
  defaultAppBundleId?: string
  favorites: string[]
  /** 当前右键目标或所在视图是否为废纸篓 */
  inTrash: boolean
  quickPinned: string[]
  onAction: (action: string, payload?: any) => void
  onClose: () => void
  onSelectTab?: (id: number) => void
}

type SubKind = 'openWith' | 'new' | 'sort' | 'share' | null

interface Item {
  key: string
  label: string
  icon?: any
  shortcut?: string
  disabled?: boolean
  sep?: boolean
  sub?: SubKind
  payload?: any
}

const quickBar: Item[] = [
  { key: 'cut', label: '剪切', icon: Scissors },
  { key: 'copy', label: '复制', icon: Copy },
  { key: 'rename', label: '重命名', icon: Pencil },
  { key: 'share', label: '共享', icon: Share2 },
  { key: 'delete', label: '删除', icon: Trash2 },
]

const fileItems: Item[] = [
  { key: 'open', label: '打开', icon: FolderOpen, shortcut: 'Enter' },
  { key: 'openWith', label: '打开方式', icon: AppWindow, sub: 'openWith' },
  { key: 'sendTo', label: '发送到', icon: Share2, sub: 'share' },
  { key: 'favorite', label: '添加到收藏夹', icon: Star },
  { key: 'quickPin', label: '固定到快速访问', icon: Pin },
  { key: 'compress', label: '压缩为 ZIP', icon: FileArchive },
  { key: 'extract', label: '全部解压缩…', icon: FileArchive, sep: true },
  { key: 'copyPath', label: '复制文件地址', icon: Link2, shortcut: '⌘⇧C' },
  { key: 'props', label: '属性', icon: Info, shortcut: '⌘I', sep: true },
]

const emptyItems: Item[] = [
  { key: 'new', label: '新建', icon: Plus, sub: 'new' },
  { key: 'paste', label: '粘贴', icon: Clipboard, shortcut: '⌘V' },
  { key: 'selectAll', label: '全选', icon: LayoutGrid, shortcut: '⌘A', sep: true },
  { key: 'sort', label: '排序方式', icon: ArrowDownUp, sub: 'sort', sep: true },
  { key: 'refresh', label: '刷新', icon: RefreshCw, shortcut: '⌘R' },
  { key: 'openTerminal', label: '在终端中打开', icon: Terminal },
  { key: 'propsCurrent', label: '属性', icon: Info, sep: true },
]

/* Windows「显示更多选项」展开后的传统菜单里，“使用 XX 打开”占很大一段。
   这里用本机已安装应用动态生成同样的条目，常用编辑器优先。 */
const preferredApps = [
  'Visual Studio Code', 'Code', 'PyCharm', 'Typora', 'Sublime Text',
  'TextEdit', 'Notepad', 'Obsidian', 'WindTerm', 'iTerm', 'Safari', 'Google Chrome',
]
function rankApp(name: string): number {
  const lower = name.toLowerCase()
  const i = preferredApps.findIndex((p) => lower.includes(p.toLowerCase()))
  return i < 0 ? 99 : i
}

function classicFileItems(apps: AppInfo[], inTrash = false): Item[] {
  if (inTrash) {
    return [
      { key: 'trashRestore', label: '还原(E)', icon: RotateCcw },
      { key: 'deletePermanent', label: '删除(D)', icon: Trash2, shortcut: '⌫' },
      { key: 'props', label: '属性(R)', icon: Info, sep: true },
      { key: 'copyPath', label: '复制文件地址(A)', icon: Link2 },
      { key: 'backToModern', label: '返回精简菜单', icon: MoreHorizontal, sep: true },
    ]
  }
  const appRows: Item[] = [...apps]
    .sort((a, b) => rankApp(a.name) - rankApp(b.name) || a.name.localeCompare(b.name))
    .slice(0, 9)
    .map((a) => ({ key: 'openWith', label: `使用 ${a.name} 打开`, icon: AppWindow, payload: a.name }))

  return [
    { key: 'open', label: '打开(O)', icon: FolderOpen, shortcut: 'Enter' },
    { key: 'openWith', label: '编辑(E)', icon: Pencil, payload: '' },
    { key: 'new', label: '新建(N)', icon: Plus, sub: 'new' },
    { key: 'sendTo', label: '发送到其它设备', icon: Share2, sub: 'share', sep: true },
    ...appRows,
    { key: 'openWith', label: '打开方式(H)', icon: AppWindow, sub: 'openWith', sep: true },
    { key: 'favorite', label: '添加到收藏夹(F)', icon: Star },
    { key: 'quickPin', label: '固定到快速访问', icon: Pin, sep: true },
    { key: 'compress', label: '文件压缩', icon: FileArchive },
    { key: 'extract', label: '全部解压缩…', icon: FileArchive },
    { key: 'copyPath', label: '复制文件地址(A)', icon: Link2, shortcut: '⌘⇧C' },
    { key: 'share', label: '共享(S)', icon: Share2, sub: 'share' },
    { key: 'sendTo', label: '发送到(N)', icon: Share2, sub: 'share', sep: true },
    { key: 'cut', label: '剪切(T)', icon: Scissors, shortcut: '⌘X' },
    { key: 'copy', label: '复制(C)', icon: Copy, shortcut: '⌘C' },
    { key: 'shortcut', label: '创建快捷方式(S)', icon: Link2 },
    { key: 'rename', label: '重命名(M)', icon: Pencil },
    { key: 'delete', label: '删除(D)', icon: Trash2, shortcut: '⌫' },
    { key: 'props', label: '属性(R)', icon: Info, shortcut: '⌘I', sep: true },
    { key: 'openTerminal', label: '在终端中打开', icon: Terminal },
    { key: 'reveal', label: '在访达中显示', icon: FolderSearch },
    { key: 'backToModern', label: '返回精简菜单', icon: MoreHorizontal, sep: true },
  ]
}

const classicEmptyItems: Item[] = [
  { key: 'new', label: '新建(N)', icon: Plus, sub: 'new' },
  { key: 'paste', label: '粘贴', icon: Clipboard, shortcut: '⌘V' },
  { key: 'selectAll', label: '全选', icon: LayoutGrid, shortcut: '⌘A' },
  { key: 'sort', label: '排序方式', icon: ArrowDownUp, sub: 'sort', sep: true },
  { key: 'refresh', label: '刷新', icon: RefreshCw, shortcut: '⌘R' },
  { key: 'openTerminal', label: '在终端中打开', icon: Terminal },
  { key: 'propsCurrent', label: '属性', icon: Info, sep: true },
  { key: 'backToModern', label: '返回精简菜单', icon: MoreHorizontal, sep: true },
]

export default function ContextMenu({ state, canPaste, apps, defaultAppBundleId = '', favorites, inTrash, quickPinned, onAction, onClose, onSelectTab }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const [sub, setSub] = useState<SubKind>(null)
  const [classic, setClassic] = useState(false)

  // 每次重新右键时回到精简菜单
  useEffect(() => {
    setClassic(false)
    setSub(null)
  }, [state.x, state.y, state.entry?.path])

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose()
    }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('mousedown', handler)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('mousedown', handler)
      document.removeEventListener('keydown', esc)
    }
  }, [onClose])

  const menuW = classic ? 264 : 232
  const subW = 210
  const x = Math.min(state.x, window.innerWidth - menuW - subW - 12)

  const isFile = !!state.entry
  const targetPath = state.entry?.path
  const isZip = !!state.entry && !state.entry.isDirectory && /\.zip$/i.test(state.entry.name)
  const isFavorited = targetPath ? favorites.includes(targetPath) : false
  const classicItems = classic ? (isFile ? classicFileItems(apps, inTrash).filter((it) => it.key !== 'extract' || isZip) : (inTrash ? [
    { key: 'emptyTrash', label: '清空废纸篓(E)', icon: Trash2 },
    { key: 'selectAll', label: '全选', icon: LayoutGrid, shortcut: '⌘A' },
    { key: 'refresh', label: '刷新(R)', icon: RefreshCw, shortcut: '⌘R' },
    { key: 'backToModern', label: '返回精简菜单', icon: MoreHorizontal, sep: true },
  ] : classicEmptyItems)) : []
  // 经典菜单条目多：按条目数估算高度，把整块菜单压进可视区；极端情况下 CSS 滚动兜底
  const approxH = classic
    ? Math.min(classicItems.length * 30 + 32, window.innerHeight - 16)
    : 460
  const y = Math.max(8, Math.min(state.y, window.innerHeight - approxH - 8))

  const run = (key: string, payload?: any) => {
    if (key === 'backToModern') { setClassic(false); setSub(null); return }
    onAction(key, payload)
    onClose()
  }

  const renderItem = (it: Item, idx: number) => {
    const DisPlayIcon = it.key === 'favorite' && isFavorited ? Star : it.icon
    const disabled = it.disabled || (it.key === 'paste' && !canPaste)
    const isPinned = targetPath ? quickPinned.includes(targetPath) : false
    const label = it.key === 'favorite' && isFavorited ? '从收藏夹移除'
      : it.key === 'quickPin' ? (isPinned ? '从快速访问取消固定' : '固定到快速访问')
      : it.label
    return (
      <div key={`${it.key}-${idx}`}>
        {it.sep && <div className="ctx-sep" />}
        <button
          className={`ctx-item ${it.sub ? 'has-sub' : ''} ${sub === it.sub && it.sub ? 'sub-active' : ''}`}
          disabled={disabled}
          onMouseEnter={() => setSub(it.sub || null)}
          onClick={() => { if (!it.sub) run(it.key, it.payload) }}
        >
          {DisPlayIcon && <DisPlayIcon size={15} className="ctx-ico" />}
          <span className="ctx-label">{label}</span>
          {it.shortcut && <span className="ctx-shortcut">{it.shortcut}</span>}
          {it.sub && <ChevronRight size={13} className="ctx-arrow" />}
        </button>
      </div>
    )
  }

  const submenu = () => {
    if (!sub) return null
    let rows: React.ReactNode = null
    if (sub === 'openWith' && targetPath) {
      // 默认程序排最前（Windows「打开方式」习惯），其余按名称
      const sorted = [...apps].sort((a, b) => {
        const da = a.bundleId && a.bundleId === defaultAppBundleId ? 0 : 1
        const db = b.bundleId && b.bundleId === defaultAppBundleId ? 0 : 1
        return da - db || rankApp(a.name) - rankApp(b.name) || a.name.localeCompare(b.name)
      })
      const defaultApp = sorted.find((a) => a.bundleId && a.bundleId === defaultAppBundleId)
      rows = (
        <>
          <button className="ctx-sub-item" onClick={() => run('openWith', '')}>
            <AppWindow size={15} /> 系统默认应用{defaultApp ? `（${defaultApp.name}）` : ''}
          </button>
          <div className="ctx-sep" />
          <div className="ctx-app-tip">这些是可打开此类型文件的程序 · 点名称打开一次</div>
          <div className="ctx-sub-scroll">
            {sorted.map((a) => {
              const isDefault = !!a.bundleId && a.bundleId === defaultAppBundleId
              return (
                <div key={a.path} className="ctx-app-row">
                  <button className="ctx-sub-item ctx-app-open" onClick={() => run('openWith', a.name)} title={`用 ${a.name} 打开一次`}>
                    <AppWindow size={15} /> <span>{a.name}</span>
                    {isDefault && <span className="ctx-app-current">默认</span>}
                  </button>
                  {!isDefault && (
                    <button className="ctx-app-default" onClick={() => run('setDefaultApp', a.name)} title={`将此类文件的默认打开程序设为 ${a.name}`}>
                      设为默认
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        </>
      )
    } else if (sub === 'new') {
      rows = (
        <>
          <button className="ctx-sub-item" onClick={() => run('newFolder')}><Folder size={15} /> 文件夹</button>
          <div className="ctx-sep" />
          <div className="ctx-sub-scroll">
            {NEW_FILE_GROUPS.map((group) => (
              <div key={group} className="new-type-group">
                <div className="ctx-group-head">{group}</div>
                {NEW_FILE_TYPES.filter((t) => t.group === group).map((t) => {
                  const Icon = t.icon
                  return (
                    <button key={t.kind} className="ctx-sub-item" onClick={() => run('newFile', t.kind)}>
                      <Icon size={15} /> <span>{t.label}</span> {t.ext && <span className="ctx-sub-ext">{t.ext}</span>}
                    </button>
                  )
                })}
              </div>
            ))}
          </div>
        </>
      )
    } else if (sub === 'sort') {
      rows = (
        <>
          <div className="ctx-group-head">排序方式</div>
          <button className="ctx-sub-item" onClick={() => run('sort', 'name')}><ArrowDownUp size={15} /> 名称</button>
          <button className="ctx-sub-item" onClick={() => run('sort', 'mtime')}><ArrowDownUp size={15} /> 修改日期</button>
          <button className="ctx-sub-item" onClick={() => run('sort', 'type')}><ArrowDownUp size={15} /> 类型</button>
          <button className="ctx-sub-item" onClick={() => run('sort', 'size')}><ArrowDownUp size={15} /> 大小</button>
          <div className="ctx-sep" />
          <div className="ctx-group-head">分组依据</div>
          <button className="ctx-sub-item" onClick={() => run('groupBy', '')}><Layers3 size={15} /> 无分组</button>
          <button className="ctx-sub-item" onClick={() => run('groupBy', 'name')}><Layers3 size={15} /> 名称</button>
          <button className="ctx-sub-item" onClick={() => run('groupBy', 'mtime')}><Layers3 size={15} /> 修改日期</button>
          <button className="ctx-sub-item" onClick={() => run('groupBy', 'type')}><Layers3 size={15} /> 类型</button>
          <button className="ctx-sub-item" onClick={() => run('groupBy', 'size')}><Layers3 size={15} /> 大小</button>
        </>
      )
    } else if (sub === 'share') {
      rows = (
        <>
          <button className="ctx-sub-item" onClick={() => run('shareMail')}><Mail size={15} /> 邮件</button>
          <button className="ctx-sub-item" onClick={() => run('shareMessage')}><MessageSquare size={15} /> 信息</button>
          <button className="ctx-sub-item" onClick={() => run('copyPath')}><Link2 size={15} /> 拷贝链接</button>
        </>
      )
    }
    if (!rows) return null
    return <div className="ctx-submenu">{rows}</div>
  }

  /* 标签页列表下拉（Windows 11 标签栏右侧的 ⌄） */
  if (state.tabList) {
    return (
      <div ref={ref} className="context-menu tab-list-menu" style={{ left: x, top: y }}>
        <div className="ctx-group-head">打开的标签页</div>
        {state.tabList.map((t) => (
          <button
            key={t.id}
            className={`ctx-item ${t.active ? 'tab-list-active' : ''}`}
            onClick={() => { onSelectTab?.(t.id); onClose() }}
          >
            <span className="tab-list-index">{t.index}</span>
            <span className="ctx-label">{t.title}</span>
            {t.active && <Check size={14} className="ctx-shortcut" />}
          </button>
        ))}
      </div>
    )
  }

  return (
    <div ref={ref} className={`context-menu ${classic ? 'classic' : ''}`} style={{ left: x, top: y }}>
      {classic ? (
        <div className="ctx-scroll">{classicItems.map(renderItem)}</div>
      ) : isFile ? (
        <>
          {inTrash ? (
            <>
              <button className="ctx-item" onClick={() => run('trashRestore')}><RotateCcw size={15} /><span className="ctx-label">还原</span></button>
              <button className="ctx-item" onClick={() => run('deletePermanent')}><Trash2 size={15} /><span className="ctx-label">永久删除</span></button>
              <button className="ctx-item" onClick={() => run('props')}><Info size={15} /><span className="ctx-label">属性</span></button>
              <div className="ctx-sep" />
              <button className="ctx-item" onClick={() => run('copyPath')}><Link2 size={15} /><span className="ctx-label">复制文件地址</span></button>
            </>
          ) : (
            <>
              <div className="ctx-quickbar">
                {quickBar.map((it) => {
                  const Icon = it.icon
                  return (
                    <button key={it.key} className="ctx-quick" onClick={() => run(it.key)}>
                      <Icon size={18} />
                      <span>{it.label}</span>
                    </button>
                  )
                })}
              </div>
              <div className="ctx-sep" />
              {fileItems.filter((it) => it.key !== 'extract' || isZip).map(renderItem)}
              <div className="ctx-sep" />
              <button className="ctx-item" onClick={() => run('openTerminal')}><Terminal size={15} /><span className="ctx-label">在终端中打开</span></button>
              <button className="ctx-item" onClick={() => run('reveal')}><FolderSearch size={15} /><span className="ctx-label">在访达中显示</span></button>
            </>
          )}
          <div className="ctx-sep" />
          <button className="ctx-item" onClick={() => { setClassic(true); setSub(null) }}>
            <MoreHorizontal size={15} /><span className="ctx-label">显示更多选项</span>
          </button>
        </>
      ) : inTrash ? (
        <>
          <button className="ctx-item" onClick={() => run('emptyTrash')}><Trash2 size={15} /><span className="ctx-label">清空废纸篓</span></button>
          <button className="ctx-item" onClick={() => run('selectAll')}><LayoutGrid size={15} /><span className="ctx-label">全选</span><span className="ctx-shortcut">⌘A</span></button>
          <button className="ctx-item" onClick={() => run('refresh')}><RefreshCw size={15} /><span className="ctx-label">刷新</span><span className="ctx-shortcut">⌘R</span></button>
          <div className="ctx-sep" />
          <button className="ctx-item" onClick={() => { setClassic(true); setSub(null) }}>
            <MoreHorizontal size={15} /><span className="ctx-label">显示更多选项</span>
          </button>
        </>
      ) : (
        <>
          {emptyItems.map(renderItem)}
          <div className="ctx-sep" />
          <button className="ctx-item" onClick={() => { setClassic(true); setSub(null) }}>
            <MoreHorizontal size={15} /><span className="ctx-label">显示更多选项</span>
          </button>
        </>
      )}
      {submenu()}
    </div>
  )
}
