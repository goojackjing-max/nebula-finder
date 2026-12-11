import { useState } from 'react'
import { Trash2, ShieldAlert, ExternalLink, RotateCw, Loader2 } from 'lucide-react'

interface Props {
  reason?: string
  onToast: (msg: string, kind?: 'success' | 'error' | 'info') => void
}

/**
 * 废纸篓 ~/.Trash 读取被 macOS TCC 拦截时的引导页。
 * 关键：明确告诉用户“文件还在，只是没权限”，并提供一键授权路径，
 * 避免用户误以为文件丢失而做出危险操作。
 */
export default function TrashDenied({ reason, onToast }: Props) {
  const [busy, setBusy] = useState<'settings' | 'restart' | null>(null)

  const openSettings = async () => {
    setBusy('settings')
    try {
      await window.nebula.system.openFullDiskAccess()
      onToast('已打开系统设置，请在列表中勾选星云文件', 'info')
    } catch (e: any) {
      onToast(`打开系统设置失败：${e.message}`, 'error')
    } finally {
      setBusy(null)
    }
  }

  const restart = async () => {
    setBusy('restart')
    try {
      await window.nebula.system.restart()
    } catch (e: any) {
      onToast(`重启失败，请手动退出并重新打开：${e.message}`, 'error')
      setBusy(null)
    }
  }

  return (
    <div className="trash-denied">
      <div className="trash-denied-card">
        <div className="td-icon"><Trash2 size={34} /><span className="td-badge"><ShieldAlert size={15} /></span></div>
        <h2>废纸篓需要系统授权</h2>
        <p className="td-lead">
          文件都在，没有丢失。macOS 把废纸篓列为受保护目录，
          首次使用需要给「星云文件」授予<strong>完全磁盘访问权限</strong>后才能显示内容。
        </p>

        <ol className="td-steps">
          <li><span className="td-num">1</span><span>点击下方按钮，打开系统设置的「完全磁盘访问权限」</span></li>
          <li><span className="td-num">2</span><span>点 <b>＋</b>，在应用列表中选择 <b>星云文件</b> 并勾选开启</span></li>
          <li><span className="td-num">3</span><span>点下方「重启星云文件」，授权即可生效</span></li>
        </ol>

        <div className="td-actions">
          <button className="btn primary" onClick={openSettings} disabled={!!busy}>
            {busy === 'settings' ? <Loader2 size={14} className="spin" /> : <ExternalLink size={14} />}
            打开系统设置
          </button>
          <button className="btn secondary" onClick={restart} disabled={!!busy}>
            {busy === 'restart' ? <Loader2 size={14} className="spin" /> : <RotateCw size={14} />}
            重启星云文件
          </button>
        </div>

        {reason && reason !== 'EPERM' && (
          <p className="td-reason">系统返回：{reason}</p>
        )}
      </div>
    </div>
  )
}
