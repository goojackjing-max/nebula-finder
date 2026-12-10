import Foundation
import CoreFoundation

// 系统文件查看器兼容设置：NSFileViewer + LSHandlers(public.folder)。
// 这不是替换 Finder 桌面进程，只是让支持该入口的 App 把“在访达中显示”交给星云文件。
let appID = "com.nebula.finder"
let domain = "com.apple.LaunchServices/com.apple.launchservices.secure" as CFString
let globalKey = "NSFileViewer" as CFString
let handlersKey = "LSHandlers" as CFString

let args = CommandLine.arguments
guard args.count == 3, ["status", "enable", "restore"].contains(args[1]) else {
  fputs("usage: file_viewer <status|enable|restore> <backup-file>\n", stderr)
  exit(2)
}
let action = args[1]
let backupURL = URL(fileURLWithPath: args[2])

func fail(_ message: String) -> Never {
  fputs(message + "\n", stderr)
  exit(1)
}

func readGlobal() -> Any? {
  CFPreferencesCopyValue(globalKey, kCFPreferencesAnyApplication, kCFPreferencesCurrentUser, kCFPreferencesAnyHost)
}

func readHandlers() -> [[String: Any]] {
  (CFPreferencesCopyAppValue(handlersKey, domain) as? [[String: Any]]) ?? []
}

func isFolder(_ record: [String: Any]) -> Bool {
  (record["LSHandlerContentType"] as? String) == "public.folder"
}

func isOurs(_ record: [String: Any]) -> Bool {
  isFolder(record) && (record["LSHandlerRoleAll"] as? String) == appID
}

func write(global: Any?, handlers: [[String: Any]]?) {
  if let value = global {
    CFPreferencesSetValue(globalKey, value as CFPropertyList, kCFPreferencesAnyApplication, kCFPreferencesCurrentUser, kCFPreferencesAnyHost)
  } else {
    CFPreferencesSetValue(globalKey, nil, kCFPreferencesAnyApplication, kCFPreferencesCurrentUser, kCFPreferencesAnyHost)
  }
  if let handlers {
    CFPreferencesSetAppValue(handlersKey, handlers as CFPropertyList, domain)
  } else {
    CFPreferencesSetAppValue(handlersKey, nil, domain)
  }
  let globalOK = CFPreferencesSynchronize(kCFPreferencesAnyApplication, kCFPreferencesCurrentUser, kCFPreferencesAnyHost)
  let handlerOK = CFPreferencesAppSynchronize(domain)
  if !globalOK || !handlerOK { fail("无法保存系统文件查看器设置") }
}

func loadBackup() -> [String: Any]? {
  guard FileManager.default.fileExists(atPath: backupURL.path),
        let data = try? Data(contentsOf: backupURL),
        let value = try? PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any],
        value["globalExists"] as? Bool != nil,
        value["handlersExist"] as? Bool != nil,
        value["folders"] as? [[String: Any]] != nil else { return nil }
  return value
}

func saveBackup(_ value: [String: Any]) {
  guard let data = try? PropertyListSerialization.data(fromPropertyList: value, format: .xml, options: 0) else {
    fail("无法生成设置备份")
  }
  try? FileManager.default.createDirectory(at: backupURL.deletingLastPathComponent(), withIntermediateDirectories: true)
  do {
    try data.write(to: backupURL, options: .withoutOverwriting)
    try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: backupURL.path)
  } catch {
    fail("无法写入设置备份")
  }
}

let beforeGlobal = readGlobal()
let beforeHandlers = readHandlers()
let handlersExisted = CFPreferencesCopyAppValue(handlersKey, domain) != nil
let backup = loadBackup()

if action == "status" {
  let enabled = (beforeGlobal as? String) == appID || beforeHandlers.contains(where: isOurs)
  let result: [String: Any] = [
    "enabled": enabled,
    "canRestore": enabled && backup != nil,
    "global": (beforeGlobal as? String) ?? "",
  ]
  if let data = try? JSONSerialization.data(withJSONObject: result),
     let text = String(data: data, encoding: .utf8) {
    print(text)
  }
  exit(0)
}

if action == "enable" {
  if backup == nil {
    let folders = beforeHandlers.enumerated()
      .filter { isFolder($0.element) }
      .map { ["index": $0.offset, "value": $0.element] as [String: Any] }
    saveBackup([
      "globalExists": beforeGlobal != nil,
      "global": (beforeGlobal as? String) ?? "",
      "handlersExist": handlersExisted,
      "folders": folders,
    ])
  }
  let ours: [String: Any] = ["LSHandlerContentType": "public.folder", "LSHandlerRoleAll": appID]
  let next = beforeHandlers.filter { !isFolder($0) } + [ours]
  write(global: appID, handlers: next)
} else {
  guard let backup else { fail("缺少有效的原设置备份，无法恢复") }
  var restored = beforeHandlers.filter { !isFolder($0) }
  for entry in backup["folders"] as? [[String: Any]] ?? [] {
    guard let value = entry["value"] as? [String: Any], let index = entry["index"] as? Int else { continue }
    restored.insert(value, at: min(max(index, 0), restored.count))
  }
  let globalValue: Any? = (backup["globalExists"] as? Bool) == true ? backup["global"] : nil
  let handlerValue: [[String: Any]]? = (backup["handlersExist"] as? Bool) == true ? restored : nil
  write(global: globalValue, handlers: handlerValue)
  try? FileManager.default.removeItem(at: backupURL)
}

let currentGlobal = readGlobal()
let currentHandlers = readHandlers()
let enabled = (currentGlobal as? String) == appID || currentHandlers.contains(where: isOurs)
let result: [String: Any] = [
  "enabled": enabled,
  "canRestore": enabled && loadBackup() != nil,
  "global": (currentGlobal as? String) ?? "",
]
if let data = try? JSONSerialization.data(withJSONObject: result),
   let text = String(data: data, encoding: .utf8) {
  print(text)
}
