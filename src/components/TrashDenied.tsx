import { useState } from 'react'
import { Trash2, ShieldAlert, ExternalLink, RotateCw, Loader2 } from 'lucide-react'

interface Props {
  reason?: string
  onToast: (msg: string, kind?: 'success' | 'error' | 'info') => void
}

/**
 * 废纸篓 ~/.Trash 读取被 macOS TCC 拦截时的引导页。
 * 关键：明确告诉用户“文件还在，只是没权限”，并给出 macOS 27 警告框的
 * 精确点击位置，避免用户误点右下角「取消」导致反复授权失败。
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
          需要给「星云文件」授予<strong>完全磁盘访问权限</strong>后才能显示<strong>所有磁盘</strong>的废纸篓内容
          （主磁盘可见、其他磁盘如 Data 盘被系统拦截时就会显示为部分或空）。
        </p>

        <ol className="td-steps">
          <li><span className="td-num">1</span><span>点击「打开系统设置」，星云文件窗口会自动隐藏，避免挡住系统弹窗</span></li>
          <li><span className="td-num">2</span><span>若出现「Mac 将无法保护您的数据不被星云文件访问」警告，请点<b>左下角灰色「打开完全磁盘访问权限」</b>，<b>不要点右下角「取消」</b></span></li>
          <li><span className="td-num">3</span><span>在应用列表中找到 <b>NebulaFinder / 星云文件</b>，打开开关，按提示输入密码并点「修改设置」</span></li>
          <li><span className="td-num">4</span><span>回到星云文件，点「重启星云文件」，废纸篓即可显示全部内容</span></li>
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
