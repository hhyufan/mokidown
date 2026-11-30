# 外观、控件与装饰边框

## 问题

* Slider、Segmented、Tooltip 等 Ant Design 组件与自建玻璃主题互相覆盖。

* 设置导航滑块与普通滑块不同，不能套同一套淡蓝底轨。

* 侧栏切换文件时「变动」标签和滑块会先移除再重建。

* 本地历史、Git 历史、插件历史的展开没有统一动画。

* 用户不喜欢装饰边框时，应能统一关闭卡片、设置导航、预览、插件开发和截图卡片外框。

## 当前实现

* 控件表面使用 `--moki-control-*` / `--moki-segmented-*` token。

* 设置导航滑块保留独立动效；普通滑块和分段控件使用统一底轨。

* 设置滑块已恢复强调色填充，底轨保留半透明。

* `componentBorders` 控制装饰边框，通过 `data-hide-decorative-borders` 生效。

* 侧栏 Git 探测期间保留上次确认的「变动」状态，避免闪烁。

* `HistoryTimeline` 统一本地/Git/插件历史的展开高度测量与动画。

## 关键文件

* `src/antd/ThemedConfigProvider.jsx`

* `src/assets/styles/index.scss`

* `src/assets/styles/antd-overrides.scss`

* `src/assets/styles/background-surfaces.scss`

* `src/components/overlays/SettingsModal.jsx`

* `src/components/layout/sidebar/Sidebar.jsx`

* `src/components/history/HistoryTimeline.jsx`

## 待办

* [ ] 抽 `MokiSlider` / `MokiSegmented` 薄封装，业务层不再写 `.ant-*` 内部类名。

* [ ] 明确 `componentBorders` 的完整覆盖面，并补截图回归。

* [ ] 检查深浅主题、内置壁纸、自定义壁纸三态下的滑块与边框。

* [ ] 确认历史列表动画在 reduced-motion 下关闭。

* [ ] 评估把侧栏筛选/设置控件统一到同一 token 层。
