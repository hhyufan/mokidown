# 文档助手

这是一个可独立打包的 JavaScript + JSX 插件。入口在 [src/index.jsx](src/index.jsx)，[视图](src/view.jsx) 由 SDK 原生组件组成，[模型调用和工具](src/model.mjs) 只使用宿主 API。清单保持 `strictSdkUI: true`，需要包含 2.6.0 接口的 MokiDown。

## 本机运行

从 MokiDown 主仓库根目录执行以下命令。

```sh
npm run plugin:dev -- plugins/examples/agent
```

在「设置 → 插件 → 插件开发」连接命令打印的地址。也可以执行 `npm run plugin:pack -- plugins/examples/agent`，在插件管理页导入 `releases/plugins` 中的安装包。

1. 打开插件的连接设置，填入兼容 Chat Completions 的服务根地址，如 `http://127.0.0.1:11434/v1`，并填写模型名和 API 密钥。宿主为插件服务发送 Bearer 凭据，本机服务忽略认证时可填 `local`。远程服务请使用 HTTPS。
2. 启用插件并打开文本标签。点击「文档助手」标题可收起或展开。用 Enter 发送，Shift+Enter 换行。
3. 默认只发送对话。开启「附带当前文档」会清空旧对话，允许模型在本轮请求中读取片段。试试「找出第一段的重复用词，给出替换建议」。核对红绿差异后选择应用或放弃。应用时会再次核对文档标识和内容版本。
4. 可选的内联补全需在 `local-settings.jsonc` 中将 `inlineCompletion.provider` 设为 `example.document-agent:suggest` 并在「设置 → AI」中启用。改回 `builtin` 即可恢复内置服务。它独立发送光标附近的文本，不使用聊天历史。按 Alt + 反斜杠手动请求，Tab 接受，Esc 取消。

## 能力范围

服务使用非流式 Chat Completions，逐字效果由宿主组件完成。工具协议要求模型按提示返回 JSON。助手每轮最多查找或读取四次，每次最多 2400 个字符。只允许一处已读且唯一的替换，不能执行模型给出的脚本或文件系统命令。应用操作修改编辑缓冲，落盘遵循编辑器保存设置。对话仅保存在本次插件进程中。

`tests/e2e/agent-sdk.spec.mjs` 在浏览器里运行真实插件包，用模拟推理响应验证工具调用、提案确认、补全和插件重启。
