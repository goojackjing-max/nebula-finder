import { useState, useRef } from 'react'
import { Minus, Square, X, Search, Plus, ChevronDown, Monitor, Trash2, Folder } from 'lucide-react'

/** 根据标签标题选择语义化图标，让标签更易辨识 */
function TabGlyph({ title }: { title: string }) {
  if (/此电脑|电脑|computer/i.test(title)) return <Monitor size={13} strokeWidth={2} />
  if (/废纸篓|回收站|trash/i.test(title)) return <Trash2 size={13} strokeWidth={2} />
  return <Folder size={13} strokeWidth={2} />
}

export interface TabInfo {
  id: number
  title: string
}

interface Props {
  tabs: TabInfo[]
  activeId: number
  maximized: boolean
  query: string
  onQueryChange: (q: string) => void
  onSelectTab: (id: number) => void
  onNewTab: () => void
  onCloseTab: (id: number) => void
  onMoveTab?: (fromId: number, toId: number) => void
  onTabList?: (anchor: HTMLElement) => void
  /** 将标签拖出标签栏后吸附为独立新窗口（Windows 11 行为），x/y 为鼠标释放的屏幕坐标 */
  onDetachTab?: (id: number, x: number, y: number) => void
}

export default function TitleBar({
  tabs, activeId, maximized, query, onQueryChange, onSelectTab, onNewTab, onCloseTab, onMoveTab, onTabList, onDetachTab,
}: Props) {
  const [focused, setFocused] = useState(false)
  const [dragId, setDragId] = useState<number | null>(null)
  const [overId, setOverId] = useState<number | null>(null)
  const [detachHint, setDetachHint] = useState(false)
  const stripRef = useRef<HTMLDivElement>(null)
  // x/y = 视口坐标（用于判断是否在标签栏内）；sx/sy = 屏幕坐标（用于新窗口定位）
  const lastPos = useRef<{ x: number; y: number; sx: number; sy: number } | null>(null)
  const didDrop = useRef(false)

  // 判断拖拽最后位置是否落在标签栏之外
  const isOutsideStrip = () => {
    const p = lastPos.current
    const strip = stripRef.current
    if (!p || !strip) return false
    const r = strip.getBoundingClientRect()
    const tol = 6
    return p.x < r.left - tol || p.x > r.right + tol || p.y < r.top - tol || p.y > r.bottom + tol
  }

  const resetDrag = () => {
    setDragId(null)
    setOverId(null)
    setDetachHint(false)
    lastPos.current = null
    didDrop.current = false
  }

  const handleDragEnd = (id: number) => {
    const pos = lastPos.current
    const shouldDetach = !didDrop.current && !!onDetachTab && isOutsideStrip()
    resetDrag()
    if (shouldDetach && pos) {
      // DragEvent 的 screenX/Y 在 macOS Chromium 上不可靠（常为 0），
      // 用 窗口屏幕原点 + 视口坐标 算出真实屏幕坐标。
      const screenX = (window.screenX || 0) + pos.x
      const screenY = (window.screenY || 0) + pos.y
      onDetachTab!(id, screenX, screenY)
    }
  }

  return (
    <div className={`titlebar ${detachHint ? 'detaching' : ''}`}>
      <div className="traffic-lights">
        <button className="traffic red" title="关闭" onClick={() => window.nebula.window.close()}>
          <X size={10} strokeWidth={2.6} />
        </button>
        <button className="traffic yellow" title="最小化" onClick={() => window.nebula.window.minimize()}>
          <Minus size={10} strokeWidth={2.6} />
        </button>
        <button className="traffic green" title="最大化" onClick={() => window.nebula.window.maximize()}>
          {maximized ? <Square size={8} strokeWidth={2.6} /> : <span className="zoom-glyph">⤢</span>}
        </button>
      </div>

      <div className="tabstrip" ref={stripRef}>
        {tabs.map((t) => (
          <div
            key={t.id}
            className={`tab ${t.id === activeId ? 'active' : ''} ${dragId === t.id ? 'dragging' : ''} ${overId === t.id ? 'drag-over' : ''}`}
            draggable
            onDragStart={(e) => {
              setDragId(t.id)
              lastPos.current = { x: e.clientX, y: e.clientY, sx: e.screenX, sy: e.screenY }
              didDrop.current = false
              e.dataTransfer.setData('text/nebula-tab', String(t.id))
              e.dataTransfer.effectAllowed = 'move'
            }}
            onDrag={(e) => {
              if (e.screenX || e.screenY) {
                lastPos.current = { x: e.clientX, y: e.clientY, sx: e.screenX, sy: e.screenY }
                setDetachHint(isOutsideStrip())
              }
            }}
            onDragEnd={() => handleDragEnd(t.id)}
            onDragOver={(e) => { if (dragId !== null && dragId !== t.id) { e.preventDefault(); setOverId(t.id) } }}
            onDragLeave={() => setOverId((v) => v === t.id ? null : v)}
            onDrop={(e) => {
              e.preventDefault()
              didDrop.current = true
              const from = dragId ?? Number(e.dataTransfer.getData('text/nebula-tab'))
              if (Number.isFinite(from) && from !== t.id) onMoveTab?.(from, t.id)
              setDragId(null); setOverId(null); setDetachHint(false)
            }}
            onClick={() => onSelectTab(t.id)}
            onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); onCloseTab(t.id) } }}
            title={t.title}
          >
            <span className="tab-glyph"><TabGlyph title={t.title} /></span>
            <span className="tab-label">{t.title}</span>
            <button
              className="tab-close"
              title="关闭标签页"
              onClick={(e) => { e.stopPropagation(); onCloseTab(t.id) }}
            >
              <X size={11} strokeWidth={2.2} />
            </button>
          </div>
        ))}
        <button className="tab-new" title="新建标签页 (⌘T)" onClick={onNewTab}>
          <Plus size={13} strokeWidth={2.2} />
        </button>
        {onTabList && (
          <button className="tab-list-btn" title="标签页列表" onClick={(e) => onTabList(e.currentTarget)}>
            <ChevronDown size={12} />
          </button>
        )}
      </div>

      {detachHint && <div className="detach-hint">松开以在新窗口中打开</div>}

      <div className={`titlebar-search ${focused ? 'focused' : ''}`}>
        <Search size={13} />
        <input
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholder="搜索"
          aria-label="搜索"
        />
        {query && <button className="search-clear" onClick={() => onQueryChange('')}>×</button>}
      </div>
    </div>
  )
}
