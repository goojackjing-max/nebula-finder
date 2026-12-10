import Foundation
import CoreServices

// 用法: ls_default <bundleId|restore|query> <uti...>
//   bundleId : 设为指定应用
//   restore  : 恢复为 com.apple.finder
//   query    : 仅查询当前默认处理器
let args = CommandLine.arguments
guard args.count >= 2 else {
    print("usage: ls_default <bundleId|restore|query> <uti...>"); exit(2)
}
let target = args[1]
let utis = Array(args.dropFirst(2))
guard !utis.isEmpty else {
    print("usage: ls_default <bundleId|restore> <uti...>"); exit(2)
}
for u in utis {
    let uti = u as CFString
    if target == "query" {
        let cur = LSCopyDefaultRoleHandlerForContentType(uti, .all)?.takeRetainedValue() as String?
        print("QUERY \(u) -> \(cur ?? "(none)")")
        continue
    }
    let bundleId = (target == "restore") ? "com.apple.finder" : target
    let result = LSSetDefaultRoleHandlerForContentType(uti, .all, bundleId as CFString)
    if result == noErr {
        let cur = LSCopyDefaultRoleHandlerForContentType(uti, .all)?.takeRetainedValue() as String?
        print("OK  \(u) -> \(cur ?? "?")")
    } else {
        print("ERR \(u) -> \(bundleId) (oserr \(result))")
    }
}
