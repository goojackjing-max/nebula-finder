import * as fs from 'fs'
import * as path from 'path'
import * as zlib from 'zlib'

/**
 * 根据 Windows「新建」菜单选择的类型，创建带真实内容的文件。
 * Office 文档（docx/xlsx/pptx）本身是 zip 包，这里生成最小但完全合法的 OOXML，
 * 保证能被 Word / Excel / PowerPoint / WPS / Pages 正常打开。
 */

const KIND_EXT: Record<string, string> = {
  txt: '.txt', md: '.md', rtf: '.rtf',
  docx: '.docx', xlsx: '.xlsx', pptx: '.pptx', pdf: '.pdf',
  js: '.js', ts: '.ts', py: '.py', java: '.java', c: '.c', cpp: '.cpp',
  go: '.go', rs: '.rs', sh: '.sh',
  json: '.json', xml: '.xml', yaml: '.yaml', csv: '.csv',
  html: '.html', css: '.css', sql: '.sql',
  bmp: '.bmp', zip: '.zip', empty: '',
}

function textContent(kind: string): string {
  switch (kind) {
    case 'md': return '# 新建文档\n'
    case 'js': return '// 新建 JavaScript 文件\n'
    case 'ts': return '// 新建 TypeScript 文件\n'
    case 'py': return '# 新建 Python 文件\n'
    case 'java': return 'public class Main {\n    public static void main(String[] args) {\n    }\n}\n'
    case 'c': return 'int main(void) {\n    return 0;\n}\n'
    case 'cpp': return '#include <iostream>\n\nint main() {\n    return 0;\n}\n'
    case 'go': return 'package main\n\nfunc main() {\n}\n'
    case 'rs': return 'fn main() {\n}\n'
    case 'sh': return '#!/bin/bash\n'
    case 'json': return '{\n  \n}\n'
    case 'xml': return '<?xml version="1.0" encoding="UTF-8"?>\n<root>\n</root>\n'
    case 'yaml': return '# 新建 YAML 文件\n'
    case 'csv': return ''
    case 'html': return '<!DOCTYPE html>\n<html lang="zh-CN">\n<head>\n  <meta charset="UTF-8">\n  <title>新建文档</title>\n</head>\n<body>\n</body>\n</html>\n'
    case 'css': return '/* 新建 CSS 样式表 */\n'
    case 'sql': return '-- 新建 SQL 文件\n'
    default: return ''
  }
}

/* ---------- 最小 ZIP 写入器（store，无压缩），用于 OOXML ---------- */

function crc32(buf: Buffer): number {
  let table = crc32.table
  if (!table) {
    table = crc32.table = new Int32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      table[n] = c
    }
  }
  let crc = -1
  for (let i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ table[(crc ^ buf[i]) & 0xff]
  return (crc ^ -1) >>> 0
}
namespace crc32 { export let table: Int32Array }

interface ZipEntry { name: string; data: Buffer }

function makeZip(entries: ZipEntry[]): Buffer {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8')
    const data = e.data
    const crc = crc32(data)
    const local = Buffer.alloc(30 + nameBuf.length + data.length)
    local.writeUInt32LE(0x04034b50, 0)      // signature
    local.writeUInt16LE(20, 4)              // version needed
    local.writeUInt16LE(0x0800, 6)          // flags: UTF-8
    local.writeUInt16LE(0, 8)               // compression: store
    local.writeUInt16LE(0, 10)              // mod time
    local.writeUInt16LE(0x2821, 12)         // mod date (2020-01-01)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    local.writeUInt16LE(0, 28)
    nameBuf.copy(local, 30)
    data.copy(local, 30 + nameBuf.length)
    locals.push(local)

    const central = Buffer.alloc(46 + nameBuf.length)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(0x031e, 4)        // version made by
    central.writeUInt16LE(20, 6)            // version needed
    central.writeUInt16LE(0x0800, 8)        // flags
    central.writeUInt16LE(0, 10)            // compression
    central.writeUInt16LE(0, 12)
    central.writeUInt16LE(0x2821, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(nameBuf.length, 28)
    central.writeUInt16LE(0, 30)
    central.writeUInt16LE(0, 32)
    central.writeUInt16LE(0, 34)
    central.writeUInt16LE(0, 36)
    central.writeUInt32LE(0, 38)
    central.writeUInt32LE(offset, 42)
    nameBuf.copy(central, 46)
    centrals.push(central)

    offset += local.length
  }

  const centralSize = centrals.reduce((s, b) => s + b.length, 0)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralSize, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)

  return Buffer.concat([...locals, ...centrals, eocd])
}

function docxBuffer(): Buffer {
  return makeZip([
    { name: '[Content_Types].xml', data: Buffer.from('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>') },
    { name: '_rels/.rels', data: Buffer.from('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>') },
    { name: 'word/document.xml', data: Buffer.from('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p/></w:body></w:document>') },
  ])
}

function xlsxBuffer(): Buffer {
  return makeZip([
    { name: '[Content_Types].xml', data: Buffer.from('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>') },
    { name: '_rels/.rels', data: Buffer.from('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>') },
    { name: 'xl/workbook.xml', data: Buffer.from('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>') },
    { name: 'xl/_rels/workbook.xml.rels', data: Buffer.from('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>') },
    { name: 'xl/worksheets/sheet1.xml', data: Buffer.from('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData/></worksheet>') },
  ])
}

function pptxBuffer(): Buffer {
  return makeZip([
    { name: '[Content_Types].xml', data: Buffer.from('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/></Types>') },
    { name: '_rels/.rels', data: Buffer.from('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>') },
    { name: 'ppt/presentation.xml', data: Buffer.from('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst><p:sldSz cx="9144000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>') },
    { name: 'ppt/_rels/presentation.xml.rels', data: Buffer.from('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/></Relationships>') },
    { name: 'ppt/slides/slide1.xml', data: Buffer.from('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree/></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>') },
  ])
}

function pdfBuffer(): Buffer {
  // 最小合法空白 PDF（单页）
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << >> >>\nendobj\n',
  ]
  let body = '%PDF-1.4\n'
  const offsets: number[] = []
  for (const o of objects) {
    offsets.push(Buffer.byteLength(body))
    body += o
  }
  const xref = Buffer.byteLength(body)
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const off of offsets) body += `${String(off).padStart(10, '0')} 00000 n \n`
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(body, 'latin1')
}

function bmpBuffer(): Buffer {
  // 最小合法 1x1 白色 24 位位图
  const header = Buffer.alloc(54)
  header.write('BM', 0, 'ascii')
  header.writeUInt32LE(54 + 4, 2)      // file size = 54 + 4 bytes pixel (padded)
  header.writeUInt32LE(54, 10)         // pixel data offset
  header.writeUInt32LE(40, 14)         // DIB header size
  header.writeInt32LE(1, 18)           // width
  header.writeInt32LE(1, 22)           // height
  header.writeUInt16LE(1, 26)          // planes
  header.writeUInt16LE(24, 28)         // bits per pixel
  header.writeUInt32LE(0, 30)          // compression: BI_RGB
  header.writeUInt32LE(4, 34)          // image size
  return Buffer.concat([header, Buffer.from([0xff, 0xff, 0xff, 0x00])])
}

/** 创建文件，返回最终完整路径 */
export function createNewFile(parent: string, name: string, kind: string): string {
  const ext = KIND_EXT[kind] ?? ''
  const finalName = kind === 'empty' || ext === ''
    ? name
    : (name.toLowerCase().endsWith(ext) ? name : `${name}${ext}`)
  const target = path.join(parent, finalName)
  if (fs.existsSync(target)) throw new Error('同名文件已存在')

  let data: Buffer
  switch (kind) {
    case 'docx': data = docxBuffer(); break
    case 'xlsx': data = xlsxBuffer(); break
    case 'pptx': data = pptxBuffer(); break
    case 'pdf': data = pdfBuffer(); break
    case 'bmp': data = bmpBuffer(); break
    case 'zip': data = makeZip([]); break // 合法空 zip
    default: data = Buffer.from(textContent(kind), 'utf8')
  }
  fs.writeFileSync(target, data)
  return target
}
