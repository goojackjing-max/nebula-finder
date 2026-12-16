import { useState } from 'react'
import { Settings2, X, Check } from 'lucide-react'
import type { ViewMode, ToastState } from '../types'

interface Props {
  open: boolean
  onClose: () => void
  onToast: (message: string, kind?: ToastState['kind']) => void
  showHidden: boolean
  showExt: boolean
  itemCheckboxes: boolean
  sidebarOpen: boolean
  view: ViewMode
  downloadWatch: boolean
  onToggleHidden: () => void
  onToggleExt: () => void
  onToggleItemCheckboxes: () => void
  onToggleSidebar: () => void
  onToggleDownloadWatch: () => void
  onViewChange: (v: ViewMode) => void
}

type Tab = 'general' | 'view' | 'search'

const viewLabels: Record<ViewMode, string> = {
  xlarge: '超大图标', large: '大图标', medium: '中等图标', small: '小图标',
  list: '列表', details: '详细信息', tiles: '平铺', content: '内容',
}

/* Windows 风格「文件夹选项」：集中管理显示开关与默认视图 */
export default function FolderOptions({
  open, onClose, onToast, showHidden, showExt, itemCheckboxes, sidebarOpen, view, downloadWatch,
  onToggleHidden, onToggleExt, onToggleItemCheckboxes, onToggleSidebar, onToggleDownloadWatch, onViewChange,
}: Props) {
  const [tab, setTab] = useState<Tab>('view')
  if (!open) return null

  const CheckRow = ({ label, checked, onChange }: { label: string; checked: boolean; onChange: () => void }) => (
    <button className="opt-check-row" onClick={onChange}>
      <span className={`chk-box ${checked ? 'on' : ''}`}>{checked && <Check size={12} strokeWidth={3} />}</span>
      <span>{label}</span>
    </button>
  )

  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="modal options-modal" onKeyDown={(e) => { if (e.key === 'Escape') onClose() }}>
        <div className="modal-head">
          <span className="modal-icon about"><Settings2 size={17} /></span>
          <strong>文件夹选项</strong>
          <button className="modal-close" onClick={onClose} aria-label="关闭"><X size={16} /></button>
        </div>
        <div className="opt-tabs">
          <button className={tab === 'general' ? 'on' : ''} onClick={() => setTab('general')}>常规</button>
          <button className={tab === 'view' ? 'on' : ''} onClick={() => setTab('view')}>查看</button>
          <button className={tab === 'search' ? 'on' : ''} onClick={() => setTab('search')}>搜索</button>
        </div>
        <div className="modal-body opt-body">
          {tab === 'general' && (
            <div className="opt-section">
              <div className="opt-group-title">浏览文件夹</div>
              <label className="opt-radio-row">
                <input type="radio" name="browsemode" checked readOnly />
                <span>在同一窗口中打开每个文件夹（使用标签页）</span>
              </label>
              <p className="opt-hint">星云文件使用标签页在同一窗口浏览多个文件夹，可用 Ctrl/⌘+T 新建标签页、Ctrl/⌘+N 新建窗口。</p>
              <div className="opt-group-title" style={{ marginTop: 16 }}>下载完成后</div>
              <CheckRow label="下载完成后自动打开下载文件夹并定位新文件" checked={downloadWatch} onChange={onToggleDownloadWatch} />
              <p className="opt-hint">开启后，从浏览器下载的文件一落盘，星云文件就会自动切到详细信息视图、打开「下载」文件夹并选中新文件。macOS 不允许第三方接管 Chrome 的「在 Finder 中显示」按钮，此功能用下载目录感知实现同等效果。</p>
            </div>
          )}
          {tab === 'view' && (
            <div className="opt-section">
              <div className="opt-group-title">高级设置</div>
              <div className="opt-scroll">
                <CheckRow label="显示隐藏的文件、文件夹和驱动器" checked={showHidden} onChange={onToggleHidden} />
                <CheckRow label="隐藏已知文件类型的扩展名（取消勾选即显示）" checked={!showExt} onChange={onToggleExt} />
                <CheckRow label="使用复选框选择项目" checked={itemCheckboxes} onChange={onToggleItemCheckboxes} />
                <CheckRow label="显示导航栏（侧边栏）" checked={sidebarOpen} onChange={onToggleSidebar} />
              </div>
              <div className="opt-group-title" style={{ marginTop: 16 }}>默认视图</div>
              <div className="opt-view-grid">
                {(Object.keys(viewLabels) as ViewMode[]).map((v) => (
                  <button key={v} className={`opt-view-btn ${view === v ? 'on' : ''}`} onClick={() => { onViewChange(v); }}>
                    {viewLabels[v]}
                  </button>
                ))}
              </div>
            </div>
          )}
          {tab === 'search' && (
            <div className="opt-section">
              <div className="opt-group-title">搜索方式</div>
              <label className="opt-radio-row">
                <input type="radio" checked readOnly />
                <span>搜索当前文件夹及其所有子文件夹</span>
              </label>
              <p className="opt-hint">在右上角搜索框输入关键词，星云文件会递归搜索当前文件夹及所有子文件夹，并在「位置」列显示结果所在目录。搜索不区分大小写。</p>
            </div>
          )}
        </div>
        <div className="modal-foot">
          <button className="btn primary" onClick={() => { onToast('文件夹选项已应用', 'success'); onClose() }}>确定</button>
        </div>
      </div>
    </div>
  )
}
