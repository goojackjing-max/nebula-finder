import { useEffect, useId, useState } from 'react'
import {
  FileText, FileImage, FileVideo2, FileAudio2, FileArchive, FileCode2,
  FileSpreadsheet, FileType2, File as FileGeneric,
} from 'lucide-react'
import type { FileEntry } from '../types'

const imageExts = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'heic', 'bmp'])
const videoExts = new Set(['mp4', 'mov', 'mkv', 'avi', 'wmv', 'flv'])
const audioExts = new Set(['mp3', 'wav', 'flac', 'm4a', 'aac', 'ogg'])
const archiveExts = new Set(['zip', 'rar', '7z', 'tar', 'gz', 'bz2'])
const codeExts = new Set(['js', 'ts', 'tsx', 'jsx', 'html', 'css', 'scss', 'py', 'go', 'rs', 'java', 'c', 'cpp', 'swift', 'json', 'sh', 'sql'])
const sheetExts = new Set(['xls', 'xlsx', 'csv', 'numbers'])
const docExts = new Set(['doc', 'docx', 'txt', 'md', 'rtf', 'pages'])
const slideExts = new Set(['ppt', 'pptx', 'key'])

// macOS 27 液态玻璃风格：所有文件图标统一为蓝色系，通过明暗区分类型
export const fileColor = (entry: FileEntry): string => {
  if (entry.isDirectory) return '#2f7cf6'
  const e = entry.ext
  if (imageExts.has(e)) return '#5aa2f7'
  if (videoExts.has(e)) return '#3b82f6'
  if (audioExts.has(e)) return '#4f8ef7'
  if (archiveExts.has(e)) return '#2f6fdb'
  if (codeExts.has(e)) return '#2563eb'
  if (sheetExts.has(e)) return '#3d7fe8'
  if (slideExts.has(e)) return '#1d6fe5'
  if (docExts.has(e) || e === 'pdf') return '#356fd8'
  return '#6ba3ef'
}

// 立体实心蓝色文件夹（渐变主体 + 顶部把手 + 高光 + 投影），替代描边空心图标
function SolidFolder({ size, selected }: { size: number; selected: boolean }) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '')
  const bodyId = `nfBody-${uid}`
  const tabId = `nfTab-${uid}`
  const glossId = `nfGloss-${uid}`
  const shadowId = `nfShadow-${uid}`
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id={bodyId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#7cc0ff" />
          <stop offset="42%" stopColor="#3d92f5" />
          <stop offset="100%" stopColor="#1767d8" />
        </linearGradient>
        <linearGradient id={tabId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#93cbff" />
          <stop offset="100%" stopColor="#2f83e8" />
        </linearGradient>
        <linearGradient id={glossId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#ffffff" stopOpacity={selected ? '0.55' : '0.44'} />
          <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
        <filter id={shadowId} x="-25%" y="-25%" width="150%" height="160%">
          <feDropShadow dx="0" dy="2.5" stdDeviation="2.2" floodColor="#0a58c0" floodOpacity="0.34" />
        </filter>
      </defs>
      <g filter={`url(#${shadowId})`}>
        {/* 顶部把手 */}
        <path
          d="M4 18 v-2 a5 5 0 0 1 5 -5 h14 a3 3 0 0 1 2.4 1.2 L28.5 15 H55 a5 5 0 0 1 5 5 v1 H4 z"
          fill={`url(#${tabId})`}
          stroke="rgba(255,255,255,.2)" strokeWidth="0.8"
        />
        {/* 实心主体 */}
        <path
          d="M3 20 h58 a4 4 0 0 1 4 4 v28 a5 5 0 0 1 -5 5 H4 a5 5 0 0 1 -5 -5 V24 a4 4 0 0 1 4 -4 z"
          fill={`url(#${bodyId})`}
          stroke="rgba(255,255,255,.28)" strokeWidth="0.9"
        />
        {/* 顶部玻璃高光 */}
        <path
          d="M3 21 h58 a3 3 0 0 1 3 3 v8 C44 28 22 28 0 32 V24 a3 3 0 0 1 3 -3 z"
          fill={`url(#${glossId})`}
        />
      </g>
    </svg>
  )
}

// 真实图标缓存：key = path::px，值 = data URL（空串表示无图标，避免反复请求）
const realIconCache = new Map<string, string>()

/** 是否是需要显示系统真实图标的 bundle / 文件（.app 等） */
function wantsRealIcon(entry: FileEntry): boolean {
  return entry.isDirectory && /\.app$/i.test(entry.name)
}

/** 图片文件显示真实缩略图（Windows 资源管理器默认行为） */
const thumbExts = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'heic'])
function wantsThumb(entry: FileEntry): boolean {
  return !entry.isDirectory && thumbExts.has(entry.ext)
}
const thumbCache = new Map<string, string>()

export default function FileIcon({ entry, size = 44, selected = false }: { entry: FileEntry; size?: number; selected?: boolean }) {
  // Windows 选中态只改变行/项背景，图标本身保持原色（不再因选中变白）
  const color = fileColor(entry)
  const e = entry.ext
  const useReal = wantsRealIcon(entry)
  const px = Math.round(size * 2) // 2x 分辨率更清晰
  const cacheKey = `${entry.path}::${px}`
  const [realIcon, setRealIcon] = useState<string>(() => realIconCache.get(cacheKey) ?? '')
  const useThumb = wantsThumb(entry)
  const [thumb, setThumb] = useState<string>(() => thumbCache.get(entry.path) ?? '')

  useEffect(() => {
    if (!useReal) return
    const cached = realIconCache.get(cacheKey)
    if (cached !== undefined) { setRealIcon(cached); return }
    let alive = true
    window.nebula.fs.icon(entry.path, px)
      .then((url) => {
        realIconCache.set(cacheKey, url)
        if (alive) setRealIcon(url)
      })
      .catch(() => {
        realIconCache.set(cacheKey, '')
        if (alive) setRealIcon('')
      })
    return () => { alive = false }
  }, [useReal, cacheKey, entry.path, px])

  useEffect(() => {
    if (!useThumb) return
    const cached = thumbCache.get(entry.path)
    if (cached !== undefined) { setThumb(cached); return }
    let alive = true
    window.nebula.fs.preview(entry.path, entry.ext)
      .then((r) => {
        const url = r.kind === 'image' && r.data ? r.data : ''
        thumbCache.set(entry.path, url)
        if (alive) setThumb(url)
      })
      .catch(() => { thumbCache.set(entry.path, ''); if (alive) setThumb('') })
    return () => { alive = false }
  }, [useThumb, entry.path, entry.ext])

  if (useThumb && thumb) {
    return (
      <div className="file-icon file-thumb" style={{ width: size, height: size }} aria-hidden>
        <img src={thumb} width={size} height={size} style={{ display: 'block', width: '100%', height: '100%', objectFit: 'cover', borderRadius: 5 }} draggable={false} />
      </div>
    )
  }

  if (useReal && realIcon) {
    return (
      <div className="file-icon" style={{ width: size, height: size }} aria-hidden>
        <img src={realIcon} width={size} height={size} style={{ display: 'block', width: size, height: size, objectFit: 'contain' }} draggable={false} />
      </div>
    )
  }

  if (entry.isDirectory) {
    return (
      <div className="file-icon" style={{ width: size, height: size }} aria-hidden>
        <SolidFolder size={size} selected={selected} />
      </div>
    )
  }

  let Icon = FileGeneric
  if (imageExts.has(e)) Icon = FileImage
  else if (videoExts.has(e)) Icon = FileVideo2
  else if (audioExts.has(e)) Icon = FileAudio2
  else if (archiveExts.has(e)) Icon = FileArchive
  else if (codeExts.has(e)) Icon = FileCode2
  else if (sheetExts.has(e)) Icon = FileSpreadsheet
  else if (slideExts.has(e)) Icon = FileType2
  else if (docExts.has(e) || e === 'pdf') Icon = FileText

  return (
    <div
      className="file-icon"
      style={{ width: size, height: size, color }}
      aria-hidden
    >
      <Icon strokeWidth={1.6} size={size * 0.86} />
    </div>
  )
}
