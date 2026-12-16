#!/bin/bash
# 让「星云文件」尽可能接管访达的日常文件浏览。
#
#   bash scripts/adopt-finder.sh              # 注册 + 接管磁盘默认打开方式
#   bash scripts/adopt-finder.sh restore      # 恢复访达默认
#   bash scripts/adopt-finder.sh autostart    # 登录时自动启动并常驻
#   bash scripts/adopt-finder.sh noautostart  # 取消开机自启
#
# 能力边界（macOS 系统限制，非本程序缺陷）：
#   - 磁盘宗卷 (public.volume)：可脚本设为星云默认 —— 本脚本自动完成
#   - 其他 App 的“在访达中显示”：通过 NSFileViewer 接管 —— 本脚本自动完成
#   - 文件夹 (public.folder)：macOS 12+ 起受系统保护，脚本 API 返回 -50，
#     无法程序化修改；需按脚本末尾提示，在 Finder 里手动“全部更改”。
#   - Finder 桌面进程、Dock 访达图标：受系统保护，任何第三方都无法真正替换。
# 全程使用 macOS 自带工具，无需 brew / duti。
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BUNDLE_ID="com.nebula.finder"
# 必须优先指向 /Applications 的正式安装位置：注册到 DMG 挂载卷里的 App
# 会在弹出磁盘后失效，系统随即回退访达（表现为“先弹访达再弹星云文件”）。
if [ -d "/Applications/NebulaFinder.app" ]; then
  APP_PATH="/Applications/NebulaFinder.app"
elif [ -d "/Applications/星云文件.app" ]; then
  APP_PATH="/Applications/星云文件.app"
else
  APP_PATH="$ROOT/NebulaFinder.app"
  [ -d "$APP_PATH" ] || APP_PATH="$(find "$ROOT/release" -maxdepth 3 -name 'NebulaFinder.app' -type d 2>/dev/null | head -1)"
fi
LSREG="/System/Library/Frameworks/CoreServices.framework/Versions/A/Frameworks/LaunchServices.framework/Versions/A/Support/lsregister"
TOOL="${TMPDIR:-/tmp}/nebula_ls_default"
PLIST="$HOME/Library/LaunchAgents/$BUNDLE_ID.plist"
MODE="${1:-adopt}"

ensure_tool() {
  if [ ! -x "$TOOL" ]; then
    swiftc "$ROOT/scripts/ls_default.swift" -o "$TOOL" || {
      echo "错误：Swift 编译失败" >&2; return 1
    }
  fi
}

find_app() {
  [ -d "$APP_PATH" ] || { echo "错误：未找到 App，请先 npm run package 并安装" >&2; return 1; }
}

case "$MODE" in
  adopt)
    find_app || exit 1
    echo "==> 注册应用到 LaunchServices"
    "$LSREG" -f "$APP_PATH"
    ensure_tool || exit 1
    echo "==> 接管磁盘默认打开方式"
    "$TOOL" "$BUNDLE_ID" public.volume
    echo "==> 接管其他 App 的“在访达中显示”"
    LS_DOMAIN="com.apple.LaunchServices/com.apple.launchservices.secure"
    LS_PLIST="$HOME/Library/Preferences/${LS_DOMAIN}.plist"
    LS_BACKUP="$HOME/Library/Application Support/nebula-finder/file-viewer-lshandlers.plist"
    mkdir -p "$(dirname "$LS_BACKUP")"
    if [ ! -f "$LS_BACKUP" ] && [ -f "$LS_PLIST" ]; then cp "$LS_PLIST" "$LS_BACKUP"; fi
    defaults write -g NSFileViewer "$BUNDLE_ID"
    LS_HANDLERS="$(defaults read "$LS_DOMAIN" LSHandlers 2>/dev/null || true)"
    if ! printf '%s' "$LS_HANDLERS" | grep -q 'public.folder' || ! printf '%s' "$LS_HANDLERS" | grep -q "$BUNDLE_ID"; then
      defaults write "$LS_DOMAIN" LSHandlers -array-add '{LSHandlerContentType="public.folder";LSHandlerRoleAll="com.nebula.finder";}'
    fi
    echo
    echo "完成。磁盘双击、其他 App 的“在访达中显示”将用星云文件打开。"
    echo "注意：Dock 中的访达图标、桌面仍由 macOS 固定为访达。"
    echo
    MACOS_MAJOR="$(sw_vers -productVersion | cut -d. -f1)"
    if [ "$MACOS_MAJOR" -ge 27 ]; then
      echo "【文件夹默认打开 — macOS 27 使用系统文件查看器】"
      echo "普通文件夹的“显示简介”里不再提供「打开方式 / 全部更改」。"
      echo "已写入 NSFileViewer + public.folder 兼容设置；支持该入口的 App"
      echo "会把“在访达中显示”交给星云文件，部分入口需重新登录或重启后生效。"
      echo "桌面、系统打开／保存窗口和普通文件夹双击仍由访达处理。"
    else
      echo "【文件夹默认打开 — 需手动一步】"
      echo "macOS 12+ 禁止脚本修改文件夹默认程序。手动设置方法："
      echo "  1. 在访达中右键任意文件夹 → 显示简介（⌘I）"
      echo "  2. 「打开方式」选择 星云文件 → 点「全部更改…」 → 确认"
      echo "  此后双击文件夹即用星云文件打开。"
    fi
    ;;
  restore)
    ensure_tool || exit 1
    echo "==> 恢复访达默认（磁盘）"
    "$TOOL" restore public.volume
    echo "==> 恢复其他 App 的“在访达中显示”"
    LS_DOMAIN="com.apple.LaunchServices/com.apple.launchservices.secure"
    LS_PLIST="$HOME/Library/Preferences/${LS_DOMAIN}.plist"
    LS_BACKUP="$HOME/Library/Application Support/nebula-finder/file-viewer-lshandlers.plist"
    if [ -f "$LS_BACKUP" ]; then cp "$LS_BACKUP" "$LS_PLIST" && rm "$LS_BACKUP"; fi
    defaults delete -g NSFileViewer 2>/dev/null || true
    killall -u "$(whoami)" cfprefsd 2>/dev/null || true
    echo "文件夹如已手动改过，请在 访达→显示简介→打开方式 改回 Finder。"
    ;;
  autostart)
    find_app || exit 1
    echo "==> 设置登录时自动启动"
    cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$BUNDLE_ID</string>
  <key>ProgramArguments</key>
  <array><string>open</string><string>-a</string><string>$APP_PATH</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><false/>
</dict>
</plist>
EOF
    launchctl unload "$PLIST" 2>/dev/null || true
    launchctl load "$PLIST" 2>/dev/null || true
    echo "完成，登录时自动启动星云文件（下次登录生效）。"
    ;;
  noautostart)
    echo "==> 取消开机自启"
    launchctl unload "$PLIST" 2>/dev/null || true
    rm -f "$PLIST"
    echo "完成。"
    ;;
  *)
    echo "用法：bash scripts/adopt-finder.sh [adopt|restore|autostart|noautostart]" >&2
    exit 2
    ;;
esac
