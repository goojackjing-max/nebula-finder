import Foundation
import AppKit
import CoreGraphics

// 隐私合规：不直接读取 ~/.Trash / .Trashes（那些目录受 TCC 保护，需要
// 「完全磁盘访问权限」，而 macOS 27 的授权弹窗只给「取消」，用户根本授不上）。
// 改为让访达用自己已有的系统权限列举废纸篓——这正是 Finder 显示废纸篓时做的事。
// 主 App 已持有访达自动化授权（守卫自测 SELFTEST_OK 证明），helper 作为其子进程
// 继承同一 responsible process，因此无需任何额外授权。
if CommandLine.arguments.contains("--list-trash") {
    // 主进程把 ~/.Trash 与各卷 .Trashes/<uid> 都传进来。
    // Finder 的 `trash` 只代表启动卷废纸篓，跨卷项必须用真实路径逐个询问 Finder。
    let trashPaths = Array(CommandLine.arguments.dropFirst().filter { $0 != "--list-trash" })
    let pathList = trashPaths.map { p in
        "\"" + p.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"") + "\""
    }.joined(separator: ", ")
    let source = """
    -- POSIX file 是 StandardAdditions 命令，必须离开 Finder tell 块构造 alias，
    -- 否则 Finder 会把它解释成自己的术语，无法强制转换为 alias。
    set tabChar to ASCII character 9
    set lfChar to ASCII character 10
    set oldTID to AppleScript's text item delimiters
    set trashAliases to {}
    repeat with tp in {\(pathList)}
      try
        set pstr to tp as text
        set end of trashAliases to ((POSIX file pstr) as alias)
      end try
    end repeat
    tell application "Finder"
      set epoch to (current date)
      set time of epoch to 0
      set day of epoch to 1
      set month of epoch to January
      set year of epoch to 1970
      set out to ""
      set dbg to ""
      repeat with trashFolder in trashAliases
        try
          set trashText to trashFolder as text
          set nItems to count of items of trashFolder
          set theItems to items of trashFolder
          set dbg to dbg & trashText & "=" & nItems & "/list=" & (count of theItems) & lfChar
          repeat with itm in theItems
            try
              set p to POSIX path of (itm as alias)
              set n to name of itm
              set sz to 0
              try
                set sz to (size of itm) as integer
              end try
              set secs to 0
              try
                set secs to ((modification date of itm) - epoch) as integer
              end try
              set k to ""
              try
                set k to (class of itm) as text
              end try
              set AppleScript's text item delimiters to {tabChar}
              set rec to {p, n, sz, secs, k}
              set out to out & (rec as text) & lfChar
            on error itemErr
              set dbg to dbg & "ITEM!ERR " & itemErr & lfChar
            end try
          end repeat
        on error errmsg
          set dbg to dbg & (trashFolder as text) & "!ERR " & errmsg & lfChar
        end try
      end repeat
      set AppleScript's text item delimiters to oldTID
      return dbg & "---" & lfChar & out
    end tell
    """
    var appleErr: NSDictionary?
    let full = NSAppleScript(source: source)?.executeAndReturnError(&appleErr).stringValue ?? ""
    if let e = appleErr {
        print("ERR|" + (e[NSAppleScript.errorMessage] as? String ?? "unknown"))
        exit(1)
    }
    // 调试行在主进程日志里可见，正式条目仍只用 BEGIN/END 之间的内容。
    if let sep = full.range(of: "---\n") {
        print("TRASH_DEBUG|\(full[full.startIndex..<sep.lowerBound])")
        let body = String(full[sep.upperBound...])
        print("TRASH_DEBUG|RAW len=\(body.count) head=\(body.prefix(300).replacingOccurrences(of: "\n", with: "\\n"))")
    }
    let result = String(full[full.range(of: "---\n")!.upperBound...])
    print("TRASH_ITEMS_BEGIN")
    print(result, terminator: "")
    print("TRASH_ITEMS_END")
    exit(0)
}

// 免授权·极速访达接管守卫
// ------------------------------------------------------------------
// 目标：点 Dock 废纸篓时，访达窗口刚冒头就被瞬间关掉并转到星云文件，
//       用户几乎看不到访达闪现。全程不依赖「辅助功能」或任何 TCC 授权。
//
// 为什么不再用 CGEventTap 事前拦截：
//   CGEventTap 需要「辅助功能」授权，macOS 26/27 把它改成了「系统及 App
//   保护覆盖」的复杂界面，用户反复授权都无法落到 App 上（实测 helper 从
//   App 内启动始终 NEED_A11Y，但从终端启动 TAP_OK——权限没绑到 App）。
//   这条路在 macOS 27 上是死结，故彻底放弃。
//
// 本方案只用两样免授权能力：
//   1) CGWindowListCopyWindowInfo —— 公开 API，高频(~25ms)检测访达浏览窗口
//      是否出现，无需任何授权。
//   2) 进程内 NSAppleScript（预编译一次，复用）—— 首次编译后每次执行 3~17ms，
//      比主进程每次新建 osascript 进程(~246ms)快一个数量级。
//      自动化控制访达的授权由主 App 持有（NSAppleEventsUsageDescription），
//      helper 是主 App 的子进程、继承同一 responsible process。
//
// 输出协议（stdout，逐行）：
//   READY              启动完成
//   FRONT|<path>|<sel> 读到访达前台窗口路径并已关闭该窗口，主进程据此转接
//   ERR|<msg>          脚本异常（用于诊断）
// ------------------------------------------------------------------

let ws = NSWorkspace.shared
let infoKey = NSWorkspace.applicationUserInfoKey

func emit(_ s: String) {
    print(s)
    fflush(stdout)
}

// 预编译一次，之后复用执行——这是把延迟从 ~246ms 压到 ~10ms 的关键。
let readAndCloseSource = """
with timeout of 2 seconds
  tell application "Finder"
    try
      if (count of Finder windows) > 0 then
        set fw to front Finder window
        set p to ""
        try
          set p to POSIX path of (target of fw as alias)
        end try
        if p is "" then
          try
            set p to POSIX path of ((target of fw) as text)
          end try
        end if
        set sel to ""
        try
          set theSel to selection
          if (count of theSel) > 0 then set sel to POSIX path of (item 1 of theSel as alias)
        end try
        -- 关掉前台窗口：先试 close front window，再兜底 close every window。
        -- 记录是否真的关掉（关窗后窗口数），随 FRONT 信号回传供诊断。
        set closeErr to ""
        try
          close fw
        on error errmsg
          set closeErr to errmsg
          try
            close every Finder window
          end try
        end try
        delay 0.02
        set remaining to (count of Finder windows)
        return "FRONT|" & p & "|" & sel & "|" & remaining & "|" & closeErr
      end if
    end try
  end tell
end timeout
return ""
"""
let readAndCloseScript = NSAppleScript(source: readAndCloseSource)

// 找到访达进程的 PID —— 用 bundle id 判断，语言无关。
// 关键：中文系统下 CGWindowList 的 kCGWindowOwnerName 是「访达」而非 "Finder"，
// 旧代码写死匹配 "Finder" 导致 helper 在所有中文系统上永远检测不到访达窗口。
func finderPID() -> pid_t? {
    NSWorkspace.shared.runningApplications
        .first(where: { $0.bundleIdentifier == "com.apple.finder" })?
        .processIdentifier
}

// CGWindowList 快速探测：是否存在「访达浏览窗口」（layer 0 且尺寸像窗口）。
// 纯读窗口元数据，无需辅助功能授权。用 PID 而非本地化的 owner name 判断。
func finderBrowserWindowVisible() -> Bool {
    guard let fpid = finderPID() else { return false }
    let opts: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
    guard let list = CGWindowListCopyWindowInfo(opts, kCGNullWindowID) as? [[String: Any]] else { return false }
    for w in list {
        guard let pid = w[kCGWindowOwnerPID as String] as? Int, pid == Int(fpid) else { continue }
        guard let layer = w[kCGWindowLayer as String] as? Int, layer == 0 else { continue }
        // 排除极小的辅助视图，只认像浏览窗口的（宽 > 300、高 > 200）
        if let b = w[kCGWindowBounds as String] as? [String: Any],
           let width = b["Width"] as? Double, let height = b["Height"] as? Double,
           width > 300 && height > 200 {
            return true
        }
    }
    return false
}

// 主循环：高频探测；一旦发现访达窗口，立即用进程内脚本读路径+关窗。
// 关键：关窗脚本每次检测到窗口都执行（访达可能在被关后于数百毫秒内重开同一个
// 废纸篓窗口——实测它的窗口能停留约 400ms）。绝不能用长 sleep 静默期，那会让
// 重开的窗口没人关、直接显示出来。只对"转接主进程"做时间去重，避免开多个标签。
let pollInterval: TimeInterval = 0.012
let redirectDedupWindow: TimeInterval = 1.5
var lastFrontEmitTime: TimeInterval = 0
var lastFrontPath = ""

emit("READY")
// 启动自测：用进程内脚本读一次访达窗口数，确认自动化授权链是否可用。
// 输出 SELFTEST_OK<n> 或 SELFTEST_ERR<msg>，主进程写日志，便于诊断。
do {
    let probe = NSAppleScript(source: "tell application \"Finder\" to count of windows")!
    var perr: NSDictionary?
    let desc = probe.executeAndReturnError(&perr)
    if let e = perr {
        emit("SELFTEST_ERR|" + (e[NSAppleScript.errorMessage] as? String ?? "unknown"))
    } else {
        emit("SELFTEST_OK|" + (desc.stringValue ?? "?"))
    }
    // 只读自测：报告访达 PID（确认 PID 判断链路就绪）。
    // 注意：绝不能在这里"临时开窗再关"——那会让用户每次启动都看到访达闪一下，
    // 反而制造了我们要消除的闪现。检测能力由主循环的真实命中来验证。
    if let fp = finderPID() {
        emit("SELFTEST_PID|finderPid=\(fp)")
    }
}
while true {
    if finderBrowserWindowVisible() {
        var err: NSDictionary?
        let out = readAndCloseScript?.executeAndReturnError(&err).stringValue ?? ""
        if let e = err, out.isEmpty {
            emit("ERR|" + (e[NSAppleScript.errorMessage] as? String ?? "unknown"))
        } else if out.hasPrefix("FRONT|") {
            // 窗口已经在上面的脚本里被 close 掉了。这里只决定是否通知主进程转接：
            // 同一路径在 1.5 秒内只转接一次，避免访达重开窗口导致重复开标签；
            // 但绝不 sleep——循环继续高频检测，访达若重开窗口会立刻再次被关。
            let parts = out.split(separator: "|")
            let p = parts.count > 1 ? String(parts[1]) : ""
            let now = Date().timeIntervalSinceReferenceDate
            if p != lastFrontPath || now - lastFrontEmitTime > redirectDedupWindow {
                emit(out)
                lastFrontPath = p
                lastFrontEmitTime = now
            }
        }
    }
    Thread.sleep(forTimeInterval: pollInterval)
}
