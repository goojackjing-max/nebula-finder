import AppKit
import Foundation

// 用法: app_icon <path> <px>
// 输出: 单行 base64 PNG（已缩放到 px×px）；失败时 stderr 输出 ERROR: 并退出非 0。
// 通过 NSWorkspace 获取系统关联图标，.app 及各文档类型都能拿到真实图标。
let args = CommandLine.arguments
guard args.count >= 3, let sizeF = Double(args[2]), sizeF > 0 else {
    FileHandle.standardError.write("ERROR: usage app_icon <path> <px>\n".data(using: .utf8)!)
    exit(2)
}
let target = args[1]
let px = max(16, min(256, Int(sizeF)))

let icon = NSWorkspace.shared.icon(forFile: target)
let canvas = NSImage(size: NSSize(width: px, height: px))
canvas.lockFocus()
icon.draw(in: NSRect(x: 0, y: 0, width: px, height: px),
          from: NSRect(origin: .zero, size: icon.size),
          operation: .sourceOver, fraction: 1.0)
canvas.unlockFocus()

guard let tiff = canvas.tiffRepresentation,
      let rep = NSBitmapImageRep(data: tiff),
      let png = rep.representation(using: .png, properties: [:]) else {
    FileHandle.standardError.write("ERROR: no png\n".data(using: .utf8)!)
    exit(1)
}
FileHandle.standardOutput.write(png.base64EncodedData())
exit(0)
