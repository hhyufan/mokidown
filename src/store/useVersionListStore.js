import { create } from 'zustand';

/**
 * 插件通过 editor.showVersions 打开通用版本列表。
 * 插件定义各版本的含义，编辑器负责渲染和转发用户选择。
 */
const useVersionListStore = create((set) => ({
  open: false,
  pluginId: null,
  tabId: null,
  path: '',
  title: '',
  items: [],
  /** 载入插件提交的版本列表，没有指定标题时显示文档路径。 */
  show: ({ pluginId, tabId = null, path = '', title = '', items = [] }) =>
    set({ open: true, pluginId, tabId, path, title: title || path, items: Array.isArray(items) ? items : [] }),
  /** 关闭版本列表，清空所属插件、文档和选项，防止下次打开时沿用旧内容。 */
  close: () => set({ open: false, pluginId: null, tabId: null, path: '', title: '', items: [] }),
}));

export default useVersionListStore;
