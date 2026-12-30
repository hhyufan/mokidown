// 视图状态与正文及 React 渲染周期独立保存，切换标签时无需复制文档。
const states = new Map();
const providers = new Set();
const listeners = new Set();

/** 按文档和视图类型读取最近保存的位置。首次打开尚无记录时返回 undefined。 */
export const getDocumentViewState = (id, surface) => states.get(id)?.[surface];
/** 同步采集仍挂载的匹配视图，未挂载时沿用最近一次快照。 */
export function captureDocumentViewState(id, surface) {
  for (const provider of providers) {
    if (provider.surface === surface && provider.getId() === id) capture(provider);
  }
  return getDocumentViewState(id, surface);
}
/** 局部更新某个视图，保留同一文档的其他视图状态，并请求会话持久化。 */
export function setDocumentViewState(id, surface, value) {
  if (!id || !value) return;
  states.set(id, { ...states.get(id), [surface]: value });
  requestDocumentViewStateSave();
}
/** 在旧标识仍可读时采集视图，再把选区和滚动状态迁移至新文档标识。 */
export function renameDocumentViewState(oldId, newId) {
  if (oldId === newId) return;
  for (const provider of providers) if (provider.getId() === oldId) capture(provider);
  if (!states.has(oldId)) return;
  states.set(newId, states.get(oldId));
  states.delete(oldId);
}
/** 通知会话管理者存在待保存的视图变化。具体落盘时机由订阅者决定。 */
export function requestDocumentViewStateSave() { listeners.forEach((listener) => listener()); }
/** 订阅视图保存请求，返回解除订阅的函数。 */
export function subscribeDocumentViewState(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
/** 读取视图提供者的当前标签和光标滚动快照。 */
function capture(provider) {
  try {
    const id = provider.getId();
    const value = provider.read();
    if (id && value) states.set(id, { ...states.get(id), [provider.surface]: value });
  } catch (error) {
    console.warn('[session] Could not capture document view:', provider.surface, error);
  }
}
/** 登记一个能读取当前文档标识和视图位置的提供方。注销前再采集一次，避免切换编辑器时丢失最后的位置。 */
export function registerDocumentViewState(surface, getId, read) {
  const provider = { surface, getId, read };
  providers.add(provider);
  return () => {
    capture(provider);
    providers.delete(provider);
    requestDocumentViewStateSave();
  };
}
/** 采集所有活动视图，仅保留 ids 中仍然打开的文档，返回可用于会话保存的对象。 */
export function snapshotDocumentViewStates(ids) {
  providers.forEach(capture);
  const openIds = new Set(ids);
  for (const id of states.keys()) if (!openIds.has(id)) states.delete(id);
  return Object.fromEntries(states);
}
/** 在恢复标签前重置内存记录，只接收对象形式的视图数据。 */
export function restoreDocumentViewStates(saved = {}) {
  states.clear();
  for (const [id, value] of Object.entries(saved || {})) {
    if (value && typeof value === 'object') states.set(id, value);
  }
}
