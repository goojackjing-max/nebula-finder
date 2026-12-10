import { useState } from 'react'
import { Minus, Square, X, Search, Plus } from 'lucide-react'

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
}

export default function TitleBar({
  tabs, activeId, maximized, query, onQueryChange, onSelectTab, onNewTab, onCloseTab,
}: Props) {
  const [focused, setFocused] = useState(false)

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
            className={`tab ${t.id === activeId ? 'active' : ''}`}
            onClick={() => onSelectTab(t.id)}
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
