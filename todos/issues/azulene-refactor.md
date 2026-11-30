# Azulene 对比与渐进重构

## 对比结论

Azulene 与 MokiDown 设计同源，但实现路线不同：

- Azulene：CodeMirror 单渲染器、自建 Ave 组件、文件分级、Everything 搜索、Rust 强类型配置，偏设计系统和底层能力。
- MokiDown：Monaco + Milkdown、Ant Design、Markdown/Git/插件/LSP/截图/媒体，偏功能工作台。

Azulene 更值得吸收的是底层工程能力，不是项目形态。

## 提交历史观察

- Azulene：268 commits，单作者，约六周持续开发；`feat` 43%，`refactor` 22%，`fix` 14%，集中在 UI/common/layout/Rust commands。
- MokiDown：682 commits，长期项目但集中于少数爆发日；`fix` 42%，`feat` 31%，主要集中在 editor/layout/overlays/history/i18n，另有 docs/todos/release。

MokiDown 最近阶段的重点是修复与稳定，而不是继续扩大功能面。

## 推荐吸收顺序

1. 配置文档 + storage 后端抽象。
2. 保存 expected stat 与更严谨的事务。
3. 文件分级 A/B/C，再接窗口化大文件查看。
4. IPC 边界校验/新 command 类型化。
5. Everything 作为 Windows 可选搜索后端。
6. Ant Design 高频控件薄封装。
7. 编辑器状态缓存预算。

## 明确不做

- 用自建组件库替换 Ant Design。
- 全量 TypeScript 迁移。
- 把所有配置迁到 Rust。
- 复制 Azulene 的单 CodeMirror 架构。
- 为统一而重写现有 Markdown/Git/插件。

## 待办

- [ ] 先完成配置层重构，再改保存与文件策略。
- [ ] 为每个阶段建立独立 feature flag、回滚点和验收指标。
- [ ] 保存事务：外部修改、删除、mtime 相同但内容变化。
- [ ] 文件分级：普通/大文件/超大文件的内存与首帧指标。
- [ ] 记录每次重构前后的冷/热启动、搜索耗时、标签内存。
