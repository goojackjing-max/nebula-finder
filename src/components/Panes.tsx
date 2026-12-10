import { useEffect, useState } from 'react'
import { File as FileGeneric, Image as ImageIcon } from 'lucide-react'
import type { FileEntry } from '../types'
import { formatBytes, formatDate, extMetaLabel } from '../utils'
import FileIcon from './FileIcon'

/* Windows 11 详细信息窗格：显示选中项的属性 */
export function DetailsPane({ entry }: { entry: FileEntry | null }) {
  return (
    <aside className="side-pane details-pane">
      <div className="pane-head">详细信息</div>
      {!entry ? (
        <div className="pane-empty"><FileGeneric size={40} strokeWidth={1.2} /><span>选择项目以查看详细信息</span></div>
      ) : (
        <div className="pane-body">
          <div className="pane-preview-icon"><FileIcon entry={entry} size={64} selected={false} /></div>
          <div className="pane-name" title={entry.name}>{entry.name}</div>
          <div className="pane-rows">
            <div className="pane-row"><span>类型</span><span>{entry.isDirectory ? '文件夹' : extMetaLabel(entry.ext)}</span></div>
            {!entry.isDirectory && <div className="pane-row"><span>大小</span><span>{formatBytes(entry.size)}</span></div>}
            <div className="pane-row"><span>修改日期</span><span>{formatDate(entry.mtime)}</span></div>
            <div className="pane-row"><span>位置</span><span title={entry.path} className="pane-path">{entry.path.slice(0, entry.path.lastIndexOf('/')) || '/'}</span></div>
          </div>
        </div>
      )}
    </aside>
  )
}

/* Windows 11 预览窗格：图片显示缩略图，文本显示内容，其余显示大图标占位 */
export function PreviewPane({ entry }: { entry: FileEntry | null }) {
  const [preview, setPreview] = useState<{ kind: string; data?: string } | null>(null)

  useEffect(() => {
    let alive = true
    setPreview(null)
    if (entry && !entry.isDirectory) {
      window.nebula.fs.preview(entry.path, entry.ext)
        .then((r) => { if (alive) setPreview(r) })
        .catch(() => { if (alive) setPreview({ kind: 'none' }) })
    }
    return () => { alive = false }
  }, [entry])

  return (
    <aside className="side-pane preview-pane">
      <div className="pane-head">预览</div>
      {!entry ? (
        <div className="pane-empty"><ImageIcon size={40} strokeWidth={1.2} /><span>选择项目以查看预览</span></div>
      ) : entry.isDirectory ? (
        <div className="pane-empty"><FileIcon entry={entry} size={72} selected={false} /><span>文件夹</span></div>
      ) : preview?.kind === 'image' ? (
        <div className="pane-image-wrap"><img src={preview.data} alt={entry.name} /></div>
      ) : preview?.kind === 'text' ? (
        <pre className="pane-text">{preview.data}</pre>
      ) : preview?.kind === 'pdf' ? (
        <div className="pane-empty"><FileIcon entry={entry} size={80} selected={false} /><span>PDF 文档 · 双击打开</span></div>
      ) : (
        <div className="pane-empty"><FileIcon entry={entry} size={80} selected={false} /><span>无法预览此文件类型</span></div>
      )}
    </aside>
  )
}
