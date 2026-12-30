/** @file 按标签管理编辑器的实时正文。高频输入存入内存，避免每次按键都触发全局状态更新。 */

// 通过 Vite 热更新数据保留未保存的正文，缓冲区本身不写入本地存储。
const hotData = import.meta.hot?.data;
const buffers = hotData?.buffers ?? new Map();
const listeners = hotData?.listeners ?? new Set();
const editorFlushers = hotData?.editorFlushers ?? new Set();
if (hotData) Object.assign(hotData, { buffers, listeners, editorFlushers });

/**
 * 注册编辑器回写入口。保存或恢复快照前可用它将编辑器中的最后一批输入同步到缓冲区。
 * @param {() => string|null|undefined} getTabId 动态返回编辑器当前绑定的标签标识。
 * @param {() => void} flushEditor 同步回写正文的回调，由编辑器实现。
 * @returns {() => void} 注销本次注册的函数，编辑器卸载时调用。
 */
export function registerEditorBufferFlusher(getTabId, flushEditor) {
  const entry = { getTabId, flushEditor };
  editorFlushers.add(entry);
  return () => editorFlushers.delete(entry);
}

/**
 * 请求当前绑定到指定标签的编辑器同步回写，匹配多个实例时只调用最后注册的一个。
 * @param {string} tabId 要同步的标签标识，未找到对应编辑器时不执行操作。
 */
export function flushEditorBuffer(tabId) {
  const entry = [...editorFlushers].reverse().find((item) => item.getTabId() === tabId);
  entry?.flushEditor();
}

/** 按注册顺序请求所有编辑器写回正文，适用于批量保存或生成恢复快照之前。 */
export function flushEditorBuffers() {
  for (const entry of editorFlushers) entry.flushEditor();
}

let pendingIds = new Set();
let scheduled = false;

/** 通知订阅者本轮发生变化的标签。先切换到新集合，回调期间的变更留到下一轮发送。 */
function flush() {
  scheduled = false;
  const ids = pendingIds;
  pendingIds = new Set();
  listeners.forEach((fn) => {
    try {
      fn(ids);
    } catch (err) {
      console.warn('[editorBuffer] listener threw', err);
    }
  });
}

/** 合并同一轮内的多次写入，最多安排一次异步通知。 */
function schedule() {
  if (scheduled) return;
  scheduled = true;
  // 用 `setTimeout(0)` 把通知推迟到当前按键处理结束之后，避免 React 工作打断输入手感。
  setTimeout(flush, 0);
}

/**
 * 立即更新内存正文并安排异步通知，标识为空或正文未改变时跳过。
 * @param {string} tabId 标签标识。
 * @param {string} content 完整正文，空字符串表示清空内容但保留缓冲区。
 */
export function setBuffer(tabId, content) {
  if (!tabId) return;
  const cur = buffers.get(tabId);
  if (cur === content) return;
  buffers.set(tabId, content);
  pendingIds.add(tabId);
  schedule();
}

/**
 * 读取缓冲区中的正文，不会驱动编辑器回写。
 * @param {string} tabId 标签标识。
 * @param {string} [fallback=''] 缓冲区不存在时的回退值。
 * @returns {string} 当前正文，已保存的空字符串优先于回退值。
 */
export function getBuffer(tabId, fallback = '') {
  return buffers.has(tabId) ? buffers.get(tabId) : fallback;
}

/**
 * 区分“尚未创建缓冲区”和“已有缓冲区但正文为空”。
 * @param {string} tabId 标签标识。
 * @returns {boolean} 指定标识是否已在内存中登记。
 */
export function hasBuffer(tabId) {
  return buffers.has(tabId);
}

/**
 * 移除指定缓冲区，成功移除后通知订阅者。
 * @param {string} tabId 要释放的标签标识。
 */
export function clearBuffer(tabId) {
  if (!tabId) return;
  if (buffers.delete(tabId)) {
    pendingIds.add(tabId);
    schedule();
  }
}

/**
 * 迁移缓冲区并同时通知新旧标识的订阅者。源不存在、标识为空或相同时跳过。
 * @param {string} oldId 原标签标识。
 * @param {string} newId 目标标识，若已存在则覆盖其正文。
 */
export function renameBuffer(oldId, newId) {
  if (!oldId || !newId || oldId === newId) return;
  if (!buffers.has(oldId)) return;
  buffers.set(newId, buffers.get(oldId));
  buffers.delete(oldId);
  pendingIds.add(oldId);
  pendingIds.add(newId);
  schedule();
}

/**
 * 订阅正文变化。通知只携带发生变更的标签集合，调用方可自行决定何时重新读取正文。
 * @param {(ids:ReadonlySet<string>) => void} fn 批量通知回调，所有订阅者共享同一个集合，请勿修改。
 * @returns {() => void} 取消订阅的函数。
 */
export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
