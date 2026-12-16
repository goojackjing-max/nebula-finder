import { useCallback, useEffect, useState } from 'react'
import { Settings2, X, CheckCircle2, XCircle, RefreshCw } from 'lucide-react'
import type { FinderStatus, ToastState } from '../types'

interface Props {
  open: boolean
  onClose: () => void
  onToast: (message: string, kind?: ToastState['kind']) => void
}

const NEBULA_ID = 'com.nebula.finder'

function appLabel(id: string): string {
  if (!id || id === '(none)') return '未设置'
  if (id === NEBULA_ID) return '星云文件'
  if (id === 'com.apple.finder') return '访达（Finder）'
  return id
}

function isNebula(id: string): boolean {
  return id === NEBULA_ID
}

/** LaunchServices 对 public.folder 返回 oserr -50 是 macOS 的固定限制，不是失败；
   面板里把它翻译成可操作说明，避免看起来像程序报错。 */
function friendlyOutput(raw: string): string {
  const folderNotice = '⚠️ 文件夹：macOS 禁止程序修改，请按上方步骤手动设置一次'
  const result: string[] = []
  for (const line of raw.split('\n')) {
    if (/^ERR\s+(public\.folder|com\.apple\.folder)\b/i.test(line) && /oserr\s+-50/i.test(line)) {
      if (!result.includes(folderNotice)) result.push(folderNotice)
      continue
    }
    // com.apple.volume 是旧兼容类型，public.volume 已接管即可，不必暴露这条错误
    if (/^ERR\s+com\.apple\.volume\b/i.test(line) && /oserr\s+-50/i.test(line)) continue
    result.push(line)
  }
  return result.join('\n').trim()
}

export default function FinderSettings({ open, onClose, onToast }: Props) {
  const [status, setStatus] = useState<FinderStatus | null>(null)
  const [home, setHome] = useState('')
  const [busy, setBusy] = useState(false)
  const [output, setOutput] = useState('')

  const load = useCallback(async () => {
    setBusy(true)
    try {
      const [s, loc] = await Promise.all([
        window.nebula.system.finderStatus(),
        window.nebula.system.locations(),
      ])
      setStatus(s)
      setHome(loc.home)
    } catch (e: any) {
      onToast(`读取默认程序状态失败：${e.message}`, 'error')
    } finally {
      setBusy(false)
    }
  }, [onToast])

  useEffect(() => {
    if (open) load()
  }, [open, load])

  if (!open) return null

  const adopt = async () => {
    setBusy(true)
    try {
      const r = await window.nebula.system.adoptFinder()
      setStatus(r.status)
      setOutput(r.output)
      const volumeOk = isNebula(r.status.volume)
      const folderOk = isNebula(r.status.folder)
      const folderPending = !folderOk && r.status.folderHandlerSupported
      const viewerOk = r.status.fileViewerEnabled || isNebula(r.status.fileViewer)
      const taken = [
        volumeOk && '磁盘',
        viewerOk && '其他应用的文件查看',
        folderOk && '文件夹',
      ].filter(Boolean).join('、')
      onToast(
        taken
          ? `${taken}已接管；Dock 中访达图标仍会打开访达（macOS 限制）${folderPending ? '，文件夹请按面板手动确认一次' : ''}`
          : '接管失败，详情见面板下方输出',
        taken ? 'success' : 'error',
      )
    } catch (e: any) {
      onToast(`接管失败：${e.message}`, 'error')
    } finally {
      setBusy(false)
    }
  }

  const restore = async () => {
    setBusy(true)
    try {
      const r = await window.nebula.system.restoreFinder()
      setStatus(r.status)
      setOutput(r.output)
      onToast('已恢复访达默认；Dock 中的访达图标本就由 macOS 固定', 'success')
    } catch (e: any) {
      onToast(`恢复失败：${e.message}`, 'error')
    } finally {
      setBusy(false)
    }
  }

  const toggleAutostart = async () => {
    if (!status) return
    setBusy(true)
    try {
      const enabled = await window.nebula.system.setFinderAutostart(!status.autostart)
      setStatus({ ...status, autostart: enabled })
      onToast(enabled ? '已设置登录时自动启动' : '已取消登录时自动启动', 'success')
    } catch (e: any) {
      onToast(`设置自动启动失败：${e.message}`, 'error')
    } finally {
      setBusy(false)
    }
  }

  const toggleGuard = async () => {
    if (!status) return
    setBusy(true)
    try {
      const enabled = await window.nebula.system.setFinderGuard(!status.guardEnabled)
      setStatus({ ...status, guardEnabled: enabled })
      onToast(enabled ? '访达守卫已开启' : '访达守卫已关闭', 'success')
    } catch (e: any) {
      onToast(`设置访达守卫失败：${e.message}`, 'error')
    } finally {
      setBusy(false)
    }
  }

  const requestAutomation = async () => {
    setBusy(true)
    try {
      // 该检测会真实执行一次 AppleScript 访问访达，首次会弹出系统授权框
      const r = await window.nebula.system.finderAutomationStatus()
      if (r.authorized) {
        setStatus((s) => s ? { ...s, guardAuthorized: true } : s)
        onToast('访达控制授权已就绪，废纸篓/文件夹将自动转到星云文件', 'success')
      } else {
        onToast('请在弹出的系统窗口中点「允许」，然后重试', 'error')
      }
    } catch (e: any) {
      onToast(`检测授权失败：${e.message}`, 'error')
    } finally {
      setBusy(false)
    }
  }

  const requestA11y = async () => {
    setBusy(true)
    try {
      // 触发系统授权弹窗（系统设置 → 隐私与安全性 → 辅助功能）
      const ok = await window.nebula.system.requestAccessibility()
      setStatus((s) => s ? { ...s, accessibilityAuthorized: ok } : s)
      if (ok) {
        // 授权成功后重新加载状态，让 trashTapActive 反映真实值
        await load()
        onToast('辅助功能已授权，Dock 废纸篓将直接打开星云文件、不再闪访达', 'success')
      } else {
        onToast('已打开系统设置：在新版窗口点「＋」添加星云文件并选「始终允许」，再确认警告；完成后自动生效', 'info')
      }
    } catch (e: any) {
      onToast(`授权失败：${e.message}`, 'error')
    } finally {
      setBusy(false)
    }
  }

  const openFinder = async () => {
    if (!home) return
    try {
      await window.nebula.fs.reveal(home)
    } catch (e: any) {
      onToast(`打开访达失败：${e.message}`, 'error')
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="modal finder-modal" onKeyDown={(e) => { if (e.key === 'Escape') onClose() }}>
        <div className="modal-head">
          <span className="modal-icon about"><Settings2 size={17} /></span>
          <strong>默认文件管理器</strong>
          <button className="modal-close" onClick={onClose} aria-label="关闭"><X size={16} /></button>
        </div>
        <div className="modal-body finder-body">
          <p className="finder-intro">让磁盘及其他应用中的“在访达中显示”尽量用「星云文件」打开。macOS 保护 Finder 桌面进程，任何第三方应用都无法真正替换它；这里设置的是日常浏览文件时的默认打开方式。</p>

          <div className="finder-status">
            <div className="finder-status-row">
              <span>磁盘宗卷</span>
              <strong className={status && isNebula(status.volume) ? 'ok' : ''}>
                {status && isNebula(status.volume) ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
                {status ? appLabel(status.volume) : '读取中…'}
              </strong>
            </div>
            <div className="finder-status-row">
              <span>文件夹</span>
              <strong className={status && isNebula(status.folder) ? 'ok' : ''}>
                {status && !status.folderHandlerSupported
                  ? <span className="finder-na">—</span>
                  : status && isNebula(status.folder) ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
                {status
                  ? status.folderHandlerSupported ? appLabel(status.folder) : '访达（系统固定）'
                  : '读取中…'}
              </strong>
            </div>
            <div className="finder-status-row">
              <span>其他应用“在访达中显示”</span>
              <strong className={status && (status.fileViewerEnabled || isNebula(status.fileViewer)) ? 'ok' : ''}>
                {status && (status.fileViewerEnabled || isNebula(status.fileViewer)) ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
                {status ? appLabel(status.fileViewer) : '读取中…'}
              </strong>
            </div>
          </div>

          <div className="finder-guard-block">
            <label className="finder-autostart">
              <input type="checkbox" checked={!!status?.guardEnabled} disabled={busy || !status} onChange={toggleGuard} />
              <span><strong>访达守卫</strong>：任何程序唤起访达打开文件夹或定位文件时，自动转到星云文件</span>
            </label>
            <div className="finder-guard-auth">
              <span className={status?.guardAuthorized ? 'ok' : ''}>
                {status?.guardAuthorized ? <CheckCircle2 size={13} /> : <XCircle size={13} />}
                {status ? (status.guardAuthorized ? '访达控制已授权' : '访达控制未授权') : '检测中…'}
              </span>
              {status && !status.guardAuthorized && (
                <button className="finder-link" onClick={requestAutomation} disabled={busy}>授权控制访达</button>
              )}
            </div>
            <p className="finder-guard-hint">守卫需要一次「星云文件控制访达」授权：点上方按钮后，系统弹窗请选“允许”。开启后，即使某个程序仍用旧方式打开访达，也会立即转到星云文件。</p>
          </div>

          <div className="finder-guard-block finder-trash-tap">
            <div className="finder-guard-auth">
              <span className={status?.accessibilityAuthorized ? 'ok' : ''}>
                {status?.accessibilityAuthorized ? <CheckCircle2 size={13} /> : <XCircle size={13} />}
                {status ? (status.trashTapActive ? '废纸篓零闪现已生效' : status.accessibilityAuthorized ? '已授权，拦截启动中…' : '废纸篓零闪现未授权') : '检测中…'}
              </span>
              {status?.trashTapActive && <span className="finder-tap-active">运行中</span>}
              {status && !status.accessibilityAuthorized && (
                <button className="finder-link" onClick={requestA11y} disabled={busy}>立即授权（零闪现）</button>
              )}
            </div>
            <p className="finder-guard-hint">点 Dock 废纸篓时 macOS 会强行打开访达。要真正做到「访达完全不出现」，需一次性授权「辅助功能」——授权后星云文件在点击瞬间就拦下事件，访达根本不会被唤起（真正零闪现，一次授权永久有效）。点上方按钮会打开系统设置 → 隐私与安全 → 「系统与App保护覆盖」：点「＋」→ 按 ⌘⇧G 输入 /Applications/NebulaFinder.app → 打开 → 在弹窗点「允许」并确认警告。授权后自动生效，无需回来操作。未授权时会自动退回到「访达刚出现就极速关掉」的兜底方案。</p>
          </div>

          <p className="finder-note">Dock 里的访达图标、桌面与系统“打开/保存”面板仍由访达提供，这是 macOS 限制，任何第三方软件都无法替换。上面的守卫会接管“程序唤起访达浏览文件”这一最常用入口。</p>

          <label className="finder-autostart">
            <input type="checkbox" checked={!!status?.autostart} disabled={busy || !status} onChange={toggleAutostart} />
            <span>登录 macOS 时自动启动星云文件</span>
          </label>

          {status && status.folderHandlerSupported && !isNebula(status.folder) && (
            <div className="finder-help">
              <strong>文件夹还需手动确认一次</strong>
              <p>这一步只有访达能改，打开后仍是访达是正常的。macOS 禁止程序修改文件夹默认打开方式；不同系统版本菜单文字略有差异（当前版本未提供，待确认）。请在访达中：</p>
              <ol>
                <li>右键任意文件夹 →「显示简介」（⌘I）</li>
                <li>在「打开方式」中选择「星云文件」</li>
                <li>点击「全部更改…」并确认</li>
              </ol>
              <button className="finder-link" onClick={openFinder}>在访达中打开个人文件夹</button>
            </div>
          )}

          {status && !status.folderHandlerSupported && (
            <div className="finder-help finder-help-neutral">
              <strong>当前 macOS 版本的文件夹入口</strong>
              <p>macOS {status.macOSVersion} 的“显示简介”不再提供文件夹「打开方式」。星云文件已写入系统文件查看器（NSFileViewer）：磁盘双击可交给星云文件；但普通文件夹由系统固定为访达，程序无法修改（系统返回 -50）。</p>
              <p><strong>关于 Chrome 下载：</strong>Chrome 的「在 Finder 中显示」和系统的保存面板都是 macOS 硬编码，任何第三方软件都无法接管。星云文件改用「下载目录感知」实现同等效果——下载一完成就自动打开下载文件夹并定位到新文件。可在「文件夹选项 → 常规」中开关。</p>
              <p>{status.fileViewerEnabled
                ? '如果磁盘双击仍是访达，重新登录或重启后再试。'
                : '请点击右下角「设为默认程序」开启系统文件查看器。'}</p>
            </div>
          )}

          {output && <pre className="finder-output">{friendlyOutput(output)}</pre>}
          {busy && <div className="finder-busy"><RefreshCw size={13} className="spin" /> 正在处理…</div>}
        </div>
        <div className="modal-foot">
          <button className="btn secondary" onClick={restore} disabled={busy}>恢复访达</button>
          <button className="btn secondary" onClick={onClose}>关闭</button>
          <button className="btn primary" onClick={adopt} disabled={busy || !status}>设为默认程序</button>
        </div>
      </div>
    </div>
  )
}
