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
/usr/libexec/PlistBuddy -c "Add :CFBundleDisplayName string 星云文件" "$APP/Contents/Info.plist" 2>/dev/null || \
/usr/libexec/PlistBuddy -c "Set :CFBundleDisplayName 星云文件" "$APP/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Add :NSHighResolutionCapable bool true" "$APP/Contents/Info.plist" 2>/dev/null || \
/usr/libexec/PlistBuddy -c "Set :NSHighResolutionCapable true" "$APP/Contents/Info.plist" 2>/dev/null || true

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

echo "==> 完成：$APP"
echo "下一步：运行 bash scripts/adopt-finder.sh 接管访达"
