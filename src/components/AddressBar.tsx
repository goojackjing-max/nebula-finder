import { useState } from 'react'
import { ChevronRight, HardDrive, Home, ChevronDown, Search, ArrowLeft, ArrowRight, ArrowUp, RotateCw } from 'lucide-react'
import type { Locations } from '../types'
import { THIS_PC } from '../types'
import { hasDragging } from '../dragState'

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
  canBack, canForward, canUp, onBack, onForward, onUp, onRefresh, onDropInto }: Props) {
  const [dropCrumb, setDropCrumb] = useState<string | null>(null)
  const crumbs: { label: string; path: string }[] = []
  if (path === THIS_PC) {
    crumbs.push({ label: '此电脑', path: THIS_PC })
  } else {
    crumbs.push({ label: '此电脑', path: THIS_PC })
    const normalized = path.replace(/\/+$/, '')
    // 废纸篓在 Windows/访达中是独立位置，面包屑直接显示「此电脑 › 废纸篓」，
    // 不暴露 ~/.Trash 的完整路径链
    if (locations?.trash && normalized === locations.trash.replace(/\/+$/, '')) {
      crumbs.push({ label: '废纸篓', path: path })
    } else {
      const parts = path.split('/').filter(Boolean)
      let acc = ''
      for (const part of parts) {
        acc += `/${part}`
        crumbs.push({ label: segmentLabel(acc, locations), path: acc })
      }
    }
  }

  const searchPlaceholder = path === THIS_PC ? '在此电脑中搜索' : '搜索当前文件夹'

  return (
    <div className="addressbar">
      {/* Windows 11：导航按钮在地址栏行 */}
      <div className="nav-group">
        <NavBtn label="后退 (⌘←)" onClick={onBack} disabled={!canBack}><ArrowLeft size={16} /></NavBtn>
        <NavBtn label="前进 (⌘→)" onClick={onForward} disabled={!canForward}><ArrowRight size={16} /></NavBtn>
        <NavBtn label="上一级 (⌘↑)" onClick={onUp} disabled={!canUp}><ArrowUp size={16} /></NavBtn>
        <NavBtn label="刷新 (⌘R)" onClick={onRefresh}><RotateCw size={14} /></NavBtn>
      </div>

      <div className="breadcrumb">
        {crumbs.map((c, i) => (
          <span className="crumb-wrap" key={c.path}>
            {i > 0 && <ChevronRight size={13} className="crumb-sep" />}
            <button
              className={`crumb ${i === crumbs.length - 1 ? 'current' : ''} ${dropCrumb === c.path ? 'drop-target' : ''}`}
              onClick={() => onNavigate(c.path)}
              title={c.path === THIS_PC ? undefined : c.path}
              onDragOver={(e) => {
                if (!hasDragging() || c.path === THIS_PC) return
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
        <ChevronDown size={12} className="crumb-more" />
      </div>

      <div className="address-search">
        <Search size={13} />
        <input
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder={searchPlaceholder}
          aria-label={searchPlaceholder}
        />
      </div>
    </div>
  )
}
