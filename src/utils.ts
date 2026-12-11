import { THIS_PC, type FileEntry, type SortKey } from './types'

export function formatBytes(bytes: number, digits = 1): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—'
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB', 'PB']
  let value = bytes / 1024
  let i = 0
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024
    i += 1
  }
  return `${value.toFixed(value >= 100 ? 0 : digits)} ${units[i]}`
}

export function formatDriveLabel(free: number, total: number): string {
  return `${formatBytes(free)} 可用，共 ${formatBytes(total)}`
}

export function extMetaLabel(ext: string): string {
  if (!ext) return '文件'
  return extMeta[ext]?.label || `${ext.toUpperCase()} 文件`
}

export function formatDate(ms: number): string {
  if (!ms) return '—'
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const extMeta: Record<string, { label: string; color: string }> = {
  png: { label: 'PNG 图片', color: '#e8912d' },
  jpg: { label: 'JPEG 图片', color: '#e8912d' },
  jpeg: { label: 'JPEG 图片', color: '#e8912d' },
  gif: { label: 'GIF 图片', color: '#e8912d' },
  webp: { label: 'WebP 图片', color: '#e8912d' },
  svg: { label: 'SVG 矢量图', color: '#e8912d' },
  heic: { label: 'HEIC 图片', color: '#e8912d' },
  pdf: { label: 'PDF 文档', color: '#d9534f' },
  doc: { label: 'Word 文档', color: '#2b6cb0' },
  docx: { label: 'Word 文档', color: '#2b6cb0' },
  xls: { label: 'Excel 表格', color: '#217346' },
  xlsx: { label: 'Excel 表格', color: '#217346' },
  ppt: { label: 'PowerPoint', color: '#c23b22' },
  pptx: { label: 'PowerPoint', color: '#c23b22' },
  txt: { label: '文本文档', color: '#64748b' },
  md: { label: 'Markdown 文档', color: '#475569' },
  json: { label: 'JSON 文件', color: '#b7791f' },
  zip: { label: '压缩文件', color: '#8b6f47' },
  rar: { label: '压缩文件', color: '#8b6f47' },
  '7z': { label: '压缩文件', color: '#8b6f47' },
  tar: { label: '压缩文件', color: '#8b6f47' },
  gz: { label: '压缩文件', color: '#8b6f47' },
  mp3: { label: '音频文件', color: '#805ad5' },
  wav: { label: '音频文件', color: '#805ad5' },
  flac: { label: '音频文件', color: '#805ad5' },
  m4a: { label: '音频文件', color: '#805ad5' },
  mp4: { label: '视频文件', color: '#d53f8c' },
  mov: { label: '视频文件', color: '#d53f8c' },
  mkv: { label: '视频文件', color: '#d53f8c' },
  avi: { label: '视频文件', color: '#d53f8c' },
  js: { label: 'JavaScript', color: '#d69e2e' },
  ts: { label: 'TypeScript', color: '#3182ce' },
  tsx: { label: 'TypeScript JSX', color: '#3182ce' },
  jsx: { label: 'JavaScript JSX', color: '#d69e2e' },
  html: { label: 'HTML 文档', color: '#dd6b20' },
  css: { label: 'CSS 样式表', color: '#319795' },
  py: { label: 'Python 脚本', color: '#2c7a7b' },
  sh: { label: 'Shell 脚本', color: '#4a5568' },
  dmg: { label: '磁盘映像', color: '#718096' },
  iso: { label: '磁盘映像', color: '#718096' },
  app: { label: '应用程序', color: '#5a67d8' },
}

export function extInfo(entry: FileEntry): { label: string; color: string; kind: string } {
  if (entry.isDirectory) return { label: '文件夹', color: '#f5b73d', kind: 'folder' }
  const meta = extMeta[entry.ext]
  if (meta) return { ...meta, kind: 'file' }
  return { label: entry.ext ? `${entry.ext.toUpperCase()} 文件` : '文件', color: '#94a3b8', kind: 'file' }
}

export function parentPath(p: string): string | null {
  if (p === '/' || p === THIS_PC) return null
  const idx = p.lastIndexOf('/')
  if (idx <= 0) return '/'
  return p.slice(0, idx)
}

export function displayName(p: string): string {
  if (p === THIS_PC) return '此电脑'
  if (p === '/') return 'Macintosh HD'
  const name = p.split('/').filter(Boolean).pop() || p
  return name
}

export function basename(p: string): string {
  return p.split('/').filter(Boolean).pop() || p
}

export function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v))
}

/**
 * 资源管理器排序（文件夹永远在前），FileView 与键盘导航共用同一份逻辑，
 * 保证方向键移动的顺序与屏幕上看到的顺序完全一致。
 */
export function sortEntries(entries: FileEntry[], sortBy: SortKey, sortAsc: boolean, query = ''): FileEntry[] {
  const filtered = query.trim()
    ? entries.filter((e) => e.name.toLowerCase().includes(query.trim().toLowerCase()))
    : entries
  return [...filtered].sort((a, b) => {
    let r = 0
    if (sortBy === 'name') r = a.name.localeCompare(b.name, 'zh-CN', { numeric: true })
    else if (sortBy === 'size') r = a.size - b.size
    else if (sortBy === 'type') r = extMetaLabel(a.ext).localeCompare(extMetaLabel(b.ext), 'zh-CN')
    else r = a.mtime - b.mtime
    if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1
    return sortAsc ? r : -r
  })
}
