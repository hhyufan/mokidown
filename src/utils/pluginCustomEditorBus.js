const views = new Set();

/** 登记一个已挂载的插件自定义编辑器视图，返回仅移除该视图的清理函数。 */
export function registerCustomEditorView(entry) {
  views.add(entry);
  return () => views.delete(entry);
}

/** 按插件和视图标识投递消息，指定文档时只投递给该文档的视图。返回是否命中至少一个视图。 */
export function sendToCustomEditorViews(pluginId, viewId, documentId, payload) {
  let delivered = false;
  for (const view of views) {
    if (view.pluginId !== pluginId || view.viewId !== viewId) continue;
    if (documentId && view.documentId !== documentId) continue;
    view.postMessage(payload);
    delivered = true;
  }
  return delivered;
}
