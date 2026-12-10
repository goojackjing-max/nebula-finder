import { HardDrive, CheckCircle2, LayoutGrid, List } from 'lucide-react'
import type { DriveInfo, FileEntry, ViewMode } from '../types'
import { formatBytes } from '../utils'

interface Props {
  entries: FileEntry[]
  selected: Set<string>
  currentDrive: DriveInfo | null
  allDrives: DriveInfo[]
  isThisPc: boolean
  view: ViewMode
  onViewChange: (v: ViewMode) => void
}

export default function StatusBar({ entries, selected, currentDrive, allDrives, isThisPc, view, onViewChange }: Props) {
  const itemCount = isThisPc ? 0 : entries.length
  const selectedEntries = entries.filter((e) => selected.has(e.path))
  const selSize = selectedEntries.reduce((s, e) => s + e.size, 0)
  const totalCapacity = allDrives.reduce((s, d) => s + d.total, 0)
  const isList = view === 'list'
  const isGrid = ['xlarge', 'large', 'medium', 'small', 'tiles'].includes(view)

  return (
    <div className="statusbar">
      <span className="status-left">
        {isThisPc ? (
          <>{allDrives.length > 0 ? `${allDrives.length} 个驱动器 · 共 ${formatBytes(totalCapacity)} 容量` : '正在读取磁盘…'}</>
        ) : (
          <>{itemCount} 个项目{selected.size > 0 && ` · 已选择 ${selected.size} 项 (${formatBytes(selSize)})`}</>
        )}
      </span>
      <span className="status-right">
        {currentDrive && (
          <span className="status-drive">
            <HardDrive size={12} />
            {currentDrive.name}: {formatBytes(currentDrive.free, 0)} 可用
          </span>
        )}
        <span className="status-ok"><CheckCircle2 size={12} /> 就绪</span>
        <span className="status-view-switch" title="切换视图">
          <button className={isList ? 'on' : ''} title="列表" onClick={() => onViewChange('list')}><List size={13} /></button>
          <button className={isGrid ? 'on' : ''} title="大图标" onClick={() => onViewChange('large')}><LayoutGrid size={13} /></button>
        </span>
      </span>
    </div>
  )
}
