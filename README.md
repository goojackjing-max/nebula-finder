# 星云文件 · Nebula Finder

类 Windows 资源管理器风格的 macOS 文件管理器，带磁盘容量图示化。

当前版本：**v2.0.0**（2026-12-11），完整更新内容见 [CHANGELOG.md](CHANGELOG.md)。

## 功能

- **此电脑视图**：类似截图中的"设备和驱动器"，展示每个磁盘的容量进度条、`可用/共` 文字、使用百分比，顶部有总体使用环形图
- **文件浏览**：图标视图 / 列表视图、面包屑导航、文件夹树、搜索、排序
- **文件操作**：新建文件夹、重命名、复制 / 剪切 / 粘贴、删除到废纸篓、打开、右键菜单
- **快捷键**：⌘←/→ 前进后退、⌘↑ 上一级、⌘R 刷新、⌘A 全选、⌘C/V/X、⇧⌘N 新建文件夹、⌫ 删除、↵ 打开
- **接管文件浏览入口**：侧边栏底部「替换访达」按钮可查看磁盘 / 文件夹 / 其他应用“在访达中显示”的默认程序，支持接管 / 恢复与登录自启；也保留脚本方式

## 快速启动

```bash
cd nebula-finder
npm install
npm start
```

开发模式：`npm run dev`（Vite 热更新 + Electron 窗口）

## 打包为独立 App（已完成）

产物：
- `release/星云文件.dmg` —— 标准拖拽安装 DMG：双击挂载后，把「星云文件.app」拖进窗口里的「应用程序」快捷方式
- `release/星云文件-安装包.pkg` —— macOS 安装包：双击按向导安装到 `/Applications`（未签名，首次可在右键菜单选「打开」）
- `NebulaFinder.app` —— 已构建的应用包
- 已安装到 `/Applications/NebulaFinder.app`（显示名称：星云文件）

重新打包（基于本地 Electron，无需联网）：
```bash
npm run build
bash scripts/package-app.sh
```

重建两种安装介质：
```bash
STAGE=$(mktemp -d)
cp -R "NebulaFinder.app" "$STAGE/"
ln -s /Applications "$STAGE/Applications"
hdiutil create -volname "星云文件" -srcfolder "$STAGE" -ov -format UDZO "release/星云文件.dmg"

rm "$STAGE/Applications"
pkgbuild --root "$STAGE" --identifier com.nebula.finder --version 2.0.0 \
  --install-location /Applications --ownership recommended "release/星云文件-安装包.pkg"
```

> 注：electron-builder 在沙箱环境会因文件操作拦截失败，改用 `package-app.sh`（基于本地 Electron 运行时封装）。`package.json` 保留了 electron-builder 配置供正常环境使用。

## 接管文件浏览入口（可选）

**应用内入口**：点击侧边栏底部「替换访达」，面板会显示磁盘 / 文件夹 / 其他应用“在访达中显示”的当前程序，并提供「设为默认程序」「恢复访达」「登录时自动启动」。打包时已把 LaunchServices 辅助程序内置到 App 的 `Contents/Resources/nebula_ls_default`，无需额外安装 Swift 工具。

> 注意：点击这个入口后，Dock 中的访达图标仍然打开访达。这是 macOS 的系统限制，不代表接管失败。

也可以继续用脚本操作：

```bash
bash scripts/adopt-finder.sh              # 注册 + 接管磁盘与其他应用“在访达中显示”
bash scripts/adopt-finder.sh autostart    # 开机自启并常驻
bash scripts/adopt-finder.sh restore      # 恢复访达默认
bash scripts/adopt-finder.sh noautostart  # 取消自启
```

脚本使用 macOS 自带 Swift/lsregister/launchctl，无需 brew/duti。

**能力边界（macOS 系统限制，非本程序缺陷）：**
- ✅ 磁盘双击：已通过脚本设为星云文件（public.volume）
- ✅ 其他应用“在访达中显示”：通过 `NSFileViewer` 接管为星云文件；已打开的应用需重启后才生效
- ✅ 开机自启：LaunchAgent 已写入，登录时自动启动
- ⚠️ 文件夹双击：macOS 12+ 禁止脚本修改文件夹默认程序（API 返回 -50）。在 macOS 27（Golden Gate）上，普通文件夹的“显示简介”也已不再提供「打开方式 / 全部更改」。应用改为写入系统文件查看器兼容设置（`NSFileViewer` + `LSHandlers` 的 `public.folder`），与 Mac Explorer 采用的方式一致；支持该入口的 App 会把“在访达中显示”交给星云文件，普通文件夹双击、桌面和系统打开／保存窗口仍由访达处理，部分入口需重新登录或重启后生效
- ❌ 替换 Finder 桌面进程、Dock 访达图标：受系统保护，任何第三方应用都无法做到

## 技术栈

Electron 33 + React 18 + TypeScript + Vite 6，主进程使用 Node `fs.statfsSync` 读取真实磁盘容量（失败时回退 `df`），渲染进程使用 lucide-react 图标。

## 已知限制

- 首次 `npm install` 若 Electron 二进制下载失败（沙箱环境），可执行：
  `ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm install` 后手动下载对应版本 Electron 的 darwin-arm64 zip 解压到 `node_modules/electron/dist/` 并写入 `node_modules/electron/path.txt`
- 隐藏文件默认不显示
- 完整替换 Finder 桌面 / Dock 需要系统级权限，本应用提供的是默认打开方式级别的接管
