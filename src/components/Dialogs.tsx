import { useEffect, useRef, useState } from 'react'
import { FolderPlus, Pencil, Trash2, Info, X, AlertTriangle, FileText } from 'lucide-react'
import type { DialogState } from '../types'
import { formatBytes, formatDate } from '../utils'
import { defaultNameFor, findNewFileType } from '../newFileTypes'

interface Props {
  dialog: DialogState
  busy?: boolean
  onClose: () => void
  onConfirm: (value: string) => void
  appVersion: string
}

export default function Dialogs({ dialog, busy = false, onClose, onConfirm, appVersion }: Props) {
  const [value, setValue] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!dialog) return
    if (dialog.type === 'newFolder') setValue('新建文件夹')
    else if (dialog.type === 'newFile') setValue(defaultNameFor(dialog.kind))
    else if (dialog.type === 'rename') setValue(dialog.entry.name)
    else setValue('')
    setTimeout(() => inputRef.current?.select(), 40)
  }, [dialog])

  if (!dialog) return null

  const isInput = dialog.type === 'newFolder' || dialog.type === 'newFile' || dialog.type === 'rename'
  const Icon = dialog.type === 'newFolder' ? FolderPlus : dialog.type === 'newFile' ? FileText : dialog.type === 'rename' ? Pencil : (dialog.type === 'delete' || dialog.type === 'deletePermanent' || dialog.type === 'emptyTrash') ? Trash2 : dialog.type === 'conflict' ? AlertTriangle : Info
  const title =
    dialog.type === 'newFolder' ? '新建文件夹' :
    dialog.type === 'newFile' ? '新建文件' :
    dialog.type === 'rename' ? '重命名' :
    dialog.type === 'delete' ? '移到废纸篓' :
    dialog.type === 'deletePermanent' ? '永久删除' :
    dialog.type === 'emptyTrash' ? '清空废纸篓' :
    dialog.type === 'conflict' ? '确认文件替换' :
    dialog.type === 'props' ? '属性' : '关于星云文件'

  const onKey = (e: React.KeyboardEvent) => {
    if (busy) return
    if (e.key === 'Escape') onClose()
    if (e.key === 'Enter' && isInput) onConfirm(value)
  }

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal" onMouseDown={(e) => e.stopPropagation()} onKeyDown={onKey}>
        <div className="modal-head">
          <span className={`modal-icon ${dialog.type}`}><Icon size={18} /></span>
          <strong>{title}</strong>
          <button className="modal-close" onClick={onClose}><X size={16} /></button>
        </div>
        <div className="modal-body">
          {dialog.type === 'newFolder' && (
            <>
              <p>请输入新文件夹的名称：</p>
              <input ref={inputRef} value={value} onChange={(e) => setValue(e.target.value)} />
            </>
          )}
          {dialog.type === 'newFile' && (
            <>
              <p>请输入新文件的名称（类型：{(() => { const t = findNewFileType(dialog.kind); return t ? `${t.label} ${t.ext}` : '文件' })()}）：</p>
              <input ref={inputRef} value={value} onChange={(e) => setValue(e.target.value)} />
            </>
          )}
          {dialog.type === 'rename' && (
            <>
              <p>为 “{dialog.entry.name}” 输入新名称：</p>
              <input ref={inputRef} value={value} onChange={(e) => setValue(e.target.value)} />
            </>
          )}
          {dialog.type === 'props' && (
            <div className="props-box">
              {dialog.entries && dialog.entries.length > 1 ? (
                <>
                  <div className="props-name">已选择 {dialog.entries.length} 个项目</div>
                  <div className="props-row"><span>类型</span><span>多个文件与文件夹</span></div>
                  <div className="props-row"><span>大小</span><span>{formatBytes(dialog.entries.reduce((s, e) => s + e.size, 0))}</span></div>
                  <div className="props-row"><span>位置</span><span className="props-path" title={dialog.stat.path}>{dialog.stat.path.slice(0, dialog.stat.path.lastIndexOf('/'))}</span></div>
                  <div className="props-filelist">
                    {dialog.entries.slice(0, 8).map((e) => <div key={e.path}>{e.name}{e.isDirectory ? ' · 文件夹' : ''}</div>)}
                    {dialog.entries.length > 8 && <div>…以及其他 {dialog.entries.length - 8} 项</div>}
                  </div>
                </>
              ) : (
                <>
                  <div className="props-name">{dialog.stat.name}</div>
                  <div className="props-row"><span>类型</span><span>{dialog.stat.isDirectory ? '文件夹' : '文件'}</span></div>
                  <div className="props-row"><span>位置</span><span className="props-path" title={dialog.stat.path}>{dialog.stat.path}</span></div>
                  <div className="props-row"><span>大小</span><span>{formatBytes(dialog.stat.size)}</span></div>
                  <div className="props-row"><span>创建时间</span><span>{formatDate(dialog.stat.created)}</span></div>
                  <div className="props-row"><span>修改时间</span><span>{formatDate(dialog.stat.modified)}</span></div>
                </>
              )}
            </div>
          )}
          {(dialog.type === 'delete' || dialog.type === 'deletePermanent') && (
            <div className={`delete-confirm ${dialog.type === 'deletePermanent' ? 'permanent' : ''}`}>
              <AlertTriangle size={22} />
              <div>
                <p>{dialog.type === 'deletePermanent'
                  ? `确定要永久删除 ${dialog.entries.length} 个项目吗？此操作无法撤销。`
                  : `确定要将 ${dialog.entries.length} 个项目移到废纸篓吗？`}</p>
                <ul>
                  {dialog.entries.slice(0, 5).map((e) => <li key={e.path}>{e.name}{!e.isDirectory && ` · ${formatBytes(e.size)}`}</li>)}
                  {dialog.entries.length > 5 && <li>…以及其他 {dialog.entries.length - 5} 项</li>}
                </ul>
              </div>
            </div>
          )}
          {dialog.type === 'emptyTrash' && (
            <div className="delete-confirm permanent">
              <AlertTriangle size={22} />
              <div>
                <p>确定要永久删除废纸篓中的<strong>所有项目</strong>吗？</p>
                <p className="dialog-hint">此操作无法撤销，废纸篓中的所有文件将被彻底删除。</p>
              </div>
            </div>
          )}
          {dialog.type === 'conflict' && (
            <div className="conflict-box">
              <p>目标文件夹中已存在以下同名项目：</p>
              <ul className="conflict-names">
                {dialog.names.map((n) => <li key={n}><AlertTriangle size={13} /> {n}</li>)}
              </ul>
              <p className="dialog-hint">选择「替换」将覆盖这些文件；选择「跳过」将保留目标文件夹中的原文件。</p>
            </div>
          )}
          {dialog.type === 'about' && (
            <div className="about-box">
              <div className="about-logo">◈</div>
              <div>
                <strong>星云文件 · Nebula Finder</strong>
                <p>版本 {appVersion} · 全栈开发专家「尼奥」作品</p>
                <p>类 Windows 资源管理器风格的 macOS 文件管理器，支持磁盘容量可视化。</p>
              </div>
            </div>
          )}
        </div>
        <div className="modal-foot">
          {dialog.type === 'conflict' ? (
            <>
              <button className="btn secondary" disabled={busy} onClick={onClose}>取消</button>
              <button className="btn secondary" disabled={busy} onClick={() => onConfirm('skip')}>跳过</button>
              <button className="btn primary" disabled={busy} onClick={() => onConfirm('replace')}>{busy ? '正在处理…' : '替换'}</button>
            </>
          ) : (
            <>
              <button className="btn secondary" disabled={busy} onClick={onClose}>{dialog.type === 'about' || dialog.type === 'props' ? '关闭' : '取消'}</button>
              {dialog.type !== 'about' && dialog.type !== 'props' && (
                <button className="btn primary" disabled={busy} onClick={() => onConfirm(value)}>
                  {busy ? '正在处理…'
                    : dialog.type === 'delete' ? '移到废纸篓'
                    : dialog.type === 'deletePermanent' ? '永久删除'
                    : dialog.type === 'emptyTrash' ? '清空废纸篓'
                    : '确定'}
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
