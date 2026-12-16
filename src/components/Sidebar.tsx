import { useState } from 'react'
import {
  Home, Monitor, Download, FileText, Image, Music2, Video,
  HardDrive, Globe, Trash2, ChevronRight, ChevronDown, Star, AppWindow,
  Pin, Folder, Cloud, LogOut, Settings2,
} from 'lucide-react'
import type { DriveInfo, Locations } from '../types'
import { THIS_PC } from '../types'
import { formatDriveLabel } from '../utils'
import { isNebulaDrag } from '../dragState'

interface Props {
  path: string
  locations: Locations | null
  drives: DriveInfo[]
  open: boolean
  onNavigate: (path: string) => void
  onDropInto: (destDir: string, e: React.DragEvent) => void
  onEject: (drive: DriveInfo) => void
  width: number
  onResizeStart: (e: React.MouseEvent) => void
  onOpenFinderSettings: () => void
  /** 用户固定到快速访问的文件夹路径 */
  quickPinned: string[]
  onUnpin: (p: string) => void
  /** 最近访问的文件夹（快速访问「最近使用的文件夹」） */
  recentPaths?: string[]
}

export default function Sidebar({ path, locations, drives, open, onNavigate, onDropInto, onEject, width, onResizeStart, onOpenFinderSettings, quickPinned, onUnpin, recentPaths = [] }: Props) {
  const [pcOpen, setPcOpen] = useState(true)
  const [favOpen, setFavOpen] = useState(true)
  const [quickOpen, setQuickOpen] = useState(true)
  const [netOpen, setNetOpen] = useState(true)
  const [dropTarget, setDropTarget] = useState<string | null>(null)
  if (!open) return null
  const L = locations

  /* 通用放置目标事件：仅当有拖拽时进行，高亮当前项为落点 */
  const dropProps = (dest: string) => ({
    onDragOver: (e: React.DragEvent) => {
      if (!isNebulaDrag(e.dataTransfer) || !dest) return
      e.preventDefault()
      e.stopPropagation()
      e.dataTransfer.dropEffect = 'move'
      setDropTarget(dest)
    },
    onDragLeave: (e: React.DragEvent) => {
      e.stopPropagation()
      setDropTarget((d) => d === dest ? null : d)
    },
    onDrop: (e: React.DragEvent) => {
      if (!dest) return
      e.preventDefault()
      e.stopPropagation()
      setDropTarget(null)
      onDropInto(dest, e)
    },
  })
  const cls = (dest: string, extra = '') =>
    `side-item ${extra} ${dropTarget === dest ? 'drop-target' : ''}`.trim()

  const quick = [
    { label: '桌面', icon: Monitor, path: L?.desktop },
    { label: '下载', icon: Download, path: L?.downloads },
    { label: '文稿', icon: FileText, path: L?.documents },
    { label: '图片', icon: Image, path: L?.pictures },
    { label: '音乐', icon: Music2, path: L?.music },
    { label: '视频', icon: Video, path: L?.videos },
    { label: '应用程序', icon: AppWindow, path: L?.applications },
  ].filter((f): f is { label: string; icon: typeof Home; path: string } => !!f.path)

  // 快速访问里的“此电脑”只在真正停留在“此电脑”页时高亮；
  // 进入某个磁盘时高亮的是该磁盘项，而不是“此电脑”
  const isPcActive = path === THIS_PC

  return (
    <aside className="sidebar" style={{ width, minWidth: width }}>
      <div className="sidebar-scroll">
        {/* 收藏夹 */}
        <div className="side-group">
          <button className="side-group-title side-group-toggle" onClick={() => setFavOpen((v) => !v)}>
            {favOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            <Star size={11} /> 收藏夹
          </button>
          {favOpen && (
            <>
              <button className={cls(L?.home || '', path === L?.home ? 'selected' : '')} onClick={() => L?.home && onNavigate(L.home)} {...dropProps(L?.home || '')}>
                <Home size={15} className="side-icon" /><span className="side-item-name">主文件夹</span>
              </button>
              <button className={cls(L?.pictures || '', path === L?.pictures ? 'selected' : '')} onClick={() => L?.pictures && onNavigate(L.pictures)} {...dropProps(L?.pictures || '')}>
                <Image size={15} className="side-icon" /><span className="side-item-name">图库</span>
              </button>
              <button className={cls(L?.home || '')} onClick={() => L?.home && onNavigate(L.home)} {...dropProps(L?.home || '')}>
                <Cloud size={15} className="side-icon" /><span className="side-item-name">OneDrive - Personal</span>
              </button>
            </>
          )}
        </div>

        {/* 快速访问 */}
        <div className="side-group">
          <button className="side-group-title side-group-toggle" onClick={() => setQuickOpen((v) => !v)}>
            {quickOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            <Pin size={11} /> 快速访问
          </button>
          {quickOpen && (
            <>
              {quick.map((f) => {
                const Icon = f.icon
                return (
                  <button key={f.label} className={cls(f.path, path === f.path ? 'selected' : '')} onClick={() => onNavigate(f.path)} {...dropProps(f.path)}>
                    <Icon size={15} className="side-icon" /><span className="side-item-name">{f.label}</span>
                    <Pin size={11} className="side-pin" />
                  </button>
                )
              })}
              {/* 用户固定到快速访问的文件夹（Windows「固定到快速访问」） */}
              {quickPinned.map((p) => {
                const name = p.split('/').filter(Boolean).pop() || p
                if (quick.some((f) => f.path === p)) return null
                return (
                  <div key={p} className="side-drive-row">
                    <button className={cls(p, path === p ? 'selected' : '')} onClick={() => onNavigate(p)} {...dropProps(p)} title={p}>
                      <Folder size={15} className="side-icon" /><span className="side-item-name">{name}</span>
                    </button>
                    <button className="side-unpin" title="从快速访问取消固定" aria-label="取消固定" onClick={(e) => { e.stopPropagation(); onUnpin(p) }}>
                      <Pin size={12} />
                    </button>
                  </div>
                )
              })}
              {/* 最近使用的文件夹（Windows 快速访问） */}
              {recentPaths.length > 0 && (
                <>
                  <div className="side-recent-head">最近使用的文件夹</div>
                  {recentPaths.slice(0, 6).map((p) => {
                    if (quick.some((f) => f.path === p) || quickPinned.includes(p)) return null
                    const name = p.split('/').filter(Boolean).pop() || p
                    return (
                      <button key={p} className={cls(p, path === p ? 'selected' : '')} onClick={() => onNavigate(p)} {...dropProps(p)} title={p}>
                        <Folder size={15} className="side-icon" /><span className="side-item-name">{name}</span>
                      </button>
                    )
                  })}
                </>
              )}
            </>
          )}
        </div>

        {/* 此电脑（标题本身可点击进入“此电脑”页，箭头单独折叠/展开） */}
        <div className="side-group">
          <div className={`side-pc-heading ${isPcActive ? 'selected' : ''}`}>
            <button className="side-pc-title" onClick={() => onNavigate(THIS_PC)}>
              <Monitor size={14} className="side-icon" />
              <span className="side-item-name">此电脑</span>
            </button>
            <button
              className="side-group-toggle side-pc-toggle"
              title={pcOpen ? '折叠' : '展开'}
              onClick={() => setPcOpen((v) => !v)}
            >
              {pcOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            </button>
          </div>
          {pcOpen && (
            <>
              {drives.map((d) => (
                <div key={d.id} className="side-drive-row">
                  <button
                    className={cls(d.path, `drive-side-item ${path === d.path ? 'selected' : ''} ${d.ejectable ? 'has-eject' : ''}`)}
                    onClick={() => onNavigate(d.path)}
                    title={formatDriveLabel(d.free, d.total)}
                    {...dropProps(d.path)}
                  >
                    <HardDrive size={15} className="side-icon" />
                    <span className="side-item-name">{d.name}</span>
                  </button>
                  {d.ejectable && (
                    <button
                      className="side-eject"
                      title={`弹出 ${d.name}`}
                      aria-label={`弹出 ${d.name}`}
                      onClick={(e) => { e.stopPropagation(); onEject(d) }}
                    >
                      <LogOut size={13} strokeWidth={2} />
                    </button>
                  )}
                </div>
              ))}
            </>
          )}
        </div>

        {/* 网络 */}
        <div className="side-group">
          <button className="side-group-title side-group-toggle" onClick={() => setNetOpen((v) => !v)}>
            {netOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            <Globe size={11} /> 网络
          </button>
          {netOpen && (
            <button className="side-item" onClick={() => onNavigate(THIS_PC)}>
              <Folder size={15} className="side-icon" /><span className="side-item-name">网络位置</span>
            </button>
          )}
        </div>

        {/* 废纸篓 */}
        <div className="side-group">
          <button className={`side-item ${path === L?.trash ? 'selected' : ''}`} onClick={() => L?.trash && onNavigate(L.trash)}>
            <Trash2 size={15} className="side-icon" /><span className="side-item-name">废纸篓</span>
          </button>
        </div>
      </div>
      <div className="sidebar-footer">
        <button className="finder-settings-btn" onClick={onOpenFinderSettings} title="替换访达 / 设置默认打开方式">
          <Settings2 size={13} strokeWidth={2} />
          <span>替换访达</span>
          <ChevronRight size={12} className="finder-settings-arrow" />
        </button>
      </div>
      <div
        className="sidebar-resizer"
        title="拖动调整侧边栏宽度"
        onMouseDown={onResizeStart}
      />
    </aside>
  )
}
