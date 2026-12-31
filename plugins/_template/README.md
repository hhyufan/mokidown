# MokiDown 官方推荐模板

## 从 GitHub 创建

只需 Node.js 22.13+、npm 和 Git。在任意目录运行以下命令启动[插件工坊](https://github.com/hhyufan/create-mokidown-plugin)。

```sh
npx --yes github:hhyufan/create-mokidown-plugin
```

也可以用 `npm create --yes github:hhyufan/mokidown-plugin`。没有 Git 时，使用[发行页](https://github.com/hhyufan/create-mokidown-plugin/releases)提供的 CLI 压缩包地址运行 `npx`。

要跳过向导，可以直接指定目录、插件标识和模板。

```sh
npx --yes github:hhyufan/create-mokidown-plugin studio local.studio -t starter
cd studio
npm install
npm run check
npm run dev
```

用 `npm run build` 生成安装包。远程模板将 SDK 固定到对应的 GitHub Release，开发和构建工具随 SDK 一起安装。请保留项目的 `package-lock.json`。以后使用 `npm ci` 安装相同依赖，无需编辑器源码。

## 从 MokiDown 源码创建

在安装过依赖的 MokiDown 源码根目录运行 `npm run plugin:create`。向导默认选中 **TypeScript + TSX**。用 ↑ ↓ 切换，Enter 确认，按提示输入目录、插件标识和名称。已有目录不会被覆盖。

也可以一次指定参数，跳过交互。

```sh
npm run plugin:create -- ./my-plugins/studio local.studio -t starter -n "文档摘要"
cd ./my-plugins/studio
npm install
npm run check
npm run dev
```

进入设置里的插件开发页，连接终端输出的本机地址。打开生成的 `example.mnote`，修改文字后观察状态栏和预览的字符数。单击预览里的复制按钮，再粘贴到正文验证结果。新建的文件默认进入编辑模式。按 Ctrl+C 停止服务，执行 `npm run build`，在项目的 `releases/plugins` 中取得可导入的单文件包。

## 从哪里改起

| 文件 | 作用 |
| --- | --- |
| [src/index.ts](src/index.ts) | 按依赖顺序组合模块 |
| [src/services/stats.ts](src/services/stats.ts) | 定义每次启用独立创建的统计服务 |
| [src/features/status.ts](src/features/status.ts) | 订阅文档切换和内容变化，注册命令并更新状态栏 |
| [src/features/preview.tsx](src/features/preview.tsx) | 读取文档快照，挂载摘要并把按钮 ID 映射到操作 |
| [src/views/summary.tsx](src/views/summary.tsx) | 用宿主组件展示统计结果与复制按钮 |
| [manifest.json](manifest.json) | 声明入口、文件类型和实际使用的权限 |

`npm run plugin:create -- --help` 列出全部模板。只想写一个命令可选 `-t command`，需要选区编辑和设置可选 `-t reading`，只改 Markdown 样式可选 `-t style`。自动化环境可传入目录或使用 `--yes`。

源码模式需要 Node.js 22.13+ 和一份安装了依赖的 MokiDown 源码。向导会生成本地 SDK 依赖和构建入口。移动项目后，请更新 `package.json` 的 SDK 路径并重新安装依赖，再将 `MOKIDOWN_TOOLS` 指向源码的 `scripts` 目录。分发生成的插件包时无需附带源码或 Node.js。

进一步阅读 [SDK 开发指南](../SDK.md) 和 [类型声明](../sdk/index.d.ts)。
