# 在 MokiDown 甘特图中使用 Git 提交前缀

在任务名开头写 `feat:`、`fix:` 或 `docs:`，任务名左侧和任务条开头会显示同一种 Git 图标，条形颜色也跟随前缀。下表中的 15 种类型和 5 个别名都支持这种写法。

## 复制到笔记里试一试

```mermaid
gantt
  title 笔记应用迭代
  dateFormat YYYY-MM-DD
  axisFormat %m-%d
  section 编辑器
  feat(editor): 保存功能 :done, save, 2026-12-18, 2d
  fix: 修复自动保存 :active, sync, after save, 2d
  test: 预览测试 :check, after sync, 1d
  docs: 更新说明 :guide, after save, 2d
  release: 发布 :milestone, ship, after check, 0d
```

以 `feat(editor): 保存功能 :done, save, 2026-12-18, 2d` 为例，`feat` 选择绿色加号，`(editor)` 是可选的作用域，`保存功能` 是任务名。第二个英文冒号后面是 Mermaid 排期。其中 `done` 表示完成，`save` 是任务 ID，`2d` 表示两天。后续任务可以用 `after save` 指定依赖。

**类型和进度可以同时表示。** 例如 `fix: 修复自动保存 :active, sync, after save, 2d` 在 MokiDown 默认风格下会显示红色任务条，左端是修复用的扳手，右端是表示进行中的三角形。`done` 用勾号，`crit` 用叹号。只有未识别到前缀且未指定状态的普通任务才显示通用竖条。

里程碑（`milestone`）的类型图标位于菱形中央。任务条较短时优先显示类型图标，极短时只保留任务名旁的图标和条形颜色，排期长度保持不变。

## 前缀速查

前缀不区分大小写。Git 图的 `commit id` 和甘特图共用同一套图标与深浅色配色。

| 前缀 | 用途 | 类型图标 | 别名 |
| --- | --- | --- | --- |
| `feat` | 新功能 | 加号 | |
| `fix` | 修复问题 | 扳手 | `bugfix`、`hotfix` |
| `docs` | 文档 | 文档页 | `doc` |
| `test` | 测试 | 勾选框 | `tests` |
| `release` | 发布 | 标签 | |
| `style` | 样式调整 | 铅笔 | |
| `refactor` | 重构 | 双向箭头 | |
| `perf` | 性能优化 | 闪电 | |
| `wip` | 进行中的工作 | 双竖线 | |
| `delete` | 删除内容 | 垃圾桶 | |
| `build` | 构建与依赖 | 立方体 | `deps` |
| `ci` | 持续集成 | 循环箭头 | |
| `security` | 安全修复 | 盾牌 | |
| `revert` | 回退 | 回转箭头 | |
| `chore` | 日常维护 | 齿轮 | |

## 不同的任务名写法

普通英文冒号、中文冒号、方括号和 Mermaid 的冒号转义 `#58;` 都可以使用。作用域后的 `!` 沿用 Git 的破坏性变更写法，不改变排期。最后一行展示无前缀的普通任务。

```mermaid
gantt
  dateFormat YYYY-MM-DD
  axisFormat %m-%d
  section 兼容写法
  [bugfix] 搜索结果 :a, 2026-12-18, 2d
  hotfix(core)!: 热修复 :b, after a, 1d
  DOC：帮助文档 :c, after b, 1d
  tests#58; 回归测试 :d, after c, 1d
  deps: 升级依赖 :e, after d, 1d
  发布准备 :f, after e, 1d
```

**跨编辑器使用时推荐 `[feat] 保存功能 :save, 2026-12-18, 2d`。** Mermaid 通常把任务行中的第一个英文冒号当成排期分隔符。MokiDown 在自动渲染时会转义已识别的前缀冒号，保留 Markdown 原文。其他渲染器可能只显示原始文字，或把 `feat: 保存功能` 里的冒号当成排期起点。排期前的分隔符始终用英文冒号。

## 更多示例

### 编辑器开发

```mermaid
gantt
  title 编辑器开发
  dateFormat YYYY-MM-DD
  axisFormat %m-%d
  section 交互
  style: 工具栏样式 :a, 2026-12-18, 2d
  refactor: 标签页逻辑 :b, after a, 2d
  perf: 优化滚动 :c, after b, 2d
  wip: 搜索原型 :d, 2026-12-19, 2d
  delete: 清理旧入口 :e, after d, 1d
```

### 构建与集成

```mermaid
gantt
  title 持续集成
  dateFormat YYYY-MM-DD
  axisFormat %m-%d
  section 工程
  build: 打包 :a, 2026-12-18, 2d
  ci: 集成检查 :b, after a, 2d
  security: 权限校验 :crit, c, after b, 2d
  revert: 回退变更 :d, 2026-12-19, 2d
  chore: 版本整理 :e, after d, 1d
```

### 对照同一套 Git 图标

```mermaid
gitGraph
  commit id: "feat(ui): 编辑"
  commit id: "fix: 保存"
  commit id: "docs: 示例"
  commit id: "test: 回归"
  commit id: "release: 发布"
```
