# Windows 安装器与权限

## 问题

- 普通用户启动应用或独立 EXE 时被要求管理员权限。
- 工作区构建产物继承 Low 完整性，Windows 以 Low 权限启动，无法写入普通用户目录。
- 安装窗口初始化失败时直接拉起内嵌 NSIS，可能留下无效的安装器启动器。
- 本地安装包未签名，SmartScreen 会按发布者信誉拦截。

## 当前实现

- 主程序、外层安装器和内嵌 NSIS 使用 `asInvoker` 清单。
- 安装器只在确认缺少 WebView2 时才启动内嵌 NSIS，其他启动失败显示原生错误。
- WebView2 和静默安装逐个验证当前用户可写的缓存目录。
- 构建检测 Low 完整性输出目录，自动导出到下载目录并校验 Medium 完整性。
- 构建入口接入 Authenticode 签名，公开发布要求可信证书。

## 关键文件

- `src-tauri/windows/as-invoker.manifest`
- `src-tauri/windows/installer.nsi`
- `src-tauri/build.rs`
- `installer/src-tauri/src/main.rs`
- `scripts/build-react-installer.mjs`
- `scripts/windows-executable.ps1`

## 待办

- [ ] 在完全没有管理员权限的标准用户账户下实测安装、启动、卸载。
- [ ] 验证安装窗口与内嵌 NSIS 的回退路径不再产生残留进程。
- [ ] 配置可信证书后复测 SmartScreen 和签名时间戳。
- [ ] 补充普通用户目录、TEMP 不可写、WebView2 缺失三类回归。
