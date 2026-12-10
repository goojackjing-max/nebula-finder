import { HardDrive, Server, Cloud, LogOut } from 'lucide-react'
import type { DriveInfo } from '../types'
import { formatBytes } from '../utils'

interface Props {
  drives: DriveInfo[]
  onOpen: (path: string) => void
  onEject: (drive: DriveInfo) => void
}

function usageColor(pct: number) {
  if (pct >= 90) return 'linear-gradient(90deg, #ff6b6b, #ff8f70)'
  if (pct >= 75) return 'linear-gradient(90deg, #f5a623, #f7c948)'
  return 'linear-gradient(90deg, #2f80ed, #56ccf2)'
}

export default function DriveGrid({ drives, onOpen, onEject }: Props) {
  return (
    <div className="drive-page">
      <div className="section-heading">
        <div>
          <h1>设备和驱动器</h1>
          <p>管理本地磁盘与存储卷，实时查看容量使用情况</p>
        </div>
      </div>

      <div className="drive-list">
        {drives.map((d) => {
          const pct = d.total > 0 ? Math.round((d.used / d.total) * 100) : 0
          const Icon = d.kind === 'system' ? Server : d.kind === 'network' ? Cloud : HardDrive
          const typeLabel = d.kind === 'system' ? '系统磁盘' : d.kind === 'network' ? '网络磁盘' : d.ejectable ? '外置磁盘' : '本地磁盘'
          return (
            <div className={`drive-tile drive-${d.kind}`} key={d.id}>
              <button
                className="drive-tile-main"
                onClick={() => onOpen(d.path)}
                title={`打开 ${d.name}`}
              >
                <div className="drive-tile-head">
                  <div className={`drive-icon ${d.kind}`}><Icon size={18} strokeWidth={1.8} /></div>
                  <div className="drive-tile-name">
                    <div className="drive-name">{d.name}</div>
                    <div className="drive-type">{typeLabel}</div>
                  </div>
                </div>
                <div className="drive-bar">
                  <div className="drive-bar-fill" style={{ width: `${pct}%`, background: usageColor(pct) }} />
                </div>
                <div className="drive-tile-meta">
                  <span>{formatBytes(d.free)} 可用，共 {formatBytes(d.total)}</span>
                  <span className="drive-tile-pct">{pct}%</span>
                </div>
              </button>
              {d.ejectable && (
                <button
                  className="drive-eject"
                  title={`弹出 ${d.name}`}
                  aria-label={`弹出 ${d.name}`}
                  onClick={() => onEject(d)}
                >
                  <LogOut size={13} strokeWidth={2.2} />
                </button>
              )}
            </div>
          )
        })}
        {drives.length === 0 && (
          <div className="empty-drives">正在读取磁盘信息…</div>
        )}
      </div>
    </div>
  )
}
