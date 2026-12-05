# 跨平台开发与打包

在仓库根目录安装 Node.js 22.12 或更新版本、Rust stable 和 npm 依赖。

```sh
npm ci --legacy-peer-deps
npm run platform:doctor
```

## macOS 和 Linux

| 命令 | 用途 |
| --- | --- |
| `npm run platform:setup` | 在 macOS 检查或启动 Xcode 命令行工具安装，在 Debian/Ubuntu 安装 WebKitGTK 4.1 和编译依赖 |
| `npm run tauri:dev` | 启动编辑器开发窗口 |
| `npm run installer:dev` | 在浏览器预览 React 安装器 |
| `npm run installer:tauri:dev` | 在原生窗口调试安装器 |
| `npm run installer:bundle` 或 `npm run tauri:build` | 生成当前主机架构的 React 安装包 |
| `npm run tauri build -- --app` | 单独构建编辑器 |

平台安装包位于 `src-tauri/target/release/react/`。

- **macOS 13.3+** 在 Apple Silicon 或 Intel 主机上生成对应的 `.dmg`。打开磁盘映像即可运行 MokiDown Setup，默认把 `MokiDown.app` 安装到 `~/Applications`。面向下载用户分发时，构建机可通过 Tauri 的 Apple 签名和公证环境变量签名编辑器及安装器。 [Tauri macOS 签名](https://v2.tauri.app/distribute/sign/macos/)
- **Linux** 在 Ubuntu 22.04 上分别出 x64 和 ARM64 包。解压 `.tar.gz` 并运行 `./mokidown-installer`，安装器默认把编辑器安装到用户数据目录的 `mokidown` 子目录，并注册应用菜单和 Markdown MIME 类型。如果目标系统缺少桌面运行库，Ubuntu 22.04 可通过 `sudo apt install libwebkit2gtk-4.1-0 libgtk-3-0 libxdo3 desktop-file-utils` 安装。其他发行版使用对应的 WebKitGTK 4.1 和 GTK 3 运行库。 [Tauri Linux 依赖](https://v2.tauri.app/start/prerequisites/#linux)
- macOS 和 Linux 通过再次运行同平台安装包更新。编辑器的应用内自动更新使用现有 Windows 发布清单。系统吸色、系统级快捷键占用判断和原生网页子视图目前使用 Windows 专有接口。macOS 和 Linux 的网页标签使用 iframe，禁止嵌入的站点可从工具栏在默认浏览器打开。Git、终端、脚本执行和外部语言服务使用当前系统的可执行程序。

## Android

安装 JDK 17 和 Android SDK Command-line Tools，并设置 `JAVA_HOME` 与 `ANDROID_HOME`。首次使用 SDK Manager 时按提示处理 SDK 许可。项目使用 SDK 36、Build Tools 36.0.0 和 NDK 29.0.13846066。Tauri 的 Android 模块还会使用 Build Tools 35.0.0。可用 `NDK_HOME` 指定自定义 NDK 目录。

```sh
npm run platform:setup -- android
npm run platform:doctor -- android
npm run tauri:android:dev
npm run tauri:android:build:debug
npm run tauri:android:build -- --apk
```

- `tauri:android:init` 生成 `src-tauri/gen/android` 并应用 `src-tauri/android` 的项目源文件。构建或运行会在缺少工程时自动初始化。请在 `src-tauri/android` 编辑 SAF Kotlin 和 Gradle 源文件。
- Debug APK 位于 `src-tauri/gen/android/app/build/outputs/apk/`。默认构建 ARM64 真机和 x86-64 模拟器两个 ABI。可加 `--target aarch64` 构建单架构，或加 `--split-per-abi` 输出分架构 APK。正式签名读取生成工程根目录的 `keystore.properties`，包含 `storeFile`、`storePassword`、`keyAlias` 和 `keyPassword`。也可用 `--aab` 构建 AAB。
- 最低 Android 7.0（API 24），需要支持现代 JavaScript 和 WebView 消息接口的 Android System WebView。用户选中的工作区通过 SAF 授权访问。Git、桌面终端、多窗口阅读器、跨窗口拖拽和基于桌面可执行程序的语言服务存在平台限制。
- 目前复用现有工作区界面。后续在 [workspaceLayouts.js](../src/components/layout/workspace/workspaceLayouts.js) 注册 Android 窄屏布局组件即可接入。布局接收侧栏、标题栏、标签、编辑区、输出区、状态栏和拖拽覆盖层，编辑会话、文件操作和弹窗由 `App` 管理。

## GitHub Actions

[跨平台构建](../.github/workflows/platform-builds.yml) 在 PR、主分支、版本标签或手动触发时运行。macOS、Linux 和 Android 产物可从运行页面的 Artifacts 下载。Windows 的签名发布继续使用 [Release Windows](../.github/workflows/release.yml)。
