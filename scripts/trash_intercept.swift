import Cocoa
import ApplicationServices

// Dock 废纸篓「事前拦截」helper
// ------------------------------------------------------------------
// 背景：Dock 废纸篓图标是 macOS 硬编码直接唤起 Finder 的，跟 NSFileViewer
// 无关。任何"事后"方案（等访达窗口画出来再关掉）都会有几百毫秒延迟，
// 用户必然看到访达闪一下。
// 原理：用 CGEventTap 在鼠标按下的瞬间拦截点击事件。若点击落在 Dock
// 废纸篓图标区域内，就吞掉事件（返回 nil）——Finder 根本不会被唤起，
// 同时输出 TRASH_CLICKED，主进程据此在星云文件里直接打开废纸篓。
// 前提：本进程需「辅助功能」权限（AXIsProcessTrusted）。主进程负责引导
// 用户在 系统设置 → 隐私与安全性 → 辅助功能 中勾选星云文件。

func emit(_ s: String) {
    print(s)
    fflush(stdout)
}

// 收集 Dock 废纸篓图标的所有 AX 元素框（容器 + 内部图标），命中任意一个即拦截。
// 图标框会随鼠标悬停放大、Dock 位置/分辨率变化而变，故需定期刷新。
func trashFrames() -> [CGRect] {
    guard let dock = NSWorkspace.shared.runningApplications.first(where: { $0.bundleIdentifier == "com.apple.dock" }) else { return [] }
    let ax = AXUIElementCreateApplication(dock.processIdentifier)
    func attr(_ el: AXUIElement, _ name: String) -> Any? {
        var v: CFTypeRef?
        AXUIElementCopyAttributeValue(el, name as CFString, &v)
        return v
    }
    func kids(_ el: AXUIElement) -> [AXUIElement] {
        guard let a = attr(el, kAXChildrenAttribute) as? [AXUIElement] else { return [] }
        return a
    }
    func desc(_ el: AXUIElement) -> String {
        return (attr(el, kAXDescriptionAttribute) as? String) ?? (attr(el, kAXTitleAttribute) as? String) ?? ""
    }
    var out: [CGRect] = []
    func walk(_ el: AXUIElement, _ depth: Int) {
        let d = desc(el)
        if d.lowercased().contains("trash") || d.contains("废纸篓") {
            if let p = attr(el, kAXPositionAttribute), let s = attr(el, kAXSizeAttribute) {
                let pv = p as! AXValue, sv = s as! AXValue
                var pt = CGPoint.zero, sz = CGSize.zero
                if AXValueGetValue(pv, .cgPoint, &pt) && AXValueGetValue(sv, .cgSize, &sz), sz.width > 0 {
                    out.append(CGRect(origin: pt, size: sz))
                }
            }
        }
        if depth < 4 { for c in kids(el) { walk(c, depth + 1) } }
    }
    walk(ax, 0)
    return out
}

// 辅助功能权限：不再由本 helper 自行检测/弹框。
// 原因：本进程是 Electron App spawn 的独立二进制，AXIsProcessTrusted() 检查的是
// "本进程"的 TCC 身份，与真正被授权的主 App（responsible process）不一致，
// 导致主 App 明明已授权、helper 却一直误报 NEED_A11Y。
// 现改为：授权一律由 Electron 主进程用官方 systemPreferences API 负责；
// 本 helper 只管尝试建 tap —— CGEventTapCreate 成功即代表权限到位，
// 失败则输出 NEED_A11Y 并每 2 秒重试，直到主进程授权后建 tap 成功。
// 注意：不在这里弹授权框，避免弹出归属错误、用户永远授不上的那个对话框。

var frames = trashFrames()
// 累积所有曾出现过的框（静止态 + 悬停放大态）。Dock 图标会随鼠标悬停放大，
// 单一时刻的框必然漏判另一状态，故取并集。
var allFrames: [CGRect] = frames
func remember(_ fs: [CGRect]) {
    for f in fs {
        if !allFrames.contains(f) { allFrames.append(f) }
    }
}
var lastDiag: TimeInterval = 0
emit("FRAMES \(frames.map { "(\(Int($0.minX)),\(Int($0.minY)),\(Int($0.width)),\(Int($0.height)))" }.joined(separator: " "))")

// 高频刷新图标坐标，并把每种状态的框并入历史集合
Timer.scheduledTimer(withTimeInterval: 0.35, repeats: true) { _ in
    let fresh = trashFrames()
    if !fresh.isEmpty { frames = fresh; remember(fresh) }
}

var gTap: CFMachPort?

let callback: CGEventTapCallBack = { proxy, type, event, _ in
    // 系统可能因超时/用户输入禁用 tap，立即重新启用，否则拦截会静默失效
    if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
        if let t = gTap { CGEvent.tapEnable(tap: t, enable: true) }
        emit("TAP_REENABLED")
        return nil
    }
    if type == .leftMouseDown {
        let loc = event.location
        // 点击瞬间实时重读坐标（原来 1.5s 定时刷新太慢：点击时 Dock 已放大，
        // 用的却是放大前的旧框，导致漏判）。同时并入历史框集合。
        let live = trashFrames()
        let check = live.isEmpty ? allFrames : (allFrames + live)
        var hit = false
        // 容差收紧到 ±8：废纸篓框 x≈2412~2489，±8 后左边界≈2404，
        // 不会碰到左边紧邻的 Chrome 图标(2301~2378)。原 ±24 过宽。
        for f in check {
            if loc.x >= f.minX - 8 && loc.x <= f.maxX + 8 && loc.y >= f.minY - 8 && loc.y <= f.maxY + 8 {
                hit = true
                break
            }
        }
        // 兜底：废纸篓恒定在屏幕右下角 Dock 最右端。
        // 【重要修复】原兜底区宽达 270px（x>=2290），把废纸篓左边 2~3 个软件
        // 图标(2301~2378)全吞掉，导致「点软件弹出废纸篓」。收紧为紧贴图标的
        // 90x100 区域：以实时 AX 框为准；拿不到时才用右下角保守框。
        if !hit {
            let disp = CGDisplayBounds(CGMainDisplayID())
            if let anchor = live.first ?? allFrames.first {
                // 以 AX 框为锚，向外扩 10px（兼容悬停放大）
                if loc.x >= anchor.minX - 10 && loc.x <= anchor.maxX + 10 &&
                   loc.y >= anchor.minY - 10 && loc.y <= anchor.maxY + 10 {
                    hit = true
                }
            } else {
                // 完全读不到 AX 时的最后兜底：右下角一个图标大小(90x100)，
                // 从屏幕右边界往左仅 90px，绝不覆盖相邻软件图标。
                let distFromBottom = disp.height - loc.y
                if loc.x >= disp.maxX - 90 && distFromBottom <= 100 && distFromBottom >= 0 {
                    hit = true
                }
            }
        }
        // 限流诊断：每秒最多一条，便于确认真实点击坐标是否命中（不刷屏）
        let now = Date().timeIntervalSince1970
        if now - lastDiag > 1.0 {
            emit("DEBUG_CLICK \(Int(loc.x)),\(Int(loc.y)) frames=\(check.count) hit=\(hit)")
            lastDiag = now
        }
        if hit {
            emit("TRASH_CLICKED \(Int(loc.x)),\(Int(loc.y))")
            return nil  // 吞掉事件：Finder 不会被唤起
        }
    }
    return Unmanaged.passUnretained(event)
}

let mask: CGEventMask = (1 << CGEventType.leftMouseDown.rawValue) |
                        (1 << CGEventType.tapDisabledByTimeout.rawValue) |
                        (1 << CGEventType.tapDisabledByUserInput.rawValue)

// 建 tap：未授权会返回 nil。循环重试，用户完成授权后自动进入 TAP_OK，
// 全程不需要重启 App、也不需要 helper 自己弹任何授权框。
var tap: CFMachPort?
while tap == nil {
    tap = CGEvent.tapCreate(tap: .cghidEventTap, place: .headInsertEventTap,
                            options: .defaultTap, eventsOfInterest: mask,
                            callback: callback, userInfo: nil)
    if tap == nil {
        emit("NEED_A11Y")
        Thread.sleep(forTimeInterval: 2.0)
    }
}
let activeTap = tap!   // 循环退出时 tap 必已建成
gTap = activeTap
emit("TAP_OK")
let src = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, activeTap, 0)
CFRunLoopAddSource(CFRunLoopGetCurrent(), src, .commonModes)
CGEvent.tapEnable(tap: activeTap, enable: true)
RunLoop.current.run()
