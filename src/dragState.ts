/* 拖拽共享状态 + 跨窗口拖拽工具
 *
 * 背景：Electron 每个 BrowserWindow 是独立渲染进程，模块级变量无法跨窗口共享。
 * 从窗口 A 拖文件到窗口 B 时，窗口 B 的 draggingPaths 为空；且 HTML5 的
 * dataTransfer.getData() 在 dragover 阶段被浏览器安全策略禁止读取。
 *
 * 解决：
 *  - 同窗口内继续用模块变量 draggingPaths（快速、含完整信息）。
 *  - 跨窗口用 dataTransfer 的自定义 MIME 标记「application/x-nebula-paths」：
 *    · types 在 dragover 阶段可读 → 用来判断是否接受放置（preventDefault）
 *    · getData 在 drop 阶段可读 → 用来取源路径
 *    · dataTransfer 本身随拖拽跨窗口/跨进程传递，不依赖共享内存。
 */

let draggingPaths: string[] = []

/** 自定义 MIME：仅用于携带本应用拖拽标记与路径，跨窗口可读 */
export const NEBULA_DRAG_MIME = 'application/x-nebula-paths'

export function setDraggingPaths(paths: string[]): void {
  draggingPaths = paths
}

export function getDraggingPaths(): string[] {
  return draggingPaths
}

export function clearDraggingPaths(): void {
  draggingPaths = []
}

export function hasDragging(): boolean {
  return draggingPaths.length > 0
}

/** 把拖拽源写入 dataTransfer（源窗口 onDragStart 调用） */
export function writeDragData(dt: DataTransfer, paths: string[]): void {
  try { dt.setData(NEBULA_DRAG_MIME, JSON.stringify(paths)) } catch { /* ignore */ }
  try { dt.setData('text/uri-list', paths.map((p) => `file://${p}`).join('\r\n')) } catch { /* ignore */ }
  try { dt.setData('text/plain', paths.join('\n')) } catch { /* ignore */ }
  try { dt.effectAllowed = 'copyMove' } catch { /* ignore */ }
}

/**
 * dragover 阶段判断是否有「本应用」的拖拽正在进行。
 * types 在 dragover 可读且跨窗口有效；本地变量作为同窗口兜底。
 */
export function isNebulaDrag(dt: DataTransfer | null | undefined): boolean {
  if (hasDragging()) return true
  if (!dt) return false
  try {
    const types = Array.from(dt.types || [])
    if (types.includes(NEBULA_DRAG_MIME)) return true
    if (types.includes('text/uri-list')) return true
    //  macOS 从 Finder/桌面拖入文件也是 text/uri-list，交给 handleDrop 处理
    if (types.includes('Files')) return true
  } catch { /* ignore */ }
  return false
}

/** 从 dataTransfer 解析源路径；仅在 drop 阶段调用（此时 getData 可用） */
export function pathsFromDragData(dt: DataTransfer | null | undefined): string[] {
  if (!dt) return []
  // 优先自定义 MIME（最可靠）
  try {
    const raw = dt.getData(NEBULA_DRAG_MIME)
    if (raw) {
      const arr = JSON.parse(raw)
      if (Array.isArray(arr) && arr.length && arr.every((x) => typeof x === 'string')) return arr
    }
  } catch { /* ignore */ }
  // 兜底 text/uri-list
  try {
    const uris = dt.getData('text/uri-list')
    if (uris) {
      const out = uris.split(/\r?\n/).map((s) => s.trim()).filter((s) => s && s.startsWith('file://'))
        .map((s) => decodeURIComponent(s.slice(7)))
      if (out.length) return out
    }
  } catch { /* ignore */ }
  // 兜底 text/plain（每行一个路径）
  try {
    const txt = dt.getData('text/plain')
    if (txt) {
      const out = txt.split(/\r?\n/).map((s) => s.trim()).filter((s) => s.startsWith('/'))
      if (out.length) return out
    }
  } catch { /* ignore */ }
  return []
}
