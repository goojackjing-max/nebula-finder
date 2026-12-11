import { useState } from 'react'
import { Minus, Square, X, Search, Plus, ChevronDown } from 'lucide-react'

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
}

export default function TitleBar({
  tabs, activeId, maximized, query, onQueryChange, onSelectTab, onNewTab, onCloseTab, onMoveTab, onTabList,
}: Props) {
  const [focused, setFocused] = useState(false)
  const [dragId, setDragId] = useState<number | null>(null)
  const [overId, setOverId] = useState<number | null>(null)

  return (
    <div className="titlebar">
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

      <div className="tabstrip">
        {tabs.map((t) => (
          <div
            key={t.id}
            className={`tab ${t.id === activeId ? 'active' : ''} ${dragId === t.id ? 'dragging' : ''} ${overId === t.id ? 'drag-over' : ''}`}
            draggable
            onDragStart={(e) => {
              setDragId(t.id)
              e.dataTransfer.setData('text/nebula-tab', String(t.id))
              e.dataTransfer.effectAllowed = 'move'
            }}
            onDragEnd={() => { setDragId(null); setOverId(null) }}
            onDragOver={(e) => { if (dragId !== null && dragId !== t.id) { e.preventDefault(); setOverId(t.id) } }}
            onDragLeave={() => setOverId((v) => v === t.id ? null : v)}
            onDrop={(e) => {
              e.preventDefault()
              const from = dragId ?? Number(e.dataTransfer.getData('text/nebula-tab'))
              if (Number.isFinite(from) && from !== t.id) onMoveTab?.(from, t.id)
              setDragId(null); setOverId(null)
            }}
            onClick={() => onSelectTab(t.id)}
            onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); onCloseTab(t.id) } }}
            title={t.title}
          >
            <span className="tab-glyph">◈</span>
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
