# 配置：JSON 文档与存储后端

## 问题

- 配置路径、Tauri 判断和 localStorage 回退散落在多个 service/component。
- `local-settings.jsonc` 同时包含可携带配置和设备本地配置，语义不够清晰。
- 外部修改配置文件后缺少完整热加载路径。
- 不能把全部配置迁到 Rust，否则会破坏 Web Demo、文件编辑和设备覆盖。

## 当前实现

- `local-settings.jsonc` 是可编辑的设置文档；启动加载，保存后 `publishDocument` 应用到 store。
- `image-host.jsonc`、`language-plugins.jsonc`、`service-plugin-sources.jsonc` 为独立设置文档。
- `useConfigStore` 使用 Zustand persist 保存本机状态。
- `DEVICE_LOCAL_CONFIG_KEYS` 标记工作区路径、Git 路径、背景、快捷键、启动动画等设备本地项。
- 非 Tauri 环境使用 localStorage 保存虚拟设置文档。

## 目标架构

```text
shared-settings.jsonc
device-settings.jsonc
image-host.jsonc
language-plugins.jsonc
service-plugin-sources.jsonc

ConfigDocumentRegistry
  kind / schema / version / defaults / scope / apply / serialize

ConfigStorage
  TauriFileStorage
  WebLocalStorage
```

- UI 只依赖 document service 和 `openTarget`，不再拼路径或判断 `web://`。
- 文件是 Tauri 环境的主配置；localStorage 是缓存、设备覆盖和非 Tauri 回退。
- 设置文档外部修改后 debounce 应用；忽略自写事件，避免循环。

## 关键文件

- `src/services/settingsDocuments.js`
- `src/services/settingsDocumentPaths.js`
- `src/utils/settingsSnapshot.js`
- `src/store/useConfigStore.js`
- `src/services/localFileOperations.js`
- `src/utils/tauriApi.js`

## 待办

- [ ] 建立配置注册表，派生 `DEVICE_LOCAL_CONFIG_KEYS` 和 snapshot 字段。
- [ ] 为每个 JSON 文档加 schema/version/迁移。
- [ ] 抽 `ConfigStorage`，先包住现有逻辑，不改行为。
- [ ] 集中路径解析，移除业务层的 Tauri/web 分支。
- [ ] 增加文件 watcher、自写抑制和无效 JSON 保留策略。
- [ ] 决定 `local-settings` 是本机完整快照还是可携带配置。
