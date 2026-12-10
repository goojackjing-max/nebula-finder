import type { LucideIcon } from 'lucide-react'
import {
  FileText, FileCode2, FileJson, FileCode, FileSpreadsheet, Presentation,
  FileType2, File, Image, Braces, Hash, TerminalSquare, Database, FileInput,
  Palette, Bold, FileArchive,
} from 'lucide-react'

/**
 * Windows 11「新建」菜单的文件类型清单。
 * kind 作为 IPC 参数传给主进程，用于决定扩展名与初始内容。
 */
export interface NewFileType {
  kind: string
  label: string
  ext: string
  icon: LucideIcon
  /** Windows 新建菜单里的分组标题 */
  group?: string
}

/** 分组顺序（Windows 资源管理器「新建」子菜单的排布） */
export const NEW_FILE_GROUPS: string[] = [
  '常用',
  '文档',
  '编程与脚本',
  '数据与标记',
  '其他',
]

export const NEW_FILE_TYPES: NewFileType[] = [
  // 常用
  { kind: 'txt', label: '文本文档', ext: '.txt', icon: FileText, group: '常用' },
  { kind: 'md', label: 'Markdown 文档', ext: '.md', icon: FileCode2, group: '常用' },
  { kind: 'rtf', label: 'RTF 文档', ext: '.rtf', icon: FileType2, group: '常用' },
  // 文档
  { kind: 'docx', label: 'Microsoft Word 文档', ext: '.docx', icon: FileType2, group: '文档' },
  { kind: 'xlsx', label: 'Microsoft Excel 工作表', ext: '.xlsx', icon: FileSpreadsheet, group: '文档' },
  { kind: 'pptx', label: 'Microsoft PowerPoint 演示文稿', ext: '.pptx', icon: Presentation, group: '文档' },
  { kind: 'pdf', label: 'PDF 文档', ext: '.pdf', icon: FileInput, group: '文档' },
  // 编程与脚本
  { kind: 'js', label: 'JavaScript 文件', ext: '.js', icon: FileCode, group: '编程与脚本' },
  { kind: 'ts', label: 'TypeScript 文件', ext: '.ts', icon: FileCode, group: '编程与脚本' },
  { kind: 'py', label: 'Python 文件', ext: '.py', icon: FileCode, group: '编程与脚本' },
  { kind: 'java', label: 'Java 文件', ext: '.java', icon: FileCode, group: '编程与脚本' },
  { kind: 'c', label: 'C 源文件', ext: '.c', icon: FileCode, group: '编程与脚本' },
  { kind: 'cpp', label: 'C++ 源文件', ext: '.cpp', icon: FileCode, group: '编程与脚本' },
  { kind: 'go', label: 'Go 文件', ext: '.go', icon: FileCode, group: '编程与脚本' },
  { kind: 'rs', label: 'Rust 文件', ext: '.rs', icon: FileCode, group: '编程与脚本' },
  { kind: 'sh', label: 'Shell 脚本', ext: '.sh', icon: TerminalSquare, group: '编程与脚本' },
  // 数据与标记
  { kind: 'json', label: 'JSON 文件', ext: '.json', icon: Braces, group: '数据与标记' },
  { kind: 'xml', label: 'XML 文件', ext: '.xml', icon: FileCode2, group: '数据与标记' },
  { kind: 'yaml', label: 'YAML 文件', ext: '.yaml', icon: Hash, group: '数据与标记' },
  { kind: 'csv', label: 'CSV 文件', ext: '.csv', icon: Database, group: '数据与标记' },
  { kind: 'html', label: 'HTML 文档', ext: '.html', icon: Palette, group: '数据与标记' },
  { kind: 'css', label: 'CSS 样式表', ext: '.css', icon: Bold, group: '数据与标记' },
  { kind: 'sql', label: 'SQL 文件', ext: '.sql', icon: Database, group: '数据与标记' },
  // 其他
  { kind: 'bmp', label: '位图图像', ext: '.bmp', icon: Image, group: '其他' },
  { kind: 'zip', label: '压缩文件夹', ext: '.zip', icon: FileArchive, group: '其他' },
  { kind: 'empty', label: '空文件', ext: '', icon: File, group: '其他' },
]

export function findNewFileType(kind: string): NewFileType | undefined {
  return NEW_FILE_TYPES.find((t) => t.kind === kind)
}

export function defaultNameFor(kind: string): string {
  const map: Record<string, string> = {
    txt: '新建文本文档', md: '新建文档', rtf: '新建文档',
    docx: '新建文档', xlsx: '新建工作表', pptx: '新建演示文稿', pdf: '新建文档',
    js: '新建 JavaScript 文件', ts: '新建 TypeScript 文件', py: '新建 Python 文件',
    java: '新建 Java 文件', c: '新建 C 源文件', cpp: '新建 C++ 源文件',
    go: '新建 Go 文件', rs: '新建 Rust 文件', sh: '新建 Shell 脚本',
    json: '新建 JSON 文件', xml: '新建 XML 文件', yaml: '新建 YAML 文件',
    csv: '新建 CSV 文件', html: '新建 HTML 文档', css: '新建 CSS 样式表',
    sql: '新建 SQL 文件', bmp: '新建图像', zip: '新建压缩文件夹', empty: '新建文件',
  }
  return map[kind] || '新建文件'
}
