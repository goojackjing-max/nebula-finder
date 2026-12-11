import { useEffect, useRef, useState } from 'react'
import {
  FolderPlus, Scissors, Copy, Clipboard, Pencil, Share2, Trash2,
  ArrowDownUp, ChevronDown, ChevronRight, FileText, FileCode2, Check,
  LayoutGrid, List, MoreHorizontal, PanelRight, PanelBottom, CheckCheck, Info, Star,
  Grid2x2, Grid3x3, Rows3, AlignJustify, StretchHorizontal, Table2, SlidersHorizontal,
} from 'lucide-react'
import type { ViewMode, SortKey } from '../types'
import { NEW_FILE_TYPES, NEW_FILE_GROUPS } from '../newFileTypes'

interface Props {
  hasSelection: boolean
  canPaste: boolean
  view: ViewMode
  sortBy: SortKey
  sortAsc: boolean
  sidebarOpen: boolean
  showHidden: boolean
  showExt: boolean
  itemCheckboxes: boolean
  detailsPane: boolean
  previewPane: boolean
  onNewFolder: () => void
  onNewFile: (kind: string) => void
  onCut: () => void
  onCopy: () => void
  onPaste: () => void
  onRename: () => void
  onShare: () => void
  onDelete: () => void
  onSelectAll: () => void
  onViewChange: (v: ViewMode) => void
  onSortChange: (s: SortKey) => void
  onSortDirection: (asc: boolean) => void
  onToggleSidebar: () => void
  onToggleHidden: () => void
  onToggleExt: () => void
  onToggleItemCheckboxes: () => void
  onToggleDetailsPane: () => void
  onTogglePreviewPane: () => void
  onAbout: () => void
  onFavorite: () => void
  onOpenOptions: () => void
}

/* Windows 11 命令栏按钮：图标 + 文字 */
function CmdBtn({ label, icon: Icon, onClick, disabled, danger }: {
  label: string; icon: any; onClick: () => void; disabled?: boolean; danger?: boolean
}) {
  return (
    <button className={`cmd-btn ${danger ? 'danger' : ''}`} title={label} onClick={onClick} disabled={disabled}>
      <Icon size={16} strokeWidth={1.9} />
      <span>{label}</span>
    </button>
  )
}

const sortLabels: Record<SortKey, string> = { name: '名称', mtime: '修改日期', type: '类型', size: '大小' }

/* Windows 11 八种视图定义 */
const viewModes: { key: ViewMode; label: string; icon: any }[] = [
  { key: 'xlarge', label: '超大图标', icon: Grid3x3 },
  { key: 'large', label: '大图标', icon: LayoutGrid },
  { key: 'medium', label: '中等图标', icon: Grid2x2 },
  { key: 'small', label: '小图标', icon: Grid2x2 },
  { key: 'list', label: '列表', icon: List },
  { key: 'details', label: '详细信息', icon: Rows3 },
  { key: 'tiles', label: '平铺', icon: StretchHorizontal },
  { key: 'content', label: '内容', icon: AlignJustify },
]

export default function Toolbar(p: Props) {
  const [newOpen, setNewOpen] = useState(false)
  const [sortOpen, setSortOpen] = useState(false)
  const [viewOpen, setViewOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [showSub, setShowSub] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)

  const closeAll = () => { setNewOpen(false); setSortOpen(false); setViewOpen(false); setMoreOpen(false); setShowSub(false) }

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) closeAll()
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [])

  const toggle = (which: 'new' | 'sort' | 'view' | 'more') => {
    const setters = { new: setNewOpen, sort: setSortOpen, view: setViewOpen, more: setMoreOpen }
    const states = { new: newOpen, sort: sortOpen, view: viewOpen, more: moreOpen }
    const next = !states[which]
    closeAll()
    setters[which](next)
  }

  const CurrentViewIcon = viewModes.find((v) => v.key === p.view)?.icon || LayoutGrid

  /* 复选项行（复选框方块 + 文字），用于"显示"子菜单 */
  const checkItem = (label: string, checked: boolean, onToggle: () => void) => (
    <button className="ctx-sub-item" onClick={() => { onToggle(); closeAll() }}>
      <span className="chk-box">{checked && <Check size={12} strokeWidth={3} />}</span>
      <span>{label}</span>
    </button>
  )

  return (
    <div className="toolbar" ref={menuRef}>
      {/* 新建（主按钮 + 下拉） */}
      <div className="split-btn">
        <button className="new-main" onClick={p.onNewFolder} title="新建文件夹 (⇧⌘N)">
          <FolderPlus size={17} strokeWidth={2} />
          <span>新建</span>
        </button>
        <button className="new-arrow" onClick={() => toggle('new')} title="更多新建选项">
          <ChevronDown size={14} />
        </button>
        {newOpen && (
          <div className="tb-dropdown new-dropdown new-dropdown-full">
            <button onClick={() => { p.onNewFolder(); closeAll() }}><FolderPlus size={15} /> 文件夹</button>
            <div className="tb-sep" />
            <div className="new-type-scroll">
              {NEW_FILE_GROUPS.map((group) => (
                <div key={group} className="new-type-group">
                  <div className="new-type-head">{group}</div>
                  {NEW_FILE_TYPES.filter((t) => t.group === group).map((t) => {
                    const Icon = t.icon
                    return (
                      <button key={t.kind} onClick={() => { p.onNewFile(t.kind); closeAll() }}>
                        <Icon size={15} /> {t.label} {t.ext && <em>{t.ext}</em>}
                      </button>
                    )
                  })}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <span className="tsep" />

      {/* 编辑命令组：剪切 复制 粘贴 重命名 共享 删除 */}
      <div className="cmd-group">
        <CmdBtn label="剪切" icon={Scissors} onClick={p.onCut} disabled={!p.hasSelection} />
        <CmdBtn label="复制" icon={Copy} onClick={p.onCopy} disabled={!p.hasSelection} />
        <CmdBtn label="粘贴" icon={Clipboard} onClick={p.onPaste} disabled={!p.canPaste} />
        <CmdBtn label="重命名" icon={Pencil} onClick={p.onRename} disabled={!p.hasSelection} />
        <CmdBtn label="共享" icon={Share2} onClick={p.onShare} disabled={!p.hasSelection} />
        <CmdBtn label="删除" icon={Trash2} onClick={p.onDelete} disabled={!p.hasSelection} danger />
      </div>

      <span className="tsep" />

      {/* 排序 */}
      <div className="sort-wrap">
        <button className={`cmd-btn drop-trigger ${sortOpen ? 'open' : ''}`} onClick={() => toggle('sort')} title="排序方式">
          <ArrowDownUp size={16} strokeWidth={1.9} />
          <span>排序</span>
          <ChevronDown size={12} className="sort-caret" />
        </button>
        {sortOpen && (
          <div className="tb-dropdown sort-dropdown">
            <div className="drop-group-label">排序依据</div>
            {(Object.keys(sortLabels) as SortKey[]).map((k) => (
              <button key={k} className={`drop-item ${p.sortBy === k ? 'checked' : ''}`} onClick={() => { p.onSortChange(k); closeAll() }}>
                <span>{sortLabels[k]}</span>{p.sortBy === k && <Check size={14} />}
              </button>
            ))}
            <div className="drop-sep" />
            <div className="drop-group-label">排序顺序</div>
            <button className={`drop-item ${p.sortAsc ? 'checked' : ''}`} onClick={() => { p.onSortDirection(true); closeAll() }}>
              <span>升序</span>{p.sortAsc && <Check size={14} />}
            </button>
            <button className={`drop-item ${!p.sortAsc ? 'checked' : ''}`} onClick={() => { p.onSortDirection(false); closeAll() }}>
              <span>降序</span>{!p.sortAsc && <Check size={14} />}
            </button>
          </div>
        )}
      </div>

      {/* 查看：Windows 11 完整结构 */}
      <div className="sort-wrap">
        <button className={`cmd-btn drop-trigger ${viewOpen ? 'open' : ''}`} onClick={() => toggle('view')} title="查看方式">
          <CurrentViewIcon size={16} strokeWidth={1.9} />
          <span>查看</span>
          <ChevronDown size={12} className="sort-caret" />
        </button>
        {viewOpen && (
          <div className="tb-dropdown sort-dropdown view-dropdown">
            {/* 布局：八种视图，单选圆点 */}
            {viewModes.map((v) => {
              const Icon = v.icon
              return (
                <button key={v.key} className="drop-item view-radio" onClick={() => { p.onViewChange(v.key); closeAll() }}>
                  <span className="view-radio-label"><Icon size={16} className="inline-ico" /> {v.label}</span>
                  <span className={`radio-dot ${p.view === v.key ? 'on' : ''}`} />
                </button>
              )
            })}
            <div className="drop-sep" />
            {/* 详细信息窗格 / 预览窗格 */}
            <button className="drop-item view-radio" onClick={() => { p.onToggleDetailsPane(); closeAll() }}>
              <span className="view-radio-label"><PanelBottom size={16} className="inline-ico" /> 详细信息窗格</span>
              <span className={`radio-dot ${p.detailsPane ? 'on' : ''}`} />
            </button>
            <button className="drop-item view-radio" onClick={() => { p.onTogglePreviewPane(); closeAll() }}>
              <span className="view-radio-label"><PanelRight size={16} className="inline-ico" /> 预览窗格</span>
              <span className={`radio-dot ${p.previewPane ? 'on' : ''}`} />
            </button>
            <div className="drop-sep" />
            {/* 显示：子菜单 */}
            <div
              className="drop-item view-submenu-trigger"
              onMouseEnter={() => setShowSub(true)}
              onClick={() => setShowSub((v) => !v)}
            >
              <span className="view-radio-label">显示</span>
              <ChevronRight size={14} className="submenu-arrow" />
              {showSub && (
                <div className="tb-submenu">
                  {checkItem('导航栏', p.sidebarOpen, p.onToggleSidebar)}
                  {checkItem('文件扩展名', p.showExt, p.onToggleExt)}
                  {checkItem('隐藏的项目', p.showHidden, p.onToggleHidden)}
                  {checkItem('项目复选框', p.itemCheckboxes, p.onToggleItemCheckboxes)}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* 更多 ... */}
      <div className="sort-wrap">
        <button className={`cmd-btn icon-only drop-trigger ${moreOpen ? 'open' : ''}`} onClick={() => toggle('more')} title="更多选项">
          <MoreHorizontal size={18} strokeWidth={2} />
        </button>
        {moreOpen && (
          <div className="tb-dropdown sort-dropdown">
            <button onClick={() => { p.onSelectAll(); closeAll() }}><CheckCheck size={15} /> 全选 <em>⌘A</em></button>
            <button onClick={() => { p.onFavorite(); closeAll() }}><Star size={15} /> 添加到收藏夹</button>
            <button onClick={() => { p.onToggleSidebar(); closeAll() }}><PanelRight size={15} /> {p.sidebarOpen ? '隐藏' : '显示'}导航栏</button>
            <div className="drop-sep" />
            <button onClick={() => { p.onOpenOptions(); closeAll() }}><SlidersHorizontal size={15} /> 文件夹选项</button>
            <button onClick={() => { p.onAbout(); closeAll() }}><Info size={15} /> 关于星云文件</button>
          </div>
        )}
      </div>

      <span className="flex-spacer" />

      {/* 右侧预览 */}
      <button className={`cmd-btn preview-btn ${p.previewPane ? 'active' : ''}`} onClick={p.onTogglePreviewPane} title="预览窗格">
        <PanelRight size={16} strokeWidth={1.9} />
        <span>预览</span>
      </button>
    </div>
  )
}
