/**
 * 构建插件可见的标签快照。标签元数据与正文按 ID 关联，一次遍历完成索引，
 * 避免在长列表上为每个标签重复查找。工作区外的文件不提供相对路径。
 *
 * @param {object} state 当前编辑器状态。
 * @param {string} [workspace] 用户为该插件选定的工作区根目录。
 * @returns {Array} 保持标签顺序的轻量文档信息，始终不含正文。
 */
export function getPluginDocuments(state, workspace) {
  const root = String(workspace || '').replace(/\\/g, '/').replace(/\/+$/, '');
  const windows = /^[a-z]:/i.test(root);
  const prefix = (windows ? root.toLowerCase() : root) + '/';
  const metadata = new Map(state.tabRenderList?.map((item) => [item.id, item]));
  return state.tabs.map((tab) => {
    const path = String(tab.path || '').replace(/\\/g, '/');
    const contained = root && (windows ? path.toLowerCase() : path).startsWith(prefix);
    return {
      id: tab.id,
      path: tab.path || null,
      name: tab.name,
      relativePath: contained ? path.slice(prefix.length) : null,
      active: tab.id === state.activeTabId,
      modified: Boolean((metadata.get(tab.id) ?? tab).modified),
    };
  });
}
