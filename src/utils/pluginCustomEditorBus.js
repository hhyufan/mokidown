const views = new Set();

export function registerCustomEditorView(entry) {
  views.add(entry);
  return () => views.delete(entry);
}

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
