# MokiDown 代码与提交规范

## 第一次提交

使用 Node.js 22。在仓库根目录执行以下命令。构建桌面应用还需要 Rust 和对应平台的 Tauri 工具链，详见[平台构建说明](docs/platform-builds.md)。

```sh
npm ci --legacy-peer-deps
npm run check:standards
npm test
```

`npm run check:methods` 可以单独定位缺少中文说明的方法。完整检查使用 `npm run check`。浏览器、真实桌面窗口、截图和性能测试按[质量与性能验证](docs/质量与性能验证.md)中的改动范围选择。

## 每个自定义方法都要写中文文档

文档紧邻声明，首段用中文说明这个方法负责什么。涉及状态变化、资源释放、输入单位、异步顺序或失败处理时，写清调用方需要知道的条件。修改实现时一起核对注释。

以下示例说明为什么读取模型时需要检查版本。仅写“获取文本”会遗漏混合换行文件的处理约束。

```js
/**
 * 模型没有发生编辑时保留磁盘原文，防止编辑器统一换行后把只读文件标为已修改。
 * @param {object} entry 当前标签的模型与最近同步的版本。
 * @returns {string} 应该交给文档缓冲区的正文。
 */
function readEditorText(entry) {
  return entry.model.getVersionId() === entry.syncedVersion
    ? entry.syncedValue
    : sourceModelValue(entry.model);
}
```

| 位置 | 写法与审查要点 |
| --- | --- |
| JS、TS、JSX、TSX | 用 `/** … */`。导出方法、私有方法、局部函数、构造器、访问器、接口方法和赋给变量或对象属性的函数都要写。装饰器前写文档。 |
| React 组件和钩子 | 在组件或绑定名上方说明职责。对 `memo`、`forwardRef`、`useCallback` 包装的函数说明一次。订阅、定时器和异步任务写明何时失效。 |
| Rust | 用 `///` 或外层 Rustdoc 块，放在属性前。包括模块内函数、实现方法、trait 方法和测试函数。注明错误返回和跨进程边界。 |
| Kotlin | 方法独占声明行，KDoc 放在注解前。说明线程要求、授权和资源释放条件。 |
| PowerShell | 在函数前使用 `<# … #>` 帮助块，通过 `.SYNOPSIS` 说明命令用途、影响范围和重要前提。 |
| 脚本与测试 | 给具名辅助函数和模拟接口写清负责构造的状态、模拟的边界或控制的事件顺序。 |

直接传给调用点的匿名回调由所在方法解释。包含独立业务判断、复用逻辑或清理责任时，提取成具名函数并写文档。生成的插件文档部署副本在 `public/docs/plugins/`，修改 [文档源文件](docs/plugin-development/) 和 [SDK](plugins/sdk/) 后运行 `npm run plugin:docs`，提交源文件和产物。

检查范围由 [检查入口](scripts/check-method-docs.mjs) 决定。脚本遍历 Git 已跟踪文件及未忽略的新文件。JS 和 TS 使用 TypeScript 语法树，Rust 使用 Tree-sitter，Kotlin 和 PowerShell 按上表的声明格式检查。摘要至少包含四个汉字，文件头、参数标签、普通行注释及占位文字不能代替说明。检查报告会给出文件名、行号和方法名。审查者还应对照实现核实语义，尤其关注异常、单位和副作用。

## 编码与数据安全

- 一个模块只管理一类职责。复用现有编辑缓冲区、文件操作队列和命令注册表，避免多个视图分别保存同一份状态。
- 读取文档时区分编辑器显示文本、缓冲内容和磁盘基线。异步结果写回前核对标签标识与版本。保存失败保留用户输入，放弃修改需要明确选择。新增行为同时覆盖快速切换、关闭和恢复路径。
- React 副作用对称清理订阅、计时器、原生窗口与对象地址。卸载或切换标签后丢弃过期的异步结果。布局优先使用共享控件、主题变量和滚动条，交互控件提供可访问名称及键盘路径。
- 界面文案在中英文语言包同步维护。插件的格式细节留在插件内，主程序通过公开能力、权限和消息协议提供服务。涉及插件时执行 `npm run check:sdk`、`npm run check:extensions` 和 `npm run check:plugin-docs`。
- 对外部路径、IPC 参数和插件消息进行边界校验。错误处理保留可诊断上下文，避免向日志写入用户正文、密钥和令牌。
- 使用仓库已有的 ESLint、Prettier 与 Rust 工具链。修复问题先补最小回归用例，验证失败路径和恢复路径。不要为通过检查扩大忽略范围或删除断言。

## GitHub Actions 与提交

[CI](.github/workflows/ci.yml) 在拉取请求和推送到 main 时先执行 `standards`，通过后才启动前端与 Rust 作业。规范检查包括方法文档及其反例测试、公开接口文档、本地化、中文硬编码、ESLint 和格式检查。[跨平台构建](.github/workflows/platform-builds.yml) 执行方法检查，[Windows 发布](.github/workflows/release.yml) 执行完整规范检查。

按功能拆分提交，例如 `fix(editor): 保留混合换行日志的原文`。提交前检查 `git diff --cached --check` 和暂存内容，排除本地凭据、个人草稿和临时截图。拉取请求写明可复现步骤、修改范围、实际运行的命令和未验证的平台。
