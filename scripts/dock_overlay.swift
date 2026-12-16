import Cocoa
import CoreGraphics
import ApplicationServices

// Dock 废纸篓「无感拦截」辅助程序（零 TCC 授权）
// ------------------------------------------------------------------
// 透明窗口只覆盖 Dock 废纸篓「图标本身」，接管该图标区域的鼠标按下事件，
// 输出 DOCK_OVERLAY_CLICK，主进程据此在星云文件里打开废纸篓，访达不会被唤起。
//
// 【重要修复】此前用写死坐标覆盖右下角 190x180 的大片区域，把废纸篓左边
// 紧邻的软件图标一起吞掉，导致「点 Dock 软件图标会弹出废纸篓」。现在改为：
//   1) 优先用 AX 精确定位废纸篓图标框，窗口只覆盖图标本身并收缩 3px；
//   2) AX 读不到时降级为「屏幕角落一个图标大小」的保守区域，绝不向左扩展；
//   3) mouseDown 二次校验落点确实在废纸篓框内才上报，否则归还给 Dock。
// ------------------------------------------------------------------

func emit(_ s: String) {
    print(s)
    fflush(stdout)
}

// 用 AX 精确定位 Dock 废纸篓图标（返回 CG 左上原点坐标）
func trashFrame() -> CGRect? {
    guard let dock = NSWorkspace.shared.runningApplications.first(where: { $0.bundleIdentifier == "com.apple.dock" }) else { return nil }
    let ax = AXUIElementCreateApplication(dock.processIdentifier)
    func attr(_ el: AXUIElement, _ n: String) -> Any? {
        var v: CFTypeRef?
        AXUIElementCopyAttributeValue(el, n as CFString, &v)
        return v
    }
    func kids(_ el: AXUIElement) -> [AXUIElement] {
        (attr(el, kAXChildrenAttribute) as? [AXUIElement]) ?? []
    }
    func desc(_ el: AXUIElement) -> String {
        (attr(el, kAXDescriptionAttribute) as? String) ?? (attr(el, kAXTitleAttribute) as? String) ?? ""
    }
    var found: CGRect?
    func walk(_ el: AXUIElement, _ d: Int) {
        guard found == nil else { return }
        let ds = desc(el)
        if (ds.lowercased().contains("trash") || ds.contains("废纸篓")),
           let p = attr(el, kAXPositionAttribute), let z = attr(el, kAXSizeAttribute) {
            let pv = p as! AXValue, sv = z as! AXValue
            var pt = CGPoint.zero, sz = CGSize.zero
            if AXValueGetValue(pv, .cgPoint, &pt) && AXValueGetValue(sv, .cgSize, &sz),
               sz.width >= 20, sz.height >= 20 {
                found = CGRect(origin: pt, size: sz)
                return
            }
        }
        if d < 4 { for c in kids(el) { walk(c, d + 1) } }
    }
    walk(ax, 0)
    return found
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)

class ClickView: NSView {
    // 废纸篓图标在屏幕上的精确区域（CG 左上原点），用于点击时二次校验
    var trashCG: CGRect?

    override func mouseDown(with event: NSEvent) {
        guard let win = self.window else { return }
        // 本次点击的屏幕坐标（转成 CG 左上原点）
        let nsPt = win.convertToScreen(NSRect(origin: event.locationInWindow, size: .zero)).origin
        let screenH = win.screen?.frame.height ?? NSScreen.main?.frame.height ?? 0
        let cgPt = CGPoint(x: nsPt.x, y: screenH - nsPt.y)

        // 二次校验：必须落在废纸篓图标框内（小幅放宽以兼容悬停放大），
        // 否则说明点到了相邻的软件图标 —— 直接归还给 Dock，绝不弹废纸篓。
        if let t = trashCG {
            let pad: CGFloat = 8
            let inside = cgPt.x >= t.minX - pad && cgPt.x <= t.maxX + pad &&
                         cgPt.y >= t.minY - pad && cgPt.y <= t.maxY + pad
            if !inside {
                emit("DOCK_OVERLAY_PASSTHROUGH \(Int(cgPt.x)),\(Int(cgPt.y))")
                win.ignoresMouseEvents = true
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) {
                    win.ignoresMouseEvents = false
                }
                return
            }
        }

        emit("DOCK_OVERLAY_CLICK \(Int(cgPt.x)),\(Int(cgPt.y))")
        win.alphaValue = 0
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) {
            win.alphaValue = 1
        }
    }
    override func rightMouseDown(with event: NSEvent) {
        // 右键菜单交还给 Dock
        self.window?.ignoresMouseEvents = true
        super.rightMouseDown(with: event)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) {
            self.window?.ignoresMouseEvents = false
        }
    }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

class OverlayWindow: NSWindow {
    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }
}

let screen = NSScreen.main ?? NSScreen.screens[0]
let sf = screen.frame
let orientation = UserDefaults(suiteName: "com.apple.dock")?.string(forKey: "orientation") ?? "bottom"

// 目标区域：AX 精确定位优先；降级时只用「角落一个图标大小」的保守区域。
// 关键：任何情况下宽度都不超过单个图标，绝不向左/向内扩展吞掉软件图标。
let cgRect: CGRect
let pad: CGFloat = 3
if let t = trashFrame() {
    // 精确覆盖废纸篓图标，四周收缩 3px 避免碰到相邻图标
    cgRect = CGRect(x: t.minX + pad, y: t.minY + pad,
                    width: t.width - pad * 2, height: t.height - pad * 2)
} else {
    // AX 读不到时的保守降级：只在角落放一个图标大小的框
    let w: CGFloat = 70, h: CGFloat = 86
    switch orientation {
    case "left":   cgRect = CGRect(x: 6, y: sf.height - h - 6, width: w, height: h)
    case "right":  cgRect = CGRect(x: sf.width - w - 6, y: sf.height - h - 6, width: w, height: h)
    case "top":    cgRect = CGRect(x: sf.width - w - 6, y: 6, width: w, height: h)
    default:       cgRect = CGRect(x: sf.width - w - 6, y: sf.height - h - 6, width: w, height: h)
    }
}
// CG 左上原点 -> AppKit 左下原点
let nsRect = NSRect(x: cgRect.minX, y: sf.height - cgRect.maxY,
                    width: cgRect.width, height: cgRect.height)

let win = OverlayWindow(contentRect: nsRect, styleMask: [.borderless], backing: .buffered, defer: false, screen: screen)
win.level = NSWindow.Level(rawValue: 21) // Dock 是 20；盖住它但不挡菜单栏(24)
win.backgroundColor = .clear
win.isOpaque = false
win.hasShadow = false
win.ignoresMouseEvents = false
win.collectionBehavior = [.canJoinAllSpaces, .stationary, .ignoresCycle]
let view = ClickView()
view.trashCG = trashFrame()
view.wantsLayer = true
view.layer?.backgroundColor = NSColor.clear.cgColor
win.contentView = view
win.orderFrontRegardless()

emit("DOCK_OVERLAY_READY \(Int(cgRect.minX)),\(Int(cgRect.minY)),\(Int(cgRect.width)),\(Int(cgRect.height))")
NSApp.setActivationPolicy(.accessory)
NSApp.run()
