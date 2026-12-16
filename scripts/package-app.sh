#!/bin/bash
# 将星云文件打包为可独立运行的 macOS App（无需 electron-builder）
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP="$ROOT/NebulaFinder.app"
ELECTRON_APP="$ROOT/node_modules/electron/dist/Electron.app"

if [ ! -d "$ELECTRON_APP" ]; then
  echo "错误：未找到 Electron.app，请先执行 npm install" >&2
  exit 1
fi
if [ ! -f "$ROOT/dist-electron/main.js" ] || [ ! -f "$ROOT/dist/index.html" ]; then
  echo "错误：请先执行 npm run build" >&2
  exit 1
fi

echo "==> 清理旧应用包"
rm -rf "$APP"

echo "==> 复制 Electron 运行时"
cp -R "$ELECTRON_APP" "$APP"

echo "==> 写入应用资源"
APP_RES="$APP/Contents/Resources"
mkdir -p "$APP_RES/app/dist-electron" "$APP_RES/app/dist" "$APP_RES/app/assets"
cp "$ROOT/package.json" "$APP_RES/app/package.json"
cp -R "$ROOT/dist-electron/." "$APP_RES/app/dist-electron/"
cp -R "$ROOT/dist/." "$APP_RES/app/dist/"

echo "==> 内置 LaunchServices / 系统文件查看器辅助程序"
if command -v swiftc >/dev/null 2>&1; then
  swiftc "$ROOT/scripts/ls_default.swift" -o "$APP_RES/nebula_ls_default"
  chmod +x "$APP_RES/nebula_ls_default"
  swiftc "$ROOT/scripts/file_viewer.swift" -o "$APP_RES/nebula_file_viewer"
  chmod +x "$APP_RES/nebula_file_viewer"
  swiftc "$ROOT/scripts/app_icon.swift" -o "$APP_RES/nebula_app_icon"
  chmod +x "$APP_RES/nebula_app_icon"
  swiftc "$ROOT/scripts/set_default_app.swift" -o "$APP_RES/nebula_set_default"
  chmod +x "$APP_RES/nebula_set_default"
  swiftc "$ROOT/scripts/apps_for_file.swift" -o "$APP_RES/nebula_apps_for_file"
  chmod +x "$APP_RES/nebula_apps_for_file"
  swiftc "$ROOT/scripts/finder_guard.swift" -o "$APP_RES/nebula_finder_guard"
  chmod +x "$APP_RES/nebula_finder_guard"
  swiftc "$ROOT/scripts/dock_overlay.swift" -o "$APP_RES/nebula_dock_overlay"
  chmod +x "$APP_RES/nebula_dock_overlay"
  swiftc "$ROOT/scripts/trash_intercept.swift" -o "$APP_RES/nebula_trash_intercept"
  chmod +x "$APP_RES/nebula_trash_intercept"
else
  echo "警告：未找到 swiftc，默认程序面板将提示用户手动设置" >&2
fi

echo "==> 写入专属图标"
cp "$ROOT/assets/nebula.icns" "$APP_RES/nebula.icns"
cp "$ROOT/assets/nebula.icns" "$APP_RES/app/assets/nebula.icns"
/usr/libexec/PlistBuddy -c "Set :CFBundleIconFile nebula.icns" "$APP/Contents/Info.plist"

echo "==> 修改应用标识"
/usr/libexec/PlistBuddy -c "Set :CFBundleIdentifier com.nebula.finder" "$APP/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleName NebulaFinder" "$APP/Contents/Info.plist"
APP_VERSION=$(node -p "require('$ROOT/package.json').version" 2>/dev/null || echo 2.1.0)
/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $APP_VERSION" "$APP/Contents/Info.plist" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Set :CFBundleVersion $APP_VERSION" "$APP/Contents/Info.plist" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Add :CFBundleDisplayName string 星云文件" "$APP/Contents/Info.plist" 2>/dev/null || \
/usr/libexec/PlistBuddy -c "Set :CFBundleDisplayName 星云文件" "$APP/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Add :NSHighResolutionCapable bool true" "$APP/Contents/Info.plist" 2>/dev/null || \
/usr/libexec/PlistBuddy -c "Set :NSHighResolutionCapable true" "$APP/Contents/Info.plist" 2>/dev/null || true
# 访达守卫需要 AppleScript 读取访达前台窗口路径，给出授权用途说明
/usr/libexec/PlistBuddy -c "Add :NSAppleEventsUsageDescription string 星云文件需要在其他程序唤起访达时读取打开的文件夹位置，以便自动转到星云文件显示。" "$APP/Contents/Info.plist" 2>/dev/null || \
/usr/libexec/PlistBuddy -c "Set :NSAppleEventsUsageDescription 星云文件需要在其他程序唤起访达时读取打开的文件夹位置，以便自动转到星云文件显示。" "$APP/Contents/Info.plist" 2>/dev/null || true

echo "==> 注册文件夹/磁盘文档类型（接管访达前置条件）"
P="$APP/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Delete :CFBundleDocumentTypes" "$P" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Add :CFBundleDocumentTypes array" "$P"
/usr/libexec/PlistBuddy -c "Add :CFBundleDocumentTypes:0 dict" "$P"
/usr/libexec/PlistBuddy -c "Add :CFBundleDocumentTypes:0:CFBundleTypeName string 文件夹" "$P"
/usr/libexec/PlistBuddy -c "Add :CFBundleDocumentTypes:0:CFBundleTypeRole string Viewer" "$P"
/usr/libexec/PlistBuddy -c "Add :CFBundleDocumentTypes:0:LSHandlerRank string Alternate" "$P"
/usr/libexec/PlistBuddy -c "Add :CFBundleDocumentTypes:0:LSItemContentTypes array" "$P"
/usr/libexec/PlistBuddy -c "Add :CFBundleDocumentTypes:0:LSItemContentTypes:0 string public.folder" "$P"
/usr/libexec/PlistBuddy -c "Add :CFBundleDocumentTypes:0:LSItemContentTypes:1 string com.apple.folder" "$P"
/usr/libexec/PlistBuddy -c "Add :CFBundleDocumentTypes:1 dict" "$P"
/usr/libexec/PlistBuddy -c "Add :CFBundleDocumentTypes:1:CFBundleTypeName string 磁盘宗卷" "$P"
/usr/libexec/PlistBuddy -c "Add :CFBundleDocumentTypes:1:CFBundleTypeRole string Viewer" "$P"
/usr/libexec/PlistBuddy -c "Add :CFBundleDocumentTypes:1:LSHandlerRank string Alternate" "$P"
/usr/libexec/PlistBuddy -c "Add :CFBundleDocumentTypes:1:LSItemContentTypes array" "$P"
/usr/libexec/PlistBuddy -c "Add :CFBundleDocumentTypes:1:LSItemContentTypes:0 string public.volume" "$P"
/usr/libexec/PlistBuddy -c "Add :CFBundleDocumentTypes:1:LSItemContentTypes:1 string com.apple.volume" "$P"
# 所有文件（文本/代码/图片/PDF 等）：让其他 App 的「在文件中显示」与双击关联文件都能触发 open-file。
# public.data / public.content 是几乎所有具体文件 UTI 的父类型，注册为 Viewer 即可接收。
/usr/libexec/PlistBuddy -c "Add :CFBundleDocumentTypes:2 dict" "$P"
/usr/libexec/PlistBuddy -c "Add :CFBundleDocumentTypes:2:CFBundleTypeName string 所有文件" "$P"
/usr/libexec/PlistBuddy -c "Add :CFBundleDocumentTypes:2:CFBundleTypeRole string Viewer" "$P"
/usr/libexec/PlistBuddy -c "Add :CFBundleDocumentTypes:2:LSHandlerRank string Alternate" "$P"
/usr/libexec/PlistBuddy -c "Add :CFBundleDocumentTypes:2:LSItemContentTypes array" "$P"
/usr/libexec/PlistBuddy -c "Add :CFBundleDocumentTypes:2:LSItemContentTypes:0 string public.data" "$P"
/usr/libexec/PlistBuddy -c "Add :CFBundleDocumentTypes:2:LSItemContentTypes:1 string public.content" "$P"
/usr/libexec/PlistBuddy -c "Add :CFBundleDocumentTypes:2:LSItemContentTypes:2 string public.item" "$P"
# 磁盘映像 / 安装包：在 WorkBuddy 等程序里点附件时，系统要用具体 UTI 判断接收方，
# 只靠 public.data 父类型会回退给磁盘工具/访达。显式登记为 Viewer 让定位请求能进来。
/usr/libexec/PlistBuddy -c "Add :CFBundleDocumentTypes:3 dict" "$P"
/usr/libexec/PlistBuddy -c "Add :CFBundleDocumentTypes:3:CFBundleTypeName string 磁盘映像" "$P"
/usr/libexec/PlistBuddy -c "Add :CFBundleDocumentTypes:3:CFBundleTypeRole string Viewer" "$P"
/usr/libexec/PlistBuddy -c "Add :CFBundleDocumentTypes:3:LSHandlerRank string Alternate" "$P"
/usr/libexec/PlistBuddy -c "Add :CFBundleDocumentTypes:3:LSItemContentTypes array" "$P"
/usr/libexec/PlistBuddy -c "Add :CFBundleDocumentTypes:3:LSItemContentTypes:0 string com.apple.disk-image-udif" "$P"
/usr/libexec/PlistBuddy -c "Add :CFBundleDocumentTypes:3:LSItemContentTypes:1 string com.apple.disk-image" "$P"
/usr/libexec/PlistBuddy -c "Add :CFBundleDocumentTypes:3:LSItemContentTypes:2 string public.disk-image" "$P"
/usr/libexec/PlistBuddy -c "Add :CFBundleDocumentTypes:4 dict" "$P"
/usr/libexec/PlistBuddy -c "Add :CFBundleDocumentTypes:4:CFBundleTypeName string 安装包" "$P"
/usr/libexec/PlistBuddy -c "Add :CFBundleDocumentTypes:4:CFBundleTypeRole string Viewer" "$P"
/usr/libexec/PlistBuddy -c "Add :CFBundleDocumentTypes:4:LSHandlerRank string Alternate" "$P"
/usr/libexec/PlistBuddy -c "Add :CFBundleDocumentTypes:4:LSItemContentTypes array" "$P"
/usr/libexec/PlistBuddy -c "Add :CFBundleDocumentTypes:4:LSItemContentTypes:0 string com.apple.installer-package-archive" "$P"
/usr/libexec/PlistBuddy -c "Add :CFBundleDocumentTypes:4:LSItemContentTypes:1 string public.archive" "$P"

echo "==> 用固定自签名证书完整签名（身份永久稳定）"
# 根治 macOS 辅助功能授权反复失效的死循环：
#   ad-hoc 签名（-s -）的 designated requirement 就是 cdhash（本次构建哈希）。
#   只要代码/Info.plist/资源有任何变化，cdhash 就变，TCC 里存的旧授权不再匹配，
#   AXIsProcessTrusted() 恒为 false —— 表现就是系统设置里开关开着却显示未授权、
#   怎么点「允许」都加不进列表。这是 macOS 27.3 上已被广泛复现的系统行为。
# 解决：用 scripts/certs/ 下固定的自签名证书签名，designated requirement 变成
#   `identifier "com.nebula.finder" and certificate root = H"<固定指纹>"`，
#   不含 cdhash。同一张证书 + 同一 bundle id 下，无论重建多少次身份都不变，
#   用户授权一次即永久有效、升级也不失效。自签名无需 Apple 开发者账号。
# 实测（macOS 27.3）：codesign --verify --deep --strict 通过、open -a 启动正常、DR 稳定。
CERT_DIR="$ROOT/scripts/certs"
P12="$CERT_DIR/nebula-signing.p12"
PEM="$CERT_DIR/nebula-signing.pem"
if [ ! -f "$P12" ] || [ ! -f "$PEM" ]; then
  echo "错误：缺少签名证书 scripts/certs/nebula-signing.p12 / .pem" >&2
  exit 1
fi
# 按需导入证书到 login keychain（重复导入无害）
# P12 密码不写入公开仓库：优先读环境变量 NEBULA_P12_PASSWORD，
# 其次读被 .gitignore 忽略的本地文件 scripts/certs/p12_password。
P12_PASSWORD="${NEBULA_P12_PASSWORD:-}"
if [ -z "$P12_PASSWORD" ] && [ -f "$CERT_DIR/p12_password" ]; then
  P12_PASSWORD="$(tr -d '\n\r' < "$CERT_DIR/p12_password")"
fi
if [ -z "$P12_PASSWORD" ]; then
  echo "错误：未找到 P12 密码。请设置环境变量 NEBULA_P12_PASSWORD 或创建 scripts/certs/p12_password" >&2
  exit 1
fi
security import "$P12" -k "$HOME/Library/Keychains/login.keychain-db" -P "$P12_PASSWORD" -A -T /usr/bin/codesign >/dev/null 2>&1 || true
# 用证书 SHA-1 精确指定签名身份，避免同名证书歧义；DR 里体现为该固定指纹
CERT_SHA=$(openssl x509 -in "$PEM" -noout -fingerprint -sha1 | sed 's/.*=//; s/://g' | tr 'A-Z' 'a-z')
echo "签名证书指纹：$CERT_SHA"
find "$APP/Contents/Frameworks" \( -name "*.framework" -o -name "*.app" \) 2>/dev/null | while read -r f; do
  codesign -s "$CERT_SHA" --force "$f" 2>/dev/null || true
done
for h in "$APP_RES"/nebula_*; do
  [ -f "$h" ] && codesign -s "$CERT_SHA" --force --identifier com.nebula.finder.helper "$h" 2>/dev/null || true
done
codesign -s "$CERT_SHA" --force --identifier com.nebula.finder "$APP/Contents/MacOS/Electron" 2>/dev/null
codesign -s "$CERT_SHA" --force --identifier com.nebula.finder "$APP"
echo "整包 seal 校验：$(codesign --verify --deep --strict "$APP" 2>&1 && echo 通过 || echo 失败)"
echo "主程序签名：$(codesign -d -r- "$APP/Contents/MacOS/Electron" 2>&1 | grep designated | sed 's/.*designated => //')"
echo "主程序 identifier：$(codesign -d -vv "$APP/Contents/MacOS/Electron" 2>&1 | grep '^Identifier=' | head -1)"

echo "==> 完成：$APP"
echo "下一步：运行 bash scripts/adopt-finder.sh 接管访达"
