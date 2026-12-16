import { useEffect, useRef, useState } from 'react'
import { ChevronRight, HardDrive, Home, ChevronDown, Search, ArrowLeft, ArrowRight, ArrowUp, RotateCw, CornerDownLeft, Folder } from 'lucide-react'
import type { Locations } from '../types'
import { THIS_PC } from '../types'
import { isNebulaDrag } from '../dragState'

interface Props {
  path: string
  locations: Locations | null
  onNavigate: (path: string) => void
  query: string
  onQueryChange: (q: string) => void
  canBack: boolean
  canForward: boolean
  canUp: boolean
  onBack: () => void
  onForward: () => void
  onUp: () => void
  onRefresh: () => void
  onDropInto: (destDir: string, e: React.DragEvent) => void
  /* Ctrl+L / 点击空白进入地址输入模式 */
  addressEditing: boolean
  onAddressEditingChange: (v: boolean) => void
  pathHistory: string[]
  onInvalidPath: (msg: string) => void
  /** 当前标签的导航历史（后退/前进按钮右键显示） */
  history?: string[]
  histIdx?: number
  onGoHistory?: (idx: number) => void
  /** 搜索类型筛选 */
  searchTypeFilter?: string
  onSearchTypeFilter?: (v: string) => void
}

function segmentLabel(seg: string, locations: Locations | null): string {
  if (!locations) return seg
  const pairs: [string, string][] = [
    [locations.home, '主文件夹'],
    [locations.desktop, '桌面'],
    [locations.documents, '文稿'],
    [locations.downloads, '下载'],
    [locations.pictures, '图片'],
    [locations.music, '音乐'],
    [locations.videos, '视频'],
    [locations.trash, '废纸篓'],
    [locations.applications, '应用程序'],
  ]
  for (const [p, label] of pairs) if (seg === p) return label
  return seg.split('/').pop() || seg
}

function NavBtn({ label, onClick, disabled, children }: {
  label: string; onClick: () => void; disabled?: boolean; children: React.ReactNode
}) {
  return (
    <button className="nav-btn" title={label} onClick={onClick} disabled={disabled} aria-label={label}>
      {children}
    </button>
  )
}

export default function AddressBar({ path, locations, onNavigate, query, onQueryChange,
  canBack, canForward, canUp, onBack, onForward, onUp, onRefresh, onDropInto,
  addressEditing, onAddressEditingChange, pathHistory, onInvalidPath,
  history = [], histIdx = 0, onGoHistory,
  searchTypeFilter = 'all', onSearchTypeFilter }: Props) {
  const [dropCrumb, setDropCrumb] = useState<string | null>(null)
  const [input, setInput] = useState('')
  const [navHistoryOpen, setNavHistoryOpen] = useState<'back' | 'forward' | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!navHistoryOpen) return
    const close = () => setNavHistoryOpen(null)
    window.addEventListener('click', close)
    return () => window.removeEventListener('click', close)
  }, [navHistoryOpen])

  const setNavHistory = (which: 'back' | 'forward') => setNavHistoryOpen((v) => v === which ? null : which)

  /* 后退/前进历史子列表：back 显示当前索引之前的，forward 显示之后的 */
  const historyList = history
    .map((p, idx) => ({ p, idx }))
    .filter(({ idx }) => navHistoryOpen === 'back' ? idx < histIdx : idx > histIdx)
    .reverse()
    .slice(0, 12)

  // 进入编辑模式时填入当前路径并全选（Windows Ctrl+L 行为）
  useEffect(() => {
    if (addressEditing) {
      setInput(path === THIS_PC ? '' : path)
      setTimeout(() => { inputRef.current?.focus(); inputRef.current?.select() }, 0)
    }
  }, [addressEditing, path])

  const commitPath = () => {
    let target = input.trim()
    if (!target) { onAddressEditingChange(false); return }
    // 特殊位置别名
    const alias: Record<string, string> = {
      '此电脑': THIS_PC, '这台电脑': THIS_PC, '计算机': THIS_PC,
      '主文件夹': locations?.home || '', '废纸篓': locations?.trash || '',
      '下载': locations?.downloads || '', '桌面': locations?.desktop || '',
      '文稿': locations?.documents || '', '应用程序': locations?.applications || '',
    }
    if (alias[target]) target = alias[target]
    // ~ 展开为主文件夹
    if (target === '~') target = locations?.home || ''
    else if (target.startsWith('~/')) target = (locations?.home || '') + target.slice(1)
    // 相对路径：以当前目录为基准
    if (!target.startsWith('/') && target !== THIS_PC && !target.includes(':')) {
      const base = path === THIS_PC ? (locations?.home || '/') : path
      target = `${base.replace(/\/+$/, '')}/${target}`
    }
    // 去掉末尾斜杠
    target = target.replace(/(.+)\/$/, '$1')
    window.nebula.fs.exists(target).then((ok) => {
      if (ok) {
        onNavigate(target)
        onAddressEditingChange(false)
      } else {
        onInvalidPath(`找不到路径：${input.trim()}`)
      }
    }).catch(() => onInvalidPath(`无法访问路径：${input.trim()}`))
  }

  const crumbs: { label: string; path: string }[] = []
  if (path === THIS_PC) {
    crumbs.push({ label: '此电脑', path: THIS_PC })
  } else {
    crumbs.push({ label: '此电脑', path: THIS_PC })
    const normalized = path.replace(/\/+$/, '')
    // 废纸篓在 Windows/访达中是独立位置，面包屑直接显示「此电脑 › 废纸篓」
    if (locations?.trash && normalized === locations.trash.replace(/\/+$/, '')) {
      crumbs.push({ label: '废纸篓', path })
    } else {
      const parts = path.split('/').filter(Boolean)
      let acc = ''
      for (const part of parts) {
        acc += `/${part}`
        crumbs.push({ label: segmentLabel(acc, locations), path: acc })
      }
    }
  }

  const searchPlaceholder = path === THIS_PC ? '在此电脑中搜索' : '搜索当前文件夹及子文件夹'

  return (
    <div className="addressbar">
      {/* Windows 11：导航按钮在地址栏行；后退/前进右键显示历史记录 */}
      <div className="nav-group">
        <div className="nav-btn-wrap">
          <NavBtn label="后退 (⌘←) · 右键查看历史" onClick={onBack} disabled={!canBack}><ArrowLeft size={16} /></NavBtn>
          <button className="nav-history-caret" title="历史记录" disabled={!canBack} onClick={(e) => { e.stopPropagation(); setNavHistory('back') }}><ChevronDown size={9} /></button>
        </div>
        <div className="nav-btn-wrap">
          <NavBtn label="前进 (⌘→) · 右键查看历史" onClick={onForward} disabled={!canForward}><ArrowRight size={16} /></NavBtn>
          <button className="nav-history-caret" title="历史记录" disabled={!canForward} onClick={(e) => { e.stopPropagation(); setNavHistory('forward') }}><ChevronDown size={9} /></button>
        </div>
        <NavBtn label="上一级 (⌘↑)" onClick={onUp} disabled={!canUp}><ArrowUp size={16} /></NavBtn>
        <NavBtn label="刷新 (⌘R)" onClick={onRefresh}><RotateCw size={14} /></NavBtn>
        {navHistoryOpen && historyList.length > 0 && (
          <div className="nav-history-menu" onClick={(e) => e.stopPropagation()}>
            <div className="nav-history-head">{navHistoryOpen === 'back' ? '最近访问的位置' : '可前进到的位置'}</div>
            <div className="nav-history-scroll">
              {historyList.map(({ p, idx }) => (
                <button key={idx} onClick={() => { onGoHistory?.(idx); setNavHistoryOpen(null) }} title={p}>
                  <Folder size={14} /> <span>{segmentLabel(p, locations)}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {addressEditing ? (
        <div className="address-edit">
          <HardDrive size={14} className="addr-edit-icon" />
          <input
            ref={inputRef}
            className="address-input"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); commitPath() }
              else if (e.key === 'Escape') { onAddressEditingChange(false) }
            }}
            placeholder="输入文件夹路径"
            aria-label="地址"
            list="nebula-path-history"
          />
          <datalist id="nebula-path-history">
            {pathHistory.map((p) => <option key={p} value={p} />)}
          </datalist>
          <button className="addr-go" title="转到" onClick={commitPath}><CornerDownLeft size={14} /></button>
        </div>
      ) : (
        <div
          className="breadcrumb"
          title="点击此处输入路径 (⌘L)"
          onClick={(e) => { if (e.target === e.currentTarget) onAddressEditingChange(true) }}
          onDoubleClick={() => onAddressEditingChange(true)}
        >
          {crumbs.map((c, i) => (
            <span className="crumb-wrap" key={c.path}>
              {i > 0 && <ChevronRight size={13} className="crumb-sep" />}
              <button
                className={`crumb ${i === crumbs.length - 1 ? 'current' : ''} ${dropCrumb === c.path ? 'drop-target' : ''}`}
                onClick={() => onNavigate(c.path)}
                title={c.path === THIS_PC ? undefined : c.path}
                onDragOver={(e) => {
                  if (!isNebulaDrag(e.dataTransfer) || c.path === THIS_PC) return
                  e.preventDefault()
                  e.dataTransfer.dropEffect = 'move'
                  setDropCrumb(c.path)
                }}
                onDragLeave={() => setDropCrumb((d) => d === c.path ? null : d)}
                onDrop={(e) => {
                  if (c.path === THIS_PC) return
                  e.preventDefault()
                  e.stopPropagation()
                  setDropCrumb(null)
                  onDropInto(c.path, e)
                }}
              >
                {i === 0 ? <HardDrive size={14} /> : i === 1 && c.path === locations?.home ? <Home size={13} /> : null}
                {c.label}
              </button>
            </span>
          ))}
          <button className="crumb-edit" title="编辑地址 (⌘L)" onClick={() => onAddressEditingChange(true)}><ChevronDown size={12} /></button>
        </div>
      )}

      <div className="address-search">
        <Search size={13} />
        <input
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder={searchPlaceholder}
          aria-label={searchPlaceholder}
        />
        {query && (
          <select
            className="search-type-filter"
            value={searchTypeFilter}
            onChange={(e) => onSearchTypeFilter?.(e.target.value)}
            title="搜索类型筛选"
            aria-label="搜索类型筛选"
          >
            <option value="all">所有类型</option>
            <option value="folder">文件夹</option>
            <option value="document">文档</option>
            <option value="image">图片</option>
            <option value="video">视频</option>
            <option value="audio">音频</option>
            <option value="archive">压缩文件</option>
          </select>
        )}
      </div>
    </div>
  )
}
