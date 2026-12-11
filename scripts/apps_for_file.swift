import AppKit
import Foundation

// 列出「能够打开指定文件」的应用（Windows「打开方式」语义）：
// 通过 LaunchServices / NSWorkspace 按文件类型筛选，而非罗列所有已安装应用。
// 用法：apps_for_file <文件路径>
// 输出：
//   DEFAULT\t<bundleId>\t<名称>             当前系统默认应用（可能没有）
//   APP\t<名称>\t<app路径>\t<bundleId>      每个能打开该文件的应用

let args = CommandLine.arguments
guard args.count >= 2 else {
    print("ERR 缺少文件路径")
    exit(2)
}
let p = args[1]
let url = URL(fileURLWithPath: p)
let ws = NSWorkspace.shared

func appInfo(_ u: URL) -> (String, String, String) {
    let bid = Bundle(url: u)?.bundleIdentifier ?? ""
    var name = ""
    if let b = Bundle(url: u) {
        name = (b.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String) ?? ""
        if name.isEmpty { name = (b.object(forInfoDictionaryKey: "CFBundleName") as? String) ?? "" }
    }
    if name.isEmpty { name = u.deletingPathExtension().lastPathComponent }
    // 显示用户能识别的完整产品名称，而不是内部短名（Code -> Visual Studio Code）
    if bid == "com.microsoft.VSCode" { name = "Visual Studio Code" }
    return (name, u.path, bid)
}

// LaunchServices 会把「脚本编辑器」注册成纯文本处理器，但它实际用于 AppleScript，
// 不适合作为 txt/md 等普通文档的「打开方式」，从 Windows 式文件关联列表中排除。
func isUnsuitableForDocuments(_ u: URL) -> Bool {
    guard let bid = Bundle(url: u)?.bundleIdentifier else { return false }
    return bid == "com.apple.ScriptEditor2"
}

// 默认应用
if let def = ws.urlForApplication(toOpen: url) {
    let i = appInfo(def)
    print("DEFAULT\t\(i.2)\t\(i.0)")
}

// 能打开该文件类型的所有应用（macOS 12+）
var seen = Set<String>()
let candidates = ws.urlsForApplications(toOpen: url)
for u in candidates {
    if isUnsuitableForDocuments(u) { continue }
    let i = appInfo(u)
    let key = i.2.isEmpty ? i.1 : i.2
    if seen.contains(key) { continue }
    seen.insert(key)
    print("APP\t\(i.0)\t\(i.1)\t\(i.2)")
}
