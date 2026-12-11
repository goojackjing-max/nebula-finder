import Foundation
import AppKit
import UniformTypeIdentifiers

// 用法: set_default_app <filePath> <bundleId|appPath> [uti]
// 用 macOS 12+ 的 NSWorkspace.setDefaultApplication 设置某文件类型的默认 App
// （该方法会触发系统同意弹窗，是新版 macOS 上真正生效的方式）。
// 成功输出: OK <uti> -> <bundleId>
// 失败输出: ERR <reason> 并退出非 0
let args = CommandLine.arguments
guard args.count >= 3 else {
    print("ERR usage: set_default_app <filePath> <bundleId|appPath> [uti]")
    exit(2)
}
let filePath = args[1]
let appArg = args[2]
let explicitUTI = args.count >= 4 ? args[3] : ""

guard FileManager.default.fileExists(atPath: filePath) else {
    print("ERR file not found")
    exit(2)
}

// 定位目标 App 的 bundle 与 URL
var appURL: URL? = nil
var bundleIdResolved = appArg
if appArg.hasSuffix(".app") {
    appURL = URL(fileURLWithPath: appArg)
    if let b = Bundle(path: appArg)?.bundleIdentifier { bundleIdResolved = b }
} else if let u = NSWorkspace.shared.urlForApplication(withBundleIdentifier: appArg) {
    appURL = u
} else if let u = NSWorkspace.shared.urlForApplication(toOpen: URL(fileURLWithPath: filePath)) as URL?,
          appArg.isEmpty {
    appURL = u
}
guard let targetApp = appURL else {
    print("ERR app not found: \(appArg)")
    exit(3)
}

// 计算文件 UTI：优先显式给定（消除 .ts 歧义），否则按 URL 内容类型
var contentType: UTType? = nil
if !explicitUTI.isEmpty {
    contentType = UTType(explicitUTI)
}
if contentType == nil {
    let fileUrl = URL(fileURLWithPath: filePath)
    contentType = try? fileUrl.resourceValues(forKeys: [.contentTypeKey]).contentType
}
if contentType == nil {
    let ext = (filePath as NSString).pathExtension
    if !ext.isEmpty { contentType = UTType(filenameExtension: ext) }
}
guard let uti = contentType else {
    print("ERR cannot determine file type")
    exit(4)
}

// 现代 API：异步设置，可能弹系统同意框；用信号量同步等待结果
let sem = DispatchSemaphore(value: 0)
var failure: Error? = nil
NSWorkspace.shared.setDefaultApplication(at: targetApp, toOpen: uti) { error in
    failure = error
    sem.signal()
}
if sem.wait(timeout: .now() + 30) == .timedOut {
    print("ERR timeout waiting for user consent")
    exit(5)
}
if let e = failure {
    print("ERR \(e.localizedDescription)")
    exit(6)
}
print("OK \(uti.identifier) -> \(bundleIdResolved)")
