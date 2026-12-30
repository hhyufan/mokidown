/** 视图的消息和注册共用一个所有者。注册回执前可接收首帧，替换失败也能回退旧处理器。 */
export function createCustomEditors({ rpc, registrations, on, signal }) {
  const setViewModel = (viewId, documentId, viewModel) =>
    rpc('customEditor.setViewModel', { viewId, documentId, viewModel });

  on('customEditorMessage', (message) => {
    const { viewId, documentId, payload } = message ?? {};
    if (typeof viewId !== 'string' || !documentId) return;
    const view = registrations.view(viewId);
    if (payload?.type === 'viewReady' && typeof payload.content === 'string')
      return view?.refresh(documentId, payload.content);
    if (payload?.type === 'uiAction' && typeof payload.actionId === 'string')
      return view?.onAction?.({ ...payload, documentId });
  });

  async function registerView({ render, onAction, ...definition }) {
    if (typeof render !== 'function' || (onAction != null && typeof onAction !== 'function'))
      throw new TypeError('Invalid view handlers');
    const pending = new Map();
    const view = {
      onAction,
      async refresh(documentId, content) {
        // 异步渲染可跨越标签切换、重新注册和多次输入。只允许同一文档最后一次结果回写。
        const token = {};
        pending.set(documentId, token);
        try {
          const model = await render({ documentId, content });
          if (
            model == null ||
            signal.aborted ||
            pending.get(documentId) !== token ||
            registrations.view(definition.id) !== view
          )
            return false;
          return setViewModel(definition.id, documentId, model);
        } finally {
          if (pending.get(documentId) === token) pending.delete(documentId);
        }
      },
    };
    return registrations.register('customEditor', { ...definition, kind: 'ui' }, view);
  }

  return {
    registerView,
    async refreshView(viewId, documentId) {
      return registrations.view(viewId)?.refresh(documentId) ?? false;
    },
    register: (definition) => registrations.register('customEditor', definition),
    remove: (id) => registrations.remove('customEditor', id),
    setViewModel,
    postMessage: (viewId, documentId, payload) => {
      const args = viewId && typeof viewId === 'object' ? viewId : { viewId, documentId, payload };
      return rpc('customEditor.postMessage', args);
    },
    onDidReceiveMessage: (callback) => on('customEditorMessage', callback),
  };
}
