import { Fragment, useEffect, useMemo, useState } from 'react'
import type { FileEntry, ViewMode, SortKey } from '../types'
import FileIcon from './FileIcon'
import { formatBytes, formatDate, extMetaLabel, sortEntries } from '../utils'
import { setDraggingPaths, clearDraggingPaths, getDraggingPaths, writeDragData, isNebulaDrag, pathsFromDragData } from '../dragState'

/* 类型标签：.app 是 bundle 目录，但应显示"应用程序"而非"文件夹"，与访达一致。 */
function typeLabel(e: FileEntry): string {
  if (e.name.toLowerCase().endsWith('.app')) return '应用程序'
  return e.isDirectory ? '文件夹' : extMetaLabel(e.ext)
}

interface Props {
  entries: FileEntry[]
  view: ViewMode
  selected: Set<string>
  sortBy: SortKey
  sortAsc: boolean
  onSort: (s: SortKey) => void
  onOpen: (entry: FileEntry) => void
  onSelect: (entry: FileEntry, additive: boolean, range?: boolean, ordered?: string[]) => void
  onContextMenu: (e: React.MouseEvent, entry: FileEntry | null) => void
  onClearSelection: () => void
  query: string
  showExt: boolean
  onDropInto: (destDir: string, e: React.DragEvent) => void
  /** 递归搜索结果显示所在文件夹列 */
  showLocation?: boolean
  searching?: boolean
  searchLabel?: string
  /** 列宽（详细信息视图），逐列像素 */
  columnWidths?: Record<string, number>
  onColumnResize?: (key: string, width: number) => void
  /** 分组依据 */
  groupBy?: SortKey | null
  /** Ctrl+滚轮 图标缩放倍率 */
  zoom?: number
  /** 项目复选框（Windows「查看→显示→项目复选框」） */
  checkboxes?: boolean
  /** 键盘焦点项（方向键导航，显示虚线焦点框） */
  focusedPath?: string | null
}

function displayName(name: string, isDir: boolean, showExt: boolean): string {
  if (isDir || showExt) return name
  const i = name.lastIndexOf('.')
  return i > 0 ? name.slice(0, i) : name
}

/* Windows 11 八种视图的图标尺寸与网格宽度 */
const iconView: Partial<Record<ViewMode, { icon: number; col: number; thumb: number; cls: string }>> = {
  xlarge: { icon: 92, col: 168, thumb: 108, cls: 'v-xlarge' },
  large: { icon: 60, col: 116, thumb: 74, cls: 'v-large' },
  medium: { icon: 40, col: 96, thumb: 52, cls: 'v-medium' },
  small: { icon: 26, col: 82, thumb: 34, cls: 'v-small' },
}

export default function FileView({
  entries, view, selected, sortBy, sortAsc, onSort, onOpen, onSelect, onContextMenu, onClearSelection, query, showExt, onDropInto,
  showLocation = false, searching = false, searchLabel = '', groupBy = null, zoom = 1, checkboxes = false, focusedPath = null,
}: Props) {

  /* 项目复选框：点击只切换选中状态，不打开文件 */
  const CheckBox = ({ entry }: { entry: FileEntry }) => (
    <span
      className={`item-checkbox ${selected.has(entry.path) ? 'checked' : ''}`}
      onClick={(e) => { e.stopPropagation(); onSelect(entry, true) }}
      onDoubleClick={(e) => e.stopPropagation()}
      role="checkbox"
      aria-checked={selected.has(entry.path)}
    >
      {selected.has(entry.path) && <svg width="11" height="11" viewBox="0 0 16 16" fill="none"><path d="M3 8l3.2 3.2L13 4.5" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>}
    </span>
  )
  const [dropDir, setDropDir] = useState<string | null>(null)
  const [draggingSelf, setDraggingSelf] = useState(false)
  const [emptyDragOver, setEmptyDragOver] = useState(false)
  /* 详细信息列显隐（Windows 列头右键菜单）：名称列始终显示 */
  type ColKey = 'mtime' | 'type' | 'size'
  const [cols, setCols] = useState<Record<ColKey, boolean>>(() => {
    try { return { mtime: true, type: true, size: true, ...JSON.parse(localStorage.getItem('nebula-columns') || '{}') } }
    catch { return { mtime: true, type: true, size: true } }
  })
  const [colMenu, setColMenu] = useState<{ x: number; y: number } | null>(null)
  const toggleCol = (key: ColKey) => {
    setCols((prev) => {
      const next = { ...prev, [key]: !prev[key] }
      try { localStorage.setItem('nebula-columns', JSON.stringify(next)) } catch { /* ignore */ }
      return next
    })
  }
  useEffect(() => {
    if (!colMenu) return
    const close = () => setColMenu(null)
    window.addEventListener('click', close)
    return () => window.removeEventListener('click', close)
  }, [colMenu])
  /* 详细信息列宽：可拖动表头分隔条调整，持久化到 localStorage（Windows 行为） */
  const [colWidths, setColWidths] = useState<Record<string, number>>(() => {
    try { return JSON.parse(localStorage.getItem('nebula-col-widths') || '{}') } catch { return {} }
  })
  const startColResize = (e: React.MouseEvent, key: string) => {
    e.preventDefault(); e.stopPropagation()
    const th = (e.currentTarget as HTMLElement).parentElement as HTMLElement
    const startX = e.clientX
    const startW = th.getBoundingClientRect().width
    const onMove = (ev: MouseEvent) => {
      const next = Math.max(60, Math.min(600, startW + ev.clientX - startX))
      setColWidths((prev) => {
        const updated = { ...prev, [key]: next }
        try { localStorage.setItem('nebula-col-widths', JSON.stringify(updated)) } catch { /* ignore */ }
        return updated
      })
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
  }
  const colStyle = (key: string): React.CSSProperties => colWidths[key] ? { width: colWidths[key], minWidth: colWidths[key] } : {}


  // 选中/悬停会频繁触发渲染；排序结果只在目录内容或排序条件变化时重算
  const sorted = useMemo(() => sortEntries(entries, sortBy, sortAsc, query), [entries, sortBy, sortAsc, query])

  /* 拖拽起始：若拖的是已选中项则拖全部选中项，否则先选中当前项 */
  const onDragStart = (e: React.DragEvent, entry: FileEntry) => {
    let paths: string[]
    if (selected.has(entry.path)) {
      paths = [...selected]
    } else {
      onSelect(entry, false)
      paths = [entry.path]
    }
    setDraggingPaths(paths)
    writeDragData(e.dataTransfer, paths)
    setDraggingSelf(true)
  }
  const onDragEnd = () => {
    clearDraggingPaths()
    setDropDir(null)
    setDraggingSelf(false)
    setEmptyDragOver(false)
  }
  /* 文件夹作为放置目标 */
  const dropTargetProps = (entry: FileEntry) => entry.isDirectory ? {
    onDragOver: (e: React.DragEvent) => {
      if (!isNebulaDrag(e.dataTransfer)) return
      if (draggingPathsIncludeSelf(entry.path, e)) return
      e.preventDefault()
      e.stopPropagation()
      e.dataTransfer.dropEffect = 'move'
      setDropDir(entry.path)
    },
    onDragLeave: (e: React.DragEvent) => {
      e.stopPropagation()
      setDropDir((d) => d === entry.path ? null : d)
    },
    onDrop: (e: React.DragEvent) => {
      e.preventDefault()
      e.stopPropagation()
      setDropDir(null)
      onDropInto(entry.path, e)
    },
  } : {}

  if (sorted.length === 0) {
    return (
      <div
        className={`empty-folder ${emptyDragOver ? 'drop-active' : ''}`}
        onClick={onClearSelection}
        onContextMenu={(e) => onContextMenu(e, null)}
        onDragOver={(e) => {
          if (!isNebulaDrag(e.dataTransfer)) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'move'
          setEmptyDragOver(true)
        }}
        onDragLeave={() => setEmptyDragOver(false)}
        onDrop={(e) => { e.preventDefault(); setEmptyDragOver(false); onDropInto('__current__', e) }}
      >
        <div className="empty-illustration">◌</div>
        <div className="empty-title">{searching ? '正在搜索…' : (query || searchLabel) ? '没有匹配的文件' : '此文件夹为空'}</div>
        <div className="empty-sub">{searching ? `正在当前文件夹及子文件夹中查找「${searchLabel}」` : (query || searchLabel) ? '试试其他关键词，或检查搜索范围' : '在此处新建文件夹或拖入文件'}</div>
      </div>
    )
  }

  const itemEvents = (entry: FileEntry) => ({
    draggable: true,
    onDragStart: (e: React.DragEvent) => onDragStart(e, entry),
    onDragEnd,
    onClick: (e: React.MouseEvent) => { e.stopPropagation(); onSelect(entry, e.metaKey || e.ctrlKey, e.shiftKey, sorted.map((x) => x.path)) },
    onDoubleClick: () => onOpen(entry),
    // Windows 行为：右键已选中的项保持多选（可对多个文件批量操作）；未选中则先单选
    onContextMenu: (e: React.MouseEvent) => { e.stopPropagation(); if (!selected.has(entry.path)) onSelect(entry, false); onContextMenu(e, entry) },
    ...dropTargetProps(entry),
  })

  const cls = (entry: FileEntry, base: string) =>
    `${base} ${selected.has(entry.path) ? 'selected' : ''} ${focusedPath === entry.path ? 'kb-focused' : ''} ${dropDir === entry.path ? 'drop-target' : ''} ${draggingSelf && selected.has(entry.path) ? 'dragging' : ''}`

  /* 超大/大/中等/小图标：图标网格（尺寸受 Ctrl+滚轮缩放影响） */
  const cfg = iconView[view]
  if (cfg) {
    const iconSize = Math.round(cfg.icon * zoom)
    const thumbSize = Math.round(cfg.thumb * zoom)
    const colSize = Math.round(cfg.col * zoom)
    return (
      <div
        className="file-grid"
        style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${colSize}px, 1fr))` }}

        onClick={onClearSelection}
        onContextMenu={(e) => onContextMenu(e, null)}
        onDragOver={(e) => { if (isNebulaDrag(e.dataTransfer)) { e.preventDefault(); e.dataTransfer.dropEffect = 'move' } }}
        onDrop={(e) => { e.preventDefault(); setDropDir(null); onDropInto('__current__', e) }}
      >
                {sorted.map((entry) => (
          <button key={entry.path} data-nf-item={entry.path} className={`${cls(entry, 'grid-item')} ${cfg.cls}`} {...itemEvents(entry)}>
            {checkboxes && <CheckBox entry={entry} />}
            <div className="grid-thumb" style={{ width: thumbSize, height: thumbSize }}>
              <FileIcon entry={entry} size={iconSize} selected={selected.has(entry.path)} />
            </div>
            <div className="grid-name">{displayName(entry.name, entry.isDirectory, showExt)}</div>
            <div className="grid-meta">{entry.name.toLowerCase().endsWith('.app') ? '应用程序' : entry.isDirectory ? '文件夹' : formatBytes(entry.size)}</div>
          </button>
        ))}
      </div>
    )
  }

  /* 平铺：横向卡片，图标 + 名称/类型/大小 */
  if (view === 'tiles') {
    return (
      <div className="file-tiles" onClick={onClearSelection} onContextMenu={(e) => onContextMenu(e, null)}
        onDragOver={(e) => { if (isNebulaDrag(e.dataTransfer)) { e.preventDefault(); e.dataTransfer.dropEffect = 'move' } }}
        onDrop={(e) => { e.preventDefault(); setDropDir(null); onDropInto('__current__', e) }}>
                {sorted.map((entry) => (
          <button key={entry.path} data-nf-item={entry.path} className={cls(entry, 'tile-item')} {...itemEvents(entry)}>
            {checkboxes && <CheckBox entry={entry} />}
            <div className="tile-thumb"><FileIcon entry={entry} size={46} selected={selected.has(entry.path)} /></div>
            <div className="tile-info">
              <div className="tile-name">{displayName(entry.name, entry.isDirectory, showExt)}</div>
              <div className="tile-type">{typeLabel(entry)}</div>
              <div className="tile-size">{entry.isDirectory ? '—' : formatBytes(entry.size)}</div>
            </div>
          </button>
        ))}
      </div>
    )
  }

  /* 列表：紧凑单列/多列小图标 + 名称 */
  if (view === 'list') {
    return (
      <div className="file-listcompact-wrap" onClick={onClearSelection} onContextMenu={(e) => onContextMenu(e, null)}
        onDragOver={(e) => { if (isNebulaDrag(e.dataTransfer)) { e.preventDefault(); e.dataTransfer.dropEffect = 'move' } }}
        onDrop={(e) => { e.preventDefault(); setDropDir(null); onDropInto('__current__', e) }}>
                <div className="file-listcompact">
          {sorted.map((entry) => (
            <button key={entry.path} data-nf-item={entry.path} className={cls(entry, 'lc-item')} {...itemEvents(entry)}>
              {checkboxes && <CheckBox entry={entry} />}
              <FileIcon entry={entry} size={20} selected={selected.has(entry.path)} />
              <span className="lc-name">{displayName(entry.name, entry.isDirectory, showExt)}</span>
            </button>
          ))}
        </div>
      </div>
    )
  }

  /* 详细信息 / 内容：表格 */
  const isContent = view === 'content'
  /* Windows「分组依据」：按名称首字母/修改日期/类型/大小区间分组，插入分组标题行 */
  const groupValue = (e: FileEntry): string => {
    if (groupBy === 'name') {
      const c = e.name.trim().charAt(0).toUpperCase()
      return /[A-Z]/.test(c) ? c : /[\u4e00-\u9fa5]/.test(c) ? '中文' : /[0-9]/.test(c) ? '数字' : '其他'
    }
    if (groupBy === 'mtime') {
      const d = new Date(e.mtime)
      return `${d.getFullYear()}年${d.getMonth() + 1}月`
    }
    if (groupBy === 'type') return typeLabel(e)
    if (groupBy === 'size') {
      if (e.isDirectory) return '文件夹'
      const b = e.size
      if (b < 1024) return '小于 1 KB'
      if (b < 1024 * 1024) return '1 KB - 1 MB'
      if (b < 1024 * 1024 * 1024) return '1 MB - 1 GB'
      return '大于 1 GB'
    }
    return ''
  }
  let lastGroup = ''
  return (
    <div className="file-list-wrap" onClick={onClearSelection} onContextMenu={(e) => onContextMenu(e, null)}
      onDragOver={(e) => { if (isNebulaDrag(e.dataTransfer)) { e.preventDefault(); e.dataTransfer.dropEffect = 'move' } }}
      onDrop={(e) => { e.preventDefault(); setDropDir(null); onDropInto('__current__', e) }}>
            <table className={`file-list ${isContent ? 'content-list' : ''}`}>
        <thead onContextMenu={(e) => { e.preventDefault(); setColMenu({ x: e.clientX, y: e.clientY }) }}>
          <tr>
            <th className="col-name" style={colStyle('name')} onClick={() => onSort('name')}>名称 <span className={sortBy === 'name' ? 'sort-active' : ''}>{sortBy === 'name' ? (sortAsc ? '↑' : '↓') : ''}</span><span className="col-resizer" onMouseDown={(e) => startColResize(e, 'name')} /></th>
            {cols.mtime && <th className="col-date" style={colStyle('mtime')} onClick={() => onSort('mtime')}>修改日期 <span className={sortBy === 'mtime' ? 'sort-active' : ''}>{sortBy === 'mtime' ? (sortAsc ? '↑' : '↓') : ''}</span><span className="col-resizer" onMouseDown={(e) => startColResize(e, 'mtime')} /></th>}
            {cols.type && <th className="col-type" style={colStyle('type')} onClick={() => onSort('type')}>类型 <span className={sortBy === 'type' ? 'sort-active' : ''}>{sortBy === 'type' ? (sortAsc ? '↑' : '↓') : ''}</span><span className="col-resizer" onMouseDown={(e) => startColResize(e, 'type')} /></th>}
            {cols.size && <th className="col-size" style={colStyle('size')} onClick={() => onSort('size')}>大小 <span className={sortBy === 'size' ? 'sort-active' : ''}>{sortBy === 'size' ? (sortAsc ? '↑' : '↓') : ''}</span><span className="col-resizer" onMouseDown={(e) => startColResize(e, 'size')} /></th>}
            {showLocation && <th className="col-location" style={colStyle('location')}>位置<span className="col-resizer" onMouseDown={(e) => startColResize(e, 'location')} /></th>}
          </tr>
        </thead>
        {colMenu && (
          <div className="col-header-menu" style={{ left: colMenu.x, top: colMenu.y }} onClick={(e) => e.stopPropagation()}>
            <div className="ctx-group-head">选择详细信息列</div>
            {([['mtime', '修改日期'], ['type', '类型'], ['size', '大小']] as const).map(([k, label]) => (
              <button key={k} className="col-menu-item" onClick={() => toggleCol(k)}>
                <span className={`col-menu-check ${cols[k] ? 'on' : ''}`}>{cols[k] ? '✓' : ''}</span>{label}
              </button>
            ))}
          </div>
        )}
        <tbody>
          {sorted.map((entry) => {
            const ev = itemEvents(entry)
            const g = groupBy ? groupValue(entry) : ''
            const showGroup = !!groupBy && g !== lastGroup
            if (showGroup) lastGroup = g
            return (
              <Fragment key={entry.path}>
              {showGroup && (
                <tr className="group-header-row">
                  <td colSpan={1 + Number(cols.mtime) + Number(cols.type) + Number(cols.size) + Number(showLocation)}><span className="group-caret">⌄</span> {g}</td>
                </tr>
              )}
              <tr
                data-nf-item={entry.path}
                className={cls(entry, '')}
                draggable={ev.draggable}
                onDragStart={ev.onDragStart}
                onDragEnd={ev.onDragEnd}
                onDragOver={ev.onDragOver}
                onDragLeave={ev.onDragLeave}
                onDrop={ev.onDrop}
                onClick={ev.onClick}
                onDoubleClick={ev.onDoubleClick}
                onContextMenu={ev.onContextMenu}
              >
                <td className="col-name">
                  <span className="list-name-cell">
                    {checkboxes && <CheckBox entry={entry} />}
                    <FileIcon entry={entry} size={isContent ? 18 : 22} selected={selected.has(entry.path)} />
                    <span>{displayName(entry.name, entry.isDirectory, showExt)}</span>
                  </span>
                </td>
                {cols.mtime && <td className="col-date">{formatDate(entry.mtime)}</td>}
                {cols.type && <td className="col-type">{typeLabel(entry)}</td>}
                {cols.size && <td className="col-size">{entry.isDirectory ? '—' : formatBytes(entry.size)}</td>}
                {showLocation && <td className="col-location" title={(entry as any).parent || entry.path}>{(entry as any).parent || ''}</td>}
              </tr>
              </Fragment>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

/* 判断拖动的路径里是否已经包含目标文件夹自身（防止把文件夹拖进自己）。
 * 同窗口用模块变量；跨窗口时 dragover 阶段无法读路径内容，宽松放行，
 * 由 handleDrop 的 valid 过滤做最终兜底。 */
function draggingPathsIncludeSelf(destDir: string, e?: React.DragEvent): boolean {
  let paths = getDraggingPaths()
  if (!paths.length && e) paths = pathsFromDragData(e.dataTransfer)
  return paths.some((p) => p === destDir || destDir.startsWith(`${p}/`))
}
