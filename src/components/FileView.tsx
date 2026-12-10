import { useState } from 'react'
import type { FileEntry, ViewMode, SortKey } from '../types'
import FileIcon from './FileIcon'
import { formatBytes, formatDate, extMetaLabel } from '../utils'
import { hasDragging, setDraggingPaths, clearDraggingPaths, getDraggingPaths } from '../dragState'

interface Props {
  entries: FileEntry[]
  view: ViewMode
  selected: Set<string>
  sortBy: SortKey
  sortAsc: boolean
  onSort: (s: SortKey) => void
  onOpen: (entry: FileEntry) => void
  onSelect: (entry: FileEntry, additive: boolean, range?: boolean) => void
  onContextMenu: (e: React.MouseEvent, entry: FileEntry | null) => void
  onClearSelection: () => void
  query: string
  showExt: boolean
  onDropInto: (destDir: string, e: React.DragEvent) => void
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
}: Props) {
  const [dropDir, setDropDir] = useState<string | null>(null)
  const [draggingSelf, setDraggingSelf] = useState(false)
  const [emptyDragOver, setEmptyDragOver] = useState(false)

  const filtered = query.trim()
    ? entries.filter((e) => e.name.toLowerCase().includes(query.trim().toLowerCase()))
    : entries

  const sorted = [...filtered].sort((a, b) => {
    let r = 0
    if (sortBy === 'name') r = a.name.localeCompare(b.name, 'zh-CN', { numeric: true })
    else if (sortBy === 'size') r = a.size - b.size
    else if (sortBy === 'type') r = extMetaLabel(a.ext).localeCompare(extMetaLabel(b.ext), 'zh-CN')
    else r = a.mtime - b.mtime
    if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1
    return sortAsc ? r : -r
  })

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
    e.dataTransfer.effectAllowed = 'copyMove'
    e.dataTransfer.setData('text/uri-list', paths.map((p) => `file://${p}`).join('\r\n'))
    e.dataTransfer.setData('text/plain', paths.join('\n'))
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
      if (!hasDragging()) return
      if (draggingPathsIncludeSelf(entry.path)) return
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
          if (!hasDragging()) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'move'
          setEmptyDragOver(true)
        }}
        onDragLeave={() => setEmptyDragOver(false)}
        onDrop={(e) => { e.preventDefault(); setEmptyDragOver(false); onDropInto('__current__', e) }}
      >
        <div className="empty-illustration">◌</div>
        <div className="empty-title">{query ? '没有匹配的文件' : '此文件夹为空'}</div>
        <div className="empty-sub">{query ? '试试其他关键词' : '在此处新建文件夹或拖入文件'}</div>
      </div>
    )
  }

  const itemEvents = (entry: FileEntry) => ({
    draggable: true,
    onDragStart: (e: React.DragEvent) => onDragStart(e, entry),
    onDragEnd,
    onClick: (e: React.MouseEvent) => { e.stopPropagation(); onSelect(entry, e.metaKey || e.ctrlKey, e.shiftKey) },
    onDoubleClick: () => onOpen(entry),
    onContextMenu: (e: React.MouseEvent) => { e.stopPropagation(); onSelect(entry, false); onContextMenu(e, entry) },
    ...dropTargetProps(entry),
  })

  const cls = (entry: FileEntry, base: string) =>
    `${base} ${selected.has(entry.path) ? 'selected' : ''} ${dropDir === entry.path ? 'drop-target' : ''} ${draggingSelf && selected.has(entry.path) ? 'dragging' : ''}`

  /* 超大/大/中等/小图标：图标网格 */
  const cfg = iconView[view]
  if (cfg) {
    return (
      <div
        className="file-grid"
        style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${cfg.col}px, 1fr))` }}
        onClick={onClearSelection}
        onContextMenu={(e) => onContextMenu(e, null)}
        onDragOver={(e) => { if (hasDragging()) { e.preventDefault(); e.dataTransfer.dropEffect = 'move' } }}
        onDrop={(e) => { e.preventDefault(); setDropDir(null); onDropInto('__current__', e) }}
      >
        {sorted.map((entry) => (
          <button key={entry.path} className={`${cls(entry, 'grid-item')} ${cfg.cls}`} {...itemEvents(entry)}>
            <div className="grid-thumb" style={{ width: cfg.thumb, height: cfg.thumb }}>
              <FileIcon entry={entry} size={cfg.icon} selected={selected.has(entry.path)} />
            </div>
            <div className="grid-name">{displayName(entry.name, entry.isDirectory, showExt)}</div>
            <div className="grid-meta">{entry.isDirectory ? '文件夹' : formatBytes(entry.size)}</div>
          </button>
        ))}
      </div>
    )
  }

  /* 平铺：横向卡片，图标 + 名称/类型/大小 */
  if (view === 'tiles') {
    return (
      <div className="file-tiles" onClick={onClearSelection} onContextMenu={(e) => onContextMenu(e, null)}
        onDragOver={(e) => { if (hasDragging()) { e.preventDefault(); e.dataTransfer.dropEffect = 'move' } }}
        onDrop={(e) => { e.preventDefault(); setDropDir(null); onDropInto('__current__', e) }}>
        {sorted.map((entry) => (
          <button key={entry.path} className={cls(entry, 'tile-item')} {...itemEvents(entry)}>
            <div className="tile-thumb"><FileIcon entry={entry} size={46} selected={selected.has(entry.path)} /></div>
            <div className="tile-info">
              <div className="tile-name">{displayName(entry.name, entry.isDirectory, showExt)}</div>
              <div className="tile-type">{entry.isDirectory ? '文件夹' : extMetaLabel(entry.ext)}</div>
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
        onDragOver={(e) => { if (hasDragging()) { e.preventDefault(); e.dataTransfer.dropEffect = 'move' } }}
        onDrop={(e) => { e.preventDefault(); setDropDir(null); onDropInto('__current__', e) }}>
        <div className="file-listcompact">
          {sorted.map((entry) => (
            <button key={entry.path} className={cls(entry, 'lc-item')} {...itemEvents(entry)}>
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
  return (
    <div className="file-list-wrap" onClick={onClearSelection} onContextMenu={(e) => onContextMenu(e, null)}
      onDragOver={(e) => { if (hasDragging()) { e.preventDefault(); e.dataTransfer.dropEffect = 'move' } }}
      onDrop={(e) => { e.preventDefault(); setDropDir(null); onDropInto('__current__', e) }}>
      <table className={`file-list ${isContent ? 'content-list' : ''}`}>
        <thead>
          <tr>
            <th className="col-name" onClick={() => onSort('name')}>名称 <span className={sortBy === 'name' ? 'sort-active' : ''}>{sortBy === 'name' ? (sortAsc ? '↑' : '↓') : ''}</span></th>
            <th className="col-date" onClick={() => onSort('mtime')}>修改日期 <span className={sortBy === 'mtime' ? 'sort-active' : ''}>{sortBy === 'mtime' ? (sortAsc ? '↑' : '↓') : ''}</span></th>
            <th className="col-type" onClick={() => onSort('type')}>类型 <span className={sortBy === 'type' ? 'sort-active' : ''}>{sortBy === 'type' ? (sortAsc ? '↑' : '↓') : ''}</span></th>
            <th className="col-size" onClick={() => onSort('size')}>大小 <span className={sortBy === 'size' ? 'sort-active' : ''}>{sortBy === 'size' ? (sortAsc ? '↑' : '↓') : ''}</span></th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((entry) => {
            const ev = itemEvents(entry)
            return (
              <tr
                key={entry.path}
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
                    <FileIcon entry={entry} size={isContent ? 18 : 22} selected={selected.has(entry.path)} />
                    <span>{displayName(entry.name, entry.isDirectory, showExt)}</span>
                  </span>
                </td>
                <td className="col-date">{formatDate(entry.mtime)}</td>
                <td className="col-type">{entry.isDirectory ? '文件夹' : extMetaLabel(entry.ext)}</td>
                <td className="col-size">{entry.isDirectory ? '—' : formatBytes(entry.size)}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

/* 判断拖动的路径里是否已经包含目标文件夹自身（防止把文件夹拖进自己） */
function draggingPathsIncludeSelf(destDir: string): boolean {
  return getDraggingPaths().some((p) => p === destDir || destDir.startsWith(`${p}/`))
}
